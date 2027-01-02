// Private events: an organiser shares an event only by its link; it is never
// listed in public.
//
//   TR_TEST_ADMIN_PASSWORD=... node ticketroom/live/dev/tests/private.js <dir from serve.sh> [port]
//
// PV1 created private: the address has a long random part; admin review and publishing work as usual
// PV2 not listed anywhere public: events list and search, cities, sitemap, artists, chat assistant,
//     retail shops; the page itself opens from the link, says it is private, and asks search engines
//     to leave it out (the link preview still works)
// PV3 booking from the link works like any event
// PV4 make public (listed, same link) and private again (new link, old one stops, not featured);
//     a new private link; only owners and managers; not when the event is over
// PV5 kept out of TicketRoom's own marketing: no featuring, no social posts, no paid promotion
// PV6 portal on a phone: the create form choice, the share card switch and new link, the event page note
//
// The events made here are marked as test events and cancelled at the end, so
// no other suite or report sees them.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const { chromium, devices } = require("playwright");
const { Client, sql, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = process.argv[3] || "8640";
const BASE = `http://localhost:${PORT}`;
const CHROME = process.env.TR_CHROME || undefined;
if (!process.argv[2] || !fs.existsSync(path.join(DIR, "seed.json"))) { console.error("usage: private.js <dir from serve.sh> [port]"); process.exit(2); }
const SEED = JSON.parse(fs.readFileSync(path.join(DIR, "seed.json"), "utf8"));
const DATA = path.join(DIR, "ticketroom-data");
const ADMIN_PW = process.env.TR_TEST_ADMIN_PASSWORD;

let failures = 0, passes = 0;
async function test(name, fn) {
  try { await fn(); passes++; console.log(`PASS  ${name}`); }
  catch (e) { failures++; console.log(`FAIL  ${name}  ${String(e.message || e).split("\n")[0].slice(0, 400)}`); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };
const one = (q, p = []) => sql(DATA, q, p)[0];
const stamp = Date.now().toString(36);
const PRELUDE = `error_reporting(E_ALL); require $argv[1] . '/public_html/api/bootstrap.php'; tr_load(); tr_load_routes();
function out($v) { echo json_encode($v, JSON_UNESCAPED_SLASHES); }
`;
const php = (code, ...args) => { const o = execFileSync("php", ["-r", PRELUDE + code, DIR, ...args.map(String)], { encoding: "utf8" }); try { return JSON.parse(o || "null"); } catch { return o; } };
const status = async (p) => { try { await p; return 200; } catch (e) { const m = String(e.message).match(/-> (\d{3})/); return m ? Number(m[1]) : 0; } };
const inDays = (d, h = 19) => { const t = new Date(Date.now() + d * 86400000); t.setUTCHours(h - 2, 0, 0, 0); return t.toISOString(); };
const ORGID = SEED.organiser.orgId;
const confirmIt = async (p) => { await p.waitForSelector("dialog[open]", { timeout: 5000 }); await p.click("dialog[open] form[data-f] button:not([data-close])"); };
const made = [];

(async () => {
  const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, ADMIN_PW);
  const cust = new Client(BASE, DATA); await cust.login(SEED.customer.email, SEED.customer.password, "customer");
  const guest = new Client(BASE, DATA); await guest.refreshCsrf();
  const TITLE = `Garden party ${stamp}`;
  const ARTIST = `Quiet Quartet ${stamp}`;
  const body = { category: "music", venueName: "The Old Biscuit Hall", address: "375 Albert Road, Woodstock", city: "Cape Town", province: "Western Cape",
    startsAt: inDays(10), endsAt: inDays(10, 23), description: "A private evening for invited guests. (Local test data.)", summary: "Invited guests only",
    title: TITLE, isFree: true, capacity: 80, lineup: ARTIST };
  const E = (id) => `/api/organiser/${ORGID}/events/${id}`;
  const listed = async (q) => (await guest.call("GET", `/api/public/events?q=${encodeURIComponent(q)}`)).events.map((e) => e.id);
  let ev, slug0;
  const browser = await chromium.launch(CHROME ? { executablePath: CHROME } : {});
  try {
    await test("PV1 created private: long random address; review and publishing work as usual", async () => {
      ev = (await org.call("POST", `/api/organiser/${ORGID}/events`, { ...body, isPrivate: true }, 201)).event; made.push(ev.id);
      assert(Number(ev.is_private) === 1, "not private: " + ev.is_private);
      const rand = ev.slug.split("-").pop();
      assert(/^[a-z0-9]{16}$/.test(rand), "short random part: " + ev.slug);
      await org.call("POST", `${E(ev.id)}/submit`, {});
      await admin.call("POST", `/api/admin/events/${ev.id}/status`, { action: "publish" });
      const r = one("SELECT status, is_private, slug FROM events WHERE id = ?", [ev.id]);
      assert(r.status === "published" && Number(r.is_private) === 1 && r.slug === ev.slug, JSON.stringify(r));
      // A public event made the usual way still gets the short address.
      const pub = (await org.call("POST", `/api/organiser/${ORGID}/events`, { ...body, title: `Open day ${stamp}`, startsAt: inDays(11), endsAt: inDays(11, 23) }, 201)).event; made.push(pub.id);
      assert(Number(pub.is_private) === 0 && /^[a-z0-9]{4}$/.test(pub.slug.split("-").pop()), "public event: " + pub.slug);
      const list = (await admin.call("GET", `/api/admin/events?q=${encodeURIComponent(TITLE)}`)).events || [];
      assert(list.some((x) => x.id === ev.id && Number(x.is_private) === 1), "admin list has no private flag");
      slug0 = ev.slug;
    });

    await test("PV2 not listed anywhere public; the link opens it, says private, and is left out of search engines", async () => {
      assert(!(await listed(TITLE)).includes(ev.id), "found by searching its name");
      assert(!(await listed(ARTIST)).includes(ev.id), "found by its line-up");
      const all = await guest.call("GET", "/api/public/events?city=Cape%20Town");
      assert(!all.events.some((e) => e.id === ev.id), "in the Cape Town list");
      const map = await fetch(`${BASE}/sitemap.xml`).then((r) => r.text());
      assert(map.includes("<urlset") && !map.includes(ev.slug), "in the sitemap");
      const art = await guest.call("GET", "/api/public/artists/trending");
      assert(!JSON.stringify(art).includes(ARTIST), "line-up act in trending artists");
      // The chat assistant: not by name or search, only by the exact address.
      const ai = php(`out(['byName' => ai_event_ref($argv[2]), 'bySlug' => ai_event_ref($argv[3])['id'] ?? null]);`, TITLE, ev.slug);
      assert(ai.byName === null && ai.bySlug === ev.id, "chat assistant: " + JSON.stringify(ai));
      const shop = php(`out(array_column(@retail_events_for(['id' => 'x', 'business_name' => 'x', 'ref' => 'x', 'sales_channels' => '[]', 'location_lat_e6' => null, 'location_lng_e6' => null])['events'], 'id'));`);
      assert(Array.isArray(shop) && !shop.includes(ev.id), "offered to retail shops");
      const pub = await guest.call("GET", `/api/public/events/${ev.slug}`);
      assert(pub.event.id === ev.id && Number(pub.event.is_private) === 1, "page by link: " + JSON.stringify(pub.event).slice(0, 120));
      const page = await fetch(`${BASE}/events/${ev.slug}`).then((r) => r.text());
      assert(/<meta name="robots" content="noindex, nofollow">/.test(page), "no noindex on the page");
      assert(!page.includes("application/ld+json") && page.includes('property="og:title"'), "search data or link preview wrong");
      // A public event's page is still indexed with its event data.
      const pubPage = await fetch(`${BASE}/events/${SEED.events.paid.slug}`).then((r) => r.text());
      assert(pubPage.includes("application/ld+json") && !pubPage.includes("noindex"), "public event page changed");
    });

    await test("PV3 booking from the private link works like any event", async () => {
      const tt = (await guest.call("GET", `/api/public/events/${ev.slug}`)).ticketTypes[0];
      assert(tt, "no ticket type");
      const r = await cust.call("POST", "/api/public/orders", { eventSlug: ev.slug, items: [{ ticketTypeId: tt.id, quantity: 1 }], idempotencyKey: crypto.randomUUID() });
      const ref = r.order?.reference || r.reference;
      const o = one("SELECT status, event_id FROM orders WHERE reference = ?", [ref]);
      assert(o && o.event_id === ev.id && ["paid", "confirmed"].includes(o.status), "order: " + JSON.stringify(o) + " " + JSON.stringify(r).slice(0, 160));
    });

    await test("PV4 public and private again, new link, who may change it, not once over", async () => {
      let r = await org.call("PUT", `${E(ev.id)}/visibility`, { private: false });
      assert(Number(r.event.is_private) === 0 && r.event.slug === slug0, "made public: " + JSON.stringify([r.event.is_private, r.event.slug]));
      assert((await listed(TITLE)).includes(ev.id), "public event not listed");
      // The same places that left it out now show it (so those checks mean something).
      assert((await listed(ARTIST)).includes(ev.id), "public event not found by its line-up");
      assert(JSON.stringify(await guest.call("GET", "/api/public/artists/trending")).includes(ARTIST), "public line-up act not in trending artists");
      assert(php(`out(ai_event_ref($argv[2])['id'] ?? null);`, TITLE) === ev.id, "chat assistant cannot find the public event");
      assert(php(`out(array_column(@retail_events_for(['id' => 'x', 'business_name' => 'x', 'ref' => 'x', 'sales_channels' => '[]', 'location_lat_e6' => null, 'location_lng_e6' => null])['events'], 'id'));`).includes(ev.id), "public event not offered to shops");
      assert((await fetch(`${BASE}/sitemap.xml`).then((x) => x.text())).includes(slug0), "public event not in the sitemap");
      assert(await status(org.call("POST", `${E(ev.id)}/private-link`, {})) === 409, "new link on a public event");
      sql(DATA, "UPDATE events SET featured = 1 WHERE id = ?", [ev.id]);
      r = await org.call("PUT", `${E(ev.id)}/visibility`, { private: true });
      const slug1 = r.event.slug;
      assert(Number(r.event.is_private) === 1 && slug1 !== slug0 && /-[a-z0-9]{16}$/.test(slug1), "made private: " + slug1);
      assert(Number(one("SELECT featured FROM events WHERE id = ?", [ev.id]).featured) === 0, "still featured");
      assert(await status(guest.call("GET", `/api/public/events/${slug0}`)) === 404, "old link still opens it");
      assert(!(await listed(TITLE)).includes(ev.id), "private event listed");
      r = await org.call("POST", `${E(ev.id)}/private-link`, {});
      const slug2 = r.event.slug;
      assert(slug2 !== slug1 && /-[a-z0-9]{16}$/.test(slug2), "new link: " + slug2);
      assert(await status(guest.call("GET", `/api/public/events/${slug1}`)) === 404, "replaced link still opens it");
      assert((await guest.call("GET", `/api/public/events/${slug2}`)).event.id === ev.id, "new link does not open it");
      // Tickets already bought are untouched.
      assert(Number(one("SELECT count(*) AS n FROM tickets WHERE event_id = ?", [ev.id]).n) >= 1, "tickets lost");
      // The choice is never guessed: a request without it changes nothing.
      assert(await status(org.call("PUT", `${E(ev.id)}/visibility`, {})) === 422, "no choice given, but accepted");
      assert(Number(one("SELECT is_private FROM events WHERE id = ?", [ev.id]).is_private) === 1, "changed without a choice");
      // Only the event's owners and managers; never customers.
      assert([401, 403, 404].includes(await status(cust.call("PUT", `${E(ev.id)}/visibility`, { private: false }))), "a customer changed it");
      const n = one("SELECT count(*) AS n FROM audit_log WHERE entity_id = ? AND action IN ('event.visibility','event.private_link_renewed')", [ev.id]).n;
      assert(Number(n) >= 3, "not audited: " + n);
      // An event that is over keeps its setting.
      const over = (await org.call("POST", `/api/organiser/${ORGID}/events`, { ...body, title: `Past dinner ${stamp}`, startsAt: inDays(12), endsAt: inDays(12, 23) }, 201)).event; made.push(over.id);
      sql(DATA, "UPDATE events SET status = 'completed' WHERE id = ?", [over.id]);
      assert(await status(org.call("PUT", `${E(over.id)}/visibility`, { private: true })) === 409, "changed after the event");
      ev.slug = slug2;
    });

    await test("PV5 kept out of TicketRoom's marketing: no featuring, social posts or paid promotion", async () => {
      assert(await status(admin.call("POST", `/api/admin/events/${ev.id}/status`, { action: "feature" })) === 409, "featured");
      assert(await status(admin.call("GET", `/api/admin/events/${ev.id}/social`)) === 409, "social posts made");
      const b = php(`$e = row('SELECT * FROM events WHERE id = ?', [$argv[2]]); $o = row('SELECT * FROM organisers WHERE id = ?', [$e['organiser_id']]); out(promo_blocked($o, $e));`, ev.id);
      assert(Array.isArray(b) && b[0] === "event_private", "promotion allowed: " + JSON.stringify(b));
    });

    await test("PV6 portal on a phone: create form choice, share card switch and new link, event page note", async () => {
      const ctx = await browser.newContext({ ...devices["iPhone 13"] });
      await ctx.addCookies(Object.entries(org.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      const p = await ctx.newPage();
      const errors = []; p.on("pageerror", (e) => errors.push(e.message));
      await p.goto(`${BASE}/organisers#/events/new`); await p.waitForSelector("#evf");
      assert(await p.locator('#evf input[name="visibility"][value="public"]').isChecked(), "public is not the default");
      assert(await p.locator('#evf input[name="visibility"][value="private"]').count() === 1, "no private choice");
      // The share card on the private event.
      await p.goto(`${BASE}/organisers#/events/${ev.id}`);
      await p.waitForSelector('#main [data-vis="private"]', { timeout: 15000 });
      assert((await p.textContent("#main .page-head")).includes("Private"), "no Private tag in the header");
      const url0 = await p.textContent("#main .vis-url");
      assert(url0.includes(ev.slug), "share card shows " + url0);
      await p.click("#main [data-new-link]"); await confirmIt(p);
      await p.waitForFunction((u) => { const a = document.querySelector("#main .vis-url"); return a && a.textContent !== u; }, url0, { timeout: 10000 });
      const url1 = await p.textContent("#main .vis-url");
      const slugNew = url1.split("/events/")[1];
      assert(slugNew && slugNew !== ev.slug && one("SELECT slug FROM events WHERE id = ?", [ev.id]).slug === slugNew, "new link not shown: " + url1);
      await p.click('#main [data-make="public"]'); await confirmIt(p);
      await p.waitForSelector('#main [data-vis="public"]', { timeout: 10000 });
      assert(Number(one("SELECT is_private FROM events WHERE id = ?", [ev.id]).is_private) === 0, "not made public");
      await p.click('#main [data-make="private"]'); await confirmIt(p);
      await p.waitForSelector('#main [data-vis="private"]', { timeout: 10000 });
      const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert(wide <= 1, `page wider than the phone by ${wide}px`);
      // The event page from the link.
      const s = one("SELECT slug FROM events WHERE id = ?", [ev.id]).slug;
      await p.goto(`${BASE}/events/${s}`); await p.waitForSelector("[data-private]", { timeout: 15000 });
      assert((await p.textContent("[data-private]")).includes("Only people with the link"), "no private note");
      assert(await p.locator('meta[name="robots"]').count() >= 1, "no robots meta");
      assert(!errors.length, "page errors: " + errors.join(" | "));
      await ctx.close();
    });
  } finally {
    await browser.close();
    // Out of every list and report: test events, cancelled.
    for (const id of made) sql(DATA, "UPDATE events SET status = 'cancelled', is_test = 1, featured = 0 WHERE id = ?", [id]);
  }
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
