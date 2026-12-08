// Social posts in the admin portal, SO1-SO4:
//   SO1 the event's details for posts: the link, the lowest price on sale,
//       free and sold-out events; staff only
//   SO2 the page draws the three posts and each downloads as a PNG at its
//       full size (1080 × 1350, 1080 × 1920, 1080 × 1080), with no errors
//   SO3 the caption has the title, the link and no long dashes
//   SO4 TicketRoom's own posters: every template draws, the four sizes
//       download (1080 × 1350, 1080 × 1920, 1080 × 1080, A4 2480 × 3508),
//       the link follows the choice, and no prices, long dashes or "!"
//
//   node tests/social.js <dir from serve.sh> [port]
const path = require("path");
const { Client, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: social.js <dir from serve.sh> [port]"); process.exit(2); }
const BASE = `http://localhost:${process.argv[3] || 8787}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const js = (v) => JSON.stringify(v);
// Width and height from a PNG's header.
const pngSize = (buf) => [buf.readUInt32BE(16), buf.readUInt32BE(20)];

(async () => {
  const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, process.env.TR_TEST_ADMIN_PASSWORD);
  let page;

  await test("SO1 event details for posts: link, lowest price, free; staff only", async () => {
    const paid = await admin.call("GET", `/api/admin/events/${SEED.events.paid.id}/social`);
    assert(paid.url.endsWith(`/events/${SEED.events.paid.slug}`) && paid.free === false && paid.priceFromCents > 0 && paid.event.title, js(paid));
    const free = await admin.call("GET", `/api/admin/events/${SEED.events.free.id}/social`);
    assert(free.free === true && free.priceFromCents === null, js(free));
    const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
    let refused = false; try { await org.call("GET", `/api/admin/events/${SEED.events.paid.id}/social`); } catch { refused = true; }
    assert(refused, "an organiser reached the admin route");
  });

  const { chromium } = require("playwright");
  const b = await chromium.launch({ executablePath: CHROME });
  try {
    await test("SO2 three posts draw and download as full-size PNGs, no errors", async () => {
      const ctx = await b.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
      await ctx.addCookies(Object.entries(admin.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
      await page.goto(`${BASE}/admin#/social`);
      await page.waitForSelector(`a[href="#/social/${SEED.events.paid.id}"]`, { timeout: 15000 });
      await page.click(`a[href="#/social/${SEED.events.paid.id}"]`);
      await page.waitForSelector("[data-dl=story]", { timeout: 15000 });
      const want = { feed: [1080, 1350], story: [1080, 1920], square: [1080, 1080] };
      for (const [k, size] of Object.entries(want)) {
        const [dl] = await Promise.all([page.waitForEvent("download"), page.click(`[data-dl=${k}]`)]);
        assert(dl.suggestedFilename() === `ticketroom-${SEED.events.paid.slug}-${k}.png`, dl.suggestedFilename());
        const buf = require("fs").readFileSync(await dl.path());
        assert(js(pngSize(buf)) === js(size) && buf.length > 50000, `${k}: ${js(pngSize(buf))}, ${buf.length} bytes`);
      }
      // Changing the label redraws without errors.
      await page.selectOption("#sp-tag", "Last tickets");
      await page.waitForTimeout(300);
      assert(!errors.length, errors.join(" | "));
    });

    await test("SO3 the caption has the title and link, and no long dashes", async () => {
      const text = await page.inputValue("#sp-caption");
      assert(text.includes(SEED.events.paid.title || "") && text.includes(`/events/${SEED.events.paid.slug}`) && !/[–—]/.test(text), text);
    });

    await test("SO4 TicketRoom posters: templates, four sizes, link, clean words", async () => {
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
      await page.goto(`${BASE}/admin#/social`);
      await page.click('a[href="#/social/ticketroom"]');
      await page.waitForSelector(".brand-pick[data-t=sell]", { timeout: 15000 });
      const picks = await page.$$eval(".brand-pick", (els) => els.map((e) => e.dataset.t));
      assert(picks.length >= 5, js(picks));
      const clean = (t, where) => assert(!/[–—!]|R\s?\d/.test(t), `${where}: ${t}`);
      for (const t of picks) {
        await page.click(`.brand-pick[data-t=${t}]`);
        await page.waitForFunction((k) => document.querySelector(`.brand-pick[data-t=${k}]`).getAttribute("aria-checked") === "true", t);
        await page.waitForTimeout(150);
        const cap = await page.inputValue("#bp-caption");
        clean(cap, t);
        clean([await page.inputValue("#bp-tag"), await page.inputValue("#bp-title"), await page.inputValue("#bp-sub"), await page.inputValue("#bp-list")].join(" "), t);
        // Each preview has drawn something (not a blank canvas).
        const drawn = await page.$$eval("[data-fmt] canvas", (cs) => cs.map((c) => c.width > 0 && c.toDataURL().length > 20000));
        assert(drawn.length === 4 && drawn.every(Boolean), `${t}: ${js(drawn)}`);
      }
      // The organiser template links to the selling page; downloads come out at full size.
      await page.click(".brand-pick[data-t=sell]");
      await page.waitForTimeout(200);
      assert(await page.inputValue("#bp-link") === "/sell" && (await page.inputValue("#bp-caption")).includes("/sell"), "sell link");
      const want = { feed: [1080, 1350], story: [1080, 1920], square: [1080, 1080], a4: [2480, 3508] };
      for (const [k, size] of Object.entries(want)) {
        const [dl] = await Promise.all([page.waitForEvent("download"), page.click(`[data-dl=${k}]`)]);
        assert(dl.suggestedFilename() === `ticketroom-sell-${k}.png`, dl.suggestedFilename());
        const buf = require("fs").readFileSync(await dl.path());
        assert(js(pngSize(buf)) === js(size) && buf.length > 50000, `${k}: ${js(pngSize(buf))}, ${buf.length} bytes`);
      }
      // Editing the words redraws; the caption follows.
      await page.fill("#bp-title", "Book your Friday night");
      await page.selectOption("#bp-link", "/");
      await page.waitForTimeout(300);
      const cap = await page.inputValue("#bp-caption");
      assert(cap.startsWith("Book your Friday night") && !cap.includes("/sell"), cap);
      assert(!errors.length, errors.join(" | "));
    });
  } finally { await b.close(); }

  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures) process.exit(1);
  console.log("All social post tests passed.");
})().catch((e) => { console.error(e); process.exit(1); });
