<?php
// /api/admin/ai-gateway/* — AI providers (lib/aigw.php). Admins change settings
// and run tests; anyone who can stop the Copilot can stop a provider. Keys are
// saved under Integrations and never come back here: only whether each is set.
declare(strict_types=1);

function aigw_route_provider(string $p): string
{
    if (!isset(AIGW_PROVIDERS[$p])) throw not_found('Unknown AI provider.');
    return $p;
}
route('GET', '/api/admin/ai-gateway', function () {
    require_role('admin');
    return aigw_public();
});
// Gateway switch, routes per feature, the gateway's own budget and the breaker rules.
route('PUT', '/api/admin/ai-gateway', function () {
    $u = require_role('admin');
    $b = body();
    $c = check($b, ['enabled' => R::bool(), 'dailyRandCents' => R::int(['min' => 0, 'max' => 10000000]), 'monthlyRandCents' => R::int(['min' => 0, 'max' => 100000000]),
        'breakerFailures' => R::int(['min' => 1, 'max' => 20]), 'breakerCooldownSeconds' => R::int(['min' => 10, 'max' => 3600]), 'retries' => R::int(['min' => 0, 'max' => 2]),
        'smartBudgetPercent' => R::int(['min' => 1, 'max' => 90])]);
    $s = aigw_settings();
    $routes = $s['routes'];
    $provs = array_keys(AIGW_PROVIDERS);
    foreach (AIGW_FUNCTIONS as $fn => $label) {
        if (!isset($b['routes'][$fn])) continue;
        $r = check($b['routes'][$fn], ['enabled' => R::bool(), 'mode' => R::oneOf(array_keys(AIGW_MODES)), 'primary' => R::oneOf($provs), 'secondary' => R::oneOf(array_merge([''], $provs), ['optional' => true, 'fallback' => '']),
            'maxSeconds' => R::int(['min' => 5, 'max' => 120]), 'maxOutputTokens' => R::int(['min' => 256, 'max' => 32000])]);
        if ($r['secondary'] === $r['primary']) $r['secondary'] = '';
        if ($r['mode'] !== 'manual' && $r['secondary'] === '') throw invalid(["routes.$fn.secondary" => "$label: choose a backup provider for this mode, or use Manual."]);
        if ($r['enabled']) foreach (array_filter([$r['primary'], $r['secondary']]) as $p) {
            $why = aigw_unusable($p, $s);
            if ($why !== null && $why !== 'breaker') throw invalid(["routes.$fn" => "$label: " . AIGW_PROVIDERS[$p] . ' cannot answer yet (' . str_replace('_', ' ', $why) . '). Finish its checks and switch it on first.']);
        }
        $routes[$fn] = $r;
    }
    $next = aigw_save(['routes' => $routes] + $c + $s, $u['id']);
    audit('aigw.settings_saved', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => 'aigw',
        'details' => ['enabled' => $next['enabled'], 'routes' => array_map(fn($r) => array_intersect_key($r, ['enabled' => 1, 'mode' => 1, 'primary' => 1, 'secondary' => 1]), $next['routes'])]]);
    return aigw_public();
});
route('PUT', '/api/admin/ai-gateway/providers/:p', function ($a) {
    $u = require_role('admin');
    $p = aigw_route_provider($a['p']);
    $c = check(body(), ['enabled' => R::bool(), 'model' => R::str(['optional' => true, 'fallback' => '', 'max' => 100, 'pattern' => '/^[A-Za-z0-9][A-Za-z0-9._:-]{1,100}$/', 'message' => 'Letters, numbers, dots, dashes and colons only.']),
        'inputCentsPerMillion' => R::int(['min' => 0, 'max' => 1000000]), 'outputCentsPerMillion' => R::int(['min' => 0, 'max' => 1000000]),
        'dailyRandCents' => R::int(['min' => 0, 'max' => 10000000]), 'monthlyRandCents' => R::int(['min' => 0, 'max' => 100000000]),
        'personalData' => R::bool(), 'effort' => R::oneOf(AIGW_EFFORTS, ['optional' => true, 'fallback' => '']), 'refusalFallback' => R::bool()]);
    if ($p !== 'anthropic') { unset($c['refusalFallback']); }
    $s = aigw_settings();
    $was = $s['providers'][$p];
    $try = $s;
    $try['providers'][$p] = array_merge($was, $c);
    // Switched on only with every readiness check passed for the values being saved.
    if ($c['enabled'] && empty($was['enabled'])) {
        $missing = array_values(array_filter(aigw_readiness($p, $try), fn($x) => !$x['ok']));
        if ($missing) throw invalid(['enabled' => AIGW_PROVIDERS[$p] . ' cannot be switched on yet: ' . implode('; ', array_map(fn($x) => $x['detail'], $missing)) . '.']);
    }
    $next = aigw_save($try, $u['id']);
    audit('aigw.provider_saved', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => "aigw.$p",
        'details' => ['enabled' => (bool) $c['enabled'], 'model' => aigw_model($p, $next), 'personalData' => (bool) $c['personalData'], 'dailyRandCents' => $c['dailyRandCents'], 'monthlyRandCents' => $c['monthlyRandCents']]]);
    return aigw_public();
});
route('POST', '/api/admin/ai-gateway/providers/:p/test', function ($a) {
    $u = require_role('admin');
    $p = aigw_route_provider($a['p']);
    $kind = check(body(), ['kind' => R::oneOf(['connection', 'function'])])['kind'];
    limit('aigwtest', 30, 3600, $u['id']);
    @set_time_limit(120);
    $r = aigw_test($p, $kind);
    audit('aigw.tested', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => "aigw.$p", 'details' => ['kind' => $kind, 'ok' => $r['ok'], 'model' => $r['model'], 'environment' => $r['env']]]);
    return ['result' => $r] + aigw_public();
});
route('POST', '/api/admin/ai-gateway/providers/:p/discover', function ($a) {
    $u = require_role('admin');
    $p = aigw_route_provider($a['p']);
    limit('aigwdisc', 20, 3600, $u['id']);
    try { $list = aigw_discover($p); }
    catch (AiError $e) { throw new AppError(502, 'provider_error', AIGW_PROVIDERS[$p] . ' did not list its models: ' . aigw_scrub($e->getMessage(), 200)); }
    aigw_provider_save($p, ['catalog' => ['at' => now_iso(), 'env' => aigw_env(), 'models' => $list]], $u['id']);
    audit('aigw.models_listed', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => "aigw.$p", 'details' => ['count' => count($list)]]);
    return aigw_public();
});
route('POST', '/api/admin/ai-gateway/providers/:p/stop', function ($a) {
    $u = require_role('admin', 'support', 'finance');
    $p = aigw_route_provider($a['p']);
    aigw_provider_save($p, ['stopped' => true, 'stoppedAt' => now_iso(), 'stoppedBy' => $u['fullName'] ?? $u['email']], $u['id']);
    aigw_log('emergency_stop', ['provider' => $p]);
    audit('aigw.emergency_stop', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => "aigw.$p"]);
    return has_role($u, 'admin') ? aigw_public() : ['ok' => true];
});
route('POST', '/api/admin/ai-gateway/providers/:p/start', function ($a) {
    $u = require_role('admin');
    $p = aigw_route_provider($a['p']);
    aigw_provider_save($p, ['stopped' => false, 'stoppedAt' => null, 'stoppedBy' => null], $u['id']);
    aigw_log('restarted', ['provider' => $p]);
    audit('aigw.restarted', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => "aigw.$p"]);
    return aigw_public();
});
route('POST', '/api/admin/ai-gateway/providers/:p/breaker-reset', function ($a) {
    $u = require_role('admin');
    $p = aigw_route_provider($a['p']);
    aigw_breaker_reset($p);
    aigw_log('breaker_reset', ['provider' => $p]);
    audit('aigw.breaker_reset', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => "aigw.$p"]);
    return aigw_public();
});
