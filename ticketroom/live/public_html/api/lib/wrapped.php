<?php
// Year in review ("Wrapped") for customers: each year end, every customer who
// booked an event that year gets their own story of it on TicketRoom, in that
// year's theme. Off until an admin turns it on (Admin portal, Year in review).
//
//   - Shown once to customers when they sign in (and kept under My tickets).
//   - Emailed in batches by cron.php, only to customers who agreed to
//     TicketRoom emails (marketing consent), once per customer per year.
//   - Built from their own bookings only: events, tickets, places, organisers.
//     No amounts of money, and nothing about anyone else.
//
// No new table: "seen" and "emailed" are notification_log keys
// (wrappedseen:YEAR:user, wrapped:YEAR:user).
declare(strict_types=1);

// The themes, one a year in turn (assets/wrapped.js draws them). An admin may
// pick another for the year.
const WRAPPED_THEMES = ['golden' => 'Golden Hour', 'neon' => 'Neon Nights', 'ocean' => 'Ocean Drive', 'jacaranda' => 'Jacaranda', 'sunrise' => 'Sunrise Fest', 'midnight' => 'Midnight Gold'];
const WRAPPED_FIRST_YEAR = 2026;
const WRAPPED_PERSONAS = [
    'music' => ['The Front Row Regular', 'You followed the music all year.'],
    'festival' => ['The Festival Spirit', 'Wristbands, open skies and long weekends.'],
    'comedy' => ['The Big Laugher', 'You went where the jokes were.'],
    'sport' => ['The Super Fan', 'You were there for the big games.'],
    'arts' => ['The Culture Seeker', 'Theatre, galleries and stages: you saw it all.'],
    'food' => ['The Taste Explorer', 'You ate and drank your way through the year.'],
    'business' => ['The Big Thinker', 'Talks, summits and good ideas.'],
    'family' => ['The Family Planner', 'Days out that everyone enjoyed.'],
    'nightlife' => ['The Night Owl', 'You knew where the night was.'],
    'other' => ['The Explorer', 'A little bit of everything.'],
];

function wrapped_defaults(): array
{
    return ['enabled' => false, 'year' => null, 'theme' => null, 'emailOn' => false, 'emailStartedAt' => null, 'emailStartedBy' => null, 'releasedAt' => null, 'releasedBy' => null, 'hist' => null];
}
function wrapped_settings(): array { return array_merge(wrapped_defaults(), setting('wrapped')); }
function wrapped_save(array $next, ?string $by): array
{
    q('INSERT INTO site_settings (key, value, updated_by, updated_at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at',
        ['wrapped', json_encode(array_intersect_key($next, wrapped_defaults()), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), $by, now_iso()]);
    settings_all(true);
    return wrapped_settings();
}
// The year being wrapped: the admin's choice, else this year from November, else last year.
function wrapped_year(?array $s = null): int
{
    $s ??= wrapped_settings();
    if (!empty($s['year'])) return (int) $s['year'];
    $t = new DateTimeImmutable('now', new DateTimeZone('Africa/Johannesburg'));
    return (int) $t->format('n') >= 11 ? (int) $t->format('Y') : (int) $t->format('Y') - 1;
}
function wrapped_theme(int $year, ?array $s = null): string
{
    $s ??= wrapped_settings();
    if (!empty($s['theme']) && isset(WRAPPED_THEMES[$s['theme']]) && (int) ($s['year'] ?: wrapped_year($s)) === $year) return $s['theme'];
    $keys = array_keys(WRAPPED_THEMES);
    return $keys[(($year - WRAPPED_FIRST_YEAR) % count($keys) + count($keys)) % count($keys)];
}
function wrapped_range(int $year): array { return [sprintf('%04d-01-01T00:00:00Z', $year), sprintf('%04d-01-01T00:00:00Z', $year + 1)]; }

// One customer's year: from tickets they hold (valid or used) for events that
// started in the year. Test events are left out.
function wrapped_stats(string $userId, int $year): array
{
    [$from, $to] = wrapped_range($year);
    $list = rows("SELECT t.event_id, t.status, e.title, e.slug, e.category, e.city, e.venue_name, e.starts_at, e.is_free, o.name AS organiser
                    FROM tickets t JOIN events e ON e.id = t.event_id JOIN organisers o ON o.id = e.organiser_id
                   WHERE t.owner_user_id = ? AND t.status IN ('valid','used') AND e.is_test = 0 AND e.starts_at >= ? AND e.starts_at < ?
                   ORDER BY e.starts_at", [$userId, $from, $to]);
    $events = [];
    foreach ($list as $r) {
        $id = $r['event_id'];
        $events[$id] ??= $r + ['tickets' => 0, 'used' => 0];
        $events[$id]['tickets']++;
        if ($r['status'] === 'used') $events[$id]['used']++;
    }
    $events = array_values($events);
    $n = count($events);
    $top = function (string $field) use ($events): ?array {
        $c = [];
        foreach ($events as $e) { $k = trim((string) ($e[$field] ?? '')); if ($k !== '') $c[$k] = ($c[$k] ?? 0) + 1; }
        if (!$c) return null;
        arsort($c);
        return ['name' => (string) array_key_first($c), 'count' => (int) reset($c), 'distinct' => count($c)];
    };
    $months = array_fill(1, 12, 0);
    $tz = new DateTimeZone('Africa/Johannesburg');
    foreach ($events as $e) $months[(int) (new DateTimeImmutable($e['starts_at']))->setTimezone($tz)->format('n')]++;
    $busiest = $n ? array_search(max($months), $months, true) : null;
    $cat = $top('category');
    $persona = WRAPPED_PERSONAS[$cat['name'] ?? 'other'] ?? WRAPPED_PERSONAS['other'];
    $tickets = array_sum(array_column($events, 'tickets'));
    $shape = fn($e) => $e ? ['title' => $e['title'], 'slug' => $e['slug'], 'startsAt' => $e['starts_at'], 'venue' => $e['venue_name'], 'city' => $e['city']] : null;
    $org = $top('organiser');
    return [
        'year' => $year, 'events' => $n, 'tickets' => $tickets, 'guests' => max(0, $tickets - $n), 'checkedIn' => (int) array_sum(array_map(fn($e) => $e['used'] > 0 ? 1 : 0, $events)),
        'freeEvents' => count(array_filter($events, fn($e) => (int) $e['is_free'] === 1)),
        'first' => $shape($events[0] ?? null), 'last' => $n > 1 ? $shape($events[$n - 1]) : null,
        'topCategory' => $cat, 'persona' => ['name' => $persona[0], 'line' => $persona[1]],
        'topCity' => $top('city'), 'topVenue' => $top('venue_name'), 'topOrganiser' => $org && $org['count'] >= 2 ? $org : null, 'organisers' => $org['distinct'] ?? 0,
        'months' => array_values($months), 'busiestMonth' => $busiest ? ['month' => (int) $busiest, 'count' => $months[$busiest]] : null,
        'topPercent' => wrapped_top_percent($n, $year),
        'eventList' => array_map(fn($e) => ['title' => $e['title'], 'startsAt' => $e['starts_at'], 'city' => $e['city']], array_slice($events, 0, 40)),
    ];
}
// How many customers went to how many events that year, worked out once
// (wrapped_histogram, when an admin releases it or refreshes the numbers).
function wrapped_histogram(int $year): array
{
    [$from, $to] = wrapped_range($year);
    $h = [];
    foreach (rows("SELECT n, count(*) AS people FROM (SELECT t.owner_user_id, count(DISTINCT t.event_id) AS n FROM tickets t JOIN events e ON e.id = t.event_id
                     WHERE t.status IN ('valid','used') AND e.is_test = 0 AND e.starts_at >= ? AND e.starts_at < ? AND t.owner_user_id IS NOT NULL GROUP BY t.owner_user_id) x GROUP BY n", [$from, $to]) as $r)
        $h[(string) (int) $r['n']] = (int) $r['people'];
    return ['year' => $year, 'at' => now_iso(), 'counts' => $h];
}
// "In the top 5% of TicketRoom fans": only for 10 or more customers, and only the top half.
function wrapped_top_percent(int $n, int $year): ?int
{
    $hist = wrapped_settings()['hist'] ?? null;
    if (!$n || !is_array($hist) || (int) ($hist['year'] ?? 0) !== $year) return null;
    $total = array_sum($hist['counts']); $more = 0;
    foreach ($hist['counts'] as $k => $people) if ((int) $k > $n) $more += $people;
    if ($total < 10) return null;
    $p = (int) max(1, ceil(($more + 1) * 100 / $total));
    return $p <= 50 ? $p : null;
}
// Open to this customer now: switched on and at least one event that year.
function wrapped_for(array $user): ?array
{
    $s = wrapped_settings();
    if (empty($s['enabled']) || account_type($user) !== 'customer') return null;
    $year = wrapped_year($s);
    $stats = wrapped_stats($user['id'], $year);
    if (!$stats['events']) return null;
    return ['year' => $year, 'theme' => wrapped_theme($year, $s), 'themeName' => WRAPPED_THEMES[wrapped_theme($year, $s)], 'stats' => $stats,
        'seen' => (bool) val('SELECT 1 FROM notification_log WHERE key = ?', ["wrappedseen:$year:{$user['id']}"])];
}
// Sample numbers for the admin preview.
function wrapped_sample(int $year): array
{
    $at = fn($m, $d) => sprintf('%04d-%02d-%02dT17:00:00Z', $year, $m, $d);
    return ['year' => $year, 'events' => 9, 'tickets' => 17, 'guests' => 8, 'checkedIn' => 8, 'freeEvents' => 3,
        'first' => ['title' => 'Soweto Sunset Sessions', 'slug' => 'sample', 'startsAt' => $at(2, 14), 'venue' => 'Orlando Amphitheatre', 'city' => 'Soweto'],
        'last' => ['title' => 'Year End Jazz on the Lawn', 'slug' => 'sample', 'startsAt' => $at(12, 6), 'venue' => 'Zoo Lake', 'city' => 'Johannesburg'],
        'topCategory' => ['name' => 'music', 'count' => 5, 'distinct' => 4], 'persona' => ['name' => WRAPPED_PERSONAS['music'][0], 'line' => WRAPPED_PERSONAS['music'][1]],
        'topCity' => ['name' => 'Johannesburg', 'count' => 5, 'distinct' => 3], 'topVenue' => ['name' => 'Zoo Lake', 'count' => 2, 'distinct' => 7],
        'topOrganiser' => ['name' => 'Soweto Community Arts', 'count' => 3, 'distinct' => 6], 'organisers' => 6,
        'months' => [0, 1, 1, 0, 2, 0, 1, 0, 1, 0, 1, 2], 'busiestMonth' => ['month' => 5, 'count' => 2], 'topPercent' => 5,
        'eventList' => []];
}

// ---- email: batches from cron.php, consenting customers only, once a year ----
function wrapped_send_batch(int $limit = 300): int
{
    $s = wrapped_settings();
    if (empty($s['enabled']) || empty($s['emailOn'])) return 0;
    $year = wrapped_year($s);
    [$from, $to] = wrapped_range($year);
    $people = rows("SELECT DISTINCT u.id, u.email, u.full_name FROM tickets t JOIN events e ON e.id = t.event_id JOIN users u ON u.id = t.owner_user_id
                     JOIN marketing_consents mc ON mc.user_id = u.id AND mc.organiser_id IS NULL AND mc.channel = 'email' AND mc.granted = 1
                    WHERE t.status IN ('valid','used') AND e.is_test = 0 AND e.starts_at >= ? AND e.starts_at < ? AND u.status = 'active' AND u.account_type = 'customer'
                      AND NOT EXISTS (SELECT 1 FROM notification_log n WHERE n.key = 'wrapped:' || ? || ':' || u.id)
                    LIMIT " . max(1, min(1000, $limit)), [$from, $to, (string) $year]);
    $sent = 0;
    foreach ($people as $p) {
        $stats = wrapped_stats($p['id'], $year);
        if (!$stats['events']) continue;
        if (notify_once("wrapped:$year:{$p['id']}", ['to' => $p['email'], 'userId' => $p['id'], 'kind' => 'marketing']
            + tpl('wrapped', ['name' => $p['full_name'], 'stats' => $stats, 'themeName' => WRAPPED_THEMES[wrapped_theme($year, $s)], 'url' => base_url() . '/account#/wrapped']))) $sent++;
    }
    return $sent;
}
function wrapped_admin_view(): array
{
    $s = wrapped_settings();
    $year = wrapped_year($s);
    [$from, $to] = wrapped_range($year);
    $people = (int) val("SELECT count(DISTINCT t.owner_user_id) FROM tickets t JOIN events e ON e.id = t.event_id JOIN users u ON u.id = t.owner_user_id
                          WHERE t.status IN ('valid','used') AND e.is_test = 0 AND e.starts_at >= ? AND e.starts_at < ? AND u.account_type = 'customer'", [$from, $to]);
    $consent = (int) val("SELECT count(DISTINCT t.owner_user_id) FROM tickets t JOIN events e ON e.id = t.event_id JOIN users u ON u.id = t.owner_user_id
                           JOIN marketing_consents mc ON mc.user_id = u.id AND mc.organiser_id IS NULL AND mc.channel = 'email' AND mc.granted = 1
                          WHERE t.status IN ('valid','used') AND e.is_test = 0 AND e.starts_at >= ? AND e.starts_at < ? AND u.account_type = 'customer' AND u.status = 'active'", [$from, $to]);
    $like = "wrapped:$year:%";
    return ['settings' => $s, 'year' => $year, 'theme' => wrapped_theme($year, $s), 'themes' => WRAPPED_THEMES,
        'counts' => ['customers' => $people, 'canEmail' => $consent, 'emailed' => (int) val('SELECT count(*) FROM notification_log WHERE key LIKE ?', [$like]),
            'seen' => (int) val('SELECT count(*) FROM notification_log WHERE key LIKE ?', ["wrappedseen:$year:%"])]];
}
