<?php
// /api/admin/* — TicketRoom back office. Mirrors src/routes/admin.js.
// Roles: admin (platform operations), finance (money approvals), support
// (customer lookups, ticket reissue, support cases). Every route needs one of
// the three platform roles; some need a specific one. Payments, refunds,
// payouts, reconciliation, ledger, tags and terminals are not part of this
// edition: list pages answer empty, actions answer 501 not_available.
declare(strict_types=1);

function adm_any(): array { return require_role('admin', 'finance', 'support'); }
function adm_admin(): array { adm_any(); return require_role('admin'); }
function adm_finance(): array { adm_any(); return require_role('finance'); }
function adm_admin_or_support(): array { adm_any(); return require_role('admin', 'support'); }

// Same as Node's outbox.mask().
function adm_mask(?string $addr): string
{
    $s = (string) $addr;
    if (str_contains($s, '@')) {
        [$u, $d] = array_pad(explode('@', $s), 2, '');
        return mb_substr($u, 0, 1) . "***@$d";
    }
    return mb_strlen($s) > 4 ? mb_substr($s, 0, 3) . '*****' . mb_substr($s, -2) : '***';
}
// R::bool() ignores a caller's 'fallback' (core.php merges its own defaults
// first), so an absent optional boolean comes back as false. Drop it when the
// request did not actually send the field.
function adm_drop_absent_bool(array $b, string $field): array
{
    $src = body();
    if (!array_key_exists($field, $src) || v_empty($src[$field])) unset($b[$field]);
    return $b;
}
// Search text cleaned like Node: no LIKE wildcards or backslashes, at most 80 chars.
function adm_search(string $name): string { return mb_substr(preg_replace('/[%_\\\\]/', '', (string) qs($name, '')), 0, 80); }
function adm_ledger(): array { return ledger_check(); }
function adm_int_or_zero($v): int { return (int) ($v ?? 0); }

// ---- dashboard ---------------------------------------------------------------
// The Overview's picture of the business for a period (?days=7|30|90|365),
// each total with the period before it. Test events and test money are left out.
function adm_overview(int $days): array
{
    $days = in_array($days, [7, 30, 90, 365], true) ? $days : 30;
    $fromDay = an_day(time() - ($days - 1) * 86400);
    $from = iso_at(strtotime($fromDay . ' 00:00 UTC') - 7200);          // midnight in South Africa
    $prevFrom = iso_at(strtotime($fromDay . ' 00:00 UTC') - 7200 - $days * 86400);
    $paid = 'o.status IN ' . REPORT_PAID . ' AND o.test = 0 AND e.is_test = 0';
    $sales = fn(string $a, string $b) => row("SELECT COALESCE(SUM(o.total_cents),0) AS gmv, COALESCE(SUM(CASE WHEN o.total_cents > 0 THEN 1 ELSE 0 END),0) AS paid_orders, COUNT(*) AS orders,
                                                     COALESCE(SUM(o.refunded_cents),0) AS refunded
                                                FROM orders o JOIN events e ON e.id = o.event_id WHERE $paid AND o.paid_at >= ? AND o.paid_at < ?", [$a, $b]);
    $tickets = fn(string $a, string $b) => (int) val("SELECT count(*) FROM tickets t JOIN orders o ON o.id = t.order_id JOIN events e ON e.id = o.event_id WHERE $paid AND o.paid_at >= ? AND o.paid_at < ?", [$a, $b]);
    $earned = fn(string $a, string $b) => -(int) val("SELECT COALESCE(SUM(l.amount_cents),0) FROM ledger_entries l JOIN ledger_journals j ON j.id = l.journal_id WHERE l.account LIKE 'revenue:%' AND j.created_at >= ? AND j.created_at < ?", [$a, $b]);
    $people = fn(string $type, string $a, string $b) => (int) val("SELECT count(*) FROM users WHERE account_type = ? AND guest = 0 AND device_id IS NULL AND status <> 'deleted' AND created_at >= ? AND created_at < ?", [$type, $a, $b]);
    $orgs = fn(string $a, string $b) => (int) val('SELECT count(*) FROM organisers WHERE is_test = 0 AND created_at >= ? AND created_at < ?', [$a, $b]);
    $scans = fn(string $a, string $b) => (int) val("SELECT count(*) FROM admission_log a JOIN events e ON e.id = a.event_id WHERE a.outcome = 'admitted' AND e.is_test = 0 AND a.occurred_at >= ? AND a.occurred_at < ?", [$a, $b]);
    $end = iso_in(60);
    // The period itself is read twice in all, bookings per event and tickets per
    // event, and every total and top list below is added up from those (not one
    // read of all bookings per figure), so it stays workable with millions.
    $perEvent = rows("SELECT o.event_id, MAX(e.title) AS title, MAX(e.slug) AS slug, MAX(e.organiser_id) AS organiser_id,
                             SUM(o.total_cents) AS gmv, COUNT(*) AS orders, SUM(CASE WHEN o.total_cents > 0 THEN 1 ELSE 0 END) AS paid_orders, SUM(o.refunded_cents) AS refunded,
                             SUM(CASE WHEN o.resale_listing_id IS NOT NULL THEN o.total_cents ELSE 0 END) AS resale,
                             SUM(CASE WHEN o.retail_partner_id IS NOT NULL THEN o.total_cents ELSE 0 END) AS retail,
                             SUM(CASE WHEN o.resale_listing_id IS NULL AND o.retail_partner_id IS NULL AND EXISTS (SELECT 1 FROM door_tenders d WHERE d.order_id = o.id) THEN o.total_cents ELSE 0 END) AS door
                        FROM orders o JOIN events e ON e.id = o.event_id WHERE $paid AND o.paid_at >= ? AND o.paid_at < ? GROUP BY o.event_id", [$from, $end]);
    $ticketsPer = rows("SELECT o.event_id, MAX(e.city) AS city, MAX(e.category) AS category, count(*) AS n FROM tickets t JOIN orders o ON o.id = t.order_id JOIN events e ON e.id = o.event_id
                         WHERE $paid AND o.paid_at >= ? AND o.paid_at < ? GROUP BY o.event_id", [$from, $end]);
    $now = ['gmv' => 0, 'orders' => 0, 'paid_orders' => 0, 'refunded' => 0];
    $ch = ['resale' => 0, 'retail' => 0, 'door' => 0, 'total' => 0];
    foreach ($perEvent as $r) {
        foreach (array_keys($now) as $k) $now[$k] += (int) $r[$k];
        foreach (['resale', 'retail', 'door'] as $k) $ch[$k] += (int) $r[$k];
        $ch['total'] += (int) $r['gmv'];
    }
    $tix = []; $cityN = []; $catN = []; $ticketsNow = 0;
    foreach ($ticketsPer as $r) {
        $n = (int) $r['n'];
        $tix[$r['event_id']] = $n; $ticketsNow += $n;
        $c = (string) ($r['city'] ?? '') !== '' ? (string) $r['city'] : 'Online or not set';
        $g = (string) ($r['category'] ?? '') !== '' ? (string) $r['category'] : 'other';
        $cityN[$c] = ($cityN[$c] ?? 0) + $n; $catN[$g] = ($catN[$g] ?? 0) + $n;
    }
    $was = $sales($prevFrom, $from);
    $site = an_site($days);
    $pair = fn($a, $b) => ['now' => (int) $a, 'was' => (int) $b];
    $kpi = [
        'gmv' => $pair($now['gmv'], $was['gmv']),
        'orders' => $pair($now['orders'], $was['orders']),
        'paidOrders' => $pair($now['paid_orders'], $was['paid_orders']),
        'refunded' => $pair($now['refunded'], $was['refunded']),
        'tickets' => $pair($ticketsNow, $tickets($prevFrom, $from)),
        'earned' => $pair($earned($from, $end), $earned($prevFrom, $from)),
        'customers' => $pair($people('customer', $from, $end), $people('customer', $prevFrom, $from)),
        'organisers' => $pair($orgs($from, $end), $orgs($prevFrom, $from)),
        'checkins' => $pair($scans($from, $end), $scans($prevFrom, $from)),
        'visitors' => $pair($site['totals']['visitors'], $site['totals']['prevVisitors']),
    ];
    // Sales per South African day, from hourly totals (works the same on SQLite and MySQL).
    // The same hourly totals give "when people buy": orders by weekday and
    // hour in South African time (Monday first), and today's sales.
    $todayFrom = iso_at(strtotime(an_day() . ' 00:00 UTC') - 7200);
    $todayTs = strtotime($todayFrom);
    $today = ['gmv' => 0, 'orders' => 0];
    $byDay = []; $heat = array_fill(0, 7, array_fill(0, 24, 0));
    foreach (rows("SELECT substr(o.paid_at, 1, 13) AS h, SUM(o.total_cents) AS gmv, COUNT(*) AS orders FROM orders o JOIN events e ON e.id = o.event_id
                    WHERE $paid AND o.paid_at >= ? GROUP BY substr(o.paid_at, 1, 13)", [$from]) as $r) {
        $ts = strtotime(str_replace('T', ' ', $r['h']) . ':00:00 UTC');
        $sa = $ts + 7200;
        $heat[(int) gmdate('N', $sa) - 1][(int) gmdate('G', $sa)] += (int) $r['orders'];
        $d = an_day($ts);
        $byDay[$d]['gmv'] = ($byDay[$d]['gmv'] ?? 0) + (int) $r['gmv'];
        $byDay[$d]['orders'] = ($byDay[$d]['orders'] ?? 0) + (int) $r['orders'];
        if ($ts >= $todayTs) { $today['gmv'] += (int) $r['gmv']; $today['orders'] += (int) $r['orders']; }
    }
    $visitorsByDay = array_column($site['daily'], 'visitors', 'day');
    $daily = array_map(fn($d) => ['day' => $d, 'gmv' => $byDay[$d]['gmv'] ?? 0, 'orders' => $byDay[$d]['orders'] ?? 0, 'visitors' => (int) ($visitorsByDay[$d] ?? 0)], an_days($fromDay));
    $int = fn(array $rs, array $keys) => array_map(function ($r) use ($keys) { foreach ($keys as $k) $r[$k] = (int) $r[$k]; return $r; }, $rs);
    // Top events (by sales, then tickets) and organisers (by sales, then bookings).
    $evs = $perEvent;
    usort($evs, fn($a, $b) => ((int) $b['gmv'] <=> (int) $a['gmv']) ?: (($tix[$b['event_id']] ?? 0) <=> ($tix[$a['event_id']] ?? 0)));
    $evs = array_slice($evs, 0, 6);
    $byOrg = [];
    foreach ($perEvent as $r) {
        $o = &$byOrg[$r['organiser_id']];
        $o ??= ['id' => $r['organiser_id'], 'gmv' => 0, 'events' => 0, 'orders' => 0];
        $o['gmv'] += (int) $r['gmv']; $o['events']++; $o['orders'] += (int) $r['orders'];
        unset($o);
    }
    $byOrg = array_values($byOrg);
    usort($byOrg, fn($a, $b) => ($b['gmv'] <=> $a['gmv']) ?: ($b['orders'] <=> $a['orders']));
    $byOrg = array_slice($byOrg, 0, 6);
    $orgIds = array_values(array_unique(array_merge(array_column($evs, 'organiser_id'), array_column($byOrg, 'id'))));
    $orgName = $orgIds ? array_column(rows('SELECT id, name FROM organisers WHERE id IN (' . placeholders($orgIds) . ')', $orgIds), 'name', 'id') : [];
    $topEvents = array_map(fn($r) => ['id' => $r['event_id'], 'title' => $r['title'], 'slug' => $r['slug'], 'organiser' => $orgName[$r['organiser_id']] ?? null,
        'gmv' => (int) $r['gmv'], 'orders' => (int) $r['orders'], 'tickets' => $tix[$r['event_id']] ?? 0], $evs);
    $topOrgs = array_map(fn($o) => ['id' => $o['id'], 'name' => $orgName[$o['id']] ?? null, 'gmv' => $o['gmv'], 'events' => $o['events'], 'orders' => $o['orders']], $byOrg);
    $upcoming = $int(rows("SELECT e.id, e.title, e.slug, e.starts_at, e.city, org.name AS organiser,
                                  COALESCE((SELECT SUM(tt.quantity_sold * tt.admits) FROM ticket_types tt WHERE tt.event_id = e.id),0) AS sold,
                                  COALESCE((SELECT SUM(tt.quantity_total * tt.admits) FROM ticket_types tt WHERE tt.event_id = e.id),0) AS capacity
                             FROM events e JOIN organisers org ON org.id = e.organiser_id
                            WHERE e.status = 'published' AND e.is_test = 0 AND e.starts_at >= ? AND e.starts_at < ? ORDER BY e.starts_at LIMIT 8", [now_iso(), iso_in(14 * 86400)]), ['sold', 'capacity']);
    $channels = [['label' => 'Online', 'gmv' => $ch['total'] - $ch['resale'] - $ch['retail'] - $ch['door']], ['label' => 'Box office at the door', 'gmv' => $ch['door']],
        ['label' => 'Retail partners', 'gmv' => $ch['retail']], ['label' => 'Resale', 'gmv' => $ch['resale']]];
    arsort($cityN); arsort($catN);
    $cities = []; foreach (array_slice($cityN, 0, 6, true) as $c => $n) $cities[] = ['city' => (string) $c, 'tickets' => $n];
    $categories = []; foreach (array_slice($catN, 0, 8, true) as $c => $n) $categories[] = ['category' => (string) $c, 'tickets' => $n];
    // CROSS JOIN keeps SQLite reading the newest bookings first and stopping at 8
    // (MySQL reads it as a plain join).
    $recent = $int(rows("SELECT o.reference, o.total_cents, o.paid_at, o.buyer_name, e.title AS event, e.slug
                           FROM orders o CROSS JOIN events e ON e.id = o.event_id WHERE $paid ORDER BY o.paid_at DESC LIMIT 8"), ['total_cents']);
    $money = [
        'heldForOrganisers' => -(int) val("SELECT COALESCE(SUM(amount_cents),0) FROM ledger_entries WHERE account LIKE 'organiser:%'"),
        'payoutsOpen' => (int) val("SELECT COALESCE(SUM(amount_cents),0) FROM payouts WHERE status IN ('requested','approved')"),
        'payoutsPaid' => (int) val("SELECT COALESCE(SUM(amount_cents),0) FROM payouts WHERE status = 'paid' AND paid_at >= ?", [$from]),
        'refundsOpen' => (int) val("SELECT COALESCE(SUM(amount_cents),0) FROM refunds WHERE status IN ('requested','manual_pending','processing')"),
    ];
    return ['days' => $days, 'from' => $fromDay, 'kpi' => $kpi, 'daily' => $daily, 'topEvents' => $topEvents, 'topOrganisers' => $topOrgs, 'upcoming' => $upcoming,
        'channels' => $channels, 'cities' => $cities, 'recent' => $recent, 'today' => ['gmv' => (int) $today['gmv'], 'orders' => (int) $today['orders'], 'visitors' => $site['today'], 'liveNow' => $site['liveNow']],
        'money' => $money, 'funnel' => $site['funnel'], 'heat' => $heat, 'categories' => $categories];
}
// Platform totals for the "tickets booked" social post: real counts, test
// events and test orders left out. The post rounds them down.
function adm_traction(): array
{
    $paid = 'o.status IN ' . REPORT_PAID . ' AND o.test = 0 AND e.is_test = 0';
    return [
        'tickets' => (int) val("SELECT count(*) FROM tickets t JOIN orders o ON o.id = t.order_id JOIN events e ON e.id = o.event_id WHERE $paid"),
        'events' => (int) val("SELECT count(*) FROM events WHERE is_test = 0 AND status IN ('published','completed')"),
        'organisers' => (int) val("SELECT count(*) FROM organisers WHERE is_test = 0 AND status = 'approved'"),
        'customers' => (int) val("SELECT count(*) FROM users WHERE account_type = 'customer' AND guest = 0 AND device_id IS NULL AND status <> 'deleted'"),
        'cities' => (int) val("SELECT count(DISTINCT e.city) FROM orders o JOIN events e ON e.id = o.event_id WHERE $paid AND e.city IS NOT NULL AND e.city <> ''"),
        'at' => now_iso(),
    ];
}
route('GET', '/api/admin/traction', function () {
    adm_any();
    return adm_traction();
});
route('GET', '/api/admin/overview', function () {
    adm_any();
    return adm_overview_page((int) (qs('days') ?: 30));
});
// On a big site, where working the Overview out takes 1 second or more, the
// page shows a copy that the background job keeps fresh (cron: every 5
// minutes for 7 and 30 days, every 30 minutes for 90 and 365), with the time
// it was made (asAt). A small site always gets live figures, as before.
const ADM_OVERVIEW_SLOW_MS = 1000;
const ADM_OVERVIEW_EVERY = [30 => 300, 7 => 300, 90 => 1800, 365 => 1800];
function adm_overview_page(int $days): array
{
    $days = in_array($days, [7, 30, 90, 365], true) ? $days : 30;
    $copy = tr_cache_read("admin-overview:$days");
    if ($copy) return $copy['v'] + ['asAt' => iso_at((float) $copy['at'])];
    $t = microtime(true);
    $v = adm_overview($days);
    if ((microtime(true) - $t) * 1000 >= ADM_OVERVIEW_SLOW_MS) tr_cache_write("admin-overview:$days", $v);
    return $v;
}
// The job (command line only, no time limit). The 30-day figures are worked
// out each time to see whether the site is big; the other periods only once
// it is. When working them out is quick again the copies are dropped.
function adm_overview_copies(): array
{
    $made = [];
    foreach (ADM_OVERVIEW_EVERY as $days => $every) {
        $key = "admin-overview:$days";
        $copy = tr_cache_read($key);
        if ($copy && $copy['at'] > time() - $every + 30) continue;
        if (!$copy && $days !== 30 && !tr_cache_read('admin-overview:30')) continue;
        $t = microtime(true);
        $v = adm_overview($days);
        $ms = (int) ((microtime(true) - $t) * 1000);
        if ($ms >= ADM_OVERVIEW_SLOW_MS) { tr_cache_write($key, $v); $made[$days] = $ms; }
        elseif ($copy) tr_cache_forget($key);
    }
    return $made;
}

route('GET', '/api/admin/dashboard', function () {
    adm_any();
    // Test events (Admin portal, Test event) and everything on them are left out:
    // their event, organiser, orders, and guests who booked nothing else.
    // All-time totals read every account and booking: on a big site (slower
    // than 0.3 s) they are kept for 2 minutes (tr_cache). The counts of things
    // waiting for someone below are always live.
    $totals = tr_cache('admin-dashboard-totals', 120, 300, function () {
        $users = row("SELECT count(*) AS total, COALESCE(SUM(CASE WHEN created_at > ? THEN 1 ELSE 0 END),0) AS new7 FROM users u WHERE status <> 'deleted' AND device_id IS NULL
                        AND NOT (guest = 1 AND EXISTS (SELECT 1 FROM orders o JOIN events e ON e.id = o.event_id WHERE o.user_id = u.id AND e.is_test = 1)
                                 AND NOT EXISTS (SELECT 1 FROM orders o JOIN events e ON e.id = o.event_id WHERE o.user_id = u.id AND e.is_test = 0))", [iso_in(-7 * 86400)]);
        $since = iso_in(-86400);
        $sales = row("SELECT COALESCE(SUM(CASE WHEN paid_at > ? THEN total_cents ELSE 0 END),0) AS gmv24, COALESCE(SUM(total_cents),0) AS gmv_all,
                             COALESCE(SUM(CASE WHEN paid_at > ? THEN 1 ELSE 0 END),0) AS orders24
                        FROM orders WHERE test = 0 AND status IN ('paid','partially_refunded','refunded','paid_unfulfilled')
                         AND event_id NOT IN (SELECT id FROM events WHERE is_test = 1)", [$since, $since]);
        return ['users' => array_map('intval', $users), 'sales' => array_map('intval', $sales),
            'test_orders' => (int) val("SELECT count(*) FROM orders WHERE test = 1 AND status <> 'cancelled'")];
    });
    $users = $totals['users'];
    $orgs = row("SELECT COALESCE(SUM(status = 'pending'),0) AS pending, COALESCE(SUM(status = 'approved'),0) AS approved FROM organisers WHERE is_test = 0");
    $events = row("SELECT COALESCE(SUM(status = 'pending_approval'),0) AS pending, COALESCE(SUM(status = 'published'),0) AS live,
                          COALESCE(SUM(cancellation_requested_at IS NOT NULL AND status <> 'cancelled'),0) AS cancel_requests,
                          (SELECT count(*) FROM event_change_requests WHERE status = 'pending') AS change_requests FROM events WHERE is_test = 0");
    $sales = $totals['sales'];
    $ops = [
        'refunds_pending' => (int) val("SELECT count(*) FROM refunds WHERE status IN ('requested','manual_pending')"),
        'refunds_failed' => (int) val("SELECT count(*) FROM refunds WHERE status = 'failed'"),
        'payouts_open' => (int) val("SELECT count(*) FROM payouts WHERE status IN ('requested','approved')"),
        'webhook_problems' => (int) val("SELECT count(*) FROM webhook_events WHERE status IN ('failed','rejected') AND received_at > ?", [iso_in(-7 * 86400)]),
        'recon_exceptions' => (int) val('SELECT count(*) FROM recon_items WHERE resolved = 0'),
        'support_open' => (int) val("SELECT count(*) FROM support_cases WHERE status IN ('open','in_progress') AND COALESCE(handled_by, '') <> 'organiser'"),
        'feedback_new' => (int) val("SELECT count(*) FROM feedback WHERE status = 'new' AND waiting = 0"),
        'poster_changes' => (int) val("SELECT count(*) FROM event_poster_changes WHERE status = 'new'"),
        'organiser_changes' => (int) val("SELECT count(*) FROM organiser_change_requests WHERE status = 'pending'"),
        'unfulfilled' => (int) val("SELECT count(*) FROM orders WHERE status = 'paid_unfulfilled'"),
        'messages_failed' => (int) val("SELECT count(*) FROM message_outbox WHERE status = 'failed'"),
        'stale_payments' => (int) val("SELECT count(*) FROM payments WHERE status = 'pending' AND created_at < ?", [iso_in(-3600)]),
        'payments_test' => pay_ready() && pay_test() ? 1 : 0,
        'test_orders' => $totals['test_orders'],
        'verification_pending' => (int) val("SELECT count(*) FROM verification_documents WHERE status = 'submitted'"),
        'promotions_social' => (int) val("SELECT count(*) FROM event_promotions WHERE status = 'active' AND social_status = 'requested'"),
    ];
    $ints = fn(array $r) => array_map('intval', $r);
    return ['users' => $ints($users), 'organisers' => $ints($orgs), 'events' => $ints($events), 'sales' => $ints($sales), 'ops' => $ops, 'ledger' => adm_ledger()];
});

// ---- organisers ----------------------------------------------------------------
// ?q= searches by ID (EV-…, ORG-…) or name. Returns the bind values for the
// query's search clause: [q, ref, (ref,) like, like].
function adm_find(bool $events = false): array
{
    $q = trim(mb_substr((string) qs('q', ''), 0, 80));
    if ($q === '') return $events ? [null, null, null, null, null] : [null, null, null, null];
    $ref = strtoupper($q);
    $like = '%' . like_escape(mb_strtolower($q)) . '%';
    return $events ? [$q, $ref, $ref, $like, $like] : [$q, $ref, $like, $like];
}

route('GET', '/api/admin/organisers', function () {
    adm_any();
    $status = qs('status') ?: null;
    $list = rows("SELECT o.id, o.ref, o.name, o.status, o.contact_email, o.contact_phone, o.created_at, o.bank_account_last4,
                         (SELECT count(*) FROM events WHERE organiser_id = o.id) AS events,
                         o.commission_bps,
                         (SELECT u.full_name FROM organiser_members m JOIN users u ON u.id = m.user_id WHERE m.organiser_id = o.id AND m.role = 'owner' LIMIT 1) AS owner_name
                    FROM organisers o WHERE o.is_test = 0 AND (? IS NULL OR o.status = ?) AND (? IS NULL OR o.ref = ? OR lower(o.name) LIKE ? ESCAPE '\\' OR lower(o.contact_email) LIKE ? ESCAPE '\\')
                   ORDER BY o.created_at DESC LIMIT 200", array_merge([$status, $status], adm_find()));
    // Verification at a glance: complete, waiting for review, or action needed.
    foreach ($list as &$o) {
        $o['verification'] = kyc_overall(kyc_state($o['id'])['items']);
        $o['verification_pending'] = (int) val("SELECT count(*) FROM verification_documents WHERE organiser_id = ? AND status = 'submitted'", [$o['id']]);
    }
    unset($o);
    return ['organisers' => $list];
});

route('POST', '/api/admin/organisers/:id/status', function ($a) {
    $u = adm_admin();
    $b = check(body(), ['status' => R::oneOf(['approved', 'rejected', 'suspended']), 'reason' => R::str(['optional' => true, 'max' => 400])]);
    return ['organiser' => adm_organiser_status($u, $a['id'], $b)];
});
// Approve, decline or suspend an organiser (also used by the AI Copilot, lib/copilot.php,
// once an admin approves its card): the owner is emailed as before.
function adm_organiser_status(array $u, string $id, array $b): array
{
    $org = tx(function () use ($b, $u, $id) {
        $approved = $b['status'] === 'approved';
        if (!affected('UPDATE organisers SET status = ?, approved_at = CASE WHEN ? THEN ? ELSE approved_at END, approved_by = CASE WHEN ? THEN ? ELSE approved_by END WHERE id = ?',
            [$b['status'], $approved ? 1 : 0, now_iso(), $approved ? 1 : 0, $u['id'], $id])) throw not_found('Organiser not found.');
        if ($b['status'] === 'suspended') {
            q("UPDATE events SET status = 'suspended', status_reason = 'organiser suspended' WHERE organiser_id = ? AND status = 'published'", [$id]);
        }
        // A rejected application ends the relationship: the keeping period for
        // its verification documents starts now. Approving again reopens it.
        if ($b['status'] === 'rejected') kyc_profile_save($id, ['closed_at' => now_iso()]);
        if ($approved && val('SELECT closed_at FROM organiser_verification WHERE organiser_id = ?', [$id])) kyc_profile_save($id, ['closed_at' => null]);
        if ($approved || $b['status'] === 'rejected') {
            $w = row("SELECT o.name, o.contact_email, u.id AS user_id, u.full_name, u.email FROM organisers o
                        LEFT JOIN organiser_members m ON m.organiser_id = o.id AND m.role = 'owner' LEFT JOIN users u ON u.id = m.user_id
                       WHERE o.id = ? ORDER BY m.created_at LIMIT 1", [$id]);
            if ($w) {
                outbox_enqueue(['to' => $w['email'] ?: $w['contact_email'], 'userId' => $w['user_id']]
                    + ($approved ? tpl('organiserApproved', ['name' => $w['full_name'], 'organiser' => $w['name']])
                                 : tpl('organiserRejected', ['name' => $w['full_name'], 'organiser' => $w['name'], 'reason' => $b['reason'] ?? null])));
            }
        }
        return row('SELECT id, status FROM organisers WHERE id = ?', [$id]);
    });
    audit("organiser.{$b['status']}", ['actor' => $u, 'entityType' => 'organiser', 'entityId' => $id, 'organiserId' => $id, 'details' => ['reason' => $b['reason'] ?? null]]);
    return $org;
}

// Negotiated commission for one organiser (null = platform default).
route('POST', '/api/admin/organisers/:id/commission', function ($a) {
    $u = adm_admin();
    $b = check(body(), ['commissionBps' => R::int(['optional' => true, 'min' => 0, 'max' => 5000])]);
    $bps = $b['commissionBps'] ?? null;
    if (!affected('UPDATE organisers SET commission_bps = ? WHERE id = ?', [$bps, $a['id']])) throw not_found('Organiser not found.');
    audit('organiser.commission_set', ['actor' => $u, 'entityType' => 'organiser', 'entityId' => $a['id'], 'organiserId' => $a['id'], 'details' => ['commissionBps' => $bps ?? 'default']]);
    return ['organiser' => row('SELECT id, commission_bps FROM organisers WHERE id = ?', [$a['id']])];
});

// ---- events ----------------------------------------------------------------------
route('GET', '/api/admin/events', function () {
    adm_any();
    $status = qs('status') ?: null;
    $featured = qs('featured') === '1' ? 1 : 0;
    $list = rows("SELECT e.id, e.ref, e.title, e.slug, e.status, e.starts_at, e.city, e.capacity, e.featured, e.is_private, e.cashless_enabled, e.cancellation_requested_at, e.cancellation_reason, e.status_reason,
                         o.name AS organiser_name, o.id AS organiser_id, o.ref AS organiser_ref,
                         (SELECT COALESCE(SUM(quantity_sold),0) FROM ticket_types WHERE event_id = e.id) AS sold
                    FROM events e JOIN organisers o ON o.id = e.organiser_id
                   WHERE e.is_test = 0 AND (? IS NULL OR e.status = ? OR (? = 'cancel_requests' AND e.cancellation_requested_at IS NOT NULL AND e.status <> 'cancelled')) AND (? = 0 OR e.featured = 1)
                     AND (? IS NULL OR e.ref = ? OR o.ref = ? OR lower(e.title) LIKE ? ESCAPE '\\' OR lower(o.name) LIKE ? ESCAPE '\\')
                   ORDER BY e.starts_at DESC LIMIT 300", array_merge([$status, $status, $status, $featured], adm_find(true)));
    foreach ($list as &$e) $e['sold'] = (int) $e['sold'];
    return ['events' => $list];
});

route('GET', '/api/admin/event-change-requests', function () {
    adm_admin();
    $status = qs('status') ?: 'pending';
    if (!in_array($status, ['pending', 'all', 'reviewed'], true)) throw bad('Choose pending, reviewed or all.');
    $list = rows("SELECT r.*, e.title AS event_title, e.slug AS event_slug, e.status AS event_status, e.starts_at, e.ends_at, e.venue_name, e.address, e.city, e.province,
                         o.id AS organiser_id, o.name AS organiser_name, u.full_name AS requester_name, u.email AS requester_email,
                         COALESCE((SELECT SUM((tt.quantity_sold + tt.quantity_held) * tt.admits) FROM ticket_types tt WHERE tt.event_id = e.id),0) AS tickets_committed,
                         (SELECT count(DISTINCT t.owner_user_id) FROM tickets t WHERE t.event_id = e.id AND t.status IN ('valid','used')) AS ticket_holders,
                         (SELECT count(*) FROM orders od WHERE od.event_id = e.id AND od.status = 'pending_payment') AS pending_orders,
                         (SELECT count(*) FROM refunds rf JOIN orders od ON od.id = rf.order_id WHERE od.event_id = e.id AND rf.status IN ('requested','processing','manual_pending')) AS open_refunds
                    FROM event_change_requests r JOIN events e ON e.id = r.event_id JOIN organisers o ON o.id = r.organiser_id JOIN users u ON u.id = r.requested_by
                   WHERE (? = 'all' OR (? = 'pending' AND r.status = 'pending') OR (? = 'reviewed' AND r.status <> 'pending'))
                   ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, r.created_at DESC LIMIT 300", [$status, $status, $status]);
    foreach ($list as &$r) {
        $r['changes'] = json_decode($r['changes_json'], true) ?: [];
        $r['before'] = json_decode($r['before_json'], true) ?: [];
        $r['review_checks'] = $r['review_checks_json'] ? (json_decode($r['review_checks_json'], true) ?: []) : [];
        foreach (['tickets_committed', 'ticket_holders', 'pending_orders', 'open_refunds'] as $key) $r[$key] = (int) $r[$key];
        unset($r['changes_json'], $r['before_json'], $r['review_checks_json']);
    }
    unset($r);
    return ['requests' => $list];
});

// ---- organiser detail changes (routes/organiser.php) ----
// Admins and support see and decide them; the live details change only on approval.
route('GET', '/api/admin/organiser-changes', function () {
    adm_admin_or_support();
    $status = qs('status') ?: 'pending';
    if (!in_array($status, ['pending', 'reviewed', 'all'], true)) throw bad('Choose pending, reviewed or all.');
    $list = rows("SELECT r.id, r.organiser_id, r.status, r.changes_json, r.before_json, r.review_note, r.created_at, r.updated_at, r.reviewed_at,
                         o.name AS organiser_name, o.ref AS organiser_ref, o.status AS organiser_status, o.contact_email, o.logo_upload_id,
                         u.full_name AS requester_name, u.email AS requester_email, rv.full_name AS reviewer_name
                    FROM organiser_change_requests r JOIN organisers o ON o.id = r.organiser_id JOIN users u ON u.id = r.requested_by LEFT JOIN users rv ON rv.id = r.reviewed_by
                   WHERE (? = 'all' AND r.status <> 'withdrawn') OR (? = 'pending' AND r.status = 'pending') OR (? = 'reviewed' AND r.status IN ('approved','rejected'))
                   ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, r.updated_at DESC LIMIT 300", [$status, $status, $status]);
    $back = array_flip(ORG_DETAIL_FIELDS);
    $named = fn($j) => $j ? array_combine(array_map(fn($k) => $back[$k] ?? $k, array_keys($j)), array_values($j)) : [];
    foreach ($list as &$r) {
        $r['changes'] = $named(json_decode((string) $r['changes_json'], true) ?: []);
        $r['before'] = $named(json_decode((string) $r['before_json'], true) ?: []);
        unset($r['changes_json'], $r['before_json']);
    }
    unset($r);
    return ['requests' => $list, 'pending' => (int) val("SELECT count(*) FROM organiser_change_requests WHERE status = 'pending'")];
});
route('POST', '/api/admin/organiser-changes/:id/review', function ($a) {
    $u = adm_admin_or_support();
    limit('orgchangereview', 120, 3600, $u['id']);
    $b = check(body(), ['decision' => R::oneOf(['approve', 'reject']), 'note' => R::text(['optional' => true, 'max' => 1000]), 'seen' => R::str(['min' => 10, 'max' => 40])]);
    return adm_org_change_review($u, $a['id'], $b);
});
// Approve or reject an organiser's details change (also used by Autopilot, lib/autopilot.php).
function adm_org_change_review(array $u, string $id, array $b): array
{
    $a = ['id' => $id];
    $note = trim((string) ($b['note'] ?? ''));
    if ($b['decision'] === 'reject' && mb_strlen($note) < 5) throw invalid(['note' => 'Tell the organiser why, so they can send it again.']);
    $now = now_iso();
    [$r, $o, $changes] = tx(function () use ($a, $b, $u, $note, $now) {
        $r = row('SELECT * FROM organiser_change_requests WHERE id = ?', [$a['id']]);
        if (!$r) throw not_found('Request not found.');
        if ($r['status'] !== 'pending') throw conflict('This request was already decided or withdrawn.', 'details_change_decided');
        // The organiser may edit a waiting request; decide only what was on screen.
        if ($b['seen'] !== $r['updated_at']) throw conflict('The organiser changed this request after you opened it. Look at it again.', 'details_change_stale');
        $o = row('SELECT * FROM organisers WHERE id = ?', [$r['organiser_id']]);
        $changes = json_decode((string) $r['changes_json'], true);
        $before = json_decode((string) $r['before_json'], true);
        if (!is_array($changes) || !is_array($before) || !$changes || array_diff_key($changes, array_flip(ORG_DETAIL_FIELDS))) throw conflict('The saved request is not valid. Ask the organiser to send it again.', 'invalid_details_change');
        if ($b['decision'] === 'approve') {
            foreach ($before as $col => $v) if ((string) ($o[$col] ?? '') !== (string) ($v ?? '')) throw conflict("The organiser's details changed after this request was sent. Reject it and ask them to send it again.", 'details_change_stale');
            if (!empty($changes['logo_upload_id'])) org_assert_upload($o['id'], (string) $changes['logo_upload_id']);
            $set = implode(', ', array_map(fn($c) => "$c = ?", array_keys($changes)));
            q("UPDATE organisers SET $set WHERE id = ?", [...array_values($changes), $o['id']]);
        }
        if (!affected("UPDATE organiser_change_requests SET status = ?, pending_key = NULL, review_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ? AND status = 'pending'",
            [$b['decision'] === 'approve' ? 'approved' : 'rejected', $note !== '' ? $note : null, $u['id'], $now, $now, $r['id']])) throw conflict('This request was already decided.', 'details_change_decided');
        audit($b['decision'] === 'approve' ? 'organiser.details_change_approved' : 'organiser.details_change_rejected', ['actor' => $u, 'entityType' => 'organiser', 'entityId' => $o['id'], 'organiserId' => $o['id'],
            'details' => ['requestId' => $r['id'], 'fields' => array_map(fn($c) => array_flip(ORG_DETAIL_FIELDS)[$c], array_keys($changes))]]);
        return [$r, $o, $changes];
    });
    // Tell the organiser: the contact email in use after the decision, and the
    // old one too when the contact email itself changed.
    $approved = $b['decision'] === 'approve';
    $to = array_values(array_unique(array_filter([$approved && isset($changes['contact_email']) ? $changes['contact_email'] : $o['contact_email'], $approved && isset($changes['contact_email']) ? $o['contact_email'] : null])));
    $fields = array_map(fn($c) => ORG_DETAIL_LABELS[array_flip(ORG_DETAIL_FIELDS)[$c]] ?? $c, array_keys($changes));
    foreach ($to as $email) outbox_enqueue(['to' => $email] + tpl('organiserDetailsReviewed', ['organiser' => $approved && isset($changes['name']) ? $changes['name'] : $o['name'], 'approved' => $approved, 'note' => $note, 'fields' => $fields]));
    return ['ok' => true, 'status' => $approved ? 'approved' : 'rejected'];
}

route('POST', '/api/admin/event-change-requests/:id/review', function ($a) {
    $u = adm_admin();
    $b = check(body(), [
        'action' => R::oneOf(['approve', 'reject']),
        'reviewNote' => R::str(['min' => 10, 'max' => 1500]),
        'checks' => R::obj([
            'eventDetailsVerified' => R::bool(), 'inventoryAndOrdersChecked' => R::bool(),
            'attendeeImpactReviewed' => R::bool(), 'complianceAndOperationsChecked' => R::bool(),
        ]),
    ]);
    return adm_change_review($u, $a['id'], $b);
});
// Approve or reject an organiser's change request on a live event, with the four
// review checks (also used by the AI Copilot: the admin ticks the same checks on its card).
function adm_change_review(array $u, string $id, array $b): array
{
    $a = ['id' => $id];
    if ($b['action'] === 'approve' && in_array(false, $b['checks'], true)) throw bad('Complete every review check before approving the changes.', ['checks' => 'All checks are required.']);
    $result = tx(function () use ($a, $b, $u) {
        $request = row("SELECT * FROM event_change_requests WHERE id = ?", [$a['id']]);
        if (!$request) throw not_found('Change request not found.');
        if ($request['status'] !== 'pending') throw conflict('This change request has already been reviewed or withdrawn.', 'bad_transition');
        $event = row('SELECT * FROM events WHERE id = ? AND organiser_id = ?', [$request['event_id'], $request['organiser_id']]);
        if (!$event) throw not_found('Event not found.');
        if (!in_array($event['status'], ['published', 'suspended'], true)) throw conflict('This event is no longer live or suspended. Review its current status before changing it.', 'event_state_changed');
        $changes = json_decode($request['changes_json'], true);
        $before = json_decode($request['before_json'], true);
        // "ticketType" is null when only event details change, so check the keys exist rather than isset().
        if (!is_array($changes) || !is_array($before) || !array_key_exists('event', $changes) || !array_key_exists('ticketType', $changes)) throw conflict('The saved request is incomplete and cannot be applied.', 'invalid_change_request');
        $eventChanges = [];
        $ticketChange = null;
        $reviewedEvent = $event;
        $material = [];
        $noticeCount = 0;
        if ($b['action'] === 'approve') {
            $eventChanges = org_event_change_revalidate($changes['event'], $event);
            foreach (($before['event'] ?? []) as $key => $value) {
                if (!isset(ORG_EVENT_COLS[$key]) || !array_key_exists($key, $eventChanges)) throw conflict('The saved event proposal is not valid. Ask the organiser to submit it again.', 'invalid_change_request');
                $current = org_event_db_value($key, $event[ORG_EVENT_COLS[$key]]);
                if ((string) ($current ?? '') !== (string) ($value ?? '')) throw conflict('The live event changed after this request was sent. Ask the organiser to withdraw it and submit the current details again.', 'change_request_stale');
            }
            $check = org_event_change_assert($event, $eventChanges, true);
            $material = $check['materialFields'];
            $reviewedEvent = $event;
            foreach ($eventChanges as $key => $value) $reviewedEvent[ORG_EVENT_COLS[$key]] = org_event_db_value($key, $value);
            if (isset($changes['ticketType']) && is_array($changes['ticketType'])) {
                $ticketStored = $changes['ticketType'];
                $ticketId = $ticketStored['id'] ?? null;
                if (array_diff(array_keys($ticketStored), ['id', 'changes']) || !isset($ticketStored['changes']) || !is_array($ticketStored['changes'])) throw conflict('The saved ticket proposal is not valid.', 'invalid_change_request');
                $ticketFields = org_ticket_change_fields($ticketStored['changes'], $ticketId);
                $currentTicket = $ticketId ? row('SELECT * FROM ticket_types WHERE id = ? AND event_id = ?', [$ticketId, $event['id']]) : null;
                if ($ticketId && !$currentTicket) throw conflict('The ticket type no longer exists. Ask the organiser to submit a new request.', 'change_request_stale');
                if ($currentTicket) {
                    foreach (($before['ticketType']['fields'] ?? []) as $key => $value) {
                        if (!isset(ORG_TT_COLS[$key]) || !array_key_exists($key, $ticketFields) || (string) ($currentTicket[ORG_TT_COLS[$key]] ?? '') !== (string) ($value ?? '')) throw conflict('The ticket type changed after this request was sent. Ask the organiser to submit the current details again.', 'change_request_stale');
                    }
                } elseif (!empty($before['ticketType'])) throw conflict('The saved ticket proposal is inconsistent.', 'invalid_change_request');
                org_ticket_change_assert($reviewedEvent, $ticketFields, $currentTicket);
                $ticketChange = ['id' => $ticketId, 'changes' => $ticketFields, 'current' => $currentTicket];
            } elseif (!empty($before['ticketType'])) throw conflict('The saved ticket proposal is inconsistent.', 'invalid_change_request');
            if ($material && (int) val("SELECT count(*) FROM orders WHERE event_id = ? AND status = 'pending_payment'", [$event['id']]) > 0) {
                throw conflict('Resolve pending checkouts before approving a date, time or venue change. This prevents a buyer checking out against stale event details.', 'pending_checkouts');
            }
            if ($eventChanges) {
                $sets = [];
                $params = [];
                foreach ($eventChanges as $key => $value) { $sets[] = ORG_EVENT_COLS[$key] . ' = ?'; $params[] = org_event_db_value($key, $value); }
                $sets[] = 'updated_at = ?'; $params[] = now_iso(); $params[] = $event['id'];
                q('UPDATE events SET ' . implode(', ', $sets) . ' WHERE id = ?', $params);
            }
            if ($ticketChange) {
                if ($ticketChange['id']) {
                    $sets = [];
                    $params = [];
                    foreach ($ticketChange['changes'] as $key => $value) { $sets[] = ORG_TT_COLS[$key] . ' = ?'; $params[] = $value; }
                    $params[] = $ticketChange['id'];
                    q('UPDATE ticket_types SET ' . implode(', ', $sets) . ' WHERE id = ? AND event_id = ?', [...$params, $event['id']]);
                } else {
                    $ticketRow = ['id' => uuid(), 'event_id' => $event['id'], 'created_at' => now_iso()];
                    foreach ($ticketChange['changes'] as $key => $value) $ticketRow[ORG_TT_COLS[$key]] = $value;
                    $ticketRow['kind'] ??= 'general';
                    $ticketRow['admits'] ??= TICKET_KINDS[$ticketRow['kind']]['admits'] ?? 1;
                    insert('ticket_types', $ticketRow);
                }
            }
            if ($material) {
                $newEvent = row('SELECT * FROM events WHERE id = ?', [$event['id']]);
                $url = base_url() . "/events/{$newEvent['slug']}";
                foreach (rows("SELECT DISTINCT u.id, u.email, u.full_name FROM tickets t JOIN users u ON u.id = t.owner_user_id WHERE t.event_id = ? AND t.status IN ('valid','used') AND u.status = 'active'", [$event['id']]) as $holder) {
                    if (outbox_enqueue(['to' => $holder['email'], 'userId' => $holder['id']] + tpl('eventDetailsUpdated', ['name' => $holder['full_name'], 'event' => $newEvent, 'eventUrl' => $url]))) $noticeCount++;
                }
            }
        }
        $now = now_iso();
        q("UPDATE event_change_requests SET status = ?, review_note = ?, review_checks_json = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ? AND status = 'pending'",
            [$b['action'] === 'approve' ? 'approved' : 'rejected', $b['reviewNote'], json_encode_out($b['checks']), $u['id'], $now, $now, $request['id']]);
        $requester = row('SELECT id, email, full_name FROM users WHERE id = ?', [$request['requested_by']]);
        if ($requester && $requester['email']) outbox_enqueue(['to' => $requester['email'], 'userId' => $requester['id']] + tpl('eventChangeReviewed', ['name' => $requester['full_name'], 'event' => $reviewedEvent, 'approved' => $b['action'] === 'approve', 'note' => $b['reviewNote']]));
        audit('event.change_' . ($b['action'] === 'approve' ? 'approved' : 'rejected'), ['actor' => $u, 'entityType' => 'event', 'entityId' => $event['id'], 'organiserId' => $event['organiser_id'], 'details' => ['requestId' => $request['id'], 'note' => $b['reviewNote'], 'checks' => $b['checks'], 'eventFields' => array_keys($eventChanges), 'ticketTypeId' => $ticketChange['id'] ?? null, 'ticketFields' => array_keys($ticketChange['changes'] ?? []), 'attendeeNoticesQueued' => $noticeCount]]);
        return ['event' => $event, 'material' => $material, 'noticeCount' => $noticeCount, 'approved' => $b['action'] === 'approve', 'resaleWasEnabled' => (int) $event['resale_enabled'] === 1 && array_key_exists('resaleEnabled', $eventChanges) && !$eventChanges['resaleEnabled']];
    });
    if ($result['approved']) {
        if (function_exists('kyc_recheck_live_event')) kyc_recheck_live_event($result['event']['id']);
        if ($result['resaleWasEnabled']) resale_close_event($u, $result['event']['id'], 'resale_off');
    }
    return ['ok' => true, 'status' => $b['action'] === 'approve' ? 'approved' : 'rejected', 'attendeeNoticeSent' => $result['noticeCount'] > 0, 'attendeeNoticesQueued' => $result['noticeCount']];
}

// Platform admins may create or disable event-bound promo codes and vouchers.
// Finance/support roles can view the standard event tools, but cannot change
// checkout prices or discounts.
route('GET', '/api/admin/promo-codes', function () {
    adm_admin();
    $eventId = qs('eventId') ?: null;
    return ['promoCodes' => rows("SELECT p.*, e.title AS event_title, e.ref AS event_ref, e.status AS event_status, o.name AS organiser_name
        FROM promo_codes p JOIN events e ON e.id = p.event_id JOIN organisers o ON o.id = e.organiser_id
        WHERE (? IS NULL OR p.event_id = ?) ORDER BY p.created_at DESC LIMIT 500", [$eventId, $eventId])];
});
route('POST', '/api/admin/promo-codes', function () {
    $u = adm_admin();
    $b = check(body(), ['eventId' => R::uuid()] + promo_code_shape());
    $event = row('SELECT * FROM events WHERE id = ?', [$b['eventId']]);
    if (!$event) throw not_found('Event not found.');
    unset($b['eventId']);
    return json_out(['promoCode' => promo_code_create($event, $u, $b)], 201);
});
route('PATCH', '/api/admin/promo-codes/:id', function ($a) {
    $u = adm_admin();
    $b = check(body(), ['active' => R::bool()]);
    if (affected('UPDATE promo_codes SET active = ? WHERE id = ?', [$b['active'], $a['id']]) === 0) throw not_found('Promo code not found.');
    $p = row('SELECT id, event_id, code, active FROM promo_codes WHERE id = ?', [$a['id']]);
    audit('promo.status_changed', ['actor' => $u, 'entityType' => 'promo_code', 'entityId' => $p['id'], 'details' => ['active' => (bool) $p['active']]]);
    return ['promoCode' => $p];
});

route('POST', '/api/admin/events/:id/status', function ($a) {
    $u = adm_admin();
    $b = check(body(), ['action' => R::oneOf(['publish', 'reject', 'suspend', 'reinstate', 'feature', 'unfeature']), 'reason' => R::str(['optional' => true, 'max' => 400])]);
    adm_event_status($u, $a['id'], $b);
    return ['ok' => true];
});
// Publish, send back, suspend, reinstate or feature an event (also used by the
// AI Copilot once an admin approves its card). Publishing still needs FICA.
function adm_event_status(array $u, string $id, array $b): void
{
    $reason = $b['reason'] ?? null;
    $ev = row('SELECT * FROM events WHERE id = ?', [$id]);
    if (!$ev) throw not_found('Event not found.');
    if ($b['action'] === 'feature' && $ev['status'] !== 'published') throw conflict('Only published events can be featured.', 'event_not_published');
    if ($b['action'] === 'feature' && (int) $ev['is_private'] === 1) throw conflict('This event is private: the organiser chose to share it only by its link, so it cannot be featured.', 'event_private');
    if ($b['action'] === 'feature' && !(int) $ev['featured'] && (int) val("SELECT count(*) FROM events WHERE featured = 1 AND status = 'published' AND ends_at > ?", [now_iso()]) >= 6) throw conflict('The featured rail is full. Unfeature an event before adding another.', 'featured_limit');
    $t = [
        'publish' => [['pending_approval'], 'published'], 'reject' => [['pending_approval'], 'draft'],
        'suspend' => [['published'], 'suspended'], 'reinstate' => [['suspended'], 'published'],
    ][$b['action']] ?? null;
    if ($t) {
        if (!in_array($ev['status'], $t[0], true)) throw conflict("Cannot {$b['action']} an event that is {$ev['status']}.", 'bad_transition');
        if ($b['action'] !== 'publish' && $b['action'] !== 'reinstate' && !$reason) throw bad('Give a reason.', ['reason' => 'Required.']);
        // FICA: nothing goes on sale until the organiser's verification (and
        // this event's required permits) have been approved.
        if ($b['action'] === 'publish') kyc_require_for_event($ev, 'approved');
        tx(function () use ($ev, $t, $reason, $b) {
            $now = now_iso();
            q("UPDATE events SET status = ?, status_reason = ?, published_at = CASE WHEN ? = 'published' THEN COALESCE(published_at, ?) ELSE published_at END, updated_at = ? WHERE id = ?",
                [$t[1], $reason, $t[1], $now, $now, $ev['id']]);
            if ($b['action'] === 'publish' || $b['action'] === 'reject') {
                $who = $ev['created_by'] ? row('SELECT id, full_name, email FROM users WHERE id = ?', [$ev['created_by']]) : null;
                $who ??= row("SELECT u.id, u.full_name, u.email FROM organiser_members m JOIN users u ON u.id = m.user_id WHERE m.organiser_id = ? AND m.role = 'owner' LIMIT 1", [$ev['organiser_id']]);
                if ($who) {
                    outbox_enqueue(['to' => $who['email'], 'userId' => $who['id']]
                        + ($b['action'] === 'publish' ? tpl('eventPublished', ['name' => $who['full_name'], 'event' => $ev, 'eventUrl' => base_url() . "/events/{$ev['slug']}"])
                                                      : tpl('eventChangesRequested', ['name' => $who['full_name'], 'event' => $ev, 'reason' => $reason])));
                }
            }
        });
    } else {
        q('UPDATE events SET featured = ? WHERE id = ?', [$b['action'] === 'feature' ? 1 : 0, $ev['id']]);
    }
    audit("event.{$b['action']}", ['actor' => $u, 'entityType' => 'event', 'entityId' => $ev['id'], 'organiserId' => $ev['organiser_id'], 'details' => ['reason' => $reason]]);
}

// Cancelling an event stops sales. Every paid order gets a full refund raised
// for finance; an order that already has a refund on its way is listed, and
// the rest of it is raised once that refund is settled. Orders still waiting
// for payment are cancelled (a payment that still arrives is refunded in
// full), resale listings close, holders are emailed and free tickets revoked.
route('POST', '/api/admin/events/:id/cancel', function ($a) {
    $u = adm_admin();
    $b = check(body(), ['reason' => R::str(['min' => 5, 'max' => 400])]);
    return tx(function () use ($u, $a, $b) {
        $ev = row('SELECT * FROM events WHERE id = ?', [$a['id']]);
        if (!$ev) throw not_found('Event not found.');
        if ($ev['status'] === 'cancelled') throw conflict('Already cancelled.', 'bad_transition');
        $now = now_iso();
        q("UPDATE events SET status = 'cancelled', status_reason = ?, updated_at = ? WHERE id = ?", [$b['reason'], $now, $ev['id']]);
        // Every paid order gets a full refund, booking fee included, for finance to approve.
        $raised = 0;
        $skipped = [];
        foreach (rows("SELECT * FROM orders WHERE event_id = ? AND status IN ('paid','partially_refunded') AND total_cents > refunded_cents", [$ev['id']]) as $o) {
            try { refund_create($o, $u, [], true, 'event_cancelled', 'Event cancelled: ' . $b['reason']); $raised++; }
            catch (AppError $e) {
                if ($e->errCode === 'order_not_refundable') continue; // nothing left to refund
                $skipped[] = ['reference' => $o['reference'], 'reason' => $e->errCode === 'refund_in_progress'
                    ? 'A refund for this order is already on its way. The rest is raised for refund once that one is settled.' : $e->getMessage()];
            }
        }
        // Unpaid orders: cancelled, and their places let go.
        $unpaid = 0;
        foreach (rows("SELECT * FROM orders WHERE event_id = ? AND status = 'pending_payment'", [$ev['id']]) as $o) {
            release_holds($o);
            q("UPDATE orders SET status = 'cancelled', updated_at = ? WHERE id = ?", [$now, $o['id']]);
            $unpaid++;
        }
        resale_close_event($u, $ev['id'], 'event_cancelled');
        $holders = rows("SELECT DISTINCT u.id, u.email, u.full_name, MAX(t.price_cents) AS paid FROM tickets t JOIN users u ON u.id = t.owner_user_id
                          WHERE t.event_id = ? AND t.status IN ('valid','refunded') GROUP BY u.id", [$ev['id']]);
        foreach ($holders as $h) {
            outbox_enqueue(['to' => $h['email'], 'userId' => $h['id']] + tpl('eventCancelled', ['name' => $h['full_name'], 'event' => $ev, 'reason' => $b['reason'], 'paid' => (int) $h['paid'] > 0]));
        }
        q("UPDATE tickets SET status = 'revoked', revoked_reason = 'event cancelled', updated_at = ? WHERE event_id = ? AND status = 'valid' AND price_cents = 0", [$now, $ev['id']]);
        audit('event.cancelled', ['actor' => $u, 'entityType' => 'event', 'entityId' => $ev['id'], 'organiserId' => $ev['organiser_id'], 'details' => ['reason' => $b['reason'], 'refundsRaised' => $raised, 'skipped' => array_column($skipped, 'reference'), 'unpaidCancelled' => $unpaid]]);
        return ['refundsRaised' => $raised, 'skipped' => $skipped, 'unpaidCancelled' => $unpaid];
    });
});

// ---- users -----------------------------------------------------------------------
// The platform owner: the first administrator. Only they act on their own account.
function adm_owner_id(): string { return (string) val("SELECT value FROM meta WHERE key = 'owner_user_id'"); }
function adm_guard_owner(array $actor, string $targetId): void
{
    if ($targetId === adm_owner_id() && $actor['id'] !== $targetId) throw forbidden('That is the platform owner. Only the owner can change their own account.');
}
// Customers and organisers. TicketRoom staff are managed under Staff & roles.
route('GET', '/api/admin/users', function () {
    adm_admin_or_support();
    $s = adm_search('q');
    $type = (string) qs('type', '');
    if (!in_array($type, ['', 'customer', 'organiser', 'deleted'], true)) $type = '';
    $deleted = $type === 'deleted' ? 1 : 0;
    if ($deleted) $type = '';
    $sel = "SELECT u.id, u.email, u.full_name, u.phone, u.status, u.account_type, u.guest, u.created_at, u.email_verified_at,
                   (SELECT group_concat(o.name, ', ') FROM organiser_members m JOIN organisers o ON o.id = m.organiser_id WHERE m.user_id = u.id) AS organisations
              FROM users u
             WHERE u.account_type <> 'staff' AND u.device_id IS NULL AND (? = '' OR u.account_type = ?) AND (u.status = 'deleted') = (? = 1)";
    // The totals read every account: kept for 2 minutes on a big site (tr_cache).
    $counts = tr_cache('admin-user-counts', 120, 300, function () {
        $counts = [];
        foreach (rows("SELECT account_type, count(*) AS n FROM users WHERE account_type <> 'staff' AND device_id IS NULL AND status <> 'deleted' GROUP BY account_type") as $r) $counts[$r['account_type']] = (int) $r['n'];
        $counts['deleted'] = (int) val("SELECT count(*) FROM users WHERE account_type <> 'staff' AND status = 'deleted'");
        return $counts;
    });
    // Lower case as each database's lower() does it (SQLite: A to Z only).
    $t = db_is_mysql() ? mb_strtolower(trim($s)) : strtolower(trim($s));
    $p = [$type, $type, $deleted];
    $note = null;
    $like = "%$t%";
    if ($t === '') $list = rows("$sel ORDER BY u.created_at DESC LIMIT 100", $p);
    elseif (filter_var($t, FILTER_VALIDATE_EMAIL)) $list = rows("$sel AND lower(u.email) = ? ORDER BY u.created_at DESC LIMIT 100", [...$p, $t]);
    else $list = [];
    if (!$list && $t !== '') {
        // By index (quick with millions of accounts): the start of the email,
        // the name, the surname, or the mobile number.
        $my = db_is_mysql();
        $by = [['lower(u.email)', $t], [$my ? 'u.full_name_lc' : 'lower(u.full_name)', $t], [$my ? 'u.g_users_surname_lc_idx_0' : "lower(substr(u.full_name, instr(u.full_name, ' ') + 1))", $t]];
        $digits = preg_replace('/\D/', '', $t);
        if (strlen($digits) >= 3 && preg_match('/^[\d\s()+-]+$/', $t)) $by[] = ['u.phone', '+27' . preg_replace('/^(?:27|0)/', '', $digits)];
        $seen = [];
        foreach ($by as [$col, $from]) foreach (rows("$sel AND $col >= ? AND $col < ? ORDER BY $col LIMIT 100", [...$p, $from, $from . "\u{10FFFF}"]) as $r) $seen[$r['id']] ??= $r;
        // Part of a word (the middle of a name or email) reads every account:
        // done as well on a small site, skipped with hundreds of thousands.
        if (array_sum($counts) <= 200000) {
            foreach (rows("$sel AND (lower(u.email) LIKE ? OR lower(u.full_name) LIKE ? OR lower(COALESCE(u.phone,'')) LIKE ?) ORDER BY u.created_at DESC LIMIT 100", [...$p, $like, $like, $like]) as $r) $seen[$r['id']] ??= $r;
        } elseif (!$seen) $note = 'Nobody has a name, surname, email or mobile number starting with that. Try the start of a word, or the whole email address.';
        $list = array_values($seen);
        usort($list, fn($a, $b) => strcmp((string) $b['created_at'], (string) $a['created_at']));
        $list = array_slice($list, 0, 100);
    }
    return ['users' => $list, 'counts' => $counts, 'note' => $note];
});

route('GET', '/api/admin/users/:id', function ($a) {
    adm_admin_or_support();
    $user = row("SELECT id, email, full_name, phone, status, account_type, guest, created_at, email_verified_at FROM users WHERE id = ? AND account_type <> 'staff'", [$a['id']]);
    if (!$user) throw not_found('User not found.');
    $user['has_pin'] = (bool) val('SELECT spending_pin_hash IS NOT NULL FROM users WHERE id = ?', [$a['id']]);
    return [
        'user' => $user,
        'organisations' => rows('SELECT o.id, o.name, o.ref, o.status, m.role FROM organiser_members m JOIN organisers o ON o.id = m.organiser_id WHERE m.user_id = ? ORDER BY o.name', [$a['id']]),
        'orders' => rows('SELECT o.id, o.reference, o.status, o.total_cents, o.created_at, e.title FROM orders o JOIN events e ON e.id = o.event_id WHERE o.user_id = ? ORDER BY o.created_at DESC LIMIT 50', [$a['id']]),
        'tickets' => rows('SELECT t.id, t.code, t.status, e.title, t.admitted_at FROM tickets t JOIN events e ON e.id = t.event_id WHERE t.owner_user_id = ? ORDER BY t.created_at DESC LIMIT 100', [$a['id']]),
        'tags' => array_map(fn($t) => ['display_code' => tag_display($t['display_code'])] + $t,
            rows('SELECT t.id, t.display_code, t.tag_type, t.status, e.title FROM tags t LEFT JOIN events e ON e.id = t.event_id WHERE t.user_id = ?', [$a['id']])),
    ];
});

route('POST', '/api/admin/users/:id/status', function ($a) {
    $u = adm_admin();
    $b = check(body(), ['status' => R::oneOf(['active', 'suspended']), 'reason' => R::str(['min' => 3, 'max' => 400])]);
    if ($a['id'] === $u['id']) throw bad('You cannot change your own status.');
    adm_guard_owner($u, $a['id']);
    tx(function () use ($a, $b) {
        $now = now_iso();
        // Staff accounts are switched on and off under Staff & roles only.
        if (!affected("UPDATE users SET status = ?, updated_at = ? WHERE id = ? AND status <> 'deleted' AND account_type <> 'staff'", [$b['status'], $now, $a['id']])) throw not_found('User not found.');
        if ($b['status'] === 'suspended') q('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [$now, $a['id']]);
    });
    audit("user.{$b['status']}", ['actor' => $u, 'entityType' => 'user', 'entityId' => $a['id'], 'details' => ['reason' => $b['reason']]]);
    return ['ok' => true];
});

// Deleting a customer or organiser account: they can no longer sign in and
// drop out of the lists, but nothing they did is removed. Orders, tickets,
// payments and the audit trail stay as they are (orders keep their own copy of
// the buyer's email). The account's email is swapped for a placeholder so the
// address is free to sign up again; the original name, email and phone are
// kept in the audit log, and Restore puts them back.
const DELETED_EMAIL_DOMAIN = 'deleted.ticketroom.invalid';
route('POST', '/api/admin/users/:id/delete', function ($a) {
    $u = adm_admin();
    $b = check(body(), ['reason' => R::str(['min' => 3, 'max' => 400])]);
    if ($a['id'] === $u['id']) throw bad('You cannot delete your own account.');
    adm_guard_owner($u, $a['id']);
    $was = tx(function () use ($a) {
        $t = row("SELECT id, email, full_name, phone, account_type FROM users WHERE id = ? AND status <> 'deleted' AND account_type <> 'staff'", [$a['id']]);
        if (!$t) throw not_found('User not found.');
        $now = now_iso();
        $placeholder = "deleted.{$t['id']}@" . DELETED_EMAIL_DOMAIN;
        q("UPDATE users SET status = 'deleted', email = ?, email_key = ?, birthday = NULL, updated_at = ? WHERE id = ?", [$placeholder, email_key($placeholder), $now, $t['id']]);
        q('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [$now, $t['id']]);
        return $t;
    });
    audit('user.deleted', ['actor' => $u, 'entityType' => 'user', 'entityId' => $a['id'], 'details' => ['reason' => $b['reason'],
        'email' => $was['email'], 'fullName' => $was['full_name'], 'phone' => $was['phone'], 'accountType' => $was['account_type']]]);
    return ['ok' => true];
});
route('POST', '/api/admin/users/:id/restore', function ($a) {
    $u = adm_admin();
    $b = check(body(), ['reason' => R::str(['min' => 3, 'max' => 400])]);
    $logged = row("SELECT details FROM audit_log WHERE action = 'user.deleted' AND entity_id = ? ORDER BY id DESC LIMIT 1", [$a['id']]);
    $email = (string) ($logged['details']['email'] ?? '');
    if ($email === '') throw not_found('This account has no saved email to restore.');
    tx(function () use ($a, $email) {
        if (user_by_email($email)) throw conflict("$email now belongs to another account, so this one cannot be restored.", 'email_taken');
        if (!affected("UPDATE users SET status = 'active', email = ?, email_key = ?, updated_at = ? WHERE id = ? AND status = 'deleted' AND account_type <> 'staff'", [$email, email_key($email), now_iso(), $a['id']])) throw not_found('User not found.');
    });
    audit('user.restored', ['actor' => $u, 'entityType' => 'user', 'entityId' => $a['id'], 'details' => ['reason' => $b['reason']]]);
    return ['ok' => true];
});

// ---- TicketRoom staff (admin portal team) --------------------------------------------
// Staff accounts are made here and nowhere else. A customer's or organiser's
// account can never become staff: staff use their own work email.
const STAFF_ROLE_NAMES = ['admin' => 'Admin', 'finance' => 'Finance', 'support' => 'Support'];
function adm_staff_target(array $actor, string $id): array
{
    $t = row("SELECT * FROM users WHERE id = ? AND account_type = 'staff'", [$id]);
    if (!$t) throw not_found('Staff member not found.');
    adm_guard_owner($actor, $id);
    return $t;
}
function adm_staff_reset_link(string $userId, int $days = 7): string
{
    $token = random_token(32);
    insert('password_resets', ['token_hash' => sha256($token), 'user_id' => $userId, 'expires_at' => iso_in($days * 86400), 'created_at' => now_iso()]);
    return base_url() . "/admin#/reset/$token";
}
route('GET', '/api/admin/staff', function () {
    adm_any();
    $list = rows("SELECT u.id, u.full_name, u.email, u.status, u.created_at, (u.totp_enabled_at IS NOT NULL) AS two_step, group_concat(r.role) AS roles,
                         (SELECT p.job_title FROM staff_profiles p WHERE p.user_id = u.id) AS job_title, (SELECT MAX(s.created_at) FROM sessions s WHERE s.user_id = u.id) AS last_sign_in
                    FROM users u LEFT JOIN platform_roles r ON r.user_id = u.id WHERE u.account_type = 'staff' GROUP BY u.id ORDER BY u.full_name");
    $owner = adm_owner_id();
    foreach ($list as &$x) { $x['roles'] = array_values(array_filter(explode(',', (string) $x['roles']))); $x['owner'] = $x['id'] === $owner; $x['two_step'] = (int) $x['two_step'] === 1; }
    return ['staff' => $list];
});
// Add someone to the team: a new staff account and an email to set a password.
route('POST', '/api/admin/staff', function () {
    $u = adm_admin();
    limit('staffteam', 30, 3600, $u['id']);
    $b = check(body(), ['email' => R::email(), 'fullName' => R::str(['min' => 2, 'max' => 120]), 'roles' => R::arr(R::oneOf(array_keys(STAFF_ROLE_NAMES)), ['min' => 1, 'max' => 3])]);
    $roles = array_values(array_unique($b['roles']));
    return tx(function () use ($u, $b, $roles) {
        $now = now_iso();
        $existing = user_by_email($b['email']);
        if ($existing && account_type($existing) !== 'staff') {
            throw conflict('That email already belongs to a customer or organiser account. Staff need their own work email, for example name@ticketroom.co.za.', 'not_staff_account', ['email' => 'Use a work email.']);
        }
        if ($existing) {
            adm_guard_owner($u, $existing['id']);
            $id = $existing['id'];
            q("UPDATE users SET status = 'active', updated_at = ? WHERE id = ?", [$now, $id]);
        } else {
            $id = uuid();
            insert('users', ['id' => $id, 'email' => $b['email'], 'email_key' => email_key($b['email']), 'full_name' => $b['fullName'], 'password_hash' => hash_secret(random_token(24)),
                'status' => 'active', 'account_type' => 'staff', 'email_verified_at' => null, 'created_at' => $now, 'updated_at' => $now]);
        }
        $url = $existing ? null : adm_staff_reset_link($id);
        foreach ($roles as $r) q('INSERT OR IGNORE INTO platform_roles (user_id, role, granted_by, granted_at) VALUES (?,?,?,?)', [$id, $r, $u['id'], $now]);
        $names = implode(' and ', array_map(fn($r) => STAFF_ROLE_NAMES[$r], $roles));
        outbox_enqueue(['to' => $b['email'], 'userId' => $id] + tpl('teamInvite', ['name' => $existing ? $existing['full_name'] : $b['fullName'], 'by' => $u['fullName'], 'roles' => $names, 'url' => $url]));
        audit('staff.added', ['actor' => $u, 'entityType' => 'user', 'entityId' => $id, 'details' => ['roles' => $roles, 'newAccount' => !$existing]]);
        return json_out(['ok' => true, 'invited' => !$existing], 201);
    });
});
// A short staff file: job title, start date, phone, emergency contact and notes.
// Admins only. The audit log records which fields changed, never what they say.
const STAFF_FILE = ['jobTitle' => 'job_title', 'startedOn' => 'started_on', 'phone' => 'phone', 'emergencyContact' => 'emergency_contact', 'notes' => 'notes'];
function adm_staff_file_target(string $id): array
{
    $s = row("SELECT id, full_name, created_at FROM users WHERE id = ? AND account_type = 'staff'", [$id]);
    if (!$s) throw not_found('Staff member not found.');
    return $s;
}
route('GET', '/api/admin/staff/:id/file', function ($a) {
    adm_admin();
    $s = adm_staff_file_target($a['id']);
    $p = row('SELECT * FROM staff_profiles WHERE user_id = ?', [$s['id']]) ?: [];
    $out = [];
    foreach (STAFF_FILE as $k => $c) $out[$k] = $p[$c] ?? null;
    return ['file' => $out + ['updatedAt' => $p['updated_at'] ?? null, 'addedAt' => $s['created_at'], 'lastSignIn' => val('SELECT MAX(created_at) FROM sessions WHERE user_id = ?', [$s['id']])]];
});
route('PUT', '/api/admin/staff/:id/file', function ($a) {
    $u = adm_admin();
    $b = check(body(), ['jobTitle' => R::str(['optional' => true, 'min' => 0, 'max' => 80]), 'startedOn' => R::str(['optional' => true, 'min' => 0, 'max' => 10]),
        'phone' => R::str(['optional' => true, 'min' => 0, 'max' => 30, 'pattern' => '/^[0-9+() -]*$/', 'message' => 'Use numbers, spaces and + only.']),
        'emergencyContact' => R::str(['optional' => true, 'min' => 0, 'max' => 160]), 'notes' => R::text(['optional' => true, 'max' => 2000])]);
    $d = (string) ($b['startedOn'] ?? '');
    if ($d !== '' && !(preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $d, $m) && checkdate((int) $m[2], (int) $m[3], (int) $m[1]))) throw invalid(['startedOn' => 'Enter a real date.']);
    $s = adm_staff_file_target($a['id']);
    adm_guard_owner($u, $s['id']);
    tx(function () use ($u, $s, $b) {
        $old = row('SELECT * FROM staff_profiles WHERE user_id = ?', [$s['id']]) ?: [];
        $new = [];
        foreach (STAFF_FILE as $k => $c) { $v = trim((string) ($b[$k] ?? '')); $new[$c] = $v === '' ? null : $v; }
        $changed = array_keys(array_filter(STAFF_FILE, fn($c) => ($old[$c] ?? null) !== $new[$c]));
        if (!$changed) return;
        $now = now_iso();
        q('INSERT INTO staff_profiles (user_id, job_title, started_on, phone, emergency_contact, notes, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?)
           ON CONFLICT(user_id) DO UPDATE SET job_title = excluded.job_title, started_on = excluded.started_on, phone = excluded.phone, emergency_contact = excluded.emergency_contact, notes = excluded.notes, updated_by = excluded.updated_by, updated_at = excluded.updated_at',
           [$s['id'], $new['job_title'], $new['started_on'], $new['phone'], $new['emergency_contact'], $new['notes'], $u['id'], $now]);
        audit('staff.file_updated', ['actor' => $u, 'entityType' => 'user', 'entityId' => $s['id'], 'details' => ['fields' => $changed]]);
    });
    return ['ok' => true];
});
// Set exactly these roles. An empty list takes the person off the team: their
// staff account is switched off until someone adds them again.
route('PUT', '/api/admin/staff/:id', function ($a) {
    $u = adm_admin();
    $b = check(body(), ['roles' => R::arr(R::oneOf(array_keys(STAFF_ROLE_NAMES)), ['max' => 3])]);
    if ($a['id'] === $u['id']) throw forbidden('You cannot change your own roles. Ask another admin.');
    adm_staff_target($u, $a['id']);
    $want = array_values(array_unique($b['roles']));
    tx(function () use ($u, $a, $want) {
        $now = now_iso();
        $have = array_column(rows('SELECT role FROM platform_roles WHERE user_id = ?', [$a['id']]), 'role');
        foreach (array_diff($have, $want) as $r) { q('DELETE FROM platform_roles WHERE user_id = ? AND role = ?', [$a['id'], $r]); audit('role.revoked', ['actor' => $u, 'entityType' => 'user', 'entityId' => $a['id'], 'details' => ['role' => $r]]); }
        foreach (array_diff($want, $have) as $r) { q('INSERT INTO platform_roles (user_id, role, granted_by, granted_at) VALUES (?,?,?,?)', [$a['id'], $r, $u['id'], $now]); audit('role.granted', ['actor' => $u, 'entityType' => 'user', 'entityId' => $a['id'], 'details' => ['role' => $r]]); }
        if (!$want) {
            q("UPDATE users SET status = 'suspended', updated_at = ? WHERE id = ?", [$now, $a['id']]);
            q('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [$now, $a['id']]);
        }
        if (!val("SELECT 1 FROM platform_roles r JOIN users x ON x.id = r.user_id WHERE r.role = 'admin' AND x.status = 'active' AND x.account_type = 'staff'")) throw conflict('TicketRoom needs at least one active admin.', 'last_admin');
    });
    return ['ok' => true];
});
// The owner or an admin sends a staff member a link to choose a new password.
// Staff cannot reset their own password from the sign-in box.
route('POST', '/api/admin/staff/:id/reset', function ($a) {
    $u = adm_admin();
    limit('staffreset', 20, 3600, $u['id']);
    $t = adm_staff_target($u, $a['id']);
    if ($t['status'] !== 'active') throw conflict('That staff account is switched off. Add them to the team again first.', 'account_inactive');
    tx(function () use ($u, $t) {
        q('UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL', [now_iso(), $t['id']]);
        $url = adm_staff_reset_link($t['id'], 1);
        outbox_enqueue(['to' => $t['email'], 'userId' => $t['id']] + tpl('staffPasswordReset', ['name' => $t['full_name'], 'by' => $u['fullName'], 'url' => $url]));
        audit('staff.password_reset_sent', ['actor' => $u, 'entityType' => 'user', 'entityId' => $t['id']]);
    });
    return ['ok' => true, 'message' => "A link to choose a new password is on its way to {$t['email']}. It works for 24 hours."];
});

// ---- orders & tickets --------------------------------------------------------------
route('GET', '/api/admin/orders', function () {
    adm_any();
    $s = adm_search('q');
    $like = "%$s%";
    $sel = 'SELECT o.id, o.reference, o.status, o.buyer_name, o.buyer_email, o.total_cents, o.refunded_cents, o.created_at, e.title FROM orders o JOIN events e ON e.id = o.event_id';
    // A whole reference or email address is looked up by index first, so it
    // stays quick with millions of bookings; anything else (or no match) gets
    // the wide search, which reads every booking.
    $list = [];
    $exact = trim($s);
    if ($exact !== '') {
        $list = rows("$sel WHERE o.reference = ? ORDER BY o.created_at DESC LIMIT 100", [strtoupper($exact)]);
        if (!$list && filter_var($exact, FILTER_VALIDATE_EMAIL)) {
            $list = rows("$sel WHERE o.user_id IN (SELECT id FROM users WHERE lower(email) = ?) ORDER BY o.created_at DESC LIMIT 100", [mb_strtolower($exact)]);
        }
    }
    if (!$list) $list = rows("$sel WHERE ? = '' OR lower(o.reference) LIKE lower(?) OR lower(o.buyer_email) LIKE lower(?)
                   ORDER BY o.created_at DESC LIMIT 100", [$s, $like, $like]);
    foreach ($list as &$o) $o['payments'] = array_map(fn($p) => ['provider' => $p['provider'], 'ref' => $p['provider_reference'], 'status' => $p['status']], rows('SELECT provider, provider_reference, status FROM payments WHERE order_id = ? ORDER BY created_at', [$o['id']]));
    return ['orders' => $list];
});

route('GET', '/api/admin/tickets/:code', function ($a) {
    adm_any();
    $code = strtoupper(preg_replace('/[\s-]/', '', $a['code']));
    $t = row('SELECT t.id, t.code, t.status, t.holder_name, t.admitted_at, t.qr_version, t.revoked_reason, e.title, o.reference, u.email AS owner_email
                FROM tickets t JOIN events e ON e.id = t.event_id JOIN orders o ON o.id = t.order_id JOIN users u ON u.id = t.owner_user_id
               WHERE t.code = ? OR t.id = (SELECT ref_id FROM replaced_codes WHERE code = ? AND kind = \'ticket\')', [$code, $code]);
    if (!$t) throw not_found('Ticket not found.');
    $log = rows('SELECT outcome, occurred_at, gate FROM admission_log WHERE ticket_id = ? ORDER BY id DESC LIMIT 20', [$t['id']]);
    return ['ticket' => $t, 'admissions' => $log];
});

// Revokes the current QR and issues a fresh one (lost phone, leaked screenshot).
route('POST', '/api/admin/tickets/:id/reissue', function ($a) {
    $u = adm_admin_or_support();
    $b = check(body(), ['reason' => R::str(['min' => 3, 'max' => 300])]);
    return tx(function () use ($u, $a, $b) {
        $t = row("SELECT * FROM tickets WHERE id = ? AND status = 'valid'", [$a['id']]);
        if (!$t) throw conflict('Only valid tickets can be reissued.', 'ticket_not_valid');
        // A new code as well as a new QR: the old one, typed in, no longer works.
        replace_ticket_code($t, 'reissue');
        audit('ticket.reissued', ['actor' => $u, 'entityType' => 'ticket', 'entityId' => $a['id'], 'details' => ['reason' => $b['reason']]]);
        return row('SELECT id, code, qr_version FROM tickets WHERE id = ?', [$a['id']]);
    });
});

route('POST', '/api/admin/tickets/:id/revoke', function ($a) {
    $u = adm_admin();
    $b = check(body(), ['reason' => R::str(['min' => 3, 'max' => 300])]);
    tx(function () use ($u, $a, $b) {
        if (!affected("UPDATE tickets SET status = 'revoked', revoked_reason = ?, updated_at = ? WHERE id = ? AND status = 'valid'", [$b['reason'], now_iso(), $a['id']])) {
            throw conflict('Only valid tickets can be revoked.', 'ticket_not_valid');
        }
        audit('ticket.revoked', ['actor' => $u, 'entityType' => 'ticket', 'entityId' => $a['id'], 'details' => ['reason' => $b['reason']]]);
    });
    return ['ok' => true];
});

// Payments, webhooks, refunds, payouts, reconciliation and the ledger: routes/finance.php.

// Tags, terminals and cashless settlement figures: routes/cashless.php.

// Integrations (email, card payments, SMS): routes/finance.php.

// ---- site settings ------------------------------------------------------------------
route('GET', '/api/admin/settings', function () {
    adm_any();
    $all = settings_all();
    return ['settings' => $all, 'hoursStatus' => hours_status($all['hours']), 'aiConfigured' => (bool) cfg('anthropicApiKey'), 'assistantModel' => (string) cfg('chatbotModel', 'claude-opus-5-5')];
});
route('PUT', '/api/admin/settings/:key', function ($a) {
    $u = adm_admin();
    return ['value' => setting_set($u, $a['key'], body())];
});

// ---- Company documents (Admin, Company documents; assets/company-docs.js) -------------
route('GET', '/api/admin/documents', function () {
    adm_admin();
    $s = settings_all();
    $paid = 'o.status IN ' . REPORT_PAID . ' AND o.test = 0 AND e.is_test = 0';
    $live = "e.is_test = 0 AND e.status IN ('published','completed')";
    $numbers = [
        'events' => (int) val("SELECT count(*) FROM events e WHERE $live"),
        'tickets' => (int) val("SELECT count(*) FROM tickets t JOIN orders o ON o.id = t.order_id JOIN events e ON e.id = o.event_id WHERE $paid"),
        'organisers' => (int) val("SELECT count(DISTINCT e.organiser_id) FROM events e WHERE $live"),
        'cities' => (int) val("SELECT count(DISTINCT lower(trim(e.city))) FROM events e WHERE $live AND trim(e.city) <> ''"),
        'scans' => (int) val("SELECT count(*) FROM admission_log a JOIN events e ON e.id = a.event_id WHERE a.outcome = 'admitted' AND e.is_test = 0"),
    ];
    $f = $s['fees'];
    return ['documents' => $s['documents'], 'numbers' => $numbers, 'asOf' => gmdate('Y-m-d'),
        'company' => ['name' => 'TicketRoom', 'entityName' => $s['legal']['entityName'], 'registrationNumber' => $s['legal']['registrationNumber'], 'showRegistration' => (bool) ($s['legal']['showRegistration'] ?? false), 'companyLine' => $s['legal']['companyLine'] ?? '',
            'website' => $s['legal']['website'], 'email' => $s['support']['email'], 'phone' => $s['support']['phone']],
        'benefits' => array_map(fn($k, $b) => ['key' => $k, 'title' => $b['title'], 'text' => $b['text']], array_keys(PROPOSAL_BENEFITS), PROPOSAL_BENEFITS),
        'fees' => ['online' => (int) $f['ticketFeeFixedCents'], 'boxOffice' => (int) $f['boxOfficeFeeFixedCents'], 'percentBps' => (int) $f['ticketFeeBps'],
            'commissionBps' => (int) $f['organiserCommissionBps'], 'commissionFixed' => (int) $f['organiserCommissionFixedCents']]];
});

// ---- VAT report (Site settings, VAT) ---------------------------------------------------
route('GET', '/api/admin/vat-report', function () {
    adm_any(); require_role('admin', 'finance');
    $day = '/^\d{4}-\d{2}-\d{2}$/';
    $from = (string) qs('from', ''); $to = (string) qs('to', '');
    if (!preg_match($day, $from) || !preg_match($day, $to)) throw invalid(['from' => 'Choose a start and an end date.']);
    if ($to < $from) throw invalid(['to' => 'The end date must be on or after the start date.']);
    if ((new DateTimeImmutable($from))->diff(new DateTimeImmutable($to))->days > 400) throw invalid(['to' => 'Choose a period of up to 13 months.']);
    return vat_report($from, $to);
});

// ---- advertising posters ------------------------------------------------------------
route('POST', '/api/admin/uploads', function () {
    $u = adm_admin();
    return json_out(['uploadId' => store_upload($u['id'], null, raw_body())], 201);
});

const ADM_POSTER_COLS = ['title' => 'title', 'subtitle' => 'subtitle', 'imageUploadId' => 'image_upload_id', 'linkUrl' => 'link_url', 'placement' => 'placement',
    'startsAt' => 'starts_at', 'endsAt' => 'ends_at', 'active' => 'active', 'sortOrder' => 'sort_order'];
function adm_poster_input(bool $optional): array
{
    $b = check(body(), [
        'title' => R::str(['min' => 2, 'max' => 120, 'optional' => $optional]),
        'subtitle' => R::str(['optional' => true, 'max' => 200]),
        'imageUploadId' => R::uuid(['optional' => true]),
        'linkUrl' => R::str(['optional' => true, 'max' => 300, 'pattern' => '#^(/(?![/\\\\])|https?://[^/\\\\\s])#', 'message' => 'Start with / or https://']),
        'placement' => $optional ? R::oneOf(['home', 'events'], ['optional' => true]) : R::oneOf(['home', 'events'], ['optional' => true, 'fallback' => 'home']),
        'startsAt' => R::date(['optional' => true]),
        'endsAt' => R::date(['optional' => true]),
        'active' => R::bool(['optional' => true, 'fallback' => null]),
        'sortOrder' => R::int(['optional' => true, 'min' => 0, 'max' => 1000]),
    ]);
    $b = adm_drop_absent_bool($b, 'active');
    $out = [];
    foreach ($b as $k => $v) {
        if ($v === null) continue;
        $out[ADM_POSTER_COLS[$k]] = is_bool($v) ? ($v ? 1 : 0) : $v;
    }
    return $out;
}
route('GET', '/api/admin/posters', function () {
    adm_any();
    return ['posters' => rows('SELECT * FROM ad_posters ORDER BY active DESC, sort_order, created_at DESC')];
});
route('POST', '/api/admin/posters', function () {
    $u = adm_admin();
    $cols = adm_poster_input(false);
    $id = uuid();
    insert('ad_posters', ['id' => $id, 'created_by' => $u['id'], 'created_at' => now_iso()] + $cols);
    audit('poster.created', ['actor' => $u, 'entityType' => 'ad_poster', 'entityId' => $id]);
    return json_out(['poster' => row('SELECT * FROM ad_posters WHERE id = ?', [$id])], 201);
});
route('PATCH', '/api/admin/posters/:id', function ($a) {
    $u = adm_admin();
    $cols = adm_poster_input(true);
    if (!$cols) throw bad('Nothing to change.');
    $set = implode(', ', array_map(fn($c) => "$c = ?", array_keys($cols)));
    if (!affected("UPDATE ad_posters SET $set WHERE id = ?", [...array_values($cols), $a['id']])) throw not_found('Poster not found.');
    $fields = array_map(fn($c) => array_search($c, ADM_POSTER_COLS, true), array_keys($cols));
    audit('poster.updated', ['actor' => $u, 'entityType' => 'ad_poster', 'entityId' => $a['id'], 'details' => ['fields' => $fields]]);
    return ['poster' => row('SELECT * FROM ad_posters WHERE id = ?', [$a['id']])];
});
route('DELETE', '/api/admin/posters/:id', function ($a) {
    $u = adm_admin();
    q('DELETE FROM ad_posters WHERE id = ?', [$a['id']]);
    audit('poster.deleted', ['actor' => $u, 'entityType' => 'ad_poster', 'entityId' => $a['id']]);
    return ['ok' => true];
});

// ---- careers -----------------------------------------------------------------------
const ADM_JOB_COLS = ['title' => 'title', 'department' => 'department', 'location' => 'location', 'employmentType' => 'employment_type',
    'summary' => 'summary', 'description' => 'description', 'applicationUrl' => 'application_url', 'closesAt' => 'closes_at', 'status' => 'status'];
function adm_job_input(bool $optional): array
{
    $b = check(body(), [
        'title' => R::str(['min' => 2, 'max' => 120, 'optional' => $optional]),
        'department' => R::str(['min' => 2, 'max' => 80, 'optional' => $optional]),
        'location' => R::str(['min' => 2, 'max' => 120, 'optional' => $optional]),
        'employmentType' => R::str(['min' => 2, 'max' => 60, 'optional' => $optional]),
        'summary' => R::str(['min' => 10, 'max' => 300, 'optional' => $optional]),
        'description' => R::text(['min' => 20, 'max' => 12000, 'optional' => $optional]),
        'applicationUrl' => R::str(['optional' => true, 'max' => 300, 'pattern' => '#^https://#i', 'message' => 'Use a full HTTPS application link.']),
        'closesAt' => R::str(['optional' => true, 'max' => 10, 'pattern' => '/^\\d{4}-\\d{2}-\\d{2}$/', 'message' => 'Use YYYY-MM-DD.']),
        'status' => R::oneOf(['draft', 'published'], ['optional' => $optional]),
    ]);
    if (isset($b['description']) && mb_strlen(trim($b['description'])) < 20) throw invalid(['description' => 'Add at least 20 characters to the role description.']);
    if (isset($b['applicationUrl']) && (!filter_var($b['applicationUrl'], FILTER_VALIDATE_URL) || strtolower((string) parse_url($b['applicationUrl'], PHP_URL_SCHEME)) !== 'https')) {
        throw invalid(['applicationUrl' => 'Use a valid HTTPS application link.']);
    }
    if (isset($b['closesAt'])) {
        $date = DateTimeImmutable::createFromFormat('!Y-m-d', $b['closesAt']);
        if (!$date || $date->format('Y-m-d') !== $b['closesAt']) throw invalid(['closesAt' => 'Enter a real date in YYYY-MM-DD format.']);
    }
    $out = [];
    foreach ($b as $k => $v) if ($v !== null) $out[ADM_JOB_COLS[$k]] = $v;
    return $out;
}
route('GET', '/api/admin/jobs', function () {
    adm_admin();
    return ['jobs' => rows('SELECT * FROM job_posts ORDER BY CASE status WHEN \'published\' THEN 0 ELSE 1 END, created_at DESC')];
});
route('POST', '/api/admin/jobs', function () {
    $u = adm_admin();
    $cols = adm_job_input(false);
    if (empty($cols['application_url'])) throw invalid(['applicationUrl' => 'Add an HTTPS application link before creating the job post.']);
    $id = uuid(); $now = now_iso();
    insert('job_posts', ['id' => $id, 'created_by' => $u['id'], 'created_at' => $now, 'updated_at' => $now] + $cols);
    audit('job_post.created', ['actor' => $u, 'entityType' => 'job_post', 'entityId' => $id, 'details' => ['status' => $cols['status']]]);
    return json_out(['job' => row('SELECT * FROM job_posts WHERE id = ?', [$id])], 201);
});
route('PATCH', '/api/admin/jobs/:id', function ($a) {
    $u = adm_admin();
    $cols = adm_job_input(true);
    if (!$cols) throw bad('Nothing to change.');
    $existing = row('SELECT * FROM job_posts WHERE id = ?', [$a['id']]);
    if (!$existing) throw not_found('Job post not found.');
    if (($cols['status'] ?? $existing['status']) === 'published' && empty($cols['application_url'] ?? $existing['application_url'])) throw invalid(['applicationUrl' => 'Add an HTTPS application link before publishing the job post.']);
    $cols['updated_at'] = now_iso();
    $set = implode(', ', array_map(fn($c) => "$c = ?", array_keys($cols)));
    q("UPDATE job_posts SET $set WHERE id = ?", [...array_values($cols), $a['id']]);
    audit('job_post.updated', ['actor' => $u, 'entityType' => 'job_post', 'entityId' => $a['id'], 'details' => ['fields' => array_keys($cols)]]);
    return ['job' => row('SELECT * FROM job_posts WHERE id = ?', [$a['id']])];
});
route('DELETE', '/api/admin/jobs/:id', function ($a) {
    $u = adm_admin();
    if (!row('SELECT id FROM job_posts WHERE id = ?', [$a['id']])) throw not_found('Job post not found.');
    q('DELETE FROM job_posts WHERE id = ?', [$a['id']]);
    audit('job_post.deleted', ['actor' => $u, 'entityType' => 'job_post', 'entityId' => $a['id']]);
    return ['ok' => true];
});

// ---- assistant knowledge base and conversations ---------------------------------------
function adm_kb_input(bool $optional): array
{
    return adm_drop_absent_bool(check(body(), [
        'question' => R::str(['min' => 5, 'max' => 200, 'optional' => $optional]),
        'answer' => R::text(['max' => 2000, 'optional' => $optional]),
        'keywords' => R::arr(R::str(['max' => 40]), ['optional' => true, 'max' => 30]),
        'linkUrl' => R::str(['optional' => true, 'max' => 200, 'pattern' => '#^/(?![/\\\\])#', 'message' => 'Use a site path like /help']),
        'active' => R::bool(['optional' => true, 'fallback' => null]),
        'sortOrder' => R::int(['optional' => true, 'min' => 0, 'max' => 1000]),
    ]), 'active');
}
function adm_json(array $v): string { return json_encode($v, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE); }
route('GET', '/api/admin/kb', function () {
    adm_any();
    kb_ensure_defaults();
    return ['articles' => rows('SELECT * FROM kb_articles ORDER BY active DESC, sort_order, question')];
});
route('POST', '/api/admin/kb', function () {
    $u = adm_admin_or_support();
    $b = adm_kb_input(false);
    if ($b['answer'] === '') throw invalid(['answer' => 'This field is required.']);
    $id = uuid();
    insert('kb_articles', ['id' => $id, 'question' => $b['question'], 'answer' => $b['answer'], 'keywords' => adm_json(array_values(array_filter($b['keywords'] ?? [], fn($k) => $k !== null))),
        'link_url' => $b['linkUrl'] ?? null, 'active' => 1, 'sort_order' => $b['sortOrder'] ?? 100, 'updated_by' => $u['id'], 'updated_at' => now_iso()]);
    return json_out(['article' => row('SELECT * FROM kb_articles WHERE id = ?', [$id])], 201);
});
route('PATCH', '/api/admin/kb/:id', function ($a) {
    $u = adm_admin_or_support();
    $b = adm_kb_input(true);
    $kw = isset($b['keywords']) ? adm_json(array_values(array_filter($b['keywords'], fn($k) => $k !== null))) : null;
    $active = isset($b['active']) ? ($b['active'] ? 1 : 0) : null;
    $n = affected('UPDATE kb_articles SET question = COALESCE(?, question), answer = COALESCE(?, answer), keywords = COALESCE(?, keywords), link_url = COALESCE(?, link_url),
                          active = COALESCE(?, active), sort_order = COALESCE(?, sort_order), updated_by = ?, updated_at = ? WHERE id = ?',
        [$b['question'] ?? null, $b['answer'] ?? null, $kw, $b['linkUrl'] ?? null, $active, $b['sortOrder'] ?? null, $u['id'], now_iso(), $a['id']]);
    if (!$n) throw not_found('Article not found.');
    return ['article' => row('SELECT * FROM kb_articles WHERE id = ?', [$a['id']])];
});
route('GET', '/api/admin/chats', function () {
    adm_any();
    $unanswered = qs('filter') === 'unanswered' ? 1 : 0;
    $handed = qs('filter') === 'escalated' ? 1 : 0;
    $chats = rows("SELECT c.id, c.question, c.answer, c.source, c.helpful, c.created_at, c.ai_model, c.ai_tools, c.ai_note, c.escalated, c.tokens_in, c.tokens_out, k.question AS matched
                     FROM chat_messages c LEFT JOIN kb_articles k ON k.id = c.article_id
                    WHERE (? = 0 OR c.source = 'fallback' OR c.helpful = 0) AND (? = 0 OR c.escalated = 1) ORDER BY c.id DESC LIMIT 200", [$unanswered, $handed]);
    foreach ($chats as &$c) $c['ai_tools'] = $c['ai_tools'] ? (json_decode((string) $c['ai_tools'], true) ?: []) : [];
    unset($c);
    $stats = row("SELECT count(*) AS total, COALESCE(SUM(source = 'ai'),0) AS ai, COALESCE(SUM(source = 'fallback'),0) AS unanswered,
                         COALESCE(SUM(helpful = 1),0) AS helpful, COALESCE(SUM(helpful = 0),0) AS unhelpful
                    FROM chat_messages WHERE created_at > ?", [iso_in(-30 * 86400)]);
    return ['chats' => $chats, 'stats' => array_map('intval', $stats)];
});

// ---- email templates: catalogue, preview, test send ------------------------------------
function adm_catalog_item(string $key): array
{
    foreach (email_catalog() as $x) if ($x['key'] === $key) return $x;
    throw not_found('Unknown email.');
}
route('GET', '/api/admin/emails', function () {
    adm_any();
    $emails = array_map(fn($x) => ['key' => $x['key'], 'name' => $x['name'], 'audience' => $x['audience'], 'trigger' => $x['trigger'], 'setting' => $x['setting'] ?? null] + $x['sample'](), email_catalog());
    return ['emails' => $emails, 'settings' => setting('emails'), 'delivery' => mail_mode()];
});
route('GET', '/api/admin/emails/:key/preview', function ($a) {
    adm_any();
    $m = adm_catalog_item($a['key'])['sample']();
    // Shown inside the back office only; email HTML needs inline styles.
    return raw_out(email_html($m['subject'], $m['body']), 'text/html; charset=utf-8', 200, [
        'Content-Security-Policy' => "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
        'X-Frame-Options' => 'SAMEORIGIN',
    ]);
});
route('POST', '/api/admin/emails/:key/test', function ($a) {
    $u = adm_admin();
    limit('emailtest', 100, 3600, $u['id']);
    $b = check(body(), ['to' => R::email(['optional' => true])]);
    $to = $b['to'] ?? $u['email'];
    $m = adm_catalog_item($a['key'])['sample']();
    $r = send_now($to, "[TEST] {$m['subject']}", $m['body'], null);
    return $r + ['to' => $to];
});

// ---- audit, support, outbox ------------------------------------------------------------
route('GET', '/api/admin/audit', function () {
    adm_any();
    $prefix = mb_substr((string) qs('action', ''), 0, 60);
    $entries = rows("SELECT a.id, a.occurred_at, a.action, a.entity_type, a.entity_id, a.actor_role, a.details, u.full_name AS actor_name
                       FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
                      WHERE (? = '' OR substr(a.action, 1, length(?)) = ?) ORDER BY a.id DESC LIMIT 300", [$prefix, $prefix, $prefix]);
    foreach ($entries as &$e) if ($e['details'] === []) $e['details'] = (object) [];
    return ['entries' => $entries];
});
route('GET', '/api/admin/audit/verify', function () {
    adm_any();
    $r = audit_verify();
    // Node reports the total number of rows in "checked", also when the chain breaks.
    if (!$r['ok']) $r['checked'] = (int) val('SELECT count(*) FROM audit_log');
    return $r;
});

route('GET', '/api/admin/support', function () {
    adm_any();
    $cases = rows("SELECT s.*, u.full_name AS assignee, (s.due_at < ? AND s.status IN ('open','in_progress')) AS overdue, org.name AS organiser_name
                     FROM support_cases s LEFT JOIN users u ON u.id = s.assigned_to LEFT JOIN organisers org ON org.id = s.organiser_id
                    ORDER BY (s.status IN ('resolved','closed')), s.due_at IS NULL, s.due_at, s.created_at DESC LIMIT 300", [now_iso()]);
    return ['cases' => $cases];
});
route('POST', '/api/admin/support/:id', function ($a) {
    $u = adm_admin_or_support();
    $b = check(body(), ['status' => R::oneOf(['open', 'in_progress', 'resolved', 'closed']), 'resolution' => R::text(['optional' => true, 'max' => 2000])]);
    adm_support_update($u, $a['id'], $b);
    return ['ok' => true];
});
function adm_support_update(array $u, string $id, array $b): int
{
    return affected('UPDATE support_cases SET status = ?, resolution = COALESCE(?, resolution), assigned_to = COALESCE(assigned_to, ?), updated_at = ? WHERE id = ?',
        [$b['status'], ($b['resolution'] ?? '') !== '' ? $b['resolution'] : null, $u['id'], now_iso(), $id]);
}

route('GET', '/api/admin/outbox', function () {
    adm_any();
    $list = rows('SELECT id, channel, kind, to_address, CASE WHEN channel = \'whatsapp\' THEN substr(body, 1, 140) ELSE subject END AS subject, status, provider, attempts, last_error, created_at, sent_at, next_attempt_at FROM message_outbox ORDER BY created_at DESC LIMIT 200');
    foreach ($list as &$m) $m['to_address'] = adm_mask($m['to_address']);
    return ['messages' => $list, 'adapters' => ['email' => mail_mode(), 'sms' => sms_provider(), 'whatsapp' => whatsapp_mode()], 'failed' => (int) val("SELECT count(*) FROM message_outbox WHERE status = 'failed' AND body <> '[redacted]'"), 'paused' => mail_paused()];
});

// ============================================================== subscribers (TicketRoom updates)
// Posters changed on live events: staff look, then mark them fine or put the old one back.
route('GET', '/api/admin/poster-changes', function () {
    adm_admin_or_support();
    $list = rows("SELECT c.id, c.status, c.old_upload_id, c.new_upload_id, c.created_at, c.reviewed_at, e.id AS event_id, e.title, e.slug, e.image_upload_id AS current_upload_id, o.name AS organiser,
                         u.full_name AS changed_by, r.full_name AS reviewed_by
                    FROM event_poster_changes c JOIN events e ON e.id = c.event_id JOIN organisers o ON o.id = c.organiser_id
                    LEFT JOIN users u ON u.id = c.changed_by LEFT JOIN users r ON r.id = c.reviewed_by
                   ORDER BY CASE WHEN c.status = 'new' THEN 0 ELSE 1 END, c.created_at DESC LIMIT 100");
    return ['changes' => $list];
});
route('POST', '/api/admin/poster-changes/:id/:decision', function ($a) {
    $u = adm_admin_or_support();
    if (!in_array($a['decision'], ['ok', 'revert'], true)) throw not_found('Unknown decision.');
    $c = row("SELECT * FROM event_poster_changes WHERE id = ?", [$a['id']]);
    if (!$c) throw not_found('Poster change not found.');
    if ($c['status'] !== 'new') throw conflict('This poster change has already been dealt with.', 'already_reviewed');
    $event = row('SELECT * FROM events WHERE id = ?', [$c['event_id']]);
    if ($a['decision'] === 'revert' && $event['image_upload_id'] !== $c['new_upload_id']) throw conflict('The organiser has changed the poster again since. Check the newer change instead.', 'poster_changed_again');
    tx(function () use ($a, $c, $u) {
        if ($a['decision'] === 'revert') q('UPDATE events SET image_upload_id = ?, updated_at = ? WHERE id = ? AND image_upload_id = ?', [$c['old_upload_id'], now_iso(), $c['event_id'], $c['new_upload_id']]);
        q("UPDATE event_poster_changes SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ? AND status = 'new'", [$a['decision'] === 'revert' ? 'reverted' : 'ok', $u['id'], now_iso(), $c['id']]);
    });
    audit($a['decision'] === 'revert' ? 'event.poster_reverted' : 'event.poster_checked', ['actor' => $u, 'entityType' => 'event', 'entityId' => $c['event_id'], 'organiserId' => $c['organiser_id'], 'details' => ['change' => $c['id']]]);
    if ($a['decision'] === 'revert') {
        $people = rows("SELECT u.id, u.email, u.full_name FROM organiser_members m JOIN users u ON u.id = m.user_id WHERE m.organiser_id = ? AND (m.role IN ('owner','manager') OR u.id = ?) AND u.status = 'active'", [$c['organiser_id'], $c['changed_by']]);
        foreach ($people as $p) outbox_enqueue(['to' => $p['email'], 'userId' => $p['id']] + tpl('posterReverted', ['name' => $p['full_name'], 'event' => $event, 'organiserId' => $c['organiser_id']]));
    }
    return ['status' => $a['decision'] === 'revert' ? 'reverted' : 'ok'];
});

// Website visitors (lib/analytics.php): ?days=7|30|90|365.
route('GET', '/api/admin/analytics', function () {
    adm_any();
    return an_site((int) (qs('days') ?: 30));
});
route('GET', '/api/admin/subscribers', function () {
    $u = adm_admin_or_support();
    if (qs('format') === 'csv') {
        $st = q("SELECT email, status, source, created_at, confirmed_at, unsubscribed_at FROM newsletter_subscribers ORDER BY created_at");
        $out = "email,status,source,signed_up,confirmed,unsubscribed\n";
        $n = 0;
        while ($r = $st->fetch(PDO::FETCH_NUM)) { $out .= implode(',', array_map('org_csv_esc', $r)) . "\n"; $n++; }
        $st->closeCursor();
        audit('subscribers.exported', ['actor' => $u, 'entityType' => 'newsletter', 'details' => ['rows' => $n]]);
        return raw_out($out, 'text/csv; charset=utf-8', 200, ['Content-Disposition' => 'attachment; filename="ticketroom-subscribers.csv"']);
    }
    $q = str_replace(['%', '_', '\\'], '', mb_substr(trim((string) qs('q', '')), 0, 80));
    $counts = ['subscribed' => 0, 'pending' => 0, 'unsubscribed' => 0];
    foreach (rows('SELECT status, count(*) AS n FROM newsletter_subscribers GROUP BY status') as $r) $counts[$r['status']] = (int) $r['n'];
    return [
        'counts' => $counts,
        'subscribers' => rows("SELECT email, status, source, created_at, confirmed_at, unsubscribed_at FROM newsletter_subscribers WHERE (? = '' OR lower(email) LIKE lower(?)) ORDER BY created_at DESC LIMIT 200", [$q, "%$q%"]),
        'issues' => rows('SELECT i.subject, i.recipients, i.created_at, u.full_name AS sent_by FROM newsletter_issues i JOIN users u ON u.id = i.sent_by ORDER BY i.created_at DESC LIMIT 20'),
    ];
});

// Send an update to every confirmed subscriber, or a test to yourself first.
route('POST', '/api/admin/subscribers/send', function () {
    $u = adm_admin();
    $b = check(body(), ['subject' => R::str(['min' => 3, 'max' => 150]), 'message' => R::text(['min' => 10, 'max' => 10000]), 'test' => R::bool()]);
    $B = base_url();
    if ($b['test']) {
        limit('newstest', 20, 3600, $u['id']);
        outbox_enqueue(['to' => $u['email'], 'userId' => $u['id'], 'kind' => 'marketing'] + tpl('newsletterUpdate', ['subject' => '[Test] ' . $b['subject'], 'message' => $b['message'], 'unsubscribeUrl' => "$B/unsubscribe"]));
        return ['ok' => true, 'test' => true, 'to' => $u['email']];
    }
    limit('newssend', 5, 86400, $u['id']);
    $n = tx(function () use ($u, $b, $B) {
        $id = uuid();
        $n = 0;
        foreach (rows("SELECT id, email FROM newsletter_subscribers WHERE status = 'subscribed'") as $s) {
            outbox_enqueue(['to' => $s['email'], 'kind' => 'marketing'] + tpl('newsletterUpdate', ['subject' => $b['subject'], 'message' => $b['message'],
                'unsubscribeUrl' => "$B/unsubscribe?t=" . sign_link(['n' => $s['id']], 365 * 86400)]));
            $n++;
        }
        if (!$n) throw conflict('There are no confirmed subscribers yet.', 'no_subscribers');
        insert('newsletter_issues', ['id' => $id, 'subject' => $b['subject'], 'body' => $b['message'], 'recipients' => $n, 'sent_by' => $u['id'], 'created_at' => now_iso()]);
        audit('newsletter.sent', ['actor' => $u, 'entityType' => 'newsletter', 'entityId' => $id, 'details' => ['recipients' => $n, 'subject' => $b['subject']]]);
        return $n;
    });
    return ['ok' => true, 'recipients' => $n];
});

// ============================================================== QR code maker
// What the social post maker needs about one event (assets/social.js).
route('GET', '/api/admin/events/:id/social', function ($a) {
    adm_any();
    $e = row('SELECT e.id, e.title, e.slug, e.status, e.starts_at, e.ends_at, e.venue_name, e.city, e.province, e.image_upload_id, e.age_restriction, e.is_private, o.name AS organiser_name
                FROM events e JOIN organisers o ON o.id = e.organiser_id WHERE e.id = ?', [$a['id']]);
    if (!$e) throw not_found('Event not found.');
    if ((int) $e['is_private'] === 1) throw conflict('This event is private: the organiser chose to share it only by its link, so it is not posted on TicketRoom social media.', 'event_private');
    unset($e['is_private']);
    $types = rows("SELECT price_cents, quantity_total, quantity_sold, quantity_held FROM ticket_types WHERE event_id = ? AND status = 'on_sale'", [$e['id']]);
    $open = array_filter($types, fn($t) => (int) $t['quantity_sold'] + (int) $t['quantity_held'] < (int) $t['quantity_total']);
    $prices = array_map(fn($t) => (int) $t['price_cents'], $open ?: $types);
    $free = $types && max(array_map(fn($t) => (int) $t['price_cents'], $types)) === 0;
    $paid = array_filter($prices, fn($p) => $p > 0);
    return ['event' => $e, 'url' => base_url() . '/events/' . $e['slug'], 'free' => $free, 'soldOut' => (bool) $types && !$open,
        'priceFromCents' => $free || !$paid ? null : min($paid)];
});

route('POST', '/api/admin/qr', function () {
    $u = adm_any();
    limit('adminqr', 120, 60, $u['id']);
    $b = check(body(), ['text' => R::text(['max' => 1200]), 'dark' => R::str(['optional' => true, 'max' => 7]),
        'light' => R::str(['optional' => true, 'max' => 7]), 'ecc' => R::oneOf(['M', 'Q', 'H'], ['optional' => true, 'fallback' => 'M'])]);
    return ['svg' => qr_for_people($b['text'], $b)];
});

// ---- AI Chatbot (Gemini): status, usage, settings, connection test and the emergency stop.
route('GET', '/api/admin/ai', function () {
    adm_any();
    return ['settings' => settings_all(true)['ai'], 'report' => ai_report(), 'guard' => settings_all()['aiguard'], 'guardReport' => aig_report()];
});
// ---- AI Chatbot, Security & abuse (lib/aiguard.php) ----------------------------
// The protection settings, the daily and monthly question limits and the
// Turnstile keys (the secret is write-only and stored encrypted).
route('PUT', '/api/admin/ai/guard', function () {
    $u = adm_admin();
    $b = body();
    $lim = check($b, ['dailyLimit' => R::int(['min' => 0, 'max' => 100000]), 'monthlyLimit' => R::int(['min' => 0, 'max' => 3000000]),
        'turnstileSiteKey' => R::str(['optional' => true, 'max' => 100]), 'turnstileSecretKey' => R::str(['optional' => true, 'max' => 100]), 'clearTurnstile' => R::bool(['optional' => true, 'fallback' => false])]);
    $site = trim((string) ($lim['turnstileSiteKey'] ?? ''));
    $secret = trim((string) ($lim['turnstileSecretKey'] ?? ''));
    if ($site !== '' && !preg_match('/^[0-9A-Za-z_-]{10,100}$/', $site)) throw invalid(['turnstileSiteKey' => 'That does not look like a Turnstile site key. Copy it again from Cloudflare.']);
    if ($secret !== '' && !preg_match('/^[0-9A-Za-z_-]{10,100}$/', $secret)) throw invalid(['turnstileSecretKey' => 'That does not look like a Turnstile secret key. Copy it again from Cloudflare.']);
    tx(function () use ($u, $b, $lim, $site, $secret) {
        setting_set($u, 'aiguard', $b['guard'] ?? null);
        ai_settings_save(['dailyLimit' => $lim['dailyLimit'], 'monthlyLimit' => $lim['monthlyLimit']], $u['id']);
        if ($lim['clearTurnstile']) integration_save('turnstile', ['siteKey' => ''], ['secretKey'], $u['id']);
        elseif ($site !== '' || $secret !== '') integration_save('turnstile', array_filter(['siteKey' => $site, 'secretKey' => $secret], fn($v) => $v !== ''), [], $u['id']);
    });
    $GLOBALS['TR_INTEG_RESET'] = true;
    audit('ai.guard_saved', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => 'aiguard', 'details' => ['turnstile' => aig_check_mode(), 'dailyLimit' => $lim['dailyLimit'], 'monthlyLimit' => $lim['monthlyLimit']]]);
    return ['guard' => settings_all(true)['aiguard'], 'guardReport' => aig_report(), 'settings' => settings_all()['ai']];
});
route('POST', '/api/admin/ai/guard/test', function () {
    $u = adm_admin();
    limit('aiguardtest', 20, 600, $u['id']);
    $r = aig_turnstile_test();
    audit('ai.turnstile_tested', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => 'aiguard', 'details' => ['ok' => $r['ok']]]);
    return $r;
});
// Temporary blocks: any admin or support person can lift one, or all.
route('POST', '/api/admin/ai/blocks/:id/lift', function ($a) {
    $u = require_role('admin', 'support');
    if (!aig_lift((string) $a['id'], $u)) throw not_found('That block has ended or was lifted already.');
    return ['guardReport' => aig_report()];
});
route('POST', '/api/admin/ai/blocks/lift-all', function () {
    $u = require_role('admin', 'support');
    foreach (rows('SELECT id FROM ai_blocks WHERE lifted_at IS NULL AND expires_at > ?', [now_iso()]) as $r) aig_lift($r['id'], $u);
    return ['guardReport' => aig_report()];
});
route('POST', '/api/admin/ai/test', function () {
    $u = adm_admin();
    limit('aitest', 10, 600, $u['id']);
    $r = ai_test_connection();
    audit('ai.connection_tested', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => 'ai', 'details' => ['ok' => $r['ok'], 'model' => ai_model()]]);
    return $r;
});
// The connection check, one step per request (see ai_check), and its log.
route('POST', '/api/admin/ai/check', function () {
    $u = adm_admin();
    limit('aicheck', 60, 600, $u['id']);
    $b = check(body(), ['step' => R::oneOf(AI_CHECK_STEPS)]);
    @set_time_limit(AI_CHECK_SECONDS * 2 + 30);
    $r = ai_check($b['step'], $u);
    if ($b['step'] === 'full' || !$r['ok']) audit('ai.connection_checked', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => 'ai', 'details' => ['step' => $b['step'], 'ok' => $r['ok'], 'note' => $r['note'] ?? null, 'model' => ai_model()]]);
    return $r;
});
route('GET', '/api/admin/ai/log', function () {
    adm_admin();
    return ['entries' => ai_log_tail(30)];
});
// Any admin or support person can stop every AI answer at once; only an admin turns it back on.
function adm_ai_stop(array $u, bool $stop): array
{
    $cur = settings_all(true)['ai'];
    $next = array_merge($cur, ['stopped' => $stop, 'stoppedAt' => $stop ? now_iso() : null, 'stoppedBy' => $stop ? $u['fullName'] : null]);
    q('INSERT INTO site_settings (key, value, updated_by, updated_at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at',
        ['ai', json_encode($next, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), $u['id'], now_iso()]);
    audit($stop ? 'ai.emergency_stop' : 'ai.restarted', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => 'ai']);
    return settings_all(true)['ai'];
}
route('POST', '/api/admin/ai/stop', function () {
    $u = require_role('admin', 'support');
    return ['settings' => adm_ai_stop($u, true)];
});
route('POST', '/api/admin/ai/start', function () {
    $u = adm_admin();
    return ['settings' => adm_ai_stop($u, false)];
});
