// Feedback and problem reports with a screenshot, FB1-FB5:
//   FB1 a guest sends a problem with a screenshot and an email; the page is kept without its
//       query or keys; the screenshot is stored privately (not under the public media path)
//   FB2 a signed-in customer's report carries their account and email; too short, an unknown
//       kind, a picture that is not an image, a made-up screenshot id and the bot trap are refused
//   FB3 staff see the list with a new count, open the screenshot, mark done and reopen;
//       customers and guests cannot read the list or screenshots
//   FB4 screenshots sent but never used are removed after a day
//   FB5 the footer link opens the form on a phone, a picture is added, made smaller and sent;
//       the thank-you shows the reference and the private reply link (light and dark)
//   FB6 reply links: staff ask for more detail and get a link; the person reads the question and
//       replies (with a screenshot) without email; wrong, other-report and expired keys refused;
//       a report waiting for an answer leaves the new count; only staff can ask
//   FB7 the summary without AI (themes, pages, devices, repeats, this week) and Copilot's
//       feedback_summary tool read the same figures, with emails and numbers removed
//   FB8 on a phone, the reply link shows the question and takes a reply; the admin cards show the
//       conversation (screenshots)
//
//   node tests/feedback.js <dir from serve.sh> [port]
const path = require("path");
const fs = require("fs");
const { Client, sql, ADMIN_EMAIL } = require("../lib");
const { chromium } = require("playwright");

const DIR = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: feedback.js <dir from serve.sh> [port]"); process.exit(2); }
const BASE = `http://localhost:${process.argv[3] || 8787}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const ADMIN_PW = process.env.TR_TEST_ADMIN_PASSWORD;
const SHOTS = process.env.TR_SHOTS || "";
let passes = 0, failures = 0;
const resetLimits = () => sql(DATA, "DELETE FROM rate_limits WHERE key LIKE 'feedback%' OR key LIKE 'login:%' OR key LIKE 'staff-code-send:%' OR key LIKE 'staff-code-verify-ip:%'");
async function test(name, fn) { try { resetLimits(); await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const js = (v) => JSON.stringify(v);
async function status(p) { try { await p; return 200; } catch (e) { const m = /-> (\d{3})/.exec(e.message); return m ? Number(m[1]) : 0; } }
// A real 1x1 PNG.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const FB_DIR = path.join(DATA, "feedback");
const LIB = path.join(__dirname, "money-lib.php");
const ENV = { ...process.env, no_proxy: "localhost,127.0.0.1", NO_PROXY: "localhost,127.0.0.1" };
function php(code) {
  let out;
  try { out = require("child_process").execFileSync("php", ["-r", `require ${js(LIB)}; tm_boot(${js(DIR)}); ${code}`], { encoding: "utf8", env: ENV, stdio: ["ignore", "pipe", "pipe"] }); }
  catch (e) { throw new Error(`PHP failed: ${(e.stderr || "") + (e.stdout || "")}`.slice(0, 1200)); }
  const m = out.match(/@@TM@@(.*)\n?$/m);
  if (!m) throw new Error(`PHP gave no result: ${out.slice(0, 600)}`);
  return JSON.parse(m[1]);
}
const linkParts = (l) => { const m = /^\/help#fb=(FB-[A-Z0-9]{8})&k=([A-Za-z0-9_-]{32})$/.exec(l || ""); return m ? { reference: m[1], key: m[2] } : null; };
// Width and height of a JPEG, from its frame header.
function jpegSize(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let i = 2; i < b.length - 9;) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1], len = b.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xc3) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}

(async () => {
  if (!ADMIN_PW) { console.error("Set TR_TEST_ADMIN_PASSWORD."); process.exit(2); }
  let guestRef = "", guestShot = "", phoneLink = "", askLink = "";

  await test("FB1 guest report with a screenshot, page kept without keys, screenshot private", async () => {
    const g = new Client(BASE, DATA); await g.refreshCsrf();
    const up = await g.call("POST", "/api/site/feedback/uploads", PNG, 201, { "content-type": "image/png" });
    assert(/^[0-9a-f]{32}$/.test(up.screenshotId), "upload id " + js(up));
    guestShot = up.screenshotId;
    assert(fs.existsSync(path.join(FB_DIR, "p-" + guestShot)), "waiting file");
    const r = await g.call("POST", "/api/site/feedback", { kind: "problem", message: "The pay button did nothing on my phone.", email: "guest.fb@example.com",
      page: "https://ticketroom.co.za/pay/AbCdEfGhIjKlMnOpQrStUvWx?k=secret123#/step", device: "Mozilla/5.0 (iPhone) | 390x844", screenshotId: guestShot }, 201);
    assert(/^FB-[A-Z0-9]{8}$/.test(r.reference), "reference " + js(r));
    guestRef = r.reference;
    const lk = linkParts(r.followUp);
    assert(lk && lk.reference === guestRef, "follow-up link " + r.followUp);
    const th = await new Client(BASE, DATA).call("POST", "/api/site/feedback/thread", lk);
    assert(th.reference === guestRef && th.message === "The pay button did nothing on my phone." && th.hasScreenshot && !th.waiting && th.messages.length === 0, "thread " + js(th));
    const stored = sql(DATA, "SELECT token_hash FROM feedback_links WHERE feedback_id = (SELECT id FROM feedback WHERE reference = ?)", [guestRef]);
    assert(stored.length === 1 && stored[0].token_hash !== lk.key && stored[0].token_hash.length === 64, "only the hash is kept");
    const row = sql(DATA, "SELECT * FROM feedback WHERE reference = ?", [guestRef])[0];
    assert(row && row.kind === "problem" && row.email === "guest.fb@example.com" && !row.user_id && row.status === "new", "row " + js(row));
    assert(row.page === "/pay/:key#/step", "page " + row.page);
    assert(row.screenshot === guestShot && fs.existsSync(path.join(FB_DIR, guestShot)) && !fs.existsSync(path.join(FB_DIR, "p-" + guestShot)), "screenshot kept");
    const media = await fetch(`${BASE}/media/${guestShot}`);
    assert(media.status === 404, "public media path served it: " + media.status);
    // The same screenshot cannot be used twice.
    const again = await status(g.call("POST", "/api/site/feedback", { kind: "problem", message: "Second report with the same picture.", screenshotId: guestShot }));
    assert(again === 422 || again === 400, "reused screenshot " + again);
  });

  await test("FB2 signed-in report carries the account; bad input refused", async () => {
    const c = new Client(BASE, DATA); await c.login(SEED.customer.email, SEED.customer.password, "customer");
    const r = await c.call("POST", "/api/site/feedback", { kind: "idea", message: "Let me save events to a wish list.", page: "/events?cat=music" }, 201);
    const row = sql(DATA, "SELECT f.*, u.email AS uemail FROM feedback f JOIN users u ON u.id = f.user_id WHERE f.reference = ?", [r.reference])[0];
    assert(row && row.email === SEED.customer.email && row.uemail === SEED.customer.email && row.page === "/events" && row.screenshot == null, "signed-in row " + js(row));
    const g = new Client(BASE, DATA); await g.refreshCsrf();
    const codes = [
      await status(g.call("POST", "/api/site/feedback", { kind: "problem", message: "bad" })),
      await status(g.call("POST", "/api/site/feedback", { kind: "rant", message: "This is long enough." })),
      await status(g.call("POST", "/api/site/feedback", { kind: "problem", message: "This is long enough.", screenshotId: "0".repeat(32) })),
      await status(g.call("POST", "/api/site/feedback", { kind: "problem", message: "This is long enough.", fax_number: "123" })),
      await status(g.call("POST", "/api/site/feedback/uploads", Buffer.from("<?php echo 1; ?>"), undefined, { "content-type": "image/png" })),
    ];
    assert(codes[0] >= 400 && codes[1] >= 400 && codes[2] >= 400 && codes[3] >= 400 && codes[4] === 415, "refusals " + js(codes));
    const big = await status(g.call("POST", "/api/site/feedback/uploads", Buffer.concat([PNG, Buffer.alloc(2200000)]), undefined, { "content-type": "image/png" }));
    assert(big === 413, "too big " + big);
  });

  await test("FB3 staff list, screenshot, done and reopen; others refused", async () => {
    const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, ADMIN_PW);
    const { feedback } = await admin.call("GET", "/api/admin/feedback");
    const f = feedback.find((x) => x.reference === guestRef);
    assert(f && Number(f.has_screenshot) === 1 && f.status === "new" && f.page === "/pay/:key#/step", "listed " + js(f));
    assert(feedback.findIndex((x) => x.status !== "new") === -1 || feedback.findIndex((x) => x.status !== "new") > feedback.findIndex((x) => x.reference === guestRef), "new first");
    const ov = await admin.call("GET", "/api/admin/dashboard");
    assert(Number(ov.ops?.feedback_new) >= 2, "new count " + js(ov.ops?.feedback_new));
    const shot = await admin.call("GET", `/api/admin/feedback/${f.id}/screenshot`);
    assert(shot.dataUrl === "data:image/png;base64," + PNG.toString("base64"), "screenshot bytes");
    await admin.call("PATCH", `/api/admin/feedback/${f.id}`, { status: "done" });
    let row = sql(DATA, "SELECT status, done_at, done_by FROM feedback WHERE id = ?", [f.id])[0];
    assert(row.status === "done" && row.done_at && row.done_by, "done " + js(row));
    await admin.call("PATCH", `/api/admin/feedback/${f.id}`, { status: "new" });
    row = sql(DATA, "SELECT status, done_at FROM feedback WHERE id = ?", [f.id])[0];
    assert(row.status === "new" && !row.done_at, "reopened " + js(row));
    const audit = sql(DATA, "SELECT count(*) AS n FROM audit_log WHERE action = 'feedback.updated' AND entity_id = ?", [f.id])[0];
    assert(Number(audit.n) === 2, "audit " + js(audit));
    const c = new Client(BASE, DATA); await c.login(SEED.customer.email, SEED.customer.password, "customer");
    const g = new Client(BASE, DATA); await g.refreshCsrf();
    const codes = [await status(c.call("GET", "/api/admin/feedback")), await status(c.call("GET", `/api/admin/feedback/${f.id}/screenshot`)),
      await status(g.call("GET", "/api/admin/feedback")), await status(c.call("PATCH", `/api/admin/feedback/${f.id}`, { status: "done" }))];
    assert(codes.every((x) => x === 401 || x === 403), "outsiders " + js(codes));
  });

  await test("FB4 unused screenshots removed after a day", async () => {
    const g = new Client(BASE, DATA); await g.refreshCsrf();
    const up = await g.call("POST", "/api/site/feedback/uploads", PNG, 201, { "content-type": "image/png" });
    const waiting = path.join(FB_DIR, "p-" + up.screenshotId);
    const old = new Date(Date.now() - 2 * 86400e3);
    fs.utimesSync(waiting, old, old);
    await g.call("POST", "/api/site/feedback", { kind: "other", message: "A report that tidies old pictures." }, 201);
    assert(!fs.existsSync(waiting), "old waiting screenshot still there");
    assert(fs.existsSync(path.join(FB_DIR, guestShot)), "a used screenshot was removed");
  });

  await test("FB5 footer link opens the form on a phone; picture added, made smaller and sent", async () => {
    const browser = await chromium.launch(process.env.TR_CHROME ? { executablePath: process.env.TR_CHROME } : {});
    const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "fb-"));
    try {
      // A big screenshot-sized picture, drawn in the browser, so the form has something to shrink.
      for (const scheme of ["light", "dark"]) {
        const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: scheme, deviceScaleFactor: SHOTS ? 2 : 1 });
        await ctx.addInitScript(() => { try { localStorage.setItem("tr_consent", JSON.stringify({ v: 1, at: new Date().toISOString(), functional: false, analytics: false })); } catch {} });
        const p = await ctx.newPage(); const errors = [];
        p.on("pageerror", (e) => errors.push(e.message));
        await p.goto(`${BASE}/`);
        const big = path.join(tmp, `shot-${scheme}.png`);
        const b64 = await p.evaluate(() => { const c = document.createElement("canvas"); c.width = 1170; c.height = 2532; const x = c.getContext("2d");
          for (let i = 0; i < 400; i++) { x.fillStyle = `hsl(${i * 37 % 360} 70% 50%)`; x.fillRect((i * 97) % 1170, (i * 53) % 2532, 120, 90); }
          return c.toDataURL("image/png").split(",")[1]; });
        fs.writeFileSync(big, Buffer.from(b64, "base64"));
        const link = p.locator("footer [data-feedback]");
        await link.waitFor({ state: "attached", timeout: 15000 });
        await p.evaluate(() => document.querySelectorAll("footer .footer-sec").forEach((d) => { d.open = true; }));
        await link.scrollIntoViewIfNeeded(); await link.click();
        const dlg = p.locator(".fb-form");
        await dlg.waitFor({ timeout: 5000 });
        assert(await p.locator(".fb-kind").count() === 3, "kinds");
        assert(await p.locator("#fb-email").count() === 1, "email field for guests");
        await p.locator("[data-fb-file]").setInputFiles(big);
        await p.locator(".fb-thumb").waitFor({ timeout: 5000 });
        await p.locator("#fb-msg").fill(`The basket total looked wrong in ${scheme} mode.`);
        await p.locator("#fb-email").fill("phone.fb@example.com");
        if (scheme === "light" && SHOTS) await p.locator("dialog[open], .dialog, [role=dialog]").first().screenshot({ path: path.join(SHOTS, "feedback-form.png") });
        await dlg.locator("button:not([type])").click();
        const done = p.locator(".callout.good", { hasText: "Thank you" });
        await done.waitFor({ timeout: 10000 });
        const ref = /FB-[A-Z0-9]{8}/.exec(await done.innerText())?.[0];
        assert(ref, "reference shown");
        const shown = await p.locator("[data-fb-link]").inputValue();
        assert(shown.startsWith(BASE + "/help#fb=" + ref + "&k="), "reply link shown " + shown);
        phoneLink = shown;
        const row = sql(DATA, "SELECT * FROM feedback WHERE reference = ?", [ref])[0];
        assert(row && row.screenshot && row.email === "phone.fb@example.com" && row.page === "/" && /390x844/.test(row.device || ""), "phone row " + js(row));
        const kept = fs.readFileSync(path.join(FB_DIR, row.screenshot)); const dim = jpegSize(kept);
        assert(dim && Math.max(dim.w, dim.h) === 1600 && kept.length < 2097152, `not made smaller: ${js(dim)} ${kept.length} of ${fs.statSync(big).size}`);
        if (scheme === "light" && SHOTS) await p.locator("dialog[open], .dialog, [role=dialog]").first().screenshot({ path: path.join(SHOTS, "feedback-sent.png") });
        assert(!errors.length, errors.join("; "));
        await ctx.close();
      }
    } finally { await browser.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
  });

  await test("FB6 reply links: staff ask, the person replies without email; bad keys refused", async () => {
    const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, ADMIN_PW);
    const f = sql(DATA, "SELECT id FROM feedback WHERE reference = ?", [guestRef])[0];
    const before = Number((await admin.call("GET", "/api/admin/dashboard")).ops.feedback_new);
    const asked = await admin.call("POST", `/api/admin/feedback/${f.id}/ask`, { message: "Which phone were you using?" });
    const lk = linkParts(asked.link);
    assert(lk && lk.reference === guestRef, "ask link " + js(asked));
    askLink = asked.link;
    const after = Number((await admin.call("GET", "/api/admin/dashboard")).ops.feedback_new);
    assert(after === before - 1, `waiting report still counted as new: ${before} -> ${after}`);
    const g = new Client(BASE, DATA); await g.refreshCsrf();
    let th = await g.call("POST", "/api/site/feedback/thread", lk);
    assert(th.waiting && th.messages.length === 1 && th.messages[0].author === "staff" && th.messages[0].body === "Which phone were you using?", "question shown " + js(th));
    assert(!JSON.stringify(th).includes("@"), "staff identity or emails leaked: " + js(th));
    const up = await g.call("POST", "/api/site/feedback/uploads", PNG, 201, { "content-type": "image/png" });
    await g.call("POST", "/api/site/feedback/reply", { ...lk, message: "An iPhone 13 on Safari.", screenshotId: up.screenshotId }, 201);
    th = await g.call("POST", "/api/site/feedback/thread", lk);
    assert(!th.waiting && th.messages.length === 2 && th.messages[1].author === "customer" && th.messages[1].hasScreenshot, "reply kept " + js(th));
    const row = sql(DATA, "SELECT status, waiting FROM feedback WHERE id = ?", [f.id])[0];
    assert(row.status === "new" && Number(row.waiting) === 0, "back to new " + js(row));
    const list = (await admin.call("GET", "/api/admin/feedback")).feedback.find((x) => x.id === f.id);
    assert(list.messages.length === 2 && list.messages[0].staff_name && Number(list.messages[1].has_screenshot) === 1, "staff see the thread " + js(list.messages));
    const shot = await admin.call("GET", `/api/admin/feedback/messages/${list.messages[1].id}/screenshot`);
    assert(shot.dataUrl === "data:image/png;base64," + PNG.toString("base64"), "reply screenshot");
    // The first link (sent with the report) still works next to the new one.
    const first = sql(DATA, "SELECT count(*) AS n FROM feedback_links WHERE feedback_id = ?", [f.id])[0];
    assert(Number(first.n) === 2, "links " + js(first));
    const other = linkParts(phoneLink.replace(BASE, ""));
    const codes = [
      await status(g.call("POST", "/api/site/feedback/thread", { ...lk, key: lk.key.slice(0, -1) + (lk.key.endsWith("A") ? "B" : "A") })),
      await status(g.call("POST", "/api/site/feedback/thread", { reference: guestRef, key: other ? other.key : "x" })),
      await status(g.call("POST", "/api/site/feedback/reply", { ...lk, key: "nope", message: "Let me in." })),
      await status(g.call("POST", `/api/admin/feedback/${f.id}/ask`, { message: "Not staff." })),
    ];
    assert(codes[0] === 404 && codes[1] === 404 && codes[2] === 404 && (codes[3] === 401 || codes[3] === 403), "refused " + js(codes));
    sql(DATA, "UPDATE feedback_links SET expires_at = '2020-01-01T00:00:00.000Z' WHERE feedback_id = ?", [f.id]);
    const expired = await status(g.call("POST", "/api/site/feedback/thread", lk));
    assert(expired === 404, "expired link " + expired);
    const fresh = await admin.call("POST", `/api/admin/feedback/${f.id}/ask`, { message: "Thanks. Does it happen on Wi-Fi too?" });
    askLink = fresh.link;
    assert(Number(sql(DATA, "SELECT count(*) AS n FROM audit_log WHERE action = 'feedback.asked' AND entity_id = ?", [f.id])[0].n) === 2, "asks audited");
  });

  await test("FB7 summary without AI, and Copilot's tool reads the same figures (no emails or numbers)", async () => {
    const g = new Client(BASE, DATA); await g.refreshCsrf();
    await g.call("POST", "/api/site/feedback", { kind: "problem", message: "Basket total wrong again. Call me on 082 555 1234 or mail me at someone@example.com", page: "/events/x/tickets" }, 201);
    await g.call("POST", "/api/site/feedback", { kind: "problem", message: "Basket total wrong again. Call me on 082 555 1234 or mail me at someone@example.com", page: "/events/x/tickets" }, 201);
    const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, ADMIN_PW);
    const sum = await admin.call("GET", "/api/admin/feedback/summary?days=30");
    assert(sum.total >= 5 && sum.kinds.problem >= 3 && sum.kinds.idea >= 1 && sum.thisWeek >= 5 && typeof sum.lastWeek === "number", "counts " + js(sum));
    const theme = sum.themes.find((t) => t.name === "basket total");
    assert(theme && theme.count >= 3, "basket total theme " + js(sum.themes));
    assert(sum.problemPages.some((p) => p.name === "/") && sum.problemDevices.some((d) => /Chrome/.test(d.name)), "pages and devices " + js([sum.problemPages, sum.problemDevices]));
    assert(sum.repeats.length >= 1 && sum.oldestOpen && /^FB-/.test(sum.oldestOpen.reference), "repeats and oldest " + js([sum.repeats, sum.oldestOpen]));
    const cop = php(`$u = row("SELECT id FROM users WHERE email = ?", [${js(ADMIN_EMAIL)}]); $ctx = ['blocks' => [], 'refs' => [], 'used' => [], 'diag' => [], 'map' => [], 'user' => ['id' => $u['id'], 'platformRoles' => ['admin']]];
      $r = cop_t_feedback_summary(['days' => 30], $ctx); $tools = array_keys(cop_tool_defs()); tm_out(['r' => $r, 'blocks' => $ctx['blocks'], 'has' => in_array('feedback_summary', $tools, true)]);`);
    assert(cop.has && cop.r.total === sum.total && js(cop.r.themes) === js(sum.themes), "copilot figures differ " + js([cop.r.total, sum.total]));
    const text = js(cop.r.recentOpen);
    assert(cop.r.recentOpen.length >= 1 && /\[number\]/.test(text) && /\[email\]/.test(text) && !/082 555 1234|someone@example\.com/.test(text), "scrubbed " + text.slice(0, 400));
    assert(cop.blocks.some((b) => b.title === "Feedback themes"), "themes table for the admin");
  });

  await test("FB8 phone: the reply link shows the question and takes a reply; admin cards show the conversation", async () => {
    const browser = await chromium.launch(process.env.TR_CHROME ? { executablePath: process.env.TR_CHROME } : {});
    try {
      for (const scheme of ["light", "dark"]) {
        resetLimits();
        const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: scheme, deviceScaleFactor: SHOTS ? 2 : 1 });
        await ctx.addInitScript(() => { try { localStorage.setItem("tr_consent", JSON.stringify({ v: 1, at: new Date().toISOString(), functional: false, analytics: false })); } catch {} });
        const p = await ctx.newPage(); const errors = []; const urls = [];
        p.on("pageerror", (e) => errors.push(e.message));
        p.on("request", (q) => urls.push(q.url()));
        await p.goto(BASE + askLink);
        await p.locator(".fb-thread .fb-m.theirs").last().waitFor({ timeout: 15000 });
        assert(/Does it happen on Wi-Fi too\?/.test(await p.locator(".fb-thread").innerText()), "question on the page");
        // Light goes first and answers; by the dark run the question has its answer.
        assert(await p.locator(".callout.warn", { hasText: "We have a question" }).count() === (scheme === "light" ? 1 : 0), "question notice");
        const key = askLink.split("&k=")[1];
        assert(!urls.some((u) => u.includes(key)), "the key went into a URL");
        if (scheme === "light" && SHOTS) await p.screenshot({ path: path.join(SHOTS, "feedback-reply-page.png"), fullPage: true });
        await p.locator("#fb-r").fill(`Yes, on Wi-Fi too (${scheme}).`);
        await p.locator(".fb-reply button:not([type])").click();
        await p.locator(".callout.good", { hasText: "your reply is with us" }).waitFor({ timeout: 10000 });
        assert((await p.locator(".fb-thread").innerText()).includes(`Yes, on Wi-Fi too (${scheme}).`), "reply shown");
        assert(!errors.length, errors.join("; "));
        await ctx.close();
      }
      // The admin cards with the conversation and the summary.
      sql(DATA, "DELETE FROM rate_limits WHERE key LIKE 'login:%' OR key LIKE 'staff-code%'");
      const a = new Client(BASE, DATA); await a.staffLogin(ADMIN_EMAIL, ADMIN_PW);
      for (const [scheme, w] of [["light", 1280], ["dark", 1280], ["light", 390]]) {
        const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, colorScheme: scheme, deviceScaleFactor: SHOTS ? 2 : 1 });
        await ctx.addCookies(Object.entries(a.cookies).map(([name, value]) => ({ name, value, url: BASE })));
        await ctx.addInitScript(() => { try { localStorage.setItem("tr_consent", JSON.stringify({ v: 1, at: new Date().toISOString(), functional: false, analytics: false })); } catch {} });
        const p = await ctx.newPage(); const errors = [];
        p.on("pageerror", (e) => errors.push(e.message));
        await p.goto(`${BASE}/admin#/feedback`);
        await p.locator(".fb-sum").waitFor({ timeout: 15000 });
        const card = p.locator(".fb-item", { hasText: guestRef });
        assert(await card.locator(".fb-m").count() >= 4, "conversation on the card");
        const sw = await p.evaluate(() => document.documentElement.scrollWidth);
        assert(sw <= w + 1, `sideways scroll at ${w}: ${sw}`);
        const btn = card.locator("[data-ask]");
        const box = await btn.boundingBox();
        assert(box && box.x + box.width <= w, "Ask button off screen");
        if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `admin-feedback-${scheme}-${w}.png`) });
        assert(!errors.length, errors.join("; "));
        await ctx.close();
      }
    } finally { await browser.close(); }
  });

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
