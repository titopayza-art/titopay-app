<?php
// AI Copilot: executive briefing, sales analysis, proactive insights, the
// fallback when Gemini cannot answer, and the live checks against Gemini.
// Every figure is worked out here from the records (orders, ticket types,
// payouts and the ledger), never by the model. Each briefing section stands
// alone: if one source fails, the rest still shows and the gap is named.
declare(strict_types=1);

function cop_safe(string $label, callable $fn, array &$missing, $default = [])
{
    try { return $fn(); }
    catch (Throwable $e) { error_log('[copilot] ' . $label . ' unavailable: ' . $e->getMessage()); $missing[] = $label; return $default; }
}

// ---- money from the books ------------------------------------------------------------
// TicketRoom revenue is TicketRoom's own income (booking fees, commission,
// service fees and other platform income). The organisers' share is what
// their events earned in the period after refunds, before payouts.
function cop_money_split(array $r): array
{
    $x = row("SELECT
        COALESCE(SUM(CASE WHEN l.account = 'revenue:booking_fees' THEN l.amount_cents ELSE 0 END),0) AS booking,
        COALESCE(SUM(CASE WHEN l.account = 'revenue:commission' THEN l.amount_cents ELSE 0 END),0) AS commission,
        COALESCE(SUM(CASE WHEN l.account = 'revenue:service_fees' THEN l.amount_cents ELSE 0 END),0) AS service,
        COALESCE(SUM(CASE WHEN l.account LIKE 'revenue:%' THEN l.amount_cents ELSE 0 END),0) AS platform,
        COALESCE(SUM(CASE WHEN l.account LIKE 'organiser:%:event:%' AND j.kind NOT IN ('payout','payout_reversal') THEN l.amount_cents ELSE 0 END),0) AS organisers
        FROM ledger_entries l JOIN ledger_journals j ON j.id = l.journal_id WHERE j.created_at >= ? AND j.created_at < ?", [$r['fromIso'], $r['toIso']]) ?: [];
    $c = fn($k) => -(int) ($x[$k] ?? 0);
    return ['bookingFees' => $c('booking'), 'commission' => $c('commission'), 'serviceFees' => $c('service'),
        'otherPlatform' => $c('platform') - $c('booking') - $c('commission') - $c('service'), 'ticketRoom' => $c('platform'), 'organisers' => $c('organisers')];
}
function cop_settlements(array &$missing): array
{
    $p = []; foreach (rows("SELECT status, COUNT(*) AS n, COALESCE(SUM(amount_cents),0) AS c FROM payouts WHERE status IN ('requested','approved') GROUP BY status") as $x) $p[$x['status']] = ['count' => (int) $x['n'], 'cents' => (int) $x['c']];
    return ['payoutsRequested' => $p['requested'] ?? ['count' => 0, 'cents' => 0], 'payoutsApproved' => $p['approved'] ?? ['count' => 0, 'cents' => 0],
        'reconOpen' => cop_safe('Reconciliation items', fn() => (int) val('SELECT count(*) FROM recon_items WHERE resolved = 0'), $missing, null),
        'bookExceptions' => cop_safe('Book checks', fn() => count(array_filter(ledger_exceptions(), fn($e) => ($e['severity'] ?? '') === 'error')), $missing, null)];
}

// ---- events -------------------------------------------------------------------------
function cop_upcoming(int $days, int $limit): array
{
    return array_map(fn($e) => ['ref' => $e['ref'], 'title' => $e['title'], 'starts' => $e['starts_at'], 'sold' => (int) $e['sold'], 'capacity' => (int) $e['cap'], 'available' => (int) $e['avail']],
        rows("SELECT e.ref, e.title, e.starts_at,
                     COALESCE((SELECT SUM(quantity_sold) FROM ticket_types WHERE event_id = e.id),0) AS sold,
                     COALESCE((SELECT SUM(quantity_total) FROM ticket_types WHERE event_id = e.id),0) AS cap,
                     COALESCE((SELECT SUM(CASE WHEN quantity_total - quantity_sold - quantity_held > 0 THEN quantity_total - quantity_sold - quantity_held ELSE 0 END) FROM ticket_types WHERE event_id = e.id AND status = 'on_sale'),0) AS avail
                FROM events e WHERE e.status = 'published' AND e.is_test = 0 AND e.starts_at > ? AND e.starts_at < ? ORDER BY e.starts_at LIMIT " . (int) $limit, [now_iso(), iso_in($days * 86400)]));
}
// Best sellers over the last 30 days, and upcoming events (next 30 days) with the lowest share sold.
function cop_performance(bool $money): array
{
    $best = array_map(fn($x) => ['event' => $x['label'], 'orders' => $x['orders'], 'tickets' => $x['tickets']] + ($money ? ['gmvCents' => $x['gmv']] : []),
        array_slice(cop_sales(cop_range(null, null, 30), 'event')['rows'], 0, 5));
    $under = [];
    foreach (rows("SELECT e.ref, e.title, e.starts_at, SUM(t.quantity_sold) AS sold, SUM(t.quantity_total) AS total
                     FROM events e JOIN ticket_types t ON t.event_id = e.id AND t.status <> 'hidden'
                    WHERE e.status = 'published' AND e.is_test = 0 AND e.starts_at > ? AND e.starts_at < ?
                    GROUP BY e.id, e.ref, e.title, e.starts_at HAVING SUM(t.quantity_total) > 0
                    ORDER BY SUM(t.quantity_sold) * 1.0 / SUM(t.quantity_total), e.starts_at LIMIT 8", [now_iso(), iso_in(30 * 86400)]) as $e) {
        $pct = (int) round(100 * (int) $e['sold'] / max(1, (int) $e['total']));
        if ($pct < 50) $under[] = ['event' => $e['ref'] . ' ' . $e['title'], 'starts' => ai_when($e['starts_at']), 'daysLeft' => max(0, (int) floor((to_unix($e['starts_at']) - time()) / 86400)), 'sold' => (int) $e['sold'], 'total' => (int) $e['total'], 'soldPercent' => $pct];
    }
    return ['best' => $best, 'under' => array_slice($under, 0, 5)];
}
function cop_outstanding_orders(): array
{
    return ['paidWithoutTickets' => (int) val("SELECT count(*) FROM orders WHERE status = 'paid_unfulfilled' AND test = 0"),
        'awaitingPayment' => (int) val("SELECT count(*) FROM orders WHERE status = 'pending_payment' AND test = 0 AND (expires_at IS NULL OR expires_at > ?)", [now_iso()]),
        'failedToday' => (int) val("SELECT count(*) FROM orders WHERE status = 'failed' AND test = 0 AND created_at >= ?", [cop_day_start(an_day())])];
}

// ---- the briefing ---------------------------------------------------------------------
function cop_exec_briefing(array $u): array
{
    $miss = [];
    $money = has_role($u, 'admin', 'finance');
    $out = ['generatedAt' => now_iso(), 'day' => an_day(), 'money' => $money];
    $today = cop_range(an_day(), an_day());
    if ($money) {
        $t = fn($r) => cop_sales($r, 'day')['totals'];
        $out['sales'] = cop_safe('Sales figures', fn() => ['today' => $t($today), 'yesterday' => $t(cop_range(an_day(time() - 86400), an_day(time() - 86400))),
            'week' => $t(cop_range(null, null, 7)), 'prevWeek' => $t(cop_range(an_day(time() - 13 * 86400), an_day(time() - 7 * 86400)))], $miss, null);
        $out['revenue'] = cop_safe('Revenue from the books (ledger)', fn() => ['today' => cop_money_split($today), 'week' => cop_money_split(cop_range(null, null, 7))], $miss, null);
        $out['settlements'] = cop_safe('Payouts and settlements', fn() => cop_settlements($miss), $miss, null);
    }
    $out['upcoming'] = cop_safe('Upcoming events', fn() => cop_upcoming(14, 10), $miss, []);
    $out['lowStock'] = cop_safe('Stock running low', fn() => array_slice(cop_inventory('low', 60), 0, 10), $miss, []);
    $out['soldOut'] = cop_safe('Sold-out items', fn() => count(cop_inventory('sold_out', 60)), $miss, 0);
    $out['slow'] = cop_safe('Slow sellers', fn() => array_slice(cop_inventory('slow', 14), 0, 8), $miss, []);
    $out['performance'] = cop_safe('Event performance', fn() => cop_performance($money), $miss, ['best' => [], 'under' => []]);
    $out['orders'] = cop_safe('Outstanding orders', fn() => cop_outstanding_orders(), $miss, null);
    $out['queue'] = cop_ops($u, $miss);
    $out['unusual'] = $money ? cop_safe('Unusual transactions', fn() => cop_unusual(7), $miss, []) : [];
    $out['insights'] = cop_insights($u, $out, $miss);
    $out['recommendations'] = array_slice(array_map(fn($i) => $i['text'], array_filter($out['insights'], fn($i) => $i['level'] !== 'info')), 0, 10);
    if (count($out['recommendations']) < 10) foreach ($out['insights'] as $i) if ($i['level'] === 'info' && count($out['recommendations']) < 10) $out['recommendations'][] = $i['text'];
    $out['unavailable'] = array_values(array_unique($miss));
    return $out;
}

// Risks and opportunities, each with the reason and where to act. $b is the
// briefing so far (no figure is read twice); only what the role may see.
function cop_insights(array $u, array $b, array &$miss): array
{
    $money = has_role($u, 'admin', 'finance');
    $out = [];
    $add = function (string $level, string $area, string $text, string $link = '') use (&$out) { $out[] = ['level' => $level, 'area' => $area, 'text' => $text, 'link' => $link]; };
    if ($n = (int) ($b['orders']['paidWithoutTickets'] ?? 0)) $add('high', 'Orders', "$n paid " . ($n === 1 ? 'order has' : 'orders have') . ' no tickets yet. Reissue them from Customer lookup.', '#/lookup');
    if (has_role($u, 'admin', 'support')) {
        $n = (int) cop_safe('Support cases', fn() => (int) val("SELECT count(*) FROM support_cases WHERE status IN ('open','in_progress') AND due_at IS NOT NULL AND due_at < ?", [now_iso()]), $miss, 0);
        if ($n) $add('high', 'Support', "$n support " . ($n === 1 ? 'case is' : 'cases are') . ' past the promised reply time.', '#/support');
    }
    if ($money) {
        $n = (int) cop_safe('Refunds', fn() => (int) val("SELECT count(*) FROM refunds WHERE status = 'failed'"), $miss, 0);
        if ($n) $add('high', 'Refunds', "$n " . ($n === 1 ? 'refund' : 'refunds') . ' failed at the payment provider and need a manual check.', '#/refunds');
        $spike = cop_safe('Refund trend', function () {
            $w = row('SELECT count(*) AS n, COALESCE(SUM(amount_cents),0) AS c FROM refunds WHERE created_at >= ?', [iso_in(-7 * 86400)]);
            $p = (int) val('SELECT count(*) FROM refunds WHERE created_at >= ? AND created_at < ?', [iso_in(-35 * 86400), iso_in(-7 * 86400)]);
            return ['n' => (int) $w['n'], 'c' => (int) $w['c'], 'weekly' => $p / 4];
        }, $miss, null);
        if ($spike && $spike['n'] >= 3 && $spike['n'] > 2 * max(1, $spike['weekly'])) $add('medium', 'Refunds', "{$spike['n']} refunds (" . cop_r($spike['c']) . ') were requested in the last 7 days, against about ' . (int) round($spike['weekly']) . ' a week in the four weeks before.', '#/refunds');
        $st = $b['settlements'] ?? null;
        if ($st && $st['bookExceptions']) $add('high', 'Settlements', "{$st['bookExceptions']} book " . ($st['bookExceptions'] === 1 ? 'check fails' : 'checks fail') . ' (Finance, Ledger). Settle these before the next payouts.', '#/ledger');
        if ($st && $st['reconOpen']) $add('medium', 'Settlements', "{$st['reconOpen']} reconciliation " . ($st['reconOpen'] === 1 ? 'item is' : 'items are') . ' not resolved yet.', '#/reconciliation');
        if ($st && ($st['payoutsRequested']['count'] || $st['payoutsApproved']['count'])) $add('info', 'Settlements', $st['payoutsRequested']['count'] . ' payouts requested (' . cop_r($st['payoutsRequested']['cents']) . ') and ' . $st['payoutsApproved']['count'] . ' approved but not paid (' . cop_r($st['payoutsApproved']['cents']) . ').', '#/payouts');
        if ($n = count($b['unusual'] ?? [])) $add('medium', 'Transactions', "$n " . ($n === 1 ? 'transaction is' : 'transactions are') . ' worth a second look (unusual activity, last 7 days).', '');
    }
    foreach (array_slice($b['lowStock'] ?? [], 0, 4) as $x) $add('medium', 'Stock', "{$x['item']} ({$x['event']}) is nearly sold out: {$x['available']} of {$x['total']} left. Consider a new release or more stock.", '#/events');
    $under = array_slice($b['performance']['under'] ?? [], 0, 3);
    foreach ($under as $x) $add('medium', 'Sales', "{$x['event']} is {$x['soldPercent']}% sold and " . ($x['daysLeft'] < 1 ? 'starts within a day' : ($x['daysLeft'] === 1 ? 'starts in 1 day' : "starts in {$x['daysLeft']} days")) . '. Consider a promo code or a social post.', '#/events');
    foreach (array_slice(array_filter($b['slow'] ?? [], fn($x) => !in_array($x['event'], array_column($under, 'event'), true)), 0, 3) as $x) $add('medium', 'Sales', "{$x['item']} ({$x['event']}) is {$x['soldPercent']}% sold with the event close.", '#/events');
    if (($b['soldOut'] ?? 0) > 0) $add('info', 'Opportunity', "{$b['soldOut']} ticket types or extras are sold out in the next 60 days. Where demand is still there, a new release may sell.", '#/events');
    foreach ($b['queue'] ?? [] as $q) $add('info', 'Team', "{$q['count']} × {$q['task']} waiting.", $q['link']);
    if (has_role($u, 'admin')) {
        foreach (cop_safe('Event details check', fn() => rows("SELECT ref, title, description, image_upload_id, venue_name FROM events WHERE status = 'published' AND is_test = 0 AND starts_at > ? ORDER BY starts_at LIMIT 200", [now_iso()]), $miss, []) as $e) {
            $gap = array_keys(array_filter(['a description' => trim(strip_tags((string) $e['description'])) === '', 'a poster' => empty($e['image_upload_id']), 'a venue' => trim((string) $e['venue_name']) === '']));
            if ($gap && count(array_filter($out, fn($o) => $o['area'] === 'Event details')) < 5) $add('info', 'Event details', "{$e['ref']} {$e['title']} has no " . implode(' or ', $gap) . '.', '#/events');
        }
    }
    $rank = ['high' => 0, 'medium' => 1, 'info' => 2];
    usort($out, fn($a, $c) => $rank[$a['level']] <=> $rank[$c['level']]);
    return array_slice($out, 0, 30);
}

// ---- tools ---------------------------------------------------------------------------
function cop_t_executive_briefing(array $a, array &$ctx): array
{
    $b = cop_exec_briefing($ctx['user']);
    $out = ['day' => $b['day'], 'source' => 'TicketRoom records as they are now; test events and test payments left out.'];
    if ($b['money'] && $b['sales']) {
        $t = $b['sales']['today']; $rv = $b['revenue']['today'] ?? null;
        $items = [['Paid orders today', (string) $t['orders']], ['Tickets today', (string) $t['tickets']], ['GMV today', cop_r($t['gmv'])]];
        if ($rv) array_push($items, ['TicketRoom booking fees', cop_r($rv['bookingFees'])], ['TicketRoom revenue', cop_r($rv['ticketRoom'])], ['Organisers\' share', cop_r($rv['organisers'])]);
        cop_block($ctx, ['type' => 'stats', 'title' => 'Today, ' . $b['day'], 'items' => $items]);
        $fmt = fn($x) => ['paidOrders' => $x['orders'], 'tickets' => $x['tickets'], 'gmv' => cop_r($x['gmv']), 'bookingFeesCharged' => cop_r($x['fees']), 'discounts' => cop_r($x['discounts']), 'refundedOfTheseOrders' => cop_r($x['refunded'])];
        $out['sales'] = ['today' => $fmt($t), 'yesterday' => $fmt($b['sales']['yesterday']), 'last7Days' => $fmt($b['sales']['week']), 'previous7Days' => $fmt($b['sales']['prevWeek'])];
        if ($b['revenue']) $out['revenueFromBooks'] = array_map(fn($v) => ['ticketRoomRevenue' => cop_r($v['ticketRoom']), 'bookingFees' => cop_r($v['bookingFees']), 'commission' => cop_r($v['commission']), 'serviceFees' => cop_r($v['serviceFees']), 'otherPlatformIncome' => cop_r($v['otherPlatform']), 'organisersShare' => cop_r($v['organisers'])], $b['revenue']);
    }
    if ($b['upcoming']) {
        cop_block($ctx, ['type' => 'table', 'title' => 'Events in the next 14 days', 'columns' => ['Reference', 'Event', 'Starts', 'Sold', 'Capacity', 'Available now'],
            'rows' => array_map(fn($e) => [$e['ref'], $e['title'], ai_when($e['starts']), $e['sold'], $e['capacity'], $e['available']], $b['upcoming'])]);
        foreach (array_slice($b['upcoming'], 0, 6) as $e) cop_ref($ctx, $e['ref'] . ' ' . $e['title']);
    }
    $out['upcoming'] = array_map(fn($e) => ['ref' => $e['ref'], 'title' => $e['title'], 'starts' => ai_when($e['starts']), 'sold' => $e['sold'], 'capacity' => $e['capacity'], 'availableNow' => $e['available']], $b['upcoming']);
    $p = $b['performance'];
    if ($p['best']) cop_block($ctx, ['type' => 'table', 'title' => 'Best sellers, last 30 days', 'columns' => array_merge(['Event', 'Orders', 'Tickets'], $b['money'] ? ['GMV'] : []),
        'rows' => array_map(fn($x) => array_merge([$x['event'], $x['orders'], $x['tickets']], $b['money'] ? [cop_r($x['gmvCents'])] : []), $p['best'])]);
    if ($p['under']) cop_block($ctx, ['type' => 'table', 'title' => 'Selling slowly, next 30 days', 'columns' => ['Event', 'Starts', 'Sold', 'Of', 'Sold %'],
        'rows' => array_map(fn($x) => [$x['event'], $x['starts'], $x['sold'], $x['total'], $x['soldPercent']], $p['under'])]);
    $out['bestSellersLast30Days'] = array_map(fn($x) => isset($x['gmvCents']) ? ['gmv' => cop_r($x['gmvCents'])] + array_diff_key($x, ['gmvCents' => 1]) : $x, $p['best']);
    $out['sellingSlowlyNext30Days'] = $p['under'];
    $out['lowStock'] = array_map(fn($x) => array_intersect_key($x, array_flip(['event', 'item', 'available', 'total', 'soldPercent'])), $b['lowStock']);
    $out['soldOutItemsNext60Days'] = $b['soldOut'];
    $out['outstandingOrders'] = $b['orders'];
    $out['teamQueue'] = $b['queue'];
    if ($b['money'] && $b['settlements']) {
        $s = $b['settlements'];
        $out['settlements'] = ['payoutsRequested' => $s['payoutsRequested']['count'] . ' (' . cop_r($s['payoutsRequested']['cents']) . ')', 'payoutsApprovedNotPaid' => $s['payoutsApproved']['count'] . ' (' . cop_r($s['payoutsApproved']['cents']) . ')',
            'reconciliationItemsOpen' => $s['reconOpen'] ?? 'unavailable', 'failingBookChecks' => $s['bookExceptions'] ?? 'unavailable'];
    }
    if ($b['insights']) cop_block($ctx, ['type' => 'table', 'title' => 'Risks and next steps', 'columns' => ['Priority', 'Area', 'What'],
        'rows' => array_map(fn($i) => [['high' => 'High', 'medium' => 'Medium', 'info' => 'Note'][$i['level']], $i['area'], $i['text']], array_slice($b['insights'], 0, 15))]);
    $out['risksAndNextSteps'] = array_map(fn($i) => ['priority' => $i['level'], 'area' => $i['area'], 'text' => $i['text']], $b['insights']);
    $out['unavailable'] = $b['unavailable'] ?: 'none';
    $out['definitions'] = 'GMV is what buyers paid. TicketRoom revenue is TicketRoom\'s own income (booking fees, commission, service fees). Organisers\' share is what their events earned after refunds, before payouts. None of these is profit.';
    return $out;
}
function cop_t_proactive_insights(array $a, array &$ctx): array
{
    $b = cop_exec_briefing($ctx['user']);
    if ($b['insights']) cop_block($ctx, ['type' => 'table', 'title' => 'Worth acting on', 'columns' => ['Priority', 'Area', 'What'],
        'rows' => array_map(fn($i) => [['high' => 'High', 'medium' => 'Medium', 'info' => 'Note'][$i['level']], $i['area'], $i['text']], $b['insights'])]);
    return ['count' => count($b['insights']), 'items' => array_map(fn($i) => ['priority' => $i['level'], 'area' => $i['area'], 'text' => $i['text'], 'page' => $i['link']], $b['insights']), 'unavailable' => $b['unavailable'] ?: 'none'];
}

// Deeper sales analysis, all from paid orders (test events left out).
function cop_t_sales_analysis(array $a, array &$ctx): array
{
    $view = $a['view'] ?? 'trend';
    $r = cop_range($a['from'] ?? null, $a['to'] ?? null);
    $period = "{$r['from']} to {$r['to']} (South African days; paid orders; test events left out)";
    $evFilter = ''; $evArgs = []; $ev = null;
    if (!empty($a['event'])) { $ev = cop_one_event($a); $evFilter = ' AND o.event_id = ?'; $evArgs = [$ev['id']]; cop_ref($ctx, $ev['ref'] . ' ' . $ev['title']); }
    if ($view === 'trend') {
        $s = cop_sales($r, 'day');
        $days = (int) round((strtotime($r['to']) - strtotime($r['from'])) / 86400) + 1;
        $prev = cop_range(gmdate('Y-m-d', strtotime($r['from']) - $days * 86400), gmdate('Y-m-d', strtotime($r['from']) - 86400));
        $p = cop_sales($prev, 'day')['totals']; $t = $s['totals'];
        $chg = fn($now, $was) => $was ? sprintf('%+d%%', (int) round(100 * ($now - $was) / $was)) : 'n/a';
        if ($s['rows']) cop_block($ctx, ['type' => 'chart', 'title' => 'GMV per day', 'labels' => array_column($s['rows'], 'label'), 'values' => array_map(fn($x) => $x['gmv'] / 100, $s['rows']), 'unit' => 'rand']);
        cop_block($ctx, ['type' => 'stats', 'title' => "{$r['from']} to {$r['to']} against the $days days before", 'items' => [['GMV', cop_r($t['gmv']) . ' (' . $chg($t['gmv'], $p['gmv']) . ')'], ['Paid orders', $t['orders'] . ' (' . $chg($t['orders'], $p['orders']) . ')'], ['Tickets', $t['tickets'] . ' (' . $chg($t['tickets'], $p['tickets']) . ')']]]);
        return ['period' => $period, 'comparedWith' => "{$prev['from']} to {$prev['to']}", 'now' => ['gmv' => cop_r($t['gmv']), 'orders' => $t['orders'], 'tickets' => $t['tickets']], 'before' => ['gmv' => cop_r($p['gmv']), 'orders' => $p['orders'], 'tickets' => $p['tickets']],
            'change' => ['gmv' => $chg($t['gmv'], $p['gmv']), 'orders' => $chg($t['orders'], $p['orders']), 'tickets' => $chg($t['tickets'], $p['tickets'])], 'days' => array_map(fn($x) => ['day' => $x['label'], 'orders' => $x['orders'], 'gmv' => cop_r($x['gmv'])], array_slice($s['rows'], -31))];
    }
    if ($view === 'events') {
        $rows = cop_sales($r, 'event')['rows'];
        $list = array_map(fn($x) => ['event' => $x['label'], 'orders' => $x['orders'], 'tickets' => $x['tickets'], 'gmv' => cop_r($x['gmv']), 'averageOrder' => $x['orders'] ? cop_r(intdiv($x['gmv'], $x['orders'])) : 'n/a', 'refunded' => cop_r($x['refunded'])], $rows);
        cop_block($ctx, ['type' => 'table', 'title' => 'Events compared', 'columns' => ['Event', 'Orders', 'Tickets', 'GMV', 'Average order', 'Refunded'], 'rows' => array_map('array_values', $list)]);
        return ['period' => $period, 'events' => array_slice($list, 0, 30)];
    }
    if ($view === 'ticket_types') {
        $where = $ev ? 't.event_id = ?' : "e.status = 'published' AND e.is_test = 0 AND e.starts_at > ?";
        $types = rows("SELECT t.id, t.name, t.price_cents, t.quantity_total, t.quantity_sold, t.quantity_held, t.status, e.ref, e.title FROM ticket_types t JOIN events e ON e.id = t.event_id WHERE $where ORDER BY e.starts_at, t.sort_order LIMIT 60", $ev ? [$ev['id']] : [now_iso()]);
        $val = [];
        foreach (rows('SELECT oi.ticket_type_id AS id, SUM(oi.quantity) AS q, SUM(oi.quantity * oi.unit_price_cents) AS v FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN events e ON e.id = o.event_id
                        WHERE ' . COP_PAID . " AND o.paid_at >= ? AND o.paid_at < ?$evFilter GROUP BY oi.ticket_type_id", array_merge([$r['fromIso'], $r['toIso']], $evArgs)) as $x) $val[$x['id']] = $x;
        $list = array_map(fn($t) => ['event' => $t['ref'] . ' ' . $t['title'], 'ticketType' => $t['name'], 'price' => cop_r((int) $t['price_cents']), 'soldAllTime' => (int) $t['quantity_sold'], 'total' => (int) $t['quantity_total'],
            'soldPercent' => (int) $t['quantity_total'] ? (int) round(100 * (int) $t['quantity_sold'] / (int) $t['quantity_total']) : 0, 'available' => cop_avail($t), 'soldInPeriod' => (int) ($val[$t['id']]['q'] ?? 0), 'ticketValueInPeriod' => cop_r((int) ($val[$t['id']]['v'] ?? 0)), 'status' => $t['status']], $types);
        cop_block($ctx, ['type' => 'table', 'title' => 'Ticket types', 'columns' => ['Event', 'Ticket type', 'Price', 'Sold', 'Total', 'Sold %', 'Available', 'Sold in period', 'Value in period'],
            'rows' => array_map(fn($x) => [$x['event'], $x['ticketType'], $x['price'], $x['soldAllTime'], $x['total'], $x['soldPercent'], $x['available'], $x['soldInPeriod'], $x['ticketValueInPeriod']], $list)]);
        return ['period' => $period, 'note' => 'Value in period is ticket face value before discounts and fees.', 'ticketTypes' => $list];
    }
    if ($view === 'buyers') {
        $x = row('SELECT COUNT(*) AS orders, COUNT(DISTINCT lower(o.buyer_email)) AS buyers, COALESCE(SUM(o.total_cents),0) AS gmv,
                         COALESCE(SUM((SELECT count(*) FROM tickets t WHERE t.order_id = o.id)),0) AS tickets FROM orders o JOIN events e ON e.id = o.event_id WHERE ' . COP_PAID . " AND o.paid_at >= ? AND o.paid_at < ?$evFilter", array_merge([$r['fromIso'], $r['toIso']], $evArgs));
        $repeat = (int) val('SELECT count(*) FROM (SELECT lower(o.buyer_email) AS em FROM orders o JOIN events e ON e.id = o.event_id WHERE ' . COP_PAID . " AND o.paid_at >= ? AND o.paid_at < ?$evFilter GROUP BY lower(o.buyer_email) HAVING COUNT(*) > 1) x", array_merge([$r['fromIso'], $r['toIso']], $evArgs));
        $started = row("SELECT COUNT(*) AS n, SUM(CASE WHEN o.status IN ('paid','partially_refunded','refunded','paid_unfulfilled') THEN 1 ELSE 0 END) AS paid FROM orders o JOIN events e ON e.id = o.event_id
                         WHERE o.test = 0 AND e.is_test = 0 AND o.created_at >= ? AND o.created_at < ?$evFilter", array_merge([$r['fromIso'], $r['toIso']], $evArgs));
        $o = (int) $x['orders']; $bu = (int) $x['buyers'];
        $res = ['period' => $period, 'paidOrders' => $o, 'buyers' => $bu, 'averageOrder' => $o ? cop_r(intdiv((int) $x['gmv'], $o)) : 'n/a', 'ticketsPerOrder' => $o ? round((int) $x['tickets'] / $o, 2) : 'n/a',
            'repeatBuyers' => $repeat, 'repeatBuyerShare' => $bu ? (int) round(100 * $repeat / $bu) . '%' : 'n/a',
            'checkoutsStarted' => (int) $started['n'], 'checkoutCompletion' => (int) $started['n'] ? (int) round(100 * (int) $started['paid'] / (int) $started['n']) . '%' : 'n/a',
            'note' => 'Checkout completion is paid orders out of checkouts started in the period. Page visits are not recorded here, so visitor conversion is not available.'];
        cop_block($ctx, ['type' => 'stats', 'title' => 'Buyers ' . $r['from'] . ' to ' . $r['to'], 'items' => [['Paid orders', (string) $o], ['Buyers', (string) $bu], ['Average order', (string) $res['averageOrder']], ['Tickets per order', (string) $res['ticketsPerOrder']], ['Repeat buyers', (string) $res['repeatBuyerShare']], ['Checkout completion', (string) $res['checkoutCompletion']]]]);
        return $res;
    }
    if ($view === 'demand') {
        $wd = array_fill(0, 7, 0); $hr = array_fill(0, 24, 0);
        foreach (rows('SELECT substr(o.paid_at, 1, 13) AS h, COUNT(*) AS n FROM orders o JOIN events e ON e.id = o.event_id WHERE ' . COP_PAID . " AND o.paid_at >= ? AND o.paid_at < ?$evFilter GROUP BY substr(o.paid_at, 1, 13)", array_merge([$r['fromIso'], $r['toIso']], $evArgs)) as $x) {
            $ts = strtotime(str_replace('T', ' ', $x['h']) . ':00:00 UTC') + 7200;
            $wd[(int) gmdate('N', $ts) - 1] += (int) $x['n']; $hr[(int) gmdate('G', $ts)] += (int) $x['n'];
        }
        $names = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
        cop_block($ctx, ['type' => 'chart', 'title' => 'Paid orders by weekday', 'labels' => $names, 'values' => $wd, 'unit' => 'orders']);
        cop_block($ctx, ['type' => 'chart', 'title' => 'Paid orders by hour (SAST)', 'labels' => array_map(fn($h) => sprintf('%02d:00', $h), range(0, 23)), 'values' => $hr, 'unit' => 'orders']);
        return ['period' => $period, 'byWeekday' => array_combine($names, $wd), 'byHourSAST' => $hr, 'busiestDay' => array_sum($wd) ? $names[array_search(max($wd), $wd, true)] : 'n/a', 'busiestHour' => array_sum($hr) ? sprintf('%02d:00', array_search(max($hr), $hr, true)) : 'n/a'];
    }
    // forecast: one event, from the last 14 days' pace.
    if (!$ev) throw new CopAsk('Which event should I forecast? Give its name or reference.');
    $sold = (int) val('SELECT count(*) FROM tickets t JOIN orders o ON o.id = t.order_id WHERE t.event_id = ? AND o.status IN (\'paid\',\'partially_refunded\') AND o.test = 0 AND o.paid_at >= ?', [$ev['id'], iso_in(-14 * 86400)]);
    $types = rows("SELECT * FROM ticket_types WHERE event_id = ? AND status <> 'hidden'", [$ev['id']]);
    $soldAll = array_sum(array_map(fn($t) => (int) $t['quantity_sold'], $types)); $total = array_sum(array_map(fn($t) => (int) $t['quantity_total'], $types)); $avail = array_sum(array_map('cop_avail', $types));
    $days = max(0, (int) floor((to_unix($ev['starts_at']) - time()) / 86400));
    $rate = $sold / 14;
    $more = min($avail, (int) floor($rate * $days));
    $res = ['event' => $ev['ref'] . ' ' . $ev['title'], 'starts' => ai_when($ev['starts_at']), 'daysToGo' => $days, 'ticketsSoldSoFar' => $soldAll, 'ticketsOnOffer' => $total, 'availableNow' => $avail,
        'ticketsSoldLast14Days' => $sold, 'pacePerDay' => round($rate, 1), 'projectedMoreByEventDay' => $more, 'projectedTotal' => $soldAll + $more, 'projectedSoldPercent' => $total ? (int) round(100 * ($soldAll + $more) / $total) : 0,
        'assumptions' => 'A straight-line projection: the pace of the last 14 days continues until the event, capped at the tickets available now. It ignores late buying, promotions, new releases and price changes, so treat it as a rough guide, not a promise.'];
    if ($sold === 0) $res['note'] = 'No tickets sold in the last 14 days, so there is no recent pace to project from.';
    cop_block($ctx, ['type' => 'stats', 'title' => 'Forecast for ' . $ev['title'], 'items' => [['Sold so far', "$soldAll of $total"], ['Last 14 days', "$sold tickets"], ['Days to go', (string) $days], ['Projected by the event', ($soldAll + $more) . ' (' . $res['projectedSoldPercent'] . '%)']]]);
    return $res;
}

// ---- when Gemini cannot answer ---------------------------------------------------------
// The figures the question asked for, read straight from the records with the
// same role-checked tools, so the admin is not left with nothing.
function cop_fallback(string $text, array &$ctx): void
{
    $t = mb_strtolower($text);
    $plan = [];
    if (preg_match('/\b(sales?|sold|revenue|gmv|fees?|income|money|turnover)\b/u', $t)) $plan[] = ['sales_report', str_contains($t, 'today') ? ['from' => an_day(), 'to' => an_day()] : (preg_match('/week|7 days/u', $t) ? ['from' => an_day(time() - 6 * 86400), 'to' => an_day()] : [])];
    elseif (preg_match('/brief|overview|attention|summary|how (are|is) (we|business|things)|risk|insight|worry|today/u', $t)) $plan[] = ['executive_briefing', []];
    if (preg_match('/upcoming|coming up|next (event|week|month)|events/u', $t) && !$plan) $plan[] = ['find_events', ['when' => 'upcoming', 'status' => 'published']];
    if (preg_match('/stock|availab|sold out|left|capacity|inventory/u', $t)) $plan[] = ['inventory_status', ['scope' => 'all']];
    if (preg_match('/queue|pending|waiting|tasks?\b|to do/u', $t) && !in_array('executive_briefing', array_column($plan, 0), true)) $plan[] = ['operations_queue', []];
    foreach ($plan as [$n, $args]) if (in_array($n, $ctx['tools'], true)) cop_run_tool($n, $args, $ctx);
}
function cop_err_info(AiError $e): array
{
    return array_filter(['note' => $e->note, 'http' => (int) ($e->info['http'] ?? 0) ?: null, 'status' => (string) ($e->info['status'] ?? '') ?: null, 'reason' => (string) ($e->info['reason'] ?? '') ?: null, 'message' => ai_scrub($e->getMessage(), 300)], fn($v) => $v !== null && $v !== '');
}
function cop_err_detail(AiError $e): string
{
    $i = cop_err_info($e);
    $head = trim(implode(' ', array_filter([isset($i['http']) ? 'HTTP ' . $i['http'] : '', $i['status'] ?? '', $i['reason'] ?? ''])));
    return trim($head . ($head !== '' ? ': ' : '') . ($i['message'] ?? ''));
}

// Compact text of what an answer showed (tables, figures, proposals), so a
// follow-up such as "the first one" or "its VIP tickets" has the context.
function cop_block_digest(array $blocks): string
{
    $out = [];
    foreach (array_slice($blocks, 0, 6) as $b) {
        $type = $b['type'] ?? '';
        if ($type === 'table') {
            $rows = array_slice($b['rows'] ?? [], 0, 8); $lines = [];
            foreach ($rows as $i => $r) $lines[] = ($i + 1) . '. ' . implode(', ', array_map(fn($c) => is_scalar($c) ? mb_substr((string) $c, 0, 70) : '', (array) $r));
            $out[] = ($b['title'] ?? 'Table') . ' (' . implode(', ', $b['columns'] ?? []) . ')' . (count($b['rows'] ?? []) > 8 ? ', first 8 of ' . count($b['rows']) : '') . ":\n" . implode("\n", $lines);
        } elseif ($type === 'stats') $out[] = ($b['title'] ?? 'Figures') . ': ' . implode('; ', array_map(fn($x) => implode(' ', (array) $x), $b['items'] ?? []));
        elseif ($type === 'proposal') $out[] = 'Proposal card: ' . ($b['action']['title'] ?? '') . ' (' . ($b['action']['status'] ?? '') . ')';
    }
    return mb_substr(implode("\n", $out), 0, 2400);
}

// ---- live checks with the real Gemini API ------------------------------------------------
// Run by an admin from AI Copilot, Settings, with the saved key and model. Read-only:
// it asks for the team queue and upcoming events; nothing is proposed or changed.
function cop_live_checks(array $u, array $s): array
{
    $model = cop_model($s);
    $checks = [];
    $run = function (string $name, callable $fn) use (&$checks) {
        $t = microtime(true);
        try { $d = $fn(); $checks[] = ['check' => $name, 'ok' => true, 'ms' => (int) round((microtime(true) - $t) * 1000), 'detail' => $d]; }
        catch (Throwable $e) { $checks[] = ['check' => $name, 'ok' => false, 'ms' => (int) round((microtime(true) - $t) * 1000), 'detail' => $e instanceof AiError ? cop_err_detail($e) : ai_scrub($e->getMessage(), 300)]; }
    };
    $run('Connection', function () use ($model) {
        $GLOBALS['TR_AI_METER'] = cop_meter($model, true);
        try { $r = gemini_call($model, ['contents' => [['role' => 'user', 'parts' => [['text' => 'Reply with the single word OK.']]]], 'generationConfig' => ['maxOutputTokens' => 256]], null, 30, 1); }
        finally { unset($GLOBALS['TR_AI_METER']); }
        $t = trim(implode('', array_map(fn($p) => empty($p['thought']) ? (string) ($p['text'] ?? '') : '', $r['parts'])));
        if ($t === '') throw new RuntimeException('Gemini sent an empty answer (finish reason ' . ($r['finish'] ?: 'none') . ').');
        return 'Gemini answered "' . mb_substr($t, 0, 20) . '".';
    });
    $run('Function call without arguments, then the answer from its result', function () use ($u) {
        $a = cop_answer($u, ['id' => 'live-check', 'context_json' => null], 'What is waiting for the team right now? Use the operations_queue function.', [], false, null, ['history' => []]);
        if (!empty($a['degraded'])) throw new RuntimeException('Gemini failed: ' . ($a['diag']['error']['message'] ?? $a['degraded']));
        if (!in_array('operations_queue', $a['tools'], true)) throw new RuntimeException('Gemini answered without calling the function: ' . mb_substr($a['text'], 0, 120));
        return 'Called ' . implode(', ', $a['tools']) . ' in ' . $a['diag']['rounds'] . ' rounds and answered (' . mb_strlen($a['text']) . ' characters).';
    });
    $run('Follow-up question that refers to the previous answer', function () use ($u) {
        $q1 = 'Which published events are coming up? Use find_events.';
        $a = cop_answer($u, ['id' => 'live-check', 'context_json' => null], $q1, [], false, null, ['history' => []]);
        if (!empty($a['degraded'])) throw new RuntimeException('Gemini failed on the first question: ' . ($a['diag']['error']['message'] ?? $a['degraded']));
        $hist = [['role' => 'user', 'parts' => [['text' => $q1]]], ['role' => 'model', 'parts' => [['text' => $a['text'] . "\n[Shown on screen:\n" . cop_block_digest($a['blocks']) . ']']]]];
        $b = cop_answer($u, ['id' => 'live-check', 'context_json' => null], 'How many tickets has the first one sold so far?', [], false, null, ['history' => $hist]);
        if (!empty($b['degraded'])) throw new RuntimeException('Gemini failed on the follow-up: ' . ($b['diag']['error']['message'] ?? $b['degraded']));
        return 'First answer used ' . (implode(', ', $a['tools']) ?: 'no function') . '; the follow-up used ' . (implode(', ', $b['tools']) ?: 'no function') . ' and answered: "' . mb_substr($b['text'], 0, 160) . '"';
    });
    $ok = !array_filter($checks, fn($c) => !$c['ok']);
    return ['ok' => $ok, 'at' => now_iso(), 'model' => $model, 'keyFp' => ai_key_fp(), 'checks' => $checks];
}

// Feedback and problem reports (lib/feedback.php): the same figures as the admin Feedback page,
// plus the latest open reports with emails and numbers removed.
function cop_t_feedback_summary(array $a, array &$ctx): array
{
    $sum = feedback_summary((int) ($a['days'] ?? 30));
    $recent = rows("SELECT reference, kind, page, message, waiting, created_at FROM feedback WHERE status = 'new' ORDER BY created_at DESC LIMIT 15");
    if ($sum['themes']) cop_block($ctx, ['type' => 'table', 'title' => 'Feedback themes', 'columns' => ['Theme', 'Reports', 'For example'],
        'rows' => array_map(fn ($t) => [$t['name'], $t['count'], implode(', ', $t['refs'])], $sum['themes'])]);
    return $sum + ['recentOpen' => array_map(fn ($r) => ['reference' => $r['reference'], 'kind' => $r['kind'], 'page' => $r['page'], 'when' => ai_when($r['created_at']),
        'waitingForTheirAnswer' => (int) $r['waiting'] === 1, 'WrittenByCustomer' => mb_strimwidth(cop_scrub((string) $r['message']), 0, 240, '…')], $recent)];
}

