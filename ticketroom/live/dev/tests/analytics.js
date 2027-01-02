// Website visitors, AN1-AN7:
//   AN1 a visit to the home page, an event and its ticket page is counted:
//       the page, the event, the source (utm_source), the device; no IP stored
//   AN2 the same visitor on the same day is one visitor, a different browser another
//   AN3 not counted: bots, "do not track", Global Privacy Control, analytics
//       turned off in Cookie settings
//   AN4 private links are cut down: an order link keeps only "/orders";
//       an unknown event or an odd path is dropped
//   AN5 TicketRoom staff see the site figures; customers and organisers cannot
//   AN6 the organiser sees their event's visitors, sources and share who bought;
//       another organiser's event is refused
//   AN7 the admin page and the organiser's Visitors card show with no errors;
//       the 5-day sales update counts the event page visitors
//
//   node tests/analytics.js <dir from serve.sh> [port]
const path = require("path");
const { execFileSync } = require("child_process");
const { Client, sql, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: analytics.js <dir from serve.sh> [port]"); process.exit(2); }
const BASE = `http://localhost:${process.argv[3] || 8787}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const LIB = path.join(__dirname, "money-lib.php");
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const ENV = { ...process.env, no_proxy: "localhost,127.0.0.1", NO_PROXY: "localhost,127.0.0.1" };
const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const PC = (n) => `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.${n} Safari/537.36`;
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
// A page view sent the way the site sends it, with a chosen browser.
const hit = (body, ua, extra = {}) => fetch(`${BASE}/api/t`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "user-agent": ua, ...extra }, body: JSON.stringify(body) }).then((r) => r.json());
const count = (where, p = []) => Number(sql(DATA, `SELECT COUNT(*) AS n FROM page_views WHERE ${where}`, p)[0].n);

(async () => {
  const { chromium } = require("playwright");
  // A fresh event of the seed organiser, so the counts start at zero.
  const ev = php(`$src = ${js(SEED.events.free.id)};
    $e = row('SELECT * FROM events WHERE id = ?', [$src]); $id = uuid();
    $e['id'] = $id; $e['slug'] = 'visitor-night-' . strtolower(random_code(6)); $e['ref'] = new_ref('events'); $e['title'] = 'Visitor Night';
    $e['status'] = 'published'; $e['starts_at'] = iso_in(30 * 86400); $e['ends_at'] = iso_in(30 * 86400 + 6 * 3600); $e['published_at'] = iso_in(-6 * 86400);
    insert('events', $e);
    $tt = row('SELECT * FROM ticket_types WHERE event_id = ? ORDER BY sort_order LIMIT 1', [$src]);
    $a = $tt; $a['id'] = uuid(); $a['event_id'] = $id; $a['name'] = 'Visitor General'; $a['quantity_sold'] = 0; $a['quantity_held'] = 0; $a['quantity_total'] = 50; $a['status'] = 'on_sale'; $a['release_after'] = null; $a['sales_start_at'] = null; $a['sales_end_at'] = null; insert('ticket_types', $a);
    tm_out(['id' => $id, 'slug' => $e['slug'], 'ga' => $a['id']]);`);
  const b = await chromium.launch({ executablePath: CHROME });
  const errors = [];
  try {
    await test("AN1 home, event and ticket page visits are counted with page, event, source and device; no IP stored", async () => {
      const ctx = await b.newContext({ userAgent: PHONE, viewport: { width: 390, height: 844 } });
      const p = await ctx.newPage();
      for (const u of ["/", `/events/${ev.slug}?utm_source=radio&utm_campaign=Jozi%20FM`, `/events/${ev.slug}/tickets`]) {
        const sent = p.waitForResponse((r) => r.url().endsWith("/api/t"), { timeout: 15000 });
        // Each page is opened from the one before, as a visitor clicking through would.
        await p.goto(BASE + u, { referer: u === "/" ? undefined : p.url() }); await sent;
      }
      await ctx.close();
      const rows = sql(DATA, "SELECT * FROM page_views WHERE event_id = ? ORDER BY at", [ev.id]);
      assert(rows.length === 2, `2 event rows, got ${rows.length}`);
      assert(rows[0].page === "event" && rows[1].page === "tickets", rows.map((r) => r.page).join());
      assert(rows[0].source === "radio" && rows[0].campaign === "Jozi FM" && rows[0].device === "mobile", js(rows[0]));
      assert(rows[1].source === "internal", `the ticket page came from the event page: ${rows[1].source}`);
      assert(/^[0-9a-f]{20}$/.test(rows[0].visitor) && rows[0].visitor === rows[1].visitor, "one day-code for the visit");
      const cols = Object.keys(rows[0]).join();
      assert(!/ip|agent/.test(cols) && !JSON.stringify(rows).includes("127.0.0.1"), `no IP or browser string kept: ${cols}`);
      assert(count("visitor = ? AND page = 'home'", [rows[0].visitor]) === 1, "the home page visit");
    });

    await test("AN2 the same browser is one visitor; a different browser is another", async () => {
      for (const ua of [PC(1), PC(1), PC(2)]) await hit({ path: `/events/${ev.slug}`, referrer: "https://www.facebook.com/" }, ua);
      const v = sql(DATA, "SELECT COUNT(DISTINCT visitor) AS n, COUNT(*) AS views FROM page_views WHERE event_id = ? AND source = 'Facebook'", [ev.id])[0];
      assert(Number(v.n) === 2 && Number(v.views) === 3, js(v));
    });

    await test("AN3 bots, do-not-track, Global Privacy Control and analytics turned off are not counted", async () => {
      const before = count("event_id = ?", [ev.id]);
      await hit({ path: `/events/${ev.slug}` }, "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)");
      await hit({ path: `/events/${ev.slug}` }, "curl/8.5.0");
      await hit({ path: `/events/${ev.slug}` }, PC(3), { dnt: "1" });
      await hit({ path: `/events/${ev.slug}` }, PC(4), { "sec-gpc": "1" });
      const ctx = await b.newContext({ userAgent: PC(5) });
      await ctx.addInitScript(() => localStorage.setItem("tr_consent", JSON.stringify({ v: 1, at: new Date().toISOString(), functional: false, analytics: false })));
      const p = await ctx.newPage();
      let sent = 0; p.on("request", (r) => { if (r.url().endsWith("/api/t")) sent++; });
      await p.goto(`${BASE}/events/${ev.slug}`); await p.waitForSelector("h1"); await p.waitForTimeout(800);
      await ctx.close();
      assert(sent === 0, `the page sent ${sent} counts with analytics off`);
      assert(count("event_id = ?", [ev.id]) === before, "nothing new counted");
    });

    await test("AN4 an order link keeps only /orders; unknown events and odd paths are dropped", async () => {
      await hit({ path: "/orders/TR-ABC123" }, PC(6));
      const r = sql(DATA, "SELECT path, page FROM page_views WHERE path LIKE '/orders%' ORDER BY at DESC LIMIT 1")[0];
      assert(r && r.path === "/orders" && r.page === "order", js(r));
      const n = count("1 = 1");
      await hit({ path: "/events/no-such-event" }, PC(6));
      await hit({ path: "javascript:alert(1)" }, PC(6));
      await hit({ path: "/" + "a".repeat(400) }, PC(6));
      assert(count("1 = 1") === n, "nothing counted");
      const r2 = await hit({ path: "/<script>" }, PC(6));
      assert(r2.ok === true, "always answers the same way");
    });

    const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, process.env.TR_TEST_ADMIN_PASSWORD);
    const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");

    await test("AN5 staff see the site figures; customers and organisers cannot", async () => {
      const d = await admin.call("GET", "/api/admin/analytics?days=7");
      assert(d.days === 7 && d.daily.length === 7, `7 days: ${d.daily.length}`);
      assert(d.totals.visitors >= 3 && d.totals.views >= d.totals.visitors, js(d.totals));
      assert(d.funnel.eventPage >= 3 && d.funnel.ticketPage >= 1, js(d.funnel));
      assert(d.sources.some((s) => s.source === "radio") && d.sources.some((s) => s.source === "Facebook") && !d.sources.some((s) => s.source === "internal"), js(d.sources));
      assert(d.events.some((e) => e.slug === ev.slug), "the event is among the most visited");
      assert(d.devices.some((x) => x.device === "mobile") && d.liveNow >= 1, js(d.devices));
      await org.call("GET", "/api/admin/analytics", undefined, 403);
      const anon = new Client(BASE, DATA);
      await anon.call("GET", "/api/admin/analytics", undefined, 401);
    });

    await test("AN6 the organiser sees the event's visitors and share who bought; another organiser's event is refused", async () => {
      const buyer = new Client(BASE, DATA);
      await buyer.call("POST", "/api/public/orders", { eventSlug: ev.slug, items: [{ ticketTypeId: ev.ga, quantity: 1 }], guest: { fullName: "Visitor Buyer", email: `vis-${Date.now()}@example.test` }, idempotencyKey: `an-${Date.now()}` });
      const v = await org.call("GET", `/api/organiser/${SEED.organiser.orgId}/events/${ev.id}/visitors`);
      assert(v.visitors === 3 && v.ticketPage === 1 && v.orders >= 1, js({ visitors: v.visitors, ticketPage: v.ticketPage, orders: v.orders }));
      assert(v.conversion > 0 && v.daily.length === 30 && v.sources[0].visitors >= 1, js(v.sources));
      const other = sql(DATA, "SELECT o.id AS org, e.id AS ev FROM events e JOIN organisers o ON o.id = e.organiser_id WHERE o.id <> ? LIMIT 1", [SEED.organiser.orgId])[0];
      if (other) await org.call("GET", `/api/organiser/${other.org}/events/${other.ev}/visitors`, undefined, 403).catch(async () => org.call("GET", `/api/organiser/${other.org}/events/${other.ev}/visitors`, undefined, 404));
      await org.call("GET", `/api/organiser/${SEED.organiser.orgId}/events/${SEED.events.free.id}/visitors`);
    });

    await test("AN7 the admin page and the organiser's Visitors card show without errors; the sales update counts visitors", async () => {
      const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
      await ctx.addCookies(Object.entries(admin.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      const p = await ctx.newPage();
      p.on("pageerror", (e) => errors.push(e.message)); p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
      await p.goto(`${BASE}/admin#/visitors`);
      await p.waitForSelector(".funnel", { timeout: 15000 });
      const t = await p.textContent("main");
      assert(/Website visitors/.test(t) && /Where visitors come from/.test(t) && /Visitor Night/.test(t), "admin page content");
      await p.click('[data-days="90"]'); await p.waitForSelector('[data-days="90"][aria-pressed="true"]');
      await ctx.clearCookies();
      await ctx.addCookies(Object.entries(org.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      await p.goto(`${BASE}/organiser#/events/${ev.id}`);
      await p.waitForFunction(() => /Opened your event page/.test(document.body.textContent), null, { timeout: 15000 });
      await ctx.close();
      assert(!errors.length, errors.join(" | "));
      const d = php(`tm_out(sales_update_data(row('SELECT * FROM events WHERE id = ?', [${js(ev.id)}])));`);
      assert(d.visitors === 3, `visitors in the update: ${d.visitors}`);
      const mail = php(`tm_out(tpl('salesUpdate', ['name' => 'Naledi', 'event' => row('SELECT * FROM events WHERE id = ?', [${js(ev.id)}]), 'data' => sales_update_data(row('SELECT * FROM events WHERE id = ?', [${js(ev.id)}]))])['body']);`);
      assert(/People who opened your event page in the last 5 days: 3/.test(mail), mail.slice(0, 400));
    });
  } finally { await b.close(); }
  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures) process.exit(1);
  console.log("All analytics tests passed.");
})().catch((e) => { console.error(e); process.exit(1); });
