// Ticket sales (specials): an organiser lowers a ticket's price for a while.
//
//   TR_TEST_ADMIN_PASSWORD=... node ticketroom/live/dev/tests/sale.js <dir from serve.sh> [port]
//
// SA1 put on sale: buyers see the sale price and the usual price, checkout charges the sale price
// SA2 rules: only lower than the usual price, at least R10, not on free tickets, not for customers,
//     the usual price is never overwritten, and it cannot be changed while the sale is on
// SA3 ending: by hand, and by itself at its end time (on the next page view and in the cron)
// SA4 phone: the organiser starts and ends a sale in the portal; the ticket page shows it
//
// The sale runs on a ticket type made for this test on the seeded paid event,
// and that type is paused at the end so other suites never see it.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const { chromium, devices } = require("playwright");
const { Client, sql } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = process.argv[3] || "8640";
const BASE = `http://localhost:${PORT}`;
const CHROME = process.env.TR_CHROME || undefined;
if (!process.argv[2] || !fs.existsSync(path.join(DIR, "seed.json"))) { console.error("usage: sale.js <dir from serve.sh> [port]"); process.exit(2); }
const SEED = JSON.parse(fs.readFileSync(path.join(DIR, "seed.json"), "utf8"));
const DATA = path.join(DIR, "ticketroom-data");

let failures = 0, passes = 0;
async function test(name, fn) {
  try { await fn(); passes++; console.log(`PASS  ${name}`); }
  catch (e) { failures++; console.log(`FAIL  ${name}  ${String(e.message || e).split("\n")[0].slice(0, 400)}`); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };
const one = (q, p = []) => sql(DATA, q, p)[0];
const stamp = Date.now().toString(36);
const PRELUDE = `error_reporting(E_ALL); require $argv[1] . '/public_html/api/bootstrap.php'; tr_load(); tr_load_routes();
function out($v) { echo json_encode($v, JSON_UNESCAPED_SLASHES); }
`;
const php = (code, ...args) => { const o = execFileSync("php", ["-r", PRELUDE + code, DIR, ...args.map(String)], { encoding: "utf8" }); try { return JSON.parse(o || "null"); } catch { return o; } };
const status = async (p) => { try { await p; return 200; } catch (e) { const m = String(e.message).match(/-> (\d{3})/); return m ? Number(m[1]) : 0; } };
const ev = SEED.events.paid;
const ORG = `/api/organiser/${SEED.organiser.orgId}/events/${ev.id}`;
const later = (s) => new Date(Date.now() + s * 1000).toISOString();

(async () => {
  const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const cust = new Client(BASE, DATA); await cust.login(SEED.customer.email, SEED.customer.password, "customer");
  const guest = new Client(BASE, DATA); await guest.refreshCsrf();
  // A ticket type of our own on the paid event: R200, 100 tickets.
  const TT = crypto.randomUUID(), NAME = `Sale test ${stamp}`;
  sql(DATA, "INSERT INTO ticket_types (id, event_id, name, price_cents, quantity_total, per_order_limit, status, sort_order, created_at, kind, admits) VALUES (?, ?, ?, 20000, 100, 10, 'on_sale', 900, ?, 'general', 1)", [TT, ev.id, NAME, new Date().toISOString()]);
  const SALE = `${ORG}/ticket-types/${TT}/sale`;
  const row = () => one("SELECT price_cents, regular_price_cents, sale_label, sale_ends_at FROM ticket_types WHERE id = ?", [TT]);
  const pubType = async () => (await guest.call("GET", `/api/public/events/${ev.slug}`)).ticketTypes.find((t) => t.id === TT);
  const browser = await chromium.launch(CHROME ? { executablePath: CHROME } : {});
  try {
    await test("SA1 put on sale: buyers see the sale price and the usual price, checkout charges the sale price", async () => {
      const r = await org.call("PUT", SALE, { salePriceCents: 15000, label: "Weekend deal" });
      assert(Number(r.ticketType.price_cents) === 15000 && Number(r.ticketType.regular_price_cents) === 20000, "saved: " + JSON.stringify(r.ticketType));
      const t = await pubType();
      assert(t && Number(t.price_cents) === 15000 && Number(t.regular_price_cents) === 20000 && t.sale_label === "Weekend deal", "public type: " + JSON.stringify(t));
      const list = await guest.call("GET", `/api/public/events?q=${encodeURIComponent(ev.title.split(":")[0])}`);
      const card = (list.events || list.items || []).find((x) => x.id === ev.id);
      assert(card && Number(card.on_sale_specials) >= 1, "listing flags the special: " + JSON.stringify(card && { on: card.on_sale_specials, from: card.from_price_cents }));
      const q = (await guest.call("POST", "/api/public/checkout/quote", { eventSlug: ev.slug, items: [{ ticketTypeId: TT, quantity: 2 }] })).quote;
      const line = (q.lines || q.items || []).find((l) => (l.ticketTypeId || l.ticket_type_id || l.id) === TT) || (q.lines || q.items || [])[0];
      assert(Number(q.subtotalCents ?? q.subtotal_cents) === 30000, "quote subtotal is 2 x R150: " + JSON.stringify(q).slice(0, 300));
      const ord = await guest.call("POST", "/api/public/orders", { eventSlug: ev.slug, items: [{ ticketTypeId: TT, quantity: 1 }], idempotencyKey: crypto.randomUUID(), guest: { fullName: "Sale Buyer", email: `sale-${stamp}@example.com` } });
      const oi = one("SELECT oi.unit_price_cents FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.ticket_type_id = ? ORDER BY o.created_at DESC LIMIT 1", [TT]);
      assert(oi && Number(oi.unit_price_cents) === 15000, "the order line is at the sale price: " + JSON.stringify(oi || ord));
      assert(one("SELECT 1 AS x FROM audit_log WHERE action = 'ticket_type.sale_set' AND entity_id = ?", [TT]), "audited");
      void line;
    });

    await test("SA2 rules: lower than usual, at least R10, not free, not for customers, usual price kept, price locked during a sale", async () => {
      assert(await status(org.call("PUT", SALE, { salePriceCents: 20000 })) === 400, "equal to the usual price is refused");
      assert(await status(org.call("PUT", SALE, { salePriceCents: 25000 })) === 400, "higher than the usual price is refused");
      assert([400, 422].includes(await status(org.call("PUT", SALE, { salePriceCents: 900 }))), "under R10 is refused");
      assert(await status(org.call("PUT", SALE, { salePriceCents: 12000, endsAt: new Date(Date.now() - 60e3).toISOString() })) === 400, "an end time in the past is refused");
      assert([401, 403, 404].includes(await status(cust.call("PUT", SALE, { salePriceCents: 12000 }))), "a customer cannot set a sale");
      const freeTT = one("SELECT id FROM ticket_types WHERE event_id = ? LIMIT 1", [SEED.events.free.id]);
      assert(await status(org.call("PUT", `/api/organiser/${SEED.organiser.orgId}/events/${SEED.events.free.id}/ticket-types/${freeTT.id}/sale`, { salePriceCents: 5000 })) === 409, "a free event cannot have a sale");
      // Changing the sale keeps the usual price: it is never overwritten by a sale price.
      await org.call("PUT", SALE, { salePriceCents: 12000, label: "Flash" });
      let r = row(); assert(Number(r.price_cents) === 12000 && Number(r.regular_price_cents) === 20000 && r.sale_label === "Flash", "changed sale: " + JSON.stringify(r));
      // The usual price cannot be changed while the sale is on (the live event goes through review).
      const cr = await status(org.call("POST", `${ORG}/change-requests`, { reason: "Raise the usual price for the test", ticketType: { id: TT, changes: { priceCents: 25000 } } }));
      assert(cr === 409, "price change request during a sale is refused: " + cr);
      r = row(); assert(Number(r.regular_price_cents) === 20000, "usual price unchanged");
    });

    await test("SA3 ending: by hand, and by itself at its end time (page view and cron)", async () => {
      await org.call("DELETE", SALE);
      let r = row(); assert(Number(r.price_cents) === 20000 && r.regular_price_cents === null && r.sale_label === null, "ended by hand: " + JSON.stringify(r));
      let t = await pubType(); assert(Number(t.price_cents) === 20000 && !t.regular_price_cents, "public price back");
      // A sale that ends in 2 seconds: the next page view shows the usual price.
      await org.call("PUT", SALE, { salePriceCents: 17000, endsAt: later(2) });
      t = await pubType(); assert(Number(t.price_cents) === 17000 && t.sale_ends_at, "running with an end time");
      await new Promise((res) => setTimeout(res, 2600));
      t = await pubType(); assert(Number(t.price_cents) === 20000 && !t.regular_price_cents, "after its end time the page shows the usual price: " + JSON.stringify(t));
      r = row(); assert(r.regular_price_cents === null && r.sale_ends_at === null, "stored as ended");
      // And the cron job ends one nobody looked at.
      await org.call("PUT", SALE, { salePriceCents: 16000, endsAt: later(1) });
      await new Promise((res) => setTimeout(res, 1600));
      const n = php("out(tt_end_sales());");
      r = row(); assert(Number(n) >= 1 && Number(r.price_cents) === 20000 && r.regular_price_cents === null, "cron ended it: " + n + " " + JSON.stringify(r));
      assert(one("SELECT 1 AS x FROM audit_log WHERE action = 'ticket_type.sale_ended' AND entity_id = ?", [TT]), "ending by hand is audited");
    });

    await test("SA4 phone: the organiser starts and ends a sale in the portal; the ticket page shows it", async () => {
      const ctx = await browser.newContext({ ...devices["iPhone 13"] });
      await ctx.addInitScript(() => { try { sessionStorage.setItem("tr_splash", "seen"); localStorage.setItem("tr_consent", JSON.stringify({ v: 1, at: new Date().toISOString(), functional: false, analytics: false })); } catch {} });
      await ctx.addCookies(Object.entries(org.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
      await p.goto(`${BASE}/organisers#/events/${ev.id}/tickets`);
      const btn = p.locator(`[data-sale="${TT}"]`); await btn.waitFor({ timeout: 15000 });
      assert((await btn.textContent()).trim() === "Put on sale", "button says Put on sale");
      const box = await btn.boundingBox(); assert(box && box.height >= 40, "tap target: " + JSON.stringify(box));
      await btn.click();
      await p.locator("dialog[open] #sp").fill("160");
      await p.locator("dialog[open] #sl").fill("Flash sale");
      await p.locator("dialog[open] button.btn-primary").click();
      await p.locator(`[data-sale-end="${TT}"]`).waitFor({ timeout: 10000 });
      const cell = await p.locator(`tr:has([data-sale="${TT}"]) td.num`).innerText();
      assert(/Flash sale/.test(cell) && /R\s?200/.test(cell) && /R\s?160/.test(cell), "row shows the sale: " + cell.replace(/\s+/g, " "));
      let r = row(); assert(Number(r.price_cents) === 16000 && Number(r.regular_price_cents) === 20000, "saved from the portal");
      // The buyer's ticket page.
      const b = await ctx.newPage(); b.on("pageerror", (e) => errs.push(e.message));
      await b.goto(`${BASE}/events/${ev.slug}/tickets`);
      const tt = b.locator(".tt", { hasText: NAME }); await tt.waitFor({ timeout: 15000 });
      const txt = (await tt.innerText()).replace(/\s+/g, " ");
      assert(/Flash sale/.test(txt) && (await tt.locator("s.tt-was").innerText()).includes("200") && (await tt.locator(".tt-price").innerText()).includes("160"), "ticket row: " + txt);
      const wide = await b.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); assert(wide <= 0, "no sideways scroll: " + wide);
      await b.close();
      // End it from the portal.
      await p.locator(`[data-sale-end="${TT}"]`).click();
      await p.locator("dialog[open] form[data-f] button:not([data-close])").click();
      await p.waitForFunction((id) => !document.querySelector(`[data-sale-end="${id}"]`), TT, { timeout: 10000 });
      r = row(); assert(Number(r.price_cents) === 20000 && r.regular_price_cents === null, "ended from the portal: " + JSON.stringify(r));
      assert(!errs.length, "page errors: " + errs.join(" | "));
      await ctx.close();
    });
  } finally {
    // Leave nothing behind for other suites: the test ticket is paused (not public).
    try { sql(DATA, "UPDATE ticket_types SET price_cents = COALESCE(regular_price_cents, price_cents), regular_price_cents = NULL, sale_label = NULL, sale_ends_at = NULL, status = 'paused' WHERE id = ?", [TT]); } catch {}
    await browser.close();
  }
  console.log(`\nsale: ${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
