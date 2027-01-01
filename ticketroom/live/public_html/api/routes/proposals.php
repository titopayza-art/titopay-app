<?php
// /api/admin/proposals (admins and support) and the company's own proposal
// page (/api/public/proposals, private link only). lib/proposals.php has the
// wording and the rules.
declare(strict_types=1);

function proposal_staff(): array { return require_role('admin', 'support'); }
function proposal_find(string $id): array
{
    $p = row('SELECT * FROM proposals WHERE id = ?', [$id]);
    if (!$p) throw not_found('Proposal not found.');
    return $p;
}
// $existing: the saved proposal when changing one, so a change of kind is checked whole.
function proposal_input(array $b, bool $partial, ?array $existing = null): array
{
    $c = check($b, ['company' => R::str(['min' => 2, 'max' => 120, 'optional' => $partial]), 'contactName' => R::str(['min' => 2, 'max' => 120, 'optional' => $partial]),
        'email' => R::email(['optional' => $partial]), 'segment' => R::oneOf(array_merge(array_keys(PROPOSAL_SEGMENTS), array_keys(PROPOSAL_AUDIENCES)), ['optional' => $partial]),
        'benefits' => R::arr(R::oneOf(array_keys(PROPOSAL_BENEFITS)), ['max' => count(PROPOSAL_BENEFITS), 'optional' => true]),
        'message' => R::text(['max' => 1500, 'optional' => true]), 'terms' => R::text(['max' => 1000, 'optional' => true])]);
    $out = [];
    // An emptied note or terms box clears it.
    foreach (['message', 'terms'] as $k) if (array_key_exists($k, $b) && v_empty($b[$k])) $c[$k] = '';
    foreach (['company' => 'company', 'contactName' => 'contact_name', 'segment' => 'segment', 'message' => 'message', 'terms' => 'terms'] as $k => $col) {
        if (array_key_exists($k, $c)) $out[$col] = is_string($c[$k]) ? (trim($c[$k]) !== '' ? trim($c[$k]) : null) : $c[$k];
    }
    if (array_key_exists('email', $c)) $out['email'] = strtolower(trim($c['email']));
    // An event company is shown at least two benefits. A partner, funder or sponsor gets
    // the Company documents wording instead, so none are kept for them.
    $segment = $c['segment'] ?? ($existing['segment'] ?? null);
    if (proposal_is_audience($segment)) {
        if (array_key_exists('benefits', $c) || array_key_exists('segment', $c)) $out['benefits_json'] = '[]';
    } else {
        $bens = array_key_exists('benefits', $c) ? array_values(array_unique($c['benefits'])) : ($existing ? proposal_benefit_keys($existing) : []);
        if (count($bens) < 2) throw invalid(['benefits' => 'Choose at least two things to show them.']);
        if (array_key_exists('benefits', $c)) $out['benefits_json'] = json_encode($bens);
    }
    foreach (['company', 'contact_name'] as $k) if (array_key_exists($k, $out) && $out[$k] === null) throw invalid([$k === 'company' ? 'company' : 'contactName' => 'Required.']);
    return $out;
}

route('GET', '/api/admin/proposals', function () {
    proposal_staff();
    $status = qs('status');
    $term = trim((string) qs('q', ''));
    $where = []; $args = [];
    if ($status && in_array($status, PROPOSAL_STATUSES, true)) { $where[] = 'status = ?'; $args[] = $status; }
    if ($term !== '') { $where[] = '(lower(company) LIKE ? OR email LIKE ? OR lower(contact_name) LIKE ? OR ref = ?)'; $l = '%' . mb_strtolower($term) . '%'; array_push($args, $l, $l, $l, strtoupper($term)); }
    // The editor only needs the choices below, so it asks with status=none.
    $list = $status === 'none' ? [] : rows('SELECT * FROM proposals' . ($where ? ' WHERE ' . implode(' AND ', $where) : '') . ' ORDER BY updated_at DESC LIMIT 200', $args);
    $counts = [];
    foreach (rows('SELECT status, count(*) AS n FROM proposals GROUP BY status') as $r) $counts[$r['status']] = (int) $r['n'];
    return ['proposals' => array_map('proposal_admin', $list), 'counts' => $counts,
        'segments' => array_map(fn($k, $s) => ['key' => $k] + $s, array_keys(PROPOSAL_SEGMENTS), PROPOSAL_SEGMENTS),
        'benefits' => array_map(fn($k, $b) => ['key' => $k] + $b, array_keys(PROPOSAL_BENEFITS), PROPOSAL_BENEFITS),
        'audiences' => array_map('proposal_audience', array_keys(PROPOSAL_AUDIENCES)),
        'contactEmail' => (string) (setting('support')['email'] ?? '')]
        // The editor previews partner, funder and sponsor pages with the saved wording.
        + ($status === 'none' ? ['story' => proposal_story()] : []);
});
route('POST', '/api/admin/proposals', function () {
    $u = proposal_staff();
    limit('proposalnew', 60, 3600, $u['id']);
    $v = proposal_input(body(), false);
    $id = uuid(); $now = now_iso();
    insert('proposals', ['id' => $id, 'ref' => proposal_ref(), 'status' => 'draft', 'link_version' => 1, 'send_count' => 0, 'view_count' => 0, 'created_by' => $u['id'], 'created_at' => $now, 'updated_at' => $now] + $v);
    audit('proposal.created', ['actor' => $u, 'entityType' => 'proposal', 'entityId' => $id, 'details' => ['company' => $v['company']]]);
    return json_out(['proposal' => proposal_admin(proposal_find($id))], 201);
});
route('GET', '/api/admin/proposals/:id', function ($a) {
    proposal_staff();
    $p = proposal_find($a['id']);
    return ['proposal' => proposal_admin($p), 'preview' => proposal_public($p)];
});
route('PUT', '/api/admin/proposals/:id', function ($a) {
    $u = proposal_staff();
    $p = proposal_find($a['id']);
    if (in_array($p['status'], ['opted_out', 'closed'], true)) throw conflict('This proposal is closed. Start a new one if things have changed.', 'proposal_closed');
    $v = proposal_input(body(), true, $p);
    if (isset($v['email']) && $v['email'] !== $p['email'] && $p['status'] !== 'draft') throw conflict('The email address of a sent proposal cannot change. Start a new proposal for the new contact.', 'proposal_sent');
    if ($v) {
        $sets = implode(', ', array_map(fn($k) => "$k = ?", array_keys($v)));
        q("UPDATE proposals SET $sets, updated_at = ? WHERE id = ?", array_merge(array_values($v), [now_iso(), $p['id']]));
        audit('proposal.updated', ['actor' => $u, 'entityType' => 'proposal', 'entityId' => $p['id'], 'details' => ['fields' => array_keys($v)]]);
    }
    $p = proposal_find($p['id']);
    return ['proposal' => proposal_admin($p), 'preview' => proposal_public($p)];
});
route('POST', '/api/admin/proposals/:id/send', function ($a) {
    $u = proposal_staff();
    $p = proposal_find($a['id']);
    if (in_array($p['status'], ['opted_out', 'declined', 'closed', 'won'], true)) throw conflict('This proposal has an answer already, so it is not sent again.', 'proposal_answered');
    if (proposal_opted_out($p['email'])) throw conflict('This person asked not to be emailed about TicketRoom proposals, so nothing was sent.', 'proposal_opted_out');
    if ((int) $p['send_count'] >= 3) throw conflict('This proposal has been sent three times. Call or write to them yourself instead.', 'proposal_send_limit');
    limit('proposalsend', 40, 3600, $u['id']);
    limit('proposalsendday', 150, 86400, $u['id']);
    $now = now_iso();
    q("UPDATE proposals SET status = CASE WHEN status = 'draft' THEN 'sent' ELSE status END, sent_by = ?, sent_at = COALESCE(sent_at, ?), send_count = send_count + 1, updated_at = ? WHERE id = ?", [$u['id'], $now, $now, $p['id']]);
    $p = proposal_find($p['id']);
    outbox_enqueue(['to' => $p['email'], 'kind' => 'transactional'] + tpl('proposal', ['proposal' => $p, 'url' => proposal_url($p), 'again' => (int) $p['send_count'] > 1]));
    audit('proposal.sent', ['actor' => $u, 'entityType' => 'proposal', 'entityId' => $p['id'], 'details' => ['company' => $p['company'], 'times' => (int) $p['send_count']]]);
    return ['proposal' => proposal_admin($p)];
});
// Won (they signed up) or closed (the private link stops working).
route('POST', '/api/admin/proposals/:id/status', function ($a) {
    $u = proposal_staff();
    $p = proposal_find($a['id']);
    $s = check(body(), ['status' => R::oneOf(['won', 'closed'])])['status'];
    if ($p['status'] === 'draft') throw conflict('Send the proposal first, or delete the draft.', 'proposal_draft');
    q('UPDATE proposals SET status = ?, link_version = link_version + ?, updated_at = ? WHERE id = ?', [$s, $s === 'closed' ? 1 : 0, now_iso(), $p['id']]);
    audit('proposal.' . $s, ['actor' => $u, 'entityType' => 'proposal', 'entityId' => $p['id'], 'details' => ['company' => $p['company']]]);
    return ['proposal' => proposal_admin(proposal_find($p['id']))];
});
route('DELETE', '/api/admin/proposals/:id', function ($a) {
    $u = proposal_staff();
    $p = proposal_find($a['id']);
    if ($p['status'] !== 'draft') throw conflict('Only drafts can be deleted. Close a sent proposal instead, so its history stays.', 'proposal_sent');
    q('DELETE FROM proposals WHERE id = ?', [$p['id']]);
    audit('proposal.deleted', ['actor' => $u, 'entityType' => 'proposal', 'entityId' => $p['id'], 'details' => ['company' => $p['company']]]);
    return ['ok' => true];
});

// ---- the company's proposal page ----
route('GET', '/api/public/proposals/:ref', function ($a) {
    limit('proposalview', 60, 3600);
    $p = proposal_by_link($a['ref'], qs('k'));
    $now = now_iso();
    q("UPDATE proposals SET view_count = view_count + 1, first_viewed_at = COALESCE(first_viewed_at, ?), last_viewed_at = ?, status = CASE WHEN status = 'sent' THEN 'viewed' ELSE status END WHERE id = ?", [$now, $now, $p['id']]);
    header('X-Robots-Tag: noindex, nofollow');
    return ['proposal' => proposal_public(proposal_find($p['id']))];
});
route('POST', '/api/public/proposals/:ref/respond', function ($a) {
    limit('proposalrespond', 10, 3600);
    $b = check(body(), ['k' => R::str(['max' => 600]), 'answer' => R::oneOf(['interested', 'not_now', 'stop']), 'note' => R::text(['max' => 1000, 'optional' => true])]);
    $p = proposal_by_link($a['ref'], $b['k']);
    if (in_array($p['status'], ['closed', 'opted_out'], true)) throw conflict('This proposal is closed.', 'proposal_closed');
    $status = ['interested' => 'interested', 'not_now' => 'declined', 'stop' => 'opted_out'][$b['answer']];
    $note = trim((string) ($b['note'] ?? '')) ?: null;
    // The same answer twice (a double tap, the page opened again) changes nothing and emails nobody.
    if ($p['response'] === $b['answer'] && ($note === null || $note === $p['response_note'])) return ['status' => $p['status'], 'answer' => $b['answer']];
    // A company already marked as signed up stays signed up; their answer is still recorded.
    if ($p['status'] === 'won' && $b['answer'] !== 'stop') $status = 'won';
    $now = now_iso();
    tx(function () use ($p, $b, $status, $note, $now) {
        q('UPDATE proposals SET status = ?, response = ?, response_note = ?, responded_at = ?, updated_at = ? WHERE id = ?', [$status, $b['answer'], $note, $now, $now, $p['id']]);
        if ($b['answer'] === 'stop') q('INSERT INTO proposal_optouts (email_hash, created_at, proposal_id) VALUES (?, ?, ?) ON CONFLICT(email_hash) DO NOTHING', [proposal_email_key($p['email']), $now, $p['id']]);
    });
    audit('proposal.answered', ['entityType' => 'proposal', 'entityId' => $p['id'], 'details' => ['answer' => $b['answer'], 'company' => $p['company']]]);
    // The person who sent it hears about the answer (the team inbox if they have left).
    $to = $p['sent_by'] ? row("SELECT id, email, full_name FROM users WHERE id = ? AND status = 'active'", [$p['sent_by']]) : null;
    outbox_enqueue(['to' => $to['email'] ?? (string) setting('support')['email'], 'userId' => $to['id'] ?? null]
        + tpl('proposalResponse', ['name' => $to['full_name'] ?? 'team', 'proposal' => $p, 'answer' => $b['answer'], 'note' => $note, 'url' => base_url() . '/admin#/proposals/' . $p['id']]));
    return ['status' => $status, 'answer' => $b['answer']];
});
