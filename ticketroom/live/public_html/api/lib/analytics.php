<?php
// Website visitors: TicketRoom counts visits on its own servers, with no
// cookies and nothing kept on the visitor's device. A visitor is told apart for
// one day only, by a code made from their address and browser with a secret
// that is replaced every day and then thrown away, so a visit can never be
// traced back to a person or followed from one day to the next. IP addresses
// are never stored. Visitors who turn analytics off (Cookie settings), or
// whose browser asks not to be tracked, are not counted.

const ANALYTICS_KEEP_DAYS = 400;
const ANALYTICS_BOTS = '#bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp/|headless|lighthouse|pingdom|uptime|monitor|curl|wget|python|java/|httpclient|axios|node-fetch|go-http|okhttp|scrapy|phantom|selenium#i';
const ANALYTICS_SOURCES = [
    'Google' => '#(^|\.)google\.#', 'Bing' => '#(^|\.)bing\.com$#', 'Facebook' => '#(^|\.)(facebook\.com|fb\.me|fb\.com)$#', 'Instagram' => '#(^|\.)instagram\.com$#',
    'WhatsApp' => '#(^|\.)(whatsapp\.com|wa\.me)$#', 'X (Twitter)' => '#(^|\.)(t\.co|twitter\.com|x\.com)$#', 'TikTok' => '#(^|\.)tiktok\.com$#',
    'LinkedIn' => '#(^|\.)(linkedin\.com|lnkd\.in)$#', 'YouTube' => '#(^|\.)(youtube\.com|youtu\.be)$#', 'DuckDuckGo' => '#(^|\.)duckduckgo\.com$#', 'Yahoo' => '#(^|\.)yahoo\.#',
];

// South African date (UTC+2 all year).
function an_day(?int $t = null): string { return gmdate('Y-m-d', ($t ?? time()) + 7200); }

// Today's secret. A new one each day; yesterday's is overwritten, never kept.
function an_salt(): string
{
    $file = data_dir() . '/analytics-salt.json';
    $day = an_day();
    $cur = is_file($file) ? json_decode((string) @file_get_contents($file), true) : null;
    if (is_array($cur) && ($cur['day'] ?? '') === $day && !empty($cur['salt'])) return $cur['salt'];
    $salt = bin2hex(random_bytes(32));
    @file_put_contents($file, json_encode(['day' => $day, 'salt' => $salt]), LOCK_EX);
    @chmod($file, 0600);
    return $salt;
}

function an_source(string $referrer, array $utm, ?string $ref): string
{
    $s = trim(mb_substr((string) ($utm['source'] ?? ''), 0, 40));
    if ($s !== '') return mb_strtolower(preg_replace('/[^\p{L}\p{N} ._-]/u', '', $s)) ?: 'campaign';
    if ($ref) return 'Tracking link';
    $host = strtolower((string) parse_url($referrer, PHP_URL_HOST));
    if ($host === '') return 'Direct';
    $site = strtolower((string) parse_url(base_url(), PHP_URL_HOST));
    $host = preg_replace('/^(www|m|l|lm)\./', '', $host);
    if ($host === preg_replace('/^www\./', '', $site)) return 'internal';
    foreach (ANALYTICS_SOURCES as $name => $re) if (preg_match($re, $host)) return $name;
    return mb_substr($host, 0, 60);
}

function an_device(string $ua): string
{
    if (preg_match('/iPad|Tablet|PlayBook|Silk|(Android(?!.*Mobile))/i', $ua)) return 'tablet';
    if (preg_match('/Mobi|iPhone|iPod|Android|Opera Mini|IEMobile/i', $ua)) return 'mobile';
    return 'desktop';
}

// One page view from the public site. Never fails the page: anything odd is dropped.
function an_record(array $b): bool
{
    if (!cfg('analytics.enabled', true)) return false;
    $ua = (string) ($_SERVER['HTTP_USER_AGENT'] ?? '');
    if ($ua === '' || preg_match(ANALYTICS_BOTS, $ua)) return false;
    if (($_SERVER['HTTP_SEC_GPC'] ?? '') === '1' || ($_SERVER['HTTP_DNT'] ?? '') === '1') return false;
    try { limit_light('analytics', 60, 60); } catch (Throwable $e) { return false; }

    $path = (string) ($b['path'] ?? '');
    if (!preg_match('#^/[A-Za-z0-9/_.%~-]{0,200}$#', $path)) return false;
    $page = 'page'; $eventId = null;
    if ($path === '/' || $path === '/browse') { $page = 'home'; $path = '/'; }
    elseif (preg_match('#^/events/([^/]+)(/tickets)?$#', $path, $m)) {
        $eventId = val("SELECT id FROM events WHERE slug = ? AND status IN ('published','completed') AND is_test = 0", [rawurldecode($m[1])]);
        if (!$eventId) return false;
        $page = empty($m[2]) ? 'event' : 'tickets';
    }
    // Order and pass links carry private references: only the kind of page is kept.
    elseif (preg_match('#^/(orders|pass|pay)(/|$)#', $path, $m)) { $page = 'order'; $path = '/' . $m[1]; }
    elseif (!preg_match('#^/[a-z0-9/-]{0,60}$#', $path)) $path = '/other';

    $ip = client_ip();
    $utm = is_array($b['utm'] ?? null) ? $b['utm'] : [];
    $ref = isset($b['ref']) && preg_match('/^[A-Za-z0-9_-]{1,40}$/', (string) $b['ref']) ? (string) $b['ref'] : null;
    insert('page_views', [
        'id' => uuid(), 'at' => now_iso(), 'day' => an_day(), 'path' => mb_substr($path, 0, 200), 'page' => $page, 'event_id' => $eventId,
        'visitor' => substr(hash_hmac('sha256', $ip . '|' . $ua . '|' . preg_replace('/^(\S+).*/', '$1', (string) ($_SERVER['HTTP_ACCEPT_LANGUAGE'] ?? '')), an_salt()), 0, 20),
        'source' => an_source((string) ($b['referrer'] ?? ''), $utm, $ref),
        'campaign' => ($c = trim(mb_substr((string) ($utm['campaign'] ?? ''), 0, 60))) !== '' ? $c : null,
        'device' => an_device($ua),
    ]);
    return true;
}

function an_prune(): void
{
    q('DELETE FROM page_views WHERE day < ?', [an_day(time() - ANALYTICS_KEEP_DAYS * 86400)]);
}

// Every day from $from to today, with zeroes filled in.
function an_days(string $from): array
{
    $out = [];
    for ($t = strtotime($from . ' 12:00 UTC'), $end = strtotime(an_day() . ' 12:00 UTC'); $t <= $end; $t += 86400) $out[] = gmdate('Y-m-d', $t);
    return $out;
}

// Where visitors came from: the first source of each visitor each day, internal clicks left out.
function an_sources(string $where, array $p, int $limit = 8): array
{
    $r = rows("SELECT source, COUNT(DISTINCT visitor || day) AS visitors FROM page_views WHERE $where AND source <> 'internal' GROUP BY source ORDER BY visitors DESC LIMIT $limit", $p);
    return array_map(fn($x) => ['source' => $x['source'], 'visitors' => (int) $x['visitors']], $r);
}

// The whole website, for TicketRoom staff.
function an_site(int $days): array
{
    $days = max(1, min(365, $days));
    $from = an_day(time() - ($days - 1) * 86400);
    $prevFrom = an_day(time() - (2 * $days - 1) * 86400);
    $tot = fn(string $a, ?string $b = null) => row('SELECT COUNT(*) AS views, COUNT(DISTINCT visitor || day) AS visitors FROM page_views WHERE day >= ?' . ($b ? ' AND day < ?' : ''), $b ? [$a, $b] : [$a]);
    $now = $tot($from); $prev = $tot($prevFrom, $from);
    $byDay = [];
    foreach (rows('SELECT day, COUNT(*) AS views, COUNT(DISTINCT visitor) AS visitors FROM page_views WHERE day >= ? GROUP BY day', [$from]) as $r) $byDay[$r['day']] = $r;
    $daily = array_map(fn($d) => ['day' => $d, 'visitors' => (int) ($byDay[$d]['visitors'] ?? 0), 'views' => (int) ($byDay[$d]['views'] ?? 0)], an_days($from));
    $pages = rows("SELECT path, COUNT(*) AS views, COUNT(DISTINCT visitor || day) AS visitors FROM page_views WHERE day >= ? AND event_id IS NULL GROUP BY path ORDER BY views DESC LIMIT 10", [$from]);
    $events = rows("SELECT e.title, e.slug, COUNT(DISTINCT CASE WHEN v.page = 'event' THEN v.visitor || v.day END) AS visitors, SUM(CASE WHEN v.page = 'event' THEN 1 ELSE 0 END) AS views,
                           COUNT(DISTINCT CASE WHEN v.page = 'tickets' THEN v.visitor || v.day END) AS ticket_page
                      FROM page_views v JOIN events e ON e.id = v.event_id WHERE v.day >= ? GROUP BY e.id, e.title, e.slug ORDER BY visitors DESC LIMIT 10", [$from]);
    $orders = (int) val("SELECT COUNT(*) FROM orders WHERE status IN " . REPORT_PAID . " AND test = 0 AND resale_listing_id IS NULL AND paid_at >= ?", [iso_at(strtotime($from . ' 00:00 UTC') - 7200)]);
    $funnel = row("SELECT COUNT(DISTINCT CASE WHEN page = 'event' THEN visitor || day END) AS event_page, COUNT(DISTINCT CASE WHEN page = 'tickets' THEN visitor || day END) AS ticket_page FROM page_views WHERE day >= ?", [$from]);
    $devices = rows('SELECT device, COUNT(DISTINCT visitor || day) AS visitors FROM page_views WHERE day >= ? GROUP BY device ORDER BY visitors DESC', [$from]);
    $campaigns = rows('SELECT campaign, source, COUNT(DISTINCT visitor || day) AS visitors FROM page_views WHERE day >= ? AND campaign IS NOT NULL GROUP BY campaign, source ORDER BY visitors DESC LIMIT 8', [$from]);
    $int = fn($r) => array_map(fn($v) => is_numeric($v) ? (int) $v : $v, $r);
    return [
        'days' => $days, 'from' => $from,
        'liveNow' => (int) val('SELECT COUNT(DISTINCT visitor) FROM page_views WHERE at >= ?', [iso_in(-300)]),
        'today' => (int) val('SELECT COUNT(DISTINCT visitor) FROM page_views WHERE day = ?', [an_day()]),
        'totals' => ['visitors' => (int) $now['visitors'], 'views' => (int) $now['views'], 'prevVisitors' => (int) $prev['visitors'], 'prevViews' => (int) $prev['views'],
            'pagesPerVisit' => $now['visitors'] ? round($now['views'] / $now['visitors'], 1) : 0],
        'funnel' => ['eventPage' => (int) $funnel['event_page'], 'ticketPage' => (int) $funnel['ticket_page'], 'orders' => $orders],
        'daily' => $daily, 'sources' => an_sources('day >= ?', [$from]), 'pages' => array_map($int, $pages), 'events' => array_map($int, $events),
        'devices' => array_map($int, $devices), 'campaigns' => array_map($int, $campaigns),
    ];
}

// One event, for its organiser: everything since the event went on the site.
function an_event(array $event): array
{
    $id = $event['id'];
    $from = an_day(time() - 29 * 86400);
    $t = row("SELECT COUNT(DISTINCT CASE WHEN page = 'event' THEN visitor || day END) AS visitors, SUM(CASE WHEN page = 'event' THEN 1 ELSE 0 END) AS views,
                     COUNT(DISTINCT CASE WHEN page = 'tickets' THEN visitor || day END) AS ticket_page FROM page_views WHERE event_id = ?", [$id]);
    $first = val('SELECT MIN(day) FROM page_views WHERE event_id = ?', [$id]);
    $orders = $first ? (int) val("SELECT COUNT(*) FROM orders WHERE event_id = ? AND status IN " . REPORT_PAID . " AND test = 0 AND resale_listing_id IS NULL AND paid_at >= ?", [$id, iso_at(strtotime($first . ' 00:00 UTC') - 7200)]) : 0;
    $byDay = [];
    foreach (rows("SELECT day, COUNT(DISTINCT visitor) AS n FROM page_views WHERE event_id = ? AND page = 'event' AND day >= ? GROUP BY day", [$id, $from]) as $r) $byDay[$r['day']] = (int) $r['n'];
    $visitors = (int) $t['visitors'];
    return [
        'since' => $first, 'visitors' => $visitors, 'views' => (int) $t['views'], 'ticketPage' => (int) $t['ticket_page'], 'orders' => $orders,
        'conversion' => $visitors ? round(min($orders, $visitors) * 100 / $visitors, 1) : 0,
        'daily' => array_map(fn($d) => ['day' => $d, 'visitors' => $byDay[$d] ?? 0], an_days($from)),
        'sources' => an_sources('event_id = ?', [$id]),
        'devices' => array_map(fn($r) => ['device' => $r['device'], 'visitors' => (int) $r['visitors']], rows('SELECT device, COUNT(DISTINCT visitor || day) AS visitors FROM page_views WHERE event_id = ? GROUP BY device ORDER BY visitors DESC', [$id])),
    ];
}

// Event page visitors in a window, for the 5-day sales update.
function an_event_visitors(string $eventId, int $sinceUnix): int
{
    return (int) val("SELECT COUNT(DISTINCT visitor || day) FROM page_views WHERE event_id = ? AND page = 'event' AND at >= ?", [$eventId, iso_at($sinceUnix)]);
}
