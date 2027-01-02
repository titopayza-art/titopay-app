// The company line at the foot of every page, set in admin (Site settings,
// Legal details). Against a local instance from dev/serve.sh:
//   TR_TEST_ADMIN_PASSWORD=... node tests/footer.js <dir> <port>
//
//   FT1 by default the footer reads "© <year> TicketRoom (Pty) Ltd" and
//       nothing more: no registration number
//   FT2 admin switches the registration number on and adds a line; the
//       footer shows both on a phone, the admin preview matches, the line
//       is text only (no markup), and switching back restores the default
const path = require("path");
const { chromium } = require("playwright");
const { Client, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = process.argv[3] || "8640";
const BASE = `http://localhost:${PORT}`;
const DATA = path.join(DIR, "ticketroom-data");
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const ADMIN_PW = process.env.TR_TEST_ADMIN_PASSWORD;

let passes = 0, failures = 0;
async function test(name, fn) {
  try { await fn(); passes++; console.log(`PASS  ${name}`); }
  catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); }
}
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const YEAR = new Date().getFullYear();

(async () => {
  if (!ADMIN_PW) { console.error("Set TR_TEST_ADMIN_PASSWORD."); process.exit(1); }
  const admin = new Client(BASE, DATA);
  await admin.staffLogin(ADMIN_EMAIL, ADMIN_PW);
  const keep = (await admin.call("GET", "/api/admin/settings")).settings.legal;
  const browser = await chromium.launch({ executablePath: CHROME });
  const footerText = async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const p = await ctx.newPage();
    await p.goto(`${BASE}/about`);
    await p.waitForSelector("[data-legal-identity]");
    await p.waitForTimeout(600);
    // The parts are separate (the dots between them are drawn by the stylesheet).
    const t = await p.$eval("[data-legal-identity]", (x) => (x.children.length ? [...x.children].map((c) => c.textContent.trim()).join(" · ") : x.textContent.trim()));
    const wraps = await p.$eval("[data-legal-identity]", (x) => x.getBoundingClientRect().right <= document.documentElement.clientWidth + 1);
    await ctx.close();
    return { t, wraps };
  };

  try {
    await test("FT1 the default footer line is the company name only", async () => {
      await admin.call("PUT", "/api/admin/settings/legal", { ...keep, showRegistration: false, footerNote: "" });
      const { t } = await footerText();
      assert(t === `© ${YEAR} TicketRoom (Pty) Ltd`, `footer: ${t}`);
    });

    await test("FT2 admin shows the registration number and adds a line; switching back restores it", async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await ctx.addCookies(Object.entries(admin.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      const p = await ctx.newPage();
      await p.goto(`${BASE}/admin#/site`);
      await p.waitForSelector("#f-lg [name=showRegistration]", { timeout: 15000 });
      await p.check("#f-lg [name=showRegistration]");
      await p.fill("#lg-f", "A <b>sister</b> company");
      const preview = (await p.textContent("[data-lg-preview]")).trim();
      assert(preview === `© ${YEAR} TicketRoom (Pty) Ltd · Reg. no. ${keep.registrationNumber} · A <b>sister</b> company`, `preview: ${preview}`);
      await p.click("#f-lg button.btn-dark");
      await p.waitForFunction(() => /Legal details saved/.test(document.body.innerText), null, { timeout: 10000 });
      await ctx.close();
      const saved = (await admin.call("GET", "/api/admin/settings")).settings.legal;
      assert(saved.showRegistration === true && saved.footerNote === "A <b>sister</b> company", `saved: ${JSON.stringify(saved)}`);
      const on = await footerText();
      assert(on.t === preview, `footer: ${on.t}`);
      assert(on.wraps, "the footer line runs off a phone screen");
      await admin.call("PUT", "/api/admin/settings/legal", { ...saved, showRegistration: false, footerNote: "" });
      const off = await footerText();
      assert(off.t === `© ${YEAR} TicketRoom (Pty) Ltd`, `after switching back: ${off.t}`);
    });
  } finally {
    await admin.call("PUT", "/api/admin/settings/legal", keep).catch(() => {});
    await browser.close();
  }

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
