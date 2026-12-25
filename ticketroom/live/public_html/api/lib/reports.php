<?php
// Organiser reports (CSV downloads for an event and for all events) and the
// sales update emailed every 5 days while an event is selling. Reports only
// read: nothing here changes or deletes data.
declare(strict_types=1);

const SALES_UPDATE_DAYS = 5;
const REPORT_PAID = "('paid','partially_refunded','refunded')";
const POSTER_ADVICE = 'Posters work best at 1920 × 1080 pixels (16:9, landscape), as a JPEG or WebP under 2 MB. Keep the event name, date and venue in the middle, away from the edges, so nothing is cut off on phones.';

function rep_cell($v): string
{
    $s = (string) ($v ?? '');
    $q = str_replace('"', '""', $s);
    // A cell starting with = + - @ (or tab/CR) would run as a formula in Excel.
    return preg_match('/^[=+\-@\t\r]/', $s) ? "\"'$q\"" : "\"$q\"";
}
function rep_csv(array $header, iterable $rows): string
{
    // A byte-order mark so Excel opens names with accents correctly.
    $out = "\xEF\xBB\xBF" . implode(',', array_map('rep_cell', $header)) . "\r\n";
    foreach ($rows as $r) $out .= implode(',', array_map('rep_cell', array_values($r))) . "\r\n";
    return $out;
}
function rep_rand(int $cents): string { return number_format($cents / 100, 2, '.', ''); }
// Johannesburg time (UTC+2 all year), as people read it.
function rep_time(?string $iso): string { return $iso ? gmdate('Y-m-d H:i', (int) to_unix($iso) + 7200) : ''; }

const REPORT_KINDS = [
    'participants' => 'Participants',
    'sales' => 'Sales by ticket type',
    'daily' => 'Daily sales',
    'orders' => 'Orders',
    'checkins' => 'Check-ins',
    'marketing' => 'Promo codes and tracking links',
    'cashless' => 'Cashless transactions',
];

// One event report as [filename, csv].
function org_event_report(array $event, string $kind, array $opt = []): array
{
    $id = $event['id'];
    $name = fn($k) => "{$event['slug']}-$k-" . gmdate('Y-m-d') . '.csv';
    switch ($kind) {
        case 'sales':
            $rows = [];
            foreach (rows("SELECT tt.id, tt.name, tt.status, tt.price_cents, tt.quantity_total, tt.quantity_sold, tt.quantity_held FROM ticket_types tt WHERE tt.event_id = ? ORDER BY tt.sort_order, tt.price_cents", [$id]) as $t) {
                $issued = row("SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN t.status = 'used' THEN 1 ELSE 0 END),0) AS used, COALESCE(SUM(CASE WHEN t.price_cents = 0 THEN 1 ELSE 0 END),0) AS free
                                 FROM tickets t WHERE t.ticket_type_id = ? AND t.test = 0 AND t.status IN ('valid','used')", [$t['id']]);
                $rev = (int) val("SELECT COALESCE(SUM(oi.quantity * oi.unit_price_cents),0) FROM order_items oi JOIN orders o ON o.id = oi.order_id
                                   WHERE oi.ticket_type_id = ? AND o.status IN " . REPORT_PAID . " AND o.test = 0", [$t['id']]);
                $rows[] = [$t['name'], $t['status'], rep_rand((int) $t['price_cents']), $t['quantity_total'], $issued['n'], max(0, (int) $t['quantity_total'] - (int) $t['quantity_sold'] - (int) $t['quantity_held']),
                    $t['quantity_held'], $issued['free'], rep_rand($rev), $issued['used']];
            }
            return [$name('sales'), rep_csv(['Ticket type', 'Status', 'Price (R)', 'Capacity', 'Tickets issued', 'Remaining', 'Held in checkouts now', 'Free tickets', 'Ticket sales before discounts (R)', 'Checked in'], $rows)];
        case 'daily':
            $first = val("SELECT MIN(paid_at) FROM orders WHERE event_id = ? AND status IN " . REPORT_PAID . " AND test = 0", [$id]);
            $tick = []; $rev = []; $ord = [];
            foreach (rows("SELECT substr(o.paid_at,1,10) AS d, SUM(oi.quantity) AS n FROM orders o JOIN order_items oi ON oi.order_id = o.id
                            WHERE o.event_id = ? AND o.status IN " . REPORT_PAID . " AND o.test = 0 GROUP BY 1", [$id]) as $r) $tick[$r['d']] = (int) $r['n'];
            foreach (rows("SELECT substr(paid_at,1,10) AS d, COUNT(*) AS n, SUM(subtotal_cents - discount_cents) AS c FROM orders
                            WHERE event_id = ? AND status IN " . REPORT_PAID . " AND test = 0 GROUP BY 1", [$id]) as $r) { $ord[$r['d']] = (int) $r['n']; $rev[$r['d']] = (int) $r['c']; }
            $rows = []; $run = 0;
            if ($first) {
                $end = min(time(), (int) to_unix($event['ends_at'] ?: $event['starts_at']));
                for ($t = (int) to_unix(substr($first, 0, 10) . 'T00:00:00Z'), $n = 0; $t <= $end && $n < 1000; $t += 86400, $n++) {
                    $d = gmdate('Y-m-d', $t); $run += $tick[$d] ?? 0;
                    $rows[] = [$d, $ord[$d] ?? 0, $tick[$d] ?? 0, $run, rep_rand($rev[$d] ?? 0)];
                }
            }
            return [$name('daily-sales'), rep_csv(['Date', 'Orders', 'Tickets', 'Tickets to date', 'Sales after discounts (R)'], $rows)];
        case 'orders':
            $st = q("SELECT o.reference, o.created_at, o.paid_at, o.status, o.buyer_name, o.buyer_email, o.buyer_phone,
                            (SELECT COALESCE(SUM(quantity),0) FROM order_items WHERE order_id = o.id) AS tickets,
                            o.subtotal_cents, o.discount_cents, o.fee_cents, o.total_cents, o.refunded_cents, p.code AS promo, l.label AS link, o.test
                       FROM orders o LEFT JOIN promo_codes p ON p.id = o.promo_code_id LEFT JOIN tracking_links l ON l.id = o.tracking_link_id
                      WHERE o.event_id = ? AND o.status <> 'pending_payment' ORDER BY o.created_at", [$id]);
            $gen = (function () use ($st) {
                while ($o = $st->fetch(PDO::FETCH_ASSOC)) yield [$o['reference'], rep_time($o['created_at']), rep_time($o['paid_at']), $o['status'], $o['buyer_name'], $o['buyer_email'], $o['buyer_phone'],
                    $o['tickets'], rep_rand((int) $o['subtotal_cents']), rep_rand((int) $o['discount_cents']), rep_rand((int) $o['fee_cents']), rep_rand((int) $o['total_cents']), rep_rand((int) $o['refunded_cents']),
                    $o['promo'], $o['link'], (int) $o['test'] === 1 ? 'Yes' : ''];
            })();
            return [$name('orders'), rep_csv(['Order', 'Created', 'Paid', 'Status', 'Buyer', 'Email', 'Mobile', 'Tickets', 'Subtotal (R)', 'Discount (R)', 'Service fee (R)', 'Total paid (R)', 'Refunded (R)', 'Promo code', 'Tracking link', 'Test'], $gen)];
        case 'checkins':
            $st = q("SELECT t.code, tt.name AS type, t.holder_name, t.seat_label, t.status, t.admitted_at, o.reference FROM tickets t JOIN ticket_types tt ON tt.id = t.ticket_type_id JOIN orders o ON o.id = t.order_id
                      WHERE t.event_id = ? AND t.test = 0 ORDER BY t.admitted_at IS NULL, t.admitted_at, t.holder_name", [$id]);
            $gen = (function () use ($st) {
                while ($t = $st->fetch(PDO::FETCH_ASSOC)) yield [$t['code'], $t['type'], $t['holder_name'], $t['seat_label'], $t['status'] === 'used' ? 'Checked in' : ($t['status'] === 'valid' ? 'Not yet' : ucfirst((string) $t['status'])), rep_time($t['admitted_at']), $t['reference']];
            })();
            return [$name('check-ins'), rep_csv(['Ticket code', 'Ticket type', 'Holder', 'Seat', 'Check-in', 'Checked in at', 'Order'], $gen)];
        case 'participants':
            // Run clubs, races and sport: one line per entry, for results and timing.
            // Entry details: ASA licences for every report reader; emergency contacts for owners and managers only.
            $asa = !empty($event['ask_asa']); $sos = !empty($event['ask_emergency']) && !empty($opt['emergency']);
            $st = q("SELECT t.race_no, t.holder_name, o.buyer_name, o.buyer_email, o.buyer_phone, tt.name AS type, t.visit_at, t.status, t.admitted_at, t.medal_at, o.reference, o.entry_details
                       FROM tickets t JOIN ticket_types tt ON tt.id = t.ticket_type_id JOIN orders o ON o.id = t.order_id
                      WHERE t.event_id = ? AND t.test = 0 AND t.status IN ('valid','used') ORDER BY t.race_no IS NULL, t.race_no, t.holder_name", [$id]);
            $gen = (function () use ($st, $asa, $sos) {
                while ($t = $st->fetch(PDO::FETCH_ASSOC)) {
                    $d = ($asa || $sos) ? order_entry_read($t['entry_details']) : [];
                    $row = [$t['race_no'] ?? '', $t['holder_name'], $t['buyer_name'], $t['buyer_email'], $t['buyer_phone'], $t['type'], $t['visit_at'] ? substr($t['visit_at'], 0, 10) : '',
                        $t['status'] === 'used' ? 'Yes' : 'No', rep_time($t['admitted_at']), $t['medal_at'] ? 'Yes' : 'No', rep_time($t['medal_at']), $t['reference']];
                    if ($asa) array_push($row, !empty($d['asa']['temporary']) ? 'Temporary licence' : ($d['asa']['number'] ?? ''), $d['asa']['club'] ?? '');
                    if ($sos) array_push($row, $d['emergency']['name'] ?? '', $d['emergency']['phone'] ?? '', $d['emergency']['relation'] ?? '');
                    yield $row;
                }
            })();
            $head = ['Race number', 'Participant', 'Booked by', 'Email', 'Phone', 'Ticket type', 'Session date', 'Checked in', 'Checked in at', 'Medal', 'Medal given at', 'Order'];
            if ($asa) array_push($head, 'ASA licence', 'Club');
            if ($sos) array_push($head, 'Emergency contact', 'Emergency phone', 'Relationship');
            return [$name('participants'), rep_csv($head, $gen)];
        case 'cashless':
            // Every cashless transaction at the event: each item sold, declined and
            // reversed sales, and top-ups. Guests appear as a code unique to this
            // event (never a name or email), so buying patterns can be studied
            // without exposing who bought what. Test money is left out.
            $key = hex2bin(key_hex('data'));
            $guest = function (?string $userId, ?string $tagId) use ($key, $id): string {
                if ($userId) return 'G-' . strtoupper(substr(hash_hmac('sha256', "guest|$id|$userId", $key), 0, 8));
                return $tagId ? 'W-' . strtoupper(substr(hash_hmac('sha256', "band|$id|$tagId", $key), 0, 8)) : '';
            };
            $paid = fn($s) => ($s['paid_from'] ?? null) === 'account' ? 'TicketRoom wallet' : ($s['tag_id'] ? 'Wristband' : 'Event balance');
            $sales = q("SELECT s.id, s.reference, s.created_at, s.status, s.decline_reason, s.total_cents, s.commission_cents, COALESCE(s.user_id, tg.user_id) AS user_id, s.tag_id, s.paid_from, s.reversed_at,
                               v.name AS vendor, t.label AS till
                          FROM terminals t JOIN pos_sales s ON s.terminal_id = t.id JOIN vendors v ON v.id = s.vendor_id LEFT JOIN tags tg ON tg.id = s.tag_id
                         WHERE t.event_id = ? AND s.test = 0 ORDER BY s.created_at, s.reference", [$id]);
            $topups = q("SELECT reference, COALESCE(confirmed_at, created_at) AS at, amount_cents, user_id, NULL AS tag_id, 'Online' AS place, 'card' AS method FROM wallet_topups
                          WHERE event_id = ? AND status = 'confirmed' AND test = 0
                         UNION ALL
                         SELECT reference, created_at AS at, amount_cents, user_id, tag_id, 'Top-up desk' AS place, method FROM desk_topups
                          WHERE event_id = ? AND status = 'confirmed' AND test = 0 ORDER BY at, reference", [$id, $id]);
            $cashouts = q("SELECT reference, created_at, amount_cents, fee_cents, user_id, method FROM wallet_cashouts
                            WHERE event_id = ? AND status = 'paid' AND test = 0 ORDER BY created_at, reference", [$id]);
            $gen = (function () use ($sales, $topups, $cashouts, $guest, $paid) {
                while ($s = $sales->fetch(PDO::FETCH_ASSOC)) {
                    $type = ['confirmed' => 'Sale', 'declined' => 'Declined', 'reversed' => 'Reversed'][$s['status']] ?? $s['status'];
                    $why = ['insufficient_funds' => 'Not enough balance', 'tag_lost' => 'Wristband reported lost', 'tag_blocked' => 'Wristband blocked', 'tag_replaced' => 'Wristband replaced',
                        'tag_unknown' => 'Unknown wristband', 'tag_wrong_event' => 'Wristband for another event', 'pin_required' => 'PIN needed', 'pin_locked' => 'PIN locked', 'pin_not_set' => 'No PIN set',
                        'paycode_expired' => 'Pay code expired', 'paycode_invalid' => 'Pay code not valid', 'account_inactive' => 'Account not active'];
                    $note = $s['status'] === 'declined' ? ($why[$s['decline_reason']] ?? ucfirst(str_replace('_', ' ', (string) $s['decline_reason']))) : ($s['status'] === 'reversed' ? 'Reversed ' . rep_time($s['reversed_at']) : '');
                    $items = $s['status'] === 'declined' ? [] : rows('SELECT name, quantity, unit_price_cents FROM pos_sale_items WHERE sale_id = ? ORDER BY name', [$s['id']]);
                    $base = [rep_time($s['created_at']), $type, $s['reference'], $s['vendor'], $s['till']];
                    $tail = [$paid($s), $guest($s['user_id'], $s['tag_id']), $note];
                    if (!$items) { yield array_merge($base, ['', '', '', rep_rand((int) $s['total_cents']), $s['status'] === 'confirmed' ? rep_rand((int) $s['commission_cents']) : ''], $tail); continue; }
                    foreach ($items as $n => $i) yield array_merge($base, [$i['name'], (int) $i['quantity'], rep_rand((int) $i['unit_price_cents']), rep_rand((int) $i['quantity'] * (int) $i['unit_price_cents']),
                        $n === 0 && $s['status'] === 'confirmed' ? rep_rand((int) $s['commission_cents']) : ''], $tail);
                }
                while ($t = $topups->fetch(PDO::FETCH_ASSOC))
                    yield [rep_time($t['at']), 'Top-up', $t['reference'], $t['place'], '', '', '', '', rep_rand((int) $t['amount_cents']), '', ucfirst((string) $t['method']), $guest($t['user_id'], null), ''];
                while ($c = $cashouts->fetch(PDO::FETCH_ASSOC))
                    yield [rep_time($c['created_at']), 'Balance refund', $c['reference'], '', '', '', '', '', rep_rand((int) $c['amount_cents']), '', $c['method'] === 'eft' ? 'Bank transfer' : 'Cash',
                        $guest($c['user_id'], null), (int) $c['fee_cents'] > 0 ? 'Fee ' . rep_rand((int) $c['fee_cents']) : ''];
            })();
            return [$name('cashless'), rep_csv(['Time', 'Type', 'Reference', 'Vendor', 'Till', 'Item', 'Quantity', 'Unit price', 'Amount', 'TicketRoom commission', 'Paid with', 'Guest', 'Note'], $gen)];
        case 'marketing':
            $rows = [];
            foreach (rows("SELECT l.label, l.code, l.clicks, (SELECT COUNT(*) FROM orders o WHERE o.tracking_link_id = l.id AND o.status IN " . REPORT_PAID . " AND o.test = 0) AS orders,
                                  (SELECT COALESCE(SUM(o.subtotal_cents - o.discount_cents),0) FROM orders o WHERE o.tracking_link_id = l.id AND o.status IN " . REPORT_PAID . " AND o.test = 0) AS rev
                             FROM tracking_links l WHERE l.event_id = ? ORDER BY rev DESC", [$id]) as $l)
                $rows[] = ['Tracking link', $l['label'], $l['code'], $l['clicks'], $l['orders'], rep_rand((int) $l['rev']), ''];
            foreach (rows("SELECT p.code, p.code_type, p.ticket_type_id, p.used_count, p.max_uses, p.active, (SELECT COUNT(*) FROM orders o WHERE o.promo_code_id = p.id AND o.status IN " . REPORT_PAID . " AND o.test = 0) AS orders,
                                  (SELECT COALESCE(SUM(o.discount_cents),0) FROM orders o WHERE o.promo_code_id = p.id AND o.status IN " . REPORT_PAID . " AND o.test = 0) AS disc
                             FROM promo_codes p WHERE p.event_id = ? ORDER BY p.used_count DESC", [$id]) as $p)
                $rows[] = [$p['ticket_type_id'] ? 'Guest code' : ($p['code_type'] === 'voucher' ? 'Voucher' : 'Promo code'), $p['code'], $p['code'], '', $p['orders'], '', rep_rand((int) $p['disc']) . ((int) $p['active'] ? '' : ' (disabled)')];
            return [$name('marketing'), rep_csv(['Kind', 'Name', 'Code', 'Clicks', 'Paid orders', 'Sales (R)', 'Discount given (R)'], $rows)];
    }
    throw not_found('Report not found.');
}

// Every event of an organiser, one row each.
function org_events_report(array $org): array
{
    $rows = [];
    foreach (rows("SELECT e.id, e.title, e.starts_at, e.status, e.capacity, e.is_free FROM events e WHERE e.organiser_id = ? AND COALESCE(e.is_test, 0) = 0 ORDER BY e.starts_at DESC", [$org['id']]) as $e) {
        $t = row("SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN status = 'used' THEN 1 ELSE 0 END),0) AS used FROM tickets WHERE event_id = ? AND test = 0 AND status IN ('valid','used')", [$e['id']]);
        $o = row("SELECT COUNT(*) AS n, COALESCE(SUM(subtotal_cents - discount_cents),0) AS sales, COALESCE(SUM(refunded_cents),0) AS refunded FROM orders WHERE event_id = ? AND status IN " . REPORT_PAID . " AND test = 0", [$e['id']]);
        $left = max(0, (int) val("SELECT COALESCE(SUM(quantity_total - quantity_sold - quantity_held),0) FROM ticket_types WHERE event_id = ? AND status IN ('on_sale','hidden')", [$e['id']]));
        $rows[] = [$e['title'], rep_time($e['starts_at']), $e['status'], $e['capacity'], $t['n'], $left, $o['n'], rep_rand((int) $o['sales']), rep_rand((int) $o['refunded']), $t['used']];
    }
    $slug = preg_replace('/[^a-z0-9]+/', '-', strtolower((string) $org['name'])) ?: 'organiser';
    return ["$slug-events-" . gmdate('Y-m-d') . '.csv', rep_csv(['Event', 'Starts', 'Status', 'Capacity', 'Tickets issued', 'Tickets remaining', 'Paid orders', 'Sales after discounts (R)', 'Refunded (R)', 'Checked in'], $rows)];
}

// ---------------------------------------------------------------- sales update
// The numbers for one event, and advice drawn from them.
function sales_update_data(array $e): array
{
    $now = time();
    $types = rows("SELECT id, name, status, quantity_total, quantity_sold, quantity_held FROM ticket_types WHERE event_id = ? AND status IN ('on_sale','hidden','paused') ORDER BY sort_order, price_cents", [$e['id']]);
    $issued = fn(string $since, ?string $until = null) => (int) val("SELECT COALESCE(SUM(oi.quantity),0) FROM orders o JOIN order_items oi ON oi.order_id = o.id
        WHERE o.event_id = ? AND o.status IN " . REPORT_PAID . " AND o.test = 0 AND o.resale_listing_id IS NULL AND o.paid_at >= ?" . ($until ? ' AND o.paid_at < ?' : ''), array_merge([$e['id'], $since], $until ? [$until] : []));
    $sold = (int) val("SELECT COUNT(*) FROM tickets WHERE event_id = ? AND test = 0 AND status IN ('valid','used')", [$e['id']]);
    $remaining = 0; $byType = []; $soldOut = []; $open = [];
    foreach ($types as $t) {
        $left = max(0, (int) $t['quantity_total'] - (int) $t['quantity_sold'] - (int) $t['quantity_held']);
        $remaining += $t['status'] === 'on_sale' ? $left : 0;
        $byType[] = ['name' => $t['name'], 'sold' => (int) $t['quantity_sold'], 'total' => (int) $t['quantity_total'], 'left' => $left, 'status' => $t['status']];
        if ($t['status'] === 'on_sale') { if ($left === 0) $soldOut[] = $t['name']; else $open[] = $t['name']; }
    }
    $last = $issued(iso_in(-SALES_UPDATE_DAYS * 86400));
    $prev = $issued(iso_in(-2 * SALES_UPDATE_DAYS * 86400), iso_in(-SALES_UPDATE_DAYS * 86400));
    $daysLeft = max(1, (int) ceil(((int) to_unix($e['starts_at']) - $now) / 86400));
    $perDay = (int) ceil($remaining / $daysLeft);
    $onPace = (int) round($last / SALES_UPDATE_DAYS * $daysLeft);
    $total = $sold + $remaining;
    $pct = $total > 0 ? (int) round($sold * 100 / $total) : 0;
    $sales = (int) val("SELECT COALESCE(SUM(subtotal_cents - discount_cents),0) FROM orders WHERE event_id = ? AND status IN " . REPORT_PAID . " AND test = 0", [$e['id']]);

    $visitors = an_event_visitors($e['id'], $now - SALES_UPDATE_DAYS * 86400);
    $links = (int) val('SELECT COUNT(*) FROM tracking_links WHERE event_id = ?', [$e['id']]);
    $promos = (int) val('SELECT COUNT(*) FROM promo_codes WHERE event_id = ? AND active = 1 AND ticket_type_id IS NULL', [$e['id']]);
    $tips = [];
    if (empty($e['image_upload_id'])) $tips[] = 'Add a poster. Events with a strong poster get shared far more. ' . POSTER_ADVICE;
    if ($remaining > 0 && $last === 0) $tips[] = 'No tickets sold in the last ' . SALES_UPDATE_DAYS . ' days. Send an email campaign to people who booked your past events (Marketing in the organiser portal), and post the event again on your socials and WhatsApp status.';
    if ($soldOut && $open) $tips[] = implode(', ', $soldOut) . ' sold out. Say so in your posts and point people to ' . $open[0] . '. A sold-out tier tells buyers the rest will go too.';
    if ($remaining > 0 && $visitors >= 100 && $last * 100 < $visitors * 2) $tips[] = "$visitors people opened your event page in the last " . SALES_UPDATE_DAYS . " days but few bought. Check that the poster, price and description answer what buyers want to know, and make sure the ticket prices are clear up front.";
    if ($remaining > 0 && $links === 0) $tips[] = 'Make a tracking link for each place you share the event (Instagram, WhatsApp groups, radio, posters). Your reports then show which one sells, so you spend your time where it works.';
    if ($remaining > 0 && $onPace < $remaining && $daysLeft > 14 && $promos === 0) $tips[] = 'Give people a reason to buy now: a promo code or early-bird price that ends in 72 hours works better than a discount with no deadline.';
    if ($remaining > 0 && $daysLeft <= 7) $tips[] = 'Final week: post a countdown every day, share the line-up and set times, and remind people that tickets are quicker to buy online than at the gate.';
    if ($remaining > 0 && $pct >= 80) $tips[] = "You're $pct% sold. Tell people it's nearly sold out: scarcity sells faster than any discount.";
    if ($remaining > 0 && mb_strlen(trim((string) ($e['description'] ?? ''))) < 300) $tips[] = 'Fill in the event description: the line-up, times, dress code, parking and what is included. Buyers who know what to expect buy sooner.';
    if (count($tips) < 2) $tips[] = 'Ask your performers and partners to share your event link with their followers. A post from the artist usually sells more than an advert.';
    if (count($tips) < 3) $tips[] = 'Group tickets (for example 4 for the price of 3) help friends commit together, and one person buys for the whole group.';
    return ['sold' => $sold, 'remaining' => $remaining, 'pct' => $pct, 'last' => $last, 'prev' => $prev, 'visitors' => $visitors, 'daysLeft' => $daysLeft, 'perDay' => $perDay, 'onPace' => $onPace,
        'salesCents' => $sales, 'byType' => $byType, 'tips' => array_slice($tips, 0, 4)];
}

// Due every 5 days from publishing, until the day before the event, for
// organisers who have not switched it off. Each 5-day slot is sent once.
function send_sales_updates(): int
{
    $sent = 0;
    $now = time();
    $events = rows("SELECT e.*, o.name AS organiser_name FROM events e JOIN organisers o ON o.id = e.organiser_id
                     WHERE e.status = 'published' AND COALESCE(e.is_test, 0) = 0 AND COALESCE(o.sales_update_emails, 1) = 1 AND e.starts_at > ?", [iso_in(86400)]);
    foreach ($events as $e) {
        $from = (int) to_unix($e['published_at'] ?: $e['created_at']);
        $slot = intdiv($now - $from, SALES_UPDATE_DAYS * 86400);
        if ($slot < 1) continue;
        $claimed = tx(function () use ($e, $slot) {
            if (val('SELECT 1 FROM event_sales_updates WHERE event_id = ? AND slot = ?', [$e['id'], $slot])) return false;
            insert('event_sales_updates', ['id' => uuid(), 'event_id' => $e['id'], 'slot' => $slot, 'sent_at' => now_iso()]);
            return true;
        });
        if (!$claimed) continue;
        $d = sales_update_data($e);
        $people = rows("SELECT u.id, u.email, u.full_name FROM organiser_members m JOIN users u ON u.id = m.user_id
                         WHERE m.organiser_id = ? AND m.role IN ('owner','manager','marketing') AND u.status = 'active'", [$e['organiser_id']]);
        foreach ($people as $p) outbox_enqueue(['to' => $p['email'], 'userId' => $p['id']] + tpl('salesUpdate', ['name' => $p['full_name'], 'event' => $e, 'data' => $d, 'organiserId' => $e['organiser_id']]));
        q('UPDATE event_sales_updates SET recipients = ?, sold = ?, remaining = ? WHERE event_id = ? AND slot = ?', [count($people), $d['sold'], $d['remaining'], $e['id'], $slot]);
        $sent++;
    }
    return $sent;
}
