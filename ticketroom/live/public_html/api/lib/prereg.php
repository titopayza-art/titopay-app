<?php
// Pre-registration: before an event's tickets go on sale, people leave their
// name and email; when sales open they get one email with the link. The
// organiser switches it on per event and sees how many signed up. Separate
// from the waitlist, which is for a ticket type that has sold out.
declare(strict_types=1);

// Open while the event is published, pre-registration is on and sales have not opened yet.
function prereg_open(array $e): bool
{
    return ($e['status'] ?? '') === 'published' && !empty($e['prereg_enabled']) && !empty($e['sales_start_at'])
        && to_unix((string) $e['sales_start_at']) > time() && to_unix((string) $e['ends_at']) > time();
}
function prereg_count(string $eventId): int { return (int) val('SELECT count(*) FROM event_preregistrations WHERE event_id = ?', [$eventId]); }

function prereg_join(array $e, string $fullName, string $email, ?string $userId): array
{
    $key = email_key($email);
    $have = row('SELECT id FROM event_preregistrations WHERE event_id = ? AND email_key = ?', [$e['id'], $key]);
    if ($have) return ['already' => true];
    insert('event_preregistrations', ['id' => uuid(), 'event_id' => $e['id'], 'email' => strtolower($email), 'email_key' => $key, 'full_name' => $fullName,
        'user_id' => $userId, 'created_at' => now_iso()]);
    outbox_enqueue(['to' => $email, 'userId' => $userId, 'kind' => 'transactional'] + tpl('preregConfirmed', ['name' => $fullName, 'event' => $e,
        'url' => base_url() . "/events/{$e['slug']}"]));
    return ['already' => false];
}

// cron.php: once sales open, everyone who pre-registered gets one email.
function prereg_send_on_sale(): int
{
    $sent = 0;
    $events = rows("SELECT * FROM events WHERE prereg_enabled = 1 AND status = 'published' AND sales_start_at IS NOT NULL AND sales_start_at <= ? AND ends_at > ? AND id IN (SELECT event_id FROM event_preregistrations WHERE notified_at IS NULL) LIMIT 20", [now_iso(), now_iso()]);
    foreach ($events as $e) {
        foreach (rows('SELECT * FROM event_preregistrations WHERE event_id = ? AND notified_at IS NULL ORDER BY created_at LIMIT 500', [$e['id']]) as $p) {
            if (notify_once("prereg:{$p['id']}", ['to' => $p['email'], 'userId' => $p['user_id'], 'kind' => 'transactional']
                + tpl('preregOnSale', ['name' => $p['full_name'], 'event' => $e, 'url' => base_url() . "/events/{$e['slug']}"]))) $sent++;
            q('UPDATE event_preregistrations SET notified_at = ? WHERE id = ?', [now_iso(), $p['id']]);
        }
    }
    return $sent;
}
