<?php
// TicketRoom gift cards: bought by card, sent by email, added to the
// recipient's TicketRoom wallet, spent on any event like the rest of it.
//
// Buying:     a signed-in customer pays by card. The payment travels on the
//             wallet's top-up rails (an account_topups row and a payments row
//             with purpose 'topup'), so the payment page, the providers and
//             their confirmations work exactly as for a top-up. The top-up is
//             linked from gift_cards.topup_id and never lands on the buyer's
//             own balance: bal_topup_confirm() hands it to gift_activate().
// Sending:    the code goes to the recipient by email once the payment is
//             confirmed, or on the day the buyer chose (job 'gift-cards').
// Redeeming:  the recipient signs in and adds the code to their wallet. Once
//             there it is wallet money for tickets, box office and stalls, but
//             it never goes back to a card: only card top-ups can
//             (bal_card_payments() leaves gift purchases out).
// Codes:      16 characters from 32 (80 bits), stored encrypted (to resend)
//             and as a keyed hash (to look up), never in plain text.
// Validity:   three years from purchase (Consumer Protection Act, section 63).
// Books:      a sale debits provider:<p> and credits 'giftcards' (what
//             TicketRoom owes card holders). Adding a card to a wallet moves it
//             from 'giftcards' to account:<user>. A card that expires unused
//             goes to revenue:gift_cards_expired; a cancelled one is refunded to
//             the buyer's card through finance.
// Switched off until an admin turns it on (Settings, TicketRoom wallet), and
// only while the wallet itself is on.

const GIFT_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const GIFT_YEARS = 3;
const GIFT_TZ = 'Africa/Johannesburg';

function gift_settings(): array
{
    $s = bal_settings();
    return ['enabled' => !empty($s['giftCards']), 'minCents' => (int) ($s['giftMinCents'] ?? 5000), 'maxCents' => (int) ($s['giftMaxCents'] ?? 500000)];
}
// Selling needs the switch; adding a card already bought to a wallet needs only the wallet.
function gift_ready(): bool { return bal_ready() && gift_settings()['enabled']; }
function gift_require(): void
{
    if (!gift_ready()) throw conflict('TicketRoom gift cards are not on sale right now.', 'gifts_disabled');
}

// ------------------------------------------------------------------ codes
function gift_code_new(): string
{
    $c = '';
    for ($i = 0; $i < 16; $i++) $c .= GIFT_ALPHABET[random_int(0, 31)];
    return $c;
}
function gift_code_norm(string $s): string { return strtoupper((string) preg_replace('/[^A-Za-z0-9]/', '', $s)); }
function gift_code_show(string $norm): string { return implode('-', str_split($norm, 4)); }
function gift_code_hash(string $norm): string { return hash_hmac('sha256', 'gift:' . $norm, hex2bin(key_hex('data'))); }
function gift_today(): string { return (new DateTimeImmutable('now', new DateTimeZone(GIFT_TZ)))->format('Y-m-d'); }

function gift_for_topup(?string $topupId): ?array
{
    return $topupId ? row('SELECT * FROM gift_cards WHERE topup_id = ?', [$topupId]) : null;
}
// What the buyer sees of a card they bought (never the code).
function gift_out(array $g): array
{
    return ['reference' => $g['reference'], 'amountCents' => (int) $g['amount_cents'], 'status' => $g['status'], 'recipientName' => $g['recipient_name'],
        'recipientEmail' => $g['recipient_email'], 'fromName' => $g['from_name'], 'sendOn' => $g['send_on'], 'sentAt' => $g['sent_at'],
        'redeemedAt' => $g['redeemed_at'], 'expiresAt' => $g['expires_at'], 'last4' => $g['code_last4'], 'test' => (int) $g['test'] === 1, 'createdAt' => $g['created_at']];
}

// ------------------------------------------------------------------ buying
function gift_buy_start(array $u, array $b, string $idem): array
{
    gift_require();
    $s = gift_settings();
    $amount = (int) $b['amountCents'];
    if ($amount < $s['minCents'] || $amount > $s['maxCents']) {
        throw invalid(['amountCents' => 'Choose an amount from ' . rand_short($s['minCents']) . ' to ' . rand_short($s['maxCents']) . '.']);
    }
    $name = email_safe_name($b['recipientName'], 60);
    if (mb_strlen($name) < 2) throw invalid(['recipientName' => 'Type the name of the person it is for.']);
    $email = strtolower(trim((string) $b['recipientEmail']));
    $gift = !empty($b['gift']);
    $from = $gift ? email_safe_name((string) ($b['fromName'] ?? ''), 60) : '';
    $message = $gift ? email_safe_name((string) ($b['message'] ?? ''), 200) : '';
    if ($gift && mb_strlen($from) < 2) throw invalid(['fromName' => 'Say who it is from.']);
    $sendOn = $gift && !empty($b['sendOn']) ? (string) $b['sendOn'] : null;
    if ($sendOn !== null) {
        $today = gift_today();
        $last = (new DateTimeImmutable($today))->modify('+1 year')->format('Y-m-d');
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $sendOn) || $sendOn < $today || $sendOn > $last) throw invalid(['sendOn' => 'Choose a day from today up to a year ahead.']);
        if ($sendOn === $today) $sendOn = null;
    }
    $test = pay_test();
    $made = tx(function () use ($u, $amount, $name, $email, $gift, $from, $message, $sendOn, $idem, $test) {
        $prior = row('SELECT * FROM account_topups WHERE user_id = ? AND idempotency_key = ?', [$u['id'], $idem]);
        if ($prior) return ['topup' => $prior, 'replay' => true];
        // Real money: up to 5 cards and R10 000 a day per buyer (stolen cards
        // are the risk with gift cards everywhere).
        if (!$test) {
            $day = row("SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents),0) AS c FROM gift_cards WHERE buyer_user_id = ? AND test = 0 AND status IN ('pending','active','redeemed') AND created_at > ?", [$u['id'], iso_in(-86400)]);
            if ((int) $day['n'] >= 5 || (int) $day['c'] + $amount > 1000000) throw conflict('That is the most gift cards one account can buy in a day. Please try again tomorrow, or contact us for a bigger order.', 'gift_daily_limit');
        }
        $now = now_iso();
        $t = insert('account_topups', ['id' => uuid(), 'reference' => reference('GC'), 'user_id' => $u['id'], 'amount_cents' => $amount, 'status' => 'pending',
            'idempotency_key' => $idem, 'return_path' => '/account#/balance', 'test' => $test ? 1 : 0, 'created_at' => $now]);
        $p = insert('payments', ['id' => uuid(), 'order_id' => null, 'purpose' => 'topup', 'topup_id' => null, 'account_topup_id' => $t['id'], 'provider' => pay_provider(), 'environment' => pay_mode(),
            'amount_cents' => $amount, 'status' => 'initiated', 'created_at' => $now, 'updated_at' => $now]);
        do { $code = gift_code_new(); } while (val('SELECT 1 FROM gift_cards WHERE code_hash = ?', [gift_code_hash($code)]));
        $g = insert('gift_cards', ['id' => uuid(), 'reference' => $t['reference'], 'code_hash' => gift_code_hash($code), 'code_enc' => encrypt_str($code), 'code_last4' => substr($code, -4),
            'amount_cents' => $amount, 'buyer_user_id' => $u['id'], 'topup_id' => $t['id'], 'recipient_name' => $name, 'recipient_email' => $email,
            'from_name' => $gift ? $from : null, 'message' => $gift && $message !== '' ? $message : null, 'send_on' => $sendOn, 'status' => 'pending',
            'test' => $test ? 1 : 0, 'created_at' => $now, 'updated_at' => $now]);
        audit('gift.started', ['actor' => $u, 'entityType' => 'gift_card', 'entityId' => $g['id'], 'details' => ['reference' => $g['reference'], 'amount' => $amount, 'test' => $test]]);
        return ['topup' => $t, 'payment' => $p, 'gift' => $g];
    });
    if (!empty($made['replay'])) {
        $p = row('SELECT * FROM payments WHERE account_topup_id = ? ORDER BY created_at DESC LIMIT 1', [$made['topup']['id']]);
        $again = $p && $p['status'] === 'pending' && $p['provider'] !== 'yoco';
        $url = !$again ? null : ($p['provider'] === 'peach' ? ($p['checkout_url'] ?? null) : topup_pay_url($p));
        return ['gift' => gift_out(gift_for_topup($made['topup']['id'])), 'replay' => true, 'payment' => ['status' => $p['status'] ?? null, 'method' => 'card', 'redirectUrl' => $url]];
    }
    return ['gift' => gift_out($made['gift']), 'payment' => bal_topup_checkout($made['topup'], $made['payment'])];
}

// Called from bal_topup_confirm() inside payment_apply()'s transaction, only on
// a verified confirmation. Safe to call twice.
function gift_activate(array $g, array $p): void
{
    $test = $p['environment'] !== 'live';
    $amount = (int) $g['amount_cents'];
    $expires = iso_at(time() + GIFT_YEARS * 365 * 86400 + 86400);
    if (affected("UPDATE gift_cards SET status = 'active', expires_at = ?, test = ?, updated_at = ? WHERE id = ? AND status = 'pending'", [$expires, $test ? 1 : 0, now_iso(), $g['id']]) !== 1) return;
    ledger_post('gift_card_sold', $g['reference'], [['provider:' . $p['provider'], $amount], ['giftcards', -$amount]], $test);
    $buyer = row('SELECT email, full_name FROM users WHERE id = ?', [$g['buyer_user_id']]);
    $g = row('SELECT * FROM gift_cards WHERE id = ?', [$g['id']]);
    outbox_enqueue(['to' => $buyer['email'], 'userId' => $g['buyer_user_id']] + tpl('giftBought', ['name' => $buyer['full_name'], 'friendName' => $g['recipient_name'],
        'email' => $g['recipient_email'], 'amountCents' => $amount, 'reference' => $g['reference'], 'sendOn' => $g['send_on'], 'test' => $test]));
    audit('gift.sold', ['entityType' => 'gift_card', 'entityId' => $g['id'], 'details' => ['reference' => $g['reference'], 'amount' => $amount, 'test' => $test]]);
    if ($g['send_on'] === null || $g['send_on'] <= gift_today()) gift_deliver($g);
}
// A gift card payment that failed or was cancelled at the provider.
function gift_payment_closed(string $topupId): void
{
    q("UPDATE gift_cards SET status = 'failed', updated_at = ? WHERE topup_id = ? AND status = 'pending'", [now_iso(), $topupId]);
}

// The email with the code. Once per card unless an admin sends it again.
function gift_deliver(array $g, bool $again = false): bool
{
    if ($g['status'] !== 'active') return false;
    if (!$again && affected('UPDATE gift_cards SET sent_at = ?, updated_at = ? WHERE id = ? AND sent_at IS NULL', [now_iso(), now_iso(), $g['id']]) !== 1) return false;
    if ($again) q('UPDATE gift_cards SET sent_at = ?, updated_at = ? WHERE id = ?', [now_iso(), now_iso(), $g['id']]);
    $code = decrypt_str((string) $g['code_enc']);
    outbox_enqueue(['to' => $g['recipient_email']] + tpl('giftReceived', ['name' => $g['recipient_name'], 'fromName' => $g['from_name'] ?? '', 'gift' => $g['from_name'] !== null,
        'message' => (string) ($g['message'] ?? ''), 'amountCents' => (int) $g['amount_cents'], 'code' => gift_code_show($code),
        'expires' => sa_time((string) $g['expires_at'], 'j F Y'), 'test' => (int) $g['test'] === 1]));
    return true;
}

// Job: cards whose day has come, and cards past their end date.
function gift_due(): void
{
    foreach (rows("SELECT * FROM gift_cards WHERE status = 'active' AND sent_at IS NULL AND send_on IS NOT NULL AND send_on <= ? LIMIT 200", [gift_today()]) as $g) {
        try { gift_deliver($g); } catch (Throwable $e) { error_log('[gift] deliver ' . $g['reference'] . ': ' . $e->getMessage()); }
    }
    foreach (rows("SELECT * FROM gift_cards WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at < ? LIMIT 200", [now_iso()]) as $g) {
        tx(function () use ($g) {
            if (affected("UPDATE gift_cards SET status = 'expired', updated_at = ? WHERE id = ? AND status = 'active'", [now_iso(), $g['id']]) !== 1) return;
            ledger_post('gift_card_expired', $g['reference'], [['giftcards', (int) $g['amount_cents']], ['revenue:gift_cards_expired', -(int) $g['amount_cents']]], (int) $g['test'] === 1);
            audit('gift.expired', ['entityType' => 'gift_card', 'entityId' => $g['id'], 'details' => ['reference' => $g['reference'], 'amount' => (int) $g['amount_cents']]]);
        });
    }
}

// ------------------------------------------------------------------ redeeming
function gift_redeem(array $u, string $input): array
{
    bal_require();
    $norm = gift_code_norm($input);
    $bad = fn() => conflict("That code doesn't match a TicketRoom gift card. Check it against the email and try again.", 'gift_not_found', ['code' => 'Check the code.']);
    if (strlen($norm) !== 16) throw $bad();
    return tx(function () use ($u, $norm, $bad) {
        $g = row('SELECT * FROM gift_cards WHERE code_hash = ?', [gift_code_hash($norm)]);
        if (!$g) throw $bad();
        $test = pay_test();
        $why = ['pending' => "This gift card hasn't been paid for yet.", 'failed' => "This gift card's payment didn't go through, so it can't be used.",
            'redeemed' => 'This gift card has already been added to a TicketRoom wallet.', 'cancelled' => 'This gift card was cancelled.',
            'expired' => 'This gift card has expired.'][$g['status']] ?? null;
        if ($why) throw conflict($why, 'gift_' . $g['status']);
        if ((int) $g['test'] === 1 && !$test) throw conflict('This was a TEST gift card, made while payments were in test mode. It has no real value.', 'gift_test');
        if ((int) $g['test'] === 0 && $test) throw conflict('TicketRoom payments are in test mode right now. Add this gift card once they are live again.', 'gift_live_in_test');
        $amount = (int) $g['amount_cents'];
        $cap = (int) bal_settings()['maxBalanceCents'];
        if (bal_spendable($u['id'], $test) + $amount > $cap) {
            throw conflict('Your TicketRoom wallet can hold up to ' . rand_short($cap) . '. Spend some of your balance first, then add this gift card.', 'balance_cap');
        }
        $now = now_iso();
        if (affected("UPDATE gift_cards SET status = 'redeemed', redeemed_by = ?, redeemed_at = ?, updated_at = ? WHERE id = ? AND status = 'active'", [$u['id'], $now, $now, $g['id']]) !== 1) {
            throw conflict('This gift card has already been added to a TicketRoom wallet.', 'gift_redeemed');
        }
        bal_credit($u['id'], $amount, $test);
        bal_move($u['id'], 'gift', $amount, $test, ['reference' => $g['reference'], 'note' => $g['from_name'] ? 'Gift card from ' . $g['from_name'] : 'Gift card']);
        ledger_post('gift_card_redeemed', $g['reference'], [['giftcards', $amount], [bal_account($u['id']), -$amount]], $test);
        audit('gift.redeemed', ['actor' => $u, 'entityType' => 'gift_card', 'entityId' => $g['id'], 'details' => ['reference' => $g['reference'], 'amount' => $amount]]);
        return ['amountCents' => $amount, 'fromName' => $g['from_name'], 'balanceCents' => bal_spendable($u['id'], $test)];
    });
}

// ------------------------------------------------------------------ cancelling
// Admin: an unused card is cancelled. With a refund, it waits for finance as a
// refund to the buyer's card; turned down, the card works again. Without (for
// example after a chargeback), what was owed on it is released.
function gift_cancel(array $actor, string $id, bool $refund, string $reason): array
{
    return tx(function () use ($actor, $id, $refund, $reason) {
        $g = row('SELECT * FROM gift_cards WHERE id = ?', [$id]);
        if (!$g) throw not_found('Gift card not found.');
        if ($g['status'] !== 'active') throw conflict('Only a gift card that is paid for and not yet used can be cancelled.', 'gift_not_active');
        $p = row("SELECT * FROM payments WHERE account_topup_id = ? AND status IN ('confirmed','partially_refunded') ORDER BY created_at DESC LIMIT 1", [$g['topup_id']]);
        if (!$p) throw conflict('The payment for this gift card could not be found.', 'gift_no_payment');
        $now = now_iso();
        $refundRow = null;
        if ($refund) {
            $refundRow = insert('refunds', ['id' => uuid(), 'reference' => reference('RF'), 'order_id' => null, 'payment_id' => $p['id'], 'amount_cents' => (int) $g['amount_cents'], 'fee_refund_cents' => 0,
                'kind' => 'wallet_balance', 'reason' => "Gift card {$g['reference']} cancelled: $reason", 'status' => 'requested', 'requested_by' => $actor['id'], 'event_id' => null,
                'user_id' => $g['buyer_user_id'], 'created_at' => $now, 'updated_at' => $now]);
        } else {
            ledger_post('gift_card_cancelled', $g['reference'], [['giftcards', (int) $g['amount_cents']], ['revenue:gift_cards_cancelled', -(int) $g['amount_cents']]], (int) $g['test'] === 1);
        }
        q("UPDATE gift_cards SET status = 'cancelled', refund_id = ?, updated_at = ? WHERE id = ?", [$refundRow['id'] ?? null, $now, $g['id']]);
        audit('gift.cancelled', ['actor' => $actor, 'entityType' => 'gift_card', 'entityId' => $g['id'], 'details' => ['reference' => $g['reference'], 'refund' => $refundRow['reference'] ?? null, 'reason' => $reason]]);
        return ['reference' => $g['reference'], 'refund' => $refundRow ? ['reference' => $refundRow['reference'], 'status' => $refundRow['status']] : null];
    });
}
// Inside refund_complete()'s transaction (from bal_withdraw_completed()).
function gift_refund_completed(array $g, array $r, array $p): void
{
    $amount = (int) $r['amount_cents'];
    ledger_post('gift_card_refunded', $r['reference'], [['giftcards', $amount], ['provider:' . $p['provider'], -$amount]], $p['environment'] !== 'live');
    $u = row('SELECT email, full_name FROM users WHERE id = ?', [$g['buyer_user_id']]);
    outbox_enqueue(['to' => $u['email'], 'userId' => $g['buyer_user_id']] + tpl('giftRefunded', ['name' => $u['full_name'], 'reference' => $g['reference'], 'amountCents' => $amount]));
}
// Finance turned the refund down: the card works again.
function gift_refund_rejected(array $g): void
{
    q("UPDATE gift_cards SET status = 'active', refund_id = NULL, updated_at = ? WHERE id = ? AND status = 'cancelled'", [now_iso(), $g['id']]);
}
// The gift card behind a refund, if it is one.
function gift_for_refund(array $r): ?array
{
    return row('SELECT g.* FROM gift_cards g JOIN payments p ON p.account_topup_id = g.topup_id WHERE p.id = ?', [$r['payment_id']]);
}

// ------------------------------------------------------------------ lists and books
function gift_bought_by(string $userId): array
{
    return array_map('gift_out', rows("SELECT * FROM gift_cards WHERE buyer_user_id = ? AND status <> 'failed' AND (status <> 'pending' OR created_at > ?) ORDER BY created_at DESC LIMIT 50", [$userId, iso_in(-3600)]));
}
// What the books say TicketRoom owes gift card holders must match the cards
// that can still be used, plus cancelled ones whose refund is still on its way.
function gift_ledger_check(): array
{
    $ledger = -(int) val("SELECT COALESCE(SUM(amount_cents),0) FROM ledger_entries WHERE account = 'giftcards'");
    $expected = (int) val("SELECT COALESCE(SUM(g.amount_cents),0) FROM gift_cards g LEFT JOIN refunds r ON r.id = g.refund_id
                            WHERE g.test = 0 AND (g.status = 'active' OR (g.status = 'cancelled' AND r.status IN ('requested','processing','manual_pending','failed')))");
    return ['account' => 'gift cards', 'ledgerCents' => $ledger, 'expectedCents' => $expected, 'ok' => $ledger === $expected];
}
function gift_admin_list(string $q = '', string $status = ''): array
{
    $where = ['1 = 1']; $p = [];
    if ($status !== '') { $where[] = 'g.status = ?'; $p[] = $status; }
    if ($q !== '') { $where[] = '(g.reference = ? OR g.recipient_email = ? OR u.email = ? OR g.code_last4 = ?)'; array_push($p, strtoupper($q), strtolower($q), strtolower($q), strtoupper($q)); }
    $list = rows('SELECT g.*, u.email AS buyer_email, u.full_name AS buyer_name, r.reference AS refund_reference, r.status AS refund_status FROM gift_cards g JOIN users u ON u.id = g.buyer_user_id
                  LEFT JOIN refunds r ON r.id = g.refund_id WHERE ' . implode(' AND ', $where) . " AND g.status <> 'failed' AND (g.status <> 'pending' OR g.created_at > ?) ORDER BY g.created_at DESC LIMIT 200", array_merge($p, [iso_in(-3600)]));
    $t = row("SELECT COALESCE(SUM(CASE WHEN status IN ('active','redeemed','expired','cancelled') THEN amount_cents ELSE 0 END),0) AS sold,
                     COALESCE(SUM(CASE WHEN status = 'active' THEN amount_cents ELSE 0 END),0) AS outstanding,
                     COALESCE(SUM(CASE WHEN status = 'redeemed' THEN amount_cents ELSE 0 END),0) AS redeemed,
                     COALESCE(SUM(CASE WHEN status = 'expired' THEN amount_cents ELSE 0 END),0) AS expired,
                     SUM(CASE WHEN status IN ('active','redeemed','expired','cancelled') THEN 1 ELSE 0 END) AS cards FROM gift_cards WHERE test = 0");
    return ['enabled' => gift_ready(), 'switchedOn' => gift_settings()['enabled'], 'walletReady' => bal_ready(),
        'totals' => ['soldCents' => (int) $t['sold'], 'outstandingCents' => (int) $t['outstanding'], 'redeemedCents' => (int) $t['redeemed'], 'expiredCents' => (int) $t['expired'], 'cards' => (int) $t['cards']],
        'books' => gift_ledger_check(),
        'cards' => array_map(fn($g) => gift_out($g) + ['id' => $g['id'], 'buyerEmail' => $g['buyer_email'], 'buyerName' => $g['buyer_name'],
            'refund' => $g['refund_reference'] ? ['reference' => $g['refund_reference'], 'status' => $g['refund_status']] : null], $list)];
}
// Admin: send the code again, to a corrected address if the buyer mistyped it.
function gift_resend(array $actor, string $id, ?string $email): array
{
    $g = row('SELECT * FROM gift_cards WHERE id = ?', [$id]);
    if (!$g) throw not_found('Gift card not found.');
    if ($g['status'] !== 'active') throw conflict('Only a gift card that is paid for and not yet used can be sent again.', 'gift_not_active');
    if ($email !== null && $email !== '' && strtolower($email) !== $g['recipient_email']) {
        q('UPDATE gift_cards SET recipient_email = ?, updated_at = ? WHERE id = ?', [strtolower($email), now_iso(), $g['id']]);
        $g['recipient_email'] = strtolower($email);
    }
    gift_deliver($g, true);
    audit('gift.resent', ['actor' => $actor, 'entityType' => 'gift_card', 'entityId' => $g['id'], 'details' => ['reference' => $g['reference'], 'to' => $g['recipient_email']]]);
    return gift_out(row('SELECT * FROM gift_cards WHERE id = ?', [$g['id']]));
}
