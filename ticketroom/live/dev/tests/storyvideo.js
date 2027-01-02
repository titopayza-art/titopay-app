// Story video for an event (assets/storyvideo.js, in the organiser poster studio), SV1-SV3:
//   SV1 a published event's studio has the Story video card; the preview shows the last frame
//       (inside the room) and Play runs the door scene, Stop ends it
//   SV2 Make the video downloads <slug>-story-video.mp4 made in the browser: H.264 in MP4,
//       1080 x 1920, 12 seconds, 360 frames (and ffmpeg decodes it when ffmpeg is installed);
//       nothing is fetched from outside the site and nothing is uploaded
//   SV3 a draft's studio stays locked (no video); on a phone the page has no sideways scroll
//
//   node tests/storyvideo.js <dir from serve.sh> [port]
const path = require("path");
const fs = require("fs");
const { spawnSync } = require("child_process");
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
const iso = (ms) => new Date(Date.now() + ms).toISOString().replace(/\.\d{3}Z$/, "Z");

// The boxes of an MP4 file, and one box by its path (moov > trak > ...).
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
  const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const OB = `/api/organiser/${SEED.organiser.orgId}`;
  const draft = (await org.call("POST", `${OB}/events`, { title: `Video test ${stamp}`, category: "music", venueName: "The Bioscope", address: "286 Fox Street", city: "Johannesburg", province: "Gauteng",
    isFree: true, capacity: 100, startsAt: iso(20 * 24 * H), endsAt: iso(20 * 24 * H + 3 * H), summary: "A test of the story video" }, 201)).event;
  const live = SEED.events.paid;
  const uploadsBefore = q("SELECT COUNT(*) AS n FROM uploads")[0].n;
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
  // The colour of one pixel of the preview canvas (its own 540 x 960 pixels).
  const pixel = (p, x, y) => p.evaluate(([x, y]) => [...document.querySelector("[data-sv]").getContext("2d").getImageData(x, y, 1, 1).data].slice(0, 3), [x, y]);
  try {
    let P;
    await test("SV1 the Story video card: last frame as the preview, Play and Stop", async () => {
      P = await open(`/organisers#/posters/${live.id}`);
      await P.waitForSelector("[data-sv]", { timeout: 20000 });
      assert(await P.locator(".sv-card h2", { hasText: "Story video" }).count() === 1, "no Story video heading");
      await P.waitForFunction(() => { const d = document.querySelector("[data-sv]").getContext("2d").getImageData(270, 30, 1, 1).data; return d[0] > 200; }, null, { timeout: 15000 });
      const top = await pixel(P, 270, 30);
      assert(top[0] > 220 && top[1] > 180, "the still is not the warm room: " + top);
      await P.click("[data-sv-play]");
      assert(await P.getAttribute("[data-sv-play]", "aria-pressed") === "true", "Play is not pressed");
      await P.waitForTimeout(1200);
      const dark = await pixel(P, 270, 30);
      assert(dark[0] < 60 && dark[2] < 90, "Play does not show the door scene: " + dark);
      await P.click("[data-sv-play]");
      assert(await P.getAttribute("[data-sv-play]", "aria-pressed") === "false", "Stop did not stop");
      await P.waitForFunction(() => document.querySelector("[data-sv]").getContext("2d").getImageData(270, 30, 1, 1).data[0] > 200, null, { timeout: 10000 });
      assert(P.errors.length === 0, "errors: " + P.errors.join(" | "));
    });

    await test("SV2 Make the video: a 12 second 1080 x 1920 H.264 MP4 made on the device", async () => {
      const [dl] = await Promise.all([P.waitForEvent("download", { timeout: 180000 }), P.click("[data-sv-make]")]);
      assert(new RegExp(`${live.slug}-story-video\\.mp4$`).test(dl.suggestedFilename()), "file name " + dl.suggestedFilename());
      const file = path.join(DIR, `story-${stamp}.mp4`);
      await dl.saveAs(file);
      const buf = fs.readFileSync(file);
      assert(buf.toString("latin1", 4, 8) === "ftyp" && buf.toString("latin1", 8, 12) === "isom", "not an MP4");
      const mvhd = box(buf, ["moov", "mvhd"]), tkhd = box(buf, ["moov", "trak", "tkhd"]), stsz = box(buf, ["moov", "trak", "mdia", "minf", "stbl", "stsz"]);
      assert(mvhd && tkhd && stsz && box(buf, ["mdat"]), "boxes missing");
      assert(box(buf, ["moov", "trak", "mdia", "minf", "stbl", "stsd"]) && buf.indexOf("avcC") > 0, "not H.264");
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
      if (SHOTS) await P.locator(".sv-card").screenshot({ path: path.join(SHOTS, "story-video-card.png") });
      fs.unlinkSync(file);
    });

    await test("SV3 a draft has no video; on a phone there is no sideways scroll", async () => {
      await P.goto(`${BASE}/organisers#/posters/${draft.id}`);
      await P.waitForSelector("[data-poster-locked]", { timeout: 15000 });
      assert(await P.locator("[data-sv]").count() === 0, "a draft's studio offers the video");
      const M = await open(`/organisers#/posters/${live.id}`, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      await M.waitForSelector("[data-sv]", { timeout: 20000 });
      await M.locator(".sv-card").scrollIntoViewIfNeeded();
      assert(await M.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "sideways scroll at 390");
      const b = await M.locator("[data-sv-make]").boundingBox();
      assert(b && b.height >= 40, "Make the video button too small: " + JSON.stringify(b));
      if (SHOTS) await M.screenshot({ path: path.join(SHOTS, "story-video-phone.png"), fullPage: true });
      assert(M.errors.length === 0, "errors: " + M.errors.join(" | "));
    });
  } finally {
    await browser.close();
  }
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
