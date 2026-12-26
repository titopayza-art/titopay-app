// Autopilot (api/lib/autopilot.php): routine admin work by rule, no AI. AP1-AP10:
//   AP1 off on a local test site; only admins change it; bad modes are refused
//   AP2 organiser applications: a complete one is approved and emailed; a
//       missing number and description get one reminder (not two); a match
//       with a declined organiser waits for a person
//   AP3 events: a sound one is published; one with a phone number and EFT
//       wording waits for a person; one whose date passed is sent back
//   AP4 event changes: a description change is approved; a new start time waits
//   AP5 organiser details: a new description is approved; a new name waits
//   AP6 support: a question a help article answers gets an automatic answer;
//       refunds and "charged twice" wait for a person
//   AP7 "Only list it" lists without acting; "Off" leaves the area out
//   AP8 housekeeping closes week-old resolved cases; the daily summary goes to
//       admins once a day after 7am; the audit chain still checks out
//   AP9 in the browser: the page shows what waits and what was done, saves
//       settings, and fits a phone screen
//   AP10 support: a question about one event is passed to its organiser; ticket
//       problems, two events named or no event stay with TicketRoom
//
//   node tests/autopilot.js <dir from serve.sh> [port]
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const { chromium } = require("playwright");
const { Client, ADMIN_EMAIL, sql } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: autopilot.js <dir from serve.sh> [port]"); process.exit(2); }
const BASE = `http://localhost:${process.argv[3] || 8787}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const CHROME = process.env.TR_CHROME || "";
let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const js = (v) => JSON.stringify(v);
const one = (q, p = []) => sql(DATA, q, p)[0];
const refused = async (p, codes) => { try { await p; } catch (e) { if (codes.some((c) => e.message.includes(`-> ${c}`))) return; throw e; } throw new Error(`expected ${codes.join(" or ")}`); };
const mails = (to, after) => sql(DATA, "SELECT subject, body FROM message_outbox WHERE lower(to_address) = lower(?) AND created_at > ? ORDER BY created_at", [to, after]);
const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const inDays = (d, h = 19) => { const t = new Date(Date.now() + d * 86400000); t.setUTCHours(h - 2, 0, 0, 0); return t.toISOString(); };
const stamp = Date.now().toString(36);
const uid = () => crypto.randomUUID();
const PRELUDE = `error_reporting(E_ALL); require $argv[1] . '/public_html/api/bootstrap.php'; tr_load(); tr_load_routes();
function out($v) { echo json_encode($v, JSON_UNESCAPED_SLASHES); }
`;
const php = (code, ...args) => { const o = execFileSync("php", ["-r", PRELUDE + code, DIR, ...args.map(String)], { encoding: "utf8" }); try { return JSON.parse(o || "null"); } catch { return o; } };

// A pending application made straight in the database: owner account and organisation.
function application({ name, verified = true, phone = null, description = null, hoursAgo = 2, status = "pending" }) {
  const u = uid(), o = uid(), email = `ap-${stamp}-${Math.random().toString(36).slice(2, 7)}@example.test`, at = ago(hoursAgo);
  sql(DATA, "INSERT INTO users (id, email, full_name, password_hash, status, account_type, email_verified_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
    [u, email, `Thandi ${name}`, "x", "active", "organiser", verified ? at : null, at, at]);
  sql(DATA, "INSERT INTO organisers (id, name, slug, contact_email, contact_phone, description, status, created_at) VALUES (?,?,?,?,?,?,?,?)",
    [o, name, `ap-${stamp}-${o.slice(0, 8)}`, email, phone, description, status, at]);
  sql(DATA, "INSERT INTO organiser_members (organiser_id, user_id, role, created_at) VALUES (?,?,?,?)", [o, u, "owner", at]);
  return { id: o, email };
}

(async () => {
  const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, process.env.TR_TEST_ADMIN_PASSWORD);
  const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const cust = new Client(BASE, DATA); await cust.login(SEED.customer.email, SEED.customer.password, "customer");
  const ORG = SEED.organiser.orgId, E = (id) => `/api/organiser/${ORG}/events/${id}`;
  const live0 = one("SELECT name, contact_email, contact_phone, description, status, logo_upload_id FROM organisers WHERE id = ?", [ORG]);
  const t0 = new Date(Date.now() - 1000).toISOString();
  const run = () => admin.call("POST", "/api/admin/autopilot/run", {});
  const status = () => admin.call("GET", "/api/admin/autopilot");
  const settings = (over = {}) => ({ enabled: true, areas: { organisers: "auto", events: "auto", eventChanges: "auto", detailChanges: "auto", support: "auto", housekeeping: "auto" }, waitMinutes: 0, digest: true, maxTicketCents: 500000, bigFirstEvent: 2000, ...over });
  const planned = async (id) => (await status()).plan.find((i) => i.id === id);
  const event = async (title, extra = {}) => {
    const ev = (await org.call("POST", `/api/organiser/${ORG}/events`, { category: "music", venueName: "The Old Biscuit Hall", address: "375 Albert Road, Woodstock", city: "Cape Town", province: "Western Cape",
      startsAt: inDays(12), endsAt: inDays(12, 23), description: "An evening of live jazz on the lawn with food trucks and a bar. (Local test data.)", summary: "Live jazz on the lawn", title, isFree: true, capacity: 120, ...extra }, 201)).event;
    await org.call("POST", `${E(ev.id)}/submit`, {});
    return ev;
  };
  const browser = await chromium.launch(CHROME ? { executablePath: CHROME } : {});

  try {
    await test("AP1 off on a local test site; only admins change it; bad modes are refused", async () => {
      sql(DATA, "DELETE FROM site_settings WHERE key = 'autopilot'");
      const d = await status();
      assert(d.settings.enabled === false && d.areas.length === 6 && Array.isArray(d.plan) && Array.isArray(d.jobs), js({ enabled: d.settings.enabled, areas: d.areas.length }));
      await refused(run(), [409]);
      await refused(cust.call("GET", "/api/admin/autopilot"), [401, 403]);
      await refused(org.call("PUT", "/api/admin/settings/autopilot", settings()), [401, 403]);
      await refused(admin.call("PUT", "/api/admin/settings/autopilot", settings({ areas: { ...settings().areas, events: "maybe" } })), [400, 422]);
      const saved = (await admin.call("PUT", "/api/admin/settings/autopilot", settings())).value;
      assert(saved.enabled === true && saved.areas.events === "auto" && saved.waitMinutes === 0, js(saved));
    });

    let A, B, C;
    await test("AP2 applications: complete one approved and emailed; missing details reminded once; a declined twin waits", async () => {
      A = application({ name: `Lawn Sessions ${stamp}`, phone: "+27825550101", description: "Open-air jazz and soul afternoons in Cape Town gardens." });
      B = application({ name: `Quiet Fest ${stamp}` });
      application({ name: `Old Name ${stamp}`, phone: "+27825550199", description: "A declined application from before.", status: "rejected", hoursAgo: 48 });
      C = application({ name: `New Name ${stamp}`, phone: "+27825550199", description: "Comedy nights in Johannesburg and Pretoria." });
      const r = await run();
      assert(r.ran === true, js(r));
      const a = one("SELECT status, approved_by, approved_at FROM organisers WHERE id = ?", [A.id]);
      assert(a.status === "approved" && a.approved_by === null && a.approved_at, js(a));
      const au = one("SELECT actor_role, actor_id FROM audit_log WHERE action = 'organiser.approved' AND entity_id = ? ORDER BY id DESC LIMIT 1", [A.id]);
      assert(au && au.actor_role === "autopilot" && au.actor_id === null, js(au));
      assert(mails(A.email, t0).some((m) => /approved/i.test(m.subject)), "no approval email: " + js(mails(A.email, t0)));
      assert(one("SELECT status FROM organisers WHERE id = ?", [B.id]).status === "pending", "B decided");
      const chase = mails(B.email, t0).filter((m) => /before we can approve/i.test(m.subject));
      assert(chase.length === 1 && chase[0].body.includes("A contact number") && chase[0].body.includes("short description"), js(chase));
      await run();
      assert(mails(B.email, t0).filter((m) => /before we can approve/i.test(m.subject)).length === 1, "reminded twice");
      assert(one("SELECT status FROM organisers WHERE id = ?", [C.id]).status === "pending", "C decided");
      const pc = await planned(C.id);
      assert(pc && pc.decision === "person" && /declined/.test(pc.reasons.join(" ")), js(pc));
      const pb = await planned(B.id);
      assert(pb && pb.decision === "chase", js(pb));
    });

    let good, phoney, late;
    await test("AP3 events: a sound one published; phone and EFT wording waits; a passed date is sent back", async () => {
      good = await event(`Jazz on the Lawn ${stamp}`);
      phoney = await event(`Rooftop Sessions ${stamp}`, { description: "Tables available. WhatsApp me on 082 555 1234 and pay by EFT to reserve. (Local test data.)" });
      late = await event(`Late Show ${stamp}`);
      sql(DATA, "UPDATE events SET starts_at = ?, ends_at = ? WHERE id = ?", [ago(30), ago(26), late.id]);
      await run();
      const g = one("SELECT status, published_at FROM events WHERE id = ?", [good.id]);
      assert(g.status === "published" && g.published_at, js(g));
      assert(one("SELECT actor_role FROM audit_log WHERE action = 'event.publish' AND entity_id = ? ORDER BY id DESC LIMIT 1", [good.id])?.actor_role === "autopilot", "publish not by autopilot");
      assert(one("SELECT status FROM events WHERE id = ?", [phoney.id]).status === "pending_approval", "phoney event decided");
      const pp = await planned(phoney.id);
      assert(pp && pp.decision === "person" && /phone number/.test(pp.reasons.join(" ")), js(pp));
      const l = one("SELECT status, status_reason FROM events WHERE id = ?", [late.id]);
      assert(l.status === "draft" && /start date has passed/.test(l.status_reason || ""), js(l));
      assert(mails(SEED.organiser.email, t0).some((m) => m.body.includes("start date has passed")), "organiser not told why");
    });

    await test("AP4 event changes: a description change approved; a new start time waits", async () => {
      const desc = `An evening of live jazz on the lawn, now with a second stage. ${stamp} (Local test data.)`;
      const r1 = await org.call("POST", `${E(good.id)}/change-requests`, { reason: "Added the second stage to the description.", eventChanges: { description: desc } }, 201);
      const id1 = r1.request?.id || r1.changeRequest?.id || r1.id;
      await run();
      const ev = one("SELECT description FROM events WHERE id = ?", [good.id]);
      assert(ev.description === desc, "description not applied: " + ev.description);
      const req1 = one("SELECT status, review_note, reviewed_by FROM event_change_requests WHERE event_id = ? ORDER BY created_at DESC LIMIT 1", [good.id]);
      assert(req1.status === "approved" && /Autopilot/.test(req1.review_note) && req1.reviewed_by === null, js(req1));
      await org.call("POST", `${E(good.id)}/change-requests`, { reason: "The band asked to start an hour later.", eventChanges: { startsAt: inDays(12, 20) } }, 201);
      await run();
      const req2 = one("SELECT id, status FROM event_change_requests WHERE event_id = ? ORDER BY created_at DESC LIMIT 1", [good.id]);
      assert(req2.status === "pending" && req2.id !== id1, js(req2));
      const p = await planned(req2.id);
      assert(p && p.decision === "person" && /start time/.test(p.reasons.join(" ")), js(p));
      await org.call("POST", `${E(good.id)}/change-requests/${req2.id}/withdraw`, {});
    });

    await test("AP5 organiser details: a new description approved; a new name waits", async () => {
      const base = `/api/organiser/${ORG}`;
      const live = async () => (await org.call("GET", base)).organiser;
      const send = async (over) => { const o = await live(); return org.call("PATCH", base, { name: o.name, contactEmail: o.contactEmail, contactPhone: o.contactPhone || undefined, description: o.description || "", ...over }); };
      const desc = `We run open-air shows in the Western Cape. ${stamp}`;
      const r = await send({ description: desc });
      assert(r.review === true, "not sent for review: " + js(r));
      await run();
      assert((await live()).description === desc, "description not approved");
      const r2 = await send({ name: `Renamed Org ${stamp}` });
      await run();
      const p = await planned(r2.detailsChange.id);
      assert(p && p.decision === "person" && /name/.test(p.reasons.join(" ")), js(p));
      assert((await live()).name === live0.name, "name changed without a person");
      await org.call("DELETE", `${base}/details-change`);
    });

    await test("AP6 support: a help-article question answered automatically; refunds and 'charged twice' wait", async () => {
      const mk = (category, subject, body) => { const id = uid(), ref = `SUP-AP${Math.random().toString(36).slice(2, 7).toUpperCase()}`, at = ago(1);
        sql(DATA, "INSERT INTO support_cases (id, reference, email, full_name, category, subject, body, status, source, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
          [id, ref, `cust-${stamp}-${category}@example.test`, "Lerato Mokoena", category, subject, body, "open", "web", at, at]); return { id, ref, email: `cust-${stamp}-${category}@example.test` }; };
      const pw = mk("account", "How do I reset my password?", "I forgot my password and can't sign in. How do I reset it?");
      const rf = mk("refund", "Refund please", "I can't go anymore, can I get my money back?");
      const ch = mk("tickets", "Where are my tickets?", "I was charged twice and I can't find my tickets.");
      await run();
      const a = one("SELECT status, resolution FROM support_cases WHERE id = ?", [pw.id]);
      assert(a.status === "resolved" && /help article/.test(a.resolution || ""), js(a));
      const m = mails(pw.email, t0);
      assert(m.length === 1 && /automatic answer/.test(m[0].body) && /password/i.test(m[0].body) && /someone from our team/.test(m[0].body) && m[0].body.includes("TicketRoom customer care"), js(m));
      const note = one("SELECT author_kind, author_id, emailed FROM support_messages WHERE case_id = ?", [pw.id]);
      assert(note.author_kind === "ticketroom" && note.author_id === null && Number(note.emailed) === 1, js(note));
      for (const [c, re] of [[rf, /Refund/], [ch, /money, fraud or a complaint/]]) {
        assert(one("SELECT status FROM support_cases WHERE id = ?", [c.id]).status === "open", c.ref + " answered");
        const p = await planned(c.id);
        assert(p && p.decision === "person" && re.test(p.reasons.join(" ")), js(p));
        assert(mails(c.email, t0).length === 0, "customer emailed: " + c.ref);
      }
      sql(DATA, "UPDATE support_cases SET status = 'closed' WHERE id IN (?, ?)", [rf.id, ch.id]);
    });

    await test("AP10 support: a question about one event goes to its organiser; ticket problems, two events or no event stay with TicketRoom", async () => {
      const t1 = new Date(Date.now() - 1000).toISOString();
      const mk = (category, subject, body, email) => { const id = uid(), ref = `SUP-EV${Math.random().toString(36).slice(2, 7).toUpperCase()}`, at = ago(1);
        sql(DATA, "INSERT INTO support_cases (id, reference, email, full_name, category, subject, body, status, source, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
          [id, ref, email || `ev-${stamp}-${Math.random().toString(36).slice(2, 6)}@example.test`, "Ayanda Dlamini", category, subject, body, "open", "web", at, at]); return { id, ref, email: email || one("SELECT email FROM support_cases WHERE id = ?", [id]).email }; };
      const P = SEED.events.paid, F = SEED.events.free;
      const ev = mk("other", "Parking", `Hi, is there parking at the venue for ${P.title}? What time do doors open, and what is the dress code?`);
      const tk = mk("tickets", "My ticket", `I did not receive my ticket for ${P.title}. What time do doors open?`);
      const two = mk("other", "Two shows", `What time do doors open for ${P.title} and ${F.title}?`);
      const none = mk("other", "Doors", "What time do the doors open? Can I bring a cooler box?");
      const orgEmail = one("SELECT contact_email FROM organisers WHERE id = ?", [SEED.organiser.orgId]).contact_email;
      await run();
      const c = one("SELECT handled_by, organiser_id, event_id, status FROM support_cases WHERE id = ?", [ev.id]);
      assert(c.handled_by === "organiser" && c.organiser_id === SEED.organiser.orgId && c.event_id === P.id && c.status === "in_progress", js(c));
      assert(mails(ev.email, t1).some((m) => /Your question is with/.test(m.subject) && /passed it to them/.test(m.body)), "customer not told");
      assert(mails(orgEmail, t1).some((m) => m.subject.includes(ev.ref) && /Passed on by Autopilot/.test(m.body)), "organiser not emailed");
      const log = one("SELECT details FROM audit_log WHERE action = 'autopilot.support_passed' AND entity_id = ?", [ev.id]);
      assert(log && /can answer it/.test(log.details), js(log));
      const orgQ = (await (async () => { const o = new Client(BASE, DATA); await o.login(SEED.organiser.email, SEED.organiser.password, "organiser"); return o.call("GET", `/api/organiser/${SEED.organiser.orgId}/queries`); })()).queries;
      assert(orgQ.some((q) => q.reference === ev.ref && q.handled_by === "organiser"), "organiser cannot see it");
      for (const x of [tk, two, none]) {
        const r = one("SELECT handled_by, organiser_id FROM support_cases WHERE id = ?", [x.id]);
        assert(r.handled_by === "ticketroom" && r.organiser_id === null, `${x.ref} was passed: ${js(r)}`);
        const p = await planned(x.id);
        assert(!p || p.decision !== "pass", `${x.ref} planned to pass: ${js(p)}`);
      }
      // Run again: nothing is passed twice.
      const n = Number(Object.values(one("SELECT count(*) AS n FROM audit_log WHERE action = 'autopilot.support_passed'"))[0]);
      await run();
      assert(Number(Object.values(one("SELECT count(*) AS n FROM audit_log WHERE action = 'autopilot.support_passed'"))[0]) === n, "passed twice");
      sql(DATA, "UPDATE support_cases SET status = 'closed' WHERE id IN (?, ?, ?, ?)", [ev.id, tk.id, two.id, none.id]);
    });

    await test("AP7 'Only list it' lists without acting; 'Off' leaves the area out", async () => {
      await admin.call("PUT", "/api/admin/settings/autopilot", settings({ areas: { ...settings().areas, organisers: "ask" } }));
      const D = application({ name: `Ask First ${stamp}`, phone: "+27825550111", description: "Family fun days in Durban parks and beaches." });
      await run();
      assert(one("SELECT status FROM organisers WHERE id = ?", [D.id]).status === "pending", "acted in ask mode");
      const p = await planned(D.id);
      assert(p && p.decision === "approve", js(p));
      await admin.call("PUT", "/api/admin/settings/autopilot", settings({ areas: { ...settings().areas, organisers: "off" } }));
      assert(!(await planned(D.id)), "listed while off");
      await admin.call("PUT", "/api/admin/settings/autopilot", settings());
      await run();
      assert(one("SELECT status FROM organisers WHERE id = ?", [D.id]).status === "approved", "not approved back in auto");
    });

    await test("AP8 week-old resolved cases closed; daily summary once a day after 7am; audit chain intact", async () => {
      const id = uid(), old = ago(24 * 8);
      sql(DATA, "INSERT INTO support_cases (id, reference, email, category, subject, body, status, source, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
        [id, `SUP-OLD${stamp.slice(-4).toUpperCase()}`, `old-${stamp}@example.test`, "other", "Thanks", "All sorted, thank you.", "resolved", "web", old, old]);
      await run();
      assert(one("SELECT status FROM support_cases WHERE id = ?", [id]).status === "closed", "not closed");
      sql(DATA, "DELETE FROM meta WHERE key = 'autopilot_digest_day'");
      const t1 = new Date(Date.now() - 1000).toISOString();
      const early = php("ap_digest_maybe(autopilot_settings(), new DateTimeImmutable('2026-12-18T04:30:00Z')); out(val(\"SELECT value FROM meta WHERE key = 'autopilot_digest_day'\"));");
      assert(early === null || early === false || early === "", "sent before 7am: " + js(early));
      php("ap_digest_maybe(autopilot_settings(), new DateTimeImmutable('2026-12-18T06:30:00Z'));");
      php("ap_digest_maybe(autopilot_settings(), new DateTimeImmutable('2026-12-18T09:30:00Z'));");
      const dg = mails(ADMIN_EMAIL, t1).filter((m) => /^Autopilot:/.test(m.subject));
      assert(dg.length === 1 && dg[0].body.includes("Done by Autopilot") && dg[0].body.includes(`Published Jazz on the Lawn ${stamp}`) && !dg[0].body.includes("autopilot.") && dg[0].body.includes(`Rooftop Sessions ${stamp}`) && dg[0].body.includes("/admin#/autopilot"), js(dg.map((m) => m.subject)));
      assert(!/[–—!]/.test(dg[0].body.replace(/https?:\S+/g, "")), "dash or exclamation mark in the summary");
      const chain = php("out(audit_verify());");
      assert(chain.ok === true, js(chain));
    });

    await test("AP9 browser: page lists what waits and what was done, saves settings, fits a phone", async () => {
      const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
      await ctx.addCookies(Object.entries(admin.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      const p = await ctx.newPage();
      const errs = []; p.on("pageerror", (e) => errs.push(e.message));
      await p.goto(`${BASE}/admin#/autopilot`);
      await p.waitForSelector("#f-ap", { timeout: 15000 });
      const text = await p.textContent("#main");
      assert(text.includes(`Rooftop Sessions ${stamp}`) && text.includes(`Published Jazz on the Lawn ${stamp}`) && text.includes("Money and documents"), "page content missing");
      assert(await p.locator('#sidenav a[href="#/autopilot"]').count() === 1, "no menu link");
      await p.uncheck('#f-ap input[name="digest"]');
      await p.selectOption('#f-ap select[name="area-support"]', "ask");
      await p.click("#f-ap button");
      await p.waitForFunction(() => document.querySelector("#f-ap input[name=digest]") && !document.querySelector("#f-ap input[name=digest]").checked, null, { timeout: 8000 });
      const s = (await status()).settings;
      assert(s.digest === false && s.areas.support === "ask" && s.areas.events === "auto", js(s));
      await p.click("[data-ap-run]");
      await p.waitForSelector(".toast, [role=status]", { timeout: 8000 }).catch(() => {});
      await p.setViewportSize({ width: 390, height: 844 });
      await p.waitForTimeout(300);
      const wide = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert(wide <= 1, "sideways scroll on a phone: " + wide);
      assert(!errs.length, "page errors: " + errs.join("; "));
      await ctx.close();
      await admin.call("PUT", "/api/admin/settings/autopilot", settings());
    });
  } finally {
    await browser.close();
    sql(DATA, "UPDATE organisers SET name = ?, contact_email = ?, contact_phone = ?, description = ?, status = ?, logo_upload_id = ? WHERE id = ?",
      [live0.name, live0.contact_email, live0.contact_phone, live0.description, live0.status, live0.logo_upload_id, ORG]);
    sql(DATA, "UPDATE organiser_change_requests SET status = 'withdrawn', pending_key = NULL WHERE organiser_id = ? AND status = 'pending'", [ORG]);
    sql(DATA, "DELETE FROM site_settings WHERE key = 'autopilot'");
    console.log(`\n${passes} passed, ${failures} failed`);
    process.exit(failures ? 1 : 0);
  }
})().catch((e) => { console.error(e); process.exit(1); });
