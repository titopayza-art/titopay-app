<?php
// /api/admin/maps (admins; anyone on the team can stop it) and the organiser's
// venue search and saved venues (lib/maps.php). The server key never leaves
// this server; organisers get names, addresses and points only.
declare(strict_types=1);

function maps_fail(MapsError $e): AppError
{
    return new AppError($e->note === 'quota' ? 429 : 502, 'maps_' . $e->note, $e->getMessage() . ' Type the venue and address yourself; the event works the same.');
}
function maps_need(string $feature): void
{
    if (!maps_on($feature)) throw new AppError(404, 'maps_off', 'Venue search is not switched on.');
}
$mapsSession = fn() => preg_match('/^[A-Za-z0-9_-]{16,64}$/', (string) qs('session', '')) ? (string) qs('session') : throw bad('Missing search session.');

route('GET', '/api/admin/maps', function () {
    require_role('admin');
    maps_csp_sync();
    return maps_admin_view();
});
route('PUT', '/api/admin/maps', function () {
    $u = require_role('admin');
    $b = body();
    $c = check($b, ['enabled' => R::bool(), 'provider' => R::oneOf(MAPS_PROVIDERS, ['optional' => true]), 'tilesFile' => R::str(['optional' => true, 'max' => 100, 'pattern' => '#^maps/[A-Za-z0-9._-]{1,80}\.pmtiles$#']), 'dailyCalls' => R::int(['min' => 0, 'max' => 100000]), 'monthlyRandCents' => R::int(['min' => 0, 'max' => 10000000]),
        'perUserMinute' => R::int(['min' => 1, 'max' => 600]), 'perUserDay' => R::int(['min' => 1, 'max' => 20000]), 'randPerDollarCents' => R::int(['min' => 500, 'max' => 10000])]);
    $s = maps_settings();
    foreach (['provider', 'tilesFile'] as $k) if (($c[$k] ?? null) === null) unset($c[$k]);
    $own = ($c['provider'] ?? $s['provider'] ?? 'google') === 'own';
    $features = $s['features'];
    foreach (MAPS_FEATURES as $f => $_) if (array_key_exists($f, (array) ($b['features'] ?? []))) $features[$f] = (bool) $b['features'][$f];
    $prices = $s['prices'];
    foreach ($prices as $api => $_) if (isset($b['prices'][$api])) $prices[$api] = check(['v' => $b['prices'][$api]], ['v' => R::int(['min' => 0, 'max' => 100000])])['v'];
    if ($own) {
        // Own maps: the map file and the place list must be on the server first.
        $try = ['tilesFile' => $c['tilesFile'] ?? $s['tilesFile']] + $s;
        $missing = [];
        foreach ($features as $f => $on) if ($on && ($need = MAPS_NEEDS_OWN[$f] ?? null)) {
            if ($need === 'tiles' && !maps_tiles_info($try)) $missing['tiles'] = 'Upload the map file to public_html/' . maps_tiles_rel($try) . ' first (see the steps on this page).';
            if ($need === 'places' && !maps_places_db()) $missing['places'] = 'The place list (api/data/places-za.sqlite) is missing: upload it from the TicketRoom zip.';
        }
        if ($c['enabled'] && $missing) throw invalid(['features' => implode(' ', $missing)]);
    } else {
        // A part that calls Google needs its key first.
        $missing = [];
        foreach ($features as $f => $on) if ($on && isset(MAPS_NEEDS[$f]) && maps_key(MAPS_NEEDS[$f]) === '') $missing[] = MAPS_NEEDS[$f] === 'serverKey' ? 'the server key' : 'the browser key';
        if ($c['enabled'] && $missing) throw invalid(['features' => 'Save ' . implode(' and ', array_unique($missing)) . ' under Integrations, Google Maps first.']);
        if ($c['enabled'] && !empty($features['placesSearch']) && !array_filter($prices)) throw invalid(['prices' => "Enter Google's prices for place search, place details and addresses, so spending is counted."]);
    }
    $next = maps_save(['features' => $features, 'prices' => $prices] + $c + $s, $u['id']);
    audit('maps.settings_saved', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => 'maps', 'details' => ['enabled' => $next['enabled'], 'provider' => $next['provider'] ?? 'google', 'features' => array_keys(array_filter($next['features']))]]);
    return maps_admin_view();
});
route('POST', '/api/admin/maps/test', function () {
    $u = require_role('admin');
    limit('mapstest', 20, 3600, $u['id']);
    $r = maps_test();
    audit('maps.tested', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => 'maps', 'details' => ['ok' => $r['ok']]]);
    return ['result' => $r] + maps_admin_view();
});
route('POST', '/api/admin/maps/stop', function () {
    $u = require_role('admin', 'support', 'finance');
    $s = maps_settings();
    maps_save(['stopped' => true, 'stoppedAt' => now_iso(), 'stoppedBy' => $u['fullName'] ?? $u['email']] + $s, $u['id']);
    audit('maps.emergency_stop', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => 'maps']);
    return has_role($u, 'admin') ? maps_admin_view() : ['ok' => true];
});
route('POST', '/api/admin/maps/start', function () {
    $u = require_role('admin');
    maps_save(['stopped' => false, 'stoppedAt' => null, 'stoppedBy' => null] + maps_settings(), $u['id']);
    audit('maps.restarted', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => 'maps']);
    return maps_admin_view();
});

// ---- organisers: venue search ----
route('GET', '/api/organiser/:orgId/maps/autocomplete', function ($a) use ($mapsSession) {
    $u = require_auth();
    organiser_access($u, $a['orgId'], ORG_EDIT);
    maps_need('placesSearch');
    $q = trim(preg_replace('/\s+/u', ' ', (string) qs('q', '')));
    // Short or very long input is never sent (the page waits for a pause in typing too).
    if (mb_strlen($q) < 3) return ['suggestions' => []];
    if (mb_strlen($q) > 120) throw bad('Shorten the search.');
    try {
        // Own place list: no cost, but still a fair limit per person.
        if (maps_own()) { limit('mapsown', 120, 60, $u['id']); return ['suggestions' => maps_own_search($q)]; }
        return ['suggestions' => maps_autocomplete($q, $mapsSession(), $u)];
    } catch (MapsError $e) { throw maps_fail($e); }
});
route('GET', '/api/organiser/:orgId/maps/place/:placeId', function ($a) use ($mapsSession) {
    $u = require_auth();
    organiser_access($u, $a['orgId'], ORG_EDIT);
    maps_need('placesSearch');
    if (!preg_match('/^[A-Za-z0-9_-]{10,300}$/', $a['placeId'])) throw bad('Unknown place.');
    try {
        if (maps_own()) { limit('mapsown', 120, 60, $u['id']); return ['place' => maps_own_place($a['placeId'])]; }
        return ['place' => maps_place($a['placeId'], $mapsSession(), $u)];
    } catch (MapsError $e) { throw maps_fail($e); }
});
route('GET', '/api/organiser/:orgId/maps/reverse', function ($a) {
    $u = require_auth();
    organiser_access($u, $a['orgId'], ORG_EDIT);
    maps_need('placesSearch');
    $lat = qs('lat'); $lng = qs('lng');
    if (!is_numeric($lat) || !is_numeric($lng) || $lat < -47.5 || $lat > -15 || $lng < 10 || $lng > 42) throw bad('The pin is outside Southern Africa.');
    try {
        if (maps_own()) { limit('mapsown', 120, 60, $u['id']); return ['place' => maps_own_reverse((float) $lat, (float) $lng)]; }
        return ['place' => maps_reverse((float) $lat, (float) $lng, $u)];
    } catch (MapsError $e) { throw maps_fail($e); }
});

// ---- organisers: saved venues ----
function maps_venue_in(array $b): array
{
    $c = check($b, ['name' => R::str(['min' => 2, 'max' => 140]), 'address' => R::str(['optional' => true, 'max' => 240]), 'city' => R::str(['min' => 2, 'max' => 80]),
        'province' => R::oneOf(MAPS_PROVINCES, ['optional' => true]), 'placeId' => R::str(['optional' => true, 'max' => 300, 'pattern' => '/^[A-Za-z0-9_-]{10,300}$/']),
        'lat' => R::str(['optional' => true, 'max' => 20, 'pattern' => '/^-?\d{1,3}(\.\d{1,10})?$/']), 'lng' => R::str(['optional' => true, 'max' => 20, 'pattern' => '/^-?\d{1,3}(\.\d{1,10})?$/']),
        'locationInfo' => R::text(['optional' => true, 'max' => 4000])]);
    $loc = org_location(['lat' => $c['lat'] ?? null, 'lng' => $c['lng'] ?? null, 'locationInfo' => $c['locationInfo'] ?? '']);
    return ['name' => $c['name'], 'address' => $c['address'] ?? null, 'city' => $c['city'], 'province' => $c['province'] ?? null, 'place_id' => $c['placeId'] ?? null,
        'lat' => $loc['lat'] ?? null, 'lng' => $loc['lng'] ?? null, 'details_json' => ($loc['locationInfo'] ?? '') !== '' ? $loc['locationInfo'] : null];
}
route('GET', '/api/organiser/:orgId/venues', function ($a) {
    organiser_access(require_auth(), $a['orgId'], ORG_EDIT);
    maps_need('venueDetails');
    return ['venues' => rows('SELECT id, name, address, city, province, place_id, lat, lng, details_json, updated_at FROM organiser_venues WHERE organiser_id = ? ORDER BY name LIMIT 200', [$a['orgId']])];
});
route('POST', '/api/organiser/:orgId/venues', function ($a) {
    $u = require_auth();
    organiser_access($u, $a['orgId'], ORG_EDIT);
    maps_need('venueDetails');
    limit('venuesave', 60, 3600, $u['id']);
    $v = maps_venue_in(body());
    if ((int) val('SELECT count(*) FROM organiser_venues WHERE organiser_id = ?', [$a['orgId']]) >= 200) throw conflict('Up to 200 saved venues. Remove one you no longer use.', 'venues_full');
    if (val('SELECT 1 FROM organiser_venues WHERE organiser_id = ? AND lower(name) = lower(?) AND lower(city) = lower(?)', [$a['orgId'], $v['name'], $v['city']])) throw conflict('You already saved this venue.', 'venue_exists');
    $id = uuid(); $now = now_iso();
    insert('organiser_venues', ['id' => $id, 'organiser_id' => $a['orgId'], 'created_by' => $u['id'], 'created_at' => $now, 'updated_at' => $now] + $v);
    audit('venue.saved', ['actor' => $u, 'entityType' => 'organiser_venue', 'entityId' => $id, 'organiserId' => $a['orgId'], 'details' => ['name' => $v['name'], 'city' => $v['city']]]);
    return json_out(['venue' => row('SELECT * FROM organiser_venues WHERE id = ?', [$id])], 201);
});
route('PUT', '/api/organiser/:orgId/venues/:id', function ($a) {
    $u = require_auth();
    organiser_access($u, $a['orgId'], ORG_EDIT);
    maps_need('venueDetails');
    if (!val('SELECT 1 FROM organiser_venues WHERE id = ? AND organiser_id = ?', [$a['id'], $a['orgId']])) throw not_found('Venue not found.');
    $v = maps_venue_in(body());
    $sets = implode(', ', array_map(fn($k) => "$k = ?", array_keys($v)));
    q("UPDATE organiser_venues SET $sets, updated_at = ? WHERE id = ? AND organiser_id = ?", array_merge(array_values($v), [now_iso(), $a['id'], $a['orgId']]));
    audit('venue.updated', ['actor' => $u, 'entityType' => 'organiser_venue', 'entityId' => $a['id'], 'organiserId' => $a['orgId']]);
    return ['venue' => row('SELECT * FROM organiser_venues WHERE id = ?', [$a['id']])];
});
route('DELETE', '/api/organiser/:orgId/venues/:id', function ($a) {
    $u = require_auth();
    organiser_access($u, $a['orgId'], ORG_EDIT);
    if (affected('DELETE FROM organiser_venues WHERE id = ? AND organiser_id = ?', [$a['id'], $a['orgId']]) !== 1) throw not_found('Venue not found.');
    audit('venue.removed', ['actor' => $u, 'entityType' => 'organiser_venue', 'entityId' => $a['id'], 'organiserId' => $a['orgId']]);
    return ['ok' => true];
});
