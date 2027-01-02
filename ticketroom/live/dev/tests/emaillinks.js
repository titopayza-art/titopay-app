// Every email TicketRoom sends, EL1-EL3. All templates are rendered from their
// samples (Admin > Emails) and checked:
//   EL1 every link points somewhere real: a page that exists, a portal page
//       the portal knows (its route list in the portal's script), an event
//       tab that exists, an https address that is not a test address
//   EL2 the words read cleanly: no em dash, no exclamation mark, no generic
//       filler words, no undefined, null, NaN or {placeholder} left in
//   EL3 every template renders (none fails or comes back empty)
// Sample data (an event slug, an order reference, a token) is made up, so a
// link is checked for its shape and its route, not for its record.
//
//   TR_TEST_ADMIN_PASSWORD=... node tests/emaillinks.js <dir from serve.sh> [port]
const fs = require("fs");
const path = require("path");
const { Client, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: emaillinks.js <dir from serve.sh> [port]"); process.exit(2); }
const BASE = `http://localhost:${process.argv[3] || 8787}`;
const DATA = path.join(DIR, "ticketroom-data");
const ADMIN_PW = process.env.TR_TEST_ADMIN_PASSWORD;
if (!ADMIN_PW) { console.error("TR_TEST_ADMIN_PASSWORD is required"); process.exit(2); }
const APP = path.join(DIR, "public_html");
let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${String(e.message || e).slice(0, 3000)}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };

// Each portal's routes, read from its router([...]) list.
function routesOf(file) {
  const src = fs.readFileSync(path.join(APP, "assets", file), "utf8");
  // From "router([" to its matching "]".
  const start = src.lastIndexOf("router([") + 7;
  let depth = 0, end = start;
  for (let i = start; i < src.length; i++) { if (src[i] === "[") depth++; else if (src[i] === "]" && --depth === 0) { end = i; break; } }
  const list = src.slice(start, end + 1);
  return [...list.matchAll(/\["(\/[^"]*)",/g)].map((m) => new RegExp("^" + m[1].replace(/:(\w+)/g, "[^/]+") + "$"));
}
const TABS = (() => {
  const src = fs.readFileSync(path.join(APP, "assets/organiser.js"), "utf8");
  return [...src.match(/const TABS = (\[.*?\]);/)[1].matchAll(/\["([^"]*)",/g)].map((m) => m[1]);
})();
const PORTALS = { "/account": routesOf("account.js"), "/organisers": routesOf("organiser.js"), "/admin": routesOf("admin.js") };
// Links into email-only pages (password, email confirmation) work on every portal page (core.js emailLinkPage).
const EMAIL_ROUTES = [/^\/reset\/[^/]+(\?context=retail)?$/, /^\/verify\/[^/]+$/];
// Pages whose path carries a record (made up in the samples): the route must exist, not the record.
const DYNAMIC = [/^\/events\/[^/]+(\/tickets)?$/, /^\/orders\/[^/]+$/];
const HYPE = /\b(?:seamless(?:ly)?|elevate[sd]?|unlock (?:your|the|new)|effortless(?:ly)?|empower(?:s|ing)?|robust|world-class|game-chang\w*|next-level|cutting-edge|vibrant|curated|unforgettable|hassle-free|supercharge\w*|revolutioni[sz]\w*|delve|leverage)\b/i;

(async () => {
  const admin = new Client(BASE, DATA);
  await admin.staffLogin(ADMIN_EMAIL, ADMIN_PW);
  const list = (await admin.call("GET", "/api/admin/emails")).emails;
  const mails = [];
  const pageStatus = new Map();
  const status = async (p) => {
    if (!pageStatus.has(p)) { const r = await fetch(BASE + p, { redirect: "follow" }); pageStatus.set(p, r.status); }
    return pageStatus.get(p);
  };

  await test(`EL3 all ${list.length} email templates render`, async () => {
    const bad = [];
    for (const e of list) {
      const r = await fetch(`${BASE}/api/admin/emails/${encodeURIComponent(e.key)}/preview`, { headers: { cookie: admin.cookieHeader() } });
      const body = await r.text();
      if (r.status !== 200 || body.length < 200) { bad.push(`${e.key}: HTTP ${r.status}, ${body.length} bytes`); continue; }
      mails.push({ key: e.key, name: e.name, html: body, subject: e.subject || "", text: e.body || "" });
    }
    assert(list.length >= 60, `only ${list.length} templates listed`);
    assert(!bad.length, bad.join("\n  "));
  });

  await test("EL1 every link in every email points somewhere real", async () => {
    const bad = [];
    const base = new URL(BASE);
    for (const m of mails) {
      const urls = new Set([...m.html.matchAll(/href="([^"]+)"/g)].map((x) => x[1].replace(/&amp;/g, "&")));
      for (const x of (m.text + "\n" + m.html.replace(/<[^>]+>/g, " ")).matchAll(/https?:\/\/[^\s"'<>)\]]+/g)) urls.add(x[0].replace(/&amp;/g, "&").replace(/[.,;:]+$/, ""));
      for (const raw of urls) {
        const at = `${m.key}: ${raw}`;
        if (/^mailto:/.test(raw)) { if (!/^mailto:[^@\s]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(raw)) bad.push(`${at} (bad email link)`); continue; }
        if (/undefined|null|NaN|\{|\}|%7B/.test(raw)) { bad.push(`${at} (placeholder left in)`); continue; }
        let u; try { u = new URL(raw, BASE); } catch { bad.push(`${at} (not an address)`); continue; }
        if (u.host !== base.host) {
          if (u.protocol !== "https:") bad.push(`${at} (not https)`);
          if (/(^|\.)(example\.(com|org|net)|localhost|test|local)$/.test(u.hostname)) bad.push(`${at} (test address)`);
          continue;
        }
        if (/^\/api\//.test(u.pathname)) continue; // images and files the email shows: checked by the page tests
        if (u.pathname === "/organiser" || u.pathname.startsWith("/organiser/")) { bad.push(`${at} (old /organiser address: use /organisers)`); continue; }
        const route = u.hash.replace(/^#/, "");
        if (PORTALS[u.pathname] && route.startsWith("/")) {
          if (EMAIL_ROUTES.some((re) => re.test(route))) continue;
          const pathOnly = route.split("?")[0];
          if (!PORTALS[u.pathname].some((re) => re.test(pathOnly))) { bad.push(`${at} (the ${u.pathname} portal has no page ${pathOnly})`); continue; }
          const tab = pathOnly.match(/^\/events\/[^/]+\/([^/]+)/);
          if (u.pathname === "/organisers" && tab && !TABS.includes(tab[1])) bad.push(`${at} (no event tab "${tab[1]}")`);
          continue;
        }
        if (route.startsWith("/") && !["/scan", "/retail"].includes(u.pathname)) { bad.push(`${at} (${u.pathname} has no #/ pages)`); continue; }
        if (route.startsWith("/") && !EMAIL_ROUTES.some((re) => re.test(route)) && route !== "/link") { bad.push(`${at} (${u.pathname} does not open #${route})`); continue; }
        if (DYNAMIC.some((re) => re.test(u.pathname))) continue;
        const s = await status(u.pathname);
        if (s !== 200) bad.push(`${at} (page answers ${s})`);
      }
    }
    assert(mails.length, "no emails rendered");
    assert(!bad.length, `${bad.length} link(s):\n  ${[...new Set(bad)].join("\n  ")}`);
  });

  await test("EL2 the words in every email read cleanly", async () => {
    const bad = [];
    for (const m of mails) {
      const words = m.html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<\/?(?:a|b|strong|em|span|i|u|small)\b[^>]*>/g, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/https?:\/\/[^\s<]+?(?=[.,]?(?:\s|$))/g, "LINK").replace(/\s+/g, " ");
      if (/—/.test(words)) bad.push(`${m.key}: em dash "${words.match(/.{0,30}—.{0,30}/)[0]}"`);
      if (/!/.test(words)) bad.push(`${m.key}: exclamation mark "${words.match(/.{0,30}!.{0,10}/)[0]}"`);
      const h = words.match(HYPE); if (h) bad.push(`${m.key}: filler word "${h[0]}"`);
      const left = words.match(/\b(?:undefined|null|NaN)\b|\[object|\{\{?\s*\w+\s*\}?\}|\$\w+\b|R\s?NaN|Invalid Date/); if (left) bad.push(`${m.key}: left-over "${left[0]}"`);
      if (/\s{2,}[.,]|\s[.,](?!\d)/.test(words.replace(/\s+/g, " "))) bad.push(`${m.key}: space before a full stop or comma "${words.replace(/\s+/g, " ").match(/.{0,30}\s[.,](?!\d).{0,10}/)?.[0]}"`);
    }
    assert(!bad.length, `${bad.length} problem(s):\n  ${bad.join("\n  ")}`);
  });

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
