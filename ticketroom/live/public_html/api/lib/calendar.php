<?php
// The admin Calendar (Admin portal, Calendar): South African public holidays
// for any year, events by day and by month (which months are busy), and
// customers' birthdays. A birthday is the day and month only, added by the
// customer under Account, Settings; no year, so no age is kept.
//
// Birthday wishes: one email on the day, after 9am, once a year per person,
// only while an admin has them switched on (Calendar, Birthday wishes).
// Removing the birthday stops them. No discount or money is ever attached.
declare(strict_types=1);

const CAL_TZ = 'Africa/Johannesburg';
const CAL_FIXED = ['01-01' => "New Year's Day", '03-21' => 'Human Rights Day', '04-27' => 'Freedom Day', '05-01' => "Workers' Day", '06-16' => 'Youth Day',
    '08-09' => "National Women's Day", '09-24' => 'Heritage Day', '12-16' => 'Day of Reconciliation', '12-25' => 'Christmas Day', '12-26' => 'Day of Goodwill'];

// Easter Sunday (Gregorian), for Good Friday and Family Day.
function cal_easter(int $y): DateTimeImmutable
{
    $a = $y % 19; $b = intdiv($y, 100); $c = $y % 100; $d = intdiv($b, 4); $e = $b % 4; $f = intdiv($b + 8, 25); $g = intdiv($b - $f + 1, 3);
    $h = (19 * $a + $b - $d - $g + 15) % 30; $i = intdiv($c, 4); $k = $c % 4; $l = (32 + 2 * $e + 2 * $i - $h - $k) % 7; $m = intdiv($a + 11 * $h + 22 * $l, 451);
    $month = intdiv($h + $l - 7 * $m + 114, 31); $day = (($h + $l - 7 * $m + 114) % 31) + 1;
    return new DateTimeImmutable(sprintf('%04d-%02d-%02d', $y, $month, $day), new DateTimeZone(CAL_TZ));
}
// Public Holidays Act: a holiday on a Sunday makes the Monday a holiday too,
// unless that Monday already is one. Days the government adds for one year
// only (an election day, for example) are not known in advance.
function sa_public_holidays(int $y): array
{
    $list = [];
    foreach (CAL_FIXED as $md => $name) $list["$y-$md"] = $name;
    $easter = cal_easter($y);
    $list[$easter->modify('-2 days')->format('Y-m-d')] = 'Good Friday';
    $list[$easter->modify('+1 day')->format('Y-m-d')] = 'Family Day';
    $out = $list;
    foreach ($list as $date => $name) {
        if ((new DateTimeImmutable($date))->format('w') !== '0') continue;
        $mon = (new DateTimeImmutable($date))->modify('+1 day')->format('Y-m-d');
        if (!isset($list[$mon])) $out[$mon] = "$name (observed)";
    }
    ksort($out);
    return array_map(fn($d, $n) => ['date' => $d, 'name' => $n], array_keys($out), $out);
}
// The birthdays to wish on a day: on 28 February in a year without a
// 29th, people born on the 29th too.
function cal_birthday_keys(DateTimeImmutable $d): array
{
    $k = [$d->format('m-d')];
    if ($k[0] === '02-28' && $d->format('L') === '0') $k[] = '02-29';
    return $k;
}
function cal_sa_day(string $iso): string
{
    return (new DateTimeImmutable($iso))->setTimezone(new DateTimeZone(CAL_TZ))->format('Y-m-d');
}
function cal_next_day(string $day): string { return (new DateTimeImmutable($day))->modify('+1 day')->format('Y-m-d'); }
// Listed events that really happen (published or done; not tests, drafts or cancelled ones).
function cal_events(string $fromIso, string $toIso, int $limit = 2000): array
{
    return rows("SELECT e.id, e.title, e.starts_at, e.status, o.name AS organiser, (SELECT COALESCE(SUM(t.quantity_sold), 0) FROM ticket_types t WHERE t.event_id = e.id) AS sold
                   FROM events e JOIN organisers o ON o.id = e.organiser_id
                  WHERE e.is_test = 0 AND e.status IN ('published','completed') AND e.starts_at >= ? AND e.starts_at < ? ORDER BY e.starts_at LIMIT $limit", [$fromIso, $toIso]);
}
const CAL_PEOPLE = "status = 'active' AND guest = 0 AND account_type = 'customer'";
// Everything on each day from $from up to (not including) $to, both Y-m-d.
function cal_range(string $from, string $to): array
{
    $days = [];
    $slot = function (string $d) use (&$days) { $days[$d] ??= ['date' => $d, 'holidays' => [], 'events' => [], 'birthdays' => 0]; };
    for ($y = (int) substr($from, 0, 4); $y <= (int) substr($to, 0, 4); $y++) {
        foreach (sa_public_holidays($y) as $h) if ($h['date'] >= $from && $h['date'] < $to) { $slot($h['date']); $days[$h['date']]['holidays'][] = $h['name']; }
    }
    foreach (cal_events(vat_day_start($from), vat_day_start($to)) as $e) {
        $d = cal_sa_day($e['starts_at']);
        $slot($d);
        $days[$d]['events'][] = ['id' => $e['id'], 'title' => $e['title'], 'startsAt' => $e['starts_at'], 'organiser' => $e['organiser'], 'sold' => (int) $e['sold']];
    }
    $map = [];
    for ($d = new DateTimeImmutable($from); $d->format('Y-m-d') < $to; $d = $d->modify('+1 day')) foreach (cal_birthday_keys($d) as $k) $map[$k][] = $d->format('Y-m-d');
    if ($map) {
        $in = implode(',', array_fill(0, count($map), '?'));
        foreach (rows("SELECT birthday, count(*) AS n FROM users WHERE birthday IN ($in) AND " . CAL_PEOPLE . ' GROUP BY birthday', array_keys($map)) as $b) {
            foreach ($map[$b['birthday']] ?? [] as $d) { $slot($d); $days[$d]['birthdays'] += (int) $b['n']; }
        }
    }
    ksort($days);
    return array_values($days);
}
function cal_month(int $y, int $m): array
{
    $from = sprintf('%04d-%02d-01', $y, $m);
    $to = (new DateTimeImmutable($from))->modify('+1 month')->format('Y-m-d');
    return cal_range($from, $to);
}
// The next 45 days, one line per holiday, per day with events and per day with birthdays.
function cal_coming(?string $today = null, int $days = 45): array
{
    $today ??= (new DateTimeImmutable('now', new DateTimeZone(CAL_TZ)))->format('Y-m-d');
    $to = (new DateTimeImmutable($today))->modify("+$days days")->format('Y-m-d');
    $out = [];
    foreach (cal_range($today, $to) as $d) {
        foreach ($d['holidays'] as $h) $out[] = ['date' => $d['date'], 'kind' => 'holiday', 'text' => $h];
        if ($d['events']) $out[] = ['date' => $d['date'], 'kind' => 'events', 'text' => count($d['events']) === 1 ? $d['events'][0]['title'] : plural(count($d['events']), 'event'), 'count' => count($d['events'])];
        if ($d['birthdays']) $out[] = ['date' => $d['date'], 'kind' => 'birthdays', 'text' => plural($d['birthdays'], 'birthday'), 'count' => $d['birthdays']];
    }
    return $out;
}
// Which months are busy: events and tickets sold by month, with holidays and birthdays.
function cal_year(int $y): array
{
    $months = [];
    for ($m = 1; $m <= 12; $m++) $months[$m] = ['month' => $m, 'events' => 0, 'tickets' => 0, 'holidays' => 0, 'birthdays' => 0];
    foreach (rows("SELECT e.starts_at, (SELECT COALESCE(SUM(t.quantity_sold), 0) FROM ticket_types t WHERE t.event_id = e.id) AS sold FROM events e
                    WHERE e.is_test = 0 AND e.status IN ('published','completed') AND e.starts_at >= ? AND e.starts_at < ?", [vat_day_start("$y-01-01"), vat_day_start(($y + 1) . '-01-01')]) as $e) {
        $m = (int) substr(cal_sa_day($e['starts_at']), 5, 2);
        $months[$m]['events']++;
        $months[$m]['tickets'] += (int) $e['sold'];
    }
    foreach (sa_public_holidays($y) as $h) $months[(int) substr($h['date'], 5, 2)]['holidays']++;
    foreach (rows('SELECT SUBSTR(birthday, 1, 2) AS mm, count(*) AS n FROM users WHERE birthday IS NOT NULL AND ' . CAL_PEOPLE . ' GROUP BY SUBSTR(birthday, 1, 2)') as $b) {
        $m = (int) $b['mm'];
        if ($m >= 1 && $m <= 12) $months[$m]['birthdays'] = (int) $b['n'];
    }
    $busiest = null;
    foreach ($months as $x) if ($x['events'] && (!$busiest || $x['events'] > $busiest['events'] || ($x['events'] === $busiest['events'] && $x['tickets'] > $busiest['tickets']))) $busiest = $x;
    return ['year' => $y, 'months' => array_values($months), 'busiest' => $busiest ? $busiest['month'] : null];
}
// One day: holidays, events and, for admin and support, who has a birthday.
function cal_day(string $day, bool $names): array
{
    $d = cal_range($day, cal_next_day($day))[0] ?? ['date' => $day, 'holidays' => [], 'events' => [], 'birthdays' => 0];
    $d['people'] = null;
    if ($names && $d['birthdays']) {
        $keys = cal_birthday_keys(new DateTimeImmutable($day));
        $in = implode(',', array_fill(0, count($keys), '?'));
        $year = substr($day, 0, 4);
        $d['people'] = array_map(fn($u) => ['name' => $u['full_name'], 'wished' => (bool) val('SELECT 1 FROM notification_log WHERE key = ?', ["birthday:{$u['id']}:$year"])],
            rows("SELECT id, full_name FROM users WHERE birthday IN ($in) AND " . CAL_PEOPLE . ' ORDER BY full_name LIMIT 200', $keys));
    }
    return $d;
}
// Birthday wishes (bootstrap.php jobs). notify_once keeps it to one a year per person.
function cal_birthday_wishes(?DateTimeImmutable $now = null): int
{
    if (empty(setting('wishes')['birthday'])) return 0;
    $now = ($now ?? new DateTimeImmutable('now'))->setTimezone(new DateTimeZone(CAL_TZ));
    if ((int) $now->format('G') < 9) return 0;
    $keys = cal_birthday_keys($now);
    $in = implode(',', array_fill(0, count($keys), '?'));
    $year = $now->format('Y');
    $sent = 0;
    foreach (rows("SELECT id, email, full_name FROM users WHERE birthday IN ($in) AND " . CAL_PEOPLE . ' AND email_verified_at IS NOT NULL ORDER BY id LIMIT 5000', $keys) as $u) {
        if (notify_once("birthday:{$u['id']}:$year", ['to' => $u['email'], 'userId' => $u['id']] + tpl('birthdayWish', ['name' => $u['full_name']]))) $sent++;
        if ($sent >= 1000) break; // the rest go on the next run
    }
    return $sent;
}
// What the Calendar page shows about wishes: how many customers added a birthday, and the latest sent.
function cal_wishes_status(bool $names): array
{
    $year = (new DateTimeImmutable('now', new DateTimeZone(CAL_TZ)))->format('Y');
    $recent = [];
    if ($names) foreach (rows("SELECT key, created_at FROM notification_log WHERE key LIKE 'birthday:%' ORDER BY created_at DESC LIMIT 10") as $r) {
        $id = explode(':', (string) $r['key'])[1] ?? '';
        $recent[] = ['name' => (string) (val('SELECT full_name FROM users WHERE id = ?', [$id]) ?? ''), 'at' => $r['created_at']];
    }
    return ['on' => !empty(setting('wishes')['birthday']), 'withBirthday' => (int) val('SELECT count(*) FROM users WHERE birthday IS NOT NULL AND ' . CAL_PEOPLE),
        'sentThisYear' => (int) val('SELECT count(*) FROM notification_log WHERE key LIKE ?', ["birthday:%:$year"]), 'recent' => $recent];
}
