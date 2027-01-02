<?php
// Year in review (lib/wrapped.php): the customer's own story, and the admin
// switches, preview and numbers.
declare(strict_types=1);

// ---- customers ----
route('GET', '/api/account/wrapped', function () {
    $u = require_auth();
    $w = wrapped_for($u);
    return $w ? ['available' => true] + $w : ['available' => false];
});
route('POST', '/api/account/wrapped/seen', function () {
    $u = require_auth();
    $w = wrapped_for($u);
    if (!$w) return ['ok' => true];
    q('INSERT OR IGNORE INTO notification_log (key, created_at) VALUES (?, ?)', ["wrappedseen:{$w['year']}:{$u['id']}", now_iso()]);
    return ['ok' => true];
});

// ---- admin ----
route('GET', '/api/admin/wrapped', function () {
    require_role('admin', 'support');
    return wrapped_admin_view();
});
route('PUT', '/api/admin/wrapped', function () {
    $u = require_role('admin');
    $b = check(body(), ['enabled' => R::bool(), 'emailOn' => R::bool(), 'year' => R::int(['optional' => true, 'min' => WRAPPED_FIRST_YEAR - 1, 'max' => 2100]),
        'theme' => R::str(['optional' => true, 'max' => 20])]);
    if (!empty($b['theme']) && !isset(WRAPPED_THEMES[$b['theme']])) throw invalid(['theme' => 'Choose one of the themes.']);
    $s = wrapped_settings();
    $year = (int) ($b['year'] ?? 0) ?: null;
    if ($b['emailOn'] && !$b['enabled']) throw invalid(['emailOn' => 'Show it to customers first, then start the emails.']);
    $next = ['enabled' => $b['enabled'], 'emailOn' => $b['emailOn'], 'year' => $year, 'theme' => ($b['theme'] ?? '') ?: null] + $s;
    if ($b['enabled'] && empty($s['enabled'])) { $next['releasedAt'] = now_iso(); $next['releasedBy'] = $u['fullName'] ?? $u['email']; }
    if ($b['emailOn'] && empty($s['emailOn'])) { $next['emailStartedAt'] = now_iso(); $next['emailStartedBy'] = $u['fullName'] ?? $u['email']; }
    // The "top x%" numbers are worked out for the year when it is switched on.
    $y = wrapped_year($next);
    if ($b['enabled'] && ((int) ($s['hist']['year'] ?? 0) !== $y || empty($s['enabled']))) $next['hist'] = wrapped_histogram($y);
    wrapped_save($next, $u['id']);
    audit('wrapped.settings_saved', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => 'wrapped', 'details' => ['enabled' => $b['enabled'], 'emailOn' => $b['emailOn'], 'year' => $y, 'theme' => $next['theme']]]);
    return wrapped_admin_view();
});
route('POST', '/api/admin/wrapped/refresh', function () {
    $u = require_role('admin');
    $s = wrapped_settings();
    wrapped_save(['hist' => wrapped_histogram(wrapped_year($s))] + $s, $u['id']);
    return wrapped_admin_view();
});
// A preview: sample numbers, or one customer's real year (looked up by email).
route('POST', '/api/admin/wrapped/preview', function () {
    $u = require_role('admin', 'support');
    $b = check(body(), ['email' => R::str(['optional' => true, 'max' => 190]), 'theme' => R::str(['optional' => true, 'max' => 20]), 'year' => R::int(['optional' => true, 'min' => WRAPPED_FIRST_YEAR - 1, 'max' => 2100])]);
    $s = wrapped_settings();
    $year = (int) ($b['year'] ?? 0) ?: wrapped_year($s);
    $theme = !empty($b['theme']) && isset(WRAPPED_THEMES[$b['theme']]) ? $b['theme'] : wrapped_theme($year, $s);
    $email = trim((string) ($b['email'] ?? ''));
    if ($email === '') return ['year' => $year, 'theme' => $theme, 'themeName' => WRAPPED_THEMES[$theme], 'stats' => wrapped_sample($year), 'sample' => true];
    limit('wrappedpreview', 60, 3600, $u['id']);
    $c = user_by_email($email);
    if (!$c || account_type($c) !== 'customer') throw not_found('No customer account with that email.');
    audit('wrapped.previewed', ['actor' => $u, 'entityType' => 'user', 'entityId' => $c['id'], 'details' => ['year' => $year]]);
    return ['year' => $year, 'theme' => $theme, 'themeName' => WRAPPED_THEMES[$theme], 'stats' => wrapped_stats($c['id'], $year), 'sample' => false, 'name' => $c['full_name']];
});
