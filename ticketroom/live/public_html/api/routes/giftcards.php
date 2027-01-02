<?php
// TicketRoom gift cards: buy one for someone, add one to your wallet, and the
// admin list. The rules live in lib/giftcards.php.

function gift_customer(): array
{
    $u = bal_customer();
    if ((int) ($u['guest'] ?? 0) === 1) throw forbidden('Create a TicketRoom account to use gift cards.');
    return $u;
}

// What the gift card page needs before anyone signs in.
route('GET', '/api/public/gift-cards', function () {
    $s = gift_settings();
    return ['enabled' => gift_ready(), 'minCents' => $s['minCents'], 'maxCents' => $s['maxCents'], 'validYears' => GIFT_YEARS,
        'presets' => array_values(array_filter([10000, 20000, 50000, 100000], fn($c) => $c >= $s['minCents'] && $c <= $s['maxCents'])), 'test' => pay_test()];
});
route('POST', '/api/me/gift-cards', function () {
    $u = gift_customer();
    limit('giftbuy', 10, 3600, $u['id']);
    $b = check(body(), ['amountCents' => R::int(['min' => 100, 'max' => 10000000]), 'recipientName' => R::str(['max' => 60]), 'recipientEmail' => R::email(),
        'gift' => R::bool(['optional' => true, 'fallback' => false]), 'fromName' => R::str(['optional' => true, 'min' => 0, 'max' => 60]),
        'message' => R::text(['optional' => true, 'max' => 200]), 'sendOn' => R::str(['optional' => true, 'min' => 0, 'max' => 10]), 'idempotencyKey' => R::idemKey()]);
    return gift_buy_start($u, $b, $b['idempotencyKey']);
});
route('GET', '/api/me/gift-cards', function () {
    $u = gift_customer();
    return ['cards' => gift_bought_by($u['id']), 'enabled' => gift_ready()];
});
// Guessing codes: 10 tries an hour per account and 30 per network, on top of
// the 80-bit code itself.
route('POST', '/api/me/gift-cards/redeem', function () {
    $u = gift_customer();
    limit('giftredeem', 10, 3600, $u['id']);
    limit('giftredeemip', 30, 3600);
    $b = check(body(), ['code' => R::str(['max' => 40])]);
    return gift_redeem($u, $b['code']);
});

route('GET', '/api/admin/gift-cards', function () {
    adm_any();
    $status = (string) qs('status', '');
    if ($status !== '' && !in_array($status, ['pending', 'active', 'redeemed', 'cancelled', 'expired'], true)) $status = '';
    return gift_admin_list(adm_search('q'), $status);
});
route('POST', '/api/admin/gift-cards/:id/resend', function ($a) {
    $u = adm_admin_or_support();
    limit('giftresend', 30, 3600, $u['id']);
    $b = check(body(), ['email' => R::email(['optional' => true])]);
    return ['card' => gift_resend($u, (string) $a['id'], $b['email'] ?? null)];
});
// Refunds go through finance like every other refund.
route('POST', '/api/admin/gift-cards/:id/cancel', function ($a) {
    $u = require_role('admin', 'finance');
    $b = check(body(), ['refund' => R::bool(), 'reason' => R::str(['min' => 3, 'max' => 200])]);
    return gift_cancel($u, (string) $a['id'], $b['refund'], $b['reason']);
});
