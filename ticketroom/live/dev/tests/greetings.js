// Greeting videos (admin, Social posts > Greeting videos; drawn by assets/storyvideo.js), GV1-GV3:
//   GV1 Social posts links to Greeting videos; the New Year studio fills in the year (next
//       year from November), shows the last frame as the preview, and Play and Stop work;
//       changing the year changes the message and the caption
//   GV2 Make the video downloads ticketroom-happy-new-year-<year>.mp4 made in the browser:
//       H.264 in MP4, 1080 x 1920, 12 seconds, 360 frames (and ffmpeg decodes it when it is
//       installed); nothing is fetched from outside the site and nothing is uploaded
//   GV3 on a phone the page has no sideways scroll and the button is easy to press
//
//   node tests/greetings.js <dir from serve.sh> [port]
const path = require("path");
const fs = require("fs");
const { spawnSync } = require("child_process");
const { Client, sql, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = Number(process.argv[3] || 8787);
const BASE = `http://localhost:${PORT}`;
const DATA = path.join(DIR, "ticketroom-data");
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const SHOTS = process.env.TR_SHOTS || "";
let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const q = (s, p = []) => sql(DATA, s, p);

function boxes(buf, start, end) {
  const out = [];
  for (let i = start; i + 8 <= end;) { const size = buf.readUInt32BE(i); out.push({ type: buf.toString("latin1", i + 4, i + 8), start: i, size }); if (size < 8) break; i += size; }
  return out;
}
function box(buf, types) {
  let from = 0, to = buf.length, b = null;
  for (const t of types) { b = boxes(buf, from, to).find((x) => x.type === t); if (!b) return null; from = b.start + 8; to = b.start + b.size; }
  return b;
}

async function main() {
  const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, process.env.TR_TEST_ADMIN_PASSWORD);
  const uploadsBefore = q("SELECT COUNT(*) AS n FROM uploads")[0].n;
  const now = new Date(), autoYear = now.getFullYear() + (now.getMonth() >= 10 ? 1 : 0);
  let chromium; try { ({ chromium } = require("playwright")); } catch { throw new Error("playwright is not installed"); }
  const browser = await chromium.launch({ executablePath: CHROME });
  const outside = [];
  async function open(url, opts = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true, ...opts });
    await ctx.addInitScript(() => { try { localStorage.setItem("tr_consent", JSON.stringify({ v: 1, at: new Date().toISOString(), functional: false, analytics: false })); } catch {} });
    await ctx.addCookies(Object.entries(admin.cookies).map(([name, value]) => ({ name, value, url: BASE })));
    await ctx.route(/^https?:\/\/(?!localhost)/, (r) => { outside.push(r.request().url()); return r.abort(); });
    const page = await ctx.newPage();
    page.errors = [];
    page.on("pageerror", (e) => page.errors.push(e.message));
    page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
    await page.goto(BASE + url);
    return page;
  }
  // One pixel of the preview canvas (its own 540 x 960 pixels, half the video's size).
  const pixel = (p, x, y) => p.evaluate(([x, y]) => [...document.querySelector("[data-sv]").getContext("2d").getImageData(x, y, 1, 1).data].slice(0, 3), [x, y]);
  try {
    let P;
    await test("GV1 Greeting videos: the year filled in, the last frame as the preview, Play and Stop, year changes the words", async () => {
      P = await open("/admin#/social");
      await P.waitForSelector('a[href="#/social/videos"]', { timeout: 20000 });
      await P.click('a[href="#/social/videos"]');
      await P.waitForSelector("[data-sv]", { timeout: 20000 });
      assert(await P.locator(".sv-card h2", { hasText: "Happy New Year" }).count() === 1, "no Happy New Year heading");
      assert(Number(await P.inputValue("#gv-year")) === autoYear, "year " + await P.inputValue("#gv-year"));
      assert((await P.inputValue("#gv-msg")).includes(`in ${autoYear - 1}.`), "message " + await P.inputValue("#gv-msg"));
      // The still: the amber new ticket and the cream address pill.
      await P.waitForFunction(() => { const d = document.querySelector("[data-sv]").getContext("2d").getImageData(325, 260, 1, 1).data; return d[0] > 200 && d[2] < 130; }, null, { timeout: 15000 });
      const pill = await pixel(P, 270, 855);
      assert(pill[0] > 235 && pill[1] > 225 && pill[2] > 200, "no address pill in the still: " + pill);
      await P.click("[data-sv-play]");
      assert(await P.getAttribute("[data-sv-play]", "aria-pressed") === "true", "Play is not pressed");
      await P.waitForTimeout(250);
      const dark = await pixel(P, 325, 260);
      assert(dark[0] < 60 && dark[2] < 130, "Play does not start on the dark opening: " + dark);
      await P.waitForTimeout(1500);
      const cream = await pixel(P, 325, 260);
      assert(cream[0] > 235 && cream[1] > 225, "last year's cream ticket is not there: " + cream);
      await P.click("[data-sv-play]");
      assert(await P.getAttribute("[data-sv-play]", "aria-pressed") === "false", "Stop did not stop");
      await P.waitForFunction(() => { const d = document.querySelector("[data-sv]").getContext("2d").getImageData(325, 260, 1, 1).data; return d[0] > 200 && d[2] < 130; }, null, { timeout: 10000 });
      await P.fill("#gv-year", "2031");
      assert((await P.inputValue("#gv-msg")).includes("in 2030."), "message did not follow the year: " + await P.inputValue("#gv-msg"));
      assert((await P.inputValue("#gv-caption")).includes("#2031"), "caption did not follow the year");
      assert(P.errors.length === 0, "errors: " + P.errors.join(" | "));
    });

    await test("GV2 Make the video: a 12 second 1080 x 1920 H.264 MP4 made on the device", async () => {
      const [dl] = await Promise.all([P.waitForEvent("download", { timeout: 180000 }), P.click("[data-sv-make]")]);
      assert(dl.suggestedFilename() === "ticketroom-happy-new-year-2031.mp4", "file name " + dl.suggestedFilename());
      const file = path.join(SHOTS || DIR, "greeting-new-year.mp4");
      await dl.saveAs(file);
      const buf = fs.readFileSync(file);
      assert(buf.toString("latin1", 4, 8) === "ftyp" && buf.toString("latin1", 8, 12) === "isom", "not an MP4");
      const mvhd = box(buf, ["moov", "mvhd"]), tkhd = box(buf, ["moov", "trak", "tkhd"]), stsz = box(buf, ["moov", "trak", "mdia", "minf", "stbl", "stsz"]);
      assert(mvhd && tkhd && stsz && box(buf, ["mdat"]), "boxes missing");
      assert(buf.indexOf("avcC") > 0, "not H.264");
      const secs = buf.readUInt32BE(mvhd.start + 24) / buf.readUInt32BE(mvhd.start + 20);
      assert(Math.abs(secs - 12) < 0.01, "length " + secs);
      const w = buf.readUInt32BE(tkhd.start + 84) / 65536, h = buf.readUInt32BE(tkhd.start + 88) / 65536;
      assert(w === 1080 && h === 1920, `size ${w} x ${h}`);
      assert(buf.readUInt32BE(stsz.start + 16) === 360, "frames " + buf.readUInt32BE(stsz.start + 16));
      assert(buf.length > 200000 && buf.length < 20e6, "file size " + buf.length);
      if (spawnSync("ffmpeg", ["-version"]).status === 0) {
        const r = spawnSync("ffmpeg", ["-v", "error", "-i", file, "-f", "null", "-"], { encoding: "utf8" });
        assert(r.status === 0 && !r.stderr.trim(), "ffmpeg could not decode it: " + r.stderr.slice(0, 300));
      }
      await P.waitForSelector("[data-sv-state]:has-text('Done.')", { timeout: 10000 });
      assert(q("SELECT COUNT(*) AS n FROM uploads")[0].n === uploadsBefore, "something was uploaded");
      assert(outside.length === 0, "fetched from outside: " + outside.slice(0, 3).join(", "));
      assert(P.errors.length === 0, "errors: " + P.errors.join(" | "));
      if (SHOTS) await P.screenshot({ path: path.join(SHOTS, "greeting-studio.png"), fullPage: true });
      else fs.unlinkSync(file);
    });

    await test("GV3 on a phone: no sideways scroll, the button is easy to press", async () => {
      const M = await open("/admin#/social/videos", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      await M.waitForSelector("[data-sv]", { timeout: 20000 });
      await M.locator(".sv-card").scrollIntoViewIfNeeded();
      assert(await M.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "sideways scroll at 390");
      const b = await M.locator("[data-sv-make]").boundingBox();
      assert(b && b.height >= 40, "Make the video button too small: " + JSON.stringify(b));
      if (SHOTS) await M.screenshot({ path: path.join(SHOTS, "greeting-phone.png"), fullPage: true });
      assert(M.errors.length === 0, "errors: " + M.errors.join(" | "));
    });
  } finally {
    await browser.close();
  }
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
