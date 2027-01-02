// Print-ready poster PDFs (assets/printpdf.js) in the organiser Poster templates and the
// admin TicketRoom posters, PR1-PR3:
//   PR1 organiser: the print box shows for the print size only; an A3 PDF is one page of
//       297 x 420 mm with the poster at 2923 x 4134 pixels; the print shop version is
//       A4 with 3 mm bleed, a TrimBox at the paper size and crop marks; each PDF opens
//       in a PDF reader (pdfinfo) and shows the poster when drawn (pdftoppm)
//   PR2 admin TicketRoom posters: A5 and A2 PDFs at their paper sizes (A2 at 3307 x 4677)
//   PR3 on a phone the print controls fit without sideways scrolling and are easy to press
//
//   node tests/printposters.js <dir from serve.sh> [port]
const path = require("path");
const fs = require("fs");
const { execFileSync } = require("child_process");
const { Client, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = Number(process.argv[3] || 8787);
const BASE = `http://localhost:${PORT}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = JSON.parse(fs.readFileSync(path.join(DIR, "seed.json"), "utf8"));
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const stamp = Date.now().toString(36);
const mm = (pt) => Math.round((pt * 25.4) / 72 * 10) / 10;

// What a PDF reader sees: page boxes in mm, the picture's pixels, and whether it draws.
function checkPdf(file) {
  const info = execFileSync("pdfinfo", ["-box", file], { encoding: "utf8" });
  const boxOf = (name) => { const m = info.match(new RegExp(`${name}:\\s+([\\d.]+)\\s+([\\d.]+)\\s+([\\d.]+)\\s+([\\d.]+)`)); return m ? [m[3] - m[1], m[4] - m[2]].map(mm) : null; };
  const raw = fs.readFileSync(file).toString("latin1");
  const img = raw.match(/\/Width (\d+) \/Height (\d+)/);
  const png = `${file}.png`;
  execFileSync("pdftoppm", ["-r", "12", "-png", "-singlefile", file, file], { stdio: "ignore" });
  const drawn = fs.existsSync(png) && fs.statSync(png).size > 500;
  return { pages: Number((info.match(/Pages:\s+(\d+)/) || [])[1]), media: boxOf("MediaBox"), trim: boxOf("TrimBox"), bleed: boxOf("BleedBox"),
    img: img ? [Number(img[1]), Number(img[2])] : null, marks: (raw.match(/ l S\n/g) || []).length, drawn };
}
const near = (a, b) => a && Math.abs(a[0] - b[0]) <= 0.6 && Math.abs(a[1] - b[1]) <= 0.6;

async function main() {
  const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, process.env.TR_TEST_ADMIN_PASSWORD);
  let chromium; try { ({ chromium } = require("playwright")); } catch { throw new Error("playwright is not installed"); }
  const browser = await chromium.launch({ executablePath: CHROME });
  const outside = [];
  async function open(who, url, opts = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true, ...opts });
    await ctx.addInitScript(() => { try { localStorage.setItem("tr_consent", JSON.stringify({ v: 1, at: new Date().toISOString(), functional: false, analytics: false })); } catch {} });
    await ctx.addCookies(Object.entries(who.cookies).map(([name, value]) => ({ name, value, url: BASE })));
    await ctx.route(/^https?:\/\/(?!localhost)/, (r) => { outside.push(r.request().url()); return r.abort(); });
    const page = await ctx.newPage();
    page.errors = [];
    page.on("pageerror", (e) => page.errors.push(e.message));
    page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
    await page.goto(BASE + url);
    return page;
  }
  const files = [];
  async function pdfFrom(page, name) {
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 90000 }), page.click("[data-pdf]")]);
    const file = path.join(DIR, `print-${stamp}-${name}.pdf`);
    await dl.saveAs(file); files.push(file, `${file}.png`);
    return { file, suggested: dl.suggestedFilename() };
  }
  try {
    await test("PR1 organiser posters: A3 PDF, print shop A4 with bleed and crop marks, print box only for print", async () => {
      const P = await open(org, `/organisers#/posters/${SEED.events.paid.id}`);
      await P.waitForSelector("[data-pdf]", { timeout: 20000 });
      assert(await P.isVisible("[data-print-box]"), "print box hidden for the print size");
      await P.selectOption("[data-paper]", "a3");
      const a3 = await pdfFrom(P, "org-a3");
      assert(/-a3\.pdf$/.test(a3.suggested), "file name " + a3.suggested);
      const r = checkPdf(a3.file);
      assert(r.pages === 1 && near(r.media, [297, 420]) && near(r.trim, [297, 420]), "A3 " + JSON.stringify(r));
      assert(r.img && r.img[0] === 2923 && Math.abs(r.img[1] - 4134) <= 8, "A3 pixels " + JSON.stringify(r.img));
      assert(r.drawn && r.marks === 0, "A3 drawn/marks " + JSON.stringify(r));

      await P.selectOption("[data-paper]", "a4");
      await P.check("[data-bleed]");
      const shop = await pdfFrom(P, "org-a4-shop");
      assert(/-a4-print-shop\.pdf$/.test(shop.suggested), "file name " + shop.suggested);
      const s = checkPdf(shop.file);
      assert(near(s.trim, [210, 297]) && near(s.bleed, [216, 303]) && near(s.media, [230, 317]), "print shop boxes " + JSON.stringify(s));
      assert(s.marks === 8 && s.drawn, "crop marks " + s.marks);
      assert(s.img && s.img[0] === 2480 + 2 * 35, "bleed pixels " + JSON.stringify(s.img));

      await P.click("[data-fmt='story']");
      assert(!(await P.isVisible("[data-print-box]")), "print box shown for the story size");
      assert(!P.errors.length, "page errors: " + P.errors.join(" | "));
      await P.context().close();
    });

    await test("PR2 admin TicketRoom posters: A5 and A2 PDFs at paper size", async () => {
      const P = await open(admin, "/admin#/social/ticketroom");
      await P.waitForSelector("[data-pdf]", { timeout: 20000 });
      await P.selectOption("[data-paper]", "a5");
      const a5 = checkPdf((await pdfFrom(P, "adm-a5")).file);
      assert(a5.pages === 1 && near(a5.media, [148, 210]) && a5.img && a5.img[0] === 1748 && a5.img[1] === 2480 && a5.drawn, "A5 " + JSON.stringify(a5));
      await P.selectOption("[data-paper]", "a2");
      const a2 = checkPdf((await pdfFrom(P, "adm-a2")).file);
      assert(near(a2.media, [420, 594]) && a2.img && a2.img[0] === 3307 && a2.img[1] === 4677 && a2.drawn, "A2 " + JSON.stringify(a2));
      assert(!P.errors.length, "page errors: " + P.errors.join(" | "));
      await P.context().close();
    });

    await test("PR3 phone: print controls fit and are easy to press", async () => {
      const M = await open(org, `/organisers#/posters/${SEED.events.paid.id}`, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      await M.waitForSelector("[data-pdf]", { timeout: 20000 });
      const wide = await M.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert(wide <= 1, "sideways scroll " + wide);
      const h = await M.$eval("[data-pdf]", (b) => b.getBoundingClientRect().height);
      const sel = await M.$eval("[data-paper]", (b) => b.getBoundingClientRect().height);
      assert(h >= 40 && sel >= 40, `button ${h}, select ${sel}`);
      await M.context().close();
    });
    if (outside.length) { failures++; console.log("FAIL  fetched from outside the site: " + outside.slice(0, 3).join(", ")); }
  } finally {
    await browser.close();
    for (const f of files) fs.rmSync(f, { force: true });
  }
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
