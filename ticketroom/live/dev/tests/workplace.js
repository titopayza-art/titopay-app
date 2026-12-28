// My workplace in the customer portal. Against a local instance from dev/serve.sh:
//
//   TR_TEST_ADMIN_PASSWORD=... node ticketroom/live/dev/tests/workplace.js <dir> [port]
//
// WP1 someone on an event team sees the event, what they may do and when
// (box office while tickets are on sale, the gate only around the event), the
// payments they may take, the rules and the organiser's notes; notes save,
// clear and are audited; people not on a team see nothing. WP2 a query about
// a customer goes to TicketRoom (tickets, payments) or the organiser (the
// rest), with the order checked, emails sent, a double send kept as one, and
// events they are not on refused. WP3 answers and follow-ups: the organiser
// replies, the person reads it and adds to it, a closed query reopens,
// nobody else can read it, TicketRoom sees every query. WP4 the phone page
// (light and dark), the help form, a thread, the organiser's notes box, and
// the scanner and box office opened from the page.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { chromium } = require("playwright");
const { Client, outbox, sql, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = process.argv[3] || "8640";
const BASE = `http://localhost:${PORT}`;
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
if (!process.argv[2] || !fs.existsSync(path.join(DIR, "seed.json"))) { console.error("usage: workplace.js <dir from serve.sh> [port]"); process.exit(2); }
const SEED = JSON.parse(fs.readFileSync(path.join(DIR, "seed.json"), "utf8"));
const DATA = path.join(DIR, "ticketroom-data");
const ADMIN_PW = process.env.TR_TEST_ADMIN_PASSWORD;
const SHOTS = process.env.TR_SHOTS || "";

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
const status = async (p) => { try { await p; return 200; } catch (e) { const m = /-> (\d{3})/.exec(e.message); return m ? Number(m[1]) : 0; } };
const resetLimits = () => sql(DATA, "DELETE FROM rate_limits WHERE key LIKE 'workquery:%' OR key LIKE 'workreply:%' OR key LIKE 'teamnotes:%' OR key LIKE 'login:%' OR key LIKE 'staffadd:%' OR key LIKE 'staff-code-%'");

async function signUp(email, name) {
  const c = new Client(BASE, DATA);
  await c.call("POST", "/api/auth/register", { fullName: name, email, password: `Tst-${crypto.randomBytes(12).toString("base64url")}`, marketingOptIn: false, acceptTerms: true }, 201);
  const link = outbox(DATA, email, /#\/verify\/([A-Za-z0-9._~%-]+)/);
  await c.call("POST", "/api/auth/verify-email", { token: decodeURIComponent(link[1]) });
  c.me = (await c.refreshCsrf()).user;
  return c;
}

(async () => {
  if (!ADMIN_PW) { console.error("Set TR_TEST_ADMIN_PASSWORD."); process.exit(2); }
  resetLimits();
  const ORG = SEED.organiser.orgId;
  const E = SEED.events.paid;
  const FREE = SEED.events.free;
  const oBase = `/api/organiser/${ORG}/events/${E.id}`;
  const org = new Client(BASE, DATA);
  await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const workerEmail = `worker+${stamp}@example.test`;
  const worker = await signUp(workerEmail, "Lindiwe Worker");
  const outsider = await signUp(`outsider+${stamp}@example.test`, "Not On A Team");
  const orgContact = one("SELECT contact_email FROM organisers WHERE id = ?", [ORG]).contact_email;
  const supportTo = "hello@ticketroom.co.za"; // Settings, Support contact (the default on a test site)
  const NOTES = `Meet at gate B at 16:00 (${stamp}). Wear black.\nCall Lerato if the scanner stops.`;
  let orderRef = null, conductRef = null;

  await test("WP1 the team member sees the event, roles and timing, payments, rules and notes; notes save, clear, are audited", async () => {
    await org.call("POST", `${oBase}/staff`, { email: workerEmail, canScan: true, canManageTags: false, canSellTickets: true, doorMethods: ["cash", "yoco"] }, 201);
    await org.call("PUT", `${oBase}/team-notes`, { notes: NOTES });
    assert((await org.call("GET", `${oBase}/staff`)).teamNotes === NOTES, "organiser does not get the notes back");
    const a = one("SELECT details FROM audit_log WHERE action = 'event.team_notes' AND entity_id = ? ORDER BY id DESC LIMIT 1", [E.id]);
    assert(a && JSON.parse(a.details).length === NOTES.length, `audit ${js(a)}`);
    const me = (await worker.refreshCsrf()).user;
    assert(me.staff_events.some((s) => s.eventId === E.id), "staff_events missing the event");
    const d = await worker.call("GET", "/api/me/workplace");
    const ev = d.events.find((e) => e.id === E.id);
    assert(ev, `event missing: ${js(d.events.map((e) => e.id))}`);
    assert(ev.roles.scan && ev.roles.sell && !ev.roles.tags, `roles ${js(ev.roles)}`);
    assert(js(ev.payments) === js(["cash", "yoco"]), `payments ${js(ev.payments)}`);
    assert(ev.teamNotes === NOTES, "notes not shown");
    assert(ev.organiser.name && ev.organiser.email === orgContact, `organiser ${js(ev.organiser)}`);
    // The gate only around the event; the box office while tickets are on sale.
    const e = one("SELECT starts_at, ends_at, sales_start_at, sales_end_at, status FROM events WHERE id = ?", [E.id]);
    const now = Date.now(), opens = Date.parse(e.starts_at) - 12 * 3600e3, closes = Date.parse(e.ends_at) + 6 * 3600e3;
    const wantScan = now < opens ? "later" : now > closes ? "closed" : "open";
    assert(ev.scanner.state === wantScan, `scanner ${js(ev.scanner)} want ${wantScan}`);
    if (wantScan === "later") assert(Math.abs(Date.parse(ev.scanner.at) - opens) < 2000, `scanner opens ${ev.scanner.at}`);
    const onSale = e.status === "published" && (!e.sales_start_at || Date.parse(e.sales_start_at) <= now) && Date.parse(e.sales_end_at || e.ends_at) > now;
    assert(ev.boxOffice.state === (onSale ? "open" : ev.boxOffice.state) && (!onSale || ev.boxOffice.state === "open"), `box office ${js(ev.boxOffice)}`);
    assert(typeof ev.rules.transfers === "boolean" && typeof ev.rules.resale === "boolean" && "refundPolicy" in ev.rules, `rules ${js(ev.rules)}`);
    assert(d.topics.map((t) => t.key).join() === "scan,payment,entry,conduct,other", `topics ${js(d.topics)}`);
    // Clearing the notes stores nothing; someone not on a team sees no events.
    await org.call("PUT", `${oBase}/team-notes`, { notes: "  " });
    assert(one("SELECT team_notes FROM events WHERE id = ?", [E.id]).team_notes === null, "blank notes were stored");
    await org.call("PUT", `${oBase}/team-notes`, { notes: NOTES });
    const o = await outsider.call("GET", "/api/me/workplace");
    assert(o.events.length === 0 && o.queries.length === 0, `outsider sees ${js(o)}`);
    assert(await status(outsider.call("PUT", `${oBase}/team-notes`, { notes: "x" })) === 403 || await status(outsider.call("PUT", `${oBase}/team-notes`, { notes: "x" })) === 404, "outsider changed the notes");
    assert(await status(new Client(BASE, DATA).call("GET", "/api/me/workplace")) === 401, "signed out got the workplace");
  });

  await test("WP2 queries go to TicketRoom or the organiser, the order is checked, emails go out, a double send is one, other events refused", async () => {
    resetLimits();
    // A real order at this event: the worker sells one at the box office.
    const tt = one("SELECT id FROM ticket_types WHERE event_id = ? AND price_cents > 0 ORDER BY created_at LIMIT 1", [E.id]).id;
    if (!(await worker.call("GET", `/api/staff/events/${E.id}/box-office`)).shift) await worker.call("POST", `/api/staff/events/${E.id}/door-shifts`, { openingFloatCents: 0 }, 201);
    const sale = await worker.call("POST", `/api/staff/events/${E.id}/door-orders`, { items: [{ ticketTypeId: tt, quantity: 1 }], idempotencyKey: uuid(), tenderMethod: "cash", buyer: { fullName: "Gate Buyer", email: `gate+${stamp}@example.test` } }, 201);
    orderRef = sale.order.reference;
    const since = new Date(Date.now() - 1000).toISOString();
    const scan = await worker.call("POST", "/api/me/workplace/queries", { eventId: E.id, topic: "scan", customer: "Sipho", orderRef: orderRef.toLowerCase(), message: `Their ticket says not valid at the main gate ${stamp}.` }, 201);
    assert(scan.to === "TicketRoom" && /^SC-/.test(scan.reference), `scan ${js(scan)}`);
    const c1 = one("SELECT * FROM support_cases WHERE reference = ?", [scan.reference]);
    assert(c1.handled_by === "ticketroom" && c1.organiser_id === null && c1.event_id === E.id && c1.source === "staff" && c1.category === "tickets" && c1.user_id === worker.me.id, `case ${js(c1)}`);
    assert(c1.body.includes(`Order: ${orderRef} (not paid yet`) && !/pending_payment/.test(c1.body) && c1.body.includes("Customer: Sipho") && c1.body.includes("Lindiwe Worker"), `body ${c1.body}`);
    outbox(DATA, supportTo, new RegExp(`Lindiwe Worker, on the event team at .* needs help with a customer`), { after: since });
    const conduct = await worker.call("POST", "/api/me/workplace/queries", { eventId: E.id, topic: "conduct", message: `A guest will not leave the VIP area ${stamp}.` }, 201);
    const c2 = one("SELECT * FROM support_cases WHERE reference = ?", [conduct.reference]);
    assert(c2.handled_by === "organiser" && c2.organiser_id === ORG && c2.transferred_at && c2.category === "other", `case ${js(c2)}`);
    outbox(DATA, orgContact, new RegExp(`organisers#/queries/${c2.id}`), { after: since });
    const q = (await org.call("GET", `/api/organiser/${ORG}/queries`)).queries;
    assert(q.some((x) => x.reference === conduct.reference && x.source === "staff"), "organiser does not see the team query");
    assert(!q.some((x) => x.reference === scan.reference), "organiser sees the TicketRoom query");
    const audit = one("SELECT details FROM audit_log WHERE action = 'support.team_query' AND entity_id = ?", [c2.id]);
    assert(audit && JSON.parse(audit.details).to === "organiser", `audit ${js(audit)}`);
    // Sent twice: one query.
    const n = () => Number(Object.values(one("SELECT count(*) AS n FROM support_cases WHERE user_id = ?", [worker.me.id]))[0]);
    const before = n();
    const again = await worker.call("POST", "/api/me/workplace/queries", { eventId: E.id, topic: "conduct", message: `A guest will not leave the VIP area ${stamp}.` });
    assert(again.reference === conduct.reference && again.replay === true && n() === before, `double send ${js(again)}`);
    // Refusals.
    for (const [body, code, why] of [[{ eventId: E.id, topic: "scan", orderRef: "TR-NOPE0000", message: "This order does not exist here." }, 422, "orderRef"],
      [{ eventId: E.id, topic: "scan", message: "short" }, 422, "message"], [{ eventId: E.id, topic: "nonsense", message: "A topic that does not exist." }, 422, "topic"],
      [{ eventId: FREE.id, topic: "other", message: "An event they do not work at." }, 404, "not on the team"]]) {
      try { await worker.call("POST", "/api/me/workplace/queries", body); throw new Error(`${why} accepted`); }
      catch (e) { assert(new RegExp(`-> ${code}`).test(e.message), `${why}: ${e.message}`); }
    }
    assert(await status(outsider.call("POST", "/api/me/workplace/queries", { eventId: E.id, topic: "other", message: "Not on this team at all." })) === 404, "outsider logged a query");
    assert(n() === before, "a refused query was saved");
  });

  await test("WP3 the organiser answers, the person reads and adds to it, a closed query reopens, nobody else reads it, TicketRoom sees all", async () => {
    resetLimits();
    const list = (await worker.call("GET", "/api/me/workplace")).queries;
    const ref = conductRef = list.find((x) => /^Behaviour or safety/.test(x.subject)).reference;
    const c = one("SELECT id FROM support_cases WHERE reference = ?", [ref]);
    await org.call("POST", `/api/organiser/${ORG}/queries/${c.id}/reply`, { message: "Security is on the way. Stay with the guest.", resolve: true });
    const t = await worker.call("GET", `/api/me/workplace/queries/${ref}`);
    assert(t.query.status === "resolved" && t.messages.length === 1 && t.messages[0].from === "organiser" && /Security is on the way/.test(t.messages[0].body), `thread ${js(t)}`);
    assert(t.query.with && t.query.with !== "TicketRoom", `with ${t.query.with}`);
    const since = new Date(Date.now() - 1000).toISOString();
    await worker.call("POST", `/api/me/workplace/queries/${ref}/messages`, { message: "They have left now. Thank you." }, 201);
    const t2 = await worker.call("GET", `/api/me/workplace/queries/${ref}`);
    assert(t2.query.status === "open" && t2.messages.length === 2 && t2.messages[1].from === "me", `after follow-up ${js(t2)}`);
    outbox(DATA, orgContact, /added to their query/, { after: since });
    const ov = await org.call("GET", `/api/organiser/${ORG}/queries/${c.id}`);
    assert(ov.query.source === "staff" && ov.messages.some((m) => m.author_kind === "customer" && /left now/.test(m.body)), "organiser does not see the follow-up");
    assert(await status(outsider.call("GET", `/api/me/workplace/queries/${ref}`)) === 404, "outsider read the query");
    assert(await status(outsider.call("POST", `/api/me/workplace/queries/${ref}/messages`, { message: "Sneaky." })) === 404, "outsider added to the query");
    const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, ADMIN_PW);
    const cases = (await admin.call("GET", "/api/admin/support")).cases.filter((x) => x.user_id === worker.me.id);
    assert(cases.length === 2 && cases.every((x) => x.source === "staff"), `admin sees ${cases.length}`);
  });

  await test("WP4 phone page light and dark, help form, thread, organiser notes box, scanner and box office open from the page", async () => {
    resetLimits();
    const browser = await chromium.launch({ executablePath: CHROME });
    try {
      for (const scheme of ["light", "dark"]) {
        const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: scheme, deviceScaleFactor: SHOTS ? 2 : 1, hasTouch: true, isMobile: true });
        await ctx.addCookies(Object.entries(worker.cookies).map(([name, value]) => ({ name, value, url: BASE })));
        const p = await ctx.newPage();
        const errors = []; p.on("pageerror", (e) => errors.push(e.message));
        await p.goto(`${BASE}/account#/workplace`);
        await p.waitForSelector(`[data-wp-ev="${E.id}"]`, { timeout: 15000 });
        const card = p.locator(`[data-wp-ev="${E.id}"]`);
        const text = await card.innerText();
        assert(/Scan tickets at the gate/.test(text) && /Sell tickets at the box office/.test(text) && /Cash, Yoco/.test(text) && /Meet at gate B/.test(text), `card text ${text.slice(0, 300)}`);
        assert(await p.locator('#sidenav a[href="#/workplace"]').count() === 1, "menu link missing");
        // On an event team, My workplace has its own tab on a phone.
        await p.waitForSelector('.tabbar a[href="#/workplace"]', { timeout: 5000 }).catch(() => {});
        assert(await p.locator('.tabbar a[href="#/workplace"]').count() === 1, "no Workplace tab on the phone");
        const wide = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert(wide <= 1, `sideways scroll ${wide}px (${scheme})`);
        if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `workplace-phone-${scheme}.png`), fullPage: true });
        // The help form: who gets it changes with the topic; safety shows the emergency line.
        await card.locator("[data-wp-help]").click();
        const dlg = p.locator("dialog[open]");
        await dlg.waitFor();
        assert(/TicketRoom customer care/.test(await dlg.locator("[data-wp-to]").innerText()), "scan topic not routed to TicketRoom");
        await dlg.locator('label.fb-kind:has(input[value="conduct"])').click();
        assert(/runs this event/.test(await dlg.locator("[data-wp-to]").innerText()), "conduct topic not routed to the organiser");
        assert(await dlg.locator("[data-wp-sos]").isVisible(), "emergency line hidden for safety");
        await dlg.locator("#wpc").fill("Thabo");
        await dlg.locator("#wpm").fill(`A guest lost their bag near the bar (${scheme} ${stamp}).`);
        if (SHOTS && scheme === "light") await dlg.screenshot({ path: path.join(SHOTS, "workplace-help.png") });
        await dlg.locator("button.btn-primary").click();
        await p.waitForFunction(() => /Sent to/.test(document.body.innerText), null, { timeout: 10000 });
        await p.waitForSelector(".wp-q");
        // A thread with the organiser's answer.
        await p.locator(`[data-wp-q="${conductRef}"]`).click();
        const th = p.locator("dialog[open]");
        await th.waitFor();
        assert(/Security is on the way/.test(await th.innerText()), "thread missing the answer");
        if (SHOTS && scheme === "light") await th.screenshot({ path: path.join(SHOTS, "workplace-thread.png") });
        await th.locator("button[aria-label], .dialog-close, [data-close]").first().click().catch(() => p.keyboard.press("Escape"));
        assert(!errors.length, `page errors: ${errors.join(" | ")}`);
        await ctx.close();
      }
      // Opened from the page: the scanner on this event, and the box office.
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await ctx.addCookies(Object.entries(worker.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      const p = await ctx.newPage();
      const errors = []; p.on("pageerror", (e) => errors.push(e.message));
      await p.goto(`${BASE}/scan?event=${E.id}`);
      await p.waitForSelector(".scan-title", { timeout: 15000 });
      assert((await p.locator(".scan-title").innerText()).trim() === E.title, "scanner opened another event");
      assert(new URL(p.url()).search === "", `address kept the event: ${p.url()}`);
      await p.goto(`${BASE}/scan?event=${E.id}&tool=box-office`);
      await p.waitForFunction(() => /Box office/.test(document.body.innerText) && /Shift cash-up|Open cashier shift/.test(document.body.innerText), null, { timeout: 15000 });
      assert(!errors.length, `scanner page errors: ${errors.join(" | ")}`);
      await ctx.close();
      // The organiser's notes box on the Gate staff tab.
      const oc = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1 });
      await oc.addCookies(Object.entries(org.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      const op = await oc.newPage();
      const oerr = []; op.on("pageerror", (e) => oerr.push(e.message));
      await op.goto(`${BASE}/organisers#/events/${E.id}/staff`);
      await op.waitForSelector("[data-team-notes] textarea", { timeout: 15000 });
      assert((await op.locator("[data-team-notes] textarea").inputValue()) === NOTES, "notes box empty");
      if (SHOTS) await op.locator("[data-team-notes]").screenshot({ path: path.join(SHOTS, "organiser-team-notes.png") });
      assert(!oerr.length, `organiser page errors: ${oerr.join(" | ")}`);
      await oc.close();
      // Someone not on a team: My workplace is in the menu and says how to join a team
      // (with their own email); on a phone it has no tab of its own.
      const nc = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
      await nc.addCookies(Object.entries(outsider.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      const np = await nc.newPage();
      await np.goto(`${BASE}/account#/tickets`);
      await np.waitForSelector(".tabbar a[href='#/tickets']");
      assert(await np.locator("#sidenav a[href='#/workplace']").count() === 1, "My workplace missing from the menu");
      assert(await np.locator(".tabbar a[href='#/workplace']").count() === 0, "Workplace tab shown to someone not on a team");
      await np.goto(`${BASE}/account#/workplace`);
      await np.waitForSelector("main .empty");
      const ntxt = await np.locator("main").innerText();
      assert(/not on an event team/.test(ntxt) && /outsider\+[^@\s]+@example\.test/.test(ntxt), `empty workplace: ${ntxt.slice(0, 240)}`);
      assert(!/Your queries/.test(ntxt), "queries card shown with no events and no queries");
      await nc.close();
    } finally { await browser.close(); }
  });

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
