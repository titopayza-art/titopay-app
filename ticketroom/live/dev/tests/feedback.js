// Feedback and problem reports with a screenshot, FB1-FB5:
//   FB1 a guest sends a problem with a screenshot and an email; the page is kept without its
//       query or keys; the screenshot is stored privately (not under the public media path)
//   FB2 a signed-in customer's report carries their account and email; too short, an unknown
//       kind, a picture that is not an image, a made-up screenshot id and the bot trap are refused
//   FB3 staff see the list with a new count, open the screenshot, mark done and reopen;
//       customers and guests cannot read the list or screenshots
//   FB4 screenshots sent but never used are removed after a day
//   FB5 the footer link opens the form on a phone, a picture is added, made smaller and sent;
//       the thank-you shows the reference (light and dark, no page errors)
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
  let guestRef = "", guestShot = "";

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

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
