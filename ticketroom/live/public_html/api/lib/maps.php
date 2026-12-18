<?php
// Google Maps for venues and event locations (Admin portal, Maps). Off by
// default, and each part has its own switch. Two keys, saved under Integrations:
//   browser key: shown to browsers by design (Google's map script and the
//     embedded map need it); restrict it in Google Cloud to this site's
//     addresses and to the Maps JavaScript and Maps Embed APIs.
//   server key: place search and addresses, called from this server only;
//     never sent to a browser. Restrict it to the Places and Geocoding APIs.
// Every server call is counted, priced in rand, capped per day, per month and
// per person, and refused before it is sent once a cap is reached. When Google
// cannot answer, organisers type the venue themselves and the event page keeps
// the address and the directions links, which need no key.
//
// Own maps (provider 'own') need no Google key and cost nothing per use: the
// map is drawn in the browser (MapLibre, assets/vendor/maplibre) from a map
// file on this server (public_html/maps/za.pmtiles, OpenStreetMap data, uploaded
// separately because it is large), and venue search uses the place list in
// api/data/places-za.sqlite (GeoNames). Saved settings without a provider
// stay on Google, as before.
declare(strict_types=1);

const MAPS_FEATURES = [
    'venueDetails' => 'Venue details: entrance, parking and arrival notes, saved venues, online events and secret venues (no Google key needed)',
    'placesSearch' => 'Venue search as organisers type (Places API, server key)',
    'pinMap' => 'A map where organisers drag the pin to the exact entrance (Maps JavaScript API, browser key)',
    'eventMap' => 'A map on each event page (Maps Embed API, browser key)',
    'discoveryMap' => 'A map view of events on the home page (Maps JavaScript API, browser key)',
    'messages' => 'Venue details and a directions link in emails, PDF tickets, wallet passes and reminders',
];
// Which key each part needs.
const MAPS_NEEDS = ['placesSearch' => 'serverKey', 'pinMap' => 'browserKey', 'eventMap' => 'browserKey', 'discoveryMap' => 'browserKey'];
// The same parts with own maps: what each one uses instead of Google.
const MAPS_FEATURES_OWN = [
    'placesSearch' => 'Venue search as organisers type (own place list of towns, suburbs and known venues, no key)',
    'pinMap' => 'A map where organisers drag the pin to the exact entrance (own map file, no key)',
    'eventMap' => 'A map on each event page (own map file, no key)',
    'discoveryMap' => 'A map view of events on the home page (own map file, no key)',
];
const MAPS_NEEDS_OWN = ['placesSearch' => 'places', 'pinMap' => 'tiles', 'eventMap' => 'tiles', 'discoveryMap' => 'tiles'];
const MAPS_PROVIDERS = ['google', 'own'];
const MAPS_APIS = ['autocomplete' => 'Place search', 'details' => 'Place details', 'geocode' => 'Address from the pin', 'test' => 'Connection test'];
const MAPS_MODES = ['venue', 'online', 'hidden'];
const MAPS_PROVINCES = ['Eastern Cape', 'Free State', 'Gauteng', 'KwaZulu-Natal', 'Limpopo', 'Mpumalanga', 'North West', 'Northern Cape', 'Western Cape'];

function maps_defaults(): array
{
    return ['enabled' => false, 'provider' => 'google', 'tilesFile' => 'maps/za.pmtiles', 'stopped' => false, 'stoppedAt' => null, 'stoppedBy' => null, 'features' => array_fill_keys(array_keys(MAPS_FEATURES), false),
        // Caps on this server's calls to Google (the browser map loads are capped
        // in Google Cloud: set a daily quota on the browser key there).
        'dailyCalls' => 500, 'monthlyRandCents' => 20000, 'perUserMinute' => 30, 'perUserDay' => 300,
        // US cents per 1,000 calls, as entered by an admin from Google's price list.
        'prices' => ['autocomplete' => 0, 'details' => 0, 'geocode' => 0], 'randPerDollarCents' => 1850,
        'lastTest' => null];
}
function maps_settings(): array
{
    $s = setting('maps');
    $d = maps_defaults();
    $s['features'] = array_merge($d['features'], array_intersect_key(is_array($s['features'] ?? null) ? $s['features'] : [], $d['features']));
    $s['prices'] = array_merge($d['prices'], is_array($s['prices'] ?? null) ? $s['prices'] : []);
    return $s;
}
function maps_save(array $next, ?string $by): array
{
    q('INSERT INTO site_settings (key, value, updated_by, updated_at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at',
        ['maps', json_encode($next, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), $by, now_iso()]);
    settings_all(true);
    maps_csp_sync();
    return maps_settings();
}
function maps_key(string $which): string { return trim((string) cfg("maps.$which", '')); }
function maps_map_id(): string { $m = trim((string) cfg('maps.mapId', '')); return preg_match('/^[A-Za-z0-9_-]{1,64}$/', $m) ? $m : ''; }
// Tests point these at a local stand-in (config.php only).
function maps_places_base(): string { return rtrim((string) (cfg('maps.placesBase') ?: 'https://places.googleapis.com/v1'), '/'); }
function maps_geocode_url(): string { return (string) (cfg('maps.geocodeUrl') ?: 'https://maps.googleapis.com/maps/api/geocode/json'); }
// Is this part switched on, with the key it needs?
function maps_on(string $feature, ?array $s = null): bool
{
    try { $s ??= maps_settings(); } catch (Throwable) { return false; }
    if (empty($s['enabled']) || !empty($s['stopped']) || empty($s['features'][$feature])) return false;
    if (maps_own($s)) return match (MAPS_NEEDS_OWN[$feature] ?? null) { 'tiles' => maps_tiles_info($s) !== null, 'places' => maps_places_db() !== null, default => true };
    return !isset(MAPS_NEEDS[$feature]) || maps_key(MAPS_NEEDS[$feature]) !== '';
}

// ---- own maps (no Google) ---------------------------------------------------------
function maps_own(?array $s = null): bool
{
    try { $s ??= maps_settings(); } catch (Throwable) { return false; }
    return ($s['provider'] ?? 'google') === 'own';
}
// The map file, inside the site folder so the web server sends it in parts.
function maps_tiles_rel(?array $s = null): string
{
    $f = (string) (($s ?? maps_settings())['tilesFile'] ?? '');
    return preg_match('#^maps/[A-Za-z0-9._-]{1,80}\.pmtiles$#', $f) ? $f : 'maps/za.pmtiles';
}
// What the map file holds (PMTiles version 3 header), or null when it is missing or not a map file.
function maps_tiles_info(?array $s = null): ?array
{
    static $seen = [];
    $rel = maps_tiles_rel($s);
    $path = dirname(TR_APP) . '/' . $rel;
    clearstatcache(true, $path);
    $size = is_file($path) ? (int) filesize($path) : 0;
    $k = "$path:$size";
    if (array_key_exists($k, $seen)) return $seen[$k];
    $h = $size >= 127 ? (string) @file_get_contents($path, false, null, 0, 127) : '';
    if (strlen($h) < 127 || substr($h, 0, 7) !== 'PMTiles' || ord($h[7]) !== 3 || ord($h[99]) !== 1) return $seen[$k] = null;
    $i32 = function (int $o) use ($h): float { $v = unpack('V', substr($h, $o, 4))[1]; return ($v >= 2 ** 31 ? $v - 2 ** 32 : $v) / 1e7; };
    return $seen[$k] = ['file' => $rel, 'bytes' => $size, 'minZoom' => ord($h[100]), 'maxZoom' => ord($h[101]),
        'bounds' => [round($i32(102), 5), round($i32(106), 5), round($i32(110), 5), round($i32(114), 5)]];
}
// The place list: read only, shipped with the app (dev/maps/make-places.php builds it).
function maps_places_path(): string { return TR_APP . '/data/places-za.sqlite'; }
function maps_places_db(): ?PDO
{
    static $db = false;
    if ($db !== false) return $db;
    $db = null;
    if (is_file(maps_places_path())) {
        try {
            $db = new PDO('sqlite:' . maps_places_path(), null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC, PDO::SQLITE_ATTR_OPEN_FLAGS => PDO::SQLITE_OPEN_READONLY]);
            $db->query('SELECT 1 FROM places LIMIT 1')->fetchAll();
        } catch (Throwable) { $db = null; }
    }
    return $db;
}
function maps_places_meta(): ?array
{
    $db = maps_places_db();
    if (!$db) return null;
    $m = [];
    foreach ($db->query('SELECT k, v FROM meta') as $r) $m[$r['k']] = $r['v'];
    return ['rows' => (int) ($m['rows'] ?? 0), 'source' => $m['source'] ?? '', 'built' => $m['built'] ?? ''];
}
function maps_name_key(string $s): string
{
    $s = function_exists('transliterator_transliterate') ? (string) transliterator_transliterate('Any-Latin; Latin-ASCII; Lower()', $s) : mb_strtolower($s);
    return trim(preg_replace('/[^a-z0-9]+/', ' ', $s));
}
function maps_own_suggestion(array $p): array
{
    $where = array_values(array_unique(array_filter([$p['kind'], $p['city'] !== $p['name'] ? $p['city'] : '', $p['province']])));
    return ['placeId' => 'geonames-' . $p['id'], 'main' => $p['name'], 'secondary' => implode(', ', $where)];
}
// Suggestions as the organiser types: names with a word that starts with what
// was typed; bigger and better-known places first.
function maps_own_search(string $q): array
{
    $db = maps_places_db() ?? throw new MapsError('unavailable', 'The place list is missing on the server.');
    $k = maps_name_key($q);
    if (mb_strlen($k) < 2) return [];
    $st = $db->prepare('SELECT p.* FROM names n JOIN places p ON p.id = n.id WHERE n.key >= ? AND n.key < ? GROUP BY p.id ORDER BY p.rank DESC LIMIT 60');
    $st->execute([$k, $k . '~']);
    $found = $st->fetchAll();
    // Words in another order ("stadium ellis"): every word must start a word of the name.
    if (!$found && str_contains($k, ' ')) {
        $words = explode(' ', $k);
        usort($words, fn($a, $b) => strlen($b) <=> strlen($a));
        $st->execute([$words[0], $words[0] . '~']);
        $found = array_values(array_filter($st->fetchAll(), function ($p) use ($words) {
            $name = ' ' . maps_name_key($p['name']);
            foreach ($words as $w) if (!str_contains($name, " $w")) return false;
            return true;
        }));
    }
    // A name that starts with the search goes first; one entry per name and town.
    usort($found, fn($a, $b) => [str_starts_with(maps_name_key($b['name']), $k), $b['rank']] <=> [str_starts_with(maps_name_key($a['name']), $k), $a['rank']]);
    $out = []; $seen = [];
    foreach ($found as $p) {
        $key = maps_name_key($p['name']) . '|' . $p['city'];
        if (isset($seen[$key])) continue;
        $seen[$key] = true;
        $out[] = maps_own_suggestion($p);
        if (count($out) >= 6) break;
    }
    return $out;
}
function maps_own_place(string $placeId): array
{
    $db = maps_places_db() ?? throw new MapsError('unavailable', 'The place list is missing on the server.');
    if (!preg_match('/^geonames-(\d{1,10})$/', $placeId, $m)) throw new AppError(404, 'not_found', 'Unknown place.');
    $st = $db->prepare('SELECT * FROM places WHERE id = ?');
    $st->execute([(int) $m[1]]);
    $p = $st->fetch() ?: throw new AppError(404, 'not_found', 'Unknown place.');
    // A town or suburb fills the town and the pin; a known place fills its name too.
    return ['placeId' => $placeId, 'venueName' => (int) $p['town'] ? '' : mb_substr($p['name'], 0, 140), 'formatted' => null,
        'address' => $p['kind'] === 'Suburb' ? $p['name'] : null, 'city' => $p['city'] !== '' ? mb_substr($p['city'], 0, 80) : null,
        'province' => in_array($p['province'], MAPS_PROVINCES, true) ? $p['province'] : null, 'lat' => round((float) $p['lat'], 7), 'lng' => round((float) $p['lng'], 7)];
}
// The suburb, town and province nearest to a pin (no street addresses in the list).
function maps_own_reverse(float $lat, float $lng): array
{
    $db = maps_places_db() ?? throw new MapsError('unavailable', 'The place list is missing on the server.');
    $st = $db->prepare('SELECT * FROM places WHERE town = 1 AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?');
    $st->execute([$lat - 0.3, $lat + 0.3, $lng - 0.35, $lng + 0.35]);
    $best = null;
    foreach ($st->fetchAll() as $p) { $d = maps_km($lat, $lng, (float) $p['lat'], (float) $p['lng']); if (!$best || $d < $best[0]) $best = [$d, $p]; }
    $none = ['address' => null, 'city' => null, 'province' => null, 'placeId' => null, 'formatted' => null];
    if (!$best || $best[0] > 30) return $none;
    $p = $best[1];
    return ['placeId' => null, 'formatted' => null, 'address' => $p['kind'] === 'Suburb' && $best[0] <= 4 ? $p['name'] : null,
        'city' => $p['city'] !== '' ? $p['city'] : null, 'province' => in_array($p['province'], MAPS_PROVINCES, true) ? $p['province'] : null];
}

// ---- security policy -----------------------------------------------------------
// Pages may load Google's map script, tiles and embedded map only while a part
// that shows a map is on: the web server reads maps.on in the site folder
// (.htaccess, dev/router.php). Otherwise the policy stays as strict as before.
function maps_csp_file(): string { return dirname(TR_APP) . '/maps.on'; }
function maps_csp_wanted(?array $s = null): bool
{
    // Own maps come from this site only, so the strict policy stays as it is.
    if (maps_own($s)) return false;
    foreach (['pinMap', 'eventMap', 'discoveryMap'] as $f) if (maps_on($f, $s)) return true;
    return false;
}
function maps_csp_ready(): bool { return is_file(maps_csp_file()); }
function maps_csp_sync(): bool
{
    $f = maps_csp_file();
    $on = maps_csp_wanted();
    if ($on && !is_file($f)) @file_put_contents($f, "Google Maps is on: pages may load Google's map script and embedded maps. Turn it off in the admin portal: Maps.\n");
    if (!$on && is_file($f)) @unlink($f);
    return is_file($f) === $on;
}

// ---- metering --------------------------------------------------------------------
function maps_day(): string { return an_day(); }
function maps_cost_mc(string $api, ?array $s = null): int
{
    $s ??= maps_settings();
    // US cents per 1,000 calls x rand cents per dollar / 100 = thousandths of a rand cent per call.
    return (int) round((int) ($s['prices'][$api] ?? 0) * (int) $s['randPerDollarCents'] / 100);
}
function maps_usage(): array
{
    $d = maps_day(); $m = substr($d, 0, 7);
    $day = row('SELECT COALESCE(SUM(calls),0) AS calls, COALESCE(SUM(errors),0) AS errors, COALESCE(SUM(cost_mc),0) AS mc FROM maps_usage WHERE day = ?', [$d]);
    $month = row('SELECT COALESCE(SUM(calls),0) AS calls, COALESCE(SUM(errors),0) AS errors, COALESCE(SUM(cost_mc),0) AS mc FROM maps_usage WHERE day LIKE ?', [$m . '%']);
    $by = rows('SELECT api, SUM(calls) AS calls, SUM(errors) AS errors, SUM(cost_mc) AS mc FROM maps_usage WHERE day LIKE ? GROUP BY api ORDER BY api', [$m . '%']);
    $shape = fn($r) => ['calls' => (int) $r['calls'], 'errors' => (int) $r['errors'], 'costMc' => (int) $r['mc'], 'costCents' => (int) round($r['mc'] / 1000)];
    return ['day' => $shape($day), 'month' => $shape($month), 'byApi' => array_map(fn($r) => ['api' => $r['api']] + $shape($r), $by),
        'last30' => array_map(fn($r) => ['day' => $r['day'], 'calls' => (int) $r['calls'], 'errors' => (int) $r['errors']], rows('SELECT day, SUM(calls) AS calls, SUM(errors) AS errors FROM maps_usage WHERE day >= ? GROUP BY day ORDER BY day', [gmdate('Y-m-d', time() - 30 * 86400)]))];
}
// Counted before the call is sent; refused when a cap would be passed.
function maps_reserve(string $api, ?array $user): void
{
    $s = maps_settings();
    if ($user) {
        limit('mapsmin', max(1, (int) $s['perUserMinute']), 60, $user['id']);
        limit('mapsday', max(1, (int) $s['perUserDay']), 86400, $user['id']);
    }
    $cost = maps_cost_mc($api, $s);
    tx(function () use ($api, $s, $cost) {
        $d = maps_day();
        $u = maps_usage();
        if ($u['day']['calls'] >= (int) $s['dailyCalls']) throw new AppError(429, 'maps_daily_cap', "Today's limit of venue searches is reached. Type the venue and address yourself; the map comes back tomorrow.");
        if ($u['month']['costMc'] + $cost > (int) $s['monthlyRandCents'] * 1000) throw new AppError(429, 'maps_budget', "This month's Google Maps budget is used up. Type the venue and address yourself.");
        q('INSERT INTO maps_usage (day, api, calls, errors, cost_mc) VALUES (?, ?, 0, 0, 0) ON CONFLICT(day, api) DO NOTHING', [$d, $api]);
        q('UPDATE maps_usage SET calls = calls + 1, cost_mc = cost_mc + ? WHERE day = ? AND api = ?', [$cost, $d, $api]);
    });
}
function maps_count_error(string $api, string $note, string $detail): void
{
    try {
        q('INSERT INTO maps_usage (day, api, calls, errors, cost_mc) VALUES (?, ?, 0, 0, 0) ON CONFLICT(day, api) DO NOTHING', [maps_day(), $api]);
        q('UPDATE maps_usage SET errors = errors + 1 WHERE day = ? AND api = ?', [maps_day(), $api]);
        $s = maps_settings();
        $s['lastError'] = ['at' => now_iso(), 'api' => $api, 'note' => $note, 'detail' => maps_scrub($detail)];
        maps_save($s, null);
    } catch (Throwable) { /* counting never breaks the page */ }
}
function maps_scrub(string $t): string
{
    foreach (['serverKey', 'browserKey'] as $k) if (($v = maps_key($k)) !== '') $t = str_replace($v, '[key]', $t);
    return mb_substr(preg_replace('/AIza[0-9A-Za-z_-]{20,}/', '[key]', $t), 0, 240);
}

// ---- calls to Google -----------------------------------------------------------
final class MapsError extends RuntimeException { public function __construct(public string $note, string $msg) { parent::__construct($msg); } }
function maps_http(string $method, string $url, array $headers, ?array $body = null): array
{
    $ch = curl_init($url);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_CUSTOMREQUEST => $method, CURLOPT_CONNECTTIMEOUT => 4, CURLOPT_TIMEOUT => 8,
        CURLOPT_HTTPHEADER => array_merge(['Accept: application/json'], $body !== null ? ['Content-Type: application/json'] : [], $headers),
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS | (str_starts_with($url, 'http://127.0.0.1') || str_starts_with($url, 'http://localhost') ? CURLPROTO_HTTP : 0)]);
    if ($body !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
    $raw = curl_exec($ch);
    $code = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $errno = curl_errno($ch);
    curl_close($ch);
    if ($raw === false || $errno) throw new MapsError('network', 'The server could not reach Google Maps' . ($errno === 28 ? ' in time' : '') . '.');
    $j = json_decode((string) $raw, true);
    if ($code >= 400) {
        $msg = is_array($j) ? (string) ($j['error']['message'] ?? $j['error_message'] ?? '') : '';
        [$note, $why] = match (true) {
            $code === 401 || $code === 403 => ['key', 'Google did not accept the key, or the API is not enabled for it'],
            $code === 429 => ['quota', 'Google says the quota is used up'],
            $code >= 500 => ['unavailable', 'Google Maps is not answering properly'],
            default => ['error', 'Google refused the request'],
        };
        throw new MapsError($note, "$why (HTTP $code" . ($msg !== '' ? ': ' . maps_scrub($msg) : '') . ').');
    }
    if (!is_array($j)) throw new MapsError('error', 'Google Maps sent an answer that could not be read.');
    return $j;
}
// One counted call: reserve, send, count a failure.
function maps_call(string $api, ?array $user, callable $send): array
{
    maps_reserve($api, $user);
    try { return $send(); }
    catch (MapsError $e) { maps_count_error($api, $e->note, $e->getMessage()); throw $e; }
}
function maps_places_headers(string $fields = ''): array
{
    return array_merge(['X-Goog-Api-Key: ' . maps_key('serverKey')], $fields !== '' ? ["X-Goog-FieldMask: $fields"] : []);
}
// Suggestions as the organiser types (Places API, Autocomplete (New)). The
// session token ties the typing to the one Place Details call that ends it.
function maps_autocomplete(string $input, string $session, array $user): array
{
    $j = maps_call('autocomplete', $user, fn() => maps_http('POST', maps_places_base() . '/places:autocomplete', maps_places_headers(),
        ['input' => $input, 'sessionToken' => $session, 'includedRegionCodes' => ['za'], 'regionCode' => 'za', 'languageCode' => 'en']));
    $out = [];
    foreach ((array) ($j['suggestions'] ?? []) as $sg) {
        $p = $sg['placePrediction'] ?? null;
        if (!is_array($p) || empty($p['placeId'])) continue;
        $out[] = ['placeId' => (string) $p['placeId'], 'main' => (string) ($p['structuredFormat']['mainText']['text'] ?? $p['text']['text'] ?? ''),
            'secondary' => (string) ($p['structuredFormat']['secondaryText']['text'] ?? '')];
        if (count($out) >= 6) break;
    }
    return $out;
}
// The chosen place: name, street address, town, province and the point.
function maps_place(string $placeId, string $session, array $user): array
{
    $q = http_build_query(array_filter(['sessionToken' => $session, 'languageCode' => 'en', 'regionCode' => 'za']));
    $j = maps_call('details', $user, fn() => maps_http('GET', maps_places_base() . '/places/' . rawurlencode($placeId) . "?$q", maps_places_headers('id,displayName,formattedAddress,location,addressComponents')));
    $lat = $j['location']['latitude'] ?? null; $lng = $j['location']['longitude'] ?? null;
    if (!is_numeric($lat) || !is_numeric($lng)) throw new MapsError('error', 'Google did not give a position for that place.');
    $parts = maps_components((array) ($j['addressComponents'] ?? []), 'longText', 'types');
    return ['placeId' => (string) ($j['id'] ?? $placeId), 'venueName' => mb_substr((string) ($j['displayName']['text'] ?? ''), 0, 140),
        'formatted' => (string) ($j['formattedAddress'] ?? '')] + $parts + ['lat' => round((float) $lat, 7), 'lng' => round((float) $lng, 7)];
}
// The address at a point, after the pin was moved (Geocoding API).
function maps_reverse(float $lat, float $lng, array $user): array
{
    // A refusal inside a 200 answer (Geocoding's status) counts as an error too.
    $j = maps_call('geocode', $user, fn() => maps_geocode_status(maps_http('GET', maps_geocode_url() . '?' . http_build_query(['latlng' => sprintf('%.7f,%.7f', $lat, $lng), 'key' => maps_key('serverKey'), 'language' => 'en', 'region' => 'za']), [])));
    $r = $j['results'][0] ?? null;
    if (!$r) return ['address' => null, 'city' => null, 'province' => null, 'placeId' => null, 'formatted' => null];
    return ['placeId' => (string) ($r['place_id'] ?? ''), 'formatted' => (string) ($r['formatted_address'] ?? '')] + maps_components((array) ($r['address_components'] ?? []), 'long_name', 'types');
}
function maps_geocode_status(array $j): array
{
    $st = (string) ($j['status'] ?? '');
    if ($st === 'OK' || $st === 'ZERO_RESULTS') return $j;
    [$note, $why] = match ($st) {
        'REQUEST_DENIED' => ['key', 'Google did not accept the server key, or the Geocoding API is not enabled for it'],
        'OVER_QUERY_LIMIT', 'OVER_DAILY_LIMIT' => ['quota', 'Google says the quota is used up'],
        default => ['error', 'Google could not look up the address'],
    };
    throw new MapsError($note, "$why ($st" . (!empty($j['error_message']) ? ': ' . maps_scrub((string) $j['error_message']) : '') . ').');
}
function maps_components(array $list, string $text, string $types): array
{
    $get = function (string $t) use ($list, $text, $types): string {
        foreach ($list as $c) if (in_array($t, (array) ($c[$types] ?? []), true)) return trim((string) ($c[$text] ?? ''));
        return '';
    };
    $street = trim($get('street_number') . ' ' . $get('route'));
    $suburb = $get('sublocality_level_1') ?: $get('sublocality') ?: $get('neighborhood');
    $city = $get('locality') ?: $get('postal_town') ?: $get('administrative_area_level_2');
    $prov = $get('administrative_area_level_1');
    $prov = in_array($prov, MAPS_PROVINCES, true) ? $prov : (['KwaZulu Natal' => 'KwaZulu-Natal', 'North-West' => 'North West'][$prov] ?? null);
    return ['address' => mb_substr(implode(', ', array_filter([$street, $suburb !== $city ? $suburb : ''])), 0, 240) ?: null, 'city' => $city !== '' ? mb_substr($city, 0, 80) : null, 'province' => $prov];
}
// Admin: the server key against Google, with a fixed public address.
function maps_test(): array
{
    $s = maps_settings();
    $t = microtime(true);
    $r = ['ok' => false, 'at' => now_iso(), 'ms' => 0, 'detail' => ''];
    if (maps_key('serverKey') === '') return ['detail' => 'Save the server key under Integrations, Google Maps first.'] + $r;
    try {
        $j = maps_call('test', null, fn() => maps_geocode_status(maps_http('GET', maps_geocode_url() . '?' . http_build_query(['address' => 'Mary Fitzgerald Square, Newtown, Johannesburg', 'key' => maps_key('serverKey'), 'region' => 'za']), [])));
        $loc = $j['results'][0]['geometry']['location'] ?? null;
        $r['ok'] = is_array($loc) && abs((float) $loc['lat'] + 26.2) < 0.5 && abs((float) $loc['lng'] - 28.03) < 0.5;
        $r['detail'] = $r['ok'] ? 'Google found a known Johannesburg address with the server key.' : 'Google answered but did not find the test address.';
    } catch (MapsError $e) { $r['detail'] = $e->getMessage(); }
    catch (AppError $e) { $r['detail'] = $e->getMessage(); }
    $r['ms'] = (int) round((microtime(true) - $t) * 1000);
    $s = maps_settings();
    $s['lastTest'] = $r;
    maps_save($s, null);
    return $r;
}

// ---- event locations -------------------------------------------------------------
// The organiser's location fields, checked: the mode, the pin (both numbers or
// neither), the notes for guests, and for a secret venue the real place and
// when ticket holders are told. Parts that are switched off are ignored.
function org_location(array $b, ?array $event = null): array
{
    $s = maps_settings();
    $details = maps_on('venueDetails', $s);
    $pin = maps_on('placesSearch', $s) || maps_on('pinMap', $s);
    if (!$details) foreach (['locationMode', 'locationInfo', 'secretLocation', 'revealAt'] as $k) unset($b[$k]);
    if (!$pin) foreach (['lat', 'lng', 'placeId'] as $k) unset($b[$k]);
    if (array_key_exists('lat', $b) || array_key_exists('lng', $b)) {
        // An edit that moves the pin along one line only sends that number: the other is the stored one.
        foreach (['lat', 'lng'] as $k) if (!array_key_exists($k, $b) && $event && ($event[$k] ?? null) !== null) $b[$k] = (float) $event[$k];
        $lat = $b['lat'] ?? null; $lng = $b['lng'] ?? null;
        if (($lat === null) !== ($lng === null)) throw bad('Place the pin again: its position is incomplete.', ['lat' => 'Both numbers are needed.']);
        if ($lat !== null) {
            $b['lat'] = round((float) $lat, 7); $b['lng'] = round((float) $lng, 7);
            // South Africa and its neighbours, with room to spare.
            if ($b['lat'] < -47.5 || $b['lat'] > -15 || $b['lng'] < 10 || $b['lng'] > 42) throw bad('The pin is outside Southern Africa. Move it to the venue.', ['lat' => 'Outside the map area.']);
        }
    }
    if (array_key_exists('locationInfo', $b)) {
        $raw = trim((string) $b['locationInfo']);
        $j = $raw === '' ? [] : json_decode($raw, true);
        if (!is_array($j)) throw bad('Venue details could not be read.', ['locationInfo' => 'Invalid venue details.']);
        $out = [];
        foreach (['entrance' => 300, 'parking' => 600, 'arrival' => 800] as $k => $max) { $v = trim((string) ($j[$k] ?? '')); if ($v !== '') $out[$k] = mb_substr($v, 0, $max); }
        $url = trim((string) ($j['onlineUrl'] ?? ''));
        if ($url !== '') {
            if (!preg_match('#^https://[^\s]{4,490}$#i', $url)) throw bad('Use a secure https:// link for the online event.', ['onlineUrl' => 'Use a secure https:// link.']);
            $out['onlineUrl'] = $url;
        }
        $b['locationInfo'] = $out ? json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) : '';
    }
    $mode = $b['locationMode'] ?? ($event['location_mode'] ?? 'venue');
    if (array_key_exists('secretLocation', $b)) {
        $raw = trim((string) $b['secretLocation']);
        $j = $raw === '' ? [] : json_decode($raw, true);
        if (!is_array($j)) throw bad('The secret venue could not be read.', ['secretLocation' => 'Invalid secret venue.']);
        $out = [];
        foreach (['venueName' => 140, 'address' => 240, 'city' => 80] as $k => $max) { $v = trim(preg_replace('/\s+/u', ' ', (string) ($j[$k] ?? ''))); if ($v !== '') $out[$k] = mb_substr($v, 0, $max); }
        if (in_array($j['province'] ?? '', MAPS_PROVINCES, true)) $out['province'] = $j['province'];
        if (is_numeric($j['lat'] ?? null) && is_numeric($j['lng'] ?? null)) { $out['lat'] = round((float) $j['lat'], 7); $out['lng'] = round((float) $j['lng'], 7); }
        if (preg_match('/^[A-Za-z0-9_-]{10,300}$/', (string) ($j['placeId'] ?? ''))) $out['placeId'] = $j['placeId'];
        $b['secretLocation'] = $out ? json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) : '';
    }
    if ($mode === 'hidden') {
        $secret = json_decode((string) ($b['secretLocation'] ?? ($event['secret_location'] ?? '')), true) ?: [];
        if (empty($secret['venueName'])) throw bad('Add the real venue for a secret venue. Guests see it only from the time you choose.', ['secretLocation' => 'Add the real venue.']);
        $reveal = $b['revealAt'] ?? ($event['reveal_at'] ?? null);
        $starts = $b['startsAt'] ?? ($event['starts_at'] ?? null);
        if (!$reveal) throw bad('Choose when ticket holders are told the venue.', ['revealAt' => 'Required for a secret venue.']);
        if ($starts && to_unix($reveal) > to_unix($starts) - 3600) throw bad('Tell ticket holders the venue at least an hour before the event starts.', ['revealAt' => 'At least an hour before the start.']);
        // The public venue fields hold only the label and the town; the pin
        // belongs to the secret venue (and is never shown before the reveal).
        unset($b['lat'], $b['lng'], $b['placeId']);
    }
    return $b;
}
// Distance in km between two points (haversine).
function maps_km(float $lat1, float $lng1, float $lat2, float $lng2): float
{
    $r = M_PI / 180; $a = sin(($lat2 - $lat1) * $r / 2) ** 2 + cos($lat1 * $r) * cos($lat2 * $r) * sin(($lng2 - $lng1) * $r / 2) ** 2;
    return 6371 * 2 * atan2(sqrt($a), sqrt(1 - $a));
}
function maps_info(array $e): array { $j = json_decode((string) ($e['location_info'] ?? ''), true); return is_array($j) ? $j : []; }
function maps_secret(array $e): array { $j = json_decode((string) ($e['secret_location'] ?? ''), true); return is_array($j) ? $j : []; }
function maps_revealed(array $e): bool { return ($e['location_mode'] ?? 'venue') !== 'hidden' || (!empty($e['reveal_at']) && to_unix((string) $e['reveal_at']) <= time()); }
// A directions link that needs no key (Google Maps URLs).
function maps_directions_url(array $e): ?string
{
    if (($e['location_mode'] ?? 'venue') === 'online') return null;
    $dest = isset($e['lat'], $e['lng']) && $e['lat'] !== null && $e['lng'] !== null ? sprintf('%.6f,%.6f', $e['lat'], $e['lng']) : place($e);
    if (trim($dest) === '') return null;
    $gid = !empty($e['place_id']) && !str_starts_with((string) $e['place_id'], 'geonames-') ? (string) $e['place_id'] : '';
    return 'https://www.google.com/maps/dir/?api=1&destination=' . rawurlencode($dest) . ($gid !== '' ? '&destination_place_id=' . rawurlencode($gid) : '');
}
// What everyone may see. Never the secret venue or the online link.
function maps_public_location(array $e): array
{
    $mode = in_array($e['location_mode'] ?? 'venue', MAPS_MODES, true) ? $e['location_mode'] : 'venue';
    $info = maps_info($e);
    $out = ['mode' => $mode, 'entrance' => $info['entrance'] ?? null, 'parking' => $info['parking'] ?? null, 'arrival' => $info['arrival'] ?? null,
        'lat' => null, 'lng' => null, 'directionsUrl' => null, 'embedUrl' => null, 'ownMap' => false, 'revealAt' => null];
    if ($mode === 'hidden') { $out['revealAt'] = $e['reveal_at'] ?? null; return $out; }
    if ($mode === 'online') return $out;
    if ($e['lat'] !== null && $e['lng'] !== null) { $out['lat'] = (float) $e['lat']; $out['lng'] = (float) $e['lng']; }
    $out['directionsUrl'] = maps_directions_url($e);
    if (maps_own()) { $out['ownMap'] = $out['lat'] !== null && maps_on('eventMap'); return $out; }
    if (maps_on('eventMap') && maps_csp_ready()) {
        $q = !empty($e['place_id']) ? 'place_id:' . $e['place_id'] : ($out['lat'] !== null ? sprintf('%.6f,%.6f', $out['lat'], $out['lng']) : place($e));
        $out['embedUrl'] = 'https://www.google.com/maps/embed/v1/place?' . http_build_query(['key' => maps_key('browserKey'), 'q' => $q, 'region' => 'za']);
    }
    return $out;
}
// The event as a ticket holder sees it: a secret venue once it is revealed.
function maps_holder_event(array $e): array
{
    if (($e['location_mode'] ?? 'venue') !== 'hidden' || !maps_revealed($e)) return $e;
    $sec = maps_secret($e);
    if (empty($sec['venueName'])) return $e;
    return array_merge($e, ['venue_name' => $sec['venueName'], 'address' => $sec['address'] ?? null, 'city' => $sec['city'] ?? $e['city'], 'province' => $sec['province'] ?? ($e['province'] ?? null),
        'lat' => $sec['lat'] ?? null, 'lng' => $sec['lng'] ?? null, 'place_id' => $sec['placeId'] ?? null, 'location_mode' => 'venue']);
}
// For a ticket holder: the place, directions and notes (order page, emails, PDF, wallet).
function maps_holder_location(array $e): array
{
    $h = maps_holder_event($e);
    $info = maps_info($e);
    $mode = $e['location_mode'] ?? 'venue';
    return ['mode' => $mode, 'revealed' => maps_revealed($e), 'revealAt' => $mode === 'hidden' ? ($e['reveal_at'] ?? null) : null,
        'venue' => $h['venue_name'] ?? null, 'address' => $h['address'] ?? null, 'city' => $h['city'] ?? null,
        'directionsUrl' => $mode === 'online' || ($mode === 'hidden' && !maps_revealed($e)) ? null : maps_directions_url($h),
        'entrance' => $info['entrance'] ?? null, 'parking' => $info['parking'] ?? null, 'arrival' => $info['arrival'] ?? null, 'onlineUrl' => $mode === 'online' ? ($info['onlineUrl'] ?? null) : null];
}
// Plain-text lines for emails: getting there, or where to join, or when the venue is told.
function maps_message_lines(array $e): string
{
    $l = maps_holder_location($e);
    $out = [];
    if ($l['mode'] === 'hidden' && !$l['revealed']) $out[] = 'The venue is a secret until ' . when_str($l['revealAt']) . '. We will email you the address then.';
    if ($l['mode'] === 'online' && $l['onlineUrl']) $out[] = "Join online: {$l['onlineUrl']}\nKeep this link to yourself.";
    if ($l['entrance']) $out[] = "Entrance: {$l['entrance']}";
    if ($l['parking']) $out[] = "Parking: {$l['parking']}";
    if ($l['arrival']) $out[] = "Getting there: {$l['arrival']}";
    if ($l['directionsUrl'] && maps_on('messages')) $out[] = "Directions: {$l['directionsUrl']}";
    return $out ? "\n\n" . implode("\n", $out) : '';
}
// Ticket holders of a secret venue get the address when it is revealed (cron.php).
function maps_send_reveals(): int
{
    $sent = 0;
    $events = rows("SELECT * FROM events WHERE location_mode = 'hidden' AND status = 'published' AND reveal_at IS NOT NULL AND reveal_at <= ? AND ends_at > ? LIMIT 50", [now_iso(), now_iso()]);
    foreach ($events as $e) {
        $holders = rows("SELECT u.id, u.email, u.full_name, count(*) AS n FROM tickets t JOIN users u ON u.id = t.owner_user_id WHERE t.event_id = ? AND t.status = 'valid' AND u.status = 'active'
                          AND NOT EXISTS (SELECT 1 FROM notification_log n WHERE n.key = 'reveal:' || ? || ':' || u.id) GROUP BY u.id LIMIT 500", [$e['id'], $e['id']]);
        foreach ($holders as $h) if (notify_once("reveal:{$e['id']}:{$h['id']}", ['to' => $h['email'], 'userId' => $h['id']] + tpl('venueRevealed', ['name' => $h['full_name'], 'event' => $e, 'ticketCount' => (int) $h['n']]))) $sent++;
    }
    return $sent;
}

// ---- what browsers get -------------------------------------------------------------
// The browser key only while a part that shows a map is on; never the server key.
function maps_public_config(): array
{
    $s = maps_settings();
    if (maps_own($s)) {
        $t = maps_tiles_info($s);
        return ['provider' => 'own', 'venueDetails' => maps_on('venueDetails', $s), 'placesSearch' => maps_on('placesSearch', $s), 'pinMap' => maps_on('pinMap', $s), 'eventMap' => maps_on('eventMap', $s),
            'discoveryMap' => maps_on('discoveryMap', $s), 'browserKey' => null, 'mapId' => null, 'tiles' => $t ? '/' . $t['file'] : null, 'bounds' => $t['bounds'] ?? null, 'maxZoom' => $t['maxZoom'] ?? null];
    }
    // Maps are drawn only while the wider security policy is in place (maps.on);
    // without it the browser would block Google and show an empty box.
    $ready = maps_csp_ready();
    $browser = $ready && maps_csp_wanted($s) ? maps_key('browserKey') : '';
    return ['provider' => 'google', 'venueDetails' => maps_on('venueDetails', $s), 'placesSearch' => maps_on('placesSearch', $s), 'pinMap' => $ready && maps_on('pinMap', $s), 'eventMap' => $ready && maps_on('eventMap', $s),
        'discoveryMap' => $ready && maps_on('discoveryMap', $s), 'browserKey' => $browser !== '' ? $browser : null, 'mapId' => $browser !== '' ? (maps_map_id() ?: null) : null];
}
function maps_admin_view(): array
{
    $s = maps_settings();
    $ready = [];
    $own = maps_own($s);
    foreach (MAPS_FEATURES as $f => $label) $ready[$f] = ['label' => $own ? (MAPS_FEATURES_OWN[$f] ?? $label) : $label, 'on' => !empty($s['features'][$f]), 'works' => maps_on($f, $s), 'needs' => ($own ? MAPS_NEEDS_OWN : MAPS_NEEDS)[$f] ?? null];
    return ['settings' => ['provider' => $own ? 'own' : 'google', 'tilesFile' => maps_tiles_rel($s)] + $s, 'features' => $ready,
        'own' => ['tiles' => maps_tiles_info($s), 'tilesFile' => maps_tiles_rel($s), 'places' => maps_places_meta()], 'keys' => ['browserKey' => maps_key('browserKey') !== '', 'serverKey' => maps_key('serverKey') !== '', 'mapId' => maps_map_id() !== ''],
        'csp' => ['wanted' => maps_csp_wanted($s), 'flag' => is_file(maps_csp_file())], 'usage' => maps_usage(), 'apis' => MAPS_APIS,
        'events' => ['withPin' => (int) val('SELECT count(*) FROM events WHERE lat IS NOT NULL'), 'online' => (int) val("SELECT count(*) FROM events WHERE location_mode = 'online'"), 'secret' => (int) val("SELECT count(*) FROM events WHERE location_mode = 'hidden'"),
            'savedVenues' => (int) val('SELECT count(*) FROM organiser_venues')]];
}
