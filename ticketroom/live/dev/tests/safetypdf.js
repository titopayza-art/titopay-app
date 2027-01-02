// Event safety tips PDF (GET /api/public/safety-tips.pdf; lib/safetypdf.php), SP1-SP3:
//   SP1 the file: a PDF download named TicketRoom-event-safety-tips.pdf, three A4 pages (the
//       six steps on page 1, then all the tips), the emergency numbers, every step and every
//       tip on the Event Safety page word for word, the company line when one is set, no em
//       dashes or exclamation marks
//   SP2 the page: a Download PDF button that downloads it, easy to press on a phone with no
//       sideways scroll, in light and night mode; each emergency card reads top to bottom
//   SP3 organiser portal, Event safety tips: in the menu, the six steps as numbered circles in
//       order with their icons and the path, Download PDF and Copy link work, on a phone the
//       circles alternate left and right with the words inside them, night mode too
//
//   node tests/safetypdf.js <dir from serve.sh> [port]
const path = require("path");
const fs = require("fs");
const zlib = require("zlib");
const { Client, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = Number(process.argv[3] || 8787);
const BASE = `http://localhost:${PORT}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = JSON.parse(fs.readFileSync(path.join(DIR, "seed.json"), "utf8"));
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const URL = "/api/public/safety-tips.pdf";
const NAME = "TicketRoom-event-safety-tips.pdf";
let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
// The same text whatever the quotes and spacing.
const norm = (s) => String(s).replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\s+/g, " ").trim();

// The words in a PDF made by lib/ticketpdf.php: each page's stream inflated, then the
// (text) Tj strings in order.
function pdfText(buf) {
  const raw = buf.toString("latin1");
  const out = [];
  const re = /\/Length (\d+)( \/Filter \/FlateDecode)? >>\nstream\n/g;
  let m;
  while ((m = re.exec(raw))) {
    const start = m.index + m[0].length, data = buf.subarray(start, start + Number(m[1]));
    const body = (m[2] ? zlib.inflateSync(data) : data).toString("latin1");
    for (const t of body.matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)) out.push(t[1].replace(/\\([\\()])/g, "$1"));
  }
  return norm(out.join(" ").replace(/\xB7/g, "\u00B7"));
}
function pdfInfo(buf) {
  const t = buf.toString("latin1");
  const box = (t.match(/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/) || []).slice(1).map(Number);
  return { pages: (t.match(/\/Type\s*\/Page(?![a-z])/g) || []).length, w: Math.round(box[0] || 0), h: Math.round(box[1] || 0) };
}

async function main() {
  const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, process.env.TR_TEST_ADMIN_PASSWORD);
  const legalBefore = (await admin.call("GET", "/api/admin/settings")).settings.legal;
  let chromium; try { ({ chromium } = require("playwright")); } catch { throw new Error("playwright is not installed"); }
  const browser = await chromium.launch({ executablePath: CHROME });
  const steps = (await (await fetch(BASE + "/api/public/safety-steps")).json()).steps;
  const stepText = (st) => norm(st.parts.map(([t]) => t).join(""));
  async function open(url, opts = {}, who = null) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true, ...opts });
    if (who) await ctx.addCookies(Object.entries(who.cookies).map(([name, value]) => ({ name, value, url: BASE })));
    await ctx.addInitScript(() => { try { localStorage.setItem("tr_consent", JSON.stringify({ v: 1, at: new Date().toISOString(), functional: false, analytics: false })); } catch {} });
    await ctx.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
    const page = await ctx.newPage();
    page.errors = [];
    page.on("pageerror", (e) => page.errors.push(e.message));
    page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
    await page.goto(BASE + url);
    return page;
  }
  try {
    await test("SP1 a three-page A4 PDF: the six steps, the numbers and every tip on the page", async () => {
      await admin.call("PUT", "/api/admin/settings/legal", { ...legalBefore, companyLine: "A TitoPay Company" });
      const r = await fetch(BASE + URL);
      assert(r.status === 200, "status " + r.status);
      assert(r.headers.get("content-type") === "application/pdf", "type " + r.headers.get("content-type"));
      assert(r.headers.get("content-disposition") === `attachment; filename="${NAME}"`, "disposition " + r.headers.get("content-disposition"));
      const buf = Buffer.from(await r.arrayBuffer());
      assert(buf.subarray(0, 5).toString() === "%PDF-", "not a PDF");
      const info = pdfInfo(buf);
      assert(info.pages === 3 && info.w === 595 && info.h === 842, "pages " + JSON.stringify(info));
      const text = pdfText(buf);
      assert(text.includes(`\u00A9 ${new Date().getFullYear()} ${legalBefore.entityName}`), "no copyright line in the PDF");
      for (const s of ["Have a good night.", "Get home safe.", "112", "10111", "10177", "ER24 \u00B7 084 124", "Netcare 911 \u00B7 082 911", "Speak up early", "Page 1 of 3", "Page 3 of 3", legalBefore.entityName, "A TITOPAY COMPANY"])
        assert(text.includes(s), "missing: " + s);
      assert(!/[\u2014!]/.test(text), "an em dash or exclamation mark in the PDF");
      assert(steps.length === 6, "steps " + steps.length);
      ["01", "02", "03", "04", "05", "06"].forEach((n) => assert(text.includes(n), "step number " + n));
      const lostSteps = steps.map(stepText).filter((t) => !text.includes(t));
      assert(!lostSteps.length, "a step missing from page 1: " + lostSteps[0]);

      // Word for word the tips on the page, so the two never drift apart.
      const P = await open("/safety");
      await P.waitForSelector(".safety-list li", { timeout: 20000 });
      const tips = await P.$$eval(".safety-list li, .safety-alcohol > p.mb-0:not(.tiny), [aria-labelledby=street-smart-heading] .card.flat p", (els) => els.map((e) => e.textContent));
      assert(tips.length >= 21, "tips found on the page: " + tips.length);
      const missing = tips.map(norm).filter((t) => !text.includes(t));
      assert(!missing.length, `${missing.length} tip(s) on the page but not in the PDF, first: ${missing[0]}`);
      await P.context().close();

      await admin.call("PUT", "/api/admin/settings/legal", { ...legalBefore, companyLine: "" });
      const plain = pdfText(Buffer.from(await (await fetch(BASE + URL)).arrayBuffer()));
      assert(!plain.includes("TITOPAY"), "company line shown after it was cleared");
    });

    await test("SP2 the Download PDF button downloads it; fine on a phone in night mode", async () => {
      const P = await open("/safety");
      const btn = P.locator("[data-safety-pdf]");
      await btn.waitFor({ timeout: 20000 });
      assert(await btn.getAttribute("href") === URL && await btn.getAttribute("download") === NAME, "button link");
      const [dl] = await Promise.all([P.waitForEvent("download", { timeout: 15000 }), btn.click()]);
      assert(dl.suggestedFilename() === NAME, "file name " + dl.suggestedFilename());
      const saved = await dl.path();
      assert(saved && pdfInfo(fs.readFileSync(saved)).pages === 3, "downloaded file is not the safety tips PDF");
      assert(!P.errors.length, "page errors: " + P.errors.join(" | "));
      await P.context().close();

      for (const scheme of ["light", "dark"]) {
        const M = await open("/safety", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: scheme });
        const b = M.locator("[data-safety-pdf]");
        await b.waitFor({ timeout: 20000 });
        const box = await b.boundingBox();
        assert(box && box.height >= 40 && box.width >= 44, `${scheme}: button ${JSON.stringify(box)}`);
        const wide = await M.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert(wide <= 1, `${scheme}: sideways scroll ${wide}`);
        const stacked = await M.$$eval(".emergency-contact", (cards) => cards.every((card) => [...card.children].every((el, i, all) => i === 0 || el.getBoundingClientRect().top >= all[i - 1].getBoundingClientRect().bottom - 1)));
        assert(stacked, `${scheme}: an emergency card runs its label, number and button together`);
        const c = await b.evaluate((el) => { const s = getComputedStyle(el); return [s.color, s.borderColor]; });
        assert(c[0] !== "rgba(0, 0, 0, 0)", `${scheme}: invisible text`);
        if (process.env.TR_SHOTS) await M.screenshot({ path: path.join(process.env.TR_SHOTS, `safety-${scheme}-phone.png`) });
        assert(!M.errors.length, `${scheme}: page errors: ` + M.errors.join(" | "));
        await M.context().close();
      }
    });

    await test("SP3 organiser portal: the six steps as circles, Download PDF and Copy link", async () => {
      const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
      const O = await open("/organisers#/", { permissions: ["clipboard-read", "clipboard-write"] }, org);
      await O.waitForSelector('#sidenav a[href="#/safety"]', { timeout: 20000 });
      await O.click('#sidenav a[href="#/safety"]');
      await O.waitForSelector(".sf-circle", { timeout: 20000 });
      assert(await O.$eval(".page-head h1", (e) => e.textContent.trim()) === "Event safety tips", "page title");
      const shown = await O.$$eval(".sf-step", (els) => els.map((e) => [e.querySelector(".sf-n").textContent, e.querySelector("p").textContent, !!e.querySelector(".sf-badge svg path, .sf-badge svg circle")]));
      assert(shown.length === 6, "circles " + shown.length);
      shown.forEach(([n, t, ico], i) => {
        assert(n === String(i + 1).padStart(2, "0"), "number " + n);
        assert(norm(t) === stepText(steps[i]), `step ${i + 1}: ${t}`);
        assert(ico, `step ${i + 1}: no icon`);
      });
      assert(await O.$$eval(".sf-circle b", (x) => x.length) >= 6, "no highlighted words");
      // TicketRoom's: the logo and wordmark on top, the copyright line underneath.
      assert(await O.$eval(".sf-brand", (e) => !!e.querySelector('img[src="/assets/logo-mark.svg"]') && /TICKETROOM/.test(e.querySelector(".wordmark").textContent)), "no TicketRoom header");
      const own = await O.$eval("[data-sf-own]", (e) => e.textContent);
      assert(own === `\u00A9 ${new Date().getFullYear()} ${legalBefore.entityName}`, "copyright line: " + own);
      assert(/^M[\d.]+ [\d.]+( C[\d. -]+){5}$/.test(await O.$eval(".sf-path path", (e) => e.getAttribute("d"))), "the path is not drawn through the six circles");
      assert(await O.$$eval('.sf-sos a[href^="tel:"]', (x) => x.map((a) => a.getAttribute("href")).join()) === "tel:112,tel:10111,tel:10177", "emergency numbers");
      const btn = O.locator("[data-safety-pdf]");
      assert(await btn.getAttribute("href") === URL && await btn.getAttribute("download") === NAME, "PDF button");
      const [dl] = await Promise.all([O.waitForEvent("download", { timeout: 15000 }), btn.click()]);
      assert(dl.suggestedFilename() === NAME && pdfInfo(fs.readFileSync(await dl.path())).pages === 3, "download");
      await O.click("[data-copy-safety]");
      await O.waitForFunction(() => [...document.querySelectorAll(".toast")].some((t) => /Link copied/.test(t.textContent)), null, { timeout: 5000 });
      assert(await O.evaluate(() => navigator.clipboard.readText()) === BASE + "/safety", "copied link");
      if (process.env.TR_SHOTS) await O.screenshot({ path: path.join(process.env.TR_SHOTS, "organiser-safety.png"), fullPage: true });
      assert(!O.errors.length, "page errors: " + O.errors.join(" | "));
      await O.context().close();

      for (const scheme of ["light", "dark"]) {
        const M = await open("/organisers#/safety", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: scheme }, org);
        await M.waitForSelector(".sf-circle", { timeout: 20000 });
        await M.waitForTimeout(300);
        const wide = await M.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert(wide <= 1, `${scheme}: sideways scroll ${wide}`);
        const lay = await M.$$eval(".sf-circle", (cs) => cs.map((c) => { const r = c.getBoundingClientRect(), p = c.querySelector("p").getBoundingClientRect(), mid = r.left + r.width / 2;
          return { mid, fits: p.top >= r.top && p.bottom <= r.bottom && p.left >= r.left && p.right <= r.right }; }));
        lay.forEach((l, i) => assert(l.fits, `${scheme}: words spill out of circle ${i + 1}`));
        for (let i = 1; i < lay.length; i++) assert(i % 2 ? lay[i].mid > lay[i - 1].mid + 40 : lay[i].mid < lay[i - 1].mid - 40, `${scheme}: circles do not alternate at ${i + 1}`);
        if (process.env.TR_SHOTS) await M.screenshot({ path: path.join(process.env.TR_SHOTS, `organiser-safety-${scheme}-phone.png`), fullPage: true });
        assert(!M.errors.length, `${scheme}: page errors: ` + M.errors.join(" | "));
        await M.context().close();
      }
    });
  } finally {
    await browser.close();
    await admin.call("PUT", "/api/admin/settings/legal", legalBefore).catch(() => {});
  }
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
