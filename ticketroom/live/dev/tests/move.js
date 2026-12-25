// MOVE by TicketRoom and transport extras, MV1-MV5:
//   MV1 /move shows the hero, run clubs, active events, safety tips and the first-run guide, light and dark;
//       "Use my location" lists what is nearest within the chosen distance
//   MV2 MOVE alerts: signed out is refused; a customer turns them on and off
//   MV3 a new public run club or sport event is emailed once to everyone with alerts on; a private one is not
//   MV4 the unsubscribe link in that email stops the alerts
//   MV5 organisers sell park and ride and bus or shuttle seats as extras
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

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
