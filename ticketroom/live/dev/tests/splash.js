// The splash (assets/vt.js and tr.css .trs): the doors of the room open on the first
// page of a visit; every later page load shows the closed doors while it loads. SP1-SP4:
//   SP1 the full show once: the doorway and the TicketRoom name, hidden from screen readers;
//       it is gone within 2.5 seconds and the page underneath works
//   SP4 every later page load (a reload, another page): the quick doors at once, gone
//       within 1.5 seconds, never before the page is ready
//   SP2 a tap skips it at once
//   SP3 never on the gate scanner, never for reduced motion, never in an automated browser
//       (tests and crawlers) unless a test asks for it
//
//   node tests/splash.js <dir from serve.sh> [port]
const path = require("path");
const DIR = path.resolve(process.argv[2] || "");
const PORT = Number(process.argv[3] || 8787);
const BASE = `http://localhost:${PORT}`;
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };

async function main() {
  let chromium; try { ({ chromium } = require("playwright")); } catch { throw new Error("playwright is not installed"); }
  const browser = await chromium.launch({ executablePath: CHROME });
  // "ask": the page asks for the splash once, as a first visit would.
  async function open(url, { ask = true, ...opts } = {}) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, ...opts });
    await ctx.addInitScript((ask) => { try { localStorage.setItem("tr_consent", JSON.stringify({ v: 1, at: new Date().toISOString(), functional: false, analytics: false })); if (ask && !sessionStorage.getItem("tr_splash")) sessionStorage.setItem("tr_splash", "test"); } catch {} }, ask);
    const page = await ctx.newPage();
    page.errors = [];
    page.on("pageerror", (e) => page.errors.push(e.message));
    await page.goto(BASE + url, { waitUntil: "domcontentloaded" });
    return page;
  }
  const state = (p) => p.evaluate(() => ({ splash: !!document.querySelector(".trs"), cover: document.documentElement.classList.contains("tr-splash") }));
  try {
    await test("SP1 the full show once, gone within 2.5 s, the page works after", async () => {
      const P = await open("/");
      await P.waitForSelector(".trs", { timeout: 3000 });
      const info = await P.evaluate(() => { const s = document.querySelector(".trs"); return { hidden: s.getAttribute("aria-hidden"), word: s.querySelector(".trs-word").textContent, door: !!s.querySelector(".trs-door .trs-leaf.l") && !!s.querySelector(".trs-mark") }; });
      assert(info.hidden === "true" && info.word === "TICKETROOM" && info.door, "splash parts: " + JSON.stringify(info));
      const t0 = Date.now();
      await P.waitForFunction(() => !document.querySelector(".trs") && !document.documentElement.classList.contains("tr-splash"), null, { timeout: 2500 });
      assert(Date.now() - t0 < 2500, "too slow");
      await P.locator(".site-header a.brand").first().click({ timeout: 3000 });
      assert(!P.errors.length, P.errors.join(" | "));
      await P.context().close();
    });
    await test("SP4 every later page load: the quick doors at once, gone within 1.5 s, only once the page is ready", async () => {
      const P = await open("/");
      await P.waitForFunction(() => !document.querySelector(".trs"), null, { timeout: 4000 });
      for (const go of [() => P.reload({ waitUntil: "commit" }), () => P.goto(BASE + "/organisers", { waitUntil: "commit" })]) {
        await go();
        await P.waitForSelector(".trs.quick", { timeout: 3000 });
        // While the doors are closed the page is still loading or has only just finished.
        const early = await P.evaluate(() => ({ closed: !document.querySelector(".trs.out"), cover: document.documentElement.classList.contains("tr-splash") }));
        assert(early.cover, "the quick doors do not cover the page: " + JSON.stringify(early));
        const t0 = Date.now();
        await P.waitForFunction(() => !document.querySelector(".trs") && !document.documentElement.classList.contains("tr-splash"), null, { timeout: 3000 });
        assert(Date.now() - t0 < 1500, `the quick doors took ${Date.now() - t0} ms`);
        assert(!(await P.evaluate(() => document.documentElement.classList.contains("booting"))), "the doors opened onto a page still loading");
        assert(await P.evaluate(() => !!document.querySelector("#main h1, #main h2")), "no page under the doors");
      }
      assert(!P.errors.length, P.errors.join(" | "));
      await P.context().close();
    });
    await test("SP2 a tap skips it at once", async () => {
      const P = await open("/organisers");
      await P.waitForSelector(".trs", { timeout: 3000 });
      await P.mouse.click(195, 420);
      await P.waitForFunction(() => !document.querySelector(".trs"), null, { timeout: 1200 });
      assert(!(await state(P)).cover, "the cover stayed after the tap");
      await P.context().close();
    });
    await test("SP3 not on the scanner, for reduced motion, or in an automated browser by default", async () => {
      for (const [url, opts, why] of [["/scan", {}, "scanner"], ["/", { reducedMotion: "reduce" }, "reduced motion"], ["/", { ask: false }, "automated browser"]]) {
        const P = await open(url, opts);
        await P.waitForTimeout(500);
        const s = await state(P);
        assert(!s.splash && !s.cover, `shown for ${why}: ` + JSON.stringify(s));
        await P.context().close();
      }
    });
  } finally { await browser.close(); }
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
