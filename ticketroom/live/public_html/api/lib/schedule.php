<?php
// Run clubs and tours or attractions: one listing that runs on set days, with
// a calendar the organiser sets (days of the week, start times, places per
// session, closed dates) and a date (and time) each buyer picks.
//
// The event's starts_at and ends_at are the first and last session, and its
// capacity is places per session times the number of sessions, so the
// listing, sales and reports work as for any event. Places are counted per
// session in event_slots, in the same transaction as the ticket holds.
//
// A session is keyed "YYYY-MM-DD" (any time on the day) or "YYYY-MM-DDTHH:MM"
// (a start time), in South African time.
declare(strict_types=1);

const EVENT_FORMATS = ['event', 'run_club', 'attraction'];
const SCHED_MAX_DAYS = 366;
const SCHED_MAX_TIMES = 12;
const SCHED_MAX_CLOSED = 120;
const SCHED_TZ = 'Africa/Johannesburg';

function sched_tz(): DateTimeZone { static $z = null; return $z ??= new DateTimeZone(SCHED_TZ); }
function sched_is_daily(?array $event): bool { return $event && in_array($event['format'] ?? 'event', ['run_club', 'attraction'], true) && !empty($event['schedule_json']); }
function sched_of(array $event): ?array
{
    if (!sched_is_daily($event)) return null;
    $s = json_decode((string) $event['schedule_json'], true);
    return is_array($s) ? $s : null;
}

// Checks and tidies what the organiser typed. Throws a 400 naming the field.
function sched_parse($raw, bool $allowPastStart = false): array
{
    $s = is_string($raw) ? json_decode($raw, true) : $raw;
    if (!is_array($s)) throw bad('The calendar could not be read.', ['schedule' => 'Set the days and times again.']);
    $date = function ($v, string $field, string $label) {
        if (!is_string($v) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $v) || !DateTimeImmutable::createFromFormat('!Y-m-d', $v, sched_tz())
            || DateTimeImmutable::createFromFormat('!Y-m-d', $v, sched_tz())->format('Y-m-d') !== $v) throw bad("Choose $label.", [$field => 'Choose a date.']);
        return $v;
    };
    $time = fn($v) => is_string($v) && preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $v = trim(str_replace(['h', '.'], ':', $v))) ? $v
        : (is_string($v) && preg_match('/^(\d):([0-5]\d)$/', $v, $m) ? "0{$m[1]}:{$m[2]}" : null);
    $from = $date($s['from'] ?? null, 'scheduleFrom', 'the first date');
    $until = $date($s['until'] ?? null, 'scheduleUntil', 'the last date');
    $today = (new DateTimeImmutable('today', sched_tz()))->format('Y-m-d');
    if ($until < $from) throw bad('The last date must be on or after the first date.', ['scheduleUntil' => 'After the first date.']);
    if ($until < $today) throw bad('The last date has already passed.', ['scheduleUntil' => 'Choose a later date.']);
    if (!$allowPastStart && $from < $today) throw bad('The first date has already passed.', ['scheduleFrom' => 'Today or later.']);
    $span = (int) (new DateTimeImmutable($from))->diff(new DateTimeImmutable($until))->days;
    if ($span >= SCHED_MAX_DAYS) throw bad('A calendar can run for up to 12 months. Make a new listing for the next year.', ['scheduleUntil' => 'Up to 12 months after the first date.']);
    $days = array_values(array_unique(array_filter(array_map('intval', (array) ($s['days'] ?? [])), fn($d) => $d >= 1 && $d <= 7)));
    sort($days);
    if (!$days) throw bad('Choose at least one day of the week.', ['scheduleDays' => 'Choose a day.']);
    $times = [];
    foreach ((array) ($s['times'] ?? []) as $t) {
        if (trim((string) $t) === '') continue;
        $n = $time((string) $t);
        if ($n === null) throw bad("\"$t\" is not a time. Use 24-hour times like 05:30 or 17:00.", ['scheduleTimes' => 'Use times like 05:30.']);
        $times[$n] = true;
    }
    $times = array_keys($times);
    sort($times);
    if (count($times) > SCHED_MAX_TIMES) throw bad('Up to ' . SCHED_MAX_TIMES . ' start times a day.', ['scheduleTimes' => 'Fewer times.']);
    $minutes = (int) ($s['minutes'] ?? 60);
    if ($times && ($minutes < 10 || $minutes > 720)) throw bad('A session lasts between 10 minutes and 12 hours.', ['scheduleMinutes' => '10 to 720 minutes.']);
    $opens = $time((string) ($s['opens'] ?? '')) ?? '09:00';
    $closes = $time((string) ($s['closes'] ?? '')) ?? '17:00';
    if (!$times && $closes <= $opens) throw bad('Closing time must be after opening time.', ['scheduleCloses' => 'After opening.']);
    $places = (int) ($s['places'] ?? 0);
    if ($places < 1 || $places > 20000) throw bad('Places per session must be between 1 and 20 000.', ['schedulePlaces' => '1 to 20 000.']);
    $closed = [];
    foreach ((array) ($s['closed'] ?? []) as $c) {
        $c = trim((string) $c);
        if ($c === '') continue;
        $closed[$date($c, 'scheduleClosed', 'closed dates as YYYY-MM-DD')] = true;
    }
    if (count($closed) > SCHED_MAX_CLOSED) throw bad('Up to ' . SCHED_MAX_CLOSED . ' closed dates.', ['scheduleClosed' => 'Fewer dates.']);
    $closed = array_keys($closed);
    sort($closed);
    $out = ['from' => $from, 'until' => $until, 'days' => $days, 'times' => $times, 'minutes' => $times ? $minutes : null,
        'opens' => $times ? null : $opens, 'closes' => $times ? null : $closes, 'places' => $places, 'closed' => $closed];
    if (!sched_sessions($out)) throw bad('No dates are open with these settings. Check the days of the week and closed dates.', ['scheduleDays' => 'No open dates.']);
    return $out;
}

function sched_at(string $day, string $hm): DateTimeImmutable { return new DateTimeImmutable("$day $hm", sched_tz()); }
function sched_iso(DateTimeImmutable $d): string { return iso_at((float) $d->format('U')); }

// Every session from one day to another (both South African dates, inclusive).
function sched_sessions(array $s, ?string $fromDay = null, ?string $toDay = null): array
{
    $first = max($s['from'], $fromDay ?? $s['from']);
    $last = min($s['until'], $toDay ?? $s['until']);
    if ($last < $first) return [];
    $closed = array_flip($s['closed'] ?? []);
    $days = array_flip($s['days']);
    $out = [];
    $d = new DateTimeImmutable($first, sched_tz());
    for ($i = 0; $i <= SCHED_MAX_DAYS && ($day = $d->format('Y-m-d')) <= $last; $i++, $d = $d->modify('+1 day')) {
        if (!isset($days[(int) $d->format('N')]) || isset($closed[$day])) continue;
        if ($s['times']) {
            foreach ($s['times'] as $t) {
                $start = sched_at($day, $t);
                $out[] = ['slot' => "{$day}T$t", 'date' => $day, 'time' => $t, 'startsAt' => sched_iso($start), 'endsAt' => sched_iso($start->modify("+{$s['minutes']} minutes"))];
            }
        } else {
            $out[] = ['slot' => $day, 'date' => $day, 'time' => null, 'startsAt' => sched_iso(sched_at($day, $s['opens'])), 'endsAt' => sched_iso(sched_at($day, $s['closes']))];
        }
    }
    return $out;
}

// The event fields a calendar sets: first start, last end, and total places.
function sched_derive(array $s): array
{
    $list = sched_sessions($s);
    return ['startsAt' => $list[0]['startsAt'], 'endsAt' => end($list)['endsAt'], 'capacity' => min(5000000, $s['places'] * count($list)), 'sessions' => count($list)];
}

// One session of an event, or null when the calendar has no such session.
function sched_session(array $event, string $slot): ?array
{
    $s = sched_of($event);
    if (!$s || !preg_match('/^(\d{4}-\d{2}-\d{2})(T([01]\d|2[0-3]):[0-5]\d)?$/', $slot, $m)) return null;
    foreach (sched_sessions($s, $m[1], $m[1]) as $x) if ($x['slot'] === $slot) return $x;
    return null;
}
// A session can still be booked until it starts; a day ticket until closing time.
function sched_bookable(array $x): bool { return to_unix($x['time'] ? $x['startsAt'] : $x['endsAt']) > microtime(true); }

// Places taken per session (sold and held), for the calendar shown to buyers.
function sched_taken(string $eventId, string $fromDay, string $toDay): array
{
    $out = [];
    foreach (rows('SELECT slot, sold + held AS n FROM event_slots WHERE event_id = ? AND slot >= ? AND slot <= ?', [$eventId, $fromDay, $toDay . 'U']) as $r) $out[$r['slot']] = (int) $r['n'];
    return $out;
}
function sched_public(array $event, string $fromDay, int $days): array
{
    $s = sched_of($event);
    if (!$s) return [];
    $toDay = (new DateTimeImmutable($fromDay, sched_tz()))->modify('+' . max(0, $days - 1) . ' days')->format('Y-m-d');
    $taken = sched_taken($event['id'], $fromDay, $toDay);
    $out = [];
    foreach (sched_sessions($s, $fromDay, $toDay) as $x) {
        $left = max(0, $s['places'] - ($taken[$x['slot']] ?? 0));
        $out[] = ['slot' => $x['slot'], 'date' => $x['date'], 'time' => $x['time'], 'startsAt' => $x['startsAt'], 'endsAt' => $x['endsAt'],
            'left' => $left, 'open' => $left > 0 && sched_bookable($x)];
    }
    return $out;
}

// The session for a new order. A buyer picks one; at the door (box office)
// with none given, today's next session is used.
function sched_pick(array $event, ?string $slot): array
{
    if ($slot === null || $slot === '') {
        $today = (new DateTimeImmutable('today', sched_tz()))->format('Y-m-d');
        foreach (sched_sessions(sched_of($event), $today, $today) as $x) if (sched_bookable($x)) return $x;
        throw bad('Choose a date for your booking.', ['visitAt' => 'Choose a date.']);
    }
    $x = sched_session($event, $slot);
    if (!$x) throw conflict('That date is not open. Choose another date.', 'session_unavailable');
    if (!sched_bookable($x)) throw conflict('That session has already started. Choose a later one.', 'session_unavailable');
    return $x;
}
// Holds places in one session, or says it is full. Same transaction as the order.
function sched_hold(array $event, string $slot, int $people): void
{
    $places = (int) (sched_of($event)['places'] ?? 0);
    q('INSERT OR IGNORE INTO event_slots (event_id, slot, sold, held) VALUES (?, ?, 0, 0)', [$event['id'], $slot]);
    if (affected('UPDATE event_slots SET held = held + ? WHERE event_id = ? AND slot = ? AND sold + held + ? <= ?', [$people, $event['id'], $slot, $people, $places]) === 0) {
        $left = max(0, $places - (int) val('SELECT sold + held FROM event_slots WHERE event_id = ? AND slot = ?', [$event['id'], $slot]));
        throw conflict($left ? 'Only ' . plural($left, 'place') . ' left in that session.' : 'That session is full. Choose another date or time.', 'sold_out');
    }
}
function sched_order_people(string $orderId): int
{
    return (int) val('SELECT COALESCE(SUM(oi.quantity * tt.admits),0) FROM order_items oi JOIN ticket_types tt ON tt.id = oi.ticket_type_id WHERE oi.order_id = ?', [$orderId]);
}
function sched_order_sold(array $order): void
{
    if (empty($order['visit_at'])) return;
    $n = sched_order_people($order['id']);
    q('UPDATE event_slots SET held = MAX(held - ?, 0), sold = sold + ? WHERE event_id = ? AND slot = ?', [$n, $n, $order['event_id'], $order['visit_at']]);
}
function sched_order_released(array $order): void
{
    if (empty($order['visit_at'])) return;
    q('UPDATE event_slots SET held = MAX(held - ?, 0) WHERE event_id = ? AND slot = ?', [sched_order_people($order['id']), $order['event_id'], $order['visit_at']]);
}
// Tickets handed back (a free ticket someone can't use): their places open again.
function sched_tickets_freed(array $ticketIds): void
{
    if (!$ticketIds) return;
    foreach (rows('SELECT t.event_id, t.visit_at, SUM(CASE WHEN tt.own_tickets = 1 THEN 1 ELSE tt.admits END) AS n FROM tickets t JOIN ticket_types tt ON tt.id = t.ticket_type_id WHERE t.visit_at IS NOT NULL AND t.id IN (' . placeholders($ticketIds) . ') GROUP BY t.event_id, t.visit_at', $ticketIds) as $r)
        q('UPDATE event_slots SET sold = MAX(sold - ?, 0) WHERE event_id = ? AND slot = ?', [(int) $r['n'], $r['event_id'], $r['visit_at']]);
}
// The visit columns a ticket carries, from its order's session.
function sched_ticket_cols(array $event, ?string $slot): array
{
    if (!$slot) return [];
    $x = sched_session($event, $slot);
    return ['visit_at' => $slot, 'visit_starts_at' => $x['startsAt'] ?? null, 'visit_ends_at' => $x['endsAt'] ?? null];
}
// "Sat 20 Dec 2026, 05:30" or "Sat 20 Dec 2026, any time 09:00 to 17:00".
function sched_visit_label(string $slot, ?array $event = null): string
{
    $day = substr($slot, 0, 10);
    $d = new DateTimeImmutable($day, sched_tz());
    $time = strlen($slot) > 10 ? substr($slot, 11, 5) : null;
    $s = $event ? sched_of($event) : null;
    return $d->format('D j M Y') . ', ' . ($time ?? ($s ? "any time {$s['opens']} to {$s['closes']}" : 'any time that day'));
}

// Organiser input: when a listing runs on a calendar, its dates and capacity
// come from the calendar. Returns the raw body with those fields filled in.
function sched_event_input(array $raw, ?array $event): array
{
    $format = $raw['format'] ?? ($event['format'] ?? 'event');
    if (!in_array($format, EVENT_FORMATS, true)) return $raw; // the validator names the problem
    if ($format === 'event') {
        // Back to a one-off event: the calendar is cleared.
        if ($event && sched_is_daily($event) && array_key_exists('format', $raw)) $raw['schedule'] = '';
        else unset($raw['schedule']);
        return $raw;
    }
    if (!array_key_exists('schedule', $raw) && !array_key_exists('format', $raw)) return $raw;
    $src = $raw['schedule'] ?? ($event['schedule_json'] ?? null);
    if ($src === null || $src === '') throw bad('Set the days and times this runs.', ['schedule' => 'Set the calendar.']);
    $s = sched_parse($src, $event !== null);
    $d = sched_derive($s);
    $raw['schedule'] = json_encode($s, JSON_UNESCAPED_SLASHES);
    $raw['startsAt'] = $d['startsAt'];
    $raw['endsAt'] = $d['endsAt'];
    $raw['capacity'] = $d['capacity'];
    unset($raw['doorsOpenAt']);
    // Waitlists count places over all dates, not per session: off here.
    $raw['waitlistEnabled'] = false;
    return $raw;
}
// A change to the calendar after bookings: every booked session stays open,
// with room for the people already booked.
function sched_change_assert(array $event, array $b, int $occupied): void
{
    $was = sched_is_daily($event);
    $format = $b['format'] ?? ($event['format'] ?? 'event');
    if ($occupied > 0 && array_key_exists('format', $b) && $format !== ($event['format'] ?? 'event') && ($was || $format !== 'event'))
        throw conflict('Tickets have been sold, so this listing cannot switch between a one-off event and a calendar.', 'format_locked');
    if (!$was || empty($b['schedule'])) return;
    $s = json_decode((string) $b['schedule'], true);
    foreach (rows('SELECT slot, sold + held AS n FROM event_slots WHERE event_id = ? AND sold + held > 0', [$event['id']]) as $r) {
        $x = null;
        if (preg_match('/^\d{4}-\d{2}-\d{2}/', $r['slot'], $m)) foreach (sched_sessions($s, $m[0], $m[0]) as $y) if ($y['slot'] === $r['slot']) $x = $y;
        if (!$x && to_unix(substr($r['slot'], 0, 10) . 'T23:59:59+02:00') > microtime(true))
            throw conflict('People are booked for ' . sched_visit_label($r['slot']) . '. Keep that session open, or cancel their bookings first.', 'session_booked');
        if ($x && (int) $r['n'] > $s['places'])
            throw conflict(((int) $r['n'] === 1 ? '1 person is' : "{$r['n']} people are") . ' booked for ' . sched_visit_label($r['slot']) . ', more than ' . $s['places'] . ' places.', 'session_booked');
    }
}
// Short wording for cards and emails: "Mon, Wed and Fri at 05:30".
function sched_summary(array $s): string
{
    $names = [1 => 'Mon', 2 => 'Tue', 3 => 'Wed', 4 => 'Thu', 5 => 'Fri', 6 => 'Sat', 7 => 'Sun'];
    $d = $s['days'];
    $days = count($d) === 7 ? 'Daily' : ($d === [1, 2, 3, 4, 5] ? 'Weekdays' : ($d === [6, 7] ? 'Weekends' : implode(', ', array_map(fn($x) => $names[$x], $d))));
    return $days . ($s['times'] ? ' at ' . implode(', ', $s['times']) : ", {$s['opens']} to {$s['closes']}");
}
// What buyers see about a calendar listing: the calendar, a short summary and
// the next session that can still be booked (for cards and sorting).
function sched_public_fields(array &$e): void
{
    $s = sched_of($e);
    unset($e['schedule_json']);
    $e['format'] = $e['format'] ?? 'event';
    if (!$s) { $e['schedule'] = null; return; }
    $e['schedule'] = ['days' => $s['days'], 'times' => $s['times'], 'minutes' => $s['minutes'], 'opens' => $s['opens'], 'closes' => $s['closes'], 'from' => $s['from'], 'until' => $s['until']];
    $e['when_label'] = sched_summary($s);
    $today = (new DateTimeImmutable('today', sched_tz()))->format('Y-m-d');
    $e['next_at'] = null;
    foreach (sched_sessions($s, $today, (new DateTimeImmutable($today, sched_tz()))->modify('+31 days')->format('Y-m-d')) as $x) if (sched_bookable($x)) { $e['next_at'] = $x['startsAt']; break; }
}
