<?php
// Tests only: fills a local test site (made by dev/serve.sh) with synthetic
// customers, organisers, events, bookings and tickets, so that queries and
// pages can be timed at a known size. It refuses any data folder that has no
// seed.json beside it, so it cannot be pointed at a live site by mistake.
//
//   php dev/capacity/gen.php <dir from serve.sh> <bookings> [tickets per booking, default 5] [customer accounts]
//
// Customer accounts default to half the bookings; give a number (for example
// 10000000) to measure many accounts with the same bookings.
//
// Per 1,000,000 bookings: 5,000,000 tickets, 500,000 customers, 10,000
// organisers, 20,000 events. 2% of bookings are for one large event of the
// seeded organiser, and the seeded customer has about 200 bookings, so the
// organiser and customer pages are measured with real volume behind them.
declare(strict_types=1);

$dir = realpath($argv[1] ?? '') ?: '';
$N = (int) ($argv[2] ?? 0);
$per = (int) ($argv[3] ?? 5);
$customers = (int) ($argv[4] ?? 0);
if ($dir === '' || $N < 1) { fwrite(STDERR, "usage: php gen.php <dir> <bookings> [tickets per booking]\n"); exit(2); }
if (!is_file("$dir/seed.json") || !is_file("$dir/public_html/api/bootstrap.php")) { fwrite(STDERR, "refusing: $dir is not a dev/serve.sh test site\n"); exit(2); }
require "$dir/public_html/api/bootstrap.php";
tr_load();
$seed = json_decode(file_get_contents("$dir/seed.json"), true);
$pdo = db();
$my = db_is_mysql();
$pdo->exec($my ? 'SET FOREIGN_KEY_CHECKS = 0, UNIQUE_CHECKS = 0' : 'PRAGMA foreign_keys = OFF');
if (!$my) $pdo->exec('PRAGMA synchronous = OFF');
if ((int) $pdo->query("SELECT count(*) FROM orders WHERE idempotency_key LIKE 'syn-%'")->fetchColumn() > 0) { fwrite(STDERR, "refusing: synthetic data is already here\n"); exit(2); }

$t0 = microtime(true);
$Q = $my ? '`' : '"';
$buf = [];
$rowsDone = 0;
function put(string $t, array $row): void
{
    global $buf;
    $buf[$t][] = $row;
    if (count($buf[$t]) * count($row) >= 30000) flush_t($t);
}
function flush_t(string $t): void
{
    global $buf, $pdo, $Q, $rowsDone;
    if (empty($buf[$t])) return;
    $cols = array_keys($buf[$t][0]);
    $ph = '(' . implode(',', array_fill(0, count($cols), '?')) . ')';
    $sql = "INSERT INTO $Q$t$Q (" . implode(',', array_map(fn($c) => "$Q$c$Q", $cols)) . ') VALUES ' . implode(',', array_fill(0, count($buf[$t]), $ph));
    $args = [];
    foreach ($buf[$t] as $r) foreach ($r as $v) $args[] = $v;
    $pdo->prepare($sql)->execute($args);
    $rowsDone += count($buf[$t]);
    $buf[$t] = [];
    static $since = 0;
    if ($rowsDone - $since >= 200000) { $pdo->commit(); $pdo->beginTransaction(); $since = $rowsDone; }
}
function flush_all(): void { global $buf; foreach (array_keys($buf) as $t) flush_t($t); }
$iso = fn(int $ts) => gmdate('Y-m-d\TH:i:s.000\Z', $ts);
// IDs in the same UUID form as real ones (some routes check the form).
$id = fn(int $kind, int $n) => sprintf('5e%06x-0000-4000-8000-%012x', $kind, $n);
$b36 = fn(int $n, int $w) => strtoupper(str_pad(base_convert((string) $n, 10, 36), $w, '0', STR_PAD_LEFT));

$now = time();
// Ticket codes in the real form: 10 characters from the scanner's alphabet, starting with Z.
function tcode(int $n): string { $a = '23456789ABCDEFGHJKLMNPQRSTVWXYZ'; $s = ''; for ($i = 0; $i < 9; $i++) { $s = $a[$n % 31] . $s; $n = intdiv($n, 31); } return 'Z' . $s; }
// Event 0 (the large one) is on now, so its door can be scanned; even events are past, odd ones coming up.
function evstart(int $e, int $now): int { return $e === 0 ? $now - 2 * 3600 : ($e % 2 === 0 ? $now - (1 + $e % 300) * 86400 : $now + (1 + $e % 300) * 86400); }
$U = $customers > 0 ? $customers : max(100, intdiv($N, 2));
$O = max(5, intdiv($N, 100));
$E = 2 * $O;
$pwHash = $pdo->query('SELECT password_hash FROM users WHERE email = ' . $pdo->quote($seed['customer']['email']))->fetchColumn();
$seedCust = $pdo->query('SELECT id FROM users WHERE email = ' . $pdo->quote($seed['customer']['email']))->fetchColumn();
$seedOrg = $seed['organiser']['orgId'];

$pdo->beginTransaction();
for ($i = 0; $i < $U; $i++) {
    $ts = $now - 400 * 86400 + intdiv($i * 400 * 86400, $U);
    put('users', ['id' => $id(1, $i), 'email' => "syn$i@capacity.test", 'email_key' => hash('sha256', "syn$i@capacity.test"), 'full_name' => "Synthetic Customer $i",
        'password_hash' => $pwHash, 'status' => 'active', 'email_verified_at' => $iso($ts), 'created_at' => $iso($ts), 'updated_at' => $iso($ts), 'account_type' => 'customer']);
}
for ($i = 0; $i < $O; $i++) {
    put('organisers', ['id' => $id(2, $i), 'name' => "Synthetic Organiser $i", 'slug' => "syn-org-$i", 'contact_email' => "org$i@capacity.test", 'status' => 'approved',
        'created_at' => $iso($now - 500 * 86400), 'approved_at' => $iso($now - 499 * 86400), 'ref' => 'OSY' . $b36($i, 6)]);
}
// Events: the first 20 belong to the seeded organiser; even ones are past, odd ones coming up.
$cities = ['Johannesburg', 'Cape Town', 'Durban', 'Pretoria', 'Gqeberha', 'Bloemfontein', 'Polokwane', 'Mbombela'];
$cats = ['music', 'festival', 'comedy', 'sport', 'arts', 'food', 'business', 'family', 'nightlife', 'other'];
for ($e = 0; $e < $E; $e++) {
    $start = evstart($e, $now);
    put('events', ['id' => $id(3, $e), 'organiser_id' => $e < 20 ? $seedOrg : $id(2, $e % $O), 'slug' => "syn-event-$e", 'title' => "Synthetic Event $e",
        'category' => $cats[$e % 10], 'venue_name' => "Venue $e", 'city' => $cities[$e % 8], 'starts_at' => $iso($start), 'ends_at' => $iso($start + 5 * 3600),
        'capacity' => 1000000, 'status' => 'published', 'created_at' => $iso($start - 90 * 86400), 'updated_at' => $iso($start - 90 * 86400), 'ref' => 'ESY' . $b36($e, 6)]);
}
flush_all();

// Bookings: one line of 1 to 9 tickets (5 on average), 95% paid, 5% refunded,
// paid 30 seconds after they were made (the reports count sales by paid_at).
$sold = [];
$tk = 0;
for ($i = 0; $i < $N; $i++) {
    $e = $i % 50 === 0 ? 0 : ($i * 7919) % $E;
    $vip = $i % 4 === 0 ? 1 : 0;
    $tt = $id(4, $e * 2 + $vip);
    $price = $vip ? 40000 : 15000;
    $q = 1 + ($i * 31 + 7) % (2 * $per - 1);
    $user = $i % max(1, intdiv($N, 200)) === 0 ? $seedCust : $id(1, ($i * 104729) % $U);
    $evStart = evstart($e, $now);
    // Bought up to 60 days before the event (spread evenly at any size); for
    // events still ahead, up to 60 days before now.
    $ago = ($i * 7919) % (60 * 86400);
    $ts = $evStart - 3600 - $ago;
    if ($ts > $now - 60) $ts = $now - 60 - $ago;
    $refunded = $i % 20 === 19;
    $fee = intdiv($price * 5, 100);
    $sub = $price * $q;
    $oid = $id(5, $i);
    put('orders', ['id' => $oid, 'reference' => 'TS' . $b36($i, 7), 'event_id' => $id(3, $e), 'user_id' => $user, 'status' => $refunded ? 'refunded' : 'paid',
        'buyer_name' => 'Synthetic Buyer', 'buyer_email' => "buyer$i@capacity.test", 'subtotal_cents' => $sub, 'fee_cents' => $fee * $q, 'total_cents' => $sub + $fee * $q,
        'refunded_cents' => $refunded ? $sub + $fee * $q : 0, 'idempotency_key' => "syn-$i", 'expires_at' => $iso($ts + 900), 'paid_at' => $iso($ts + 30), 'created_at' => $iso($ts), 'updated_at' => $iso($ts)]);
    put('order_items', ['id' => $id(6, $i), 'order_id' => $oid, 'ticket_type_id' => $tt, 'quantity' => $q, 'unit_price_cents' => $price, 'unit_fee_cents' => $fee]);
    for ($k = 0; $k < $q; $k++, $tk++) {
        $used = !$refunded && $e > 0 && $e % 2 === 0 && $tk % 5 !== 0;
        put('tickets', ['id' => $id(7, $tk), 'code' => tcode($tk), 'order_id' => $oid, 'order_item_id' => $id(6, $i), 'event_id' => $id(3, $e), 'ticket_type_id' => $tt,
            'owner_user_id' => $user, 'holder_name' => 'Synthetic Guest', 'price_cents' => $price, 'fee_cents' => $fee, 'status' => $refunded ? 'refunded' : ($used ? 'used' : 'valid'),
            'admitted_at' => $used ? $iso($evStart + 1800) : null, 'created_at' => $iso($ts), 'updated_at' => $iso($used ? $evStart + 1800 : $ts)]);
    }
    if (!$refunded) $sold[$tt] = ($sold[$tt] ?? 0) + $q;
}
for ($e = 0; $e < $E; $e++) foreach ([0, 1] as $vip) {
    $tt = $id(4, $e * 2 + $vip);
    put('ticket_types', ['id' => $tt, 'event_id' => $id(3, $e), 'name' => $vip ? 'VIP' : 'General', 'price_cents' => $vip ? 40000 : 15000, 'quantity_total' => 10000000,
        'quantity_sold' => $sold[$tt] ?? 0, 'per_order_limit' => 10, 'sort_order' => $vip, 'created_at' => $iso($now - 400 * 86400)]);
}
flush_all();
$pdo->commit();
$loadS = microtime(true) - $t0;
$t1 = microtime(true);
if ($my) foreach (['users', 'organisers', 'events', 'ticket_types', 'orders', 'order_items', 'tickets'] as $t) $pdo->query("ANALYZE TABLE `$t`")->fetchAll();
else $pdo->exec('ANALYZE');
$summary = json_encode(['bookings' => $N, 'tickets' => $tk, 'customers' => $U, 'organisers' => $O, 'events' => $E, 'rows' => $rowsDone,
    'loadSeconds' => round($loadS, 1), 'analyzeSeconds' => round(microtime(true) - $t1, 1), 'driver' => $my ? 'mysql' : 'sqlite',
    'bigEvent' => $id(3, 0), 'upcomingEvent' => $id(3, 1), 'seedOrg' => $seedOrg]);
// measure.js reads this beside the site.
file_put_contents("$dir/capacity-gen.json", $summary . "\n");
echo $summary . "\n";
