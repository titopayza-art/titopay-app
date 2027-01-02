// The admin Overview, OV1-OV3:
//   OV1 staff only; the period is 7, 30, 90 or 365 days (anything else is 30),
//       with one row per day
//   OV2 a live sale shows everywhere it should: sales, orders, tickets,
//       earnings, today, the day's bar, top events, cities, coming up, latest
//       orders, online sales and money owed to organisers; a test-mode sale
//       does not (run inside a transaction that is rolled back)
//   OV3 the page shows every section without errors; the chart switches
//       between sales, orders and visitors, and per day, week and month
//
//   node tests/overview.js <dir from serve.sh> [port]
const path = require("path");
const { execFileSync } = require("child_process");
const { Client, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: overview.js <dir from serve.sh> [port]"); process.exit(2); }
const BASE = `http://localhost:${process.argv[3] || 8787}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const LIB = path.join(__dirname, "money-lib.php");
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const ENV = { ...process.env, no_proxy: "localhost,127.0.0.1", NO_PROXY: "localhost,127.0.0.1" };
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

(async () => {
  const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, process.env.TR_TEST_ADMIN_PASSWORD);

  await test("OV1 staff only; 7, 30, 90 or 365 days, one row per day", async () => {
    const week = await admin.call("GET", "/api/admin/overview?days=7");
    assert(week.days === 7 && week.daily.length === 7 && week.kpi.gmv && week.money && week.today, js({ days: week.days, n: week.daily.length }));
    const odd = await admin.call("GET", "/api/admin/overview?days=13");
    assert(odd.days === 30 && odd.daily.length === 30, `odd period: ${odd.days}, ${odd.daily.length}`);
    const year = await admin.call("GET", "/api/admin/overview?days=365");
    assert(year.daily.length === 365, `year: ${year.daily.length}`);
    const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
    await org.call("GET", "/api/admin/overview", undefined, 403);
    await new Client(BASE, DATA).call("GET", "/api/admin/overview", undefined, 401);
  });

  await test("OV2 a live sale shows in every figure; a test sale does not", async () => {
    const r = php(`tm_out(tm_rollback(function () {
      $before = adm_overview(7);
      $ev = tm_event(['city' => 'Overview Test City', 'starts_at' => iso_in(3 * 86400), 'ends_at' => iso_in(3 * 86400 + 14400), '_price' => 20000]);
      $o = tm_order($ev, 2); tm_start($o);
      // What a live payment looks like, without sending anything anywhere.
      q("UPDATE orders SET test = 0 WHERE id = ?", [$o['id']]);
      q("UPDATE payments SET environment = 'live' WHERE order_id = ?", [$o['id']]);
      $o = tm_pay($o);
      $t = tm_buy($ev, 1);
      return ['before' => $before, 'after' => adm_overview(7), 'event' => $ev['id'],
        'order' => ['ref' => $o['reference'], 'total' => (int) $o['total_cents'], 'status' => $o['status'], 'test' => (int) $o['test']],
        'testOrder' => ['test' => (int) $t['test'], 'status' => $t['status']]];
    }));`);
    const { before: b, after: a, order: o } = r;
    assert(o.status === "paid" && o.test === 0 && o.total > 0 && r.testOrder.test === 1 && r.testOrder.status === "paid", js({ o, t: r.testOrder }));
    const d = (k) => a.kpi[k].now - b.kpi[k].now;
    assert(d("gmv") === o.total && d("orders") === 1 && d("paidOrders") === 1 && d("tickets") === 2, js({ gmv: d("gmv"), orders: d("orders"), tickets: d("tickets"), total: o.total }));
    assert(d("earned") > 0 && d("earned") < o.total, `earnings: ${d("earned")}`);
    assert(a.today.gmv - b.today.gmv === o.total && a.today.orders - b.today.orders === 1, js({ a: a.today, b: b.today }));
    assert(a.daily.at(-1).gmv - b.daily.at(-1).gmv === o.total, js({ a: a.daily.at(-1), b: b.daily.at(-1) }));
    const top = a.topEvents.find((e) => e.id === r.event);
    assert(top && top.gmv === o.total && top.tickets === 2 && top.orders === 1, js(a.topEvents));
    assert(a.cities.some((c) => c.city === "Overview Test City" && c.tickets === 2), js(a.cities));
    assert(a.upcoming.some((u) => u.id === r.event && u.sold >= 2 && u.capacity > 0), js(a.upcoming));
    assert(a.recent[0].reference === o.ref && a.recent[0].total_cents === o.total, js(a.recent[0]));
    const online = (x) => x.channels.find((c) => c.label === "Online").gmv;
    assert(online(a) - online(b) === o.total, js(a.channels));
    assert(a.money.heldForOrganisers > b.money.heldForOrganisers, js({ a: a.money, b: b.money }));
  });

  const { chromium } = require("playwright");
  const br = await chromium.launch({ executablePath: CHROME });
  try {
    await test("OV3 every section shows without errors; the chart switches series and period", async () => {
      const ctx = await br.newContext({ viewport: { width: 1366, height: 900 } });
      await ctx.addCookies(Object.entries(admin.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      const p = await ctx.newPage();
      const errors = [];
      p.on("pageerror", (e) => errors.push(e.message)); p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
      await p.goto(`${BASE}/admin#/`);
      await p.waitForSelector(".ov-strips", { timeout: 15000 });
      const t = await p.textContent("main");
      for (const s of ["Today so far", "All time", "Ticket sales", "TicketRoom earnings", "Tickets issued", "Website visitors", "Check-ins at the gate", "Needs attention",
        "Top events", "Top organisers", "How tickets were sold", "Tickets by city", "Coming up in the next 14 days", "Latest orders", "Money", "Ledger integrity"]) assert(t.includes(s), `missing: ${s}`);
      const title = () => p.textContent("[data-chart-title]");
      assert(/Ticket sales per day/.test(await title()), await title());
      await p.click('[data-series="orders"]');
      assert(/Orders per day/.test(await title()) && (await p.getAttribute('[data-series="orders"]', "aria-pressed")) === "true", await title());
      await p.click('[data-series="visitors"]');
      assert(/Website visitors per day/.test(await title()), await title());
      await p.click('[data-days="90"]'); await p.waitForSelector('[data-days="90"][aria-pressed="true"]');
      assert(/per week/.test(await title()), await title());
      await p.click('[data-days="365"]'); await p.waitForSelector('[data-days="365"][aria-pressed="true"]');
      assert(/per month/.test(await title()) && (await p.$$("svg.chart path.bar, svg.chart g")).length <= 14, await title());
      // The period is remembered for the session.
      await p.reload(); await p.waitForSelector('[data-days="365"][aria-pressed="true"]', { timeout: 15000 });
      await p.click('[data-days="30"]'); await p.waitForSelector('[data-days="30"][aria-pressed="true"]');
      await ctx.close();
      assert(!errors.length, errors.join(" | "));
    });
  } finally { await br.close(); }

  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures) process.exit(1);
  console.log("All overview tests passed.");
})().catch((e) => { console.error(e); process.exit(1); });
