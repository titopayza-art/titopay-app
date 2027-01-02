// Proposals (lib/proposals.php, routes/proposals.php, assets/proposals-admin.js,
// assets/proposal.js): staff write a short case for TicketRoom to one company,
// send it, and the company reads it and answers on a private page.
//
//   PP1  who may use it: admin and support yes; finance, customers and visitors no
//   PP2  checks on what is entered
//   PP3  a draft: saved, previewed, its link does not work yet
//   PP4  sending: the email has the private link and a way to opt out, plain wording
//   PP5  the company's page: only with the right key, views counted, nothing internal
//   PP6  "I'm interested" with a note: the sender is emailed once
//   PP7  sent at most three times
//   PP8  "Stop emails": that address is never emailed a proposal again
//   PP9  "Not now", and closing a proposal ends its link
//   PP10 only drafts can be deleted; every change is in the audit log
//   PP11 the pages in a browser: admin list and editor, the company's page (light,
//        dark and phone), a company name with markup shown as text
//   PP12 partner, funder and sponsor proposals: no benefits needed, the Company documents
//        wording and live numbers on their page, their own email subject and opening
//   PP13 in a browser: the editor for a funder, the funder's page, a partner answering on a phone
//
//   node tests/proposals.js <dir from serve.sh> [port]
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const { Client, sql, outbox, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = Number(process.argv[3] || 8787);
const BASE = `http://localhost:${PORT}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const ADMIN_PW = process.env.TR_TEST_ADMIN_PASSWORD;
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const SHOTS = process.env.TR_SHOTS || "";
const stamp = Date.now().toString(36);

let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const js = (v) => JSON.stringify(v);
const q = (query, params = []) => sql(DATA, query, params);
const one = (query, params = []) => q(query, params)[0];
const PRELUDE = `error_reporting(E_ALL); require $argv[1] . '/public_html/api/bootstrap.php'; tr_load(); tr_load_routes();`;
const php = (code, ...args) => execFileSync("php", ["-r", PRELUDE + code, DIR, ...args.map(String)], { encoding: "utf8" });
async function fails(p) { try { await p; return { status: 200, text: "" }; } catch (e) { const m = String(e.message).match(/-> (\d{3}) ?(.*)$/s); return { status: m ? +m[1] : 0, text: m ? m[2] : String(e.message) }; } }
const anon = () => new Client(BASE, DATA);
const LINK = /\/proposal\?r=(PR-[A-Z0-9]+)&k=([A-Za-z0-9_.-]+)/;
const mails = (to) => q("SELECT subject, body, created_at FROM message_outbox WHERE lower(to_address) = lower(?) ORDER BY created_at DESC, rowid DESC", [to]);
const audits = (id) => q("SELECT action FROM audit_log WHERE entity_type = 'proposal' AND entity_id = ? ORDER BY occurred_at, id", [id]).map((r) => r.action);

async function staff(admin, role, name) {
  const email = `${role}+pp${stamp}@example.test`;
  const pw = `Tst-${crypto.randomBytes(12).toString("base64url")}`;
  await admin.call("POST", "/api/admin/staff", { email, fullName: name, roles: [role] });
  php(`q('UPDATE users SET password_hash = ?, email_verified_at = COALESCE(email_verified_at, ?) WHERE email = ?', [hash_secret($argv[2]), now_iso(), $argv[3]]);`, pw, email);
  const c = new Client(BASE, DATA);
  await c.staffLogin(email, pw);
  return { c, email, name };
}
const draft = (over = {}) => ({ company: "Karoo Sound Festival", contactName: "Lerato Mokoena", email: `lerato+${stamp}@karoo.example.test`, segment: "festival",
  benefits: ["free", "door", "cashless", "payouts"], message: "We met at your stand in Gqeberha.\n\nHappy to walk your team through it.", terms: "", ...over });

async function main() {
  const admin = new Client(BASE, DATA);
  await admin.staffLogin(ADMIN_EMAIL, ADMIN_PW);
  const support = await staff(admin, "support", "Sam Support");
  const finance = await staff(admin, "finance", "Fran Finance");
  const cust = new Client(BASE, DATA);
  await cust.login(SEED.customer.email, SEED.customer.password, "customer");
  const S = support.c;
  let P, link;

  await test("PP1 admin and support may use proposals; finance, customers and visitors may not", async () => {
    const r = await admin.call("GET", "/api/admin/proposals");
    assert(Array.isArray(r.proposals) && r.segments.length >= 6 && r.benefits.length >= 10 && typeof r.contactEmail === "string", "admin list " + js(Object.keys(r)));
    await S.call("GET", "/api/admin/proposals");
    for (const [who, c] of [["finance", finance.c], ["customer", cust], ["visitor", anon()]]) {
      const f = await fails(c.call("GET", "/api/admin/proposals"));
      assert([401, 403, 404].includes(f.status), `${who} got ${f.status}`);
      const g = await fails(c.call("POST", "/api/admin/proposals", draft()));
      assert([401, 403, 404].includes(g.status), `${who} could create: ${g.status}`);
    }
  });

  await test("PP2 checks: company, contact, email, kind of events and at least two benefits", async () => {
    for (const [bad, field] of [[{ company: "" }, "company"], [{ contactName: "A" }, "contactName"], [{ email: "not-an-email" }, "email"], [{ segment: "casino" }, "segment"],
      [{ benefits: ["free"] }, "benefits"], [{ benefits: ["free", "nope"] }, "benefits"], [{ message: "x".repeat(1501) }, "message"]]) {
      const f = await fails(S.call("POST", "/api/admin/proposals", draft(bad)));
      assert(f.status === 422 && f.text.includes(field), `${js(bad)} -> ${f.status} ${f.text.slice(0, 160)}`);
    }
  });

  await test("PP3 a draft is saved and previewed; its link does not work before it is sent", async () => {
    const r = await S.call("POST", "/api/admin/proposals", draft(), 201);
    P = r.proposal;
    assert(P.status === "draft" && /^PR-[A-Z0-9]{6}$/.test(P.ref) && P.benefits.length === 4 && P.createdBy?.full_name === "Sam Support", "draft " + js(P));
    const g = await S.call("GET", `/api/admin/proposals/${P.id}`);
    assert(g.preview.company === P.company && g.preview.benefits.length === 4 && g.preview.benefits.every((b) => b.title && b.text && b.icon), "preview " + js(g.preview).slice(0, 200));
    assert(!/R\s?\d|%|\bper cent\b/i.test(g.preview.benefits.map((b) => b.text).join(" ")), "a benefit quotes a rate");
    const u = await S.call("PUT", `/api/admin/proposals/${P.id}`, { terms: "A season rate agreed on the call." });
    assert(u.proposal.terms === "A season rate agreed on the call.", "terms not saved");
    const cleared = await S.call("PUT", `/api/admin/proposals/${P.id}`, { terms: "" });
    assert(cleared.proposal.terms === null, "empty terms not cleared");
    const url = php(`echo proposal_url(proposal_find($argv[2]));`, P.id).trim();
    const m = url.match(LINK);
    assert(m, "no link from proposal_url: " + url);
    const f = await fails(anon().call("GET", `/api/public/proposals/${m[1]}?k=${encodeURIComponent(m[2])}`));
    assert(f.status === 404, "a draft's link worked: " + f.status);
  });

  await test("PP4 sending emails the private link and an opt-out, in plain wording", async () => {
    const since = new Date(Date.now() - 1000).toISOString();
    const r = await S.call("POST", `/api/admin/proposals/${P.id}/send`, {});
    assert(r.proposal.status === "sent" && r.proposal.sendCount === 1 && r.proposal.sentBy?.full_name === "Sam Support", "after send " + js(r.proposal));
    const m = mails(P.email).filter((x) => x.created_at > since);
    assert(m.length === 1, "emails: " + m.length);
    const { subject, body } = m[0];
    assert(subject === "A proposal for Karoo Sound Festival from TicketRoom", "subject " + subject);
    const l = body.match(LINK);
    assert(l && l[1] === P.ref, "no private link in the email");
    link = { ref: l[1], k: l[2] };
    assert(body.includes(`&optout=1`) && /will not email you about it again/.test(body), "no opt-out line");
    assert(body.includes("We met at your stand in Gqeberha.") && /\n\nTicketRoom\n/.test(body), "note or TicketRoom sign-off missing");
    assert(!body.includes("Sam Support"), "the email names the staff member who sent it");
    assert(!/[—!]/.test(subject + body.replace(/https?:\S+/g, "")), "an em dash or exclamation mark in the email");
    assert(!/2026\/811077\/07|TitoPay/i.test(body), "registration number or old brand in the email");
  });

  await test("PP5 the company's page needs the right key, counts views and shows nothing internal", async () => {
    const a = anon();
    assert((await fails(a.call("GET", `/api/public/proposals/${link.ref}`))).status === 404, "no key worked");
    assert((await fails(a.call("GET", `/api/public/proposals/${link.ref}?k=${link.k.slice(0, -2)}xx`))).status === 404, "a wrong key worked");
    assert((await fails(a.call("GET", `/api/public/proposals/PR-ZZZZZZ?k=${encodeURIComponent(link.k)}`))).status === 404, "another ref worked with this key");
    const r = await a.call("GET", `/api/public/proposals/${link.ref}?k=${encodeURIComponent(link.k)}`);
    const p = r.proposal;
    assert(p.company === "Karoo Sound Festival" && p.benefits.length === 4 && !js(p).includes("Sam Support"), "public " + js(p).slice(0, 200));
    for (const k of ["id", "email", "from", "createdBy", "sentBy", "viewCount", "responseNote", "created_by", "link_version"]) assert(!(k in p), "public view has " + k);
    const row = one("SELECT status, view_count, first_viewed_at FROM proposals WHERE id = ?", [P.id]);
    assert(row.status === "viewed" && Number(row.view_count) === 1 && row.first_viewed_at, "after view " + js(row));
    const page = await fetch(`${BASE}/proposal?r=${link.ref}&k=${encodeURIComponent(link.k)}`);
    const h = await page.text();
    assert(page.status === 200 && /noindex/.test(h) && /no-store/.test(page.headers.get("cache-control") || ""), "page headers " + page.status + " " + page.headers.get("cache-control"));
  });

  await test("PP6 \"I'm interested\" with a note: status, the sender's email once, the admin view", async () => {
    const before = mails(support.email).length;
    const a = anon();
    const body = { k: link.k, answer: "interested", note: "Our next show is in March.\nCall after 10." };
    const r = await a.call("POST", `/api/public/proposals/${link.ref}/respond`, body);
    assert(r.status === "interested", "answer " + js(r));
    await a.call("POST", `/api/public/proposals/${link.ref}/respond`, body);
    const m = mails(support.email);
    assert(m.length === before + 1, `the sender got ${m.length - before} emails`);
    assert(m[0].subject === "Karoo Sound Festival is interested in TicketRoom" && m[0].body.includes("Our next show is in March.") && m[0].body.includes(`/admin#/proposals/${P.id}`), "staff email " + js(m[0]).slice(0, 300));
    const g = (await S.call("GET", `/api/admin/proposals/${P.id}`)).proposal;
    assert(g.status === "interested" && g.response === "interested" && g.responseNote.includes("March") && g.respondedAt, "admin view " + js(g).slice(0, 200));
    const list = await S.call("GET", "/api/admin/proposals?status=interested");
    assert(list.proposals.some((x) => x.id === P.id) && list.counts.interested >= 1, "filter by status");
    const s = await S.call("GET", `/api/admin/proposals?q=${encodeURIComponent("karoo sound")}`);
    assert(s.proposals.some((x) => x.id === P.id), "search by company");
  });

  await test("PP7 a proposal is sent at most three times", async () => {
    const r = await S.call("POST", "/api/admin/proposals", draft({ company: "Three Times Venue", email: `three+${stamp}@example.test`, segment: "venue", benefits: ["page", "boxoffice"] }), 201);
    for (let i = 1; i <= 3; i++) await S.call("POST", `/api/admin/proposals/${r.proposal.id}/send`, {});
    const subjects = mails(`three+${stamp}@example.test`).map((x) => x.subject);
    assert(subjects.length === 3 && subjects.filter((x) => x.startsWith("Following up:")).length === 2, "subjects " + js(subjects));
    const f = await fails(S.call("POST", `/api/admin/proposals/${r.proposal.id}/send`, {}));
    assert(f.status === 409 && f.text.includes("proposal_send_limit"), "fourth send " + f.status + " " + f.text.slice(0, 120));
    assert(mails(`three+${stamp}@example.test`).length === 3, "a fourth email was queued");
  });

  await test("PP8 \"Stop emails\": that address never gets another proposal, in any letter case", async () => {
    const email = `stop+${stamp}@example.test`;
    const r = await S.call("POST", "/api/admin/proposals", draft({ company: "Quiet Hall", email, segment: "arts", benefits: ["page", "team"] }), 201);
    await S.call("POST", `/api/admin/proposals/${r.proposal.id}/send`, {});
    const [, ref, k] = outbox(DATA, email, LINK);
    const a = anon();
    const st = await a.call("POST", `/api/public/proposals/${ref}/respond`, { k, answer: "stop" });
    assert(st.status === "opted_out", "answer " + js(st));
    assert(one("SELECT count(*) AS n FROM proposal_optouts").n >= 1, "no opt-out row");
    assert(!q("SELECT email_hash FROM proposal_optouts").some((x) => String(x.email_hash).includes("@")), "the opt-out list stores the address itself");
    const again = await S.call("POST", "/api/admin/proposals", draft({ company: "Quiet Hall Again", email: email.toUpperCase(), segment: "arts", benefits: ["page", "team"] }), 201);
    assert(again.proposal.optedOut === true, "new proposal not flagged");
    const before = mails(email).length;
    const f = await fails(S.call("POST", `/api/admin/proposals/${again.proposal.id}/send`, {}));
    assert(f.status === 409 && f.text.includes("proposal_opted_out"), "send to opted-out " + f.status);
    assert(mails(email).length === before, "an email was queued to an opted-out address");
    assert((await fails(S.call("PUT", `/api/admin/proposals/${r.proposal.id}`, { company: "Changed" }))).status === 409, "an opted-out proposal could be edited");
    const page = await a.call("GET", `/api/public/proposals/${ref}?k=${encodeURIComponent(k)}`);
    assert(page.proposal.response === "stop", "their page does not show the answer");
  });

  await test("PP9 \"Not now\" stops resending; closing a proposal ends its private link", async () => {
    const email = `later+${stamp}@example.test`;
    const r = await S.call("POST", "/api/admin/proposals", draft({ company: "Later School", email, segment: "education", benefits: ["free", "safety", "refunds"] }), 201);
    await S.call("POST", `/api/admin/proposals/${r.proposal.id}/send`, {});
    const [, ref, k] = outbox(DATA, email, LINK);
    const a = anon();
    const st = await a.call("POST", `/api/public/proposals/${ref}/respond`, { k, answer: "not_now" });
    assert(st.status === "declined", "not now " + js(st));
    const resend = await fails(S.call("POST", `/api/admin/proposals/${r.proposal.id}/send`, {}));
    assert(resend.status === 409 && resend.text.includes("proposal_answered"), "resend after not now " + resend.status);
    const c = await S.call("POST", `/api/admin/proposals/${r.proposal.id}/status`, { status: "closed" });
    assert(c.proposal.status === "closed", "close " + js(c.proposal.status));
    assert((await fails(a.call("GET", `/api/public/proposals/${ref}?k=${encodeURIComponent(k)}`))).status === 404, "a closed proposal's link still works");
    assert([404, 409].includes((await fails(a.call("POST", `/api/public/proposals/${ref}/respond`, { k, answer: "interested" }))).status), "a closed proposal took an answer");
    assert((await fails(S.call("PUT", `/api/admin/proposals/${r.proposal.id}`, { company: "Changed" }))).status === 409, "a closed proposal could be edited");
    const w = await S.call("POST", "/api/admin/proposals", draft({ company: "Signed Club", email: `won+${stamp}@example.test`, segment: "sport", benefits: ["team", "door"] }), 201);
    assert((await fails(S.call("POST", `/api/admin/proposals/${w.proposal.id}/status`, { status: "won" }))).status === 409, "a draft was marked as signed up");
    await S.call("POST", `/api/admin/proposals/${w.proposal.id}/send`, {});
    const won = await S.call("POST", `/api/admin/proposals/${w.proposal.id}/status`, { status: "won" });
    assert(won.proposal.status === "won", "won " + won.proposal.status);
  });

  await test("PP10 only drafts can be deleted; the email of a sent proposal cannot change; all audited", async () => {
    const d = await S.call("POST", "/api/admin/proposals", draft({ company: "Gone Draft", email: `gone+${stamp}@example.test` }), 201);
    await S.call("DELETE", `/api/admin/proposals/${d.proposal.id}`);
    assert(!one("SELECT id FROM proposals WHERE id = ?", [d.proposal.id]), "draft not deleted");
    assert((await fails(S.call("DELETE", `/api/admin/proposals/${P.id}`))).status === 409, "a sent proposal was deleted");
    assert((await fails(S.call("PUT", `/api/admin/proposals/${P.id}`, { email: `other+${stamp}@example.test` }))).status === 409, "a sent proposal's email changed");
    const acts = audits(P.id);
    for (const a of ["proposal.created", "proposal.updated", "proposal.sent", "proposal.answered"]) assert(acts.includes(a), `no ${a} in ${js(acts)}`);
    assert(audits(d.proposal.id).includes("proposal.deleted"), "delete not audited");
  });

  await test("PP11 the pages in a browser: admin list and editor, the company's page in light, dark and on a phone", async () => {
    const x = await S.call("POST", "/api/admin/proposals", draft({ company: `<img src=x onerror="window.__xss=1">Fest & Co`, email: `xss+${stamp}@example.test`, message: "" }), 201);
    await S.call("POST", `/api/admin/proposals/${x.proposal.id}/send`, {});
    const [, ref, k] = outbox(DATA, `xss+${stamp}@example.test`, LINK);
    let chromium; try { ({ chromium } = require("playwright")); } catch { throw new Error("playwright not installed"); }
    const browser = await chromium.launch({ executablePath: fs.existsSync(CHROME) ? CHROME : undefined });
    const outside = [];
    async function ctxFor(who, opts = {}) {
      const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1, ...opts });
      if (who) await ctx.addCookies(Object.entries(who.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      await ctx.route(/^https?:\/\/(?!localhost)/, (r) => { outside.push(r.request().url()); return r.abort(); });
      const page = await ctx.newPage();
      page.errors = [];
      page.on("pageerror", (e) => page.errors.push(e.message));
      page.on("console", (m) => { if (m.type() === "error" && !/net::ERR_FAILED|ERR_BLOCKED/.test(m.text())) page.errors.push(m.text()); });
      page.on("dialog", (d) => { page.errors.push("dialog: " + d.message()); d.dismiss(); });
      return page;
    }
    const noSideways = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    const dismissCookies = async (p) => { const b = p.locator(".cookie-banner [data-c=reject]"); if (await b.count()) await b.click(); };
    try {
      // Admin: the list.
      const a = await ctxFor(admin);
      await a.goto(`${BASE}/admin#/proposals`);
      await a.waitForSelector(".pp-table", { timeout: 15000 });
      await dismissCookies(a);
      assert(await a.locator('.sidenav a[href="#/proposals"]').count() === 1, "no menu link");
      // Near the top of the menu (with Overview and AI Copilot), not under a heading far down.
      const top = await a.evaluate(() => { const l = document.querySelector('.sidenav a[href="#/proposals"]'); let el = l.previousElementSibling; while (el) { if (el.classList.contains("sect")) return false; el = el.previousElementSibling; } return true; });
      assert(top, "Proposals is not in the top group of the menu");
      assert(await a.locator(".pp-kpis .kpi").count() === 4, "no figures");
      assert(await a.locator(`.pp-table tr[data-id="${P.id}"]`).count() === 1, "the proposal is not listed");
      const icon = await a.evaluate(() => getComputedStyle(document.querySelector('.sidenav a[href="#/proposals"]')).getPropertyValue("--ico"));
      assert(/svg/.test(icon), "no menu icon");
      await a.locator('[data-filter="interested"]').click();
      await a.waitForFunction(() => document.querySelector('[data-filter="interested"]')?.getAttribute("aria-pressed") === "true");
      assert(await a.locator(".pp-table tbody tr").count() >= 1 && await a.locator(`.pp-table tr[data-id="${x.proposal.id}"]`).count() === 0, "the Interested filter did not filter");
      if (SHOTS) await a.screenshot({ path: path.join(SHOTS, "proposals-admin.png"), fullPage: true });
      // Admin: a new proposal; the preview follows the form.
      await a.goto(`${BASE}/admin#/proposals/new`);
      await a.waitForSelector("#pp-form", { timeout: 15000 });
      await a.fill("#pp-company", "Preview Arena");
      await a.selectOption("#pp-segment", "venue");
      await a.fill("#pp-contact", "Thabo Nkosi");
      await a.waitForFunction(() => /Preview Arena on/.test(document.querySelector("[data-preview] h1")?.textContent || ""));
      const ticked = await a.locator("[data-bens] input:checked").count();
      const cards = await a.locator("[data-preview] .prop-benefit").count();
      assert(ticked >= 2 && cards === ticked, `kind of events ticked ${ticked}, preview shows ${cards}`);
      assert(await a.locator("[data-preview] [data-answer-btn]").first().isDisabled(), "preview buttons are live");
      if (SHOTS) await a.screenshot({ path: path.join(SHOTS, "proposals-editor.png"), fullPage: true });
      await a.emulateMedia({ colorScheme: "dark" });
      if (SHOTS) await a.screenshot({ path: path.join(SHOTS, "proposals-editor-dark.png") });
      // Admin: an existing proposal shows what happened.
      await a.goto(`${BASE}/admin#/proposals/${P.id}`);
      await a.waitForSelector(".pp-timeline", { timeout: 15000 });
      assert(/Our next show is in March/.test(await a.locator(".pp-quote").textContent()), "their note is not shown");
      assert(a.errors.length === 0, "admin console errors: " + a.errors.join(" | "));
      assert(await noSideways(a), "admin scrolls sideways");

      // The company's page, light.
      const pub = `${BASE}/proposal?r=${ref}&k=${encodeURIComponent(k)}`;
      const c = await ctxFor(null);
      await c.goto(pub);
      await c.waitForSelector(".prop-grid", { timeout: 15000 });
      await dismissCookies(c);
      const h1 = await c.locator(".prop-hero h1").textContent();
      assert(h1.includes('<img src=x onerror="window.__xss=1">Fest & Co'), "company name not shown as text: " + h1);
      assert(!(await c.evaluate(() => window.__xss)) && await c.locator(".prop-hero img").count() === 0, "markup in the company name ran");
      assert(/Prepared by TicketRoom ·/.test(await c.locator(".prop-meta").textContent()) && !/Sam Support|Admin/.test(await c.locator("main").textContent()), "not prepared by TicketRoom: " + await c.locator(".prop-meta").textContent());
      assert(await c.locator(".prop-benefit").count() === 4, "benefits");
      const text = await c.locator("main").innerText();
      assert(!/[—!]/.test(text), "an em dash or exclamation mark on the page");
      if (SHOTS) await c.screenshot({ path: path.join(SHOTS, "proposal-light.png"), fullPage: true });
      await c.emulateMedia({ colorScheme: "dark" });
      if (SHOTS) await c.screenshot({ path: path.join(SHOTS, "proposal-dark.png"), fullPage: true });
      // Answer from the page.
      await c.fill("#prop-note", "Send me the details.");
      await c.locator('[data-answer-btn="interested"]').click();
      await c.waitForFunction(() => /You said you are interested/.test(document.querySelector("[data-answer]")?.textContent || ""), null, { timeout: 10000 });
      assert(one("SELECT status, response_note FROM proposals WHERE id = ?", [x.proposal.id]).response_note === "Send me the details.", "the answer from the page was not saved");
      assert(c.errors.length === 0, "company page console errors: " + c.errors.join(" | "));
      // The opt-out link from the email shows the opt-out question first.
      const o = await ctxFor(null, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      await o.goto(pub + "&optout=1");
      await o.waitForSelector("[data-answer]", { timeout: 15000 });
      await dismissCookies(o);
      assert(/You said you are interested|Stop emails about this/.test(await o.locator("[data-answer]").textContent()), "opt-out view");
      assert(await noSideways(o), "the company page scrolls sideways on a phone");
      if (SHOTS) await o.screenshot({ path: path.join(SHOTS, "proposal-phone.png"), fullPage: true });
      // A wrong key shows a clear message, not a broken page.
      await o.goto(`${BASE}/proposal?r=${ref}&k=wrong`);
      await o.waitForSelector("h1", { timeout: 15000 });
      assert(/This link has expired/.test(await o.locator("h1").first().textContent()), "wrong key page");
      assert(o.errors.filter((e) => !/404/.test(e)).length === 0, "phone console errors: " + o.errors.join(" | "));
      const bad = outside.filter((u) => !/^https:\/\/(challenges\.cloudflare\.com|fonts\.)/.test(u));
      assert(bad.length === 0, "pages called outside addresses: " + bad.slice(0, 3).join(" "));
    } finally { await browser.close(); }
  });

  // Partners, funders and sponsors: the same private link, tracking and answers, with the
  // Company documents wording in place of the benefits list.
  const WORDING = { askAmount: "R2.5 million", askUse: "Two more developers\nMarketing in Gauteng", team: "Ayanda Dube, Founder\nKim Naidoo, Operations",
    contactName: "Ayanda Dube", contactRole: "Founder", contactPhone: "021 555 0100", showFees: false };
  const linkOf = (email) => { const m = mails(email)[0]; const l = m && m.body.match(LINK); return l ? { ref: l[1], k: l[2], subject: m.subject, body: m.body } : null; };
  let fundLink, partnerLink, docsBefore;

  await test("PP12 partner, funder and sponsor proposals: no benefits needed, Company documents wording, live numbers, their own email", async () => {
    const docs = await admin.call("GET", "/api/admin/documents");
    docsBefore = docs.documents;
    try {
      await admin.call("PUT", "/api/admin/settings/documents", { ...docsBefore, ...WORDING });
      const list = await S.call("GET", "/api/admin/proposals?status=none");
      assert(list.audiences.map((a) => a.key).join() === "partner,funder,sponsor" && list.story && list.story.askAmount === "R2.5 million", "editor data " + js(Object.keys(list)));
      // An event company still needs two benefits, also when a partner proposal changes kind.
      const f1 = await fails(S.call("POST", "/api/admin/proposals", draft({ segment: "venue", benefits: ["free"] })));
      assert(f1.status === 422 && f1.text.includes("benefits"), "venue with one benefit: " + f1.status);
      const partner = (await S.call("POST", "/api/admin/proposals", draft({ company: "Lekker Bank", contactName: "Pieter Botha", email: `partner+${stamp}@example.test`, segment: "partner", benefits: ["free", "door"], message: "" }), 201)).proposal;
      assert(partner.segment === "partner" && partner.benefits.length === 0, "partner kept benefits " + js(partner.benefits));
      const f2 = await fails(S.call("PUT", `/api/admin/proposals/${partner.id}`, { segment: "arts" }));
      assert(f2.status === 422 && f2.text.includes("benefits"), "partner changed to arts with no benefits: " + f2.status);
      const fund = (await S.call("POST", "/api/admin/proposals", draft({ company: "Ubuntu Growth Fund", contactName: "Nomsa Khumalo", email: `fund+${stamp}@example.test`, segment: "funder", benefits: undefined, message: "" }), 201)).proposal;
      // The funder's email: its own subject and opening, the link and the opt-out, no "first event".
      await S.call("POST", `/api/admin/proposals/${fund.id}/send`, {});
      fundLink = linkOf(fund.email);
      assert(fundLink && fundLink.subject === "A funding proposal for Ubuntu Growth Fund from TicketRoom", "subject " + (fundLink && fundLink.subject));
      const b = fundLink.body;
      assert(b.includes("We are looking for funding to grow, and we would like to tell Ubuntu Growth Fund about it.") && b.includes("how it makes money and what the funding would be used for") && b.includes("set up a time to talk"), "funder email " + b.slice(0, 500));
      assert(!/first event/.test(b) && b.includes("&optout=1") && !/[—!]/.test(fundLink.subject + b.replace(/https?:\S+/g, "")), "funder email rules");
      // The funder's page: the wording, the ask, the team and the same numbers as Company documents.
      const pub = (await anon().call("GET", `/api/public/proposals/${fundLink.ref}?k=${encodeURIComponent(fundLink.k)}`)).proposal;
      assert(pub.kind === "funder" && pub.audience.title === "Funding proposal" && pub.audience.funder === true && pub.audience.does.length >= 4 && pub.benefits.length === 0, "audience " + js(pub.audience).slice(0, 200));
      assert(pub.story.askAmount === "R2.5 million" && pub.story.askUse.length === 2 && pub.story.team.length === 2 && pub.story.contact.name === "Ayanda Dube" && pub.story.contact.phone === "021 555 0100", "story " + js(pub.story).slice(0, 300));
      assert(pub.story.fees === null, "fee amounts shown while Show our fee amounts is off");
      assert(js(pub.story.numbers) === js(docs.numbers) && fs.existsSync(path.join(DATA, "company-numbers.json")), `numbers ${js(pub.story.numbers)} vs documents ${js(docs.numbers)}`);
      for (const k of ["id", "email", "createdBy", "sentBy", "viewCount", "responseNote", "documents"]) assert(!(k in pub), "public view has " + k);
      assert(!js(pub).includes(fund.email), "their email is on the page");
      assert(one("SELECT status FROM proposals WHERE id = ?", [fund.id]).status === "viewed", "the view was not counted");
      // The partner: what is offered and asked; fee amounts only once ticked.
      await S.call("POST", `/api/admin/proposals/${partner.id}/send`, {});
      partnerLink = linkOf(partner.email);
      assert(partnerLink.subject === "A partnership proposal for Lekker Bank from TicketRoom" && partnerLink.body.includes("explore a partnership with Lekker Bank"), "partner email " + partnerLink.subject);
      const pp = (await anon().call("GET", `/api/public/proposals/${partnerLink.ref}?k=${encodeURIComponent(partnerLink.k)}`)).proposal;
      assert(pp.kind === "partner" && pp.audience.offer.length === 4 && pp.audience.ask.length === 3 && pp.intro.includes("Lekker Bank") && !pp.audience.lead.includes("{org}"), "partner page " + js(pp.audience).slice(0, 200));
      await admin.call("PUT", "/api/admin/settings/documents", { ...docsBefore, ...WORDING, showFees: true });
      const pf = (await anon().call("GET", `/api/public/proposals/${partnerLink.ref}?k=${encodeURIComponent(partnerLink.k)}`)).proposal;
      assert(pf.story.fees && pf.story.fees.online === 1000 && pf.story.fees.boxOffice === 2500, "fees with the box ticked " + js(pf.story.fees));
      // The sponsor, sent again: a follow-up subject.
      const sp = (await S.call("POST", "/api/admin/proposals", draft({ company: "Fizz Drinks", contactName: "Zola Mthembu", email: `sponsor+${stamp}@example.test`, segment: "sponsor", benefits: [], message: "" }), 201)).proposal;
      await S.call("POST", `/api/admin/proposals/${sp.id}/send`, {});
      await S.call("POST", `/api/admin/proposals/${sp.id}/send`, {});
      assert(mails(sp.email)[0].subject === "Following up: a sponsorship proposal for Fizz Drinks from TicketRoom", "follow-up subject " + mails(sp.email)[0].subject);
      // The answer reaches the sender, as for event companies.
      const before = mails(support.email).length;
      const r = await anon().call("POST", `/api/public/proposals/${fundLink.ref}/respond`, { k: fundLink.k, answer: "interested", note: "Send the deck." });
      assert(r.status === "interested" && mails(support.email).length === before + 1 && mails(support.email)[0].subject === "Ubuntu Growth Fund is interested in TicketRoom", "answer " + js(r));
      const list2 = await S.call("GET", "/api/admin/proposals?q=ubuntu");
      assert(list2.proposals.some((x) => x.id === fund.id && x.segment === "funder"), "search finds the funder proposal");
      // Company documents still prints the same three proposals, from the same wording.
      const docs2 = await admin.call("GET", "/api/admin/documents");
      assert(docs2.audiences.map((a) => a.title).join("|") === "Partnership proposal|Funding proposal|Sponsorship proposal" && !("does" in docs2.audiences[0]), "documents audiences " + js(docs2.audiences.map((a) => a.title)));
    } finally { await admin.call("PUT", "/api/admin/settings/documents", docsBefore); }
  });

  await test("PP13 in a browser: the editor for a funder, the funder's page and a partner answering on a phone", async () => {
    assert(fundLink && partnerLink, "PP12 did not send the proposals");
    await admin.call("PUT", "/api/admin/settings/documents", { ...docsBefore, ...WORDING });
    let chromium; try { ({ chromium } = require("playwright")); } catch { throw new Error("playwright not installed"); }
    const browser = await chromium.launch({ executablePath: fs.existsSync(CHROME) ? CHROME : undefined });
    async function ctxFor(who, opts = {}) {
      const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1, ...opts });
      if (who) await ctx.addCookies(Object.entries(who.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      await ctx.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
      const page = await ctx.newPage();
      page.errors = [];
      page.on("pageerror", (e) => page.errors.push(e.message));
      page.on("console", (m) => { if (m.type() === "error" && !/net::ERR_FAILED|ERR_BLOCKED/.test(m.text())) page.errors.push(m.text()); });
      return page;
    }
    const noSideways = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    const dismissCookies = async (p) => { const b = p.locator(".cookie-banner [data-c=reject]"); if (await b.count()) await b.click(); };
    try {
      // The editor: Funder hides the benefits, explains where the wording comes from, previews the page.
      const a = await ctxFor(admin);
      await a.goto(`${BASE}/admin#/proposals/new`);
      await a.waitForSelector("#pp-form", { timeout: 15000 });
      await dismissCookies(a);
      assert(await a.locator('#pp-segment optgroup[label="Partners and funders"] option').count() === 3, "no Partners and funders group");
      await a.fill("#pp-company", "Preview Fund");
      await a.selectOption("#pp-segment", "funder");
      await a.waitForFunction(() => /Preview Fund and/.test(document.querySelector("[data-preview] h1")?.textContent || ""));
      assert(await a.locator("[data-bens-field]").isHidden() && await a.locator("[data-aud-hint]").isVisible(), "benefits still shown for a funder");
      assert(/R2\.5 million/.test(await a.locator("[data-preview] [data-ask]").textContent()), "the ask is not in the preview");
      assert(await a.locator("[data-preview] .prop-team > div").count() === 2, "team not in the preview");
      assert(/^Prepared by TicketRoom/.test((await a.locator("[data-preview] .prop-meta").textContent()).trim()) && !/Admin/.test(await a.locator("[data-preview]").textContent()), "preview names a staff account");
      await a.selectOption("#pp-segment", "festival");
      assert(await a.locator("[data-bens-field]").isVisible() && await a.locator("[data-aud-hint]").isHidden(), "benefits not back for a festival");
      assert(await a.locator("[data-preview] .prop-benefit").count() >= 2, "festival preview has no benefits");
      if (SHOTS) { await a.selectOption("#pp-segment", "funder"); await a.screenshot({ path: path.join(SHOTS, "proposals-editor-funder.png"), fullPage: true }); }
      await a.goto(`${BASE}/admin#/proposals`);
      await a.waitForSelector(".pp-table", { timeout: 15000 });
      assert(/Funder or investor/.test(await a.locator(".pp-table").textContent()), "the list does not say who a proposal is for");
      assert(a.errors.length === 0, "admin console errors: " + a.errors.join(" | "));

      // The funder's page, on a computer.
      const c = await ctxFor(null);
      await c.goto(`${BASE}/proposal?r=${fundLink.ref}&k=${encodeURIComponent(fundLink.k)}`);
      await c.waitForSelector(".prop-grid", { timeout: 15000 });
      await dismissCookies(c);
      assert(/Funding proposal for Ubuntu Growth Fund/.test(await c.locator(".prop-hero").textContent()), "hero");
      assert(/R2\.5 million/.test(await c.locator("[data-ask]").textContent()) && await c.locator("[data-ask] li").count() === 2, "the ask");
      assert(await c.locator(".prop-team > div").count() === 2 && /Ayanda Dube/.test(await c.locator(".prop-team").textContent()), "team");
      assert(/How TicketRoom makes money/.test(await c.locator("main").textContent()), "how TicketRoom makes money");
      assert(await c.locator('a[href^="tel:"]').count() === 1 && await c.locator('a[href^="mailto:"]').count() === 1, "contact buttons");
      assert(await c.locator('main .prop a[href="/sell"]').count() === 0, "an organiser sign-up button on a funder's page");
      const text = await c.locator("main").innerText();
      assert(!/[—!]/.test(text) && !/\{org\}/.test(text), "an em dash, exclamation mark or placeholder on the page");
      assert(await c.title() === "Funding proposal for Ubuntu Growth Fund", "title " + await c.title());
      assert(/^Prepared by TicketRoom/.test((await c.locator(".prop-meta").textContent()).trim()) && !/Sam Support|Admin/.test(await c.locator("main").textContent()), "funder page names a staff account");
      if (SHOTS) await c.screenshot({ path: path.join(SHOTS, "proposal-funder.png"), fullPage: true });
      await c.emulateMedia({ colorScheme: "dark" });
      if (SHOTS) await c.screenshot({ path: path.join(SHOTS, "proposal-funder-dark.png"), fullPage: true });
      assert(c.errors.length === 0, "funder page console errors: " + c.errors.join(" | "));

      // The partner answers "Not now" on a phone.
      const o = await ctxFor(null, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      await o.goto(`${BASE}/proposal?r=${partnerLink.ref}&k=${encodeURIComponent(partnerLink.k)}`);
      await o.waitForSelector("[data-answer]", { timeout: 15000 });
      await dismissCookies(o);
      assert(/What we offer/.test(await o.locator("main").textContent()) && /What we ask/.test(await o.locator("main").textContent()), "offer and ask");
      assert(await noSideways(o), "the partner page scrolls sideways on a phone");
      if (SHOTS) await o.screenshot({ path: path.join(SHOTS, "proposal-partner-phone.png"), fullPage: true });
      await o.locator('[data-answer-btn="not_now"]').click();
      await o.waitForFunction(() => /You said not now/.test(document.querySelector("[data-answer]")?.textContent || ""), null, { timeout: 10000 });
      assert(one("SELECT status FROM proposals WHERE ref = ?", [partnerLink.ref]).status === "declined", "Not now was not saved");
      assert(o.errors.length === 0, "phone console errors: " + o.errors.join(" | "));
    } finally { await browser.close(); await admin.call("PUT", "/api/admin/settings/documents", docsBefore); }
  });
}

main().catch((e) => { failures++; console.log("FAIL  setup  " + e.stack); }).finally(() => {
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
});
