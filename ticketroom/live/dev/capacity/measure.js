// Tests only: times the pages people use most against a test site filled by
// dev/capacity/gen.php and served by dev/capacity/stack.sh (nginx + PHP-FPM).
//
//   node dev/capacity/measure.js <dir> <port> [label]
//
// 1. Latency, one request at a time: each endpoint is called 100 times (or
//    for 60 seconds, whichever comes first); P50, P95 and P99 in milliseconds.
// 2. Door: S scanners (default 200, TR_SCANNERS) scan different tickets of
//    the large event at the same moment; every ticket must get in exactly once.
// Writes <dir>/capacity-<label>.json. Never point it at the live site.
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const { Client, ADMIN_EMAIL, sql } = require("../lib");

const DIR = path.resolve(process.argv[2]);
const PORT = Number(process.argv[3]);
const LABEL = process.argv[4] || "run";
const BASE = `http://localhost:${PORT}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const GEN = JSON.parse(fs.readFileSync(path.join(DIR, "capacity-gen.json"), "utf8"));
const SCANNERS = Number(process.env.TR_SCANNERS || 200);
const pct = (a, p) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))].toFixed(1); };
const PRELUDE = `error_reporting(E_ALL); require $argv[1] . '/public_html/api/bootstrap.php'; tr_load();`;
const php = (code, ...args) => execFileSync("php", ["-r", PRELUDE + code, DIR, ...args.map(String)], { encoding: "utf8", maxBuffer: 64 << 20 });

async function timed(c, pathname) {
  const t = performance.now();
  let status = 200;
  try { await c.call("GET", pathname); } catch (e) { const m = String(e.message).match(/-> (\d{3})/); status = m ? +m[1] : 0; }
  return { ms: performance.now() - t, status };
}
async function series(name, c, pathname) {
  for (let i = 0; i < 3; i++) await timed(c, pathname);
  const lat = []; const codes = {};
  const end = Date.now() + 60000;
  while (lat.length < 100 && Date.now() < end) { const r = await timed(c, pathname); lat.push(r.ms); codes[r.status] = (codes[r.status] || 0) + 1; }
  const out = { name, samples: lat.length, p50: pct(lat, 50), p95: pct(lat, 95), p99: pct(lat, 99), max: pct(lat, 100), codes };
  console.log(JSON.stringify(out));
  return out;
}

(async () => {
  const org = SEED.organiser.orgId, big = GEN.bigEvent, up = GEN.upcomingEvent;
  const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, process.env.TR_TEST_ADMIN_PASSWORD);
  const orgC = new Client(BASE, DATA); await orgC.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const cust = new Client(BASE, DATA); await cust.login(SEED.customer.email, SEED.customer.password, "customer");
  const anon = new Client(BASE, DATA);
  const someRef = sql(DATA, "SELECT reference FROM orders WHERE event_id = ? LIMIT 1 OFFSET 7", [up])[0].reference;
  const lat = [];
  for (const [name, c, p] of [
    ["public: event list", anon, "/api/public/events"],
    ["public: event page", anon, "/api/public/events/syn-event-1"],
    ["customer: my tickets (about 200 bookings)", cust, "/api/me/tickets"],
    ["organiser: dashboard", orgC, `/api/organiser/${org}/dashboard`],
    ["organiser: large event", orgC, `/api/organiser/${org}/events/${big}`],
    ["organiser: large event orders", orgC, `/api/organiser/${org}/events/${big}/orders`],
    ["organiser: large event attendees", orgC, `/api/organiser/${org}/events/${big}/attendees`],
    ["organiser: large event analytics", orgC, `/api/organiser/${org}/events/${big}/analytics`],
    ["organiser: live check-ins", orgC, `/api/organiser/${org}/events/${big}/checkins/live`],
    ["admin: dashboard", admin, "/api/admin/dashboard"],
    ["admin: overview", admin, "/api/admin/overview"],
    ["admin: find an order by reference", admin, `/api/admin/orders?q=${someRef}`],
    ["admin: find a customer", admin, "/api/admin/users?q=syn12345"],
    ["admin: customers list", admin, "/api/admin/users"],
    ["admin: find a customer by surname", admin, `/api/admin/users?q=${encodeURIComponent(`Customer ${Math.floor(GEN.customers * 0.41)}`)}`],
    ["admin: a search that matches nobody", admin, "/api/admin/users?q=zzqx-nobody"],
    ["admin: part of a word (middle of a name)", admin, `/api/admin/users?q=${encodeURIComponent("ynthetic Cust")}`],
    ["admin: find a customer by email", admin, `/api/admin/users?q=syn${Math.floor(GEN.customers * 0.73)}@capacity.test`],
    ["admin: orders list", admin, "/api/admin/orders"],
  ]) lat.push(await series(name, c, p));

  // Signing in: 60 different synthetic customers, spread over all the accounts,
  // each from its own address (password checking is most of the time).
  {
    const ms = []; const codes = {};
    for (let i = 0; i < 60; i++) {
      const n = Math.floor(((i * 7919) % 60) / 60 * GEN.customers) + i;
      const c = new Client(BASE, DATA);
      const t = performance.now();
      let st = 200;
      try { await c.call("POST", "/api/auth/login", { email: `syn${n}@capacity.test`, password: SEED.customer.password, portal: "customer" }, undefined, { "x-forwarded-for": `10.8.${i >> 8}.${(i & 255) + 1}` }); }
      catch (e) { const m = String(e.message).match(/-> (\d{3})/); st = m ? +m[1] : 0; }
      ms.push(performance.now() - t); codes[st] = (codes[st] || 0) + 1;
    }
    const out = { name: "customer: sign in (60 different accounts)", samples: ms.length, p50: pct(ms, 50), p95: pct(ms, 95), p99: pct(ms, 99), max: pct(ms, 100), codes };
    console.log(JSON.stringify(out)); lat.push(out);
  }
  // Signing up: 30 new accounts, each from its own address (the email is
  // checked against every account there is).
  {
    const ms = []; const codes = {};
    for (let i = 0; i < 30; i++) {
      const c = new Client(BASE, DATA);
      const ip = `10.7.${i >> 8}.${(i & 255) + 1}`;
      const t = performance.now();
      let st = 201;
      try {
        const me = await c.call("GET", "/api/auth/me", undefined, undefined, { "x-forwarded-for": ip }); c.csrf = me.csrfToken || null;
        await c.call("POST", "/api/auth/register", { fullName: `New Customer ${i}`, email: `new-${crypto.randomBytes(5).toString("hex")}@capacity.test`, password: `Tst-${crypto.randomBytes(12).toString("base64url")}`, marketingOptIn: false, acceptTerms: true }, 201, { "x-forwarded-for": ip });
      } catch (e) { const m = String(e.message).match(/-> (\d{3})/); st = m ? +m[1] : 0; }
      ms.push(performance.now() - t); codes[st] = (codes[st] || 0) + 1;
    }
    const out = { name: "customer: sign up (30 new accounts)", samples: ms.length, p50: pct(ms, 50), p95: pct(ms, 95), p99: pct(ms, 99), max: pct(ms, 100), codes };
    console.log(JSON.stringify(out)); lat.push(out);
  }

  // The door: S scanners, each with their own account, each scanning their own tickets.
  const S = SCANNERS;
  const prep = JSON.parse(php(`
    $ev = $argv[2]; $n = (int) $argv[3]; $per = 5;
    $hash = (string) row('SELECT password_hash FROM users WHERE email = ?', [$argv[4]])['password_hash'];
    $out = ['scanners' => [], 'payloads' => []];
    for ($i = 0; $i < $n; $i++) {
      $email = "scanner$i-" . bin2hex(random_bytes(3)) . "@capacity.test"; $id = uuid();
      insert('users', ['id' => $id, 'email' => $email, 'email_key' => email_key($email), 'full_name' => "Scanner $i", 'password_hash' => $hash, 'status' => 'active', 'email_verified_at' => now_iso(), 'created_at' => now_iso(), 'updated_at' => now_iso()]);
      insert('event_staff', ['event_id' => $ev, 'user_id' => $id, 'can_scan' => 1, 'created_at' => now_iso()]);
      $out['scanners'][] = $email;
    }
    foreach (rows("SELECT * FROM tickets WHERE event_id = ? AND status = 'valid' LIMIT " . ($n * $per), [$ev]) as $t) $out['payloads'][] = qr_payload($t);
    echo json_encode($out);`, big, S, SEED.customer.email));
  const scanners = await Promise.all(prep.scanners.map(async (email, i) => {
    const c = new Client(BASE, DATA);
    c.ip = `10.9.${i >> 8}.${(i & 255) + 1}`;
    const r = await c.call("POST", "/api/auth/login", { email, password: SEED.customer.password, portal: "customer" }, undefined, { "x-forwarded-for": c.ip });
    if (r.mfaRequired) throw new Error("scanner sign-in asked for a code");
    await c.refreshCsrf();
    return c;
  }));
  const per = Math.floor(prep.payloads.length / S);
  const scanLat = []; const outcomes = {};
  const t0 = performance.now();
  await Promise.all(scanners.map(async (c, i) => {
    for (let k = 0; k < per; k++) {
      const payload = prep.payloads[i * per + k];
      const t = performance.now();
      let o = "error";
      try { const r = await c.call("POST", "/api/staff/scan", { eventId: big, payload }, undefined, { "x-forwarded-for": c.ip }); o = r.outcome || r.result || (r.ok ? "admitted" : JSON.stringify(r).slice(0, 40)); }
      catch (e) { const m = String(e.message).match(/-> (\d{3})/); o = "http " + (m ? m[1] : "error"); }
      scanLat.push(performance.now() - t); outcomes[o] = (outcomes[o] || 0) + 1;
    }
  }));
  const secs = (performance.now() - t0) / 1000;
  // Every scanned ticket is in once: scan them all again, all at once; each must be refused as already in.
  const again = {};
  await Promise.all(scanners.map(async (c, i) => {
    const payload = prep.payloads[i * per];
    try { const r = await c.call("POST", "/api/staff/scan", { eventId: big, payload }, undefined, { "x-forwarded-for": c.ip }); const o = r.outcome || r.result || "?"; again[o] = (again[o] || 0) + 1; }
    catch (e) { again.error = (again.error || 0) + 1; }
  }));
  const used = Number(sql(DATA, `SELECT count(*) AS n FROM tickets WHERE event_id = ? AND status = 'used' AND admitted_at > ?`, [big, new Date(Date.now() - 3600e3).toISOString()])[0].n);
  const door = { scanners: S, scans: scanLat.length, seconds: +secs.toFixed(1), scansPerSecond: +(scanLat.length / secs).toFixed(0), p50: pct(scanLat, 50), p95: pct(scanLat, 95), p99: pct(scanLat, 99), outcomes, rescans: again, ticketsNowIn: used };
  console.log(JSON.stringify({ door }));
  const out = { label: LABEL, size: GEN, latency: lat, door };
  fs.writeFileSync(path.join(DIR, `capacity-${LABEL}.json`), JSON.stringify(out, null, 2));
})().catch((e) => { console.error(e.stack || e); process.exit(1); });
