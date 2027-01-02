// The organiser guide, OG1-OG4:
//   OG1 a new organiser gets the guide email once, after confirming their email
//   OG2 a second organisation, or the confirmation link opened again, sends no second guide
//   OG3 an organiser with a confirmed email who adds an organisation gets it once
//   OG4 in a browser: the guide page in the organiser portal, on a phone and a laptop
//
//   node tests/orgguide.js <dir from serve.sh> [port]
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const { Client, sql, outbox } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: orgguide.js <dir from serve.sh> [port]"); process.exit(2); }
const BASE = `http://localhost:${process.argv[3] || 8787}`;
const DATA = path.join(DIR, "ticketroom-data");
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const stamp = Date.now();
const PRELUDE = `error_reporting(E_ALL); require $argv[1] . '/public_html/api/bootstrap.php'; tr_load(); tr_load_routes();
function out($v) { echo json_encode($v, JSON_UNESCAPED_SLASHES); }
`;
const php = (code, ...args) => { const o = execFileSync("php", ["-r", PRELUDE + code, DIR, ...args.map(String)], { encoding: "utf8" }); try { return JSON.parse(o || "null"); } catch { return o; } };
const guides = (to) => sql(DATA, "SELECT subject, body FROM message_outbox WHERE lower(to_address) = lower(?) AND subject = 'Your TicketRoom organiser guide'", [to]);
const pw = () => `Tst-${crypto.randomBytes(12).toString("base64url")}`;

(async () => {
  const email = `guide-a+${stamp}@example.test`;
  const org = new Client(BASE, DATA);
  let token = null;

  await test("OG1 a new organiser gets the guide once, after confirming their email", async () => {
    await org.call("POST", "/api/organiser/signup", { fullName: "Guide Tester", email, password: pw(), organisation: `Guide Events ${stamp}`, acceptTerms: true }, 201);
    assert(guides(email).length === 0, "sent before the email was confirmed");
    token = decodeURIComponent(outbox(DATA, email, /#\/verify\/([A-Za-z0-9._~%-]+)/)[1]);
    await org.call("POST", "/api/auth/verify-email", { token });
    await org.refreshCsrf();
    const g = guides(email);
    assert(g.length === 1, `guide emails: ${g.length}`);
    const b = g[0].body;
    assert(b.includes(`Guide Events ${stamp}`) && b.includes("/organisers#/guide") && b.includes("Verification") && b.includes("daily calendar") && b.includes("/scan"), b);
    assert(!/[—!]/.test(b.replace(/https?:\/\/\S+/g, "")), "em dash or exclamation mark in the email");
  });

  await test("OG2 a second organisation, or the link opened again, sends no second guide", async () => {
    await org.call("POST", "/api/auth/verify-email", { token });
    await org.call("POST", "/api/organiser/apply", { name: `Second Guide Co ${stamp}`, contactEmail: email }, 201);
    assert(guides(email).length === 1, `guide emails: ${guides(email).length}`);
  });

  await test("OG3 a confirmed organiser who adds an organisation gets it once", async () => {
    // As after a Google sign-up on the organiser portal: confirmed, no organisation yet.
    const e3 = `guide-g+${stamp}@example.test`, p3 = pw();
    php(`$now = now_iso(); insert('users', ['id' => uuid(), 'email' => $argv[2], 'email_key' => email_key($argv[2]), 'full_name' => 'Google Guide', 'password_hash' => hash_secret($argv[3]), 'status' => 'active', 'account_type' => 'organiser', 'email_verified_at' => $now, 'created_at' => $now, 'updated_at' => $now]); out(true);`, e3, p3);
    const c = new Client(BASE, DATA);
    await c.login(e3, p3, "organiser");
    assert(guides(e3).length === 0, "sent before there was an organisation");
    await c.call("POST", "/api/organiser/apply", { name: `Google Guide Co ${stamp}`, contactEmail: e3 }, 201);
    assert(guides(e3).length === 1 && guides(e3)[0].body.includes(`Google Guide Co ${stamp}`), `guide emails: ${guides(e3).length}`);
    await c.call("POST", "/api/organiser/apply", { name: `Google Guide Two ${stamp}`, contactEmail: e3 }, 201);
    assert(guides(e3).length === 1, "a second organisation sent another guide");
    // The template is listed for staff under Emails, with a preview.
    assert(php(`out(tpl('organiserGuide', ['name' => 'A B', 'organiser' => 'X'])['subject']);`) === "Your TicketRoom organiser guide", "template");
  });

  await test("OG4 in a browser: the guide page on a phone and a laptop", async () => {
    let chromium; try { ({ chromium } = require("playwright")); } catch { throw new Error("playwright is not installed"); }
    const browser = await chromium.launch({ executablePath: CHROME });
    try {
      for (const width of [390, 1280]) {
        const ctx = await browser.newContext({ viewport: { width, height: 900 } });
        await ctx.addInitScript(() => { try { localStorage.setItem("tr_consent", JSON.stringify({ v: 1, at: new Date().toISOString(), functional: false, analytics: false })); } catch {} });
        await ctx.addCookies(Object.entries(org.cookies).map(([name, value]) => ({ name, value, url: BASE })));
        await ctx.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
        const page = await ctx.newPage();
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        await page.goto(BASE + "/organisers#/");
        await page.waitForSelector(".checklist", { timeout: 15000 });
        await page.click(".checklist a[href='#/guide']");
        await page.waitForSelector(".og-steps", { timeout: 15000 });
        const info = await page.evaluate(() => ({
          title: document.querySelector(".page-head h1")?.textContent,
          phases: [...document.querySelectorAll(".og-phase h2")].map((h) => h.textContent),
          steps: document.querySelectorAll(".og-steps li").length,
          links: [...document.querySelectorAll(".og-go")].map((a) => a.getAttribute("href")),
          print: !!document.querySelector("[data-print]"),
          menu: !!document.querySelector("#sidenav a[href='#/guide']"),
          sideways: document.documentElement.scrollWidth > window.innerWidth + 1,
          text: document.querySelector("main")?.innerText || "",
        }));
        assert(info.title === "Organiser guide", `title ${info.title}`);
        assert(["Before you sell", "Build and publish", "Sell", "Event day", "Money"].every((p) => info.phases.includes(p)), info.phases.join(","));
        assert(info.steps >= 14 && info.links.includes("#/verification") && info.links.includes("#/events/new") && info.links.includes("#/posters"), JSON.stringify(info.links));
        assert(info.print && info.menu, "print button or menu link missing");
        assert(!info.sideways, `scrolls sideways at ${width}`);
        assert(!/[—!]/.test(info.text), "em dash or exclamation mark on the page");
        assert(!errors.length, errors.join(" | "));
        await page.click(".og-go[href='#/verification']");
        await page.waitForFunction(() => location.hash === "#/verification");
        await ctx.close();
      }
    } finally { await browser.close(); }
  });

  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures) process.exit(1);
  console.log("All organiser guide tests passed.");
})().catch((e) => { console.error(e); process.exit(1); });
