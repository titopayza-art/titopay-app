// Letter templates and the business profile for organisers (assets/documents.js), DT1-DT6:
//   DT1 menu links; 8 letters; each is filled in from the event with no {tokens} left,
//       no dashes or exclamation marks; "No event" leaves [fill-ins], never {tokens}
//   DT2 a run club's letter says its days and session times; the recipient, greeting and
//       edits show on the letter; own wording survives an event change; Reset refills it;
//       the draft is still there after a reload
//   DT3 print: only the letter (no menu, form or page title), one A4 page
//   DT4 business profile: its numbers match the organiser's own figures (no revenue),
//       chosen events and team appear; print is exactly two A4 pages
//   DT5 phone width: no sideways scrolling; the jump button reaches the preview
//   DT6 night mode: the paper stays white with dark ink; nothing fetched from outside the site
//
//   node tests/documents.js <dir from serve.sh> [port]
const path = require("path");
const { Client, sql } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = Number(process.argv[3] || 8787);
const BASE = `http://localhost:${PORT}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const stamp = Date.now().toString(36);
let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const q = (s, p = []) => sql(DATA, s, p);
const saDay = (n = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg" }).format(new Date(Date.now() + n * 864e5));
const pdfPages = (buf) => (buf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) || []).length;
const made = [];

async function main() {
  const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const OB = `/api/organiser/${SEED.organiser.orgId}`;
  // A run club on Tuesdays and Thursdays at 05:30 and 17:30 (made through the API, so the usual checks run).
  const club = (await org.call("POST", `${OB}/events`, { category: "sport", venueName: "Zoo Lake", address: "Prince of Wales Drive", city: "Johannesburg", province: "Gauteng", isFree: true,
    summary: "An easy 5 km loop", capacity: 1, title: `Letters run club ${stamp}`, format: "run_club",
    schedule: JSON.stringify({ from: saDay(1), until: saDay(40), days: [2, 4], times: ["05:30", "17:30"], minutes: 60, places: 20, closed: [] }) }, 201)).event;
  made.push(club.id);
  const list = await org.call("GET", `${OB}/events`);
  const paid = list.find((e) => e.id === SEED.events.paid.id) || list.find((e) => e.status === "published");
  let chromium; try { ({ chromium } = require("playwright")); } catch { throw new Error("playwright is not installed"); }
  const browser = await chromium.launch({ executablePath: CHROME });
  const outside = [];
  async function open(url, opts = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, ...opts });
    await ctx.addInitScript(() => { try { localStorage.setItem("tr_consent", JSON.stringify({ v: 1, at: new Date().toISOString(), functional: false, analytics: false })); } catch {} });
    await ctx.addCookies(Object.entries(org.cookies).map(([name, value]) => ({ name, value, url: BASE })));
    await ctx.route(/^https?:\/\/(?!localhost)/, (r) => { outside.push(r.request().url()); return r.abort(); });
    const page = await ctx.newPage();
    page.errors = [];
    page.on("pageerror", (e) => page.errors.push(e.message));
    page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
    await page.goto(BASE + url);
    await page.waitForSelector("[data-sheet]", { timeout: 20000 });
    return page;
  }
  const sheetText = (p) => p.evaluate(() => [...document.querySelectorAll("[data-sheet]")].map((s) => s.innerText).join("\n"));
  const noSideways = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  const pick = async (P, key) => { await P.click(`[data-tpl='${key}']`); await P.waitForTimeout(80); };
  const chooseEvent = async (P, id) => { await P.selectOption("#lt-ev", id); await P.waitForFunction((v) => document.querySelector("#lt-ev").value === v, id); await P.waitForTimeout(400); };
  try {
    let P;
    await test("DT1 menu links; 8 letters filled in from the event, no tokens, dashes or exclamation marks", async () => {
      P = await open("/organisers#/letters");
      assert(await P.locator(".sidenav a[href='#/letters']").count() === 1 && await P.locator(".sidenav a[href='#/business-profile']").count() === 1, "menu links missing");
      const keys = await P.$$eval("[data-tpl]", (b) => b.map((x) => x.dataset.tpl));
      assert(keys.length === 8, "not 8 letters: " + keys.join(","));
      await chooseEvent(P, paid.id);
      for (const k of keys) {
        await pick(P, k);
        const t = await sheetText(P);
        assert(!/[{}]/.test(t), `${k}: a {token} was left: ` + t.slice(0, 200));
        assert(!/[\u2013\u2014!]/.test(t), `${k}: a dash or exclamation mark`);
        if (k !== "blank" && k !== "thanks") assert(t.includes(paid.title), `${k}: the event name is missing`);
        assert(t.includes("Tickets available on TicketRoom.co.za"), `${k}: no TicketRoom line in the footer`);
      }
      await pick(P, "venue");
      const v = await sheetText(P);
      const ev = (await org.call("GET", `${OB}/events/${paid.id}`)).event;
      assert(v.includes(ev.venue_name), "the venue is missing");
      assert(/Dear Sir or Madam,/.test(v) && /Kind regards,/.test(v), "greeting or sign-off missing");
      await chooseEvent(P, "");
      await P.click("[data-reset]"); await P.waitForTimeout(100);
      const none = await sheetText(P);
      assert(!/[{}]/.test(none) && none.includes("[event name]") && none.includes("[venue]"), "no-event letter: " + none.slice(0, 300));
      assert(!P.errors.length, P.errors.join(" | "));
    });

    await test("DT2 run club wording; recipient and edits; own wording kept; reset; draft after reload", async () => {
      await pick(P, "neighbours");
      await chooseEvent(P, club.id);
      await P.click("[data-reset]"); await P.waitForTimeout(100);
      let t = await sheetText(P);
      assert(/every Tue and Thu until \d+ \w+, with sessions at 05:30 and 17:30/.test(t), "run club days and times: " + t.slice(0, 400));
      await pick(P, "vendors"); await P.click("[data-reset]"); await P.waitForTimeout(100);
      assert((await sheetText(P)).includes("We expect up to 20 people a session"), "run club numbers are not per session");
      await pick(P, "neighbours");
      assert(/Dear neighbour,/.test(t), "neighbours greeting");
      await pick(P, "sponsor");
      await P.fill("#lt-tn", "Thandi Mokoena"); await P.fill("#lt-to", `Acme Drinks ${stamp}`);
      t = await sheetText(P);
      assert(t.includes("Dear Thandi Mokoena,") && t.includes(`invite Acme Drinks ${stamp} to come on board`), "recipient not on the letter: " + t.slice(0, 400));
      await P.fill("#lt-bd", `My own words ${stamp}.\n\nWe need:\n- a stand\n- [a date]`);
      t = await sheetText(P);
      assert(t.includes(`My own words ${stamp}.`) && await P.locator("[data-sheet] li").count() === 2 && await P.locator("[data-sheet] mark.doc-fill").count() >= 1, "edits not shown as paragraphs, a list and a fill-in");
      await chooseEvent(P, paid.id);
      assert((await sheetText(P)).includes(`My own words ${stamp}.`), "own wording was replaced on an event change");
      await P.reload(); await P.waitForSelector("[data-sheet]");
      t = await sheetText(P);
      assert(t.includes(`My own words ${stamp}.`) && t.includes("Thandi Mokoena"), "the draft did not survive a reload");
      await P.click("[data-reset]"); await P.waitForTimeout(100);
      t = await sheetText(P);
      assert(!t.includes(`My own words ${stamp}.`) && t.includes(paid.title), "Reset wording did not refill");
      assert(!P.errors.length, P.errors.join(" | "));
    });

    await test("DT3 print shows only the letter, on one A4 page", async () => {
      await P.emulateMedia({ media: "print" });
      const vis = await P.evaluate(() => {
        const shown = (sel) => [...document.querySelectorAll(sel)].some((el) => el.getClientRects().length > 0);
        return { side: shown(".sidenav"), form: shown(".doc-form"), head: shown(".page-head"), header: shown(".site-header"), sheet: shown("[data-sheet]"), w: document.querySelector("[data-sheet]").getBoundingClientRect().width };
      });
      assert(!vis.side && !vis.form && !vis.head && !vis.header && vis.sheet, "print shows more than the letter: " + JSON.stringify(vis));
      const pdf = await P.pdf({ preferCSSPageSize: true, printBackground: true });
      assert(pdfPages(pdf) === 1, `letter printed on ${pdfPages(pdf)} pages`);
      await P.emulateMedia({ media: "screen" });
    });

    await test("DT4 business profile: own numbers (no revenue), events and team; two A4 pages", async () => {
      const B = await open("/organisers#/business-profile");
      const now = Date.now();
      const done = list.filter((e) => ["published", "completed"].includes(e.status));
      const past = done.filter((e) => new Date(e.ends_at || e.starts_at) < now).length;
      const sold = done.reduce((n, e) => n + (e.sold || 0), 0);
      const t = await sheetText(B);
      const nums = await B.$$eval(".bp-nums div", (d) => d.map((x) => x.innerText.replace(/\s+/g, " ").trim()));
      const want = [];
      if (past) want.push(`${past.toLocaleString("en-ZA")} EVENT`);
      if (done.length - past) want.push(`${(done.length - past).toLocaleString("en-ZA")} UPCOMING`);
      if (sold) want.push(`${sold.toLocaleString("en-ZA")} TICKETS ISSUED`);
      for (const w of want) assert(nums.some((n) => n.toUpperCase().replace(/ /g, " ").startsWith(w)), `missing ${w} in ${JSON.stringify(nums)}`);
      assert(!/revenue/i.test(t) && !/\bR\s?\d/.test(t), "revenue shown on the profile");
      const shown = await B.$$eval(".bp-ev strong", (s) => s.map((x) => x.textContent));
      assert(shown.length >= 1 && shown.length <= 6 && shown.every((x) => done.some((e) => e.title === x)), "events: " + JSON.stringify(shown));
      await B.fill("#bp-tm", `Lerato Dlamini, Founder\nSipho ${stamp}, Production`);
      await B.fill("#bp-ab", "We put on music nights in the city.");
      const t2 = await sheetText(B);
      assert(t2.includes(`Sipho ${stamp}`) && t2.includes("Production") && t2.includes("We put on music nights in the city."), "team or about not on the profile");
      assert(!/[{}\u2013\u2014!]/.test(t2), "tokens, dashes or exclamation marks on the profile");
      assert((t2.match(/Tickets available on TicketRoom\.co\.za/g) || []).length === 1, "the TicketRoom line is not on the profile");
      await B.emulateMedia({ media: "print" });
      const pdf = await B.pdf({ preferCSSPageSize: true, printBackground: true });
      assert(pdfPages(pdf) === 2, `profile printed on ${pdfPages(pdf)} pages`);
      assert(!B.errors.length, B.errors.join(" | "));
      await B.close();
    });

    await test("DT5 phone width: no sideways scrolling, and the preview can be reached", async () => {
      for (const url of ["/organisers#/letters", "/organisers#/business-profile"]) {
        const M = await open(url, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
        assert(await noSideways(M), `${url} scrolls sideways at 390`);
        assert(await M.locator("[data-jump]").isVisible(), `${url}: no jump button on a phone`);
        await M.click("[data-jump]"); await M.waitForTimeout(900);
        const top = await M.evaluate(() => document.querySelector("[data-paper]").getBoundingClientRect().top);
        assert(top < 844 && top > -200, `${url}: the preview is not in view after the jump (${top})`);
        assert(!M.errors.length, M.errors.join(" | "));
        await M.close();
      }
    });

    await test("DT6 night mode keeps the paper white; nothing fetched from outside", async () => {
      const N = await open("/organisers#/letters", { colorScheme: "dark" });
      const c = await N.evaluate(() => { const s = getComputedStyle(document.querySelector("[data-sheet]")); return [s.backgroundColor, s.color, getComputedStyle(document.body).backgroundColor]; });
      assert(c[2] !== "rgb(255, 255, 255)" && c[0] === "rgb(255, 255, 255)" && /^rgb\((\d+), (\d+), (\d+)\)$/.test(c[1]) && c[1].match(/\d+/g).every((x) => Number(x) < 80), "paper colours in night mode: " + c.join(" "));
      assert(!outside.length, "fetched from outside: " + outside.slice(0, 3).join(", "));
      await N.close();
    });
  } finally {
    await browser.close();
    for (const id of made) try { q("UPDATE events SET status = 'draft', published_at = NULL WHERE id = ?", [id]); } catch {}
  }
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
