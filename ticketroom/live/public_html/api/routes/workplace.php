<?php
// My workplace (customer portal): the events someone works at for an
// organiser, what they may do there and when, the event's rules, the
// organiser's notes for the team, and queries about a customer. Scanning and
// box office sales themselves stay in /scan.
declare(strict_types=1);

// Who answers each kind of query: TicketRoom for tickets and payments (it can
// see orders, codes and refunds), the organiser for anything about the event.
const WORK_TOPICS = [
    'scan' => ['label' => "A ticket won't scan", 'category' => 'tickets', 'to' => 'ticketroom'],
    'payment' => ['label' => 'Payment or refund', 'category' => 'payment', 'to' => 'ticketroom'],
    'entry' => ['label' => 'Entry rules (age, ID, items)', 'category' => 'other', 'to' => 'organiser'],
    'conduct' => ['label' => 'Behaviour or safety', 'category' => 'other', 'to' => 'organiser'],
    'other' => ['label' => 'Something else', 'category' => 'other', 'to' => 'organiser'],
];
// Order states in words, for the query text people read.
const WORK_ORDER_WORDS = ['paid' => 'paid', 'pending_payment' => 'not paid yet', 'partially_refunded' => 'partly refunded', 'refunded' => 'refunded',
    'cancelled' => 'cancelled', 'expired' => 'expired', 'paid_unfulfilled' => 'paid, tickets not issued yet'];
const WORK_PAST_DAYS = 2;          // an event stays in the list this long after it ends
const WORK_THREAD_MAX = 40;        // messages on one query

function work_events(string $userId, ?string $eventId = null): array
{
    return rows("SELECT e.*, s.can_scan, s.can_manage_tags, s.can_sell_tickets, s.door_methods,
                        o.name AS organiser_name, o.contact_email AS organiser_email, o.contact_phone AS organiser_phone
                   FROM event_staff s JOIN events e ON e.id = s.event_id JOIN organisers o ON o.id = e.organiser_id
                  WHERE s.user_id = ? AND e.status IN ('published','completed') AND e.ends_at > ?" . ($eventId ? ' AND e.id = ?' : '') . '
                  ORDER BY e.starts_at', array_merge([$userId, iso_in(-WORK_PAST_DAYS * 86400)], $eventId ? [$eventId] : []));
}

// Box office from the moment tickets are on sale; the gate only around the
// event itself (the same hours admit() allows).
function work_view(array $e): array
{
    $now = microtime(true);
    $opens = to_unix($e['starts_at']) - ADMIT_BEFORE_H * 3600;
    $closes = to_unix($e['ends_at']) + ADMIT_AFTER_H * 3600;
    $scan = $now < $opens ? ['state' => 'later', 'at' => gmdate('Y-m-d\TH:i:s\Z', (int) $opens)] : ($now > $closes ? ['state' => 'closed'] : ['state' => 'open']);
    $sell = door_sales_open($e, $now) ? ['state' => 'open']
        : (!empty($e['sales_start_at']) && to_unix($e['sales_start_at']) > $now ? ['state' => 'later', 'at' => $e['sales_start_at']] : ['state' => 'closed']);
    $canSell = (bool) $e['can_sell_tickets'];
    return [
        'id' => $e['id'], 'title' => $e['title'], 'slug' => $e['slug'], 'status' => $e['status'], 'isTest' => (bool) $e['is_test'],
        'startsAt' => $e['starts_at'], 'endsAt' => $e['ends_at'], 'doorsOpenAt' => $e['doors_open_at'],
        'venue' => $e['venue_name'], 'address' => $e['address'], 'city' => $e['city'],
        'organiser' => ['name' => $e['organiser_name'], 'email' => $e['organiser_email'], 'phone' => $e['organiser_phone']],
        'roles' => ['scan' => (bool) $e['can_scan'], 'sell' => $canSell, 'tags' => (bool) $e['can_manage_tags'] && cashless_ready() && cashless_open_event($e)],
        'scanner' => $scan, 'boxOffice' => $canSell ? $sell : null,
        'payments' => $canSell ? door_allowed_methods(['door_methods' => $e['door_methods']]) : [],
        'rules' => [
            'ageRestriction' => $e['age_restriction'] ?: null, 'prohibitedItems' => $e['prohibited_items'] ?: null,
            'refundPolicy' => $e['refund_policy'] ?: null, 'accessibility' => $e['accessibility_info'] ?: null,
            'transfers' => (bool) $e['transfers_enabled'], 'resale' => (bool) $e['resale_enabled'],
            'namesOnTickets' => (bool) $e['attendee_names_required'], 'raceNumbers' => $e['race_next'] !== null,
        ],
        'teamNotes' => $e['team_notes'] ?? null,
    ];
}

function work_query(string $userId, string $ref): array
{
    $c = row("SELECT s.*, e.title AS event_title FROM support_cases s LEFT JOIN events e ON e.id = s.event_id WHERE s.reference = ? AND s.user_id = ? AND s.source = 'staff'", [$ref, $userId]);
    if (!$c) throw not_found('Query not found.');
    return $c;
}
// What the person sent and every answer they were emailed. Internal notes stay out.
function work_thread(array $c): array
{
    $list = rows("SELECT m.author_kind, m.body, m.created_at, u.full_name AS author_name FROM support_messages m LEFT JOIN users u ON u.id = m.author_id
                   WHERE m.case_id = ? AND ((m.author_kind = 'customer' AND m.author_id = ?) OR (m.emailed = 1 AND m.author_kind IN ('ticketroom','organiser'))) ORDER BY m.id", [$c['id'], $c['user_id']]);
    return array_map(fn($m) => ['from' => $m['author_kind'] === 'customer' ? 'me' : $m['author_kind'], 'name' => $m['author_kind'] === 'customer' ? null : $m['author_name'],
        'body' => $m['body'], 'created_at' => $m['created_at']], $list);
}
// The organiser or TicketRoom hears about it by email; it is also on their queue.
function work_notify(array $c, array $ev, array $u, string $body, bool $followUp): void
{
    $base = base_url();
    $data = ['reference' => $c['reference'], 'event' => $ev['title'], 'staff' => $u['fullName'], 'subject' => $c['subject'], 'body' => $body, 'followUp' => $followUp];
    if ($c['handled_by'] === 'organiser') {
        $to = val('SELECT contact_email FROM organisers WHERE id = ?', [$c['organiser_id']]);
        if ($to) outbox_enqueue(['to' => $to] + tpl('teamQuery', $data + ['to' => $ev['organiser_name'], 'url' => "$base/organisers#/queries/{$c['id']}"]));
    } else {
        $to = trim((string) (setting('support')['email'] ?? ''));
        if ($to !== '') outbox_enqueue(['to' => $to] + tpl('teamQuery', $data + ['to' => 'TicketRoom customer care', 'url' => "$base/admin#/support"]));
    }
}

route('GET', '/api/me/workplace', function () {
    $u = require_auth();
    $queries = rows("SELECT s.reference, s.subject, s.status, s.handled_by, s.created_at, s.updated_at, e.title AS event_title,
                            (SELECT COUNT(*) FROM support_messages m WHERE m.case_id = s.id AND m.emailed = 1 AND m.author_kind IN ('ticketroom','organiser')) AS replies
                       FROM support_cases s LEFT JOIN events e ON e.id = s.event_id
                      WHERE s.user_id = ? AND s.source = 'staff' ORDER BY s.created_at DESC LIMIT 50", [$u['id']]);
    return ['events' => array_map('work_view', work_events($u['id'])), 'queries' => $queries,
        'topics' => array_map(fn($k, $t) => ['key' => $k, 'label' => $t['label'], 'to' => $t['to']], array_keys(WORK_TOPICS), WORK_TOPICS)];
});

// Ask for help with a customer at one of your events.
route('POST', '/api/me/workplace/queries', function () {
    $u = require_auth();
    limit('workquery', 20, 3600, $u['id']);
    $b = check(body(), ['eventId' => R::uuid(), 'topic' => R::oneOf(array_keys(WORK_TOPICS)), 'customer' => R::str(['optional' => true, 'max' => 120]),
        'orderRef' => R::str(['optional' => true, 'max' => 40]), 'message' => R::text(['max' => 3000])]);
    if (mb_strlen($b['message']) < 10) throw invalid(['message' => 'Say a little more about what happened (at least 10 characters).']);
    $ev = work_events($u['id'], $b['eventId'])[0] ?? null;
    if (!$ev) throw not_found("You're not on this event's team, or it has ended.");
    $order = null;
    $ref = strtoupper(trim((string) ($b['orderRef'] ?? '')));
    if ($ref !== '') {
        $order = row('SELECT reference, status, buyer_name FROM orders WHERE reference = ? AND event_id = ?', [$ref, $ev['id']]);
        if (!$order) throw invalid(['orderRef' => 'No order with that reference at this event. Check it, or leave it empty.']);
    }
    $t = WORK_TOPICS[$b['topic']];
    $to = $t['to'];
    $body = $b['message'] . "\n\n" . implode("\n", array_filter([
        !empty($b['customer']) ? 'Customer: ' . $b['customer'] : null,
        $order ? "Order: {$order['reference']} (" . (WORK_ORDER_WORDS[$order['status']] ?? str_replace('_', ' ', $order['status'])) . ($order['buyer_name'] ? ", booked by {$order['buyer_name']}" : '') . ')' : null,
        "Logged by {$u['fullName']} from the event team.",
    ]));
    // Sent twice (a double tap, a retry on bad signal): the first one stands.
    $same = val("SELECT reference FROM support_cases WHERE user_id = ? AND source = 'staff' AND event_id = ? AND body = ? AND created_at > ?", [$u['id'], $ev['id'], $body, iso_in(-600)]);
    if ($same) return ['reference' => $same, 'to' => $to === 'organiser' ? $ev['organiser_name'] : 'TicketRoom', 'replay' => true];
    $subject = mb_substr("{$t['label']} at {$ev['title']}", 0, 140);
    // On the day (gate hours) it is answered first; otherwise within a day.
    $now = microtime(true);
    $live = $now >= to_unix($ev['starts_at']) - ADMIT_BEFORE_H * 3600 && $now <= to_unix($ev['ends_at']) + ADMIT_AFTER_H * 3600;
    $id = uuid();
    $reference = reference('SC');
    tx(function () use ($u, $ev, $b, $t, $to, $body, $subject, $live, $id, $reference) {
        $now = now_iso();
        insert('support_cases', ['id' => $id, 'reference' => $reference, 'user_id' => $u['id'], 'email' => $u['email'], 'full_name' => $u['fullName'], 'phone' => $u['phone'] ?? null,
            'category' => $t['category'], 'subject' => $subject, 'body' => $body, 'status' => 'open', 'source' => 'staff', 'due_at' => iso_in(($live ? 1 : 24) * 3600),
            'organiser_id' => $to === 'organiser' ? $ev['organiser_id'] : null, 'event_id' => $ev['id'], 'handled_by' => $to,
            'transferred_at' => $to === 'organiser' ? $now : null, 'created_at' => $now, 'updated_at' => $now]);
        audit('support.team_query', ['actor' => $u, 'entityType' => 'support_case', 'entityId' => $id, 'organiserId' => $ev['organiser_id'],
            'details' => ['eventId' => $ev['id'], 'topic' => $b['topic'], 'to' => $to]]);
        work_notify(['id' => $id, 'reference' => $reference, 'subject' => $subject, 'handled_by' => $to, 'organiser_id' => $ev['organiser_id']], $ev, $u, $body, false);
    });
    return json_out(['reference' => $reference, 'to' => $to === 'organiser' ? $ev['organiser_name'] : 'TicketRoom'], 201);
});

route('GET', '/api/me/workplace/queries/:ref', function ($a) {
    $u = require_auth();
    $c = work_query($u['id'], $a['ref']);
    return ['query' => ['reference' => $c['reference'], 'subject' => $c['subject'], 'body' => $c['body'], 'status' => $c['status'], 'event_title' => $c['event_title'],
        'with' => $c['handled_by'] === 'organiser' ? (val('SELECT name FROM organisers WHERE id = ?', [$c['organiser_id']]) ?: 'The organiser') : 'TicketRoom', 'created_at' => $c['created_at']],
        'messages' => work_thread($c)];
});

// Add to a query (an answer to their question, or "still not working").
route('POST', '/api/me/workplace/queries/:ref/messages', function ($a) {
    $u = require_auth();
    limit('workreply', 30, 3600, $u['id']);
    $b = check(body(), ['message' => R::text(['max' => 3000])]);
    if (mb_strlen($b['message']) < 2) throw invalid(['message' => 'Write a message.']);
    $c = work_query($u['id'], $a['ref']);
    if ((int) val('SELECT COUNT(*) FROM support_messages WHERE case_id = ?', [$c['id']]) >= WORK_THREAD_MAX) throw conflict('This query is full. Log a new one.', 'thread_full');
    $ev = $c['event_id'] ? row('SELECT e.title, o.name AS organiser_name FROM events e JOIN organisers o ON o.id = e.organiser_id WHERE e.id = ?', [$c['event_id']]) : null;
    tx(function () use ($u, $b, $c, $ev) {
        sup_note($c['id'], $u['id'], 'customer', $b['message']);
        q("UPDATE support_cases SET status = CASE WHEN status IN ('resolved','closed') THEN 'open' ELSE status END, updated_at = ? WHERE id = ?", [now_iso(), $c['id']]);
        work_notify($c, $ev ?? ['title' => 'an event', 'organiser_name' => 'Organiser'], $u, $b['message'], true);
    });
    return json_out(['ok' => true], 201);
});

// The organiser's notes for the team: where to meet, what to wear, who to call.
route('PUT', '/api/organiser/:orgId/events/:eventId/team-notes', function ($a) {
    $u = require_auth();
    limit('teamnotes', 60, 3600, $u['id']);
    ['event' => $event] = event_access($u, $a['orgId'], $a['eventId'], ORG_EDIT);
    $b = check(body(), ['notes' => R::text(['optional' => true, 'max' => 2000])]);
    $notes = trim((string) ($b['notes'] ?? ''));
    q('UPDATE events SET team_notes = ? WHERE id = ?', [$notes === '' ? null : $notes, $event['id']]);
    audit('event.team_notes', ['actor' => $u, 'entityType' => 'event', 'entityId' => $event['id'], 'organiserId' => $event['organiser_id'], 'details' => ['length' => mb_strlen($notes)]]);
    return ['teamNotes' => $notes === '' ? null : $notes];
});
