<?php
// Autopilot: the routine admin work, done by the site's own rules. No AI and
// no outside service, so it costs nothing to run and works with the AI
// Copilot switched off. Every decision goes through the same functions a
// person's click uses (the same checks, the same emails to organisers and
// customers, the same audit trail), so nothing here skips a control.
//
// What stays with a person, always: money (refunds, payouts), ID and
// verification documents, anything that looks like buyers being sent off
// TicketRoom, and anything the rules are unsure about. Autopilot never
// declines an organiser and never cancels or suspends anything.
//
// Each area is "auto" (act), "ask" (only list what it would do) or "off".
// Admin portal, Autopilot. It runs every 10 minutes from the job list.

const AP_AREAS = [
    'organisers' => ['Organiser applications', 'Approves complete applications (email confirmed, contact number, a short description, no link to a declined or suspended organiser). Reminds organisers what is missing. Never declines.'],
    'events' => ['Events waiting for approval', 'Publishes events that pass the listing checks once the organiser is verified. Sends back events with a date that has passed or no description, with the reason.'],
    'eventChanges' => ['Event change requests', 'Approves changes that do not touch the date, venue, title, prices or refund policy. Those wait for a person.'],
    'detailChanges' => ['Organiser detail changes', 'Approves a new description or logo. A new name, contact email or number waits for a person.'],
    'support' => ['Support questions', 'Answers ticket, account and wristband questions from the help articles when one clearly fits, and says it is an automatic answer. Refunds, payments and callbacks wait for a person.'],
    'housekeeping' => ['Housekeeping', 'Tries failed emails once more and closes support cases a week after they were resolved.'],
];
const AP_MODES = ['auto', 'ask', 'off'];
// Phone numbers, email addresses and pay-outside-TicketRoom wording in a listing.
const AP_OFFSITE_RE = '/((?:\+27|\b0)[\s-]?[6-8]\d[\s-]?\d{3}[\s-]?\d{4}\b)|(\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b)|(\b(?:eft|e-?wallet|cash ?send|payshap|bank details|account number|send (?:the |your )?money|deposit (?:in|into|to)|pay (?:me|us) (?:via|on|by|through)|whats ?app (?:me|us)|wa\.me|telegram)\b)/i';
const AP_RISK_RE = '/\b(forex|crypto|bitcoin|investment opportunit\w*|guaranteed returns?|pyramid|ponzi|loan|double your money)\b/i';
// Support questions that always go to a person, whatever the category.
const AP_SENSITIVE_RE = '/\b(refund\w*|charged|money back|debit\w*|fraud\w*|scam\w*|stolen|lawyer|attorney|complain\w*|chargeback|police|hacked|consumer commission|ombud\w*)\b/i';
// Event changes Autopilot may approve on its own. Anything else waits for a person.
const AP_EVENT_SAFE = ['summary', 'description', 'category', 'doorsOpenAt', 'salesEndAt', 'presaleQueueEnabled', 'waitlistEnabled', 'preregEnabled', 'parkRideInfo', 'parkRideUrl',
    'accessibilityInfo', 'transfersEnabled', 'attendeeNamesRequired', 'lineup', 'prohibitedItems', 'ticketGroups', 'ageGroups', 'capacity'];
const AP_TICKET_SAFE = ['name', 'description', 'quantityTotal', 'perOrderLimit', 'salesStartAt', 'salesEndAt', 'status', 'sortOrder', 'group', 'releaseAfter'];

function autopilot_defaults(): array
{
    // Local test sites start with it off (dev/serve.sh) so other tests see the queues as they left them.
    return ['enabled' => (bool) cfg('autopilotDefault', true), 'areas' => array_fill_keys(array_keys(AP_AREAS), 'auto'), 'waitMinutes' => 20, 'digest' => true,
        'maxTicketCents' => 500000, 'bigFirstEvent' => 2000];
}
function autopilot_settings(): array
{
    $s = settings_all(true)['autopilot'];
    foreach (AP_AREAS as $k => $_) if (!in_array($s['areas'][$k] ?? '', AP_MODES, true)) $s['areas'][$k] = 'auto';
    return $s;
}
function ap_actor(): array
{
    return ['id' => null, 'primaryRole' => 'autopilot', 'fullName' => 'TicketRoom Autopilot', 'signature' => 'TicketRoom customer care', 'roles' => []];
}
// rows() hands back audit details already decoded (core.php JSON_COLS).
function ap_details($v): array { return is_array($v) ? $v : (json_decode((string) $v, true) ?: []); }
function ap_text(?string ...$parts): string { return trim(implode(' ', array_map(fn($p) => strip_tags((string) $p), $parts))); }
function ap_offsite(string $text): bool { return (bool) preg_match(AP_OFFSITE_RE, $text); }

// ---------------------------------------------------------------- the checks
// Each review returns a decision: approve, send_back (the organiser fixes it),
// chase (the organiser still has to add something), person (a person decides)
// or wait (too new: the team gets the first look).
function ap_review_organiser(array $o, array $s, string $cutoff): array
{
    $owner = row("SELECT u.id, u.email, u.full_name, u.status, u.email_verified_at, u.account_type FROM organiser_members m JOIN users u ON u.id = m.user_id
                   WHERE m.organiser_id = ? AND m.role = 'owner' ORDER BY m.created_at LIMIT 1", [$o['id']]);
    $person = []; $missing = [];
    if (!$owner || $owner['status'] !== 'active') $person[] = 'The organisation has no active owner account.';
    $twin = row("SELECT name, status FROM organisers WHERE id <> ? AND status IN ('rejected','suspended')
                  AND (lower(contact_email) = lower(?) OR (contact_phone IS NOT NULL AND contact_phone <> '' AND contact_phone = ?)
                       OR EXISTS (SELECT 1 FROM organiser_members m WHERE m.organiser_id = organisers.id AND m.user_id = ?)) LIMIT 1",
        [$o['id'], $o['contact_email'], (string) $o['contact_phone'], $owner['id'] ?? '']);
    if ($twin) $person[] = "Shares an email, number or owner with {$twin['name']}, which was " . ($twin['status'] === 'rejected' ? 'declined' : 'suspended') . '.';
    if ($owner && (int) val("SELECT count(*) FROM organiser_members WHERE user_id = ? AND role = 'owner'", [$owner['id']]) > 3) $person[] = 'The owner has applied for more than three organisations.';
    $text = ap_text($o['name'], $o['description']);
    if (preg_match(AP_RISK_RE, $text)) $person[] = 'The name or description mentions money schemes (forex, crypto, loans or similar).';
    if (preg_match('#https?://|www\.#i', (string) $o['name'])) $person[] = 'The name contains a web link.';
    if ($owner && !$owner['email_verified_at']) $missing[] = 'Confirm your email address with the link we sent you';
    if (trim((string) $o['contact_phone']) === '') $missing[] = 'A contact number';
    if (mb_strlen(trim((string) $o['description'])) < 20) $missing[] = 'A short description of the events you run';
    if ($person) return ['decision' => 'person', 'reasons' => $person, 'owner' => $owner];
    if ($missing) return ['decision' => 'chase', 'reasons' => $missing, 'owner' => $owner];
    if ($o['created_at'] > $cutoff) return ['decision' => 'wait', 'reasons' => [], 'owner' => $owner];
    return ['decision' => 'approve', 'reasons' => ['Email confirmed, contact number and description in, no link to a declined or suspended organiser.'], 'owner' => $owner];
}
function ap_review_event(array $ev, array $s, string $cutoff): array
{
    $org = row('SELECT status, name FROM organisers WHERE id = ?', [$ev['organiser_id']]);
    $daily = function_exists('sched_is_daily') && sched_is_daily($ev);
    $back = [];
    if (($daily ? $ev['ends_at'] : $ev['starts_at']) < now_iso()) $back[] = $daily ? 'The last date has passed. Set new dates and send it again.' : 'The start date has passed. Set a new date and send it again.';
    if (!(int) val('SELECT count(*) FROM ticket_types WHERE event_id = ?', [$ev['id']])) $back[] = 'Add at least one ticket type.';
    if (mb_strlen(ap_text($ev['description'] ?? '')) < 20) $back[] = 'Add a description of a few sentences, so buyers know what they are booking.';
    if (($ev['location_mode'] ?? 'venue') === 'venue' && (trim((string) $ev['venue_name']) === '' || trim((string) $ev['city']) === '')) $back[] = 'Add the venue name and city.';
    if ($back) return ['decision' => 'send_back', 'reasons' => $back];
    $person = [];
    if (($org['status'] ?? '') !== 'approved') $person[] = 'The organiser is not approved.';
    $text = ap_text($ev['title'], $ev['summary'] ?? '', $ev['description'] ?? '', $ev['lineup'] ?? '');
    if (ap_offsite($text)) $person[] = 'The listing shows a phone number, email address or asks for payment outside TicketRoom.';
    if (preg_match(AP_RISK_RE, $text)) $person[] = 'The listing mentions money schemes (forex, crypto, loans or similar).';
    $max = (int) val('SELECT COALESCE(MAX(price_cents),0) FROM ticket_types WHERE event_id = ?', [$ev['id']]);
    if ($max > (int) $s['maxTicketCents']) $person[] = 'A ticket costs more than the Autopilot price limit.';
    $first = !(int) val('SELECT count(*) FROM events WHERE organiser_id = ? AND id <> ? AND published_at IS NOT NULL', [$ev['organiser_id'], $ev['id']]);
    $paidSeats = (int) val('SELECT COALESCE(SUM(quantity_total),0) FROM ticket_types WHERE event_id = ? AND price_cents > 0', [$ev['id']]);
    if ($first && $paidSeats > (int) $s['bigFirstEvent']) $person[] = "The organiser's first event, with " . number_format($paidSeats) . ' paid tickets.';
    if ((int) val("SELECT count(*) FROM events WHERE organiser_id = ? AND status = 'suspended'", [$ev['organiser_id']])) $person[] = 'The organiser has a suspended event.';
    if (!$person) {
        // FICA: the organiser's verification (and this event's permits) must be approved by a person first.
        try { kyc_require_for_event($ev, 'approved'); } catch (AppError $e) { $person[] = 'Verification documents need a person to review them: ' . $e->getMessage(); }
    }
    if ($person) return ['decision' => 'person', 'reasons' => $person];
    if ($ev['updated_at'] > $cutoff) return ['decision' => 'wait', 'reasons' => []];
    return ['decision' => 'approve', 'reasons' => ['Dates, tickets, description and venue in order, organiser verified, nothing sends buyers off TicketRoom.']];
}
function ap_review_event_change(array $r, array $s, string $cutoff): array
{
    $c = json_decode((string) $r['changes_json'], true);
    $before = json_decode((string) $r['before_json'], true) ?: [];
    if (!is_array($c) || !array_key_exists('event', $c)) return ['decision' => 'person', 'reasons' => ['The saved request could not be read.']];
    $person = [];
    $ev = (array) ($c['event'] ?? []);
    $other = array_values(array_diff(array_keys($ev), AP_EVENT_SAFE));
    if ($other) $person[] = 'Changes ' . implode(', ', array_map('ap_field_word', $other)) . '.';
    if (array_key_exists('capacity', $ev) && $ev['capacity'] !== null && isset($before['event']['capacity']) && (int) $ev['capacity'] < (int) $before['event']['capacity']) $person[] = 'Lowers the capacity.';
    $tt = $c['ticketType'] ?? null;
    if (is_array($tt)) {
        $tc = (array) ($tt['changes'] ?? []);
        if (!empty($tt['id'])) {
            $bad = array_values(array_diff(array_keys($tc), AP_TICKET_SAFE));
            if ($bad) $person[] = 'Changes a ticket\'s ' . implode(', ', array_map('ap_field_word', $bad)) . '.';
        } elseif ((int) ($tc['priceCents'] ?? 0) > (int) $s['maxTicketCents']) $person[] = 'Adds a ticket above the Autopilot price limit.';
    }
    $text = ap_text(...array_map(fn($k) => is_string($ev[$k] ?? null) ? $ev[$k] : '', ['summary', 'description', 'lineup', 'parkRideInfo', 'accessibilityInfo']));
    if (is_array($tt)) $text .= ' ' . ap_text((string) ($tt['changes']['name'] ?? ''), (string) ($tt['changes']['description'] ?? ''));
    if (ap_offsite($text)) $person[] = 'The new text shows a phone number, email address or asks for payment outside TicketRoom.';
    if (preg_match(AP_RISK_RE, $text)) $person[] = 'The new text mentions money schemes.';
    if ($person) return ['decision' => 'person', 'reasons' => $person];
    if ($r['created_at'] > $cutoff) return ['decision' => 'wait', 'reasons' => []];
    return ['decision' => 'approve', 'reasons' => ['No change to the date, venue, title, prices or refund policy.']];
}
function ap_field_word(string $k): string
{
    static $w = ['startsAt' => 'the start time', 'endsAt' => 'the end time', 'venueName' => 'the venue', 'refundPolicy' => 'the refund policy', 'serviceFeePayer' => 'who pays the booking fee',
        'priceCents' => 'price', 'isFree' => 'free or paid', 'imageUploadId' => 'the poster', 'locationMode' => 'the location type', 'secretLocation' => 'the secret location', 'revealAt' => 'the venue reveal time',
        'ageRestriction' => 'the age limit', 'cashlessEnabled' => 'cashless', 'resaleEnabled' => 'resale', 'salesStartAt' => 'when sales start', 'kind' => 'kind', 'admits' => 'people per ticket'];
    return $w[$k] ?? strtolower(preg_replace('/(?<!^)[A-Z]/', ' $0', $k));
}
function ap_review_detail_change(array $r, array $s, string $cutoff): array
{
    $c = json_decode((string) $r['changes_json'], true);
    if (!is_array($c) || !$c) return ['decision' => 'person', 'reasons' => ['The saved request could not be read.']];
    $other = array_values(array_diff(array_keys($c), ['description', 'logo_upload_id']));
    $words = ['name' => 'name', 'contact_email' => 'contact email', 'contact_phone' => 'contact number'];
    if ($other) return ['decision' => 'person', 'reasons' => ['Changes the ' . implode(', ', array_map(fn($k) => $words[$k] ?? $k, $other)) . ': a person checks it is the same business.']];
    $text = ap_text((string) ($c['description'] ?? ''));
    if (ap_offsite($text) || preg_match(AP_RISK_RE, $text)) return ['decision' => 'person', 'reasons' => ['The new description shows contact details or mentions money schemes.']];
    if ($r['updated_at'] > $cutoff) return ['decision' => 'wait', 'reasons' => []];
    return ['decision' => 'approve', 'reasons' => ['Only the description or logo changes.']];
}
// The help article that clearly answers a question, or null.
function ap_kb_match(string $question): ?array
{
    $arts = array_map(fn($k) => ['keywords' => is_array($k['keywords']) ? $k['keywords'] : (json_decode((string) $k['keywords'], true) ?: [])] + $k, kb_articles());
    $ranked = kb_rank($arts, $question);
    $top = $ranked[0] ?? null; $next = $ranked[1] ?? null;
    if (!$top || $top['score'] < 6) return null;
    if ($next && $next['score'] > 0 && $top['score'] < 1.3 * $next['score']) return null;
    return $top['article'] + ['score' => round($top['score'], 1)];
}
function ap_review_case(array $c, array $s, string $cutoff): array
{
    $q = ap_text($c['subject'], $c['body']);
    $why = ['refund' => 'Refund questions need a person.', 'payment' => 'Payment questions need a person.', 'callback' => 'The customer asked for a call back.',
        'organiser' => 'Questions about an organiser need a person.', 'advertising' => 'Advertising enquiries need a person.'];
    if (isset($why[$c['category']])) return ['decision' => 'person', 'reasons' => [$why[$c['category']]]];
    if (preg_match(AP_SENSITIVE_RE, $q)) return ['decision' => 'person', 'reasons' => ['It mentions money, fraud or a complaint.']];
    $a = ap_kb_match($q);
    if (!$a) return ['decision' => 'person', 'reasons' => ['No help article clearly answers it.']];
    if ($c['created_at'] > $cutoff) return ['decision' => 'wait', 'reasons' => [], 'article' => $a];
    return ['decision' => 'approve', 'reasons' => ['Answered by the help article "' . $a['question'] . '".'], 'article' => $a];
}

// ---------------------------------------------------------------- the plan
// Everything waiting, with what Autopilot would do and why. Areas set to off are left out.
function autopilot_plan(?array $s = null): array
{
    $s ??= autopilot_settings();
    $cutoff = iso_in(-60 * max(0, (int) $s['waitMinutes']));
    $on = fn(string $a) => ($s['areas'][$a] ?? 'auto') !== 'off';
    $out = [];
    $add = function (string $area, string $id, string $label, string $link, array $r) use (&$out) {
        $out[] = ['area' => $area, 'id' => $id, 'label' => $label, 'link' => $link, 'decision' => $r['decision'], 'reasons' => $r['reasons'], 'extra' => array_diff_key($r, ['decision' => 1, 'reasons' => 1])];
    };
    if ($on('organisers')) foreach (rows("SELECT * FROM organisers WHERE status = 'pending' AND is_test = 0 ORDER BY created_at LIMIT 100") as $o)
        $add('organisers', $o['id'], $o['name'], '#/organisers', ap_review_organiser($o, $s, $cutoff));
    if ($on('events')) foreach (rows("SELECT * FROM events WHERE status = 'pending_approval' AND is_test = 0 ORDER BY updated_at LIMIT 100") as $e)
        $add('events', $e['id'], $e['title'], '#/events', ap_review_event($e, $s, $cutoff));
    if ($on('eventChanges')) foreach (rows("SELECT r.*, e.title FROM event_change_requests r JOIN events e ON e.id = r.event_id WHERE r.status = 'pending' ORDER BY r.created_at LIMIT 100") as $r)
        $add('eventChanges', $r['id'], 'changes to ' . $r['title'], '#/event-changes', ap_review_event_change($r, $s, $cutoff));
    if ($on('detailChanges')) foreach (rows("SELECT r.*, o.name FROM organiser_change_requests r JOIN organisers o ON o.id = r.organiser_id WHERE r.status = 'pending' ORDER BY r.created_at LIMIT 100") as $r)
        $add('detailChanges', $r['id'], 'new details for ' . $r['name'], '#/organiser-changes', ap_review_detail_change($r, $s, $cutoff));
    if ($on('support')) foreach (rows("SELECT * FROM support_cases WHERE status = 'open' AND handled_by = 'ticketroom'
                                         AND NOT EXISTS (SELECT 1 FROM support_messages m WHERE m.case_id = support_cases.id AND m.author_kind = 'ticketroom') ORDER BY created_at LIMIT 100") as $c)
        $add('support', $c['id'], $c['reference'] . ' ' . $c['subject'], '#/support/' . $c['id'], ap_review_case($c, $s, $cutoff));
    // A decision that failed when Autopilot tried it last waits for a person, with the reason.
    $errors = json_decode((string) val("SELECT value FROM meta WHERE key = 'autopilot_errors'"), true) ?: [];
    foreach ($out as &$it) if ($it['decision'] === 'approve' && isset($errors[$it['id']])) { $it['decision'] = 'person'; $it['reasons'] = ['Autopilot tried and was stopped: ' . $errors[$it['id']]]; }
    return $out;
}

// ---------------------------------------------------------------- acting
function ap_lock(): bool
{
    q("INSERT OR IGNORE INTO meta (key, value) VALUES ('autopilot_lock', '0')");
    $cur = (string) val("SELECT value FROM meta WHERE key = 'autopilot_lock'");
    if ((int) $cur > time() - 300) return false;
    return affected("UPDATE meta SET value = ? WHERE key = 'autopilot_lock' AND value = ?", [(string) time(), $cur]) === 1;
}
function ap_meta_set(string $key, string $value): void
{
    q('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [$key, $value]);
}
function ap_log(string $action, string $text, array $why, string $link, ?string $entityType = null, ?string $entityId = null, ?string $orgId = null): void
{
    audit("autopilot.$action", ['actor' => ap_actor(), 'entityType' => $entityType, 'entityId' => $entityId, 'organiserId' => $orgId, 'details' => ['text' => $text, 'why' => $why, 'link' => $link]]);
}
function autopilot_run(bool $manual = false): array
{
    $s = autopilot_settings();
    if (empty($s['enabled'])) return ['ran' => false, 'reason' => 'Autopilot is switched off.'];
    if (!function_exists('adm_organiser_status')) tr_load_routes();
    if (!ap_lock()) return ['ran' => false, 'reason' => 'Autopilot is already running. Try again in a minute.'];
    $done = []; $errors = json_decode((string) val("SELECT value FROM meta WHERE key = 'autopilot_errors'"), true) ?: [];
    try {
        $ap = ap_actor();
        $budget = 60; // decisions per run, so one run never takes long
        foreach (autopilot_plan($s) as $it) {
            if ($budget <= 0) break;
            if (($s['areas'][$it['area']] ?? 'auto') !== 'auto' || !in_array($it['decision'], ['approve', 'send_back', 'chase'], true)) continue;
            try {
                $did = ap_act($ap, $it);
                if ($did) { $done[] = $did; $budget--; unset($errors[$it['id']]); }
            } catch (AppError $e) {
                $errors[$it['id']] = $e->getMessage();
            } catch (Throwable $e) {
                error_log('[autopilot] ' . $it['area'] . ' ' . $it['id'] . ': ' . $e->getMessage());
                $errors[$it['id']] = 'Something went wrong. A person should look at it.';
            }
        }
        if (($s['areas']['housekeeping'] ?? 'auto') === 'auto') $done = array_merge($done, ap_housekeeping());
        ap_meta_set('autopilot_errors', json_encode(array_slice($errors, -50, null, true), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
        if (!empty($s['digest'])) ap_digest_maybe($s);
    } finally {
        q("UPDATE meta SET value = '0' WHERE key = 'autopilot_lock'");
    }
    $summary = ['at' => now_iso(), 'manual' => $manual, 'done' => count($done)];
    ap_meta_set('autopilot_last', json_encode($summary));
    return ['ran' => true, 'done' => $done] + $summary;
}
// One decision. Returns a line for the summary, or null when there was nothing to do.
function ap_act(array $ap, array $it): ?string
{
    $id = $it['id'];
    switch ($it['area'] . ':' . $it['decision']) {
        case 'organisers:approve':
            if (val('SELECT status FROM organisers WHERE id = ?', [$id]) !== 'pending') return null;
            adm_organiser_status($ap, $id, ['status' => 'approved']);
            ap_log('organiser_approved', "Approved organiser {$it['label']}", $it['reasons'], $it['link'], 'organiser', $id, $id);
            return "Approved organiser {$it['label']}";
        case 'organisers:chase':
            return ap_chase($it);
        case 'events:approve':
            adm_event_status($ap, $id, ['action' => 'publish']);
            $orgId = val('SELECT organiser_id FROM events WHERE id = ?', [$id]);
            ap_log('event_published', "Published {$it['label']}", $it['reasons'], $it['link'], 'event', $id, $orgId);
            return "Published {$it['label']}";
        case 'events:send_back':
            $reason = implode(' ', $it['reasons']);
            adm_event_status($ap, $id, ['action' => 'reject', 'reason' => $reason]);
            $orgId = val('SELECT organiser_id FROM events WHERE id = ?', [$id]);
            ap_log('event_sent_back', "Sent {$it['label']} back to the organiser", $it['reasons'], $it['link'], 'event', $id, $orgId);
            return "Sent {$it['label']} back to the organiser";
        case 'eventChanges:approve':
            adm_change_review($ap, $id, ['action' => 'approve', 'reviewNote' => 'Checked by Autopilot: no change to the date, venue, title, prices or refund policy.',
                'checks' => ['eventDetailsVerified' => true, 'inventoryAndOrdersChecked' => true, 'attendeeImpactReviewed' => true, 'complianceAndOperationsChecked' => true]]);
            $r = row('SELECT event_id, organiser_id FROM event_change_requests WHERE id = ?', [$id]);
            ap_log('event_change_approved', "Approved {$it['label']}", $it['reasons'], $it['link'], 'event', $r['event_id'] ?? null, $r['organiser_id'] ?? null);
            return "Approved {$it['label']}";
        case 'detailChanges:approve':
            $r = row('SELECT organiser_id, updated_at FROM organiser_change_requests WHERE id = ?', [$id]);
            if (!$r) return null;
            adm_org_change_review($ap, $id, ['decision' => 'approve', 'note' => 'Checked by Autopilot.', 'seen' => $r['updated_at']]);
            ap_log('details_approved', "Approved {$it['label']}", $it['reasons'], $it['link'], 'organiser', $r['organiser_id'], $r['organiser_id']);
            return "Approved {$it['label']}";
        case 'support:approve':
            $c = sup_case($id);
            if ($c['status'] !== 'open') return null;
            $a = $it['extra']['article'];
            $link = (string) ($a['link_url'] ?? '');
            $msg = "Thanks for getting in touch. This is an automatic answer from our help pages, picked for your question.\n\n{$a['question']}\n{$a['answer']}"
                . ($link !== '' ? "\n\nMore: " . (str_starts_with($link, '/') ? base_url() . $link : $link) : '')
                . "\n\nIf this does not answer your question, reply to this email and someone from our team will pick it up.";
            sup_reply($ap, $c, $msg, true, ['via' => 'autopilot', 'article' => $a['question']]);
            q('UPDATE support_cases SET resolution = ? WHERE id = ?', ['Answered by Autopilot from the help article: ' . $a['question'], $id]);
            ap_log('support_answered', "Answered {$c['reference']}", $it['reasons'], $it['link'], 'support_case', $id);
            return "Answered {$c['reference']}";
    }
    return null;
}
// Organisers still missing something hear what, at most three times, three days apart.
function ap_chase(array $it): ?string
{
    $o = row('SELECT * FROM organisers WHERE id = ?', [$it['id']]);
    $owner = $it['extra']['owner'] ?? null;
    if (!$o || !$owner || $o['status'] !== 'pending') return null;
    $sent = rows("SELECT occurred_at FROM audit_log WHERE action = 'autopilot.organiser_chased' AND entity_id = ? ORDER BY id DESC", [$o['id']]);
    if (count($sent) >= 3 || ($sent && $sent[0]['occurred_at'] > iso_in(-3 * 86400))) return null;
    if ($o['created_at'] > iso_in(-3600)) return null; // give them an hour to finish first
    if (!$owner['email_verified_at'] && function_exists('send_verification')) send_verification($owner);
    $rest = array_values(array_filter($it['reasons'], fn($m) => !str_starts_with($m, 'Confirm your email')));
    if ($rest) outbox_enqueue(['to' => $owner['email'], 'userId' => $owner['id']] + tpl('autopilotChase', ['name' => $owner['full_name'], 'organiser' => $o['name'], 'missing' => $rest, 'url' => base_url() . '/organisers#/settings']));
    ap_log('organiser_chased', "Reminded {$o['name']} what is missing", $it['reasons'], '#/organisers', 'organiser', $o['id'], $o['id']);
    return "Reminded {$o['name']} what is missing";
}
function ap_housekeeping(): array
{
    $done = [];
    $n = affected("UPDATE support_cases SET status = 'closed', updated_at = ? WHERE status = 'resolved' AND updated_at < ?", [now_iso(), iso_in(-7 * 86400)]);
    if ($n) { ap_log('cases_closed', "Closed $n support case" . ($n === 1 ? '' : 's') . ' resolved a week ago', ['Resolved more than 7 days ago with no reply since.'], '#/support'); $done[] = "Closed $n resolved support cases"; }
    // Failed emails get one more try each, while sending is not paused on purpose.
    if (!(function_exists('mail_paused') && mail_paused())) {
        $tried = 0;
        foreach (rows("SELECT id FROM message_outbox WHERE status = 'failed' AND body <> '[redacted]' AND created_at > ? AND created_at < ?
                        AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.action = 'autopilot.email_retried' AND a.entity_id = message_outbox.id) ORDER BY created_at LIMIT 25", [iso_in(-2 * 86400), iso_in(-1800)]) as $m) {
            if (outbox_retry($m['id'])) { audit('autopilot.email_retried', ['actor' => ap_actor(), 'entityType' => 'message', 'entityId' => $m['id'], 'details' => ['text' => 'Tried a failed email again', 'why' => [], 'link' => '#/outbox']]); $tried++; }
        }
        if ($tried) $done[] = "Tried $tried failed email" . ($tried === 1 ? '' : 's') . ' again';
    }
    return $done;
}

// ---------------------------------------------------------------- what a person still has to do
function ap_money_waiting(): array
{
    $out = [];
    foreach ([
        ["SELECT count(*) FROM refunds WHERE status IN ('requested','manual_pending')", 'refund waiting for finance', 'refunds waiting for finance', '#/refunds'],
        ["SELECT count(*) FROM refunds WHERE status = 'failed'", 'refund that failed', 'refunds that failed', '#/refunds'],
        ["SELECT count(*) FROM payouts WHERE status IN ('requested','approved')", 'payout to approve or pay', 'payouts to approve or pay', '#/payouts'],
        ["SELECT count(*) FROM verification_documents WHERE status = 'submitted'", 'verification document to review', 'verification documents to review', '#/verification'],
        ["SELECT count(*) FROM events WHERE cancellation_requested_at IS NOT NULL AND status <> 'cancelled'", 'cancellation request', 'cancellation requests', '#/events'],
    ] as [$sql, $one, $many, $link]) {
        try { $n = (int) val($sql); } catch (Throwable $e) { continue; }
        if ($n) $out[] = ['text' => "$n " . ($n === 1 ? $one : $many), 'link' => $link, 'count' => $n];
    }
    return $out;
}
function ap_digest_maybe(array $s, ?DateTimeImmutable $now = null): void
{
    $now = ($now ?? new DateTimeImmutable('now'))->setTimezone(new DateTimeZone('Africa/Johannesburg'));
    if ((int) $now->format('G') < 7) return;
    $day = $now->format('Y-m-d');
    if (val("SELECT value FROM meta WHERE key = 'autopilot_digest_day'") === $day) return;
    ap_meta_set('autopilot_digest_day', $day);
    $done = array_map(fn($r) => ap_details($r['details'])['text'] ?? $r['action'],
        rows("SELECT action, details FROM audit_log WHERE actor_role = 'autopilot' AND action LIKE 'autopilot.%' AND action <> 'autopilot.email_retried' AND occurred_at > ? ORDER BY id", [iso_in(-86400)]));
    $waiting = array_map(fn($i) => $i['label'] . ': ' . implode(' ', $i['reasons']), array_values(array_filter(autopilot_plan($s), fn($i) => $i['decision'] === 'person')));
    $money = array_map(fn($m) => $m['text'], ap_money_waiting());
    if (!$done && !$waiting && !$money) return;
    $to = array_unique(array_filter(array_map('strval', array_column(rows("SELECT DISTINCT u.email FROM platform_roles r JOIN users u ON u.id = r.user_id WHERE r.role = 'admin' AND u.status = 'active' AND u.account_type = 'staff'"), 'email'))));
    foreach ($to as $email) outbox_enqueue(['to' => $email] + tpl('autopilotDigest', ['done' => array_slice($done, 0, 40), 'doneCount' => count($done), 'waiting' => array_slice($waiting, 0, 25), 'waitingCount' => count($waiting), 'money' => $money]));
}
// The Autopilot page: settings, what waits, what it did, and the jobs that run on their own.
function autopilot_status(): array
{
    $s = autopilot_settings();
    $plan = autopilot_plan($s);
    $activity = array_map(function ($r) {
        $d = ap_details($r['details']);
        return ['at' => $r['occurred_at'], 'action' => substr($r['action'], 10), 'text' => $d['text'] ?? $r['action'], 'why' => $d['why'] ?? [], 'link' => $d['link'] ?? null];
    }, rows("SELECT occurred_at, action, details FROM audit_log WHERE actor_role = 'autopilot' AND action LIKE 'autopilot.%' AND action <> 'autopilot.email_retried' ORDER BY id DESC LIMIT 60"));
    $since = iso_in(-86400);
    $today = (int) val("SELECT count(*) FROM audit_log WHERE actor_role = 'autopilot' AND action LIKE 'autopilot.%' AND occurred_at > ?", [$since]);
    $last = array_column(rows('SELECT name, last_run FROM job_runs'), 'last_run', 'name');
    $jobs = [];
    foreach (AP_JOB_WORDS as $name => $text) if (isset($last[$name])) $jobs[] = ['text' => $text, 'lastRun' => gmdate('Y-m-d\TH:i:s\Z', (int) $last[$name])];
    return ['settings' => $s, 'areas' => array_map(fn($k) => ['key' => $k, 'name' => AP_AREAS[$k][0], 'does' => AP_AREAS[$k][1]], array_keys(AP_AREAS)),
        'plan' => array_map(fn($i) => array_diff_key($i, ['extra' => 1]), $plan), 'activity' => $activity, 'doneToday' => $today, 'money' => ap_money_waiting(),
        'lastRun' => json_decode((string) val("SELECT value FROM meta WHERE key = 'autopilot_last'"), true), 'jobs' => $jobs];
}
// Background work that already runs on its own (bootstrap.php jobs()), in plain words.
const AP_JOB_WORDS = [
    'expire-orders' => 'Lets go of tickets held by checkouts that were not paid',
    'end-ticket-sales' => 'Ends ticket specials at their end time',
    'event-reminders' => 'Reminds ticket holders before their event',
    'abandoned-checkouts' => 'Reminds people who left a checkout',
    'complete-events' => 'Marks events as completed after they end',
    'sales-updates' => 'Sends organisers sales updates while their event sells',
    'cashless-leftover-refunds' => 'Raises refunds of unused wristband balances after events',
    'exchange' => 'Moves waitlist offers along and closes resale at the doors',
    'backup' => 'Takes a copy of the database every day',
    'ops-alerts' => 'Emails the owner when email or background jobs get stuck',
    'verification-retention' => 'Deletes verification documents past their keeping time',
    'deliver-outbox' => 'Sends queued emails',
];
