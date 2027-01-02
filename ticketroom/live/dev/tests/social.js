// Social posts in the admin portal, SO1-SO5:
//   SO1 the event's details for posts: the link, the lowest price on sale,
//       free and sold-out events; staff only
//   SO2 the page draws the three posts and each downloads as a PNG at its
//       full size (1080 × 1350, 1080 × 1920, 1080 × 1080), with no errors
//   SO3 the caption has the title, the link and no long dashes
//   SO4 TicketRoom's own posters: every template draws, the four sizes
//       download (1080 × 1350, 1080 × 1920, 1080 × 1080, A4 2480 × 3508),
//       the link follows the choice, and no prices, long dashes or "!"
//   SO5 "Big and bold": light background and ink column, the big word and
//       button follow the form, the colour choice, the four sizes, the
//       organiser version links to /sell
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
        clean((await page.$$eval("#bp-form input:not([type=checkbox]):not([type=file]), #bp-form textarea", (els) => els.map((e) => e.value))).join(" "), t);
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

    await test("SO5 Big and bold: light poster, own big word, button, colours, four sizes", async () => {
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
      await page.goto(`${BASE}/admin#/social/ticketroom`);
      await page.waitForSelector(".brand-pick[data-t=bold]", { timeout: 15000 });
      await page.click(".brand-pick[data-t=bold]");
      await page.waitForSelector("#bp-big");
      await page.waitForTimeout(300);
      assert(/^\d{4}$/.test(await page.inputValue("#bp-big")) && await page.inputValue("#bp-cta") === "Find events" && await page.$("#bp-list") === null, "bold fields");
      // Light background, the ink column on the right, the amber dot after the headline.
      const px = (fmt, fx, fy) => page.$eval(`[data-fmt=${fmt}] canvas`, (c, [fx, fy]) => [...c.getContext("2d").getImageData(Math.round(c.width * fx), Math.round(c.height * fy), 1, 1).data].slice(0, 3), [fx, fy]);
      const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 12);
      assert(near(await px("feed", 0.02, 0.5), [247, 243, 234]), `cream: ${js(await px("feed", 0.02, 0.5))}`);
      assert(near(await px("feed", 0.95, 0.4), [31, 63, 175]), `column: ${js(await px("feed", 0.95, 0.4))}`);
      const before = await page.$eval("[data-fmt=feed] canvas", (c) => c.toDataURL());
      await page.fill("#bp-big", "12.10");
      await page.fill("#bp-cta", "Get tickets");
      await page.waitForTimeout(300);
      assert(before !== await page.$eval("[data-fmt=feed] canvas", (c) => c.toDataURL()), "redrawn after edits");
      await page.selectOption("#bp-colours", "navy");
      await page.waitForTimeout(300);
      assert(near(await px("feed", 0.95, 0.4), [11, 29, 63]), `navy column: ${js(await px("feed", 0.95, 0.4))}`);
      const want = { feed: [1080, 1350], story: [1080, 1920], square: [1080, 1080], a4: [2480, 3508] };
      for (const [k, size] of Object.entries(want)) {
        const [dl] = await Promise.all([page.waitForEvent("download"), page.click(`[data-dl=${k}]`)]);
        assert(dl.suggestedFilename() === `ticketroom-bold-${k}.png`, dl.suggestedFilename());
        const buf = require("fs").readFileSync(await dl.path());
        assert(js(pngSize(buf)) === js(size) && buf.length > 50000, `${k}: ${js(pngSize(buf))}, ${buf.length} bytes`);
      }
      // The organiser version links to the selling page; back to the template's words.
      await page.click(".brand-pick[data-t=boldsell]");
      await page.waitForTimeout(300);
      assert(await page.inputValue("#bp-link") === "/sell" && (await page.inputValue("#bp-caption")).includes("/sell") && await page.inputValue("#bp-cta") === "Start selling", "boldsell");
      await page.fill("#bp-title", "Something else");
      await page.click("[data-reset]");
      assert(await page.inputValue("#bp-title") === "Sell out your next event", "reset");
      // The ticket templates still work after a bold one.
      await page.click(".brand-pick[data-t=how]");
      await page.waitForSelector("#bp-list");
      assert(!errors.length, errors.join(" | "));
    });
  } finally { await b.close(); }

  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures) process.exit(1);
  console.log("All social post tests passed.");
})().catch((e) => { console.error(e); process.exit(1); });
