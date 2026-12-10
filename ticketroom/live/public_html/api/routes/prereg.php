<?php
// Pre-registration before sales open (lib/prereg.php).
declare(strict_types=1);

route('POST', '/api/public/events/:slug/preregister', function ($a) {
    limit('prereg', 20, 3600);
    $u = user();
    $b = check(body(), ['fullName' => R::str(['optional' => true, 'min' => 2, 'max' => 120]), 'email' => R::email(['optional' => true])]);
    $e = row("SELECT * FROM events WHERE slug = ? AND status = 'published' AND is_test = 0", [$a['slug']]);
    if (!$e) throw not_found('Event not found.');
    if (!prereg_open($e)) throw conflict(!empty($e['sales_start_at']) && to_unix((string) $e['sales_start_at']) <= time() ? 'Tickets are on sale now.' : 'Pre-registration is not open for this event.', 'prereg_closed');
    $email = $u ? (string) $u['email'] : (string) ($b['email'] ?? '');
    $name = $u ? (string) ($u['fullName'] ?? $u['full_name'] ?? '') : (string) ($b['fullName'] ?? '');
    if (!$u && ($email === '' || $name === '')) throw invalid(array_filter(['fullName' => $name === '' ? 'Tell us your name.' : null, 'email' => $email === '' ? 'We email you when tickets go on sale.' : null]));
    limit('preregmail', 5, 3600, email_key($email));
    return json_out(['preregistration' => prereg_join($e, $name, $email, $u['id'] ?? null)], 201);
});

route('GET', '/api/organiser/:orgId/events/:eventId/preregistrations', function ($a) {
    ['event' => $ev] = event_access(require_auth(), $a['orgId'], $a['eventId'], ['owner', 'manager', 'finance', 'viewer']);
    $list = rows('SELECT full_name, email, created_at, notified_at FROM event_preregistrations WHERE event_id = ? ORDER BY created_at DESC LIMIT 5000', [$ev['id']]);
    if (qs('format') === 'csv') {
        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="pre-registrations-' . preg_replace('/[^a-z0-9-]+/', '-', strtolower((string) $ev['slug'])) . '.csv"');
        $out = fopen('php://output', 'w');
        fputcsv($out, ['Name', 'Email', 'Registered', 'Emailed when sales opened']);
        foreach ($list as $r) fputcsv($out, array_map(fn($v) => is_string($v) && preg_match('/^[=+\-@]/', $v) ? "'$v" : $v, [$r['full_name'], $r['email'], $r['created_at'], $r['notified_at'] ?? '']));
        fclose($out);
        exit;
    }
    return ['count' => prereg_count($ev['id']), 'notified' => count(array_filter($list, fn($r) => $r['notified_at'])), 'list' => array_slice($list, 0, 50),
        'enabled' => !empty($ev['prereg_enabled']), 'open' => prereg_open($ev)];
});
