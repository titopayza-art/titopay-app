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
