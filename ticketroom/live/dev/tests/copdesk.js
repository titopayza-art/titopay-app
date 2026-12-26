// AI Copilot as the admin team's assistant, CD1-CD9, against a harness
// instance and the local mock Gemini (dev/mock-gemini.js, started here).
// Nothing reaches Google.
//
//   CD1  the admin desk and inquiry replies are off by default: their
//        functions are not offered and a forced call makes no card
//   CD2  the queue in detail: organiser applications with verification,
//        support cases with personal details kept out of the model
//   CD3  organiser decision: a card, nothing changes until approved, then
//        approved once (a second approval and undo are refused); a decline
//        needs a reason
//   CD4  change request on a live event: approving needs all four review
//        checks ticked on the card, then the change is live
//   CD5  event sent back to the organiser with a note
//   CD6  support case update
//   CD7  answering an inquiry: the case read with the customer's bookings and
//        knowledge base facts (no email address or phone number), a reply
//        card, stale when the customer writes again, emailed once approved
//   CD8  decided elsewhere first: the card is refused, nothing done twice;
//        support staff can read inquiries but are offered no decisions
//   CD9  in a browser: "Draft with the Copilot" on a case opens the Copilot
//        with the question ready (not sent); a change approval card needs its
//        checks ticked
//
//   node tests/copdesk.js <dir from serve.sh> [port] [mockPort]
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { spawn, execFileSync } = require("child_process");
const { Client, sql, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = Number(process.argv[3] || 8787);
const MOCK_PORT = Number(process.argv[4] || process.env.TR_GEMINI_MOCK_PORT2 || 8808);
const BASE = `http://localhost:${PORT}`;
const MOCK = `http://127.0.0.1:${MOCK_PORT}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const ADMIN_PW = process.env.TR_TEST_ADMIN_PASSWORD;
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const KEY = "AIzaTest" + crypto.randomBytes(16).toString("hex");
const stamp = Date.now().toString(36);

let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const js = (v) => JSON.stringify(v);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (query, params = []) => sql(DATA, query, params);
const one = (query, params = []) => q(query, params)[0];
const PRELUDE = `error_reporting(E_ALL); require $argv[1] . '/public_html/api/bootstrap.php'; tr_load(); tr_load_routes();`;
const php = (code, ...args) => execFileSync("php", ["-r", PRELUDE + code, DIR, ...args.map(String)], { encoding: "utf8" });
async function status(p) { try { await p; return 200; } catch (e) { const m = String(e.message).match(/-> (\d{3})/); return m ? +m[1] : 0; } }
async function mock(p, body) { const r = await fetch(MOCK + p, { method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : js(body) }); return r.json(); }
const calls = async () => (await mock("/__mock/calls")).calls;
function writeConfig(gem) {
  const f = path.join(DATA, "config.php");
  let s = fs.readFileSync(f, "utf8").replace(/\n    'gemini' => \[[^\n]*\],/, "");
  if (gem) s = s.replace(/\n\];\s*$/, `\n    'gemini' => ${gem},\n];\n`);
  fs.writeFileSync(f, s);
}
const fresh = () => q(`DELETE FROM rate_limits WHERE "key" LIKE 'cop%'`);
const SETTING_KEYS = ["enabled", "model", "advancedModel", "features", "actions", "requestsPerDay", "perAdminHour", "dailyRandCents", "monthlyRandCents", "maxInputTokens",
  "maxOutputTokens", "maxToolCalls", "timeoutSeconds", "maxMessages", "bulkLimit", "highImpactRows", "approvalMinutes", "maxAttachmentKb", "retentionDays"];
let admin;
async function setCop(patch, who = admin) {
  const { settings } = await admin.call("GET", "/api/admin/copilot/settings");
  const body = Object.fromEntries(SETTING_KEYS.map((k) => [k, settings[k]]));
  return (await who.call("PUT", "/api/admin/copilot/settings", { ...body, ...patch })).settings;
}
async function staff(role) {
  const email = `cd-${role}+${stamp}@example.test`, pw = `Tst-${crypto.randomBytes(12).toString("base64url")}`;
  await admin.call("POST", "/api/admin/staff", { email, fullName: `Desk ${role}`, roles: [role] });
  php(`q('UPDATE users SET password_hash = ?, email_verified_at = COALESCE(email_verified_at, ?) WHERE email = ?', [hash_secret($argv[2]), now_iso(), $argv[3]]);`, pw, email);
  const c = new Client(BASE, DATA); await c.staffLogin(email, pw); return c;
}
async function conv(who = admin) { return (await who.call("POST", "/api/admin/copilot/conversations", {}, 201)).conversation.id; }
const ask = async (who, id, text) => (await who.call("POST", `/api/admin/copilot/conversations/${id}/messages`, { text, requestId: "r" + crypto.randomBytes(8).toString("hex") })).message;
const callFn = (who, id, fn, args) => ask(who, id, `call ${fn} with ${js(args)}`);
const card = (m) => (m.blocks || []).find((b) => b.type === "proposal")?.action;
const approve = (who, a, extra = {}) => who.call("POST", `/api/admin/copilot/actions/${a.id}/approve`, { digest: a.digest, ...extra });
const DESK = ["review_queue", "propose_organiser_decision", "propose_event_decision", "propose_change_decision", "propose_support_update", "propose_inquiry_reply"];
const declared = async () => (await calls()).filter((c) => c.body?.tools).slice(-1)[0].body.tools[0].functionDeclarations.map((d) => d.name);
const lastFnResult = async (name) => {
  for (const c of (await calls()).reverse()) for (const turn of (c.body?.contents || []).slice().reverse()) for (const p of turn.parts || []) if (p.functionResponse?.name === name) return p.functionResponse.response;
  return null;
};
// Fixtures of our own, so the seeded records stay as they are.
const orgId = SEED.organiser.orgId;
function newOrganiser(name) {
  return php(`$o = ['id' => uuid(), 'name' => $argv[2], 'slug' => 'cd-' . bin2hex(random_bytes(5)), 'contact_email' => 'desk-' . bin2hex(random_bytes(4)) . '@example.test', 'status' => 'pending', 'ref' => new_ref('organisers'), 'created_at' => now_iso()];
    insert('organisers', $o); echo $o['id'];`, name).trim();
}
function cloneEvent(title, st) {
  return php(`$e = row('SELECT * FROM events WHERE id = ?', [$argv[2]]); $e['id'] = uuid(); $e['ref'] = new_ref('events'); $e['slug'] = 'cd-' . bin2hex(random_bytes(5));
    $e['title'] = $argv[3]; $e['status'] = $argv[4]; $e['featured'] = 0; $e['published_at'] = $argv[4] === 'published' ? now_iso() : null; insert('events', $e); echo $e['id'];`, SEED.events.paid.id, title, st).trim();
}
function newCase(subject, body, email = SEED.customer.email) {
  return php(`$c = ['id' => uuid(), 'reference' => 'SUP-CD' . strtoupper(bin2hex(random_bytes(3))), 'email' => $argv[4], 'category' => 'tickets', 'subject' => $argv[2], 'body' => $argv[3],
    'status' => 'open', 'full_name' => 'Thandi Test', 'source' => 'web', 'due_at' => iso_in(86400), 'created_at' => now_iso(), 'updated_at' => now_iso()]; insert('support_cases', $c); echo $c['reference'];`, subject, body, email).trim();
}

let mockProc;
const made = { orgs: [], events: [] };
async function main() {
  mockProc = spawn(process.execPath, [path.join(__dirname, "..", "mock-gemini.js"), String(MOCK_PORT), KEY], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((res, rej) => { mockProc.stdout.once("data", res); mockProc.once("exit", (c) => rej(new Error("mock exited " + c))); });
  if ((await mock("/__mock/calls")).pid !== mockProc.pid) throw new Error(`port ${MOCK_PORT} is answered by another process`);
  writeConfig(`['baseUrl' => '${MOCK}/v1beta']`);
  await sleep(2500); // opcache may keep the old config.php for up to 2 seconds
  admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, ADMIN_PW);
  await admin.call("PUT", "/api/admin/integrations/gemini", { currentPassword: ADMIN_PW, values: { apiKey: KEY } });
  assert((await admin.call("POST", "/api/admin/copilot/test", {})).ok, "test connection failed");
  await setCop({ enabled: true });

  await test("CD1 the admin desk and inquiry replies are off by default", async () => {
    fresh();
    const s = (await admin.call("GET", "/api/admin/copilot/settings")).settings;
    assert(s.actions.adminDesk === false && s.actions.inquiries === false && s.actions.ticketTypes === true, js(s.actions));
    const id = await conv();
    await mock("/__mock/reset", {});
    const m = await callFn(admin, id, "propose_organiser_decision", { organiser: "Nobody", decision: "approve" });
    const names = await declared();
    assert(!names.some((n) => DESK.includes(n)) && names.includes("read_inquiry"), js(names));
    assert(!card(m), "a card was made while the desk is off");
    await setCop({ actions: { ...s.actions, adminDesk: true, inquiries: true } });
    await mock("/__mock/reset", {});
    await ask(admin, id, "What needs my attention today?");
    const on = await declared();
    assert(DESK.every((n) => on.includes(n)), js(on));
  });

  const orgName = `Desk Test Promotions ${stamp}`;
  const pendingOrg = newOrganiser(orgName); made.orgs.push(pendingOrg);
  const secret = `thandi.private+${stamp}@example.com`;
  const caseRef = newCase("Where are my tickets?", `I paid but cannot find my tickets. Email me at ${secret} or call 082 555 0199.`);
  const liveId = cloneEvent(`Desk Live ${stamp}`, "published"); made.events.push(liveId);
  const liveRef = one("SELECT ref FROM events WHERE id = ?", [liveId]).ref;
  const pendingEv = cloneEvent(`Desk Pending ${stamp}`, "pending_approval"); made.events.push(pendingEv);
  const pendingRef = one("SELECT ref FROM events WHERE id = ?", [pendingEv]).ref;
  const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  await org.call("POST", `/api/organiser/${orgId}/events/${liveId}/change-requests`, { reason: "The headline act changed its name (test).", eventChanges: { title: `Desk Live Renamed ${stamp}` } }, 201);

  await test("CD2 the queue in detail, personal details kept out of the model", async () => {
    fresh();
    const id = await conv();
    await mock("/__mock/reset", {});
    const m = await ask(admin, id, "Work through the queue for me");
    const titles = m.blocks.filter((b) => b.type === "table").map((b) => b.title);
    assert(["Organiser applications", "Events waiting for approval", "Change requests on live events", "Open support cases"].every((t) => titles.includes(t)), js(titles));
    const org = m.blocks.find((b) => b.title === "Organiser applications").rows.find((r) => r[0] === orgName);
    assert(org && /missing|complete/.test(org[3]), js(org));
    const evRow = m.blocks.find((b) => b.title === "Events waiting for approval").rows.find((x) => x[0].includes(pendingRef));
    assert(evRow && evRow[3], js(evRow));
    const chRow = m.blocks.find((b) => b.title === "Change requests on live events").rows.find((x) => x[0].includes(liveRef));
    assert(chRow && /title/.test(chRow[2]), js(chRow));
    const r = await lastFnResult("review_queue");
    const sup = (r.support || []).find((x) => x.reference === caseRef);
    assert(sup && sup.message.includes("[email]") && sup.message.includes("[number]"), js(sup));
    const all = js(await calls());
    assert(!all.includes(secret) && !all.includes("082 555 0199"), "a personal detail reached the model");
    assert(/Queue: \d+ organiser application/.test(m.text), m.text);
  });

  await test("CD3 organiser decision: approved once, from the card only; a decline needs a reason", async () => {
    fresh();
    const id = await conv();
    const ask0 = await callFn(admin, id, "propose_organiser_decision", { organiser: orgName, decision: "decline" });
    assert(!card(ask0) && /reason/i.test(ask0.text), js(ask0.text));
    const m = await callFn(admin, id, "propose_organiser_decision", { organiser: orgName, decision: "approve" });
    const a = card(m);
    assert(a && a.status === "proposed" && a.decision === true && a.ops[0].lines.some((l) => l.field === "Status" && l.now === "Waiting for approval" && l.proposed === "Approved"), js(a));
    assert(one("SELECT status FROM organisers WHERE id = ?", [pendingOrg]).status === "pending", "changed before approval");
    const done = (await approve(admin, a)).action;
    assert(done.status === "executed" && done.canRevert === false, js(done));
    assert(one("SELECT status FROM organisers WHERE id = ?", [pendingOrg]).status === "approved", "not approved");
    assert(await status(approve(admin, a)) >= 400, "approved twice");
    assert(await status(admin.call("POST", `/api/admin/copilot/actions/${a.id}/revert`, {})) >= 400, "a decision was undone");
    assert(Number(one("SELECT count(*) AS n FROM audit_log WHERE entity_id = ? AND action LIKE 'organiser.%'", [pendingOrg]).n) >= 1, "no audit entry");
  });

  await test("CD4 change request: approving needs all four review checks", async () => {
    fresh();
    const id = await conv();
    const m = await callFn(admin, id, "propose_change_decision", { event: liveRef, decision: "approve", note: "Checked the new name with the venue (test)." });
    const a = card(m);
    assert(a && a.ops[0].checks && a.ops[0].checks.length === 4, js(a));
    assert(await status(approve(admin, a)) === 400, "approved without the checks");
    assert(await status(approve(admin, a, { checks: { eventDetailsVerified: true, inventoryAndOrdersChecked: true, attendeeImpactReviewed: true } })) === 400, "approved with three checks");
    const done = (await approve(admin, a, { checks: { eventDetailsVerified: true, inventoryAndOrdersChecked: true, attendeeImpactReviewed: true, complianceAndOperationsChecked: true } })).action;
    assert(done.status === "executed", js(done));
    assert(one("SELECT title FROM events WHERE id = ?", [liveId]).title === `Desk Live Renamed ${stamp}`, "the change is not live");
    const cr = one("SELECT status, review_note FROM event_change_requests WHERE event_id = ? ORDER BY created_at DESC LIMIT 1", [liveId]);
    assert(cr.status === "approved" && /venue/.test(cr.review_note), js(cr));
  });

  await test("CD5 event sent back to the organiser with a note", async () => {
    fresh();
    const evId = pendingEv, ref = pendingRef;
    const id = await conv();
    const noNote = await callFn(admin, id, "propose_event_decision", { event: ref, decision: "send_back" });
    assert(!card(noNote), "sent back without a note");
    const a = card(await callFn(admin, id, "propose_event_decision", { event: ref, decision: "send_back", reason: "Please add the age limit to the description." }));
    assert(a && a.ops[0].lines.some((l) => l.proposed === "Back with the organiser"), js(a));
    assert((await approve(admin, a)).action.status === "executed", "not executed");
    const e = one("SELECT status, status_reason FROM events WHERE id = ?", [evId]);
    assert(e.status === "draft" && /age limit/.test(e.status_reason), js(e));
  });

  await test("CD6 support case update", async () => {
    fresh();
    const ref = newCase("Change my seat", "Can I change seats?", `desk-other+${stamp}@example.test`);
    const id = await conv();
    const a = card(await callFn(admin, id, "propose_support_update", { case: ref, status: "resolved", resolution: "Seats are not numbered at this venue; explained by phone." }));
    assert(a && a.ops[0].lines.some((l) => l.field === "Status" && l.proposed === "Resolved"), js(a));
    assert((await approve(admin, a)).action.status === "executed", "not executed");
    const c = one("SELECT status, resolution FROM support_cases WHERE reference = ?", [ref]);
    assert(c.status === "resolved" && /numbered/.test(c.resolution), js(c));
  });

  await test("CD7 answering an inquiry: facts, a reply card, stale on a new message, emailed once approved", async () => {
    fresh();
    const id = await conv();
    await mock("/__mock/reset", {});
    await callFn(admin, id, "read_inquiry", { case: caseRef });
    const r = await lastFnResult("read_inquiry");
    assert(r && r.case === caseRef && r.conversation[0].WrittenByCustomer.includes("[email]") && r.knowledgeBase.length > 0 && Array.isArray(r.bookings), js(r));
    const booked = Number(one("SELECT count(*) AS n FROM orders WHERE lower(buyer_email) = lower(?) OR user_id = (SELECT id FROM users WHERE lower(email) = lower(?))", [SEED.customer.email, SEED.customer.email]).n);
    assert(r.bookings.length === Math.min(8, booked), js({ bookings: r.bookings.length, booked }));
    const all = js(await calls());
    assert(!all.includes(secret) && !all.includes(SEED.customer.email), "an email address reached the model");
    const reply = "Hi Thandi, your tickets are in My tickets when you sign in, and we have emailed them to you again. Shout if anything is unclear.";
    const a = card(await callFn(admin, id, "propose_inquiry_reply", { case: caseRef, message: reply, resolve: true }));
    assert(a && a.ops[0].lines.some((l) => l.field === "Reply to send" && l.proposed === reply) && a.warnings.some((w) => /Emailed to the customer/.test(w)), js(a));
    const caseId = one("SELECT id FROM support_cases WHERE reference = ?", [caseRef]).id;
    const sent0 = Number(one("SELECT count(*) AS n FROM message_outbox WHERE lower(to_address) = lower(?)", [SEED.customer.email]).n);
    php(`sup_note($argv[2], null, 'customer', 'Also, can I bring a friend?');`, caseId);
    assert(await status(approve(admin, a)) === 409, "a stale reply was sent");
    assert(Number(one("SELECT count(*) AS n FROM message_outbox WHERE lower(to_address) = lower(?)", [SEED.customer.email]).n) === sent0, "emailed although stale");
    const b = card(await callFn(admin, id, "propose_inquiry_reply", { case: caseRef, message: reply + " Yes, bring a friend: they need their own ticket.", resolve: true }));
    assert((await approve(admin, b)).action.status === "executed", "not executed");
    const msg = one("SELECT body, emailed, author_kind FROM support_messages WHERE case_id = ? ORDER BY id DESC LIMIT 1", [caseId]);
    assert(msg.author_kind === "ticketroom" && Number(msg.emailed) === 1 && /bring a friend/.test(msg.body), js(msg));
    assert(Number(one("SELECT count(*) AS n FROM message_outbox WHERE lower(to_address) = lower(?)", [SEED.customer.email]).n) === sent0 + 1, "not emailed once");
    assert(one("SELECT status FROM support_cases WHERE id = ?", [caseId]).status === "resolved", "not resolved");
    assert(Number(one("SELECT count(*) AS n FROM audit_log WHERE entity_id = ? AND action = 'support.replied'", [caseId]).n) === 1, "audit");
  });

  await test("CD8 decided elsewhere first is refused; support staff read inquiries but decide nothing", async () => {
    fresh();
    const o2 = newOrganiser(`Desk Second ${stamp}`); made.orgs.push(o2);
    const id = await conv();
    const a = card(await callFn(admin, id, "propose_organiser_decision", { organiser: `Desk Second ${stamp}`, decision: "approve" }));
    await admin.call("POST", `/api/admin/organisers/${o2}/status`, { status: "rejected", reason: "Declined on the organisers page (test)." });
    assert(await status(approve(admin, a)) === 409, "a decided application was decided again");
    assert(one("SELECT status FROM organisers WHERE id = ?", [o2]).status === "rejected", "overwritten");
    const sp = await staff("support");
    const sid = await conv(sp);
    await mock("/__mock/reset", {});
    const m = await callFn(sp, sid, "propose_inquiry_reply", { case: caseRef, message: "Hello there, this is a reply from support staff (test).", resolve: false });
    const names = await declared();
    assert(names.includes("read_inquiry") && !names.some((n) => n.startsWith("propose_")) && !names.includes("review_queue") && !card(m), js(names));
  });

  await test("CD9 in a browser: Draft with the Copilot, and the review checks on a card", async () => {
    fresh();
    const { chromium } = require("playwright");
    const br = await chromium.launch({ executablePath: fs.existsSync(CHROME) ? CHROME : undefined });
    const errors = [];
    try {
      const ctx = await br.newContext({ viewport: { width: 1280, height: 900 } });
      await ctx.addCookies(Object.entries(admin.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      const pg = await ctx.newPage();
      pg.on("pageerror", (e) => errors.push(e.message));
      const ref = newCase("Refund for a cancelled show", "The show was cancelled, how do I get my money back?", `desk-ui+${stamp}@example.test`);
      const caseId = one("SELECT id FROM support_cases WHERE reference = ?", [ref]).id;
      await pg.goto(`${BASE}/admin#/support`);
      await pg.waitForSelector(`[data-c="${caseId}"]`, { timeout: 15000 });
      await pg.click(`[data-c="${caseId}"]`);
      await pg.waitForSelector("dialog[open] [data-ask-cop]", { timeout: 10000 });
      const before = (await calls()).length;
      await pg.click("dialog[open] [data-ask-cop]");
      await pg.waitForFunction((r) => (document.querySelector(".cop-input textarea")?.value || "").includes(r), ref, { timeout: 15000 });
      assert((await calls()).length === before, "the question was sent without pressing Send");
      // A change approval card in the page needs its four checks.
      const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
      await org.call("POST", `/api/organiser/${orgId}/events/${liveId}/change-requests`, { reason: "Doors open half an hour later (test).", eventChanges: { title: `Desk Live Late ${stamp}` } }, 201);
      await pg.fill(".cop-input textarea", `call propose_change_decision with ${js({ event: liveRef, decision: "approve", note: "Checked the new door time with the venue (test)." })}`);
      await pg.click(".cop-input [data-send]");
      await pg.waitForSelector(".cop-card [data-check]", { timeout: 30000 });
      assert((await pg.$$(".cop-card [data-check]")).length === 4, "not four checks");
      assert(/Decision, for your approval/.test(await pg.textContent(".cop-card")), "not labelled as a decision");
      await pg.click(".cop-card [data-approve]");
      await sleep(600);
      assert(one("SELECT title FROM events WHERE id = ?", [liveId]).title !== `Desk Live Late ${stamp}`, "approved without the checks");
      for (const box of await pg.$$(".cop-card [data-check]")) await box.check();
      await pg.click(".cop-card [data-approve]");
      await pg.waitForFunction(() => /Decided/.test(document.querySelector(".cop-card")?.textContent || ""), null, { timeout: 15000 });
      assert(one("SELECT title FROM events WHERE id = ?", [liveId]).title === `Desk Live Late ${stamp}`, "not applied from the page");
      assert(!errors.length, errors.join(" | "));
    } finally { await br.close(); }
  });
}

main().catch((e) => { failures++; console.log("FAIL  setup  " + e.message); })
  .finally(async () => {
    try { writeConfig(null); } catch { /* the dir may be gone */ }
    // Leave the instance as it was found: the Copilot off, no Gemini key, and
    // our events out of the public lists. Our organisers stay ordinary ones:
    // organisers.is_test marks only the built-in test organiser (testevent.js).
    try {
      q(`DELETE FROM site_settings WHERE "key" = 'copilot'`); q(`DELETE FROM integration_settings WHERE "key" = 'gemini'`);
      for (const e of made.events) q("UPDATE events SET status = 'cancelled', is_test = 1 WHERE id = ?", [e]);
    } catch (e) { console.log("cleanup: " + e.message); }
    if (mockProc) mockProc.kill();
    console.log(`\n${passes} passed, ${failures} failed`);
    process.exit(failures ? 1 : 0);
  });
