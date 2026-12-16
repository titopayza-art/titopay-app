<?php
// /api/admin/copilot/* — the AI Copilot in the admin portal (lib/copilot.php).
// Staff only (admin, finance, support); each sees and does only what their
// own role allows. Settings, the connection test and turning it back on after
// an emergency stop are for admins.
declare(strict_types=1);

function cop_conv(array $u, string $id): array
{
    $c = row('SELECT * FROM copilot_conversations WHERE id = ? AND user_id = ?', [$id, $u['id']]);
    if (!$c) throw not_found('Conversation not found.');
    return $c;
}
function cop_message_view(array $m): array
{
    $d = json_decode((string) $m['data_json'], true) ?: [];
    $blocks = $d['blocks'] ?? [];
    // Cards show the proposal as it is now (approved, expired, undone…).
    foreach ($blocks as &$b) if (($b['type'] ?? '') === 'proposal' && ($a = row('SELECT * FROM copilot_actions WHERE id = ?', [$b['action']['id'] ?? '']))) $b['action'] = cop_action_view($a);
    unset($b);
    return ['id' => (int) $m['id'], 'role' => $m['role'], 'text' => $m['text'], 'blocks' => $blocks, 'files' => $d['files'] ?? [], 'model' => $m['model'], 'createdAt' => $m['created_at'], 'error' => !empty($d['error'])];
}
function cop_add_message(string $convId, string $role, string $text, array $data = [], array $meta = []): array
{
    $row = insert('copilot_messages', ['conversation_id' => $convId, 'role' => $role, 'text' => $text, 'data_json' => json_encode_out($data), 'request_id' => $meta['requestId'] ?? null,
        'model' => $meta['model'] ?? null, 'tokens_in' => $meta['tokensIn'] ?? 0, 'tokens_out' => $meta['tokensOut'] ?? 0, 'cost_mc' => $meta['costMc'] ?? 0, 'created_at' => now_iso()]);
    q('UPDATE copilot_conversations SET updated_at = ? WHERE id = ?', [now_iso(), $convId]);
    return row('SELECT * FROM copilot_messages WHERE id = ?', [$row['id'] ?? (int) val('SELECT MAX(id) FROM copilot_messages WHERE conversation_id = ?', [$convId])]);
}
function cop_public_settings(array $s): array
{
    return array_diff_key($s, ['lastTest' => 1, 'liveCheck' => 1]) + ['liveCheck' => is_array($s['liveCheck'] ?? null) ? array_diff_key($s['liveCheck'], ['keyFp' => 1]) : null, 'lastTestOk' => cop_test_passed($s), 'lastTestAt' => $s['lastTest']['at'] ?? null, 'lastTestDetail' => $s['lastTest']['detail'] ?? null];
}
// Shared hosting stops PHP after 30 seconds by default; an answer may take
// several rounds with Gemini, so it gets the Copilot's own time limit and is
// kept even if the browser goes away.
function cop_time_limit(array $s): void { @set_time_limit((int) $s['timeoutSeconds'] + 45); ignore_user_abort(true); }
function cop_suggestions(array $u): array
{
    $out = ['What needs my attention today?', 'Which upcoming events are selling slowly?', 'Which ticket types are nearly sold out?'];
    if (has_role($u, 'admin', 'finance')) array_push($out, 'Compare sales this week with last week', 'Show unusual transactions from the last 7 days');
    if (has_role($u, 'admin')) array_push($out, 'Add 50 tickets to a ticket type', 'Create a 10% promo code for an event');
    if (has_role($u, 'admin', 'support')) $out[] = 'Summarise an order by its reference';
    return $out;
}

route('GET', '/api/admin/copilot', function () {
    $u = cop_user();
    $s = cop_settings();
    $b = cop_blocked($s);
    return ['blocked' => $b, 'blockedText' => $b ? COP_BLOCKED_TEXT[$b] : null, 'isAdmin' => cop_is_admin($u), 'canAct' => cop_is_admin($u),
        'settings' => ['enabled' => (bool) $s['enabled'], 'stopped' => (bool) $s['stopped'], 'maxAttachmentKb' => (int) $s['maxAttachmentKb'], 'attachments' => !empty($s['features']['attachments']), 'advanced' => $s['advancedModel'] !== '', 'maxChars' => 6000],
        'suggestions' => cop_suggestions($u),
        'conversations' => rows('SELECT id, title, updated_at FROM copilot_conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 40', [$u['id']])];
});
route('GET', '/api/admin/copilot/conversations', function () {
    $u = cop_user();
    $q = trim(mb_substr((string) qs('q', ''), 0, 80));
    if ($q === '') return ['conversations' => rows('SELECT id, title, updated_at FROM copilot_conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 60', [$u['id']])];
    $like = '%' . like_escape(mb_strtolower($q)) . '%';
    return ['conversations' => rows("SELECT c.id, c.title, c.updated_at FROM copilot_conversations c WHERE c.user_id = ? AND (lower(c.title) LIKE ? ESCAPE '\\'
        OR EXISTS (SELECT 1 FROM copilot_messages m WHERE m.conversation_id = c.id AND lower(m.text) LIKE ? ESCAPE '\\')) ORDER BY c.updated_at DESC LIMIT 60", [$u['id'], $like, $like])];
});
route('POST', '/api/admin/copilot/conversations', function () {
    $u = cop_user();
    limit('copconv', 120, 3600, $u['id']);
    $b = check(body(), ['title' => R::str(['optional' => true, 'max' => 120]), 'contextType' => R::oneOf(['event', 'order', 'organiser'], ['optional' => true]), 'contextId' => R::str(['optional' => true, 'max' => 80])]);
    $context = null;
    if (!empty($b['contextType']) && !empty($b['contextId'])) {
        $label = match ($b['contextType']) {
            'event' => ($e = row('SELECT ref, title FROM events WHERE id = ? OR ref = ?', [$b['contextId'], $b['contextId']])) ? $e['ref'] . ' "' . $e['title'] . '"' : null,
            'order' => ($o = row('SELECT reference FROM orders WHERE id = ? OR reference = ?', [$b['contextId'], $b['contextId']])) ? $o['reference'] : null,
            'organiser' => ($o = row('SELECT name FROM organisers WHERE id = ?', [$b['contextId']])) ? '"' . $o['name'] . '"' : null,
        };
        if ($label) $context = ['type' => $b['contextType'], 'label' => $label];
    }
    $row = ['id' => uuid(), 'user_id' => $u['id'], 'title' => mb_substr($b['title'] ?? ($context ? 'About ' . $context['type'] . ' ' . $context['label'] : 'New conversation'), 0, 120),
        'context_json' => $context ? json_encode_out($context) : null, 'created_at' => now_iso(), 'updated_at' => now_iso()];
    insert('copilot_conversations', $row);
    return json_out(['conversation' => ['id' => $row['id'], 'title' => $row['title'], 'context' => $context]], 201);
});
route('GET', '/api/admin/copilot/conversations/:id', function ($a) {
    $u = cop_user();
    $c = cop_conv($u, $a['id']);
    return ['conversation' => ['id' => $c['id'], 'title' => $c['title'], 'context' => json_decode((string) $c['context_json'], true)],
        'messages' => array_map('cop_message_view', rows('SELECT * FROM copilot_messages WHERE conversation_id = ? ORDER BY id', [$c['id']]))];
});
route('PATCH', '/api/admin/copilot/conversations/:id', function ($a) {
    $u = cop_user();
    $c = cop_conv($u, $a['id']);
    $b = check(body(), ['title' => R::str(['min' => 1, 'max' => 120])]);
    q('UPDATE copilot_conversations SET title = ? WHERE id = ?', [$b['title'], $c['id']]);
    return ['ok' => true];
});
// A file to send with the next message (raw body, its type in Content-Type).
route('POST', COP_UPLOAD_PATH, function () {
    $u = cop_user();
    $max = (int) cop_settings()['maxAttachmentKb'] * 1024;
    $bytes = (string) file_get_contents('php://input', false, null, 0, $max + 1);
    $name = rawurldecode((string) ($_SERVER['HTTP_X_FILE_NAME'] ?? 'file'));
    return json_out(['attachment' => cop_store_upload($u, (string) ($_SERVER['CONTENT_TYPE'] ?? ''), $name, $bytes)], 201);
});
route('POST', '/api/admin/copilot/conversations/:id/messages', function ($a) {
    $u = cop_user();
    $s = cop_settings();
    $c = cop_conv($u, $a['id']);
    $b = check(body(), ['text' => R::text(['min' => 1, 'max' => 6000]), 'attachments' => R::arr(R::uuid(), ['optional' => true, 'max' => 4]), 'advanced' => R::bool(['optional' => true]),
        'requestId' => R::str(['min' => 8, 'max' => 40, 'pattern' => '/^[A-Za-z0-9_-]+$/']), 'stream' => R::bool(['optional' => true])]);
    if (($why = cop_blocked($s)) !== null) throw new AppError(503, 'copilot_' . $why, COP_BLOCKED_TEXT[$why]);
    limit('copilot', (int) $s['perAdminHour'], 3600, $u['id']);
    if (val('SELECT 1 FROM copilot_messages WHERE conversation_id = ? AND request_id = ?', [$c['id'], $b['requestId']])) throw conflict('That message was already sent.', 'duplicate');
    if ((int) val('SELECT count(*) FROM copilot_messages WHERE conversation_id = ?', [$c['id']]) >= (int) $s['maxMessages']) throw conflict('This conversation is long. Start a new one to keep answers quick and the cost down.', 'conversation_full');
    $files = [];
    foreach ($b['attachments'] ?? [] as $fid) { $f = row('SELECT * FROM copilot_attachments WHERE id = ? AND user_id = ?', [$fid, $u['id']]); if (!$f) throw not_found('An attached file was not found.'); $files[] = $f; }
    if (!cop_lock($u['id'], (int) $s['timeoutSeconds'] + 15)) throw new AppError(429, 'busy', 'Your previous question is still being answered.');
    $advanced = !empty($b['advanced']);
    cop_time_limit($s);
    try {
        if (!cop_take_request($s)) throw new AppError(503, 'copilot_daily_requests', COP_BLOCKED_TEXT['daily_requests']);
        $asked = cop_add_message($c['id'], 'user', $b['text'], ['files' => array_map(fn($f) => ['id' => $f['id'], 'name' => $f['name'], 'type' => COP_FILE_TYPES[$f['mime']] ?? ''], $files)], ['requestId' => $b['requestId']]);
        foreach ($files as $f) q('UPDATE copilot_attachments SET conversation_id = ? WHERE id = ?', [$c['id'], $f['id']]);
        if ((int) val('SELECT count(*) FROM copilot_messages WHERE conversation_id = ?', [$c['id']]) === 1 && $c['title'] === 'New conversation')
            q('UPDATE copilot_conversations SET title = ? WHERE id = ?', [mb_strimwidth(preg_replace('/\s+/', ' ', $b['text']), 0, 70, '…'), $c['id']]);
    } catch (Throwable $e) { cop_unlock($u['id']); throw $e; }
    $run = function (?callable $onText) use ($u, $c, $b, $files, $advanced, $asked): array {
        try {
            $r = cop_answer($u, $c, $b['text'], $files, $advanced, $onText, ['beforeId' => (int) $asked['id']]);
            $props = array_map(fn($x) => $x['action']['title'] . ' (' . $x['action']['status'] . ')', array_filter($r['blocks'], fn($x) => $x['type'] === 'proposal'));
            $m = cop_add_message($c['id'], 'assistant', $r['text'], array_filter(['blocks' => $r['blocks'], 'refs' => $r['refs'], 'tools' => $r['tools'], 'proposals' => array_values($props), 'degraded' => $r['degraded'] ?? null, 'diag' => $r['diag']]), $r + ['requestId' => null]);
        } catch (AiError $e) {
            ai_log('copilot_error', ['note' => $e->note, 'message' => ai_scrub($e->getMessage(), 200)]);
            $m = cop_add_message($c['id'], 'assistant', cop_ai_error_text($e), ['error' => $e->note, 'diag' => $e->info['diag'] ?? ['outcome' => 'failed', 'error' => cop_err_info($e)]]);
        } catch (AppError $e) {
            $m = cop_add_message($c['id'], 'assistant', $e->getMessage(), ['error' => 'input']);
        } finally { cop_unlock($u['id']); }
        return ['message' => cop_message_view($m)];
    };
    if (empty($b['stream'])) return $run(null);
    return new Response(null, 200, ['Content-Type' => 'text/event-stream; charset=utf-8', 'Cache-Control' => 'no-cache, no-store', 'X-Accel-Buffering' => 'no'], false, null, function () use ($run) {
        $send = function (string $event, array $data) { echo "event: $event\ndata: " . json_encode_out($data) . "\n\n"; if (ob_get_level() > 0) @ob_flush(); flush(); };
        $send('start', ['ok' => true]);
        try { $send('done', $run(fn(string $t) => $send('delta', ['text' => $t]))); }
        catch (Throwable $e) { error_log('[copilot] stream: ' . $e->getMessage()); $send('error', ['message' => 'The Copilot could not answer just now. Nothing was changed.']); }
    });
});
route('POST', '/api/admin/copilot/actions/:id/approve', function ($a) {
    $u = cop_user();
    limit('copapprove', 60, 3600, $u['id']);
    $b = check(body(), ['digest' => R::str(['min' => 8, 'max' => 80]), 'confirmHighImpact' => R::bool(['optional' => true]),
        'checks' => R::obj(array_map(fn() => R::bool(['optional' => true]), COP_CHANGE_CHECKS), ['optional' => true])]);
    return ['action' => cop_execute($a['id'], $u, $b['digest'], !empty($b['confirmHighImpact']), (array) ($b['checks'] ?? []))];
});
route('POST', '/api/admin/copilot/actions/:id/reject', function ($a) {
    $u = cop_user();
    if (affected("UPDATE copilot_actions SET status = 'rejected', decided_at = ? WHERE id = ? AND user_id = ? AND status IN ('proposed','needs_fix')", [now_iso(), $a['id'], $u['id']]) !== 1) throw conflict('This proposal is no longer open.', 'not_open');
    audit('copilot.action_rejected', ['actor' => $u, 'entityType' => 'copilot_action', 'entityId' => $a['id']]);
    return ['action' => cop_action_view(row('SELECT * FROM copilot_actions WHERE id = ?', [$a['id']]))];
});
// Undo: prepared as a new proposal, checked against the records now, approved like any other.
route('POST', '/api/admin/copilot/actions/:id/revert', function ($a) {
    $u = cop_user();
    if (!cop_is_admin($u)) throw forbidden();
    $act = row('SELECT * FROM copilot_actions WHERE id = ?', [$a['id']]);
    if (!$act || $act['status'] !== 'executed') throw conflict('Only applied changes can be undone.', 'not_executed');
    if ($act['reverted_by'] && row("SELECT 1 FROM copilot_actions WHERE id = ? AND status = 'executed'", [$act['reverted_by']])) throw conflict('This change was already undone.', 'reverted');
    $ops = cop_revert_ops($act);
    if (!$ops) throw conflict('This change cannot be undone automatically.', 'not_revertible');
    $conv = $act['conversation_id'] && row('SELECT 1 FROM copilot_conversations WHERE id = ? AND user_id = ?', [$act['conversation_id'], $u['id']]) ? $act['conversation_id'] : null;
    if (!$conv) { $conv = uuid(); insert('copilot_conversations', ['id' => $conv, 'user_id' => $u['id'], 'title' => 'Undo: ' . mb_substr($act['title'], 0, 100), 'context_json' => null, 'created_at' => now_iso(), 'updated_at' => now_iso()]); }
    $ctx = ['user' => $u, 'settings' => cop_settings(), 'blocks' => [], 'conversationId' => $conv, 'instruction' => 'Undo: ' . $act['title']];
    $r = cop_propose($ctx, 'Undo: ' . $act['title'], $ops, [], $act['id']);
    cop_add_message($conv, 'assistant', 'Here is the undo, checked against the records as they are now. Approve it to apply.', ['blocks' => $ctx['blocks']]);
    return ['conversationId' => $conv, 'action' => $ctx['blocks'][0]['action'] ?? null, 'result' => $r];
});
route('GET', '/api/admin/copilot/actions', function () {
    $u = cop_user();
    $all = cop_is_admin($u) && qs('all') === '1';
    $list = rows('SELECT a.*, u.full_name AS by_name FROM copilot_actions a JOIN users u ON u.id = a.user_id WHERE (? = 1 OR a.user_id = ?) ORDER BY a.created_at DESC LIMIT 100', [$all ? 1 : 0, $u['id']]);
    return ['actions' => array_map(fn($x) => cop_action_view($x) + ['by' => $x['by_name'], 'conversationId' => $x['conversation_id']], $list)];
});
route('GET', '/api/admin/copilot/actions/:id/report', function ($a) {
    $u = cop_user();
    $act = row('SELECT * FROM copilot_actions WHERE id = ? AND (user_id = ? OR ? = 1)', [$a['id'], $u['id'], cop_is_admin($u) ? 1 : 0]);
    if (!$act) throw not_found('Proposal not found.');
    $v = cop_action_view($act);
    $rows = [['TicketRoom AI Copilot change report'], ['Change', $v['title']], ['Status', $v['status']], ['Proposed', rep_time($v['createdAt'])], ['Applied', rep_time($v['executedAt'])], [], ['Record', 'Field', 'Before', 'After', 'Difference']];
    foreach ($v['ops'] as $op) foreach ($op['lines'] as $l) $rows[] = [$op['label'], $l['field'], $l['now'], $l['proposed'], $l['diff']];
    if ($v['problems']) { $rows[] = []; $rows[] = ['Problems (nothing applied)']; foreach ($v['problems'] as $p) $rows[] = [$p['row'], $p['problem']]; }
    return raw_out(cop_csv($rows), 'text/csv; charset=utf-8', 200, ['Content-Disposition' => 'attachment; filename="copilot-change-' . substr($act['id'], 0, 8) . '.csv"']);
});
route('GET', '/api/admin/copilot/briefing', function () {
    return cop_briefing(cop_user());
});
route('POST', '/api/admin/copilot/briefing/write', function () {
    $u = cop_user();
    $s = cop_settings();
    if (($why = cop_blocked($s)) !== null) throw new AppError(503, 'copilot_' . $why, COP_BLOCKED_TEXT[$why]);
    limit('copilot', (int) $s['perAdminHour'], 3600, $u['id']);
    if (!cop_lock($u['id'], (int) $s['timeoutSeconds'] + 15)) throw new AppError(429, 'busy', 'Your previous question is still being answered.');
    try {
        if (!cop_take_request($s)) throw new AppError(503, 'copilot_daily_requests', COP_BLOCKED_TEXT['daily_requests']);
        $conv = ['id' => uuid(), 'user_id' => $u['id'], 'title' => 'Briefing ' . an_day(), 'context_json' => null, 'created_at' => now_iso(), 'updated_at' => now_iso()];
        insert('copilot_conversations', $conv);
        $ask = 'Write my executive briefing for today from the data below: how sales and revenue are going (keep TicketRoom\'s own revenue apart from the organisers\' share), upcoming events and availability, the best and slowest sellers, outstanding orders, team tasks and settlements, risks, and the three most useful next steps. If a section is listed as unavailable, say so plainly.';
        $asked = cop_add_message($conv['id'], 'user', $ask);
        cop_time_limit($s);
        try { $r = cop_answer($u, $conv, $ask, [], false, null, ['beforeId' => (int) $asked['id'], 'prefetch' => ['executive_briefing' => []]]); $m = cop_add_message($conv['id'], 'assistant', $r['text'], array_filter(['blocks' => $r['blocks'], 'refs' => $r['refs'], 'tools' => $r['tools'], 'degraded' => $r['degraded'] ?? null, 'diag' => $r['diag']]), $r); }
        catch (AiError $e) { $m = cop_add_message($conv['id'], 'assistant', cop_ai_error_text($e), ['error' => $e->note, 'diag' => $e->info['diag'] ?? ['outcome' => 'failed', 'error' => cop_err_info($e)]]); }
    } finally { cop_unlock($u['id']); }
    return ['conversationId' => $conv['id'], 'message' => cop_message_view($m)];
});
route('GET', '/api/admin/copilot/reports/:kind', function ($a) {
    $u = cop_user();
    if (in_array($a['kind'], ['sales', 'events', 'refunds'], true) && !has_role($u, 'admin', 'finance')) throw forbidden();
    if ($a['kind'] === 'customers' && !has_role($u, 'admin', 'support')) throw forbidden();
    limit('copreport', 60, 3600, $u['id']);
    $r = cop_range(qs('from') ?: null, qs('to') ?: null);
    audit('copilot.report_exported', ['actor' => $u, 'entityType' => 'report', 'entityId' => $a['kind'], 'details' => ['from' => $r['from'], 'to' => $r['to']]]);
    return raw_out(cop_csv(cop_report_csv($a['kind'], $r, $u)), 'text/csv; charset=utf-8', 200, ['Content-Disposition' => "attachment; filename=\"ticketroom-{$a['kind']}-{$r['from']}-to-{$r['to']}.csv\""]);
});
// ---- settings (admins) ----
route('GET', '/api/admin/copilot/settings', function () {
    $u = cop_user();
    $s = cop_settings();
    [$d, $m] = cop_periods();
    $byModel = rows("SELECT model, COUNT(*) AS answers, SUM(tokens_in) AS tin, SUM(tokens_out) AS tout, SUM(cost_mc) AS mc FROM copilot_messages WHERE role = 'assistant' AND model IS NOT NULL AND created_at >= ? GROUP BY model", [ai_month_start()]);
    $actions = rows('SELECT status, COUNT(*) AS n FROM copilot_actions WHERE created_at >= ? GROUP BY status', [ai_month_start()]);
    return ['settings' => cop_public_settings($s), 'models' => AI_MODELS, 'actionGroups' => COP_ACTION_GROUPS, 'features' => COP_FEATURES, 'keySet' => ai_key() !== '', 'chatbotModel' => ai_model(), 'isAdmin' => cop_is_admin($u),
        'usage' => cop_use(), 'byModel' => array_map(fn($x) => ['model' => $x['model'], 'answers' => (int) $x['answers'], 'tokensIn' => (int) $x['tin'], 'tokensOut' => (int) $x['tout'], 'costCents' => (int) round($x['mc'] / 1000)], $byModel),
        'actions' => array_column($actions, 'n', 'status'), 'blocked' => cop_blocked($s)];
});
route('PUT', '/api/admin/copilot/settings', function () {
    $u = require_role('admin');
    $next = setting_set($u, 'copilot', body());
    audit('copilot.settings_saved', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => 'copilot', 'details' => ['enabled' => $next['enabled'], 'model' => cop_model($next), 'actions' => $next['actions']]]);
    return ['settings' => cop_public_settings(cop_settings())];
});
route('POST', '/api/admin/copilot/test', function () {
    $u = require_role('admin');
    limit('coptest', 20, 600, $u['id']);
    $s = cop_settings();
    $model = cop_model($s);
    $t = microtime(true);
    $GLOBALS['TR_AI_METER'] = cop_meter($model, true);
    try {
        $r = gemini_call($model, ['contents' => [['role' => 'user', 'parts' => [['text' => 'Reply with the single word OK.']]]], 'generationConfig' => ['maxOutputTokens' => 64]], null, 30, 2);
        $text = trim(implode('', array_map(fn($p) => (string) ($p['text'] ?? ''), $r['parts'])));
        $ok = $text !== '';
        $detail = $ok ? "Connected to $model in " . (int) round((microtime(true) - $t) * 1000) . ' ms.' : "$model sent an empty answer.";
    } catch (AiError $e) {
        $ok = false;
        $detail = match ($e->note) { 'key' => 'Gemini did not accept the API key.', 'model' => "Gemini does not know the model $model.", 'no_key' => 'Save the Gemini API key under Integrations first.', default => 'Gemini could not be reached: ' . ai_scrub($e->getMessage(), 160) };
    } finally { unset($GLOBALS['TR_AI_METER']); }
    cop_settings_save(['lastTest' => ['ok' => $ok, 'at' => now_iso(), 'model' => $model, 'keyFp' => ai_key_fp(), 'detail' => $detail]], $u['id']);
    audit('copilot.tested', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => 'copilot', 'details' => ['ok' => $ok, 'model' => $model]]);
    return ['ok' => $ok, 'detail' => $detail];
});
// Live checks against the real Gemini API with the saved key and model (read-only).
route('POST', '/api/admin/copilot/live-checks', function () {
    $u = require_role('admin');
    limit('copcheck', 10, 3600, $u['id']);
    $s = cop_settings();
    if (!cop_lock($u['id'], 200)) throw new AppError(429, 'busy', 'Your previous question is still being answered.');
    @set_time_limit(240); ignore_user_abort(true);
    try { $r = cop_live_checks($u, $s); } finally { cop_unlock($u['id']); }
    cop_settings_save(['liveCheck' => $r], $u['id']);
    audit('copilot.live_checked', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => 'copilot', 'details' => ['ok' => $r['ok'], 'model' => $r['model'], 'checks' => array_map(fn($c) => [$c['check'], $c['ok']], $r['checks'])]]);
    return $r;
});
// What happened on recent answers: model, outcome, functions, timing, tokens and
// Gemini's error. No question text or customer details.
route('GET', '/api/admin/copilot/diagnostics', function () {
    require_role('admin');
    $list = [];
    foreach (rows("SELECT id, created_at, model, tokens_in, tokens_out, data_json FROM copilot_messages WHERE role = 'assistant' ORDER BY id DESC LIMIT 60") as $m) {
        $d = json_decode((string) $m['data_json'], true) ?: [];
        $g = $d['diag'] ?? null;
        $list[] = ['at' => $m['created_at'], 'model' => $g['model'] ?? $m['model'], 'outcome' => $g['outcome'] ?? (!empty($d['error']) ? 'failed' : 'answered'),
            'rounds' => $g['rounds'] ?? null, 'tools' => array_map(fn($t) => ['tool' => $t['tool'], 'ok' => (bool) $t['ok'], 'ms' => (int) $t['ms'], 'problem' => $t['problem'] ?? null], $g['tools'] ?? []),
            'latencyMs' => $g['latencyMs'] ?? null, 'tokensIn' => (int) $m['tokens_in'], 'tokensOut' => (int) $m['tokens_out'], 'finish' => $g['finish'] ?? null, 'error' => $g['error'] ?? (!empty($d['error']) ? ['note' => $d['error']] : null)];
    }
    $sum = [];
    foreach ($list as $x) $sum[$x['outcome']] = ($sum[$x['outcome']] ?? 0) + 1;
    return ['recent' => $list, 'outcomes' => $sum, 'liveCheck' => cop_settings()['liveCheck'] ?? null];
});
route('POST', '/api/admin/copilot/stop', function () {
    $u = require_role('admin', 'support', 'finance');
    cop_settings_save(['stopped' => true, 'stoppedAt' => now_iso(), 'stoppedBy' => $u['fullName'] ?? $u['email']], $u['id']);
    q("UPDATE copilot_actions SET status = 'expired' WHERE status = 'proposed'");
    audit('copilot.emergency_stop', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => 'copilot']);
    return ['settings' => cop_public_settings(cop_settings())];
});
route('POST', '/api/admin/copilot/start', function () {
    $u = require_role('admin');
    cop_settings_save(['stopped' => false, 'stoppedAt' => null, 'stoppedBy' => null], $u['id']);
    audit('copilot.restarted', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => 'copilot']);
    return ['settings' => cop_public_settings(cop_settings())];
});
