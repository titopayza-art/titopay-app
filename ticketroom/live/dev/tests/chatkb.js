// The help chat and the on-screen keyboard. Against a local instance from dev/serve.sh:
//
//   node ticketroom/live/dev/tests/chatkb.js <dir> [port]
//
// iPad and iPhone keyboards cover the bottom of the screen without making the
// page smaller. A real keyboard cannot be raised in a test browser, so the
// browser's visible-area report (window.visualViewport) is replaced with one
// the test controls, the same numbers Safari reports with the keyboard up.
// CK1 iPad: opening the chat does not raise the keyboard by itself; with the
// keyboard up the whole panel, the typing box included, sits above it; with
// it down the panel goes back. CK2 iPhone: the full-screen chat shrinks to the
// visible area, header and typing box both in view. CK3 a computer still puts
// the cursor in the box when the chat opens.
const fs = require("fs");
const path = require("path");
const { chromium, devices } = require("playwright");

const DIR = path.resolve(process.argv[2] || "");
const PORT = process.argv[3] || "8640";
const BASE = `http://localhost:${PORT}`;
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
if (!process.argv[2] || !fs.existsSync(path.join(DIR, "seed.json"))) { console.error("usage: chatkb.js <dir from serve.sh> [port]"); process.exit(2); }

let failures = 0, passes = 0;
async function test(name, fn) {
  try { await fn(); passes++; console.log(`PASS  ${name}`); }
  catch (e) { failures++; console.log(`FAIL  ${name}  ${String(e.message || e).split("\n")[0].slice(0, 500)}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
const js = (v) => JSON.stringify(v);

// A visualViewport the test can move, installed before the page's scripts run.
const FAKE_VV = () => {
  const t = new EventTarget();
  let h = null, top = 0;
  Object.defineProperty(t, "height", { get: () => (h == null ? window.innerHeight : h) });
  Object.defineProperty(t, "width", { get: () => window.innerWidth });
  Object.defineProperty(t, "offsetTop", { get: () => top });
  Object.defineProperty(t, "offsetLeft", { get: () => 0 });
  Object.defineProperty(t, "scale", { get: () => 1 });
  Object.defineProperty(window, "visualViewport", { configurable: true, get: () => t });
  window.__kb = (cover, offsetTop = 0) => { h = cover ? window.innerHeight - cover - offsetTop : null; top = cover ? offsetTop : 0; t.dispatchEvent(new Event("resize")); };
};
const boxes = (p) => p.evaluate(() => {
  const r = (s) => { const b = document.querySelector(s)?.getBoundingClientRect(); return b && { top: Math.round(b.top), bottom: Math.round(b.bottom), height: Math.round(b.height) }; };
  const vv = window.visualViewport;
  return { panel: r(".chat-panel"), head: r(".chat-panel > header"), input: r("#chat-in"), send: r(".chat-send"), visTop: vv.offsetTop, visBottom: vv.offsetTop + vv.height,
    kb: document.querySelector(".chat-panel").classList.contains("kb-open"), focused: document.activeElement?.id || "" };
});

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const open = async (opts) => {
    const ctx = await browser.newContext(opts);
    await ctx.addInitScript(FAKE_VV);
    const p = await ctx.newPage();
    const errors = []; p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(`${BASE}/`);
    await p.waitForSelector(".chat-fab", { timeout: 15000 });
    // A first visit shows the cookie choice, which sits over the chat button on a phone.
    const accept = p.locator('.cookie-banner [data-c="accept"]');
    if (await accept.isVisible().catch(() => false)) await accept.click();
    await p.locator(".chat-fab").click();
    await p.waitForSelector(".chat-panel:not([hidden])");
    return { ctx, p, errors };
  };

  await test("CK1 iPad: no keyboard on open; with the keyboard up the whole chat sits above it; down again it goes back", async () => {
    const { ctx, p, errors } = await open({ ...devices["iPad Pro 11 landscape"] });
    const before = await boxes(p);
    assert(before.focused !== "chat-in", "the box was focused on open, which raises the keyboard on a tablet");
    assert(!before.kb, "keyboard layout without a keyboard");
    // Safari on an iPad in landscape: the keyboard covers about 400 px.
    await p.evaluate(() => window.__kb(400));
    await p.waitForTimeout(150);
    const up = await boxes(p);
    assert(up.kb, `no keyboard layout ${js(up)}`);
    assert(up.panel.bottom <= up.visBottom && up.panel.top >= up.visTop, `panel not inside the visible area ${js(up)}`);
    assert(up.input.bottom <= up.visBottom - 4 && up.input.top >= up.head.bottom, `typing box hidden ${js(up)}`);
    assert(up.panel.height >= 200, `panel too small to read ${js(up)}`);
    await p.evaluate(() => window.__kb(0));
    await p.waitForTimeout(150);
    const down = await boxes(p);
    assert(!down.kb && down.panel.bottom === before.panel.bottom && down.panel.height === before.panel.height, `did not go back ${js(before)} ${js(down)}`);
    assert(!errors.length, errors.join("; "));
    await ctx.close();
  });

  await test("CK2 iPhone: the full-screen chat shrinks to the visible area with the header and typing box in view", async () => {
    const { ctx, p, errors } = await open({ ...devices["iPhone 13"] });
    await p.locator("#chat-in").tap();
    // Safari on an iPhone: the keyboard covers about 300 px, and Safari may
    // also slide the visible area down the page a little.
    await p.evaluate(() => window.__kb(300, 40));
    await p.waitForTimeout(150);
    const up = await boxes(p);
    assert(up.kb, `no keyboard layout ${js(up)}`);
    assert(Math.abs(up.panel.top - up.visTop) <= 1 && Math.abs(up.panel.bottom - up.visBottom) <= 1, `panel not fitted to the visible area ${js(up)}`);
    assert(up.head.top >= up.visTop && up.input.bottom <= up.visBottom && up.send.bottom <= up.visBottom, `header or typing box hidden ${js(up)}`);
    await p.evaluate(() => window.__kb(0));
    await p.waitForTimeout(150);
    const down = await boxes(p);
    assert(!down.kb && down.panel.top === 0, `did not go back to full screen ${js(down)}`);
    assert(!errors.length, errors.join("; "));
    await ctx.close();
  });

  await test("CK3 a computer still puts the cursor in the box when the chat opens", async () => {
    const { ctx, p } = await open({ viewport: { width: 1280, height: 800 } });
    const b = await boxes(p);
    assert(b.focused === "chat-in" && !b.kb, `desktop ${js(b)}`);
    await ctx.close();
  });

  await browser.close();
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
