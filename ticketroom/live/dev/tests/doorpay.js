// Box office payment methods per seller. Against a local instance from dev/serve.sh:
//
//   TR_TEST_ADMIN_PASSWORD=... node ticketroom/live/dev/tests/doorpay.js <dir> [port]
//
// DP1 the organiser adds a box office seller who may take only some payments;
// the team list, the audit log and the email say which. DP2 the server refuses
// any other payment for that seller, while the organiser can still use them
// all. DP3 bad choices are refused, leaving the choice out keeps it, ticking
// every payment stores "all", and people added before this keep every payment.
// DP4 the Team tab (desktop and phone) and the seller's box office screen show
// only what was chosen.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { chromium, devices } = require("playwright");
const { Client, outbox, sql } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = process.argv[3] || "8640";
const BASE = `http://localhost:${PORT}`;
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
if (!process.argv[2] || !fs.existsSync(path.join(DIR, "seed.json"))) { console.error("usage: doorpay.js <dir from serve.sh> [port]"); process.exit(2); }
const SEED = JSON.parse(fs.readFileSync(path.join(DIR, "seed.json"), "utf8"));
const DATA = path.join(DIR, "ticketroom-data");

let failures = 0, passes = 0;
const ONLY = process.env.TR_ONLY;
async function test(name, fn) {
  if (ONLY && !name.startsWith(ONLY)) return;
  try { await fn(); passes++; console.log(`PASS  ${name}`); }
  catch (e) { failures++; console.log(`FAIL  ${name}  ${String(e.message || e).split("\n")[0].slice(0, 500)}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
const js = (v) => JSON.stringify(v);
const one = (q, p = []) => sql(DATA, q, p)[0];
const stamp = Date.now().toString(36);
const uuid = () => crypto.randomUUID();
const ALL = ["online", "cash", "yoco", "snapscan", "titopay", "external_card"];
const status = async (p) => { try { await p; return 200; } catch (e) { const m = /-> (\d{3})/.exec(e.message); return m ? Number(m[1]) : 0; } };

async function signUp(email, name) {
  const c = new Client(BASE, DATA);
  await c.call("POST", "/api/auth/register", { fullName: name, email, password: `Tst-${crypto.randomBytes(12).toString("base64url")}`, marketingOptIn: false, acceptTerms: true }, 201);
  const link = outbox(DATA, email, /#\/verify\/([A-Za-z0-9._~%-]+)/);
  await c.call("POST", "/api/auth/verify-email", { token: decodeURIComponent(link[1]) });
  c.me = (await c.refreshCsrf()).user;
  return c;
}

(async () => {
  const ORG = SEED.organiser.orgId;
  const E = SEED.events.paid;
  const tt = one("SELECT id FROM ticket_types WHERE event_id = ? AND price_cents > 0 ORDER BY created_at LIMIT 1", [E.id]).id;
  const oBase = `/api/organiser/${ORG}/events/${E.id}`;
  const org = new Client(BASE, DATA);
  await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const sellerEmail = `seller+${stamp}@example.test`, oldEmail = `oldseller+${stamp}@example.test`;
  const seller = await signUp(sellerEmail, "Thandi Seller");
  const old = await signUp(oldEmail, "Older Seller");
  const sell = (c, tenderMethod, expect) => c.call("POST", `/api/staff/events/${E.id}/door-orders`, { items: [{ ticketTypeId: tt, quantity: 1 }], idempotencyKey: uuid(), tenderMethod, buyer: { fullName: "Door Buyer", email: `door+${uuid().slice(0, 8)}@example.test` } }, expect);

  await test("DP1 the organiser adds a seller who may take only cash and Yoco; the list, audit and email say so", async () => {
    const since = new Date(Date.now() - 1000).toISOString();
    await org.call("POST", `${oBase}/staff`, { email: sellerEmail, canScan: false, canManageTags: false, canSellTickets: true, doorMethods: ["yoco", "cash"] }, 201);
    const row = (await org.call("GET", `${oBase}/staff`)).staff.find((s) => s.email === sellerEmail);
    assert(row && row.can_sell_tickets && js(row.door_methods) === js(["cash", "yoco"]), `team row ${js(row)}`);
    const a = one("SELECT details FROM audit_log WHERE action = 'event.staff_set' AND entity_id = ? ORDER BY id DESC LIMIT 1", [seller.me.id]);
    assert(a && JSON.parse(a.details).doorMethods.join() === "cash,yoco", `audit ${js(a)}`);
    outbox(DATA, sellerEmail, /sell tickets and reconcile door payments \(taking cash and Yoco\)/, { after: since });
    const bo = await seller.call("GET", `/api/staff/events/${E.id}/box-office`);
    assert(js(bo.allowedMethods) === js(["cash", "yoco"]), `seller sees ${js(bo.allowedMethods)}`);
    const ob = await org.call("GET", `/api/staff/events/${E.id}/box-office`);
    assert(js(ob.allowedMethods) === js(ALL), `organiser sees ${js(ob.allowedMethods)}`);
  });

  await test("DP2 the server refuses other payments for the seller; the organiser can still use every payment", async () => {
    await seller.call("POST", `/api/staff/events/${E.id}/door-shifts`, { openingFloatCents: 0 }, 201);
    const ok = await sell(seller, "cash", 201);
    const t = await seller.call("POST", `/api/staff/events/${E.id}/door-orders/${ok.order.reference}/tender`, { cashReceivedCents: ok.order.totalCents });
    assert(t.tender.method === "cash", `tender ${js(t)}`);
    for (const m of ["external_card", "snapscan", "titopay", "online"]) {
      const before = Number(Object.values(one("SELECT count(*) AS n FROM orders WHERE event_id = ?", [E.id]))[0]);
      try { await sell(seller, m); throw new Error(`${m} was allowed`); }
      catch (e) { assert(/-> 403/.test(e.message) && /not allowed you to take this payment/.test(e.message), `${m}: ${e.message}`); }
      const after = Number(Object.values(one("SELECT count(*) AS n FROM orders WHERE event_id = ?", [E.id]))[0]);
      assert(after === before, `${m}: an order was still made`);
    }
    // The organiser (owner) is not limited.
    const cur = (await org.call("GET", `/api/staff/events/${E.id}/door-shifts/current`)).shift;
    if (!cur) await org.call("POST", `/api/staff/events/${E.id}/door-shifts`, { openingFloatCents: 0 }, 201);
    const o = await sell(org, "external_card", 201);
    const ot = await org.call("POST", `/api/staff/events/${E.id}/door-orders/${o.order.reference}/tender`, { externalReference: `POS-${stamp}` });
    assert(ot.tender.method === "external_card", `organiser tender ${js(ot)}`);
  });

  await test("DP3 bad choices are refused, leaving it out keeps it, all ticked stores all, earlier sellers keep every payment", async () => {
    for (const [body, field] of [[{ doorMethods: [] }, "empty"], [{ doorMethods: ["bitcoin"] }, "unknown"]]) {
      try { await org.call("POST", `${oBase}/staff`, { email: sellerEmail, canScan: false, canManageTags: false, canSellTickets: true, ...body }); throw new Error(`${field} was accepted`); }
      catch (e) { assert(/-> 422/.test(e.message) && /doorMethods/.test(e.message), `${field}: ${e.message}`); }
    }
    assert(one("SELECT door_methods FROM event_staff WHERE event_id = ? AND user_id = ?", [E.id, seller.me.id]).door_methods === '["cash","yoco"]', "a refused change still saved");
    await org.call("POST", `${oBase}/staff`, { email: sellerEmail, canScan: true, canManageTags: false, canSellTickets: true });
    assert(one("SELECT door_methods, can_scan FROM event_staff WHERE event_id = ? AND user_id = ?", [E.id, seller.me.id]).door_methods === '["cash","yoco"]', "left out did not keep the choice");
    await org.call("POST", `${oBase}/staff`, { email: sellerEmail, canScan: false, canManageTags: false, canSellTickets: true, doorMethods: [...ALL].reverse() });
    assert(one("SELECT door_methods FROM event_staff WHERE event_id = ? AND user_id = ?", [E.id, seller.me.id]).door_methods === null, "all ticked was not stored as all");
    assert(js((await seller.call("GET", `/api/staff/events/${E.id}/box-office`)).allowedMethods) === js(ALL), "seller not back to all");
    // Someone added before payment choices existed (no door_methods) keeps every payment.
    await org.call("POST", `${oBase}/staff`, { email: oldEmail, canScan: false, canManageTags: false, canSellTickets: true }, 201);
    assert(one("SELECT door_methods FROM event_staff WHERE event_id = ? AND user_id = ?", [E.id, old.me.id]).door_methods === null, "old seller got a limit");
    assert(js((await old.call("GET", `/api/staff/events/${E.id}/box-office`)).allowedMethods) === js(ALL), "old seller lost payments");
    // Back to cash and Yoco for the browser test.
    await org.call("POST", `${oBase}/staff`, { email: sellerEmail, canScan: false, canManageTags: false, canSellTickets: true, doorMethods: ["cash", "yoco"] });
  });

  await test("DP4 the Team tab (desktop and phone) and the seller's box office show only the chosen payments", async () => {
    const browser = await chromium.launch({ executablePath: CHROME });
    try {
      for (const [label, opts] of [["desktop", { viewport: { width: 1280, height: 900 } }], ["phone", { ...devices["iPhone 13"] }]]) {
        const ctx = await browser.newContext(opts);
        await ctx.addCookies(Object.entries(org.cookies).map(([name, value]) => ({ name, value, url: BASE })));
        const p = await ctx.newPage();
        const errors = []; p.on("pageerror", (e) => errors.push(e.message));
        await p.goto(`${BASE}/organisers#/events/${E.id}/staff`);
        const row = p.locator(`[data-member][data-email="${sellerEmail}"]`);
        await row.waitFor({ timeout: 15000 });
        const pay = row.locator("[data-pay]");
        assert(await pay.count() === 1, `${label}: no payment choices for the seller`);
        const ticked = async () => (await pay.locator("[data-method]").evaluateAll((els) => els.filter((e) => e.checked).map((e) => e.dataset.method)));
        // The desktop pass unticks Yoco, so the phone pass sees only cash.
        assert(js(await ticked()) === js(label === "desktop" ? ["cash", "yoco"] : ["cash"]), `${label}: ticked ${js(await ticked())}`);
        assert(await p.locator(`[data-member][data-email="${oldEmail}"] [data-method]:checked`).count() === 6, `${label}: old seller not all ticked`);
        if (label === "desktop") {
          // Untick Yoco, then try to untick cash too: the last one stays.
          await pay.locator('[data-method="yoco"]').uncheck();
          await p.waitForFunction(() => document.querySelector(".toast")?.textContent.includes("Permissions saved"), null, { timeout: 8000 });
          assert(one("SELECT door_methods FROM event_staff WHERE event_id = ? AND user_id = ?", [E.id, seller.me.id]).door_methods === '["cash"]', "untick not saved");
          await pay.locator('[data-method="cash"]').click();
          await p.waitForFunction(() => [...document.querySelectorAll(".toast")].some((t) => t.textContent.includes("at least one payment")), null, { timeout: 8000 });
          assert(await pay.locator('[data-method="cash"]').isChecked(), "the last payment could be unticked");
          // The add form shows payments only with Box office ticked.
          const addPay = p.locator("[data-team-add] [data-add-pay]");
          assert(await addPay.isHidden(), "add form shows payments without Box office");
          await p.locator('[data-team-add] [name="canSellTickets"]').check();
          assert(await addPay.isVisible() && await addPay.locator("[data-method]:checked").count() === 6, "add form payments not shown, all ticked");
        } else {
          const wide = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
          assert(wide <= 1, `phone: page scrolls sideways by ${wide}px`);
          const box = await pay.boundingBox();
          assert(box && box.x >= 0 && box.x + box.width <= 390 + 1, `phone: payments box off screen ${js(box)}`);
        }
        assert(!errors.length, `${label}: page errors ${errors.join("; ")}`);
        await ctx.close();
      }
      // The seller's own box office lists only cash now.
      const ctx = await browser.newContext({ ...devices["iPhone 13"] });
      await ctx.addCookies(Object.entries(seller.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      const p = await ctx.newPage();
      await p.addInitScript((id) => { try { localStorage.setItem("tr_scan_event", id); } catch {} }, E.id);
      await p.goto(`${BASE}/scan`);
      await p.waitForSelector("#tender-method", { timeout: 15000 });
      const opts = await p.locator("#tender-method option").evaluateAll((els) => els.map((e) => e.value));
      assert(js(opts) === js(["cash"]), `seller dropdown ${js(opts)}`);
      await ctx.close();
    } finally { await browser.close(); }
  });

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
