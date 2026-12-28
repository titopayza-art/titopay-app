// The website assistant and the person who is signed in. Against a local
// instance from dev/serve.sh:
//   TR_TEST_ADMIN_PASSWORD=... node tests/chatme.js <dir> <port>
//
//   CM1 a signed-in customer asking "Where are my tickets?" gets their own
//       upcoming tickets from their account (no AI), with an Open My tickets
//       button; "Huh ?" after it says it again more simply, not a guess
//   CM2 a signed-in customer with no upcoming tickets is told so plainly, with
//       what to do next and a callback offer
//   CM3 signed out: "Huh ?" after a ticket question is said again simply
//       (sign in, My tickets); a lone "Huh ?" asks what they need; no AI
//   CM4 in the chat panel: a greeting by name, the button label, and links
//       shown as an address (never a bare "/account" or "/")
//   CM5 "How do refunds work?" says how to ask (My tickets, Can't go?), that
//       the service fee comes back only on a cancellation, and opens My tickets
const path = require("path");
const crypto = require("crypto");
const { chromium } = require("playwright");
const { Client, outbox, sql } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = process.argv[3] || "8640";
const BASE = `http://localhost:${PORT}`;
const DATA = path.join(DIR, "ticketroom-data");
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const SEED = require(path.join(DIR, "seed.json"));

let passes = 0, failures = 0;
async function test(name, fn) {
  try { await fn(); passes++; console.log(`PASS  ${name}`); }
  catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); }
}
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const js = (x) => JSON.stringify(x).slice(0, 400);

async function signUp(name, email) {
  const c = new Client(BASE, DATA);
  await c.call("POST", "/api/auth/register", { fullName: name, email, password: "Chat-me-test-2026!", marketingOptIn: false, acceptTerms: true }, 201);
  const link = outbox(DATA, email, /#\/verify\/([A-Za-z0-9._~%-]+)/);
  await c.call("POST", "/api/auth/verify-email", { token: decodeURIComponent(link[1]) });
  await c.refreshCsrf();
  return c;
}
async function chatter(c) { c.conv = "cm" + crypto.randomBytes(6).toString("hex"); await c.call("POST", "/api/site/chat/session", {}); return c; }
const chat = (c, message, history = []) => c.call("POST", "/api/site/chat", { message, conversation: c.conv, history });
const aiRows = (conv) => Number(sql(DATA, "SELECT count(*) AS n FROM chat_messages WHERE conversation = ? AND source = 'ai'", [conv])[0].n);

(async () => {
  const stamp = Date.now().toString(36);
  const free = SEED.events.free;

  await test("CM1 a signed-in customer gets their own upcoming tickets, and 'Huh ?' gets it said more simply", async () => {
    const c = await chatter(await signUp("Lindiwe Test", `chatme${stamp}@example.test`));
    const ev = await c.call("GET", `/api/public/events/${free.slug}`);
    const tt = (ev.ticketTypes || ev.event?.ticketTypes || [])[0];
    await c.call("POST", "/api/public/orders", { eventSlug: free.slug, items: [{ ticketTypeId: tt.id, quantity: 2 }], idempotencyKey: crypto.randomUUID() });
    const r = await chat(c, "Where are my tickets?");
    assert(r.source === "account", `source ${r.source}: ${js(r)}`);
    assert(/^Hi Lindiwe, you're signed in\. You have 2 tickets for 1 upcoming event:/.test(r.text), `text: ${r.text}`);
    assert(r.text.includes(free.title) && /2 tickets/.test(r.text) && /QR codes/.test(r.text), `event line: ${r.text}`);
    assert(r.link === "/account#/tickets" && r.linkLabel === "Open My tickets" && r.callback === false, `button: ${js(r)}`);
    const h = await chat(c, "Huh ?", [{ role: "user", text: "Where are my tickets?" }, { role: "assistant", text: r.text }]);
    assert(h.source === "account" && /^Sorry, I wasn't clear\. You have 2 tickets for /.test(h.text) && h.text.includes(free.title) && h.linkLabel === "Open My tickets", `huh: ${js(h)}`);
    assert(aiRows(c.conv) === 0, "a question about their own tickets went to an AI service");
  });

  await test("CM2 a signed-in customer with no upcoming tickets is told so, with next steps", async () => {
    const c = await chatter(await signUp("Sipho Test", `chatmenone${stamp}@example.test`));
    const r = await chat(c, "I can't find my tickets");
    assert(r.source === "account" && /^Hi Sipho, you're signed in\. There are no upcoming tickets on this account\./.test(r.text), `text: ${js(r)}`);
    assert(/different email address/.test(r.text) && r.callback === true && r.link === "/account#/tickets", `next steps: ${js(r)}`);
  });

  await test("CM3 signed out: 'Huh ?' is said again simply, never guessed", async () => {
    const c = await chatter(new Client(BASE, DATA)); await c.refreshCsrf();
    const h = await chat(c, "Huh ?", [{ role: "user", text: "Where are my tickets?" }, { role: "assistant", text: "Sign in and open My tickets." }]);
    assert(h.source === "kb" && /^Sorry, I wasn't clear\. Your tickets are in your TicketRoom account\./.test(h.text) && h.link === "/account#/tickets", `follow-up: ${js(h)}`);
    const lone = await chat(c, "huh");
    assert(lone.source === "kb" && /What would you like help with\?/.test(lone.text) && lone.suggestions.length > 0, `lone: ${js(lone)}`);
    assert(aiRows(c.conv) === 0, "a 'Huh ?' went to an AI service");
  });

  await test("CM4 chat panel: greeting by name, the button label, links shown as an address", async () => {
    const c = await signUp("Ayanda Test", `chatmeui${stamp}@example.test`);
    const browser = await chromium.launch({ executablePath: CHROME });
    try {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
      await ctx.addCookies(Object.entries(c.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      await ctx.addInitScript(() => { try { localStorage.setItem("tr_consent", JSON.stringify({ v: 1, at: new Date().toISOString(), functional: true, analytics: false })); } catch {} });
      const p = await ctx.newPage();
      const errors = []; p.on("pageerror", (e) => errors.push(e.message));
      await p.goto(`${BASE}/help`);
      await p.waitForSelector(".chat-fab");
      await p.waitForFunction(() => fetch("/api/auth/me").then((r) => r.ok));
      await p.waitForTimeout(400);
      await p.click(".chat-fab");
      const first = p.locator(".chat-log .msg.assistant").first();
      await first.waitFor();
      assert(/^Hi Ayanda,/.test((await first.innerText()).trim()), `greeting: ${await first.innerText()}`);
      await p.fill("#chat-in", "Where are my tickets?");
      await p.press("#chat-in", "Enter");
      const reply = p.locator(".chat-log .msg.assistant").nth(1);
      await reply.waitFor({ timeout: 15000 });
      await p.waitForFunction(() => /signed in/.test(document.querySelectorAll(".chat-log .msg.assistant")[1]?.innerText || ""), null, { timeout: 15000 });
      const rt = await reply.innerText();
      assert(/Hi Ayanda, you're signed in/.test(rt) && /Open My tickets/.test(rt), `reply: ${rt}`);
      // Every link the assistant wrote reads as an address, never a bare path.
      const bare = await p.$$eval(".chat-log .msg.assistant p a", (as) => as.map((a) => a.textContent.trim()).filter((t) => /^\//.test(t)));
      assert(!bare.length, `bare path links: ${bare.join(", ")}`);
      assert(!errors.length, `page errors: ${errors.join(" | ")}`);
      await ctx.close();
    } finally { await browser.close(); }
  });

  await test("CM5 the refund answer says how to ask and opens My tickets", async () => {
    const c = await chatter(new Client(BASE, DATA)); await c.refreshCsrf();
    const r = await chat(c, "How do refunds work?");
    assert(r.source === "kb", `source: ${js(r)}`);
    assert(/full refund automatically, service fee included/.test(r.text) && /open My tickets, tap Can't go\? on the ticket, then Ask for a refund/.test(r.text), `text: ${r.text}`);
    assert(/service fee is refunded only when an event is cancelled/.test(r.text) && !/call you/.test(r.text), `fee rule: ${r.text}`);
    assert(r.link === "/account#/tickets" && r.linkLabel === "Open My tickets", `button: ${js(r)}`);
  });

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
