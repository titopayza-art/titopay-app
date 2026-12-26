// MOVE by TicketRoom, race day tools and transport extras, MV1-MV12:
//   MV1 /move shows the hero, run clubs, active events, safety tips and the first-run guide, light and dark;
//       "Use my location" lists what is nearest within the chosen distance
//   MV2 MOVE alerts: signed out is refused; a customer turns them on and off
//   MV3 a new public run club or sport event is emailed once to everyone with alerts on; a private one is not
//   MV4 the unsubscribe link in that email stops the alerts
//   MV5 organisers sell park and ride and bus or shuttle seats as extras
//   MV6 race numbers: entries sold before are numbered in booking order; new orders take the next numbers; the gate shows them; off hides them and keeps them
//   MV7 medals: scanning a ticket in Medals mode gives one medal; a second scan says when; other events and unknown codes are refused
//   MV8 the participant list has race number, contact details, check-in and medal times
//   MV9 proposals: run clubs, races and active events, with MOVE, race numbers and medals
//   MV10 entry details: with the switches on, a booking needs an emergency contact and an ASA licence (or a temporary
//        licence); stored encrypted; the download shows emergency contacts to owners and managers only; door sales are not asked
//   MV11 entry details are cleared 30 days after the event
//   MV12 home page slideshow: night-out ticket, MOVE banner, MOVE ticket
//
//   node tests/move.js <dir from serve.sh> [port]
const path = require("path");
const { execFileSync } = require("child_process");
const { Client, sql } = require("../lib");
const { chromium } = require("playwright");

const DIR = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: move.js <dir from serve.sh> [port]"); process.exit(2); }
const BASE = `http://localhost:${process.argv[3] || 8787}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const LIB = path.join(__dirname, "money-lib.php");
const ENV = { ...process.env, no_proxy: "localhost,127.0.0.1", NO_PROXY: "localhost,127.0.0.1" };
const MYSQL = process.env.TR_DB === "mysql";
let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const js = (v) => JSON.stringify(v);
function php(code) {
  let out;
  try { out = execFileSync("php", ["-r", `require ${js(LIB)}; tm_boot(${js(DIR)}); ${code}`], { encoding: "utf8", env: ENV, stdio: ["ignore", "pipe", "pipe"] }); }
  catch (e) { throw new Error(`PHP failed: ${(e.stderr || "") + (e.stdout || "")}`.slice(0, 1200)); }
  const m = out.match(/@@TM@@(.*)\n?$/m);
  if (!m) throw new Error(`PHP gave no result: ${out.slice(0, 600)}`);
  return JSON.parse(m[1]);
}
const status = async (p) => { try { await p; return 200; } catch (e) { const m = String(e.message).match(/-> (\d{3})/); return m ? +m[1] : 0; } };
// A copy of the seeded free event as a published run club (or private), for the alert job.
const runClub = (title, priv = 0, sport = false) => php(`$e = row('SELECT * FROM events WHERE id = ?', [${js(SEED.events.free.id)}]); $e['id'] = uuid(); $e['slug'] = 'move-' . strtolower(random_code(8)); $e['ref'] = new_ref('events');
  $e['title'] = ${js(title)}; $e['format'] = ${sport ? "'event'; $e['category'] = 'sport'" : "'run_club'"}; $e['is_private'] = ${priv}; $e['status'] = 'published'; $e['published_at'] = now_iso(); $e['created_at'] = $e['updated_at'] = now_iso();
  insert('events', array_filter($e, fn($v) => $v !== null)); tm_out(['id' => $e['id'], 'slug' => $e['slug']]);`);
const alerts = () => php(`tm_out(move_send_alerts());`);
const mails = (to, like) => sql(DATA, "SELECT subject, body FROM message_outbox WHERE lower(to_address) = lower(?) AND subject LIKE ? ORDER BY created_at", [to, like]);

(async () => {
  const cust = new Client(BASE, DATA); await cust.login(SEED.customer.email, SEED.customer.password, "customer");

  await test("MV1 /move: hero, run clubs, active events, safety tips and the guide, in light and dark", async () => {
    const browser = await chromium.launch(process.env.TR_CHROME ? { executablePath: process.env.TR_CHROME } : {});
    try {
      for (const scheme of ["light", "dark"]) {
        const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: scheme });
        await ctx.addInitScript(() => { try { localStorage.setItem("tr_consent", JSON.stringify({ v: 1, at: new Date().toISOString(), functional: false, analytics: false })); } catch {} });
        const p = await ctx.newPage(); const errors = [];
        p.on("pageerror", (e) => errors.push(e.message));
        await p.goto(`${BASE}/move`); await p.locator("[data-move-clubs] .empty, [data-move-clubs] .event-card").first().waitFor({ timeout: 10000 });
        const txt = (await p.locator("main").innerText()).replace(/\s+/g, " ");
        for (const want of ["MOVE by TicketRoom", "Run clubs", "Races, rides and active sport", "Move safely", "Share your route", "Your first run club", "Get MOVE alerts"]) assert(txt.toLowerCase().includes(want.toLowerCase()), `${scheme}: missing "${want}"`);
        assert(/[—!]/.test(txt) === false, `${scheme}: dash or exclamation in the copy`);
        assert(await p.locator('header a[href="/move"]').count() >= 1, `${scheme}: MOVE in the menu`);
        // Near me: with location shared (Cape Town), both lists ask for events nearest first within the distance.
        const asked = [];
        p.on("request", (q) => { if (q.url().includes("/api/public/events?")) asked.push(q.url()); });
        await ctx.grantPermissions(["geolocation"]); await ctx.setGeolocation({ latitude: -33.92, longitude: 18.42 });
        await p.locator("[data-move-km]").selectOption("50");
        await p.locator("[data-move-near]").click();
        await p.getByText("within 50 km of you", { exact: false }).waitFor({ timeout: 8000 });
        await p.waitForTimeout(600);
        assert(asked.some((u) => /format=run_club&near=-33\.920,18\.420&km=50&sort=distance/.test(u)) && asked.some((u) => /category=sport&near=-33\.920,18\.420&km=50/.test(u)), `near requests: ${asked.join(" ")}`);
        assert(!errors.length, errors.join("; "));
        await ctx.close();
      }
    } finally { await browser.close(); }
  });

  await test("MV2 MOVE alerts: refused signed out; a customer turns them on and off", async () => {
    const anon = new Client(BASE, DATA); await anon.refreshCsrf();
    assert(await status(anon.call("POST", "/api/me/move", {})) === 401, "signed out refused");
    assert((await cust.call("POST", "/api/me/move", {})).subscribed === true, "on");
    assert((await cust.call("POST", "/api/me/move", {})).subscribed === true, "on twice is still one");
    assert((await cust.call("GET", "/api/me/move")).subscribed === true, "reads on");
    assert((await cust.call("DELETE", "/api/me/move")).subscribed === false, "off");
    assert((await cust.call("GET", "/api/me/move")).subscribed === false, "reads off");
    await cust.call("POST", "/api/me/move", {});
  });

  let link;
  await test("MV3 a new public run club or sport event (a cycle race) is emailed once to subscribers; a private one is not", async () => {
    alerts(); // anything older is announced first
    const pub = runClub("Sunrise Seapoint Run Club"), priv = runClub("Private Staff Run Club", 1), bike = runClub("Cape Peninsula Cycle Race", 0, true);
    alerts(); alerts();
    const got = mails(SEED.customer.email, "New on MOVE: Sunrise Seapoint Run Club");
    assert(got.length === 1, `one email, got ${got.length}`);
    assert(got[0].body.includes(`/events/${pub.slug}`) && /\/unsubscribe\?t=/.test(got[0].body), got[0].body);
    assert(mails(SEED.customer.email, "%Private Staff Run Club%").length === 0, "private run club not announced");
    assert(mails(SEED.customer.email, "New on MOVE: Cape Peninsula Cycle Race").length === 1, "a cycle race (sport) is announced too");
    void bike;
    link = got[0].body.match(/\/unsubscribe\?t=([^\s]+)/)[1];
    void priv;
  });

  await test("MV4 the email's unsubscribe link stops the alerts", async () => {
    const anon = new Client(BASE, DATA); await anon.refreshCsrf();
    const r = await anon.call("POST", "/api/public/unsubscribe", { token: decodeURIComponent(link) });
    assert(r.ok && /MOVE/.test(r.organiser), js(r));
    assert((await cust.call("GET", "/api/me/move")).subscribed === false, "alerts off after the link");
  });

  await test("MV5 organisers sell park and ride and bus or shuttle seats as extras", async () => {
    const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
    const url = `/api/organiser/${SEED.organiser.orgId}/events/${SEED.events.paid.id}/addons`;
    for (const [kind, name] of [["park_ride", "Park and ride from Century City"], ["bus", "Return bus from Cape Town station"]]) {
      const r = await org.call("POST", url, { name, kind, priceCents: 6000, quantityTotal: 40 }, 201);
      assert((r.addon || r).kind === kind, js(r));
    }
    const list = await org.call("GET", url);
    assert(list.kinds.park_ride === "Park and ride" && list.kinds.bus === "Bus or shuttle", js(list.kinds));
  });

  // A paid sport event of the seeded organiser; orders count as real (not test mode) so they get race numbers.
  const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const ev = php(`$ev = tm_event(); q("UPDATE events SET category = 'sport', starts_at = ?, ends_at = ? WHERE id = ?", [iso_in(600), iso_in(5 * 3600), $ev['id']]); tm_out(row('SELECT * FROM events WHERE id = ?', [$ev['id']]) + ['ticketTypeId' => $ev['ticketTypeId']]);`);
  const buy = (n) => php(`$o = tm_order(json_decode(${js(js(ev))}, true), ${n}); tm_start($o); q('UPDATE orders SET test = 0 WHERE id = ?', [$o['id']]); q('UPDATE payments SET environment = ? WHERE order_id = ?', ['live', $o['id']]); tm_pay($o); q('UPDATE tickets SET test = 0 WHERE order_id = ?', [$o['id']]);
    tm_out(rows('SELECT code, qr_version, race_no FROM tickets WHERE order_id = ? ORDER BY race_no, created_at', [$o['id']]));`);
  const raceUrl = `/api/organiser/${SEED.organiser.orgId}/events/${ev.id}/race-numbers`;
  const payload = (t) => php(`tm_out(qr_payload(['code' => ${js(t.code)}, 'qr_version' => ${Number(t.qr_version)}]));`);
  let first = [], later = [];

  await test("MV6 race numbers: booking order, next numbers for new orders, shown at the gate, off hides and keeps them", async () => {
    first = buy(2);
    assert(first.length === 2 && first.every((t) => t.race_no === null), `no numbers while off: ${js(first)}`);
    let st = await org.call("PUT", raceUrl, { on: true, start: 100 });
    assert(st.on && st.numbered === 2 && st.next === 102, `on: ${js(st)}`);
    first = sql(DATA, "SELECT code, qr_version, race_no FROM tickets WHERE event_id = ? ORDER BY race_no", [ev.id]);
    assert(first.map((t) => Number(t.race_no)).join() === "100,101", `numbered in booking order: ${js(first)}`);
    later = buy(3);
    assert(later.map((t) => Number(t.race_no)).join() === "102,103,104", `new order takes the next numbers: ${js(later)}`);
    st = await org.call("GET", raceUrl);
    assert(st.entries === 5 && st.numbered === 5 && st.next === 105, `state: ${js(st)}`);
    const gate = await org.call("POST", "/api/staff/scan", { eventId: ev.id, payload: payload(first[0]) });
    assert(gate.outcome === "admitted" && gate.raceNo === 100, `gate: ${js(gate)}`);
    st = await org.call("PUT", raceUrl, { on: false });
    assert(!st.on && st.numbered === 5, `off keeps the numbers: ${js(st)}`);
    const gate2 = await org.call("POST", "/api/staff/scan", { eventId: ev.id, payload: payload(later[0]) });
    assert(gate2.outcome === "admitted" && gate2.raceNo === undefined, `off hides it at the gate: ${js(gate2)}`);
    const none = buy(1);
    assert(none[0].race_no === null, "no number for an order while off");
    st = await org.call("PUT", raceUrl, { on: true, start: 1 });
    assert(st.on && st.numbered === 6 && st.next === 106, `back on: continues after the highest: ${js(st)}`);
    assert(await status(new Client(BASE, DATA).call("GET", raceUrl)) === 401, "signed out is refused");
  });

  await test("MV7 medals: one per entry, a second scan says when, other events and unknown codes refused", async () => {
    const m1 = await org.call("POST", "/api/staff/medal", { eventId: ev.id, payload: payload(first[1]) });
    assert(m1.outcome === "medal" && m1.raceNo === 101 && m1.medals === 1 && m1.holderName, `first: ${js(m1)}`);
    const m2 = await org.call("POST", "/api/staff/medal", { eventId: ev.id, payload: payload(first[1]) });
    assert(m2.outcome === "medal_given" && m2.medalAt, `again: ${js(m2)}`);
    const other = await org.call("POST", "/api/staff/medal", { eventId: SEED.events.paid.id, payload: payload(first[0]) });
    assert(other.outcome === "wrong_event", `other event: ${js(other)}`);
    const bad = await org.call("POST", "/api/staff/medal", { eventId: ev.id, payload: "ZZZZZZZZZZ" });
    assert(bad.outcome === "invalid", `unknown: ${js(bad)}`);
    assert([403, 404].includes(await status(cust.call("POST", "/api/staff/medal", { eventId: ev.id, payload: payload(first[0]) }))), "a customer cannot give medals");
    const st = await org.call("GET", raceUrl);
    assert(st.medals === 1, `count: ${js(st)}`);
    const staffEv = (await org.call("GET", "/api/staff/events")).events.find((e) => e.id === ev.id);
    assert(staffEv && Number(staffEv.medals) === 1, `the scanner offers Medals for a sport event: ${js(staffEv)}`);
  });

  await test("MV8 the participant list: race number, contact details, check-in and medal times", async () => {
    const r = php(`[$f, $csv] = org_event_report(row('SELECT * FROM events WHERE id = ?', [${js(ev.id)}]), 'participants'); tm_out(['file' => $f, 'csv' => is_string($csv) ? $csv : implode('', iterator_to_array($csv))]);`);
    const lines = r.csv.trim().split(/\r?\n/).map((l) => l.replace(/"/g, ""));
    assert(/participants/.test(r.file) && lines[0].startsWith("Race number,Participant,Booked by,Email,Phone,Ticket type"), `header: ${lines[0]}`);
    assert(lines.length === 7, `6 entries: ${lines.length - 1}`);
    assert(/^100,/.test(lines[1]) && /,Yes,/.test(lines[1]) && /^101,.*,Yes,\d{4}-\d\d-\d\d \d\d:\d\d,/.test(lines[2]), `rows: ${lines.slice(1, 3).join(" | ")}`);
  });

  await test("MV9 proposals: run clubs, races and active events with MOVE, race numbers and medals", async () => {
    const r = php(`$s = PROPOSAL_SEGMENTS['active']; tm_out(['label' => $s['label'], 'ok' => count(array_filter($s['benefits'], fn($k) => isset(PROPOSAL_BENEFITS[$k]))) === count($s['benefits']), 'b' => $s['benefits'],
      'pub' => proposal_public(['segment' => 'active', 'benefits_json' => json_encode($s['benefits']), 'sent_by' => null, 'company' => 'Sunrise Runners', 'contact_name' => 'Thando', 'ref' => 'PR-TEST01', 'message' => null, 'terms' => null, 'status' => 'sent', 'email' => 'a@example.com', 'id' => uuid(), 'link_version' => 1, 'created_at' => now_iso(), 'updated_at' => now_iso(), 'sent_at' => now_iso(), 'viewed_at' => null, 'responded_at' => null])]);`);
    assert(r.label === "Run clubs, races and active events" && r.ok && ["move", "racenos", "medals"].every((k) => r.b.includes(k)), js(r).slice(0, 300));
    const txt = JSON.stringify(r.pub);
    assert(/Race day needs/.test(txt) && /Listed on MOVE/.test(txt) && /Race numbers/.test(txt) && /Medals and your data/.test(txt), txt.slice(0, 400));
  });

  let entryOrder = null;
  await test("MV10 entry details: emergency contact and ASA licence asked, encrypted, emergency for owners and managers only, not at the door", async () => {
    const st = await org.call("PUT", `/api/organiser/${SEED.organiser.orgId}/events/${ev.id}/race-entry`, { askEmergency: true, askAsa: true });
    assert(st.askEmergency && st.askAsa && st.detailsGiven === 0, `switches: ${js(st)}`);
    const sos = "'emergency' => ['name' => 'Nomsa Dlamini', 'phone' => '082 555 1234', 'relation' => 'Mother']";
    const r = php(`$ev = json_decode(${js(js(ev))}, true); $base = ['eventSlug' => $ev['slug'], 'items' => [['ticketTypeId' => $ev['ticketTypeId'], 'quantity' => 1]]];
      $msg = function ($fn) { try { $fn(); return 'none'; } catch (AppError $e) { return $e->getMessage(); } };
      $e1 = $msg(fn() => create_order(tm_buyer(), $base + ['idempotencyKey' => uuid()]));
      $e2 = $msg(fn() => create_order(tm_buyer(), $base + ['idempotencyKey' => uuid(), ${sos}]));
      $e3 = $msg(fn() => create_order(tm_buyer(), $base + ['idempotencyKey' => uuid(), ${sos}, 'asa' => ['number' => '!']]));
      $ok = create_order(tm_buyer(), $base + ['idempotencyKey' => uuid(), ${sos}, 'asa' => ['number' => 'wp  12345', 'club' => 'Sunrise AC']])['order'];
      $tmp = create_order(tm_buyer(), $base + ['idempotencyKey' => uuid(), ${sos}, 'asa' => ['temporary' => true]])['order'];
      $door = create_order(tm_buyer(), $base + ['idempotencyKey' => uuid(), 'door' => true])['order'];
      tm_start($ok); q('UPDATE orders SET test = 0 WHERE id = ?', [$ok['id']]); q("UPDATE payments SET environment = 'live' WHERE order_id = ?", [$ok['id']]); tm_pay($ok); q('UPDATE tickets SET test = 0 WHERE order_id = ?', [$ok['id']]);
      $raw = val('SELECT entry_details FROM orders WHERE id = ?', [$ok['id']]);
      $event = row('SELECT * FROM events WHERE id = ?', [$ev['id']]);
      $csv = fn($o) => (function ($c) { return is_string($c) ? $c : implode('', iterator_to_array($c)); })(org_event_report($event, 'participants', $o)[1]);
      tm_out(['e1' => $e1, 'e2' => $e2, 'e3' => $e3, 'plain' => str_contains((string) $raw, 'Nomsa') || str_contains((string) $raw, '12345'), 'read' => order_entry_read($raw),
        'tmp' => order_entry_read(val('SELECT entry_details FROM orders WHERE id = ?', [$tmp['id']])), 'door' => val('SELECT entry_details FROM orders WHERE id = ?', [$door['id']]),
        'owner' => $csv(['emergency' => true]), 'viewer' => $csv([]), 'id' => $ok['id']]);`);
    assert(/emergency contact/i.test(r.e1) && /ASA licence/i.test(r.e2) && /ASA licence/i.test(r.e3), `refusals: ${js([r.e1, r.e2, r.e3])}`);
    assert(!r.plain, "stored encrypted, not as plain text");
    assert(r.read.emergency?.name === "Nomsa Dlamini" && r.read.emergency.phone === "0825551234" && r.read.asa?.number === "WP 12345" && r.read.asa.club === "Sunrise AC", `read: ${js(r.read)}`);
    assert(r.tmp.asa?.temporary === true && r.door === null, `temporary and door: ${js([r.tmp, r.door])}`);
    const owner = r.owner.replace(/"/g, ""), viewer = r.viewer.replace(/"/g, "");
    assert(/ASA licence,Club,Emergency contact,Emergency phone,Relationship/.test(owner.split("\n")[0]) && /WP 12345,Sunrise AC,Nomsa Dlamini,0825551234,Mother/.test(owner), `owner csv: ${owner.split("\n").slice(0, 2).join(" | ")}`);
    assert(/ASA licence,Club\s*$/.test(viewer.split(/\r?\n/)[0]) && /WP 12345/.test(viewer) && !/Nomsa/.test(viewer), `viewer csv: ${viewer.split("\n")[0]}`);
    entryOrder = r.id;
    const st2 = await org.call("GET", raceUrl);
    assert(st2.detailsGiven >= 2, `count: ${js(st2)}`);
  });

  await test("MV11 entry details are cleared 30 days after the event", async () => {
    const r = php(`q('UPDATE events SET starts_at = ?, ends_at = ? WHERE id = ?', [iso_in(-41 * 86400), iso_in(-40 * 86400), ${js(ev.id)}]); $n = entry_details_prune();
      tm_out(['n' => $n, 'left' => (int) val('SELECT COUNT(*) FROM orders WHERE event_id = ? AND entry_details IS NOT NULL', [${js(ev.id)}]), 'other' => (int) val('SELECT COUNT(*) FROM orders WHERE id = ?', [${js(entryOrder || "")}])]);`);
    assert(r.n >= 2 && r.left === 0 && r.other === 1, `prune: ${js(r)}`);
  });

  await test("MV12 home page slideshow: night-out ticket, MOVE banner, MOVE ticket; banner buttons work; dots choose; no movement when motion is turned off", async () => {
    const browser = await chromium.launch(process.env.TR_CHROME ? { executablePath: process.env.TR_CHROME } : {});
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
      await page.goto(BASE + "/", { waitUntil: "networkidle" });
      const on = () => page.locator(".hero-slide.is-on").getAttribute("data-slide");
      assert(await page.locator("[data-hero-slides]").isVisible(), "no slideshow in the opening section");
      assert(await on() === "0", "does not start on the night-out ticket");
      await page.waitForTimeout(6800);
      assert(await on() === "1", "the MOVE banner did not come up after 6 seconds");
      const banner = page.locator(".hero-move");
      const words = await banner.innerText();
      assert(/MOVE/.test(words) && /Run, ride and play together/.test(words.replace(/\s+/g, " ")) && await banner.locator('a[href="/move#run-clubs"]').isVisible(), `banner words or link wrong: ${words}`);
      assert(!(await page.locator('.hero-slide[data-slide="0"]').evaluate((el) => el.inert === false)), "the hidden night-out slide can still be tabbed into");
      await banner.getByRole("button", { name: "Get MOVE alerts" }).click();
      await page.getByRole("dialog").waitFor({ timeout: 5000 });
      assert(/Sign in to get an email when something new is listed on MOVE/.test(await page.getByRole("dialog").innerText()), "signed out, Get MOVE alerts did not ask to sign in");
      await page.keyboard.press("Escape"); await page.waitForTimeout(400);
      await page.locator('.hero-dot[data-go="0"]').click();
      assert(await on() === "0" && await page.locator('.hero-dot[data-go="0"]').getAttribute("aria-pressed") === "true", "the first dot does not bring the night-out ticket back");
      await page.locator('.hero-dot[data-go="2"]').click(); await page.waitForTimeout(900);
      const move = page.locator(".hero-slide-move");
      assert(await move.getAttribute("href") === "/move" && /Your next run/.test(await move.innerText()) && /1024/.test(await move.innerText()), "MOVE ticket: link or words wrong");
      await Promise.all([page.waitForURL(/\/move$/), move.click()]);
      const still = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
      await still.goto(BASE + "/", { waitUntil: "networkidle" }); await still.waitForTimeout(6800);
      assert(await still.locator(".hero-slide.is-on").getAttribute("data-slide") === "0", "moved on by itself with motion turned off");
    } finally { await browser.close(); }
  });

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
