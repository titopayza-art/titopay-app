// TicketRoom's own email list from checkout, OP1-OP4:
//   OP1 the checkout shows an unticked "other great events on TicketRoom" box
//       next to the organiser's two boxes, each naming the organiser
//   OP2 ticking it puts the buyer on the Subscribers list (from Checkout) and
//       records the consent; the organiser's choices stay separate
//   OP3 not ticking it adds nobody
//   OP4 saying no later, in account settings, takes them off the list
//
//   node tests/optin.js <dir from serve.sh> [port]
const path = require("path");
const { Client, sql, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: optin.js <dir from serve.sh> [port]"); process.exit(2); }
const BASE = `http://localhost:${process.argv[3] || 8787}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const js = (v) => JSON.stringify(v);
const one = (q, p = []) => sql(DATA, q, p)[0];
const stamp = Date.now();

(async () => {
  const { chromium } = require("playwright");
  const ev = await new Client(BASE, DATA).call("GET", `/api/public/events/${SEED.events.free.slug}`);
  const tt = ev.ticketTypes[0];
  const order = (email, optIn, c = new Client(BASE, DATA)) => c.call("POST", "/api/public/orders", { eventSlug: SEED.events.free.slug, items: [{ ticketTypeId: tt.id, quantity: 1 }],
    guest: { fullName: "Opt In Tester", email }, marketingOptIn: optIn, idempotencyKey: `op-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` });

  await test("OP1 checkout shows an unticked TicketRoom box beside the organiser's boxes", async () => {
    const b = await chromium.launch({ executablePath: CHROME });
    try {
      const p = await b.newPage({ viewport: { width: 390, height: 844 } });
      await p.goto(`${BASE}/events/${SEED.events.free.slug}/tickets`);
      await p.locator("button", { hasText: "+" }).first().click();
      await p.locator("button:visible", { hasText: /^Continue/ }).first().click();
      await p.locator("#pay").waitFor();
      const box = p.locator('input[name="mTr"]');
      assert(await box.count() === 1 && !(await box.isChecked()), "the TicketRoom box is there and unticked");
      const text = await p.locator("#pay fieldset", { hasText: "Stay in the loop" }).innerText();
      assert(text.includes("Email me about other great events on TicketRoom") && text.includes(`future events from ${ev.event.organiser_name}`), text);
    } finally { await b.close(); }
  });

  await test("OP2 ticking it adds the buyer to Subscribers (from Checkout); the organiser's choices stay separate", async () => {
    const email = `optin-yes-${stamp}@example.test`;
    await order(email, { email: false, sms: false, ticketroom: true });
    const s = one("SELECT status, source, confirmed_at FROM newsletter_subscribers WHERE email = ?", [email]);
    assert(s && s.status === "subscribed" && s.source === "checkout" && s.confirmed_at, js(s));
    const c = sql(DATA, "SELECT c.organiser_id, c.channel, c.granted FROM marketing_consents c JOIN users u ON u.id = c.user_id WHERE u.email = ?", [email]);
    assert(c.length === 1 && c[0].organiser_id === null && c[0].channel === "email" && Number(c[0].granted) === 1, js(c));
    const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, process.env.TR_TEST_ADMIN_PASSWORD);
    const list = await admin.call("GET", `/api/admin/subscribers?q=${encodeURIComponent(email)}`);
    assert(list.subscribers.some((x) => x.email === email && x.source === "checkout"), "listed in the admin portal");
  });

  await test("OP3 not ticking it adds nobody", async () => {
    const email = `optin-no-${stamp}@example.test`;
    await order(email, { email: true, sms: false, ticketroom: false });
    assert(!one("SELECT id FROM newsletter_subscribers WHERE email = ?", [email]), "added without consent");
    const c = sql(DATA, "SELECT c.organiser_id FROM marketing_consents c JOIN users u ON u.id = c.user_id WHERE u.email = ? AND c.granted = 1", [email]);
    assert(c.length === 1 && c[0].organiser_id, "only the organiser's email consent");
  });

  await test("OP4 saying no in account settings takes them off the list", async () => {
    const cust = new Client(BASE, DATA); await cust.login(SEED.customer.email, SEED.customer.password, "customer");
    await cust.call("PUT", "/api/auth/me/consents", { channel: "email", granted: true });
    assert(one("SELECT status FROM newsletter_subscribers WHERE lower(email) = lower(?)", [SEED.customer.email]).status === "subscribed", "yes in settings subscribes");
    await cust.call("PUT", "/api/auth/me/consents", { channel: "email", granted: false });
    assert(one("SELECT status FROM newsletter_subscribers WHERE lower(email) = lower(?)", [SEED.customer.email]).status === "unsubscribed", "no in settings unsubscribes");
  });

  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures) process.exit(1);
  console.log("All opt-in tests passed.");
})().catch((e) => { console.error(e); process.exit(1); });
