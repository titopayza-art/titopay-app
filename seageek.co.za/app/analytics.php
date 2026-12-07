<?php
/**
 * Website analytics. No cookies, no raw IP addresses stored.
 * A visitor is a hash of IP + browser + day, so the same person counts once per day
 * and nothing can be traced back to them. Rows are deleted after 90 days.
 */
declare(strict_types=1);

final class Analytics
{
    /** Paths that are never counted as website visits. */
    private static function skip(string $path): bool
    {
        return (bool) preg_match('#^/(assets|api|admin|dashboard|desk|reset|login|logout|register|verify|verify-email|forgot|webhooks|cron|health|docs/(openapi|search)|sitemap|openapi|newsletter|chat|t|a|h|q|qr|contacts|campaigns|new|build/request|login/code)(/|$|\.)#', $path)
            || str_ends_with($path, '.json') || str_ends_with($path, '.xml');
    }

    /** Called after the response is sent. Never throws. */
    public static function track(string $path, string $method): void
    {
        try {
            if ($method !== 'GET' || self::skip($path) || (http_response_code() ?: 200) >= 400) return;
            if (!empty($_SERVER['HTTP_DNT']) || (($_SERVER['HTTP_SEC_GPC'] ?? '') === '1')) return; // respect Do Not Track / GPC
            $day = gmdate('Y-m-d');
            $ua = substr((string) ($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 200);
            $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? '');
            $visitor = substr(hash('sha256', $day . '|' . $ip . '|' . $ua), 0, 32);
            $ref = '';
            $host = parse_url((string) ($_SERVER['HTTP_REFERER'] ?? ''), PHP_URL_HOST);
            if (is_string($host) && $host !== '' && stripos(app_url(), $host) === false) $ref = substr(strtolower($host), 0, 120);
            DB::insert('page_views', ['day' => $day, 'path' => substr($path, 0, 190), 'ref_host' => $ref, 'visitor' => $visitor, 'created_at' => now()]);
            if (random_int(1, 200) === 1) {
                DB::run('DELETE FROM page_views WHERE day < ?', [gmdate('Y-m-d', strtotime('-90 days'))]);
            }
        } catch (Throwable) {
            // Analytics must never break a page
        }
    }

    /** Numbers for the admin screen. */
    public static function summary(): array
    {
        $since = fn(int $days) => gmdate('Y-m-d', strtotime('-' . ($days - 1) . ' days'));
        $count = fn(string $from) => (int) (DB::all('SELECT COUNT(*) AS n FROM page_views WHERE day >= ?', [$from])[0]['n'] ?? 0);
        $uniques = fn(string $from) => (int) (DB::all('SELECT COUNT(DISTINCT visitor) AS n FROM page_views WHERE day >= ?', [$from])[0]['n'] ?? 0);
        $days = [];
        foreach (DB::all('SELECT day, COUNT(*) AS views FROM page_views WHERE day >= ? GROUP BY day ORDER BY day', [$since(30)]) as $r) $days[$r['day']] = (int) $r['views'];
        $series = [];
        for ($i = 29; $i >= 0; $i--) { $d = gmdate('Y-m-d', strtotime("-$i days")); $series[] = ['day' => $d, 'views' => $days[$d] ?? 0]; }
        return [
            'today' => $count(gmdate('Y-m-d')), 'today_uniques' => $uniques(gmdate('Y-m-d')),
            'week' => $count($since(7)), 'week_uniques' => $uniques($since(7)),
            'month' => $count($since(30)), 'month_uniques' => $uniques($since(30)),
            'series' => $series,
            'pages' => DB::all('SELECT path, COUNT(*) AS views FROM page_views WHERE day >= ? GROUP BY path ORDER BY views DESC LIMIT 10', [$since(30)]),
            'referrers' => DB::all("SELECT ref_host, COUNT(*) AS views FROM page_views WHERE day >= ? AND ref_host <> '' GROUP BY ref_host ORDER BY views DESC LIMIT 10", [$since(30)]),
        ];
    }
}
