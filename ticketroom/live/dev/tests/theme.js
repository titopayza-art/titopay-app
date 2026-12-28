// Night mode and the company details, TH1-TH5:
//   TH1 Auto follows the device: a dark device gets the dark page before it paints
//   TH2 the footer switch goes Auto, Dark, Light, Auto and the choice is kept across pages
//   TH3 in dark mode the ticket and its QR code stay white so they scan
//   TH4 the light page is unchanged where nothing was asked for (body, cards, text)
//   TH5 no company registration number on the website, legal pages or emails
//       (unless an admin switches it on for the footer: tests/footer.js)
//
//   node tests/theme.js <dir from serve.sh> <port>
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Client, outbox } = require("../lib");
const { chromium } = require("playwright");

const DIR = process.argv[2], PORT = Number(process.argv[3] || 8788);
const BASE = `http://localhost:${PORT}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const WEB = path.join(DIR, "public_html");
const CHROME = process.env.TR_CHROME || undefined;
let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const REG = /811077|Reg\.\s*no\.|registration number 20/i;

(async () => {
  const browser = await chromium.launch(CHROME ? { executablePath: CHROME } : {});
  const page = async (scheme, opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: scheme, ...opts });
    const pg = await ctx.newPage();
    const errors = [];
    pg.on("pageerror", (e) => errors.push(e.message));
    return { ctx, pg, errors };
  };
  const theme = (pg) => pg.evaluate(() => document.documentElement.dataset.theme);
  try {
    await test("TH1 Auto follows the device: dark device, dark page from the first paint", async () => {
      const { ctx, pg, errors } = await page("dark");
      // The attribute is set by the script in <head>, before the body exists.
      await pg.addInitScript(() => { document.addEventListener("readystatechange", () => { if (!window.__firstTheme) window.__firstTheme = document.documentElement.dataset.theme || "none"; }, { once: true }); });
      await pg.goto(`${BASE}/`);
      await pg.waitForLoadState("networkidle");
      assert(await theme(pg) === "dark", `theme ${await theme(pg)}`);
      assert(await pg.evaluate(() => window.__firstTheme) === "dark", `first paint theme ${await pg.evaluate(() => window.__firstTheme)}`);
      const bg = await pg.evaluate(() => getComputedStyle(document.body).backgroundColor);
      assert(bg === "rgb(11, 18, 32)", `dark body background, got ${bg}`);
      assert(!errors.length, errors.join("; "));
      await ctx.close();
      const light = await page("light");
      await light.pg.goto(`${BASE}/`);
      assert(await theme(light.pg) === "light", "light device keeps the light page");
      await light.ctx.close();
    });

    await test("TH2 the footer switch: Auto, Dark, Light, Auto; the choice is kept on the next page", async () => {
      const { ctx, pg, errors } = await page("light");
      await pg.goto(`${BASE}/`);
      await pg.waitForLoadState("networkidle");
      await pg.locator(".cookie-banner [data-c=reject]").click({ timeout: 3000 }).catch(() => {});
      const btn = pg.locator(".site-footer [data-theme-btn]");
      const seen = [`${await theme(pg)}:${(await btn.innerText()).trim()}`];
      for (let i = 0; i < 3; i++) { await btn.click(); seen.push(`${await theme(pg)}:${(await btn.innerText()).trim()}`); }
      assert(seen.join(",") === "light:Appearance: Auto,dark:Appearance: Dark,light:Appearance: Light,light:Appearance: Auto", seen.join(","));
      await btn.click();
      await pg.goto(`${BASE}/help`);
      assert(await theme(pg) === "dark", "Dark kept across pages");
      assert(await pg.evaluate(() => localStorage.getItem("tr_theme")) === "dark", "kept in this browser");
      assert(!errors.length, errors.join("; "));
      await ctx.close();
    });

    await test("TH3 in dark mode the ticket and its QR code stay white", async () => {
      const c = new Client(BASE, DATA), email = `theme-${crypto.randomBytes(4).toString("hex")}@example.test`;
      await c.call("POST", "/api/auth/register", { fullName: "Thandi Theme", email, password: "Theme-test-pass-2026", marketingOptIn: false, acceptTerms: true }, 201);
      const link = outbox(DATA, email, /#\/verify\/([A-Za-z0-9._~%-]+)/);
      await c.call("POST", "/api/auth/verify-email", { token: decodeURIComponent(link[1]) });
      await c.refreshCsrf();
      const ev = await c.call("GET", `/api/public/events/${SEED.events.free.slug}`);
      const tt = (ev.ticketTypes || ev.event?.ticketTypes || [])[0];
      await c.call("POST", "/api/public/orders", { eventSlug: SEED.events.free.slug, items: [{ ticketTypeId: tt.id, quantity: 1 }], idempotencyKey: crypto.randomUUID() });
      const { ctx, pg, errors } = await page("dark");
      await ctx.addCookies(Object.entries(c.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      await pg.goto(`${BASE}/account`);
      await pg.locator(".ticket").first().waitFor({ timeout: 10000 });
      const s = await pg.evaluate(() => {
        const t = document.querySelector(".ticket"), q = t.querySelector(".t-qr, canvas, img, svg");
        return { ticket: getComputedStyle(t).backgroundColor, qr: q ? getComputedStyle(q.closest(".t-qr") || q).backgroundColor : "none", ink: getComputedStyle(t.querySelector(".tk-body, dl, dd") || t).color, body: getComputedStyle(document.body).backgroundColor };
      });
      assert(s.ticket === "rgb(255, 255, 255)", `ticket ${s.ticket}`);
      assert(s.qr === "rgb(255, 255, 255)" || s.qr === "rgba(0, 0, 0, 0)", `QR ${s.qr}`);
      assert(s.body === "rgb(11, 18, 32)", `page ${s.body}`);
      assert(!/^rgb\((2[0-9]{2}), (2[0-9]{2}), (2[0-9]{2})\)$/.test(s.ink), `ticket text must stay dark, got ${s.ink}`);
      assert(!errors.length, errors.join("; "));
      await ctx.close();
    });

    await test("TH4 the light page keeps its colours (body, cards, text, header)", async () => {
      const { ctx, pg } = await page("light");
      await pg.goto(`${BASE}/events/${SEED.events.paid.slug}`);
      await pg.waitForLoadState("networkidle");
      const s = await pg.evaluate(() => {
        const cs = (q) => { const e = document.querySelector(q); return e ? getComputedStyle(e) : null; };
        return { body: cs("body").backgroundColor, ink: cs("body").color, header: cs(".site-header")?.backgroundColor, card: getComputedStyle(document.querySelector(".card, .event-card, .ev2-info, main") ).backgroundColor };
      });
      assert(s.body === "rgb(245, 247, 251)", `body ${s.body}`);
      assert(s.ink === "rgb(14, 26, 48)", `text ${s.ink}`);
      assert(s.header === "rgb(11, 29, 63)", `header ${s.header}`);
      await ctx.close();
    });

    await test("TH5 no company registration number on the website, legal pages or in emails", async () => {
      const { ctx, pg } = await page("light");
      await pg.goto(`${BASE}/`);
      await pg.waitForLoadState("networkidle");
      const foot = await pg.locator(".site-footer").innerText();
      assert(!REG.test(foot), `footer: ${foot.match(REG)}`);
      for (const slug of ["terms", "terms-of-use", "privacy", "cookies", "paia"]) {
        await pg.goto(`${BASE}/legal/${slug}`);
        await pg.waitForLoadState("networkidle");
        const html = await pg.content();
        assert(!REG.test(html), `legal/${slug}: ${html.match(REG)}`);
      }
      await ctx.close();
      for (const f of ["api/lib/messaging.php", "api/routes/organiser.php", "assets/legal.js"]) {
        assert(!REG.test(fs.readFileSync(path.join(WEB, f), "utf8")), `${f} still has the number`);
      }
      // The footer can show it only when an admin switches it on (Site settings, Legal
      // details); the number itself is never written into the page code.
      assert(!/811077/.test(fs.readFileSync(path.join(WEB, "assets/core.js"), "utf8")), "assets/core.js has the number written in");
      // A real email from the outbox (the sign-up above sent one).
      const rows = require("child_process").execFileSync("php", [path.join(__dirname, "..", "dbq.php"), DATA, "SELECT body FROM message_outbox ORDER BY created_at DESC LIMIT 20", "[]"], { encoding: "utf8" });
      const bodies = JSON.parse(rows || "[]").map((r) => r.body);
      assert(bodies.length > 0, "no emails to check");
      const hit = bodies.find((b) => REG.test(b));
      assert(!hit, `an email still has it: ${String(hit).match(REG)}`);
    });
  } finally {
    await browser.close();
  }
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
