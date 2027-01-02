// Ticket phases with their own prices, PH1-PH7:
//   PH1 the organiser sets up Early Bird, Phase 2 and General, each with its own
//       price, Phase 2 opening when Early Bird sells out and General after Phase 2;
//       a phase that would go round in a circle is refused
//   PH2 the event page shows Early Bird on sale at its price, the later phases as
//       "next" (with the phase they follow) and a dated phase as coming soon
//   PH3 a later phase cannot be bought early, and the quote charges the Early Bird price
//   PH4 once Early Bird sells out, Phase 2 opens by itself and is charged at its own
//       price, fee included; General still waits for Phase 2
//   PH5 pausing a phase, or reaching its stop-selling time, opens the next one
//   PH6 in a browser, the ticket page shows the prices and "Next release" for the waiting phase
//   PH7 a dated phase opens at its time; before then it cannot be bought
//
//   node tests/phases.js <dir from serve.sh> [port]
const path = require("path");
const { execFileSync } = require("child_process");
const { Client, sql } = require("../lib");
const { chromium } = require("playwright");

const DIR = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: phases.js <dir from serve.sh> [port]"); process.exit(2); }
const BASE = `http://localhost:${process.argv[3] || 8787}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const LIB = path.join(__dirname, "money-lib.php");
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
const iso = (ms) => new Date(Date.now() + ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const H = 36e5;
const stamp = Date.now();
let n = 0;
const idem = () => `ph-${stamp}-${++n}`;
const guest = () => ({ fullName: `Phase Buyer ${++n}`, email: `phase-buyer-${n}-${stamp}@example.test` });
const refused = async (p) => { try { await p; } catch (e) { return e.message; } throw new Error("expected a refusal"); };

(async () => {
  const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const orgId = SEED.organiser.orgId;
  // A paid event of the seeded organiser, still a draft so ticket types can be added through the organiser API.
  const ev = php(`$e = tm_event(['status' => 'draft', 'organiser_id' => ${js(orgId)}]); q('DELETE FROM ticket_types WHERE event_id = ?', [$e['id']]); tm_out(['id' => $e['id'], 'slug' => $e['slug']]);`);
  const TT = `/api/organiser/${orgId}/events/${ev.id}/ticket-types`;
  const publish = () => sql(DATA, "UPDATE events SET status = 'published', published_at = ? WHERE id = ?", [iso(0), ev.id]);
  const types = async () => { const r = await new Client(BASE, DATA).call("GET", `/api/public/events/${ev.slug}`); return Object.fromEntries((r.ticketTypes || r.event.ticketTypes).map((t) => [t.name, t])); };
  const quote = (ttId, quantity) => new Client(BASE, DATA).call("POST", "/api/public/checkout/quote", { eventSlug: ev.slug, items: [{ ticketTypeId: ttId, quantity }] });
  const order = (ttId, quantity) => new Client(BASE, DATA).call("POST", "/api/public/orders", { eventSlug: ev.slug, items: [{ ticketTypeId: ttId, quantity }], guest: guest(), idempotencyKey: idem() });
  // Pays an order through the sandbox, exactly as the payment page does.
  const pay = (ref) => php(`$o = row('SELECT * FROM orders WHERE reference = ?', [${js(ref)}]); tm_out(tm_pay($o)['status']);`);
  const ids = {};

  await test("PH1 the organiser sets up Early Bird R150, Phase 2 R200 and General R250 as phases; a circle is refused", async () => {
    ids.eb = (await org.call("POST", TT, { name: "Early Bird", priceCents: 15000, quantityTotal: 3, perOrderLimit: 3, sortOrder: 1 }, 201)).ticketType.id;
    ids.p2 = (await org.call("POST", TT, { name: "Phase 2", priceCents: 20000, quantityTotal: 3, perOrderLimit: 3, sortOrder: 2, releaseAfter: ids.eb }, 201)).ticketType.id;
    ids.ga = (await org.call("POST", TT, { name: "General", priceCents: 25000, quantityTotal: 50, perOrderLimit: 6, sortOrder: 3, releaseAfter: ids.p2 }, 201)).ticketType.id;
    ids.late = (await org.call("POST", TT, { name: "Late Night", priceCents: 12000, quantityTotal: 20, sortOrder: 4, salesStartAt: iso(2 * H) }, 201)).ticketType.id;
    const msg = await refused(org.call("PATCH", `${TT}/${ids.eb}`, { releaseAfter: ids.ga }));
    assert(/circle|round|loop|itself|409|400|422/i.test(msg), `circle refused: ${msg}`);
    const rows = sql(DATA, "SELECT name, price_cents, release_after FROM ticket_types WHERE event_id = ? ORDER BY sort_order", [ev.id]);
    assert(rows.map((r) => `${r.name}:${r.price_cents}:${r.release_after || "-"}`).join(" ") === `Early Bird:15000:- Phase 2:20000:${ids.eb} General:25000:${ids.p2} Late Night:12000:-`, js(rows));
    publish();
  });

  await test("PH2 the event page: Early Bird on sale at R150, Phase 2 and General next, Late Night coming soon", async () => {
    const t = await types();
    assert(t["Early Bird"].release_state === "on_sale" && t["Early Bird"].price_cents === 15000, js(t["Early Bird"]));
    assert(t["Phase 2"].release_state === "next" && t["Phase 2"].release_after_name === "Early Bird" && t["Phase 2"].price_cents === 20000, js(t["Phase 2"]));
    assert(t.General.release_state === "next" && t.General.release_after_name === "Phase 2", js(t.General));
    assert(t["Late Night"].release_state === "scheduled", js(t["Late Night"]));
  });

  await test("PH3 Phase 2 cannot be bought while Early Bird has tickets; the quote charges R150 each", async () => {
    const msg = await refused(order(ids.p2, 1));
    assert(/Phase 2 goes on sale when Early Bird sells out/.test(msg), msg);
    const q = (await quote(ids.eb, 2)).quote;
    assert(q.lines[0].unitPriceCents === 15000 && q.subtotalCents === 30000 && q.totalCents === q.subtotalCents + q.feeCents - q.discountCents, js(q));
  });

  await test("PH4 Early Bird sells out: Phase 2 opens at R200, fee included; General still waits", async () => {
    const o = await order(ids.eb, 3);
    assert(pay(o.order.reference) === "paid", "Early Bird order paid");
    const t = await types();
    assert(t["Early Bird"].remaining === 0 || t["Early Bird"].remaining === undefined, `Early Bird sold out: ${js(t["Early Bird"])}`);
    assert(t["Phase 2"].release_state === "on_sale", `Phase 2 open: ${js(t["Phase 2"])}`);
    assert(t.General.release_state === "next", `General waits: ${js(t.General)}`);
    const q = (await quote(ids.p2, 2)).quote;
    const o2 = await order(ids.p2, 2);
    const row = sql(DATA, "SELECT subtotal_cents, fee_cents, total_cents, status FROM orders WHERE reference = ?", [o2.order.reference])[0];
    assert(q.lines[0].unitPriceCents === 20000 && row.subtotal_cents === 40000 && row.fee_cents === q.feeCents && row.total_cents === q.totalCents, `quote ${js(q)} order ${js(row)}`);
    assert(pay(o2.order.reference) === "paid", "Phase 2 order paid");
    const tickets = sql(DATA, "SELECT tt.name, t.price_cents FROM tickets t JOIN ticket_types tt ON tt.id = t.ticket_type_id WHERE t.event_id = ? ORDER BY t.price_cents", [ev.id]);
    assert(tickets.map((x) => `${x.name}:${x.price_cents}`).join(" ") === "Early Bird:15000 Early Bird:15000 Early Bird:15000 Phase 2:20000 Phase 2:20000", js(tickets));
  });

  await test("PH5 pausing Phase 2 (1 left) opens General at R250; a passed stop-selling time does the same", async () => {
    sql(DATA, "UPDATE ticket_types SET status = 'paused' WHERE id = ?", [ids.p2]);
    let t = await types();
    assert(t.General.release_state === "on_sale" && t.General.price_cents === 25000, `General open after the pause: ${js(t.General)}`);
    sql(DATA, "UPDATE ticket_types SET status = 'on_sale', sales_end_at = ? WHERE id = ?", [iso(-60e3), ids.p2]);
    t = await types();
    assert(t["Phase 2"].release_state === "ended" && t.General.release_state === "on_sale", `after the stop time: ${js([t["Phase 2"], t.General])}`);
    const q = (await quote(ids.ga, 1)).quote;
    assert(q.lines[0].unitPriceCents === 25000, js(q));
  });

  await test("PH6 the ticket page in a browser: Phase 2 at R200 with General as the next release", async () => {
    const browser = await chromium.launch(process.env.TR_CHROME ? { executablePath: process.env.TR_CHROME } : {});
    try {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await ctx.addInitScript(() => { try { localStorage.setItem("tr_consent", JSON.stringify({ v: 1, at: new Date().toISOString(), functional: false, analytics: false })); } catch {} });
      const p = await ctx.newPage();
      sql(DATA, "UPDATE ticket_types SET sales_end_at = NULL WHERE id = ?", [ids.p2]);
      await p.goto(`${BASE}/events/${ev.slug}/tickets`);
      await p.getByText("Next release").first().waitFor({ timeout: 10000 });
      const txt = (await p.locator("main").innerText()).replace(/\s+/g, " ");
      assert(/Phase 2/.test(txt) && /R\s?200/.test(txt), `Phase 2 and its price: ${txt.slice(0, 400)}`);
      assert(/opens when Phase 2 sells out/.test(txt), `General waits for Phase 2: ${txt.slice(0, 400)}`);
    } finally { await browser.close(); }
  });

  await test("PH7 Late Night cannot be bought before its time and opens by itself at it", async () => {
    const msg = await refused(order(ids.late, 1));
    assert(/not on sale right now/.test(msg), msg);
    sql(DATA, "UPDATE ticket_types SET sales_start_at = ? WHERE id = ?", [iso(-60e3), ids.late]);
    const t = await types();
    assert(t["Late Night"].release_state === "on_sale", js(t["Late Night"]));
    const o = await order(ids.late, 1);
    assert(o.order.reference, "Late Night booked");
  });

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
