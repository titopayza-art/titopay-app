<?php
// Feedback and problem reports from anyone using TicketRoom (the footer link on every page).
// A screenshot is sent first on its own (an upload route, so it can be bigger than a form),
// kept privately in the data folder and shown only to staff. The page is stored without its
// query string, and long random parts (order and ticket keys) are blanked out.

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
    $shot = null;
    if (!empty($b['screenshotId'])) {
        $from = feedback_dir() . '/p-' . $b['screenshotId'];
        if (!is_file($from)) throw invalid(['screenshot' => 'Add the screenshot again.']);
        if (!@rename($from, feedback_dir() . '/' . $b['screenshotId'])) throw new AppError(500, 'save_failed', 'The screenshot could not be saved. Try again.');
        $shot = $b['screenshotId'];
    }
    $ref = reference('FB');
    insert('feedback', ['id' => uuid(), 'reference' => $ref, 'kind' => $b['kind'], 'message' => trim($b['message']), 'email' => $b['email'] ?? ($u['email'] ?? null),
        'user_id' => $u['id'] ?? null, 'page' => feedback_page((string) ($b['page'] ?? '')), 'device' => mb_substr(trim((string) ($b['device'] ?? '')), 0, 200) ?: null,
        'screenshot' => $shot, 'status' => 'new', 'created_at' => now_iso()]);
    feedback_sweep();
    return json_out(['reference' => $ref], 201);
});

route('GET', '/api/admin/feedback', function () {
    adm_any();
    return ['feedback' => rows("SELECT f.id, f.reference, f.kind, f.message, f.email, f.page, f.device, f.status, f.created_at, f.done_at,
                                       CASE WHEN f.screenshot IS NULL THEN 0 ELSE 1 END AS has_screenshot, u.full_name AS user_name
                                  FROM feedback f LEFT JOIN users u ON u.id = f.user_id
                                 ORDER BY CASE WHEN f.status = 'new' THEN 0 ELSE 1 END, f.created_at DESC LIMIT 300")];
});
route('GET', '/api/admin/feedback/:id/screenshot', function ($a) {
    adm_any();
    $f = row('SELECT screenshot FROM feedback WHERE id = ?', [$a['id']]);
    $file = $f && $f['screenshot'] ? feedback_dir() . '/' . basename((string) $f['screenshot']) : '';
    if ($file === '' || !is_file($file)) throw not_found('There is no screenshot with this report.');
    $buf = (string) file_get_contents($file);
    return ['dataUrl' => 'data:' . (sniff_image($buf) ?? 'image/png') . ';base64,' . base64_encode($buf)];
});
route('PATCH', '/api/admin/feedback/:id', function ($a) {
    $u = adm_any();
    $b = check(body(), ['status' => R::oneOf(['new', 'done'])]);
    $done = $b['status'] === 'done';
    if (affected('UPDATE feedback SET status = ?, done_at = ?, done_by = ? WHERE id = ?', [$b['status'], $done ? now_iso() : null, $done ? $u['id'] : null, $a['id']]) === 0) throw not_found('Report not found.');
    audit('feedback.updated', ['actor' => $u, 'entityType' => 'feedback', 'entityId' => $a['id'], 'details' => ['status' => $b['status']]]);
    return ['ok' => true];
});
