// Refresh in the admin and organiser portals, RF1-RF5.
//
//   RF1  every page in both portal menus (and an event's own tabs) has a
//        Refresh button beside its title, on a computer and on a phone
//   RF2  Refresh loads the page again in place: new data shows, the page is
//        not reloaded, the scroll position stays, "Up to date." is said
//   RF3  filters stay as they were
//   RF4  text typed and not saved is not thrown away without asking
//   RF5  on a phone the button is an icon of at least 40 px, still named
//
//   node tests/refresh.js <dir from serve.sh> [port]
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const { Client, sql, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = Number(process.argv[3] || 8787);
const BASE = `http://localhost:${PORT}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const ADMIN_PW = process.env.TR_TEST_ADMIN_PASSWORD;
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const stamp = Date.now().toString(36);

let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (query, params = []) => sql(DATA, query, params);
const one = (query, params = []) => q(query, params)[0];
const PRELUDE = `error_reporting(E_ALL); require $argv[1] . '/public_html/api/bootstrap.php'; tr_load(); tr_load_routes();`;
const php = (code, ...args) => execFileSync("php", ["-r", PRELUDE + code, DIR, ...args.map(String)], { encoding: "utf8" });
const BTN = "#main .page-head [data-page-refresh]";

async function main() {
  const { chromium } = require("playwright");
  const br = await chromium.launch({ executablePath: fs.existsSync(CHROME) ? CHROME : undefined });
  const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, ADMIN_PW);
  const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const errors = [];
  async function open(client, portal, width) {
    const ctx = await br.newContext(width < 600 ? { viewport: { width, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width, height: 900 } });
    await ctx.addCookies(Object.entries(client.cookies).map(([name, value]) => ({ name, value, url: BASE })));
    const pg = await ctx.newPage();
    pg.on("pageerror", (e) => errors.push(`${portal}: ${e.message}`));
    await pg.goto(`${BASE}/${portal}#/`);
    await pg.waitForSelector("#main h1", { timeout: 20000 });
    return pg;
  }
  async function visit(pg, hash) {
    await pg.evaluate((h) => { location.hash = h; }, hash);
    await pg.waitForFunction(() => !document.querySelector("#main[aria-busy]") && document.querySelector("#main h1, #main .page-head"), null, { timeout: 15000 }).catch(() => {});
    await sleep(250);
  }
  async function menu(pg) {
    return pg.evaluate(() => [...new Set([...document.querySelectorAll(".sidenav a[href^='#/'], .tabbar a[href^='#/']")].map((a) => a.getAttribute("href")))]);
  }

  await test("RF1 every menu page in both portals has Refresh, on a computer and a phone", async () => {
    const missing = [];
    for (const [client, portal] of [[admin, "admin"], [org, "organiser"]]) {
      for (const width of [1280, 390]) {
        const pg = await open(client, portal, width);
        let pages = await menu(pg);
        if (portal === "organiser") pages = [...pages, `#/events/${SEED.events.paid.id}`, `#/events/${SEED.events.paid.id}/tickets`, `#/events/${SEED.events.paid.id}/orders`];
        for (const h of pages) {
          await visit(pg, h);
          const ok = await pg.evaluate((sel) => { const b = document.querySelector(sel); if (!b) return false; const r = b.getBoundingClientRect(); return r.width > 0 && r.right <= innerWidth + 1; }, BTN);
          if (!ok) missing.push(`${portal} ${h} @${width}`);
        }
        await pg.context().close();
      }
    }
    assert(!missing.length, "no Refresh on: " + missing.join(", "));
  });

  await test("RF2 Refresh loads the page again in place: new data, no reload, same scroll", async () => {
    const pg = await open(admin, "admin", 1280);
    await visit(pg, "#/support");
    await pg.evaluate(() => { window.__stay = 1; });
    const subject = `Refresh check ${stamp}`;
    php(`insert('support_cases', ['id' => uuid(), 'reference' => 'SUP-RF' . strtoupper(bin2hex(random_bytes(3))), 'email' => 'rf-' . bin2hex(random_bytes(3)) . '@example.test', 'category' => 'tickets',
      'subject' => $argv[2], 'body' => 'Checking the Refresh button.', 'status' => 'open', 'source' => 'web', 'created_at' => now_iso(), 'updated_at' => now_iso()]);`, subject);
    assert(!(await pg.textContent("#main")).includes(subject), "shown before refreshing");
    await pg.setViewportSize({ width: 1280, height: 500 });
    const y0 = await pg.evaluate(() => { scrollTo(0, 200); return scrollY; });
    // click without Playwright's scroll-into-view, which would move the page itself
    await pg.$eval(BTN, (b) => b.click());
    await pg.waitForFunction((s) => document.querySelector("#main").textContent.includes(s), subject, { timeout: 10000 });
    await pg.waitForSelector(".toast", { timeout: 5000 });
    const after = await pg.evaluate(() => ({ stay: window.__stay, y: scrollY, toast: [...document.querySelectorAll(".toast")].map((t) => t.textContent).join(" "), btn: !!document.querySelector("#main [data-page-refresh]") }));
    assert(after.stay === 1, "the whole page was reloaded");
    assert(Math.abs(after.y - y0) <= 4, `scroll moved from ${y0} to ${after.y}`);
    assert(/Up to date/.test(after.toast) && after.btn, JSON.stringify(after));
    await pg.context().close();
  });

  await test("RF3 filters stay as they were", async () => {
    const pg = await open(admin, "admin", 1280);
    await pg.evaluate(() => sessionStorage.setItem("adm_ev", "published"));
    await visit(pg, "#/events");
    const chosen = () => pg.evaluate(() => document.querySelector('#main [data-f][aria-pressed="true"]')?.dataset.f);
    assert((await chosen()) === "published", "filter not applied: " + (await chosen()));
    await pg.click(BTN);
    await pg.waitForSelector(".toast", { timeout: 10000 });
    assert((await chosen()) === "published" && (await pg.evaluate(() => location.hash)) === "#/events", "filter lost: " + (await chosen()));
    await pg.context().close();
  });

  await test("RF4 typed and not saved: Refresh asks first; Cancel keeps the text", async () => {
    const pg = await open(org, "organiser", 1280);
    await visit(pg, "#/events/new");
    const field = await pg.$("#main form input[type=text], #main form input:not([type]), #main form textarea");
    assert(field, "no text field on the new event page");
    await field.fill(`Draft ${stamp}`);
    await pg.click(BTN);
    await pg.waitForSelector("dialog[open]", { timeout: 5000 });
    assert(/Refresh this page/.test(await pg.textContent("dialog[open]")), "no question asked");
    await pg.click("dialog[open] [data-close]");
    await sleep(300);
    assert((await field.inputValue()) === `Draft ${stamp}`, "the text was lost after Cancel");
    await pg.click(BTN);
    await pg.waitForSelector("dialog[open]", { timeout: 5000 });
    await pg.click("dialog[open] form[data-f] button:not([data-close])");
    await pg.waitForSelector(".toast", { timeout: 10000 });
    const now = await pg.evaluate(() => [...document.querySelectorAll("#main form input, #main form textarea")].map((x) => x.value));
    assert(!now.includes(`Draft ${stamp}`), "not refreshed after confirming");
    await pg.context().close();
  });

  await test("RF5 on a phone: an icon button of at least 40 px, still named Refresh", async () => {
    const pg = await open(org, "organiser", 390);
    await visit(pg, "#/events");
    const b = await pg.evaluate((sel) => { const el = document.querySelector(sel); const r = el.getBoundingClientRect(); return { w: r.width, h: r.height, name: el.getAttribute("aria-label"), wide: document.documentElement.scrollWidth - innerWidth }; }, BTN);
    assert(b.w >= 40 && b.h >= 40 && /Refresh/.test(b.name) && b.wide <= 1, JSON.stringify(b));
    await pg.context().close();
  });

  await br.close();
  if (errors.length) { failures++; console.log("FAIL  page errors  " + errors.slice(0, 5).join(" | ")); }
}

main().catch((e) => { failures++; console.log("FAIL  setup  " + e.message); })
  .finally(() => { console.log(`\n${passes} passed, ${failures} failed`); process.exit(failures ? 1 : 0); });
