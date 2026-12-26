// Sign in with Google on every sign-in and sign-up screen, G1-G2:
//   G1 switched on (Admin portal, Integrations, Google): "Continue with Google"
//      shows on the home page sign-in, the customer portal (sign in and create
//      account), the organiser portal (sign in and start selling) and MOVE alerts
//   G2 switched off: the button is not shown anywhere, and the setting is left off
//
//   node tests/googlebtn.js <dir from serve.sh> [port]
const path = require("path");
const { chromium, devices } = require("playwright");
const { Client, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const BASE = `http://localhost:${process.argv[3] || 8787}`;
const PW = process.env.TR_TEST_ADMIN_PASSWORD;
let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const SCREENS = [["home page, Sign in", "/", "Sign in"], ["customer portal, Sign in", "/account", "Sign in"], ["customer portal, Create account", "/account", "Create account"],
  ["organiser portal, Sign in", "/organisers", "Sign in"], ["organiser portal, Start selling", "/organisers", "Start selling"], ["MOVE, Get MOVE alerts", "/move", "Get MOVE alerts"]];

(async () => {
  const admin = new Client(BASE, path.join(DIR, "ticketroom-data")); await admin.staffLogin(ADMIN_EMAIL, PW);
  const google = (values) => admin.call("PUT", "/api/admin/integrations/google", { currentPassword: PW, values });
  const browser = await chromium.launch();
  const shown = async () => {
    const out = {};
    for (const [label, url, btn] of SCREENS) {
      const ctx = await browser.newContext({ ...devices["iPhone 13"] }); const p = await ctx.newPage();
      await p.goto(BASE + url, { waitUntil: "domcontentloaded" });
      const scope = p.locator("main, header");
      const target = scope.getByRole("button", { name: btn, exact: true }).or(scope.getByRole("link", { name: btn, exact: true })).first();
      await target.waitFor({ timeout: 15000 });
      const accept = p.getByRole("button", { name: "Accept all" }); if (await accept.count()) await accept.first().click();
      await target.click();
      await p.getByText("Continue with Google").first().waitFor({ timeout: 4000 }).catch(() => {});
      out[label] = (await p.getByText("Continue with Google").count()) > 0;
      await ctx.close();
    }
    return out;
  };
  try {
    await test("G1 switched on: Continue with Google on every sign-in and sign-up screen", async () => {
      await google({ enabled: "on", clientId: "1234567890-test.apps.googleusercontent.com", clientSecret: "local-test-only" });
      assert((await (await fetch(BASE + "/api/config")).json()).googleSignIn === true, "site settings say Google is off");
      const s = await shown(); const missing = Object.keys(s).filter((k) => !s[k]);
      assert(!missing.length, `missing on: ${missing.join(", ")}`);
    });
    await test("G2 switched off: no Google button anywhere", async () => {
      await google({ enabled: "off" });
      assert((await (await fetch(BASE + "/api/config")).json()).googleSignIn === false, "site settings still say Google is on");
      const s = await shown(); const extra = Object.keys(s).filter((k) => s[k]);
      assert(!extra.length, `still shown on: ${extra.join(", ")}`);
    });
  } finally {
    await google({ enabled: "off" }).catch(() => {});
    await browser.close();
  }
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
