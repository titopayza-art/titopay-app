// Event safety tips PDF (GET /api/public/safety-tips.pdf; lib/safetypdf.php), SP1-SP2:
//   SP1 the file: a PDF download named TicketRoom-event-safety-tips.pdf, two A4 pages, the
//       emergency numbers, every tip on the Event Safety page word for word, the company line
//       when one is set, no em dashes or exclamation marks
//   SP2 the page: a Download PDF button that downloads it, easy to press on a phone with no
//       sideways scroll, in light and night mode; each emergency card reads top to bottom
//
//   node tests/safetypdf.js <dir from serve.sh> [port]
const path = require("path");
const zlib = require("zlib");
const { Client, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = Number(process.argv[3] || 8787);
const BASE = `http://localhost:${PORT}`;
const DATA = path.join(DIR, "ticketroom-data");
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
  async function open(url, opts = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true, ...opts });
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
    await test("SP1 a two-page A4 PDF with the numbers and every tip on the page", async () => {
      await admin.call("PUT", "/api/admin/settings/legal", { ...legalBefore, companyLine: "A TitoPay Company" });
      const r = await fetch(BASE + URL);
      assert(r.status === 200, "status " + r.status);
      assert(r.headers.get("content-type") === "application/pdf", "type " + r.headers.get("content-type"));
      assert(r.headers.get("content-disposition") === `attachment; filename="${NAME}"`, "disposition " + r.headers.get("content-disposition"));
      const buf = Buffer.from(await r.arrayBuffer());
      assert(buf.subarray(0, 5).toString() === "%PDF-", "not a PDF");
      const info = pdfInfo(buf);
      assert(info.pages === 2 && info.w === 595 && info.h === 842, "pages " + JSON.stringify(info));
      const text = pdfText(buf);
      for (const s of ["Have a good night.", "Get home safe.", "112", "10111", "10177", "ER24 \u00B7 084 124", "Netcare 911 \u00B7 082 911", "Speak up early", "Page 1 of 2", "Page 2 of 2", legalBefore.entityName, "A TITOPAY COMPANY"])
        assert(text.includes(s), "missing: " + s);
      assert(!/[\u2014!]/.test(text), "an em dash or exclamation mark in the PDF");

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
      assert(saved && pdfInfo(require("fs").readFileSync(saved)).pages === 2, "downloaded file is not the two-page PDF");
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
  } finally {
    await browser.close();
    await admin.call("PUT", "/api/admin/settings/legal", legalBefore).catch(() => {});
  }
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
