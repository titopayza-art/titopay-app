<?php
// Feedback and problem reports from anyone using TicketRoom (the footer link on every page).
// A screenshot is sent first on its own (an upload route, so it can be bigger than a form),
// kept privately in the data folder and shown only to staff. The page is stored without its
// query string, and long random parts (order and ticket keys) are blanked out.
//
// No email is needed to follow up: each report has private reply links (/help#fb=REF&k=KEY).
// The person gets one when they send the report, and staff get a new one each time they ask
// for more detail, to send by WhatsApp, SMS or email. The key is after the # so browsers never
// send it to a server or a log; only its hash is stored, and links end after 60 days.

const FEEDBACK_KINDS = ['problem' => 'Something is not working', 'idea' => 'An idea or suggestion', 'other' => 'Something else'];

function feedback_dir(): string
{
    $d = data_dir() . '/feedback';
    if (!is_dir($d)) mkdir($d, 0750, true);
    return $d;
}
// The path and screen of the page the report came from, never its keys.
function feedback_page(string $p): ?string
{
    $p = trim($p);
    if ($p === '') return null;
    $p = preg_replace('#^https?://[^/]+#i', '', $p);
    $p = preg_replace('/\?[^#]*/', '', $p);
    $p = preg_replace('/[A-Za-z0-9_-]{20,}/', ':key', $p);
    return mb_substr($p, 0, 300);
}
const FEEDBACK_LINK_DAYS = 60;
function feedback_link(string $fid, string $ref, ?string $by = null): string
{
    $tok = rtrim(strtr(base64_encode(random_bytes(24)), '+/', '-_'), '=');
    insert('feedback_links', ['token_hash' => hash('sha256', $tok), 'feedback_id' => $fid, 'created_by' => $by, 'created_at' => now_iso(),
        'expires_at' => iso_at(time() + FEEDBACK_LINK_DAYS * 86400)]);
    return '/help#fb=' . rawurlencode($ref) . '&k=' . $tok;
}
// The report a reply link belongs to, or a plain "expired or not valid".
function feedback_by_link(string $ref, string $key): array
{
    $f = $key === '' ? null : row('SELECT f.* FROM feedback_links l JOIN feedback f ON f.id = l.feedback_id WHERE l.token_hash = ? AND l.expires_at > ? AND f.reference = ?',
        [hash('sha256', $key), now_iso(), $ref]);
    if (!$f) throw not_found('This link has expired or is not valid. Send us a new message from the Feedback link at the bottom of any page.');
    return $f;
}
// Moves an uploaded screenshot from waiting to kept, once a report or reply uses it.
function feedback_take_shot(?string $id): ?string
{
    if (empty($id)) return null;
    $from = feedback_dir() . '/p-' . $id;
    if (!is_file($from)) throw invalid(['screenshot' => 'Add the screenshot again.']);
    if (!@rename($from, feedback_dir() . '/' . $id)) throw new AppError(500, 'save_failed', 'The screenshot could not be saved. Try again.');
    return $id;
}
function feedback_data_url(?string $shot): array
{
    $file = $shot ? feedback_dir() . '/' . basename($shot) : '';
    if ($file === '' || !is_file($file)) throw not_found('There is no screenshot here.');
    $buf = (string) file_get_contents($file);
    return ['dataUrl' => 'data:' . (sniff_image($buf) ?? 'image/png') . ';base64,' . base64_encode($buf)];
}
// Screenshots sent but never followed by a report are removed after a day.
function feedback_sweep(): void
{
    foreach (glob(feedback_dir() . '/p-*') ?: [] as $f) if (filemtime($f) < time() - 86400) @unlink($f);
}

route('POST', '/api/site/feedback/uploads', function () {
    limit('feedbackshot', 10, 3600);
    $buf = raw_body();
    if ($buf === '' || strlen($buf) > 2097152) throw new AppError(413, 'too_large', 'Screenshots must be 2 MB or smaller.');
    if (!sniff_image($buf)) throw new AppError(415, 'unsupported_media_type', 'Add a PNG, JPEG or WebP picture.');
    $id = bin2hex(random_bytes(16));
    $file = feedback_dir() . "/p-$id";
    file_put_contents($file, $buf, LOCK_EX);
    @chmod($file, 0600);
    return json_out(['screenshotId' => $id], 201);
});

route('POST', '/api/site/feedback', function () {
    limit('feedback', 6, 3600);
    human_check();
    $b = check(body(), ['kind' => R::oneOf(array_keys(FEEDBACK_KINDS)), 'message' => R::text(['max' => 3000]), 'email' => R::email(['optional' => true]),
        'page' => R::str(['optional' => true, 'max' => 600]), 'device' => R::str(['optional' => true, 'max' => 600]),
        'screenshotId' => R::str(['optional' => true, 'max' => 32, 'pattern' => '/^[0-9a-f]{32}$/', 'message' => 'Add the screenshot again.'])]);
    if (mb_strlen(trim($b['message'])) < 5) throw invalid(['message' => 'Tell us a little more.']);
    $u = user();
    $shot = feedback_take_shot($b['screenshotId'] ?? null);
    $ref = reference('FB');
    $fid = uuid();
    insert('feedback', ['id' => $fid, 'reference' => $ref, 'kind' => $b['kind'], 'message' => trim($b['message']), 'email' => $b['email'] ?? ($u['email'] ?? null),
        'user_id' => $u['id'] ?? null, 'page' => feedback_page((string) ($b['page'] ?? '')), 'device' => mb_substr(trim((string) ($b['device'] ?? '')), 0, 200) ?: null,
        'screenshot' => $shot, 'status' => 'new', 'created_at' => now_iso()]);
    feedback_sweep();
    return json_out(['reference' => $ref, 'followUp' => feedback_link($fid, $ref)], 201);
});

// The person's side of the conversation, opened from a reply link.
route('POST', '/api/site/feedback/thread', function () {
    limit('feedbackthread', 120, 3600);
    $b = check(body(), ['reference' => R::str(['max' => 20]), 'key' => R::str(['max' => 64])]);
    $f = feedback_by_link($b['reference'], $b['key']);
    $msgs = rows('SELECT author, body, screenshot, created_at FROM feedback_messages WHERE feedback_id = ? ORDER BY created_at, id', [$f['id']]);
    return ['reference' => $f['reference'], 'kind' => $f['kind'], 'message' => $f['message'], 'createdAt' => $f['created_at'], 'hasScreenshot' => $f['screenshot'] !== null,
        'done' => $f['status'] === 'done', 'waiting' => (int) $f['waiting'] === 1,
        'messages' => array_map(fn ($m) => ['author' => $m['author'], 'body' => $m['body'], 'createdAt' => $m['created_at'], 'hasScreenshot' => $m['screenshot'] !== null], $msgs)];
});
route('POST', '/api/site/feedback/reply', function () {
    limit('feedbackreply', 12, 3600);
    $b = check(body(), ['reference' => R::str(['max' => 20]), 'key' => R::str(['max' => 64]), 'message' => R::text(['max' => 3000]),
        'screenshotId' => R::str(['optional' => true, 'max' => 32, 'pattern' => '/^[0-9a-f]{32}$/', 'message' => 'Add the screenshot again.'])]);
    if (trim((string) (body()['fax_number'] ?? '')) !== '') throw bad('Something went wrong. Refresh the page and try again.');
    $f = feedback_by_link($b['reference'], $b['key']);
    if (mb_strlen(trim($b['message'])) < 2) throw invalid(['message' => 'Write your reply.']);
    if ((int) val("SELECT count(*) FROM feedback_messages WHERE feedback_id = ? AND author = 'customer'", [$f['id']]) >= 20)
        throw conflict('This conversation is full. Send a new message from the Feedback link at the bottom of any page.', 'thread_full');
    $shot = feedback_take_shot($b['screenshotId'] ?? null);
    insert('feedback_messages', ['id' => uuid(), 'feedback_id' => $f['id'], 'author' => 'customer', 'staff_id' => null, 'body' => trim($b['message']), 'screenshot' => $shot, 'created_at' => now_iso()]);
    q("UPDATE feedback SET waiting = 0, status = 'new', done_at = NULL, done_by = NULL WHERE id = ?", [$f['id']]);
    feedback_sweep();
    return json_out(['ok' => true], 201);
});

// New reports first, then those waiting for the person's answer, then done; latest activity first.
route('GET', '/api/admin/feedback', function () {
    adm_any();
    $list = rows("SELECT f.id, f.reference, f.kind, f.message, f.email, f.page, f.device, f.status, f.waiting, f.created_at, f.done_at,
                         CASE WHEN f.screenshot IS NULL THEN 0 ELSE 1 END AS has_screenshot, u.full_name AS user_name,
                         COALESCE((SELECT MAX(m.created_at) FROM feedback_messages m WHERE m.feedback_id = f.id), f.created_at) AS active_at
                    FROM feedback f LEFT JOIN users u ON u.id = f.user_id
                   ORDER BY CASE WHEN f.status = 'new' AND f.waiting = 0 THEN 0 WHEN f.status = 'new' THEN 1 ELSE 2 END, active_at DESC LIMIT 300");
    $ids = array_column($list, 'id');
    $by = [];
    if ($ids) foreach (rows('SELECT m.id, m.feedback_id, m.author, m.body, m.created_at, CASE WHEN m.screenshot IS NULL THEN 0 ELSE 1 END AS has_screenshot, u.full_name AS staff_name
                              FROM feedback_messages m LEFT JOIN users u ON u.id = m.staff_id
                             WHERE m.feedback_id IN (' . implode(',', array_fill(0, count($ids), '?')) . ') ORDER BY m.created_at, m.id', $ids) as $m) $by[$m['feedback_id']][] = $m;
    foreach ($list as &$f) $f['messages'] = $by[$f['id']] ?? [];
    return ['feedback' => $list];
});
route('GET', '/api/admin/feedback/summary', function () {
    adm_any();
    return feedback_summary((int) ($_GET['days'] ?? 30));
});
route('GET', '/api/admin/feedback/:id/screenshot', function ($a) {
    adm_any();
    return feedback_data_url(val('SELECT screenshot FROM feedback WHERE id = ?', [$a['id']]) ?: null);
});
route('GET', '/api/admin/feedback/messages/:id/screenshot', function ($a) {
    adm_any();
    return feedback_data_url(val('SELECT screenshot FROM feedback_messages WHERE id = ?', [$a['id']]) ?: null);
});
// Staff ask for more detail: the question goes on the report and a new reply link comes
// back to send by WhatsApp, SMS or email (nothing is emailed by the system).
route('POST', '/api/admin/feedback/:id/ask', function ($a) {
    $u = adm_any();
    $b = check(body(), ['message' => R::text(['max' => 2000])]);
    if (mb_strlen(trim($b['message'])) < 2) throw invalid(['message' => 'Write your question.']);
    $f = row('SELECT id, reference FROM feedback WHERE id = ?', [$a['id']]);
    if (!$f) throw not_found('Report not found.');
    insert('feedback_messages', ['id' => uuid(), 'feedback_id' => $f['id'], 'author' => 'staff', 'staff_id' => $u['id'], 'body' => trim($b['message']), 'screenshot' => null, 'created_at' => now_iso()]);
    q("UPDATE feedback SET waiting = 1, status = 'new', done_at = NULL, done_by = NULL WHERE id = ?", [$f['id']]);
    audit('feedback.asked', ['actor' => $u, 'entityType' => 'feedback', 'entityId' => $f['id']]);
    return ['link' => feedback_link($f['id'], $f['reference'], $u['id'])];
});
route('PATCH', '/api/admin/feedback/:id', function ($a) {
    $u = adm_any();
    $b = check(body(), ['status' => R::oneOf(['new', 'done'])]);
    $done = $b['status'] === 'done';
    if (affected('UPDATE feedback SET status = ?, done_at = ?, done_by = ? WHERE id = ?', [$b['status'], $done ? now_iso() : null, $done ? $u['id'] : null, $a['id']]) === 0) throw not_found('Report not found.');
    audit('feedback.updated', ['actor' => $u, 'entityType' => 'feedback', 'entityId' => $a['id'], 'details' => ['status' => $b['status']]]);
    return ['ok' => true];
});
