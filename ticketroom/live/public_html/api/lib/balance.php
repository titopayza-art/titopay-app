<?php
// TicketRoom wallet: one balance per customer, for every event.
//
// Money in:  a card top-up. An account_topups row and a payments row with
//            purpose 'topup' and account_topup_id set. The balance grows only
//            when the provider confirms the payment (payment_apply →
//            bal_topup_confirm), never because the browser says so.
// Money out: paying for an order, online or at the box office: a payments row
//            with provider 'wallet', confirmed through payment_apply like any
//            card payment, so tickets, emails and the organiser's books work
//            the same. Or asking for unused balance back: refunds of kind
//            'wallet_balance' against the card top-ups it came from, decided
//            by finance like every refund.
// Ledger:    account:<user> is what TicketRoom owes the customer (a credit,
//            so negative). A top-up debits provider:<p> and credits it; a
//            wallet payment debits it where a card payment would debit
//            provider:<p>; a refund of a wallet-paid order credits it again.
//            bal_ledger_check() proves it matches the balances.
// Test money (payments in test mode) is kept apart in test_balance_cents and
// test: ledger accounts, exactly like the cashless event wallets.
//
// Switched off until an admin turns it on (Settings, accountWallet), and only
// works while card payments are set up, because top-ups are card payments.

function bal_settings(): array { return setting('accountWallet'); }
function bal_ready(): bool { return pay_ready() && !empty(bal_settings()['enabled']); }
function bal_require(): void
{
    if (!bal_ready()) throw conflict('The TicketRoom wallet is not switched on.', 'wallet_disabled');
}
function bal_account(string $userId): string { return "account:$userId"; }
function bal_get(string $userId): array
{
    $w = row('SELECT balance_cents, test_balance_cents FROM account_wallets WHERE user_id = ?', [$userId]);
    return ['balance_cents' => (int) ($w['balance_cents'] ?? 0), 'test_balance_cents' => (int) ($w['test_balance_cents'] ?? 0)];
}
// What can be spent now: test money while payments are in test mode, real money otherwise.
function bal_spendable(string $userId, ?bool $test = null): int
{
    $w = bal_get($userId);
    return ($test ?? pay_test()) ? $w['test_balance_cents'] : $w['balance_cents'];
}
// Inside a transaction.
function bal_credit(string $userId, int $cents, bool $test): void
{
    $now = now_iso();
    q('INSERT INTO account_wallets (user_id, balance_cents, test_balance_cents, created_at, updated_at) VALUES (?,0,0,?,?) ON CONFLICT (user_id) DO NOTHING', [$userId, $now, $now]);
    $col = $test ? 'test_balance_cents' : 'balance_cents';
    q("UPDATE account_wallets SET $col = $col + ?, updated_at = ? WHERE user_id = ?", [$cents, $now, $userId]);
}
// Inside a transaction. One statement that takes the money only if it is
// there, so two payments at the same moment can never overdraw the balance.
function bal_debit(string $userId, int $cents, bool $test): bool
{
    $col = $test ? 'test_balance_cents' : 'balance_cents';
    return affected("UPDATE account_wallets SET $col = $col - ?, updated_at = ? WHERE user_id = ? AND $col >= ?", [$cents, now_iso(), $userId, $cents]) === 1;
}
// The customer's own statement line for every change to the balance.
function bal_move(string $userId, string $kind, int $cents, bool $test, array $o = []): void
{
    insert('account_wallet_moves', ['id' => uuid(), 'user_id' => $userId, 'kind' => $kind, 'amount_cents' => $cents, 'reference' => $o['reference'] ?? null,
        'order_id' => $o['orderId'] ?? null, 'payment_id' => $o['paymentId'] ?? null, 'refund_id' => $o['refundId'] ?? null, 'note' => $o['note'] ?? null,
        'test' => $test ? 1 : 0, 'created_at' => now_iso()]);
}
function bal_history(string $userId): array
{
    return array_map(fn($r) => ['kind' => $r['kind'], 'amountCents' => (int) $r['amount_cents'], 'reference' => $r['reference'], 'note' => $r['note'], 'test' => (int) $r['test'] === 1,
        'event' => $r['title'], 'createdAt' => $r['created_at']],
        rows('SELECT m.*, e.title FROM account_wallet_moves m LEFT JOIN orders o ON o.id = m.order_id LEFT JOIN events e ON e.id = o.event_id WHERE m.user_id = ? ORDER BY m.created_at DESC, m.id DESC LIMIT 100', [$userId]));
}
// Everything the wallet page needs.
function bal_view(array $u): array
{
    $s = bal_settings();
    $test = pay_test();
    // A card top-up still at the provider: ask the provider again, in case its notification is slow.
    foreach (rows("SELECT p.id, p.updated_at FROM payments p JOIN account_topups t ON t.id = p.account_topup_id WHERE t.user_id = ? AND p.status = 'pending' AND p.provider = 'yoco' AND p.created_at > ? LIMIT 3", [$u['id'], iso_in(-3600)]) as $p) {
        if (to_unix($p['updated_at']) > microtime(true) - 6) continue;
        q('UPDATE payments SET updated_at = ? WHERE id = ?', [now_iso(), $p['id']]);
        try { payment_sync($p['id']); } catch (Throwable $e) { error_log('[balance] sync: ' . $e->getMessage()); }
    }
    $pending = (int) val("SELECT COALESCE(SUM(r.amount_cents),0) FROM refunds r JOIN payments p ON p.id = r.payment_id
                           WHERE r.user_id = ? AND r.kind = 'wallet_balance' AND p.account_topup_id IS NOT NULL AND (p.environment <> 'live') = ? AND r.status IN ('requested','processing','manual_pending','failed')
                             AND NOT EXISTS (SELECT 1 FROM gift_cards g WHERE g.topup_id = p.account_topup_id)", [$u['id'], $test ? 1 : 0]);
    return ['enabled' => bal_ready(), 'test' => $test, 'balanceCents' => bal_spendable($u['id'], $test), 'withdrawPendingCents' => $pending,
        'withdrawableCents' => min(bal_spendable($u['id'], $test), bal_card_refundable($u['id'], $test)),
        'limits' => ['minTopupCents' => (int) $s['minTopupCents'], 'maxTopupCents' => (int) $s['maxTopupCents'], 'maxBalanceCents' => (int) $s['maxBalanceCents']],
        'history' => bal_history($u['id'])];
}

// ============================================================== card top-ups
const BAL_RETURN_RE = '#^/(account(\#/[A-Za-z0-9/_-]{0,80})?|orders/[A-Za-z0-9_-]{1,40}(\?k=[A-Za-z0-9._~%-]{1,600})?)$#';
function bal_topup_start(array $u, int $amount, string $idem, ?string $returnPath = null): array
{
    bal_require();
    $s = bal_settings();
    if ($amount < (int) $s['minTopupCents'] || $amount > (int) $s['maxTopupCents']) {
        throw conflict('Top-ups must be between ' . rand_short((int) $s['minTopupCents']) . ' and ' . rand_short((int) $s['maxTopupCents']) . '.', 'topup_limits', ['amount' => 'Choose an amount in that range.']);
    }
    $back = $returnPath !== null && preg_match(BAL_RETURN_RE, $returnPath) ? $returnPath : '/account#/balance';
    $made = tx(function () use ($u, $amount, $idem, $s, $back) {
        $prior = row('SELECT * FROM account_topups WHERE user_id = ? AND idempotency_key = ?', [$u['id'], $idem]);
        if ($prior) return ['topup' => $prior, 'replay' => true];
        // Top-ups still waiting at the provider count against the cap.
        $waiting = (int) val("SELECT COALESCE(SUM(amount_cents),0) FROM account_topups WHERE user_id = ? AND status = 'pending' AND test = ? AND created_at > ?", [$u['id'], pay_test() ? 1 : 0, iso_in(-3600)]);
        if (bal_spendable($u['id']) + $waiting + $amount > (int) $s['maxBalanceCents']) {
            throw conflict('Your TicketRoom wallet cannot hold more than ' . rand_short((int) $s['maxBalanceCents']) . '.', 'balance_cap', ['amount' => 'Choose a smaller amount.']);
        }
        $now = now_iso();
        $t = insert('account_topups', ['id' => uuid(), 'reference' => reference('TW'), 'user_id' => $u['id'], 'amount_cents' => $amount, 'status' => 'pending',
            'idempotency_key' => $idem, 'return_path' => $back, 'test' => pay_test() ? 1 : 0, 'created_at' => $now]);
        $p = insert('payments', ['id' => uuid(), 'order_id' => null, 'purpose' => 'topup', 'topup_id' => null, 'account_topup_id' => $t['id'], 'provider' => pay_provider(), 'environment' => pay_mode(),
            'amount_cents' => $amount, 'status' => 'initiated', 'created_at' => $now, 'updated_at' => $now]);
        audit('balance.topup_started', ['actor' => $u, 'entityType' => 'account_topup', 'entityId' => $t['id'], 'details' => ['reference' => $t['reference'], 'amount' => $amount, 'test' => pay_test()]]);
        return ['topup' => $t, 'payment' => $p];
    });
    if (!empty($made['replay'])) {
        $p = row('SELECT * FROM payments WHERE account_topup_id = ? ORDER BY created_at DESC LIMIT 1', [$made['topup']['id']]);
        $again = $p && $p['status'] === 'pending' && $p['provider'] !== 'yoco';
        $url = !$again ? null : ($p['provider'] === 'peach' ? ($p['checkout_url'] ?? null) : topup_pay_url($p));
        return ['topup' => bal_topup_out($made['topup']), 'replay' => true, 'payment' => ['status' => $p['status'] ?? null, 'method' => 'card', 'redirectUrl' => $url, 'awaitingApproval' => false]];
    }
    return ['topup' => bal_topup_out($made['topup']), 'payment' => bal_topup_checkout($made['topup'], $made['payment'])];
}
function bal_topup_out(array $t): array
{
    return ['reference' => $t['reference'], 'amountCents' => (int) $t['amount_cents'], 'status' => $t['status']];
}
// Opens the provider's payment page, like topup_checkout() does for event wallets.
function bal_topup_checkout(array $t, array $p): array
{
    $back = base_url() . ($t['return_path'] ?: '/account#/balance');
    try {
        if ($p['provider'] === 'yoco') {
            $c = yoco_checkout($p, ['reference' => $t['reference']], $back, $back);
            q("UPDATE payments SET provider_reference = ?, status = 'pending', updated_at = ? WHERE id = ?", [$c['reference'], now_iso(), $p['id']]);
            return ['status' => 'pending', 'method' => 'card', 'redirectUrl' => $c['redirectUrl'], 'awaitingApproval' => false];
        }
        if ($p['provider'] === 'peach') {
            $c = peach_checkout($p, ['reference' => $t['reference'], 'item_name' => bal_topup_title($t) . ' ' . $t['reference']], $back);
            q("UPDATE payments SET provider_reference = ?, provider_payment_id = ?, checkout_url = ?, status = 'pending', updated_at = ? WHERE id = ?", [$p['id'], $c['paymentId'], $c['redirectUrl'], now_iso(), $p['id']]);
            return ['status' => 'pending', 'method' => 'card', 'redirectUrl' => $c['redirectUrl'], 'awaitingApproval' => false];
        }
        // PayFast and the sandbox: TicketRoom's own /pay page takes the buyer on.
        q("UPDATE payments SET provider_reference = ?, status = 'pending', updated_at = ? WHERE id = ?", [$p['id'], now_iso(), $p['id']]);
        return ['status' => 'pending', 'method' => 'card', 'redirectUrl' => topup_pay_url($p), 'awaitingApproval' => false];
    } catch (Throwable $e) {
        q("UPDATE payments SET status = 'failed', failure_reason = ?, updated_at = ? WHERE id = ?", [substr('checkout: ' . $e->getMessage(), 0, 240), now_iso(), $p['id']]);
        q("UPDATE account_topups SET status = 'failed' WHERE id = ? AND status = 'pending'", [$t['id']]);
        error_log('[balance] top-up checkout failed: ' . $e->getMessage());
        throw pay_error('provider_unavailable', 'We could not reach the payment provider. Nothing was charged. Please try again in a moment.');
    }
}
// What the /pay page and PayFast's form need to know about a top-up.
function bal_topup_pay_details(array $p): array
{
    $t = row('SELECT t.*, u.full_name, u.email FROM account_topups t JOIN users u ON u.id = t.user_id WHERE t.id = ?', [$p['account_topup_id']]);
    $what = bal_topup_title($t);
    return ['id' => $t['id'], 'reference' => $t['reference'], 'buyer_name' => $t['full_name'], 'buyer_email' => $t['email'], 'total_cents' => (int) $t['amount_cents'],
        'title' => $what, 'item_name' => "$what {$t['reference']}", 'return_url' => $t['return_path'] ?: '/account#/balance'];
}
// Gift card purchases ride on the top-up rails (lib/giftcards.php); their references start GC-.
function bal_topup_title(array $t): string { return str_starts_with((string) $t['reference'], 'GC-') ? 'TicketRoom gift card' : 'TicketRoom wallet top-up'; }
// Either kind of top-up (event wallet or TicketRoom wallet).
function any_topup_details(array $p): array
{
    if (!empty($p['account_topup_id'])) return bal_topup_pay_details($p);
    $t = topup_pay_details($p);
    return $t + ['return_url' => topup_return_url($t['event_id'])];
}
// Called from payment_apply() inside its transaction, only on a verified
// provider confirmation (or the sandbox's answer). Safe to call twice.
function bal_topup_confirm(array $p): void
{
    $t = row('SELECT * FROM account_topups WHERE id = ?', [$p['account_topup_id']]);
    if (!$t || $t['status'] === 'confirmed') return;
    $test = $p['environment'] !== 'live';
    $amount = (int) $t['amount_cents'];
    q("UPDATE account_topups SET status = 'confirmed', confirmed_at = ?, test = ? WHERE id = ?", [now_iso(), $test ? 1 : 0, $t['id']]);
    // A gift card: the money is for the recipient, not the buyer's own wallet.
    if ($g = gift_for_topup($t['id'])) { gift_activate($g, $p); return; }
    bal_credit($t['user_id'], $amount, $test);
    bal_move($t['user_id'], 'topup', $amount, $test, ['reference' => $t['reference'], 'paymentId' => $p['id']]);
    ledger_post('account_topup', $t['reference'], [['provider:' . $p['provider'], $amount], [bal_account($t['user_id']), -$amount]], $test);
    $u = row('SELECT email, full_name FROM users WHERE id = ?', [$t['user_id']]);
    outbox_enqueue(['to' => $u['email'], 'userId' => $t['user_id']] + tpl('balanceTopup', ['name' => $u['full_name'], 'amountCents' => $amount, 'test' => $test,
        'balanceCents' => bal_spendable($t['user_id'], $test), 'reference' => $t['reference']]));
    audit('balance.topup_confirmed', ['entityType' => 'account_topup', 'entityId' => $t['id'], 'details' => ['reference' => $t['reference'], 'amount' => $amount, 'test' => $test]]);
}
// A top-up payment that failed or was cancelled at the provider.
function bal_topup_closed(array $p, string $outcome): void
{
    q("UPDATE account_topups SET status = ? WHERE id = ? AND status = 'pending'", [$outcome === 'cancelled' ? 'cancelled' : 'failed', $p['account_topup_id']]);
    gift_payment_closed((string) $p['account_topup_id']);
}

// ============================================================== paying for orders
// Pays an unpaid order from the payer's balance. Online, only the order's own
// buyer can pay it; at the box office the payer is whoever scanned the QR and
// approved it (the tickets still go to the email the seller typed in).
// Returns ['paid' => true, ...] or ['paid' => false, 'shortCents' => ...] when
// the balance is not enough (nothing is taken then).
function bal_pay_order(string $orderId, array $payer, string $via = 'online', ?string $note = null): array
{
    bal_require();
    if (account_type($payer) !== 'customer' || (int) ($payer['guest'] ?? 0) === 1) throw forbidden('Sign in with your TicketRoom account to pay from your wallet.');
    $test = pay_test();
    return tx(function () use ($orderId, $payer, $via, $note, $test) {
        $now = now_iso();
        // Taken in one step first: a second payment at the same moment waits
        // here and then finds the order already paid.
        if (affected("UPDATE orders SET updated_at = ? WHERE id = ? AND status = 'pending_payment'", [$now, $orderId]) !== 1) {
            throw conflict('This order is no longer waiting for payment.', 'order_not_pending');
        }
        $o = row('SELECT * FROM orders WHERE id = ?', [$orderId]);
        if ($via === 'online' && $o['user_id'] !== $payer['id']) throw not_found('Order not found.');
        if (to_unix($o['expires_at']) <= microtime(true)) throw conflict('Your reservation has expired. Please start again from the event page.', 'order_expired');
        if (!empty($o['resale_listing_id'])) throw conflict('TicketRoom Exchange tickets are paid by card.', 'wallet_not_for_resale');
        $amount = (int) $o['total_cents'];
        if ($amount <= 0) throw conflict('This order has nothing to pay.', 'order_not_pending');
        $have = bal_spendable($payer['id'], $test);
        if ($have < $amount) return ['paid' => false, 'balanceCents' => $have, 'shortCents' => $amount - $have, 'totalCents' => $amount];
        // A card checkout opened earlier for this order is closed. If the card
        // payment still comes through, payment_apply books it as an extra
        // payment and sends it straight back (see payment_overpayment).
        q("UPDATE payments SET status = 'cancelled', failure_reason = ?, updated_at = ? WHERE order_id = ? AND status IN ('initiated','pending')", ['Replaced by a TicketRoom wallet payment.', $now, $o['id']]);
        if (!bal_debit($payer['id'], $amount, $test)) return ['paid' => false, 'balanceCents' => bal_spendable($payer['id'], $test), 'shortCents' => $amount, 'totalCents' => $amount];
        $pid = uuid();
        $ref = 'WAL-' . random_code(12);
        insert('payments', ['id' => $pid, 'order_id' => $o['id'], 'provider' => 'wallet', 'environment' => $test ? 'test' : 'live', 'provider_reference' => $ref,
            'amount_cents' => $amount, 'status' => 'pending', 'wallet_user_id' => $payer['id'], 'created_at' => $now, 'updated_at' => $now]);
        q('UPDATE orders SET test = ?, updated_at = ? WHERE id = ?', [$test ? 1 : 0, $now, $o['id']]);
        bal_move($payer['id'], 'payment', -$amount, $test, ['reference' => $o['reference'], 'orderId' => $o['id'], 'paymentId' => $pid, 'note' => $note]);
        $out = payment_apply('wallet', $ref, 'paid', $amount);
        if ($out !== 'confirmed') throw new RuntimeException("wallet payment for {$o['reference']} came back $out");
        audit('balance.order_paid', ['actor' => $payer, 'entityType' => 'order', 'entityId' => $o['id'], 'details' => ['reference' => $o['reference'], 'amount' => $amount, 'via' => $via, 'test' => $test]]);
        return ['paid' => true, 'paymentId' => $pid, 'reference' => $o['reference'], 'totalCents' => $amount, 'balanceCents' => bal_spendable($payer['id'], $test)];
    });
}
// Inside refund_complete()'s transaction: a refund of a wallet-paid order goes
// straight back on the balance (the ledger side is in ledger_refund).
function bal_refund_to_balance(array $r, array $p, int $total): void
{
    $test = $p['environment'] !== 'live';
    bal_credit($p['wallet_user_id'], $total, $test);
    bal_move($p['wallet_user_id'], 'refund', $total, $test, ['reference' => $r['reference'], 'orderId' => $r['order_id'], 'paymentId' => $p['id'], 'refundId' => $r['id']]);
}

// ============================================================== money back
// Card top-ups that can still take a refund, newest first, with how much each can take.
function bal_card_payments(string $userId, bool $test): array
{
    $pays = rows("SELECT p.* FROM payments p JOIN account_topups t ON t.id = p.account_topup_id
                   WHERE t.user_id = ? AND p.purpose = 'topup' AND p.status IN ('confirmed','partially_refunded') AND (p.environment <> 'live') = ?
                     AND NOT EXISTS (SELECT 1 FROM gift_cards g WHERE g.topup_id = t.id)
                   ORDER BY p.confirmed_at DESC, p.created_at DESC", [$userId, $test ? 1 : 0]);
    foreach ($pays as &$p) {
        $held = (int) val("SELECT COALESCE(SUM(amount_cents),0) FROM refunds WHERE payment_id = ? AND status IN ('requested','processing','manual_pending','failed')", [$p['id']]);
        $p['room'] = max(0, (int) $p['amount_cents'] - (int) $p['refunded_cents'] - $held);
    }
    return $pays;
}
function bal_card_refundable(string $userId, bool $test): int { return array_sum(array_column(bal_card_payments($userId, $test), 'room')); }
// The customer asks for their unused balance back. It leaves the balance at
// once (so it can't be spent twice) and waits as refund requests, one per
// card top-up it goes back to. Finance decides them like any refund; one that
// is turned down puts the money back on the balance.
function bal_withdraw(array $u, ?int $amount = null): array
{
    bal_require();
    $test = pay_test();
    return tx(function () use ($u, $amount, $test) {
        $have = bal_spendable($u['id'], $test);
        $room = bal_card_refundable($u['id'], $test);
        $take = min($amount ?? $have, $have, $room);
        if ($have <= 0) throw conflict('There is no balance to pay back.', 'nothing_to_refund');
        if ($take <= 0) throw conflict('This balance has already been asked for. It is on its way back to your card.', 'nothing_to_refund');
        if (!bal_debit($u['id'], $take, $test)) throw conflict('Your balance just changed. Please try again.', 'balance_changed');
        $left = $take;
        $made = [];
        foreach (bal_card_payments($u['id'], $test) as $p) {
            $part = min($left, $p['room']);
            if ($part <= 0) continue;
            $now = now_iso();
            $r = insert('refunds', ['id' => uuid(), 'reference' => reference('RF'), 'order_id' => null, 'payment_id' => $p['id'], 'amount_cents' => $part, 'fee_refund_cents' => 0,
                'kind' => 'wallet_balance', 'reason' => 'Unused TicketRoom wallet balance', 'status' => 'requested', 'requested_by' => $u['id'], 'event_id' => null, 'user_id' => $u['id'],
                'created_at' => $now, 'updated_at' => $now]);
            bal_move($u['id'], 'withdraw', -$part, $test, ['reference' => $r['reference'], 'refundId' => $r['id'], 'paymentId' => $p['id']]);
            $made[] = $r;
            $left -= $part;
            if ($left === 0) break;
        }
        if ($left > 0) throw new RuntimeException("wallet withdraw: {$left} cents not covered by top-ups for {$u['id']}");
        audit('refund.requested', ['actor' => $u, 'entityType' => 'refund', 'entityId' => $made[0]['id'],
            'details' => ['kind' => 'wallet_balance', 'wallet' => 'account', 'amount' => $take, 'refunds' => array_column($made, 'reference')]]);
        return ['amountCents' => $take, 'refunds' => array_map(fn($r) => ['reference' => $r['reference'], 'amountCents' => (int) $r['amount_cents'], 'status' => $r['status']], $made),
            'balanceCents' => bal_spendable($u['id'], $test)];
    });
}
// Inside refund_complete()'s transaction: the money went back to the card.
function bal_withdraw_completed(array $r, array $p): void
{
    // A cancelled gift card's refund to its buyer (lib/giftcards.php).
    if ($g = gift_for_refund($r)) { gift_refund_completed($g, $r, $p); return; }
    $amount = (int) $r['amount_cents'];
    ledger_post('account_withdraw', $r['reference'], [[bal_account($r['user_id']), $amount], ['provider:' . $p['provider'], -$amount]], $p['environment'] !== 'live');
    $u = row('SELECT email, full_name FROM users WHERE id = ?', [$r['user_id']]);
    outbox_enqueue(['to' => $u['email'], 'userId' => $r['user_id']] + tpl('balanceWithdrawDone', ['name' => $u['full_name'], 'reference' => $r['reference'], 'amountCents' => $amount]));
}
// Turned down by finance: the money goes back on the balance.
function bal_withdraw_rejected(array $r): void
{
    if ($g = gift_for_refund($r)) { gift_refund_rejected($g); return; }
    $test = (string) val('SELECT environment FROM payments WHERE id = ?', [$r['payment_id']]) !== 'live';
    bal_credit($r['user_id'], (int) $r['amount_cents'], $test);
    bal_move($r['user_id'], 'withdraw_returned', (int) $r['amount_cents'], $test, ['reference' => $r['reference'], 'refundId' => $r['id'], 'paymentId' => $r['payment_id']]);
}

// ============================================================== books
// What the books say TicketRoom owes wallet holders must match the balances,
// plus money taken off a balance that is still on its way back to a card.
function bal_ledger_check(): array
{
    $ledger = -(int) val("SELECT COALESCE(SUM(amount_cents),0) FROM ledger_entries WHERE account LIKE 'account:%'");
    $held = (int) val("SELECT COALESCE(SUM(r.amount_cents),0) FROM refunds r JOIN payments p ON p.id = r.payment_id
                        WHERE r.kind = 'wallet_balance' AND p.account_topup_id IS NOT NULL AND p.environment = 'live' AND r.status IN ('requested','processing','manual_pending','failed')
                          AND NOT EXISTS (SELECT 1 FROM gift_cards g WHERE g.topup_id = p.account_topup_id)");
    $expected = (int) val('SELECT COALESCE(SUM(balance_cents),0) FROM account_wallets') + $held;
    return ['account' => 'account wallets', 'ledgerCents' => $ledger, 'expectedCents' => $expected, 'ok' => $ledger === $expected];
}
// For the admin: how much is held and by how many people.
function bal_totals(): array
{
    $w = row('SELECT COALESCE(SUM(balance_cents),0) AS live, COALESCE(SUM(test_balance_cents),0) AS test, SUM(CASE WHEN balance_cents > 0 THEN 1 ELSE 0 END) AS holders FROM account_wallets');
    $t = row("SELECT COALESCE(SUM(CASE WHEN test = 0 THEN amount_cents ELSE 0 END),0) AS live, COALESCE(SUM(CASE WHEN test = 1 THEN amount_cents ELSE 0 END),0) AS test FROM account_topups t
                WHERE status = 'confirmed' AND NOT EXISTS (SELECT 1 FROM gift_cards g WHERE g.topup_id = t.id)");
    $spent = (int) val("SELECT COALESCE(SUM(amount_cents),0) FROM payments WHERE provider = 'wallet' AND environment = 'live' AND status IN ('confirmed','partially_refunded','refunded')");
    return ['enabled' => bal_ready(), 'switchedOn' => !empty(bal_settings()['enabled']), 'paymentsReady' => pay_ready(), 'settings' => bal_settings(),
        'heldCents' => (int) $w['live'], 'testHeldCents' => (int) $w['test'], 'holders' => (int) $w['holders'],
        'toppedUpCents' => (int) $t['live'], 'testToppedUpCents' => (int) $t['test'], 'spentCents' => $spent, 'books' => bal_ledger_check()];
}

// ============================================================== box office
// The seller shows a QR; the buyer scans it, signs in and approves. The QR
// holds a random token only (its hash is stored), lives a few minutes, and is
// used once.
const BAL_DOOR_SECONDS = 300;
function bal_door_request(array $u, array $event, array $order): array
{
    bal_require();
    return tx(function () use ($u, $event, $order) {
        $now = now_iso();
        q("UPDATE door_wallet_requests SET status = 'cancelled', updated_at = ? WHERE order_id = ? AND status = 'pending'", [$now, $order['id']]);
        $token = random_token(32);
        $expires = iso_in(min(BAL_DOOR_SECONDS, max(30, (int) (to_unix($order['expires_at']) - microtime(true)))));
        $id = uuid();
        insert('door_wallet_requests', ['id' => $id, 'token_hash' => sha256($token), 'event_id' => $event['id'], 'order_id' => $order['id'], 'cashier_id' => $u['id'],
            'amount_cents' => (int) $order['total_cents'], 'status' => 'pending', 'payer_id' => null, 'expires_at' => $expires, 'created_at' => $now, 'updated_at' => $now]);
        $url = base_url() . '/account#/door-pay/' . rawurlencode($token);
        return ['id' => $id, 'qrDataUrl' => 'data:image/svg+xml;base64,' . base64_encode(tr_qr_svg($url, ['margin' => 3])), 'url' => $url, 'expiresAt' => $expires, 'totalCents' => (int) $order['total_cents']];
    });
}
function bal_door_find(string $token): array
{
    $d = row('SELECT d.*, o.reference, o.status AS order_status, o.buyer_name, e.title, e.starts_at, e.venue_name FROM door_wallet_requests d JOIN orders o ON o.id = d.order_id JOIN events e ON e.id = d.event_id WHERE d.token_hash = ?', [sha256($token)]);
    if (!$d) throw not_found('This payment code is not valid. Ask the seller to show a new one.');
    if ($d['status'] === 'pending' && to_unix($d['expires_at']) <= microtime(true)) {
        q("UPDATE door_wallet_requests SET status = 'expired', updated_at = ? WHERE id = ? AND status = 'pending'", [now_iso(), $d['id']]);
        $d['status'] = 'expired';
    }
    return $d;
}
function bal_door_view(array $u, string $token): array
{
    $d = bal_door_find($token);
    $items = rows('SELECT oi.quantity, tt.name FROM order_items oi JOIN ticket_types tt ON tt.id = oi.ticket_type_id WHERE oi.order_id = ?', [$d['order_id']]);
    return ['status' => $d['status'], 'totalCents' => (int) $d['amount_cents'], 'expiresAt' => $d['expires_at'], 'event' => ['title' => $d['title'], 'startsAt' => $d['starts_at'], 'venue' => $d['venue_name']],
        'order' => $d['reference'], 'items' => $items, 'balanceCents' => bal_spendable($u['id']), 'test' => pay_test()];
}
function bal_door_approve(array $u, string $token): array
{
    $d = bal_door_find($token);
    if ($d['status'] !== 'pending') throw conflict($d['status'] === 'paid' ? 'This has already been paid.' : 'This payment code has expired. Ask the seller to show a new one.', 'door_wallet_closed');
    return tx(function () use ($u, $d) {
        // Used once: a second approval at the same moment finds it taken.
        if (affected("UPDATE door_wallet_requests SET status = 'paid', payer_id = ?, updated_at = ? WHERE id = ? AND status = 'pending'", [$u['id'], now_iso(), $d['id']]) !== 1) {
            throw conflict('This payment code has already been used.', 'door_wallet_closed');
        }
        $r = bal_pay_order($d['order_id'], $u, 'door', 'Box office');
        if (!$r['paid']) throw conflict('Your wallet has ' . format_zar($r['balanceCents']) . '. Top up by card first, then scan again.', 'balance_short', ['shortCents' => $r['shortCents']]);
        audit('door_wallet.paid', ['actor' => $u, 'entityType' => 'order', 'entityId' => $d['order_id'], 'organiserId' => val('SELECT organiser_id FROM events WHERE id = ?', [$d['event_id']]),
            'details' => ['reference' => $d['reference'], 'amount' => (int) $d['amount_cents'], 'cashierId' => $d['cashier_id']]]);
        return ['paid' => true, 'reference' => $d['reference'], 'totalCents' => (int) $d['amount_cents'], 'balanceCents' => $r['balanceCents']];
    });
}
// The seller's screen asks every few seconds. Payment state only, never who paid.
function bal_door_status(array $u, string $eventId, string $requestId): array
{
    $d = row('SELECT d.*, o.reference, o.status AS order_status FROM door_wallet_requests d JOIN orders o ON o.id = d.order_id WHERE d.id = ? AND d.event_id = ?', [$requestId, $eventId]);
    if (!$d || ($d['cashier_id'] !== $u['id'] && !in_array((row('SELECT role FROM organiser_members WHERE organiser_id = (SELECT organiser_id FROM events WHERE id = ?) AND user_id = ?', [$eventId, $u['id']])['role'] ?? ''), ['owner', 'manager'], true))) {
        throw not_found('Wallet payment not found.');
    }
    if ($d['status'] === 'pending' && to_unix($d['expires_at']) <= microtime(true)) {
        q("UPDATE door_wallet_requests SET status = 'expired', updated_at = ? WHERE id = ? AND status = 'pending'", [now_iso(), $d['id']]);
        $d['status'] = 'expired';
    }
    return ['status' => $d['order_status'] === 'paid' ? 'paid' : $d['status'], 'reference' => $d['reference'], 'totalCents' => (int) $d['amount_cents'], 'expiresAt' => $d['expires_at']];
}

// ---------------- Pay codes: pay a stall by showing a QR ----------------
// The customer opens a pay code on their own phone and the stall's till scans
// it with its camera. A code is random, stored only as a hash, works once and
// for two minutes, and a new one cancels the old. Larger sales still need the
// spending PIN, as with a wristband. The sale itself is pos_charge().
const BAL_PAYCODE_SECONDS = 120;
const BAL_PAYCODE_RE = '/^TRP1\.([A-Za-z0-9_-]{32})$/';
function bal_paycode_like(string $input): bool { return (bool) preg_match(BAL_PAYCODE_RE, trim($input)); }
function bal_paycode_find(string $input): ?array
{
    if (!preg_match(BAL_PAYCODE_RE, trim($input), $m)) return null;
    return row('SELECT * FROM account_pay_codes WHERE token_hash = ?', [sha256($m[1])]);
}
function bal_paycode_create(array $u): array
{
    bal_require();
    return tx(function () use ($u) {
        $now = now_iso();
        q("UPDATE account_pay_codes SET status = 'cancelled', updated_at = ? WHERE user_id = ? AND status = 'pending'", [$now, $u['id']]);
        $token = random_token(24);
        $id = uuid();
        $expires = iso_in(BAL_PAYCODE_SECONDS);
        insert('account_pay_codes', ['id' => $id, 'token_hash' => sha256($token), 'user_id' => $u['id'], 'status' => 'pending', 'sale_id' => null,
            'expires_at' => $expires, 'created_at' => $now, 'updated_at' => $now]);
        // Only the picture leaves the server; the code itself is not sent as text.
        return ['id' => $id, 'qrDataUrl' => 'data:image/svg+xml;base64,' . base64_encode(tr_qr_svg("TRP1.$token", ['margin' => 3])), 'expiresAt' => $expires,
            'balanceCents' => bal_spendable($u['id']), 'test' => pay_test()];
    });
}
function bal_paycode_view(array $u, string $id): array
{
    $c = row('SELECT * FROM account_pay_codes WHERE id = ? AND user_id = ?', [$id, $u['id']]);
    if (!$c) throw not_found('Pay code not found.');
    if ($c['status'] === 'pending' && to_unix($c['expires_at']) <= microtime(true)) {
        q("UPDATE account_pay_codes SET status = 'expired', updated_at = ? WHERE id = ? AND status = 'pending'", [now_iso(), $c['id']]);
        $c['status'] = 'expired';
    }
    $out = ['id' => $c['id'], 'status' => $c['status'], 'expiresAt' => $c['expires_at'], 'balanceCents' => bal_spendable($u['id'])];
    if ($c['sale_id']) {
        $s = row('SELECT s.reference, s.status, s.total_cents, v.name AS vendor FROM pos_sales s JOIN vendors v ON v.id = s.vendor_id WHERE s.id = ?', [$c['sale_id']]);
        if ($s) $out['sale'] = ['reference' => $s['reference'], 'status' => $s['status'], 'totalCents' => (int) $s['total_cents'], 'vendor' => $s['vendor']];
    }
    return $out;
}
function bal_paycode_cancel(array $u, string $id): array
{
    if (!row('SELECT id FROM account_pay_codes WHERE id = ? AND user_id = ?', [$id, $u['id']])) throw not_found('Pay code not found.');
    q("UPDATE account_pay_codes SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = 'pending'", [now_iso(), $id]);
    return bal_paycode_view($u, $id);
}
