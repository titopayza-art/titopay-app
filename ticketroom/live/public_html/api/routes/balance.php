<?php
// TicketRoom wallet: the customer's balance page, card top-ups, paying an
// order from the balance, money back, and paying at the box office by QR.
// The rules live in lib/balance.php.

function bal_customer(): array
{
    $u = require_auth();
    if (account_type($u) !== 'customer') throw forbidden('The TicketRoom wallet is for customer accounts.');
    return $u;
}

route('GET', '/api/me/balance', function () {
    return bal_view(bal_customer());
});
route('POST', '/api/me/balance/topups', function () {
    $u = bal_customer();
    limit('baltopup', 10, 600, $u['id']);
    $b = check(body(), ['amountCents' => R::int(['min' => 100, 'max' => 10000000]), 'idempotencyKey' => R::idemKey(), 'returnPath' => R::str(['optional' => true, 'max' => 700])]);
    return bal_topup_start($u, $b['amountCents'], $b['idempotencyKey'], $b['returnPath'] ?? null);
});
// Pays an order the buyer already has (for example after topping up).
route('POST', '/api/me/balance/pay-order', function () {
    $u = bal_customer();
    limit('balpay', 20, 600, $u['id']);
    $b = check(body(), ['reference' => R::str(['max' => 40, 'pattern' => '/^[A-Za-z0-9-]+$/'])]);
    $o = row('SELECT id FROM orders WHERE reference = ? AND user_id = ?', [$b['reference'], $u['id']]);
    if (!$o) throw not_found('Order not found.');
    $r = bal_pay_order($o['id'], $u, 'online');
    return $r['paid'] ? ['payment' => ['method' => 'wallet', 'status' => 'confirmed', 'balanceCents' => $r['balanceCents']]]
        : ['payment' => ['method' => 'wallet', 'status' => 'short', 'balanceCents' => $r['balanceCents'], 'shortCents' => $r['shortCents']]];
});
route('POST', '/api/me/balance/withdraw', function () {
    $u = bal_customer();
    limit('balwithdraw', 5, 3600, $u['id']);
    $b = check(body(), ['amountCents' => R::int(['optional' => true, 'min' => 100, 'max' => 10000000])]);
    return bal_withdraw($u, $b['amountCents'] ?? null);
});

// The buyer's phone, after scanning the seller's QR.
route('GET', '/api/me/door-pay/:token', function ($a) {
    $u = bal_customer();
    limit('doorpayview', 30, 300, $u['id']);
    bal_require();
    return bal_door_view($u, (string) $a['token']);
});
route('POST', '/api/me/door-pay/:token/approve', function ($a) {
    $u = bal_customer();
    limit('doorpayok', 10, 300, $u['id']);
    return bal_door_approve($u, (string) $a['token']);
});
// The seller's screen waits for the buyer to approve.
route('GET', '/api/staff/events/:eventId/door-wallet/:requestId', function ($a) {
    $u = require_auth();
    event_staff_access($u, $a['eventId'], 'can_sell_tickets');
    limit('doorwalletpoll', 120, 60, $u['id']);
    return bal_door_status($u, $a['eventId'], $a['requestId']);
});

// Pay codes: a QR on the customer's phone that a stall's till scans.
route('POST', '/api/me/balance/pay-codes', function () {
    $u = bal_customer();
    limit('paycode', 20, 600, $u['id']);
    return bal_paycode_create($u);
});
route('GET', '/api/me/balance/pay-codes/:id', function ($a) {
    $u = bal_customer();
    limit('paycodeview', 240, 600, $u['id']);
    return bal_paycode_view($u, substr((string) $a['id'], 0, 40));
});
route('POST', '/api/me/balance/pay-codes/:id/cancel', function ($a) {
    $u = bal_customer();
    limit('paycodecancel', 30, 600, $u['id']);
    return bal_paycode_cancel($u, substr((string) $a['id'], 0, 40));
});

// Admin: the switch lives under Settings (accountWallet); this shows what is held.
route('GET', '/api/admin/balance', function () {
    adm_any();
    return bal_totals();
});
