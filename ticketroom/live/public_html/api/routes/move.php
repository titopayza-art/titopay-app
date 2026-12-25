<?php
// MOVE by TicketRoom: run clubs, races, rides and active sport on one page
// (/move), and MOVE alerts. A signed-in customer turns alerts on; each new
// public run club or sport event is emailed to them once, with an unsubscribe link.

route('GET', '/api/me/move', function () {
    $u = require_auth();
    return ['subscribed' => (bool) val('SELECT 1 FROM move_subscribers WHERE user_id = ?', [$u['id']])];
});
route('POST', '/api/me/move', function () {
    $u = require_auth();
    limit('move-sub', 20, 3600);
    if (!val('SELECT 1 FROM move_subscribers WHERE user_id = ?', [$u['id']])) q('INSERT INTO move_subscribers (user_id, created_at) VALUES (?, ?)', [$u['id'], now_iso()]);
    return ['subscribed' => true];
});
route('DELETE', '/api/me/move', function () {
    $u = require_auth();
    q('DELETE FROM move_subscribers WHERE user_id = ?', [$u['id']]);
    return ['subscribed' => false];
});

// The job (bootstrap.php jobs()): run clubs and sport events published in the
// last 3 days that have not been announced yet, sent once to everyone with alerts on.
function move_send_alerts(): int
{
    $new = rows("SELECT id, slug, title, city, venue_name FROM events WHERE (format = 'run_club' OR category = 'sport') AND status = 'published' AND is_private = 0 AND published_at >= ?
                  AND id NOT IN (SELECT event_id FROM move_sent) ORDER BY published_at LIMIT 20", [iso_at(microtime(true) - 3 * 86400)]);
    if (!$new) return 0;
    $people = rows("SELECT u.id, u.email, u.full_name FROM move_subscribers m JOIN users u ON u.id = m.user_id WHERE u.email NOT LIKE '%@deleted.ticketroom.invalid'");
    $sent = 0;
    foreach ($new as $e) {
        // Marked first, so a run that stops half way never sends the same event twice.
        q('INSERT INTO move_sent (event_id, sent_at) VALUES (?, ?)', [$e['id'], now_iso()]);
        $where = trim(implode(', ', array_filter([$e['venue_name'] ?? '', $e['city'] ?? ''])));
        foreach ($people as $p) {
            $first = trim(explode(' ', (string) $p['full_name'])[0] ?? '');
            $stop = base_url() . '/unsubscribe?t=' . sign_link(['mv' => $p['id']], 365 * 86400);
            outbox_enqueue(['to' => $p['email'], 'userId' => $p['id'], 'eventId' => $e['id'], 'kind' => 'transactional',
                'subject' => "New on MOVE: {$e['title']}",
                'body' => ($first !== '' ? "Hi $first,\n\n" : "Hi,\n\n") . "Something new is on MOVE by TicketRoom.\n\n{$e['title']}" . ($where !== '' ? "\n$where" : '')
                    . "\n\nSee the details and book:\n" . base_url() . "/events/{$e['slug']}\n\nAll run clubs: " . base_url() . "/move\n\n"
                    . "You get this because you turned on MOVE alerts. To stop them:\n$stop\n"]);
            $sent++;
        }
    }
    return $sent;
}

// ============================================================== race day
// Tools for run clubs, races and sport events: race numbers on every entry,
// medals given at the finish by scanning the ticket, and the participant list
// (lib/reports.php, kind 'participants').
function race_state(string $eventId): array
{
    $next = val('SELECT race_next FROM events WHERE id = ?', [$eventId]);
    $c = row("SELECT COUNT(*) AS entries, COALESCE(SUM(CASE WHEN race_no IS NOT NULL THEN 1 ELSE 0 END), 0) AS numbered, COALESCE(SUM(CASE WHEN medal_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS medals
                FROM tickets WHERE event_id = ? AND test = 0 AND status IN ('valid','used')", [$eventId]);
    $ask = row('SELECT ask_emergency, ask_asa FROM events WHERE id = ?', [$eventId]);
    $given = (int) val('SELECT COUNT(*) FROM orders WHERE event_id = ? AND entry_details IS NOT NULL', [$eventId]);
    return ['on' => $next !== null, 'next' => $next !== null ? (int) $next : null, 'entries' => (int) $c['entries'], 'numbered' => (int) $c['numbered'], 'medals' => (int) $c['medals'],
        'askEmergency' => (bool) $ask['ask_emergency'], 'askAsa' => (bool) $ask['ask_asa'], 'detailsGiven' => $given];
}
route('GET', '/api/organiser/:orgId/events/:eventId/race-numbers', function ($a) {
    $u = require_auth();
    event_access($u, $a['orgId'], $a['eventId'], ['owner', 'manager', 'marketing', 'finance', 'viewer']);
    return race_state($a['eventId']);
});
// On: entries already sold are numbered in the order they were booked, from
// the first number (or after the highest number given before). Off: no new
// numbers and none shown; the numbers already given are kept.
route('PUT', '/api/organiser/:orgId/events/:eventId/race-numbers', function ($a) {
    $u = require_auth();
    ['event' => $event] = event_access($u, $a['orgId'], $a['eventId'], ['owner', 'manager']);
    $b = check(body(), ['on' => R::bool(), 'start' => R::int(['min' => 1, 'max' => 999999, 'optional' => true])]);
    tx(function () use ($event, $b) {
        $id = $event['id'];
        if (!$b['on']) { q('UPDATE events SET race_next = NULL, updated_at = ? WHERE id = ?', [now_iso(), $id]); return; }
        $next = max((int) ($b['start'] ?? 1), (int) val('SELECT COALESCE(MAX(race_no), 0) FROM tickets WHERE event_id = ?', [$id]) + 1);
        foreach (rows("SELECT id FROM tickets WHERE event_id = ? AND race_no IS NULL AND test = 0 AND status IN ('valid','used') ORDER BY created_at, id", [$id]) as $t) {
            q('UPDATE tickets SET race_no = ? WHERE id = ?', [$next++, $t['id']]);
        }
        q('UPDATE events SET race_next = ?, updated_at = ? WHERE id = ?', [$next, now_iso(), $id]);
    });
    audit('event.race_numbers', ['actor' => $u, 'entityType' => 'event', 'entityId' => $event['id'], 'organiserId' => $event['organiser_id'], 'details' => ['on' => (bool) $b['on'], 'start' => $b['start'] ?? null]]);
    return race_state($event['id']);
});
// Entry details asked at checkout: an emergency contact and an ASA licence
// number (lib/domain.php order_entry_details). Bookings made before a switch
// was turned on are not asked again.
route('PUT', '/api/organiser/:orgId/events/:eventId/race-entry', function ($a) {
    $u = require_auth();
    ['event' => $event] = event_access($u, $a['orgId'], $a['eventId'], ['owner', 'manager']);
    $b = check(body(), ['askEmergency' => R::bool(), 'askAsa' => R::bool()]);
    q('UPDATE events SET ask_emergency = ?, ask_asa = ?, updated_at = ? WHERE id = ?', [$b['askEmergency'] ? 1 : 0, $b['askAsa'] ? 1 : 0, now_iso(), $event['id']]);
    audit('event.race_entry', ['actor' => $u, 'entityType' => 'event', 'entityId' => $event['id'], 'organiserId' => $event['organiser_id'], 'details' => ['askEmergency' => (bool) $b['askEmergency'], 'askAsa' => (bool) $b['askAsa']]]);
    return race_state($event['id']);
});
// The finish line: scanning a ticket in the scanner's Medals mode gives one
// medal per entry. A second scan of the same ticket says when it was given.
function medal_scan(array $staff, array $b): array
{
    return tx(function () use ($staff, $b) {
        $p = qr_parse($b['payload']);
        if (!$p) return ['outcome' => 'invalid', 'message' => 'Not a TicketRoom ticket, or the code has been altered.'];
        $t = row('SELECT * FROM tickets WHERE code = ?', [$p['code']]);
        if (!$t) return ['outcome' => 'invalid', 'message' => 'Ticket not found.'];
        if ($p['signed'] && $p['version'] !== (int) $t['qr_version']) return ['outcome' => 'replaced', 'message' => 'This code was replaced. Ask for the current ticket.'];
        if ($t['event_id'] !== $b['eventId']) return ['outcome' => 'wrong_event', 'message' => 'This ticket is for a different event.'];
        if (!in_array($t['status'], ['valid', 'used'], true) || (int) $t['test'] === 1) return ['outcome' => 'invalid', 'message' => 'This ticket is not valid, so no medal.', 'holderName' => $t['holder_name']];
        $who = ['holderName' => $t['holder_name'], 'ticketType' => val('SELECT name FROM ticket_types WHERE id = ?', [$t['ticket_type_id']]),
            'raceNo' => $t['race_no'] !== null && val('SELECT race_next FROM events WHERE id = ?', [$t['event_id']]) !== null ? (int) $t['race_no'] : null];
        $at = now_iso();
        if (affected('UPDATE tickets SET medal_at = ?, medal_by = ?, updated_at = ? WHERE id = ? AND medal_at IS NULL', [$at, $staff['id'], $at, $t['id']]) === 0) {
            return ['outcome' => 'medal_given', 'message' => 'Medal already given.', 'medalAt' => val('SELECT medal_at FROM tickets WHERE id = ?', [$t['id']])] + $who;
        }
        return ['outcome' => 'medal', 'message' => 'Give medal', 'medals' => (int) val("SELECT COUNT(*) FROM tickets WHERE event_id = ? AND medal_at IS NOT NULL", [$t['event_id']])] + $who;
    });
}
route('POST', '/api/staff/medal', function () {
    $u = require_auth();
    limit('scan', 240, 60, $u['id']);
    $b = check(body(), ['eventId' => R::uuid(), 'payload' => R::str(['max' => 120])]);
    event_staff_access($u, $b['eventId'], 'can_scan');
    return medal_scan($u, $b);
});
