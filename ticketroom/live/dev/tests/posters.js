// Free poster templates for organisers (assets/posters.js, organiser portal
// "Poster templates"), PT1-PT6:
//   PT1 the menu link, the event list and the studio: 13 designs, 9 colour sets, 5 sizes;
//       posters are for published events only (a draft is listed as not yet, and its
//       studio does not open)
//   PT2 every design draws in every size, with and without a photo, without errors, and
//       ends in the TicketRoom footer strip ("Tickets available on TicketRoom.co.za")
//   PT3 Download gives a PNG of the chosen size (print: 2480 x 3508)
//   PT4 "Use on my event page": a live event gets a 1600 x 900 JPEG under 2 MB through
//       the live-poster route (listed for staff)
//   PT5 nothing is fetched from outside the site; works on a phone without sideways scrolling
//   PT6 the same check in dark mode, and the poster stays put when nothing is chosen
//
//   node tests/posters.js <dir from serve.sh> [port]
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { Client, sql } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = Number(process.argv[3] || 8787);
const BASE = `http://localhost:${PORT}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const SHOTS = process.env.TR_SHOTS || "";
const stamp = Date.now().toString(36);
const H = 36e5;
let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const q = (s, p = []) => sql(DATA, s, p);
const one = (s, p = []) => q(s, p)[0];
const iso = (ms) => new Date(Date.now() + ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const pngSize = (buf) => ({ w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) });
function jpegSize(buf) {
  for (let i = 2; i < buf.length;) {
    if (buf[i] !== 0xFF) return null;
    const m = buf[i + 1], len = buf.readUInt16BE(i + 2);
    if (m >= 0xC0 && m <= 0xC3) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}

async function main() {
  const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const OB = `/api/organiser/${SEED.organiser.orgId}`;
  // A draft event of the seeded organiser (made through the API, so the usual checks run).
  const draft = (await org.call("POST", `${OB}/events`, { title: `Poster test ${stamp}`, category: "music", venueName: "The Bioscope", address: "286 Fox Street", city: "Johannesburg", province: "Gauteng",
    isFree: true, capacity: 100, startsAt: iso(20 * 24 * H), endsAt: iso(20 * 24 * H + 3 * H), summary: "A test of the poster templates" }, 201)).event;
  const live = SEED.events.paid;
  const before = one("SELECT image_upload_id FROM events WHERE id = ?", [live.id]).image_upload_id;
  let chromium; try { ({ chromium } = require("playwright")); } catch { throw new Error("playwright is not installed"); }
  const browser = await chromium.launch({ executablePath: CHROME });
  const outside = [];
  async function open(url, opts = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true, ...opts });
    await ctx.addInitScript(() => { try { localStorage.setItem("tr_consent", JSON.stringify({ v: 1, at: new Date().toISOString(), functional: false, analytics: false })); } catch {} });
    await ctx.addCookies(Object.entries(org.cookies).map(([name, value]) => ({ name, value, url: BASE })));
    await ctx.route(/^https?:\/\/(?!localhost)/, (r) => { outside.push(r.request().url()); return r.abort(); });
    const page = await ctx.newPage();
    page.errors = [];
    page.on("pageerror", (e) => page.errors.push(e.message));
    page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
    await page.goto(BASE + url);
    return page;
  }
  const noSideways = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  try {
    let P;
    await test("PT1 menu link, event list and the studio with its choices", async () => {
      P = await open("/organisers#/posters");
      await P.waitForSelector(".ps-events, .empty", { timeout: 15000 });
      assert(await P.locator(".sidenav a[href='#/posters']").count() === 1, "no Poster templates link in the menu");
      assert(await P.locator(`.ps-event[href='#/posters/${draft.id}']`).count() === 0, "a draft event opens the poster studio");
      assert(await P.locator(".ps-event.is-off", { hasText: draft.title }).count() === 1, "the draft is not listed as not published yet");
      // Straight to a draft's studio: refused, with the reason.
      await P.goto(`${BASE}/organisers#/posters/${draft.id}`);
      await P.waitForSelector("[data-poster-locked]", { timeout: 15000 });
      assert(await P.locator("[data-preview]").count() === 0 && /only for events published on TicketRoom/.test(await P.locator("[data-poster-locked]").innerText()), "a draft's studio opened");
      await P.goto(`${BASE}/organisers#/posters`);
      await P.waitForSelector(`.ps-event[href='#/posters/${live.id}']`, { timeout: 15000 });
      await P.click(`.ps-event[href='#/posters/${live.id}']`);
      await P.waitForSelector("[data-preview]", { timeout: 15000 });
      assert(await P.locator("[data-tpl]").count() === 13, "not 13 designs");
      assert(await P.locator("[data-pal]").count() === 9, "not 9 colour sets");
      assert(await P.locator("[data-fmt]").count() === 5, "not 5 sizes");
      const w = await P.evaluate(() => document.querySelector("[data-preview]").width);
      assert(w > 300, "the preview did not draw: width " + w);
      if (SHOTS) await P.screenshot({ path: path.join(SHOTS, "posters-studio.png"), fullPage: true });
      assert(P.errors.length === 0, "errors: " + P.errors.join(" | "));
    });

    await test("PT2 every design draws in every size, with and without a photo", async () => {
      const r = await P.evaluate(async () => {
        const m = await import("/assets/posters.js?build=2026-10-22-phases");
        const photo = document.createElement("canvas"); photo.width = 800; photo.height = 500;
        const pg = photo.getContext("2d"); pg.fillStyle = "#7a3"; pg.fillRect(0, 0, 800, 500); pg.fillStyle = "#123"; pg.fillRect(100, 100, 300, 200);
        const qr = document.createElement("canvas"); qr.width = qr.height = 100;
        const base = { title: "A very long event title that has to wrap over a few lines to fit", when: { day: "24", mon: "JAN", weekday: "Saturday", date: "Saturday, 24 January 2027", time: "19:00 to 23:00" },
          place: "The Old Biscuit Hall, Woodstock, Cape Town", price: "Tickets from R150", tag: "Tickets on sale", extra: "With DJ Lerato and friends", qr: true, qrImg: qr, link: "example.test/events/a-very-long-event-slug-name-x1y2" };
        const out = [];
        // A run club's daily calendar too (Tue, Thu and Sat), as the studio builds it.
        const club = m.whenOf({ starts_at: "2027-01-05T03:30:00Z", ends_at: "2027-02-10T16:00:00Z", format: "run_club", schedule_json: JSON.stringify({ days: [2, 4, 6], times: ["05:30", "17:30"], until: "2027-02-10" }) });
        const daily = m.dailyOf({ format: "run_club", schedule_json: JSON.stringify({ days: [2, 4, 6], times: ["05:30", "17:30"] }) });
        for (const t of m.TEMPLATES) for (const f of m.POSTER_FORMATS) for (const ph of [photo, null]) for (const p of [m.PALETTES[0], m.PALETTES[5], m.PALETTES[8]]) {
          const c = document.createElement("canvas");
          const kind = p === m.PALETTES[8] ? { when: club, daily, kind: "run_club" } : {};
          try {
            m.drawPoster(c, { template: t, format: f, palette: p, data: { ...base, ...kind, photo: ph }, scale: 0.2 });
            const px = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
            let ink = 0; for (let i = 0; i < px.length; i += 400) if (px[i + 3] > 0) ink++;
            // The footer strip: the palette's deep colour across the bottom edge.
            const at = (x, y) => [...c.getContext("2d").getImageData(x, y, 1, 1).data.slice(0, 3)];
            const deep = [1, 3, 5].map((i) => parseInt(p.deep.slice(i, i + 2), 16));
            const foot = [at(1, c.height - 2), at(c.width - 2, c.height - 2)].every((v) => v.every((x, i) => Math.abs(x - deep[i]) < 6));
            out.push({ k: `${t.key}/${f.key}/${ph ? "photo" : "none"}/${p.key}`, ok: c.width === Math.round(f.w * 0.2) && ink > 10 && foot, foot });
          } catch (e) { out.push({ k: `${t.key}/${f.key}`, ok: false, err: e.message }); }
        }
        return out;
      });
      const bad = r.filter((x) => !x.ok);
      assert(r.length === 13 * 5 * 2 * 3 && bad.length === 0, `${bad.length} of ${r.length} failed: ` + JSON.stringify(bad.slice(0, 4)));
    });

    await test("PT3 Download gives a PNG of the chosen size", async () => {
      await P.click("[data-tpl='ticket']");
      await P.click("[data-pal='paper']");
      const [dl] = await Promise.all([P.waitForEvent("download", { timeout: 30000 }), P.click("[data-download]")]);
      const file = path.join(DIR, `poster-${stamp}.png`);
      await dl.saveAs(file);
      const buf = fs.readFileSync(file);
      assert(buf.slice(1, 4).toString() === "PNG", "not a PNG");
      const s = pngSize(buf);
      assert(s.w === 2480 && s.h === 3508, "print size " + JSON.stringify(s));
      assert(/ticket-print\.png$/.test(dl.suggestedFilename()), "file name " + dl.suggestedFilename());
      fs.unlinkSync(file);
    });

    await test("PT4 Use on my event page: a live event, through the live-poster route", async () => {
      // The change shows at once and is listed for staff.
      const L = await open(`/organisers#/posters/${live.id}`);
      await L.waitForSelector("[data-use]", { timeout: 15000 });
      await L.click("[data-tpl='festival']");
      await L.click("[data-use]");
      await L.locator("dialog[open] button", { hasText: "Use this poster" }).click();
      await L.waitForFunction(() => /now uses this poster/.test(document.body.innerText), null, { timeout: 20000 });
      const after = one("SELECT image_upload_id FROM events WHERE id = ?", [live.id]).image_upload_id;
      assert(after && after !== before, "the live poster did not change");
      const row = one("SELECT mime_type, size_bytes FROM uploads WHERE id = ?", [after]);
      assert(row && row.mime_type === "image/jpeg" && row.size_bytes < 2 * 1024 * 1024, "event page poster " + JSON.stringify(row));
      const s = jpegSize(fs.readFileSync(path.join(DATA, "uploads", after)));
      assert(s && s.w === 1600 && s.h === 900, "event page size " + JSON.stringify(s));
      const audit = one("SELECT count(*) AS n FROM audit_log WHERE entity_id = ? AND action LIKE '%poster%'", [live.id]);
      assert(Number(audit.n) >= 1, "the live poster change is not in the audit log");
      assert(L.errors.length === 0, "errors: " + L.errors.join(" | "));
    });

    await test("PT5 nothing fetched from outside; a phone shows it without sideways scrolling", async () => {
      const M = await open(`/organisers#/posters/${live.id}`, { viewport: { width: 390, height: 844 } });
      await M.waitForSelector("[data-preview]", { timeout: 15000 });
      await M.waitForTimeout(400);
      assert(await noSideways(M), "the studio scrolls sideways on a phone");
      const order = await M.evaluate(() => { const a = document.querySelector(".ps-preview").getBoundingClientRect().top, b = document.querySelector(".ps-controls").getBoundingClientRect().top; return a < b; });
      assert(order, "on a phone the preview is not first");
      if (SHOTS) await M.screenshot({ path: path.join(SHOTS, "posters-phone.png"), fullPage: true });
      assert(outside.length === 0, "fetched from outside: " + outside.slice(0, 3).join(", "));
      assert(M.errors.length === 0, "errors: " + M.errors.join(" | "));
    });

    await test("PT6 dark mode, and the poster stays put when Use is cancelled", async () => {
      const D = await open(`/organisers#/posters/${live.id}`, { colorScheme: "dark" });
      await D.waitForSelector("[data-preview]", { timeout: 15000 });
      const was = one("SELECT image_upload_id FROM events WHERE id = ?", [live.id]).image_upload_id;
      await D.click("[data-use]");
      await D.locator("dialog[open] button", { hasText: /Cancel|Keep/ }).first().click();
      await D.waitForTimeout(600);
      assert(one("SELECT image_upload_id FROM events WHERE id = ?", [live.id]).image_upload_id === was, "the poster changed after Cancel");
      if (SHOTS) await D.screenshot({ path: path.join(SHOTS, "posters-dark.png") });
      assert(D.errors.length === 0, "errors: " + D.errors.join(" | "));
    });
  } finally {
    await browser.close();
    // Put the seeded event's poster back for the suites after this one.
    q("UPDATE events SET image_upload_id = ? WHERE id = ?", [before, live.id]);
  }
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
