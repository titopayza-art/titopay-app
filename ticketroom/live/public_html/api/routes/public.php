<?php
// /api/public/* — discovery, free checkout, order status, unsubscribe.
declare(strict_types=1);

const PUBLIC_EVENT = "e.id, e.slug, e.title, e.is_free, e.summary, e.category, e.venue_name, e.address, e.city, e.province, e.starts_at, e.ends_at,
  e.doors_open_at, e.image_upload_id, e.featured, e.age_restriction, e.age_groups, e.ref, e.status, e.sales_start_at, e.sales_end_at, e.presale_queue_enabled, e.waitlist_enabled, e.prereg_enabled, e.cashless_enabled, e.service_fee_payer, e.format, e.schedule_json, o.name AS organiser_name, o.ref AS organiser_ref,
  (SELECT MIN(price_cents) FROM ticket_types tt WHERE tt.event_id = e.id AND tt.status = 'on_sale') AS from_price_cents,
  (SELECT count(*) FROM ticket_types tt WHERE tt.event_id = e.id AND tt.status = 'on_sale' AND tt.regular_price_cents IS NOT NULL) AS on_sale_specials,
  (SELECT COALESCE(SUM(quantity_total - quantity_sold - quantity_held),0) FROM ticket_types tt WHERE tt.event_id = e.id AND tt.status = 'on_sale') AS remaining,
  (SELECT count(*) FROM event_likes l WHERE l.event_id = e.id) AS likes";

route('GET', '/api/public/events', function () {
    limit_light('browse', 300, 60);
    // Browsing without a search word or a place: the same list for everyone, so
    // on a big catalogue it is kept for 30 seconds (tr_cache: only when slow).
    if (trim((string) qs('q', '')) !== '' || trim((string) qs('near', '')) !== '') return public_events_list();
    $key = [];
    foreach (['age', 'cashless', 'categories', 'category', 'city', 'format', 'free', 'from', 'km', 'maxPrice', 'minPrice', 'offset', 'province', 'to', 'when'] as $n) {
        $v = qs($n);
        if ($v !== null && $v !== '') $key[$n] = mb_substr((string) $v, 0, 80);
    }
    return tr_cache('public-events:' . json_encode($key), 30, 50, 'public_events_list');
});
function public_events_list(): array
{
    // Test events (Admin portal, Test event) and private events open only from their link.
    $where = ["e.status = 'published'", 'e.ends_at > ?', 'e.is_test = 0', 'e.is_private = 0'];
    $p = [now_iso()];
    $q = trim(mb_substr((string) qs('q', ''), 0, 80));
    if ($q !== '') {
        $like = '%' . like_escape(mb_strtolower($q)) . '%';
        $where[] = "(lower(e.title) LIKE ? ESCAPE '\\' OR lower(e.venue_name) LIKE ? ESCAPE '\\' OR lower(e.city) LIKE ? ESCAPE '\\' OR lower(o.name) LIKE ? ESCAPE '\\' OR lower(COALESCE(e.lineup, '')) LIKE ? ESCAPE '\\')";
        array_push($p, $like, $like, $like, $like, $like);
    }
    // One category, or several ("music,comedy").
    $cats = array_values(array_intersect(array_filter(explode(',', (string) (qs('categories') ?: qs('category') ?: ''))), ['music', 'festival', 'comedy', 'sport', 'arts', 'food', 'business', 'family', 'nightlife', 'other']));
    if ($cats) { $where[] = 'e.category IN (' . placeholders($cats) . ')'; array_push($p, ...$cats); }
    if (qs('city')) { $where[] = 'e.city = ?'; $p[] = qs('city'); }
    // Run clubs, tours and attractions (listings that run on a calendar).
    if (in_array(qs('format'), ['run_club', 'attraction'], true)) { $where[] = 'e.format = ?'; $p[] = qs('format'); }
    // An age group also matches events for all ages.
    if (isset(AGE_GROUPS[qs('age') ?? ''])) { $where[] = "(',' || COALESCE(e.age_groups, '') || ',' LIKE ? OR e.age_groups = 'all')"; $p[] = '%,' . qs('age') . ',%'; }
    if (qs('free') === '1') $where[] = "(e.is_free = 1 OR NOT EXISTS (SELECT 1 FROM ticket_types tt WHERE tt.event_id = e.id AND tt.status = 'on_sale' AND tt.price_cents > 0))";
    if (qs('when') === 'weekend') {
        // Friday 00:00 to Monday 00:00 of this week, Johannesburg time (ISO week starts Monday).
        $monday = (new DateTimeImmutable('monday this week', new DateTimeZone('Africa/Johannesburg')));
        // A calendar listing counts when it runs at any time over the weekend.
        $where[] = "((e.format = 'event' AND e.starts_at > ? AND e.starts_at < ?) OR (e.format <> 'event' AND e.starts_at < ? AND e.ends_at > ?))";
        $fri = iso_at((float) $monday->modify('+4 days')->format('U')); $mon = iso_at((float) $monday->modify('+7 days')->format('U'));
        array_push($p, $fri, $mon, $mon, $fri);
    }
    if (qs('when') === 'month') { $where[] = 'e.starts_at < ?'; $p[] = iso_in(30 * 86400); }
    // Today, tomorrow, the next 7 days, or a date range (South African days).
    $tz = new DateTimeZone('Africa/Johannesburg');
    $day = fn(string $d) => new DateTimeImmutable($d, $tz);
    $span = match (qs('when')) {
        'today' => [$day('today'), $day('tomorrow')],
        'tomorrow' => [$day('tomorrow'), $day('tomorrow +1 day')],
        'week' => [$day('today'), $day('today +7 days')],
        default => null,
    };
    $isDate = fn($v) => is_string($v) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $v);
    if (!$span && ($isDate(qs('from')) || $isDate(qs('to')))) {
        $span = [$isDate(qs('from')) ? $day(qs('from')) : $day('today'), $isDate(qs('to')) ? $day(qs('to'))->modify('+1 day') : $day('today +2 years')];
    }
    // An event counts if any part of it falls in the range (festivals run for days).
    if ($span) { $where[] = 'e.starts_at < ? AND e.ends_at > ?'; array_push($p, iso_at((float) $span[1]->format('U')), iso_at((float) $span[0]->format('U'))); }
    // Ticket price: the cheapest ticket on sale, in rand.
    $minP = qs('minPrice'); $maxP = qs('maxPrice');
    $priceSql = "COALESCE((SELECT MIN(tt.price_cents) FROM ticket_types tt WHERE tt.event_id = e.id AND tt.status = 'on_sale'), 0)";
    if (is_numeric($minP) && $minP > 0) { $where[] = "$priceSql >= ?"; $p[] = (int) round($minP * 100); }
    if (is_numeric($maxP)) { $where[] = "$priceSql <= ?"; $p[] = (int) round($maxP * 100); }
    if (qs('province')) { $where[] = 'e.province = ?'; $p[] = qs('province'); }
    if (qs('cashless') === '1') $where[] = 'e.cashless_enabled = 1';
    // Near a place: "near=lat,lng" (the browser's location) or "near=Durban" (a town), within "km".
    $near = null;
    $nq = trim((string) qs('near', ''));
    if (preg_match('/^(-?\d{1,2}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)$/', $nq, $m)) $near = [(float) $m[1], (float) $m[2]];
    elseif ($nq !== '') $near = place_of($nq, null);
    $km = is_numeric(qs('km')) ? max(1, min(2000, (float) qs('km'))) : null;
    $offsetRaw = (string) qs('offset', '0');
    $offset = ctype_digit($offsetRaw) ? min(5000, (int) $offsetRaw) : 0;
    $events = rows('SELECT ' . PUBLIC_EVENT . ', e.lat, e.lng, e.location_mode FROM events e JOIN organisers o ON o.id = e.organiser_id WHERE ' . implode(' AND ', $where) . ' ORDER BY e.featured DESC, e.starts_at LIMIT ' . ($near ? 500 : 60) . ($near ? '' : " OFFSET $offset"), $p);
    // A pin is shown only for a public venue (never a secret or online one).
    foreach ($events as &$e) {
        $pin = ($e['location_mode'] ?? 'venue') === 'venue' && $e['lat'] !== null && $e['lng'] !== null;
        $e['lat'] = $pin ? (float) $e['lat'] : null; $e['lng'] = $pin ? (float) $e['lng'] : null;
        $e['location_mode'] = in_array($e['location_mode'] ?? 'venue', MAPS_MODES, true) ? ($e['location_mode'] ?? 'venue') : 'venue';
        sched_public_fields($e);
    }
    unset($e);
    $total = null;
    if ($near) {
        foreach ($events as &$e) { $at = $e['lat'] !== null ? [$e['lat'], $e['lng']] : place_of($e['city'], $e['province']); $e['distance_km'] = $at ? (int) round(km_between($near, $at)) : null; }
        unset($e);
        if ($km) $events = array_values(array_filter($events, fn($e) => $e['distance_km'] !== null && $e['distance_km'] <= $km));
        if (qs('sort') === 'distance') usort($events, fn($a, $b) => ($a['distance_km'] ?? 99999) <=> ($b['distance_km'] ?? 99999) ?: strcmp($a['starts_at'], $b['starts_at']));
        $total = count($events);
        $events = array_slice($events, $offset, 60);
    } else {
        $total = (int) val('SELECT count(*) FROM events e JOIN organisers o ON o.id = e.organiser_id WHERE ' . implode(' AND ', $where), $p);
    }
    $cities = rows("SELECT city, count(*) AS n FROM events WHERE status = 'published' AND is_test = 0 AND is_private = 0 AND ends_at > ? GROUP BY city ORDER BY n DESC", [now_iso()]);
    // The nearest known town to a location, so the page can say "near Johannesburg".
    $nearName = null;
    if ($near) { $best = INF; foreach (SA_PLACES as $name => $pl) { $d = km_between($near, [$pl[0], $pl[1]]); if ($d < $best) { $best = $d; $nearName = ucwords($name); } } }
    return ['events' => $events, 'cities' => $cities, 'total' => $total, 'near' => $nearName];
}

route('GET', '/api/public/events/:slug', function ($a) {
    // A preview link (from the organiser portal) shows a draft or an event
    // waiting for approval exactly as buyers will see it, without sales.
    $pv = qs('preview') ? verify_link(qs('preview')) : null;
    $states = "'published','cancelled','completed'" . ($pv ? ",'draft','pending_approval'" : '');
    $ev = row('SELECT ' . PUBLIC_EVENT . ", e.description, e.refund_policy, e.accessibility_info, e.park_ride_info, e.park_ride_url, e.video_url, e.transfers_enabled, e.attendee_names_required, e.ask_emergency, e.ask_asa, e.cashless_enabled, e.capacity, e.lineup, e.organiser_id, e.resale_enabled, e.prohibited_items, e.ticket_groups, e.is_test, e.is_private, o.slug AS organiser_slug, o.description AS organiser_about, o.logo_upload_id AS organiser_logo,
                       e.location_mode, e.lat, e.lng, e.place_id, e.location_info, e.reveal_at
                FROM events e JOIN organisers o ON o.id = e.organiser_id WHERE e.slug = ? AND e.status IN ($states)", [$a['slug']]);
    if (!$ev || ($pv && ($pv['pv'] ?? '') !== $ev['id'] && $ev['status'] !== 'published')) throw not_found('Event not found.');
    $preview = $pv && ($pv['pv'] ?? '') === $ev['id'];
    $ev['lineup'] = public_lineup($ev['lineup']);
    $groups = json_decode((string) ($ev['ticket_groups'] ?? ''), true);
    $ev['ticket_groups'] = is_array($groups) ? array_values(array_filter($groups, 'is_array')) : [];
    $ev['preview'] = $preview;
    sched_public_fields($ev);
    // Where it is: the map, directions and arrival notes (never a secret venue or an online link).
    $ev['location'] = maps_public_location($ev);
    unset($ev['location_mode'], $ev['lat'], $ev['lng'], $ev['place_id'], $ev['location_info'], $ev['reveal_at']);
    if ($preview) {
        // People on the organiser's team see the publish button on the preview.
        $me = user();
        $ev['previewOrganiserId'] = $me && val('SELECT 1 FROM organiser_members WHERE organiser_id = ? AND user_id = ?', [$ev['organiser_id'], $me['id']]) ? $ev['organiser_id'] : null;
    }
    unset($ev['organiser_id']);
    // Waitlist offers that ran out pass to the next person before anyone looks.
    if (val("SELECT 1 FROM waitlist_entries WHERE event_id = ? AND status = 'offered' AND offer_expires_at < ? LIMIT 1", [$ev['id'], now_iso()])) waitlist_expire_offers($ev['id']);
    tt_end_sales($ev['id']); // a sale that has just ended shows the usual price again
    $types = rows("SELECT id, event_id, name, description, kind, admits, includes, min_spend_cents, own_tickets, group_name, release_after, price_cents, regular_price_cents, sale_label, sale_ends_at, per_order_limit, sales_start_at, sales_end_at, MAX(quantity_total - quantity_sold - quantity_held, 0) AS remaining
                     FROM ticket_types WHERE event_id = ? AND status = 'on_sale' ORDER BY sort_order, price_cents", [$ev['id']]);
    $cust = user() && account_type(user()) === 'customer' ? user() : null;
    $mine = $cust ? array_column(rows("SELECT ticket_type_id, status FROM waitlist_entries WHERE event_id = ? AND user_id = ? AND status IN ('waiting','offered')", [$ev['id'], $cust['id']]), 'status', 'ticket_type_id') : [];
    $seated = array_flip(seated_type_ids($ev['id']));
    foreach ($types as &$t) {
        $t['fee_cents'] = event_ticket_fee($ev, (int) $t['price_cents']); $t['on_waitlist'] = isset($mine[$t['id']]);
        $t['seated'] = isset($seated[$t['id']]);
        // Phases and sales windows: on_sale, next (after another ticket sells out), scheduled or ended.
        $r = tt_release_state($t); $t['release_state'] = $r['state']; $t['release_after_name'] = $r['after'] ?? null;
        unset($t['event_id']);
    }
    unset($t);
    $ev['salesOpen'] = $ev['status'] === 'published' && sales_open($ev);
    $ev['preregOpen'] = prereg_open($ev);
    // TicketRoom Exchange: resale tickets for sold-out types (after the waitlist has had its turn).
    $ev['resaleOpen'] = resale_open($ev + ['doors_open_at' => $ev['doors_open_at']]);
    $ev['resale'] = $ev['salesOpen'] ? resale_public_listings($ev, $types) : [];
    // "This event is cashless": pay at the stalls with a wristband, topped up in your account.
    $ev['cashless'] = cashless_open_event($ev);
    $ev['cashless_enabled'] = $ev['cashless'];
    $ev['liked'] = user() ? (bool) val('SELECT 1 FROM event_likes WHERE user_id = ? AND event_id = ?', [user()['id'], $ev['id']]) : false;
    // Extras sold with tickets: parking, merchandise, upgrades.
    $ev['addons'] = array_map(fn($x) => ['id' => $x['id'], 'name' => $x['name'], 'kind' => $x['kind'], 'description' => $x['description'], 'priceCents' => (int) $x['price_cents'],
        'perOrderLimit' => (int) $x['per_order_limit'], 'remaining' => max(0, (int) $x['remaining'])],
        rows("SELECT id, name, kind, description, price_cents, per_order_limit, quantity_total - quantity_sold - quantity_held AS remaining FROM event_addons WHERE event_id = ? AND status = 'on_sale' ORDER BY sort_order, name", [$ev['id']]));
    $ev['seated'] = (bool) $seated;
    return ['event' => $ev, 'ticketTypes' => $types];
});

// A run club's or attraction's calendar: each session from a day, with places left.
route('GET', '/api/public/events/:slug/sessions', function ($a) {
    limit_light('browse', 300, 60);
    $ev = row("SELECT id, status, format, schedule_json FROM events WHERE slug = ? AND status IN ('published','draft','pending_approval')", [$a['slug']]);
    if (!$ev || !sched_is_daily($ev)) throw not_found('This listing has no calendar.');
    $from = (string) qs('from', '');
    $today = (new DateTimeImmutable('today', sched_tz()))->format('Y-m-d');
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $from) || $from < $today) $from = $today;
    $days = max(1, min(62, (int) qs('days', 42)));
    $s = sched_of($ev);
    return ['sessions' => sched_public($ev, $from, $days), 'from' => $from, 'first' => max($s['from'], $today), 'last' => $s['until'],
        'timed' => (bool) $s['times'], 'places' => $s['places'], 'opens' => $s['opens'], 'closes' => $s['closes']];
});

// The seat map: which seats are open. Polled while a buyer is choosing.
route('GET', '/api/public/events/:slug/seats', function ($a) {
    limit('seatmap', 240, 60);
    $ev = row("SELECT id FROM events WHERE slug = ? AND status IN ('published','cancelled','completed')", [$a['slug']]);
    if (!$ev) throw not_found('Event not found.');
    release_lapsed_holds($ev['id']);
    return ['sections' => seat_map($ev['id']), 'layout' => seat_layout($ev['id'])];
});

// A page view on the public site (lib/analytics.php). Always answers the same way.
route('POST', '/api/t', function () {
    try { an_record(body()); } catch (Throwable $e) { /* counting never gets in a visitor's way */ }
    return ['ok' => true];
});
route('POST', '/api/public/events/:slug/view', function ($a) {
    $u = user();
    if (!$u || account_type($u) !== 'customer') return ['saved' => false];
    limit('recently-viewed', 120, 60, $u['id']);
    $eventId = val("SELECT id FROM events WHERE slug = ? AND status = 'published' AND is_test = 0 AND ends_at > ?", [$a['slug'], now_iso()]);
    if (!$eventId) return ['saved' => false];
    q('INSERT INTO recently_viewed_events (user_id, event_id, viewed_at) VALUES (?,?,?) ON CONFLICT(user_id,event_id) DO UPDATE SET viewed_at = excluded.viewed_at', [$u['id'], $eventId, now_iso()]);
    // Keep the 20 most recent. (MySQL refuses LIMIT inside IN (...), so find the 20th time first.)
    $cut = val('SELECT viewed_at FROM recently_viewed_events WHERE user_id = ? ORDER BY viewed_at DESC LIMIT 1 OFFSET 19', [$u['id']]);
    if ($cut) q('DELETE FROM recently_viewed_events WHERE user_id = ? AND viewed_at < ?', [$u['id'], $cut]);
    return ['saved' => true];
});
route('GET', '/api/public/recently-viewed', function () {
    $u = user();
    if (!$u || account_type($u) !== 'customer') return ['events' => []];
    limit('recently-viewed', 120, 60, $u['id']);
    return ['events' => rows('SELECT ' . PUBLIC_EVENT . " FROM recently_viewed_events rv JOIN events e ON e.id = rv.event_id JOIN organisers o ON o.id = e.organiser_id WHERE rv.user_id = ? AND e.status = 'published' AND e.is_test = 0 AND e.ends_at > ? ORDER BY rv.viewed_at DESC LIMIT 12", [$u['id'], now_iso()])];
});
route('DELETE', '/api/public/recently-viewed', function () {
    $u = require_auth();
    if (account_type($u) !== 'customer') throw not_found('History not found.');
    q('DELETE FROM recently_viewed_events WHERE user_id = ?', [$u['id']]);
    return ['ok' => true];
});

// Separate from the sold-out waitlist: this handles scheduled presale surges.
route('POST', '/api/public/events/:slug/presale-queue/join', function ($a) {
    limit('presale-queue', 30, 3600);
    $b = check(body(), ['fullName' => R::str(['min' => 2, 'max' => 120]), 'email' => R::email()]);
    $event = row("SELECT id, title, sales_start_at, presale_queue_enabled FROM events WHERE slug = ? AND status = 'published'", [$a['slug']]);
    if (!$event || empty($event['presale_queue_enabled']) || empty($event['sales_start_at'])) throw not_found('Presale queue not found.');
    if (!presale_queue_active($event)) throw conflict('The presale queue opens 15 minutes before ticket sales.', 'queue_not_open');
    $email = strtolower(trim($b['email'])); $key = email_key($email);
    limit('presale-queue-email', 5, 3600, $key);
    $token = bin2hex(random_bytes(32));
    $entry = tx(function () use ($event, $b, $email, $key, $token) {
        $entry = row('SELECT * FROM presale_queue_entries WHERE event_id = ? AND email_key = ?', [$event['id'], $key]);
        if ($entry) {
            if (in_array($entry['status'], ['waiting', 'admitted'], true)) return ['entry' => $entry, 'token' => null];
            else {
                q("UPDATE presale_queue_entries SET email = ?, full_name = ?, token_hash = ?, status = 'waiting', joined_at = ?, admitted_until = NULL, order_id = NULL WHERE id = ?", [$email, $b['fullName'], hash('sha256', $token), now_iso(), $entry['id']]);
            }
            return ['entry' => row('SELECT * FROM presale_queue_entries WHERE id = ?', [$entry['id']]), 'token' => $token];
        }
        return ['entry' => insert('presale_queue_entries', ['id' => uuid(), 'event_id' => $event['id'], 'email' => $email, 'email_key' => $key, 'full_name' => $b['fullName'], 'token_hash' => hash('sha256', $token), 'status' => 'waiting', 'joined_at' => now_iso()]), 'token' => $token];
    });
    $status = presale_queue_status($entry['entry']);
    if ($entry['token']) $status['token'] = $entry['token'];
    else $status['alreadyJoined'] = true;
    return ['queue' => $status, 'eventTitle' => $event['title']];
});
route('GET', '/api/public/presale-queue/:token', function ($a) {
    limit('presale-queue-status', 180, 60);
    $entry = presale_queue_entry($a['token']);
    if (!$entry) throw not_found('Queue entry not found. Join the queue again to continue.');
    return ['queue' => presale_queue_status($entry)];
});

function public_lineup(?string $json): array
{
    $l = $json ? json_decode($json, true) : null;
    return is_array($l) ? array_values(array_filter($l, fn($x) => is_array($x) && !empty($x['name']))) : [];
}

// Trending Artists: acts on upcoming live events, ranked by recent ticket
// sales and likes for those events. Worked out on the fly and cached briefly.
route('GET', '/api/public/artists/trending', function () {
    limit_light('browse', 300, 60);
    // Recounted every 5 minutes, or straight away when an event is published or edited.
    $sig = (string) val("SELECT count(*) || '|' || COALESCE(MAX(updated_at), '') FROM events WHERE status = 'published' AND is_test = 0 AND is_private = 0");
    $c = row("SELECT value FROM meta WHERE key = 'trending_artists'");
    if ($c) { $v = json_decode($c['value'], true); if (($v['at'] ?? 0) > time() - 300 && ($v['sig'] ?? '') === $sig) return ['artists' => $v['artists']]; }
    $since = iso_in(-30 * 86400);
    $events = rows("SELECT e.id, e.slug, e.title, e.starts_at, e.city, e.image_upload_id, e.lineup,
                           (SELECT COALESCE(SUM(oi.quantity),0) FROM orders o JOIN order_items oi ON oi.order_id = o.id WHERE o.event_id = e.id AND o.test = 0 AND o.status IN ('paid','partially_refunded') AND o.paid_at > ?) AS sold,
                           (SELECT count(*) FROM event_likes l WHERE l.event_id = e.id) AS likes
                      FROM events e WHERE e.status = 'published' AND e.is_test = 0 AND e.is_private = 0 AND e.ends_at > ? AND e.lineup IS NOT NULL AND e.lineup <> ''", [$since, now_iso()]);
    $acts = [];
    foreach ($events as $e) {
        $weight = 1 + (int) $e['sold'] + 2 * (int) $e['likes'];
        foreach (public_lineup($e['lineup']) as $i => $act) {
            $k = mb_strtolower($act['name']);
            $acts[$k] ??= ['name' => $act['name'], 'score' => 0, 'events' => []];
            // Headliners (listed first) count a little more.
            $acts[$k]['score'] += $weight * ($i === 0 ? 1.5 : 1);
            $acts[$k]['events'][] = ['slug' => $e['slug'], 'title' => $e['title'], 'starts_at' => $e['starts_at'], 'city' => $e['city'], 'image_upload_id' => $e['image_upload_id']];
        }
    }
    usort($acts, fn($a, $b) => $b['score'] <=> $a['score'] ?: strcmp($a['name'], $b['name']));
    $out = [];
    foreach (array_slice($acts, 0, 12) as $a) {
        usort($a['events'], fn($x, $y) => strcmp($x['starts_at'], $y['starts_at']));
        $out[] = ['name' => $a['name'], 'eventCount' => count($a['events']), 'next' => $a['events'][0]];
    }
    q('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', ['trending_artists', json_encode(['at' => time(), 'sig' => $sig, 'artists' => $out])]);
    return ['artists' => $out];
});

// Like (or unlike) an event. Liked events are saved in the customer portal.
route('POST', '/api/public/events/:slug/like', function ($a) {
    $u = require_auth();
    limit('like', 120, 60, $u['id']);
    $b = check(body(), ['liked' => R::bool()]);
    $id = val("SELECT id FROM events WHERE slug = ? AND status IN ('published','completed')", [$a['slug']]);
    if (!$id) throw not_found('Event not found.');
    if ($b['liked']) q('INSERT OR IGNORE INTO event_likes (user_id, event_id, created_at) VALUES (?,?,?)', [$u['id'], $id, now_iso()]);
    else q('DELETE FROM event_likes WHERE user_id = ? AND event_id = ?', [$u['id'], $id]);
    return ['liked' => $b['liked'], 'likes' => (int) val('SELECT count(*) FROM event_likes WHERE event_id = ?', [$id])];
});
route('GET', '/api/me/likes', function () {
    $u = require_auth();
    return ['events' => rows('SELECT ' . PUBLIC_EVENT . " FROM event_likes l JOIN events e ON e.id = l.event_id JOIN organisers o ON o.id = e.organiser_id
                               WHERE l.user_id = ? AND e.status IN ('published','completed') ORDER BY (e.ends_at < ?), e.starts_at LIMIT 200", [$u['id'], now_iso()])];
});

route('POST', '/api/public/events/:slug/click', function ($a) {
    limit('click', 30, 60);
    $b = check(body(), ['ref' => R::str(['max' => 40, 'pattern' => '/^[A-Za-z0-9_-]+$/'])]);
    q('UPDATE tracking_links SET clicks = clicks + 1 WHERE code = ? AND event_id = (SELECT id FROM events WHERE slug = ?)', [$b['ref'], $a['slug']]);
    return ['ok' => true];
});

function items_rule(): Closure { return R::arr(R::obj(['ticketTypeId' => R::uuid(), 'quantity' => R::int(['min' => 1, 'max' => 50])]), ['min' => 1, 'max' => 10]); }
function addons_rule(): Closure { return R::arr(R::obj(['addonId' => R::uuid(), 'quantity' => R::int(['min' => 1, 'max' => 20])]), ['optional' => true, 'max' => 10]); }
// Who each ticket is for: a name, and an email to send that person their own ticket.
function attendees_rule(): Closure { return R::arr(R::obj(['ticketTypeId' => R::uuid(), 'fullName' => R::str(['optional' => true, 'max' => 120]), 'email' => R::email(['optional' => true])]), ['optional' => true, 'max' => 50]); }
function seats_rule(): Closure { return R::arr(R::uuid(), ['optional' => true, 'max' => 50]); }

route('POST', '/api/public/checkout/quote', function () {
    limit('quote', 120, 60);
    $b = check(body(), ['eventSlug' => R::str(['max' => 120]), 'items' => items_rule(), 'addons' => addons_rule(), 'promoCode' => R::str(['optional' => true, 'max' => 40])]);
    $ev = row('SELECT * FROM events WHERE slug = ?', [$b['eventSlug']]);
    if (!$ev) throw not_found('Event not found.');
    return ['quote' => public_quote(order_quote($ev, $b['items'], $b['promoCode'] ?? null, $b['addons'] ?? []))];
});

// A guest code (VIP, guest list): shows the ticket type it is for, even when
// that type is hidden from the public page. Tight rate limit against guessing.
route('POST', '/api/public/events/:slug/unlock', function ($a) {
    limit('unlock', 10, 600);
    $b = check(body(), ['code' => R::str(['min' => 3, 'max' => 40])]);
    $ev = row('SELECT * FROM events WHERE slug = ?', [$a['slug']]);
    if (!$ev || $ev['status'] !== 'published') throw not_found('Event not found.');
    $p = promo_find($ev, trim($b['code']));
    if (!$p) throw conflict('That code is not valid for this event, or it has been used.', 'promo_invalid');
    if (!$p['ticket_type_id']) throw conflict('This is a discount code. Choose your tickets and add it at checkout.', 'promo_not_guest');
    $t = row("SELECT id, name, description, kind, admits, includes, min_spend_cents, own_tickets, group_name, price_cents, per_order_limit, MAX(quantity_total - quantity_sold - quantity_held, 0) AS remaining
                FROM ticket_types WHERE id = ? AND event_id = ? AND status IN ('on_sale','hidden')", [$p['ticket_type_id'], $ev['id']]);
    if (!$t) throw conflict('The tickets for this code are not available any more.', 'ticket_type_unavailable');
    $t['per_order_limit'] = min((int) $t['per_order_limit'], (int) ($p['tickets_per_use'] ?: $t['per_order_limit']));
    // A code that makes the ticket free shows it at R0; the server works the real price out again at checkout.
    $free = $p['kind'] === 'percent' && (int) $p['value'] >= 100;
    $t['full_price_cents'] = (int) $t['price_cents'];
    if ($free) $t['price_cents'] = 0;
    $t['fee_cents'] = $free ? 0 : event_ticket_fee($ev, (int) $t['price_cents']); $t['seated'] = false; $t['on_waitlist'] = false; $t['release_state'] = 'on_sale'; $t['release_after'] = null; $t['unlocked'] = true;
    return ['ticketType' => $t, 'code' => strtoupper($p['code'])];
});

// Booking. Signed in, or as a guest with a name and email: no account needed.
route('POST', '/api/public/orders', function () {
    $b = check(body(), [
        'eventSlug' => R::str(['max' => 120]), 'items' => items_rule(), 'promoCode' => R::str(['optional' => true, 'max' => 40]),
        'addons' => addons_rule(), 'seats' => seats_rule(), 'whatsapp' => R::bool(['optional' => true]), 'attendees' => attendees_rule(),
        'ref' => R::str(['optional' => true, 'max' => 40, 'pattern' => '/^[A-Za-z0-9_-]+$/']), 'buyerPhone' => R::phone(['optional' => true]),
        'marketingOptIn' => R::obj(['email' => R::bool(), 'sms' => R::bool(), 'ticketroom' => R::bool(['optional' => true])], ['optional' => true]), 'idempotencyKey' => R::idemKey(),
        'paymentMethod' => R::oneOf(['card', 'titopay_wallet', 'ticketroom_wallet'], ['optional' => true, 'fallback' => 'card']),
        'guest' => R::obj(['fullName' => R::str(['min' => 2, 'max' => 120]), 'email' => R::email(), 'phone' => R::phone(['optional' => true])], ['optional' => true]),
        'waitlistOffer' => R::str(['optional' => true, 'max' => 100]),
        'presaleQueueToken' => R::str(['optional' => true, 'max' => 128]), 'retailPartnerRef' => R::str(['optional' => true, 'max' => 24]),
        'visitAt' => R::str(['optional' => true, 'max' => 16, 'pattern' => '/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/', 'message' => 'Choose a date again.']),
    ]);
    // Signed in as an organiser or staff: tickets are bought as a guest, never into a work account.
    $u = user() && account_type(user()) === 'customer' ? user() : null;
    if ($u) limit('order', 20, 60, $u['id']);
    elseif (!empty($b['waitlistOffer'])) {
        // The private waitlist link was sent to this person: they buy as themselves.
        limit('guestorder', 120, 3600);
        $u = exchange_buyer(row('SELECT * FROM users WHERE id = ?', [waitlist_offer($b['waitlistOffer'])['user_id']]));
    } else {
        if (empty($b['guest'])) throw bad('Tell us your name and email so we can send your tickets.', ['guest' => 'Required.']);
        // Many phones share one address (mobile networks, venue Wi-Fi): a roomy
        // limit per address, a tight one per email.
        limit('guestorder', 120, 3600);
        limit('guestordermail', 10, 3600, email_key((string) ($b['guest']['email'] ?? '')));
        $u = tx(fn() => guest_buyer($b['guest']));
    }
    if (!empty($b['retailPartnerRef']) && !empty(settings_all()['retail']['enabled'])) {
        $retail = row("SELECT id,sales_channels FROM retail_partners WHERE ref = ? AND status = 'approved'", [$b['retailPartnerRef']]);
        if ($retail && in_array('online', json_decode((string) $retail['sales_channels'], true) ?: [], true)) $b['retailPartnerId'] = $retail['id'];
    }
    // Paying from the TicketRoom wallet needs the buyer's own account, and the wallet switched on.
    $fromWallet = $b['paymentMethod'] === 'ticketroom_wallet';
    if ($fromWallet) {
        bal_require();
        if (!user() || $u['id'] !== user()['id']) throw forbidden('Sign in to pay from your TicketRoom wallet.');
    }
    $r = create_order($u, $b);
    $o = $r['order'];
    $payment = null;
    if ($o['status'] === 'pending_payment' && $fromWallet) {
        // Not enough on the balance: nothing is taken, the tickets stay held,
        // and the buyer can top up by card and come back to the order.
        $w = bal_pay_order($o['id'], $u, 'online');
        $payment = $w['paid'] ? ['method' => 'wallet', 'status' => 'confirmed', 'balanceCents' => $w['balanceCents']]
            : ['method' => 'wallet', 'status' => 'short', 'balanceCents' => $w['balanceCents'], 'shortCents' => $w['shortCents']];
        $o = row('SELECT * FROM orders WHERE id = ?', [$o['id']]);
    } elseif ($o['status'] === 'pending_payment') {
        // A paid order: open the provider's payment page. If the provider
        // can't be reached, the reservation is released and nothing is charged.
        try { $payment = payment_start($o); }
        catch (AppError $e) {
            tx(function () use ($o) { $cur = row('SELECT * FROM orders WHERE id = ?', [$o['id']]); if ($cur['status'] === 'pending_payment') { release_holds($cur); q("UPDATE orders SET status = 'cancelled', updated_at = ? WHERE id = ?", [now_iso(), $o['id']]); } });
            throw $e;
        }
    }
    return json_out(['order' => ['reference' => $o['reference'], 'status' => $o['status'], 'totalCents' => $o['total_cents'], 'expiresAt' => $o['expires_at'], 'visitAt' => $o['visit_at'] ?? null],
        'accessKey' => user() ? null : order_key($o['id']), 'payment' => $payment], $r['replay'] ? 200 : 201);
});

// An order and its tickets, for the buyer (signed in, or with the private link).
route('GET', '/api/public/orders/:ref', function ($a) {
    limit('orderview', 120, 60);
    $key = qs('k');
    $o = order_access($a['ref'], $key);
    // Waiting for payment: ask the provider directly every few seconds, in case its notification is slow.
    if ($o['status'] === 'pending_payment') {
        $p = row("SELECT id, updated_at FROM payments WHERE order_id = ? AND status = 'pending' AND provider = 'yoco' ORDER BY created_at DESC LIMIT 1", [$o['id']]);
        if ($p && to_unix($p['updated_at']) < microtime(true) - 6) {
            q('UPDATE payments SET updated_at = ? WHERE id = ?', [now_iso(), $p['id']]);
            try { payment_sync($p['id']); } catch (Throwable $e) { error_log('[payments] sync: ' . $e->getMessage()); }
            $o = order_access($a['ref'], $key);
        }
    }
    $items = rows('SELECT oi.quantity, oi.unit_price_cents, oi.unit_fee_cents, tt.name FROM order_items oi JOIN ticket_types tt ON tt.id = oi.ticket_type_id WHERE oi.order_id = ?', [$o['id']]);
    $owner = row('SELECT email, guest FROM users WHERE id = ?', [$o['user_id']]);
    $tickets = rows("SELECT t.id, t.code, t.status, t.holder_name, t.admitted_at, t.test, t.seat_label, tt.name AS ticket_type, CASE WHEN tt.own_tickets = 1 THEN 1 ELSE tt.admits END AS admits FROM tickets t JOIN ticket_types tt ON tt.id = t.ticket_type_id
                      WHERE t.order_id = ? AND t.owner_user_id = ? ORDER BY t.created_at", [$o['id'], $o['user_id']]);
    // Booked into an account this visitor has not shown to be theirs: the
    // order's status only. The tickets went to that account's email.
    $hidden = !order_tickets_visible($o, $key);
    $ticketCount = count($tickets);
    if ($hidden) $tickets = [];
    $k = $key && verify_link($key) ? $key : order_key($o['id']);
    foreach ($tickets as &$t) $t['qrUrl'] = $t['status'] === 'valid' ? "/api/public/orders/{$o['reference']}/tickets/{$t['id']}/qr.svg?k=" . rawurlencode($k) : null;
    unset($t);
    // Getting there, for someone holding a valid ticket: a secret venue once told, the online link.
    $loc = array_filter($tickets, fn($t) => $t['status'] === 'valid') ? maps_holder_location($o) : null;
    // A run club or attraction booking: the session booked, not the calendar's first day.
    $visitEv = !empty($o['visit_at']) ? row('SELECT * FROM events WHERE id = ?', [$o['event_id']]) : null;
    $visit = $visitEv ? sched_ticket_cols($visitEv, $o['visit_at']) : [];
    return [
        'order' => [
            'reference' => $o['reference'], 'status' => $o['status'], 'subtotalCents' => $o['subtotal_cents'], 'discountCents' => $o['discount_cents'],
            'feeCents' => $o['fee_cents'], 'totalCents' => $o['total_cents'], 'refundedCents' => $o['refunded_cents'], 'expiresAt' => $o['expires_at'], 'paidAt' => $o['paid_at'],
            'buyerName' => $o['buyer_name'], 'test' => (int) $o['test'] === 1, 'testEvent' => is_test_event($o['event_id']), 'vat' => vat_order($o),
            'event' => ['title' => $o['title'], 'slug' => $o['slug'], 'startsAt' => $visit['visit_starts_at'] ?? $o['starts_at'], 'endsAt' => $visit['visit_ends_at'] ?? $o['ends_at'], 'venue' => $loc['venue'] ?? $o['venue_name'], 'city' => $loc['city'] ?? $o['city'],
                'visitAt' => $o['visit_at'] ?? null, 'visitLabel' => $visitEv ? sched_visit_label($o['visit_at'], $visitEv) : null],
            'location' => $loc,
        ],
        'guest' => !$hidden && (int) $owner['guest'] === 1, 'email' => !$hidden && (int) $owner['guest'] === 1 ? $owner['email'] : null,
        'ticketsHidden' => $hidden, 'ticketCount' => $ticketCount,
        'items' => $items, 'addons' => order_addon_list($o['id'], true), 'tickets' => $tickets, 'payment' => order_payment_view($o),
        'whatsapp' => (int) ($o['whatsapp_opt_in'] ?? 0) === 1,
    ];
});

// Event safety tips as a PDF: the download on the Event Safety page (lib/safetypdf.php).
route('GET', '/api/public/safety-tips.pdf', function () {
    limit('safetypdf', 60, 3600);
    return raw_out(safety_pdf(), 'application/pdf', 200, ['Content-Disposition' => 'attachment; filename="TicketRoom-event-safety-tips.pdf"', 'Cache-Control' => 'public, max-age=3600', 'X-Content-Type-Options' => 'nosniff']);
});

// The six safety steps (page 1 of the PDF), for the organiser portal's Event safety tips page.
route('GET', '/api/public/safety-steps', function () {
    return ['steps' => array_map(fn($s) => ['icon' => $s[0], 'parts' => $s[1]], SAFETY_STEPS), 'icons' => SAFETY_ICONS,
        'numbers' => array_map(fn($n) => ['number' => $n[0], 'label' => $n[1]], SAFETY_NUMBERS)] + safety_owner(settings_all());
});

// All the valid tickets of an order as one PDF (the same as the email attachment).
route('GET', '/api/public/orders/:ref/tickets.pdf', function ($a) {
    limit('orderpdf', 30, 3600);
    $o = order_access($a['ref'], qs('k'));
    if (!order_tickets_visible($o, qs('k'))) throw not_found('Tickets not found.');
    $pdf = ticket_pdf($o['id']);
    if ($pdf === null) throw not_found('There are no tickets to download for this order.');
    return raw_out($pdf, 'application/pdf', 200, ['Content-Disposition' => 'attachment; filename="tickets-' . $o['reference'] . '.pdf"', 'Cache-Control' => 'no-store', 'X-Content-Type-Options' => 'nosniff']);
});
route('GET', '/api/public/orders/:ref/tickets/:id/qr.svg', function ($a) {
    limit('orderqr', 240, 60);
    $o = order_access($a['ref'], qs('k'));
    if (!order_tickets_visible($o, qs('k'))) throw not_found('Ticket not found.');
    $t = row("SELECT * FROM tickets WHERE id = ? AND order_id = ? AND owner_user_id = ? AND status = 'valid'", [$a['id'], $o['id'], $o['user_id']]);
    if (!$t) throw not_found('Ticket not found.');
    return raw_out(tr_qr_svg(qr_payload($t), ['ecc' => 'M', 'margin' => 1, 'dark' => '#0B1A33', 'light' => '#FFFFFF']), 'image/svg+xml', 200, ['Cache-Control' => 'no-store']);
});

// Try paying again (the payment page was closed or the card declined), while the tickets are still held.
route('POST', '/api/public/orders/:ref/pay', function ($a) {
    limit('repay', 10, 600);
    $o = order_access($a['ref'], qs('k'));
    if ($o['status'] !== 'pending_payment') throw conflict('This order is not waiting for payment.', 'order_not_pending');
    if (to_unix($o['expires_at']) < microtime(true)) throw conflict('Your reservation has expired. Please start again from the event page.', 'order_expired');
    return ['payment' => payment_start(row('SELECT * FROM orders WHERE id = ?', [$o['id']]))];
});

// PayFast: the signed form the buyer's browser posts to PayFast (see /pay).
route('GET', '/api/public/payments/:id/payfast', function ($a) {
    limit('payform', 30, 600);
    $d = verify_link(qs('k'));
    if (!$d || ($d['p'] ?? '') !== $a['id']) throw not_found('This payment link has expired. Go back to your order and try again.');
    $p = row("SELECT * FROM payments WHERE id = ? AND provider = 'payfast' AND status = 'pending'", [$a['id']]);
    if (!$p) {
        // A Promote purchase: back to the organiser portal afterwards.
        $pp = row("SELECT * FROM promotion_payments WHERE id = ? AND provider = 'payfast' AND status = 'pending'", [$a['id']]);
        if (!$pp) throw conflict('This payment is no longer open.', 'payment_closed');
        $promo = row('SELECT * FROM event_promotions WHERE id = ?', [$pp['promotion_id']]);
        if ($promo['status'] !== 'pending_payment') throw conflict('This promotion is not waiting for payment.', 'order_not_pending');
        $buyer = row('SELECT full_name, email FROM users WHERE id = ?', [$pp['created_by']]);
        return payfast_form($pp, ['buyer_name' => $buyer['full_name'] ?? 'TicketRoom organiser', 'buyer_email' => $buyer['email'] ?? null, 'reference' => $promo['reference'],
            'item_name' => "TicketRoom Promote {$promo['reference']}"], promo_return_url($promo));
    }
    if (!$p) throw conflict('This payment is no longer open.', 'payment_closed');
    if ($p['purpose'] === 'topup') { $t = any_topup_details($p); return payfast_form($p, $t, $t['return_url']); }
    $o = row('SELECT * FROM orders WHERE id = ?', [$p['order_id']]);
    if ($o['status'] !== 'pending_payment') throw conflict('This order is not waiting for payment.', 'order_not_pending');
    return payfast_form($p, $o);
});

// The sandbox payment page: what is being paid, and the buyer's choice of answer.
route('GET', '/api/public/payments/:id/sandbox', function ($a) {
    limit('payform', 30, 600);
    $p = sandbox_payment($a['id'], qs('k'));
    if (isset($p['promotion_id'])) {
        $o = row('SELECT p.reference, u.full_name AS buyer_name, u.email AS buyer_email, p.price_cents AS total_cents, e.title, p.event_id FROM event_promotions p
                   JOIN events e ON e.id = p.event_id JOIN users u ON u.id = p.created_by WHERE p.id = ?', [$p['promotion_id']]);
        return ['payment' => ['id' => $p['id'], 'status' => $p['status'], 'amountCents' => (int) $p['amount_cents']], 'purpose' => 'promotion', 'order' => $o,
            'returnUrl' => promo_return_url($o)];
    }
    if ($p['purpose'] === 'topup') {
        $t = any_topup_details($p);
        return ['payment' => ['id' => $p['id'], 'status' => $p['status'], 'amountCents' => (int) $p['amount_cents']],
            'order' => ['reference' => $t['reference'], 'buyer_name' => $t['buyer_name'], 'buyer_email' => $t['buyer_email'], 'total_cents' => $t['total_cents'], 'title' => $t['title']],
            'returnUrl' => $t['return_url']];
    }
    $o = row('SELECT o.reference, o.buyer_name, o.buyer_email, o.total_cents, e.title FROM orders o JOIN events e ON e.id = o.event_id WHERE o.id = ?', [$p['order_id']]);
    return ['payment' => ['id' => $p['id'], 'status' => $p['status'], 'amountCents' => (int) $p['amount_cents']], 'order' => $o,
        'returnUrl' => '/orders/' . $o['reference'] . '?k=' . rawurlencode(order_key($p['order_id']))];
});
route('POST', '/api/public/payments/:id/sandbox', function ($a) {
    limit('payform', 30, 600);
    $b = check(body(), ['k' => R::str(['max' => 600]), 'outcome' => R::oneOf(['paid', 'failed', 'cancelled'])]);
    $p = sandbox_payment($a['id'], $b['k']);
    $r = sandbox_answer($p, $b['outcome']);
    if (isset($p['promotion_id'])) return $r + ['returnUrl' => promo_return_url(row('SELECT event_id FROM event_promotions WHERE id = ?', [$p['promotion_id']]))];
    if ($p['purpose'] === 'topup') return $r + ['returnUrl' => any_topup_details($p)['return_url']];
    $ref = val('SELECT reference FROM orders WHERE id = ?', [$p['order_id']]);
    return $r + ['returnUrl' => '/orders/' . $ref . '?k=' . rawurlencode(order_key($p['order_id'])) . ($b['outcome'] === 'cancelled' ? '&cancelled=1' : '')];
});

route('POST', '/api/public/orders/:ref/cancel', function ($a) {
    $key = qs('k');
    return tx(function () use ($a, $key) {
        $o = order_access($a['ref'], $key);
        if ($o['status'] !== 'pending_payment') throw conflict('Only unpaid orders can be cancelled.', 'order_not_pending');
        release_holds($o);
        q("UPDATE orders SET status = 'cancelled', updated_at = ? WHERE id = ?", [now_iso(), $o['id']]);
        return ['status' => 'cancelled'];
    });
});

// One-click unsubscribe from a signed link (POST, so link scanners cannot opt people out).
route('POST', '/api/public/unsubscribe', function () {
    limit('unsub', 30, 60);
    $b = check(body(), ['token' => R::str(['max' => 600])]);
    $d = verify_link($b['token']);
    // MOVE alerts.
    if ($d && !empty($d['mv'])) {
        q('DELETE FROM move_subscribers WHERE user_id = ?', [$d['mv']]);
        return ['ok' => true, 'organiser' => 'MOVE alerts', 'channel' => 'email'];
    }
    // TicketRoom updates subscriber (no account needed).
    if ($d && !empty($d['n']) && empty($d['confirm'])) {
        q("UPDATE newsletter_subscribers SET status = 'unsubscribed', unsubscribed_at = ?, updated_at = ? WHERE id = ?", [now_iso(), now_iso(), $d['n']]);
        return ['ok' => true, 'organiser' => 'TicketRoom updates', 'channel' => 'email'];
    }
    if (!$d || empty($d['u'])) throw bad('This unsubscribe link is invalid or has expired. You can manage preferences in your account.');
    if (!empty($d['all'])) {
        tx(function () use ($d) {
            foreach (rows('SELECT organiser_id, channel FROM marketing_consents WHERE user_id = ? AND granted = 1', [$d['u']]) as $x) set_consent($d['u'], $x['organiser_id'], $x['channel'], false, 'unsubscribe_all');
            set_consent($d['u'], null, 'email', false, 'unsubscribe_all');
            set_consent($d['u'], null, 'sms', false, 'unsubscribe_all');
            q("UPDATE newsletter_subscribers SET status = 'unsubscribed', unsubscribed_at = ?, updated_at = ? WHERE lower(email) = (SELECT lower(email) FROM users WHERE id = ?) AND status <> 'unsubscribed'", [now_iso(), now_iso(), $d['u']]);
        });
        return ['ok' => true, 'all' => true];
    }
    tx(fn() => set_consent($d['u'], $d['o'] ?? null, $d['c'] ?? 'email', false, 'unsubscribe_link'));
    $name = !empty($d['o']) ? val('SELECT name FROM organisers WHERE id = ?', [$d['o']]) : 'TicketRoom';
    return ['ok' => true, 'organiser' => $name, 'channel' => $d['c'] ?? 'email'];
});

route('POST', '/api/public/support', function () {
    limit('support', 5, 3600);
    $u = user();
    $b = check(body(), ['email' => $u ? R::email(['optional' => true]) : R::email(), 'category' => R::oneOf(['tickets', 'refund', 'tag', 'payment', 'account', 'other']),
        'subject' => R::str(['min' => 3, 'max' => 140]), 'body' => R::text(['max' => 4000])]);
    $ref = reference('SC');
    $now = now_iso();
    insert('support_cases', ['id' => uuid(), 'reference' => $ref, 'user_id' => $u['id'] ?? null, 'email' => $u['email'] ?? $b['email'], 'category' => $b['category'],
        'subject' => $b['subject'], 'body' => $b['body'], 'status' => 'open', 'source' => 'web', 'due_at' => iso_in(48 * 3600), 'created_at' => $now, 'updated_at' => $now]);
    return json_out(['reference' => $ref], 201);
});

// A gate pass opened from its private link (no account needed).
route('GET', '/api/public/pass', function () {
    limit('passview', 60, 60);
    $t = (string) qs('t', '');
    if (!preg_match('/^[A-Za-z0-9_-]{20,64}$/', $t)) throw not_found('This pass link is not valid.');
    $g = row('SELECT * FROM gate_passes WHERE link_token_hash = ?', [sha256($t)]);
    if (!$g) throw not_found('This pass link is not valid. If the organiser sent you a new one, use that.');
    $e = row('SELECT e.title, e.ref, e.starts_at, e.ends_at, e.venue_name, e.city, e.status, o.name AS organiser FROM events e JOIN organisers o ON o.id = e.organiser_id WHERE e.id = ?', [$g['event_id']]);
    $live = $g['status'] === 'active' && !in_array($e['status'], ['cancelled', 'suspended'], true);
    return [
        'pass' => ['holderName' => $g['holder_name'], 'role' => PASS_ROLES[$g['role']] ?? $g['role'], 'accessNote' => $g['access_note'], 'reentry' => (bool) $g['reentry'],
            'status' => $live ? 'active' : 'revoked', 'code' => $g['code'], 'used' => !$g['reentry'] && (int) $g['scans'] > 0],
        'event' => $e,
        'svg' => $live ? tr_qr_svg(pass_payload($g), ['ecc' => 'M', 'margin' => 1, 'dark' => '#0B1A33', 'light' => '#FFFFFF']) : null,
    ];
});
