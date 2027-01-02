<?php
// Admin portal, Calendar (lib/calendar.php), and the customer's own birthday.
declare(strict_types=1);

// Admin and support see who has a birthday; finance sees how many.
function cal_names_ok(array $u): bool { return (bool) array_intersect(['admin', 'support'], $u['platformRoles'] ?? []); }

route('GET', '/api/admin/calendar', function () {
    $u = adm_any();
    $month = (string) (qs('month') ?? '');
    if ($month === '') $month = (new DateTimeImmutable('now', new DateTimeZone(CAL_TZ)))->format('Y-m');
    if (!preg_match('/^(\d{4})-(\d{2})$/', $month, $m) || (int) $m[2] < 1 || (int) $m[2] > 12 || (int) $m[1] < 2000 || (int) $m[1] > 2100) throw invalid(['month' => 'Use a month like 2027-03.']);
    return ['month' => $month, 'days' => cal_month((int) $m[1], (int) $m[2]), 'coming' => cal_coming(), 'wishes' => cal_wishes_status(cal_names_ok($u))];
});
route('GET', '/api/admin/calendar/year', function () {
    adm_any();
    $y = (int) (qs('year') ?? (new DateTimeImmutable('now', new DateTimeZone(CAL_TZ)))->format('Y'));
    if ($y < 2000 || $y > 2100) throw invalid(['year' => 'Use a year like 2027.']);
    return cal_year($y);
});
route('GET', '/api/admin/calendar/day', function () {
    $u = adm_any();
    $d = (string) (qs('date') ?? '');
    if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $d, $m) || !checkdate((int) $m[2], (int) $m[3], (int) $m[1])) throw invalid(['date' => 'Use a date like 2027-03-01.']);
    return cal_day($d, cal_names_ok($u));
});

// The customer's birthday: day and month, or nothing.
route('PUT', '/api/auth/me/birthday', function () {
    $u = require_auth();
    limit('birthday', 20, 3600, $u['id']);
    $b = check(body(), ['month' => R::int(['optional' => true, 'fallback' => null, 'min' => 1, 'max' => 12]), 'day' => R::int(['optional' => true, 'fallback' => null, 'min' => 1, 'max' => 31])]);
    $month = $b['month'] ?? null; $day = $b['day'] ?? null;
    if (($month === null) !== ($day === null)) throw invalid([$month === null ? 'month' : 'day' => 'Choose both the day and the month, or neither.']);
    if ($month !== null && !checkdate($month, $day, 2024)) throw invalid(['day' => 'That day is not in that month.']);
    $v = $month === null ? null : sprintf('%02d-%02d', $month, $day);
    q('UPDATE users SET birthday = ?, updated_at = ? WHERE id = ?', [$v, now_iso(), $u['id']]);
    return ['birthday' => $v];
});
