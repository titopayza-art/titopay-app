<?php
// A summary of feedback and problem reports (routes/feedback.php) that needs no AI: counts,
// this week against last, recurring themes (word pairs and words found in two or more
// reports), the pages and devices with the most problems, repeated reports and the oldest
// one nobody has dealt with. The admin Feedback page shows it; Copilot's feedback_summary
// tool reads the same figures, so an AI answer never invents them.

const FEEDBACK_STOP = ['the', 'and', 'for', 'that', 'this', 'with', 'was', 'were', 'have', 'has', 'had', 'but', 'not', 'you', 'your', 'are', 'can', 'could',
    'would', 'should', 'when', 'what', 'which', 'there', 'then', 'than', 'them', 'they', 'their', 'from', 'into', 'about', 'just', 'like', 'also', 'very',
    'some', 'more', 'only', 'even', 'still', 'again', 'after', 'before', 'because', 'been', 'being', 'does', 'did', 'doing', 'dont', 'didnt', 'cant',
    'wont', 'isnt', 'its', 'it\'s', 'im', 'ive', 'all', 'any', 'each', 'how', 'why', 'who', 'our', 'out', 'too', 'get', 'got', 'one', 'please', 'thanks',
    'thank', 'really', 'much', 'many', 'make', 'made', 'see', 'saw', 'way', 'want', 'wanted', 'need', 'needed', 'let', 'use', 'used', 'using', 'try',
    'tried', 'trying', 'here', 'where', 'while', 'will', 'shall', 'may', 'might', 'must', 'my', 'me', 'we', 'us', 'him', 'her', 'his', 'she', 'he',
    'is', 'am', 'be', 'to', 'of', 'in', 'on', 'at', 'by', 'or', 'an', 'a', 'it', 'if', 'so', 'do', 'no', 'up', 'as', 'ticketroom', 'page', 'site', 'website'];

// "iPhone · Safari" from a browser string ("ua | WxH" as the form sends it).
function feedback_device(?string $d): string
{
    $ua = explode(' | ', (string) $d)[0];
    if ($ua === '') return 'Unknown';
    $os = preg_match('/iPhone/', $ua) ? 'iPhone' : (preg_match('/iPad/', $ua) ? 'iPad' : (preg_match('/Android/', $ua) ? 'Android' : (preg_match('/CrOS/', $ua) ? 'Chromebook'
        : (preg_match('/Windows/', $ua) ? 'Windows' : (preg_match('/Mac OS X|Macintosh/', $ua) ? 'Mac' : (preg_match('/Linux/', $ua) ? 'Linux' : 'Other'))))));
    $br = preg_match('#Edg/#', $ua) ? 'Edge' : (preg_match('/SamsungBrowser/', $ua) ? 'Samsung Internet' : (preg_match('#OPR/#', $ua) ? 'Opera'
        : (preg_match('#FxiOS|Firefox/#', $ua) ? 'Firefox' : (preg_match('#CriOS|Chrome/#', $ua) ? 'Chrome' : (preg_match('#Safari/#', $ua) ? 'Safari' : '')))));
    return $br ? "$os · $br" : $os;
}
function feedback_words(string $t): array
{
    $t = mb_strtolower(preg_replace('/https?:\S+|\S+@\S+/u', ' ', $t));
    $w = preg_split('/[^\p{L}\']+/u', $t, -1, PREG_SPLIT_NO_EMPTY) ?: [];
    return array_values(array_filter(array_map(fn ($x) => trim($x, "'"), $w), fn ($x) => mb_strlen($x) >= 3 && !in_array($x, FEEDBACK_STOP, true)));
}
function feedback_summary(int $days = 30): array
{
    $days = max(1, min(365, $days));
    $since = iso_at(time() - $days * 86400);
    $rows = rows('SELECT reference, kind, message, page, device, status, waiting, created_at, screenshot FROM feedback WHERE created_at >= ? ORDER BY created_at DESC LIMIT 3000', [$since]);
    $kinds = ['problem' => 0, 'idea' => 0, 'other' => 0];
    $open = $waiting = $done = $shots = 0;
    $pages = $devices = $themes2 = $themes1 = $same = [];
    $oldest = null;
    foreach ($rows as $r) {
        $kinds[$r['kind']] = ($kinds[$r['kind']] ?? 0) + 1;
        if ($r['status'] === 'done') $done++;
        elseif ((int) $r['waiting'] === 1) $waiting++;
        else { $open++; $oldest = $r; }
        if ($r['screenshot'] !== null) $shots++;
        if ($r['kind'] === 'problem') {
            $p = $r['page'] ?: 'Not known';
            $pages[$p][] = $r['reference'];
            $devices[feedback_device($r['device'])][] = $r['reference'];
        }
        $w = feedback_words((string) $r['message']);
        $pairs = [];
        for ($i = 0; $i + 1 < count($w); $i++) $pairs[$w[$i] . ' ' . $w[$i + 1]] = true;
        foreach (array_keys($pairs) as $k) $themes2[$k][] = $r['reference'];
        foreach (array_unique($w) as $k) $themes1[$k][] = $r['reference'];
        $key = mb_substr(implode(' ', $w), 0, 80);
        if ($key !== '') $same[$key][] = $r['reference'];
    }
    $top = function (array $groups, int $n, int $min = 1): array {
        $groups = array_filter($groups, fn ($refs) => count($refs) >= $min);
        uasort($groups, fn ($a, $b) => count($b) <=> count($a));
        $out = [];
        foreach (array_slice($groups, 0, $n, true) as $k => $refs) $out[] = ['name' => (string) $k, 'count' => count($refs), 'refs' => array_slice($refs, 0, 3)];
        return $out;
    };
    // Themes: word pairs first, then single words, each found in two or more reports. A
    // candidate mostly about the same reports as a theme already chosen ("total looked" after
    // "basket total") is left out, so each theme is a different issue.
    $cands = [];
    foreach ([$themes2, $themes1] as $set) {
        $set = array_filter($set, fn ($refs) => count($refs) >= 2);
        uasort($set, fn ($a, $b) => count($b) <=> count($a));
        foreach ($set as $k => $refs) $cands[] = [(string) $k, $refs];
    }
    $themes = []; $chosen = [];
    foreach ($cands as [$name, $refs]) {
        if (count($themes) >= 6) break;
        foreach ($chosen as $c) if (count(array_intersect($refs, $c)) >= 0.6 * count($refs)) continue 2;
        $chosen[] = $refs;
        $themes[] = ['name' => $name, 'count' => count($refs), 'refs' => array_slice($refs, 0, 3)];
    }
    $repeats = array_map(fn ($t) => ['count' => $t['count'], 'refs' => $t['refs']], $top($same, 5, 2));
    $week = iso_at(time() - 7 * 86400);
    $thisWeek = (int) val('SELECT count(*) FROM feedback WHERE created_at >= ?', [$week]);
    $lastWeek = (int) val('SELECT count(*) FROM feedback WHERE created_at >= ? AND created_at < ?', [iso_at(time() - 14 * 86400), $week]);
    return [
        'days' => $days, 'total' => count($rows), 'kinds' => $kinds, 'open' => $open, 'waiting' => $waiting, 'done' => $done, 'withScreenshot' => $shots,
        'thisWeek' => $thisWeek, 'lastWeek' => $lastWeek,
        'themes' => $themes, 'problemPages' => $top($pages, 5), 'problemDevices' => $top($devices, 5), 'repeats' => $repeats,
        'oldestOpen' => $oldest ? ['reference' => $oldest['reference'], 'kind' => $oldest['kind'], 'createdAt' => $oldest['created_at'],
            'days' => (int) floor((time() - strtotime($oldest['created_at'])) / 86400)] : null,
    ];
}
