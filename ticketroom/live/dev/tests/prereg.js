// Waitlist and pre-registration switches (lib/prereg.php, routes/prereg.php,
// the event form in assets/organiser.js, the event page in assets/site.js), and
// the Sign in and Sign up buttons beside the menu button on phones.
//
//   PR1  the organiser turns pre-registration on only with a sales opening time; both switches save
//   PR2  the public event says pre-registration is open and the waitlist is off
//   PR3  a guest pre-registers: name and email needed, one confirmation email, a repeat adds nothing
//   PR4  a signed-in customer pre-registers in one step with their account details
//   PR5  the organiser sees the count and list, and downloads it safely as a spreadsheet; others cannot
//   PR6  closed: an event without it, and an event whose sales have opened
//   PR7  when sales open, everyone who pre-registered is emailed once
//   PR8  the waitlist switch: off refuses to join, on lets people join
//   PR9  in a browser: the event page form, the organiser switches and list, the phone header buttons
//
//   node tests/prereg.js <dir from serve.sh> [port]
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const { Client, sql } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = Number(process.argv[3] || 8787);
const BASE = `http://localhost:${PORT}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const SHOTS = process.env.TR_SHOTS || "";
const stamp = Date.now().toString(36);
const H = 36e5;

let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const js = (v) => JSON.stringify(v);
const q = (query, params = []) => sql(DATA, query, params);
const one = (query, params = []) => q(query, params)[0];
const uuid = () => crypto.randomUUID();
const iso = (ms) => new Date(Date.now() + ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const PRELUDE = `error_reporting(E_ALL); require $argv[1] . '/public_html/api/bootstrap.php'; tr_load(); tr_load_routes();`;
const php = (code, ...args) => execFileSync("php", ["-r", PRELUDE + code, DIR, ...args.map(String)], { encoding: "utf8" });
async function fails(p) { try { await p; return { status: 200, text: "" }; } catch (e) { const m = String(e.message).match(/-> (\d{3}) ?(.*)$/s); return { status: m ? +m[1] : 0, text: m ? m[2] : String(e.message) }; } }
async function guest() { const c = new Client(BASE, DATA); await c.refreshCsrf(); return c; }
const mails = (to) => q("SELECT subject, body FROM message_outbox WHERE lower(to_address) = lower(?) ORDER BY created_at, rowid", [to]);
const freshLimits = () => q(`DELETE FROM rate_limits WHERE "key" LIKE 'prereg%' OR "key" LIKE 'waitlist%'`);

const orgId = SEED.organiser.orgId;
const OB = `/api/organiser/${orgId}`;
const made = [];
let org;
const common = () => ({ category: "music", venueName: "The Bioscope", address: "286 Fox Street, Maboneng", city: "Polokwane", province: "Limpopo", isFree: true, capacity: 120,
  startsAt: iso(40 * 24 * H), endsAt: iso(40 * 24 * H + 4 * H), summary: "A small evening of live music" });
const create = async (extra = {}) => { const ev = (await org.call("POST", `${OB}/events`, { ...common(), title: `Prereg test ${stamp} ${crypto.randomBytes(2).toString("hex")}`, ...extra }, 201)).event; made.push(ev.id); return ev; };
// Published with one free ticket type (direct writes, tests only).
function publish(ev, ttOver = {}) {
  q("UPDATE events SET status = 'published', published_at = ? WHERE id = ?", [iso(0), ev.id]);
  const tt = one("SELECT * FROM ticket_types WHERE event_id = ? LIMIT 1", [SEED.events.free.id]);
  const row = { ...tt, id: uuid(), event_id: ev.id, quantity_total: 50, quantity_sold: 0, quantity_held: 0, per_order_limit: 4, release_after: null, status: "on_sale", ...ttOver };
  q(`INSERT INTO ticket_types (${Object.keys(row).map((c) => `"${c}"`).join(",")}) VALUES (${Object.keys(row).map(() => "?").join(",")})`, Object.values(row));
  return { ...ev, ttId: row.id };
}
const detail = async (ev) => (await (await guest()).call("GET", `/api/public/events/${ev.slug}`)).event;
const evRow = (id) => one("SELECT waitlist_enabled, prereg_enabled, sales_start_at FROM events WHERE id = ?", [id]);

async function main() {
  org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const cust = new Client(BASE, DATA); await cust.login(SEED.customer.email, SEED.customer.password, "customer");
  freshLimits();
  let P, plain, gEmail = `pre+${stamp}@example.test`;

  await test("PR1 pre-registration needs a sales opening time; both switches save", async () => {
    const f = await fails(org.call("POST", `${OB}/events`, { ...common(), title: `Prereg test ${stamp} no time`, preregEnabled: true }));
    assert(f.status === 400 && /sales opening time/.test(f.text), "no sales time was accepted: " + f.status + " " + f.text.slice(0, 160));
    P = await create({ preregEnabled: true, waitlistEnabled: false, salesStartAt: iso(10 * 24 * H) });
    let r = evRow(P.id);
    assert(Number(r.prereg_enabled) === 1 && Number(r.waitlist_enabled) === 0, "saved " + js(r));
    plain = await create();
    r = evRow(plain.id);
    assert(Number(r.prereg_enabled) === 0 && Number(r.waitlist_enabled) === 1, "defaults " + js(r));
    await org.call("PATCH", `${OB}/events/${plain.id}`, { waitlistEnabled: false });
    assert(Number(evRow(plain.id).waitlist_enabled) === 0, "the waitlist did not switch off");
    await org.call("PATCH", `${OB}/events/${plain.id}`, { waitlistEnabled: true });
    assert(Number(evRow(plain.id).waitlist_enabled) === 1, "the waitlist did not switch back on");
    const g = await fails(org.call("PATCH", `${OB}/events/${plain.id}`, { preregEnabled: true }));
    assert(g.status === 400 && /sales opening time/.test(g.text), "turned on without a sales time: " + g.status);
  });

  await test("PR2 the public event: pre-registration open, waitlist off, sales not open", async () => {
    P = publish(P);
    plain = publish(plain);
    const e = await detail(P);
    assert(e.preregOpen === true && e.salesOpen === false, "flags " + js({ preregOpen: e.preregOpen, salesOpen: e.salesOpen }));
    assert(Number(e.waitlist_enabled) === 0 && Number(e.prereg_enabled) === 1, "switches " + js({ w: e.waitlist_enabled, p: e.prereg_enabled }));
    const d = await detail(plain);
    assert(!d.preregOpen && Number(d.waitlist_enabled) === 1, "plain event " + js({ p: d.preregOpen, w: d.waitlist_enabled }));
  });

  await test("PR3 a guest pre-registers once and gets one confirmation email", async () => {
    const g = await guest();
    const f = await fails(g.call("POST", `/api/public/events/${P.slug}/preregister`, { fullName: "Thandi" }));
    assert(f.status === 422 && /email/i.test(f.text), "no email was accepted: " + f.status + " " + f.text.slice(0, 160));
    const r = await g.call("POST", `/api/public/events/${P.slug}/preregister`, { fullName: "=Thandi Dlamini", email: gEmail.toUpperCase() }, 201);
    assert(r.preregistration && r.preregistration.already === false, js(r));
    let m = mails(gEmail);
    assert(m.length === 1 && /pre-registered/i.test(m[0].subject) && /does not reserve a ticket/i.test(m[0].body) && m[0].body.includes(`/events/${P.slug}`), "email " + js(m.map((x) => x.subject)));
    assert(!/[—!]/.test(m[0].subject + m[0].body.replace(/<!--[\s\S]*?-->|<!doctype[^>]*>/gi, "")), "the email has an em dash or exclamation mark");
    const again = await (await guest()).call("POST", `/api/public/events/${P.slug}/preregister`, { fullName: "Thandi D", email: gEmail }, 201);
    assert(again.preregistration.already === true, "the repeat was added " + js(again));
    m = mails(gEmail);
    assert(m.length === 1, `the repeat sent another email (${m.length})`);
    assert(Number(one("SELECT count(*) AS n FROM event_preregistrations WHERE event_id = ?", [P.id]).n) === 1, "two rows for one person");
  });

  await test("PR4 a signed-in customer pre-registers with their account details", async () => {
    await cust.refreshCsrf();
    const before = mails(SEED.customer.email).length;
    const r = await cust.call("POST", `/api/public/events/${P.slug}/preregister`, {}, 201);
    assert(r.preregistration.already === false, js(r));
    const row = one("SELECT email, user_id FROM event_preregistrations WHERE event_id = ? AND user_id IS NOT NULL", [P.id]);
    assert(row && row.email === SEED.customer.email.toLowerCase(), "row " + js(row));
    assert(mails(SEED.customer.email).length === before + 1, "no confirmation email");
  });

  await test("PR5 the organiser sees the list and downloads it; others cannot", async () => {
    const r = await org.call("GET", `${OB}/events/${P.id}/preregistrations`);
    assert(r.count === 2 && r.enabled === true && r.open === true && r.notified === 0 && r.list.length === 2, "list " + js({ ...r, list: r.list.length }));
    const csv = await org.call("GET", `${OB}/events/${P.id}/preregistrations?format=csv`);
    assert(typeof csv === "string" && /^Name,Email,Registered/.test(csv), "csv head " + String(csv).slice(0, 80));
    assert(csv.includes("'=Thandi Dlamini") && !/(^|,)=Thandi/m.test(csv), "a name starting with = was not made safe");
    for (const [who, c] of [["customer", cust], ["visitor", await guest()]]) {
      const f = await fails(c.call("GET", `${OB}/events/${P.id}/preregistrations`));
      assert([401, 403, 404].includes(f.status), `${who} got ${f.status}`);
    }
  });

  await test("PR6 closed without the switch, and once sales have opened", async () => {
    const f = await fails((await guest()).call("POST", `/api/public/events/${plain.slug}/preregister`, { fullName: "Sipho Nkosi", email: `nope+${stamp}@example.test` }));
    assert(f.status === 409 && /prereg_closed/.test(f.text), "plain event " + f.status + " " + f.text.slice(0, 120));
    const open = publish(await create({ preregEnabled: true, salesStartAt: iso(-H) }));
    const g = await fails((await guest()).call("POST", `/api/public/events/${open.slug}/preregister`, { fullName: "Sipho Nkosi", email: `nope+${stamp}@example.test` }));
    assert(g.status === 409 && /on sale now/i.test(g.text), "sales open " + g.status + " " + g.text.slice(0, 120));
    const e = await detail(open);
    assert(!e.preregOpen && e.salesOpen, "the open event still offers pre-registration");
  });

  await test("PR7 when sales open, each person is emailed once", async () => {
    q("UPDATE events SET sales_start_at = ? WHERE id = ?", [iso(-60 * 1000), P.id]);
    const sent = Number(php("echo prereg_send_on_sale();"));
    assert(sent === 2, `sent ${sent}`);
    for (const to of [gEmail, SEED.customer.email]) {
      const m = mails(to).filter((x) => /on sale/i.test(x.subject));
      assert(m.length === 1 && m[0].body.includes(`/events/${P.slug}`), `${to}: ${m.length} on-sale emails`);
    }
    assert(Number(php("echo prereg_send_on_sale();")) === 0, "a second run sent again");
    assert(mails(gEmail).filter((x) => /on sale/i.test(x.subject)).length === 1, "a second email went out");
    const r = await org.call("GET", `${OB}/events/${P.id}/preregistrations`);
    assert(r.notified === 2 && r.open === false, "after " + js({ notified: r.notified, open: r.open }));
  });

  await test("PR8 waitlist off refuses to join; on lets people join", async () => {
    const soldOut = publish(await create({ waitlistEnabled: false }), { quantity_total: 1, quantity_sold: 1 });
    freshLimits();
    const f = await fails((await guest()).call("POST", `/api/public/events/${soldOut.slug}/waitlist`, { ticketTypeId: soldOut.ttId, fullName: "Lindiwe Khumalo", email: `wl+${stamp}@example.test` }));
    assert(f.status === 409 && /waitlist_off/.test(f.text), "joined a switched-off waitlist: " + f.status + " " + f.text.slice(0, 120));
    // A published event changes through admin review, like every other event setting.
    const cr = await org.call("POST", `${OB}/events/${soldOut.id}/change-requests`, { reason: "Open the waitlist (test)", eventChanges: { waitlistEnabled: true } }, 201);
    assert(cr.changeRequest, "no change request " + js(cr));
    q("UPDATE events SET waitlist_enabled = 1 WHERE id = ?", [soldOut.id]);
    const r = await (await guest()).call("POST", `/api/public/events/${soldOut.slug}/waitlist`, { ticketTypeId: soldOut.ttId, fullName: "Lindiwe Khumalo", email: `wl+${stamp}@example.test` });
    assert(r.waitlist, "join " + js(r));
  });

  await test("PR9 in a browser: event page form, organiser switches and list, phone header", async () => {
    let chromium; try { ({ chromium } = require("playwright")); } catch { throw new Error("playwright is not installed"); }
    const browser = await chromium.launch({ executablePath: CHROME });
    async function open(who, url, opts = {}) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1, ...opts });
      await ctx.addInitScript(() => { try { localStorage.setItem("tr_consent", JSON.stringify({ v: 1, at: new Date().toISOString(), functional: false, analytics: false })); } catch {} });
      if (who) await ctx.addCookies(Object.entries(who.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      await ctx.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
      const page = await ctx.newPage();
      page.errors = [];
      page.on("pageerror", (e) => page.errors.push(e.message));
      page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
      await page.goto(BASE + url);
      return page;
    }
    const noSideways = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    try {
      // A fresh event that is still before sales open.
      const E = publish(await create({ preregEnabled: true, salesStartAt: iso(7 * 24 * H) }));
      freshLimits();
      const g = await open(null, `/events/${E.slug}`, { viewport: { width: 390, height: 844 } });
      await g.waitForSelector("[data-buy]", { timeout: 15000 });
      assert((await g.locator("[data-buy]").innerText()).trim() === "Pre-register", "the event button does not say Pre-register");
      await g.click("[data-buy]");
      await g.waitForSelector("[data-prereg] form", { timeout: 15000 });
      assert(/Tickets go on sale/.test(await g.locator("[data-prereg] h3").innerText()), "no sale date heading");
      if (SHOTS) await g.locator("[data-prereg]").screenshot({ path: path.join(SHOTS, "prereg-event-phone.png") });
      await g.fill("#pr-name", "Naledi Mokoena");
      await g.fill("#pr-email", `browser+${stamp}@example.test`);
      await g.click("[data-prereg] button");
      await g.waitForSelector(".prereg-ok", { timeout: 8000 });
      assert(Number(one("SELECT count(*) AS n FROM event_preregistrations WHERE event_id = ?", [E.id]).n) === 1, "the form did not save");
      assert(await noSideways(g), "the event page scrolls sideways on a phone");
      assert(g.errors.length === 0, "event page errors: " + g.errors.join(" | "));

      // Signed in as a customer: one tap, no name or email fields.
      const c = await open(cust, `/events/${E.slug}/tickets`, { viewport: { width: 390, height: 844 } });
      await c.waitForSelector("[data-prereg] button", { timeout: 15000 });
      await c.waitForFunction(() => !document.querySelector("#pr-email"), null, { timeout: 5000 });
      await c.click("[data-prereg] button");
      await c.waitForSelector(".prereg-ok", { timeout: 8000 });
      assert(c.errors.length === 0, "customer event page errors: " + c.errors.join(" | "));

      // Organiser: both switches on the event form, and the list on the tickets tab.
      const o = await open(org, `/organisers#/events/new`);
      await o.waitForSelector("input[name=preregEnabled]", { timeout: 15000 });
      assert(await o.locator("input[name=waitlistEnabled]").isChecked(), "the waitlist is not on by default");
      assert(!(await o.locator("input[name=preregEnabled]").isChecked()), "pre-registration is on by default");
      await o.goto(`${BASE}/organisers#/events/${E.id}/tickets`);
      await o.waitForSelector(".prereg-card", { timeout: 15000 });
      const card = await o.locator(".prereg-card").innerText();
      assert(/2\s+people have pre-registered/.test(card) && card.includes("Naledi Mokoena") && /Download the list/.test(card), "card " + card.slice(0, 200));
      if (SHOTS) await o.locator(".prereg-card").screenshot({ path: path.join(SHOTS, "prereg-organiser.png") });
      assert(o.errors.length === 0, "organiser errors: " + o.errors.join(" | "));

      // Phones: the TicketRoom name, one compact Sign in beside the menu button when signed out
      // (Sign up is one tap away in its window); not on a wide screen or when signed in.
      for (const w of [320, 390]) {
        const p = await open(null, "/", { viewport: { width: w, height: 760 } });
        await p.waitForSelector(".head-auth [data-head-signin]", { state: "visible", timeout: 15000 });
        // Shown at full strength straight away: no fade on the header buttons.
        const op = await p.evaluate(() => [".head-auth", "[data-head-signin]"].map((s) => getComputedStyle(document.querySelector(s)).opacity));
        assert(op.every((x) => x === "1"), `${w}px: the button is not fully visible at once ` + js(op));
        assert(!(await p.locator("[data-head-signup]").isVisible()), `${w}px: two sign-in buttons crowd the header`);
        assert(await p.locator(".site-header .wordmark").isVisible(), `${w}px: the TicketRoom name is hidden`);
        assert((await p.locator("[data-head-signin]").getAttribute("aria-label")) === "Sign in", `${w}px: the Sign in button has no name`);
        const box = (s) => p.locator(s).boundingBox();
        const [si, mt] = [await box("[data-head-signin]"), await box(".menu-toggle")];
        assert(si && mt && si.x + si.width <= mt.x + 1 && Math.abs((si.y + si.height / 2) - (mt.y + mt.height / 2)) < 8, `${w}px: not beside the menu button ` + js({ si, mt }));
        assert(await noSideways(p), `${w}px: the header scrolls sideways`);
        if (SHOTS && w === 390) await p.screenshot({ path: path.join(SHOTS, "header-phone.png"), clip: { x: 0, y: 0, width: 390, height: 120 } });
        await p.click("[data-head-signin]");
        await p.waitForSelector("dialog[open] [data-switch]", { timeout: 5000 });
        await p.click("dialog[open] [data-switch]");
        await p.waitForFunction(() => /create|sign up/i.test(document.querySelector("dialog[open]")?.innerText || ""), null, { timeout: 5000 });
        assert(p.errors.length === 0, `${w}px errors: ` + p.errors.join(" | "));
      }
      const wide = await open(null, "/");
      await wide.waitForSelector(".menu-toggle", { state: "attached", timeout: 15000 });
      assert(!(await wide.locator(".head-auth").isVisible()), "the phone buttons show on a wide screen");
      const signed = await open(cust, "/", { viewport: { width: 390, height: 760 } });
      await signed.waitForSelector(".menu-toggle", { timeout: 15000 });
      assert(await signed.locator(".head-auth").count() === 0, "the buttons show when signed in");
      const rm = await open(null, "/", { viewport: { width: 390, height: 760 }, reducedMotion: "reduce" });
      await rm.waitForSelector(".hero .wrap > *", { timeout: 15000 });
      const anim = await rm.evaluate(() => getComputedStyle(document.querySelector(".hero .wrap > *")).animationName);
      assert(anim === "none", "motion plays when reduced motion is asked for: " + anim);
    } finally { await browser.close(); }
  });

  // The suites after this one expect the published events they know about.
  for (const id of made) q("UPDATE events SET status = 'draft', published_at = NULL WHERE id = ?", [id]);
  freshLimits();
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); for (const id of made) try { q("UPDATE events SET status = 'draft', published_at = NULL WHERE id = ?", [id]); } catch {} process.exit(1); });
