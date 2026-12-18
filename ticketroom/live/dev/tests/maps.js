// Google Maps venues and event locations (lib/maps.php, routes/maps.php,
// assets/maps.js), MP1-MP17, against a harness instance and the local stand-in
// for Google's Places and Geocoding APIs (dev/mock-maps.js), started here. In
// the browser test Google's map script and embedded map are replaced by small
// local stand-ins and every other outside address is blocked. Nothing reaches
// Google: these prove TicketRoom's side of each API and every rule, not Google
// itself (Test connection on the Maps page does that on a server with real keys).
//
//   MP1  defaults: every part off, no key in the site data, venue search refused,
//        nothing sent to Google, the security policy as strict as before
//   MP2  keys under Integrations: the admin password, never returned
//   MP3  switching on needs the keys, and Google's prices for place search
//   MP4  Test connection: a wrong key fails and is not echoed; the right one passes
//   MP5  security policy: Google allowed only while a map is on (maps.on)
//   MP6  venue search: short input not sent, the key in a header, South Africa
//        only, one session token from typing to the chosen place
//   MP7  place details and the address from the pin; a pin outside the region
//   MP8  limits: per person per minute, the daily cap and the monthly budget
//        refuse before sending; Google's quota and outages show a way forward
//   MP9  an event with a pin: directions, entrance and parking, the map
//   MP10 location rules: half a pin, outside the region, an http link, a secret
//        venue without the venue or told too late
//   MP11 online event: the link only for ticket holders and in their email
//   MP12 secret venue: never public; told once at the chosen time, by email and
//        on the order page
//   MP13 a pin moved more than about 500 m after sales needs admin review
//   MP14 saved venues
//   MP15 emergency stop: any staff can stop, only admins restart
//   MP16 everything off again: the event pages keep the address and directions
//   MP17 the pages in a browser: admin Maps, the venue picker, the event map,
//        the home page map (light, dark and phone)
//
//   node tests/maps.js <dir from serve.sh> [port] [mockPort]
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { spawn, execFileSync } = require("child_process");
const { Client, sql, outbox, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = Number(process.argv[3] || 8787);
const MPORT = Number(process.argv[4] || process.env.TR_MAPS_MOCK_PORT || 8818);
const BASE = `http://localhost:${PORT}`;
const MOCK = `http://127.0.0.1:${MPORT}`;
const DATA = path.join(DIR, "ticketroom-data");
const SITE = path.join(DIR, "public_html");
const SEED = require(path.join(DIR, "seed.json"));
const ADMIN_PW = process.env.TR_TEST_ADMIN_PASSWORD;
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const SKEY = "AIzaServer" + crypto.randomBytes(16).toString("hex");
const BKEY = "AIzaBrowser" + crypto.randomBytes(16).toString("hex");
const stamp = Date.now().toString(36);
const SHOTS = process.env.TR_SHOTS || "";
const H = 36e5;

let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const js = (v) => JSON.stringify(v);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (query, params = []) => sql(DATA, query, params);
const one = (query, params = []) => q(query, params)[0];
const uuid = () => crypto.randomUUID();
const iso = (ms) => new Date(Date.now() + ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const PRELUDE = `error_reporting(E_ALL); require $argv[1] . '/public_html/api/bootstrap.php'; tr_load(); tr_load_routes();`;
const php = (code, ...args) => execFileSync("php", ["-r", PRELUDE + code, DIR, ...args.map(String)], { encoding: "utf8" });
async function fails(p) { try { await p; return { status: 200, text: "" }; } catch (e) { const m = String(e.message).match(/-> (\d{3}) ?(.*)$/s); return { status: m ? +m[1] : 0, text: m ? m[2] : String(e.message) }; } }
const noServerKey = (text, where) => assert(!String(text).includes(SKEY), `the server key appeared in ${where}`);
const noKeys = (text, where) => { noServerKey(text, where); assert(!String(text).includes(BKEY), `the browser key appeared in ${where}`); };

async function mock(p, body) { const r = await fetch(MOCK + p, { method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : js(body) }); return r.json(); }
const calls = async () => (await mock("/__mock/calls")).calls;
const failMock = (fail) => mock("/__mock/config", { fail });

function writeConfig(on = true) {
  const f = path.join(DATA, "config.php");
  let s = fs.readFileSync(f, "utf8").replace(/\n    'maps' => [^\n]*,/g, "");
  if (on) s = s.replace(/\n\];\s*$/, `\n    'maps' => ['placesBase' => '${MOCK}/v1', 'geocodeUrl' => '${MOCK}/maps/api/geocode/json'],\n];\n`);
  fs.writeFileSync(f, s);
}

let admin, org, cust;
const orgId = SEED.organiser.orgId;
const OB = `/api/organiser/${orgId}`;
const view = () => admin.call("GET", "/api/admin/maps");
async function setMaps(patch = {}, who = admin) {
  const s = (await view()).settings;
  const body = { enabled: s.enabled, dailyCalls: s.dailyCalls, monthlyRandCents: s.monthlyRandCents, perUserMinute: s.perUserMinute, perUserDay: s.perUserDay,
    randPerDollarCents: s.randPerDollarCents, features: { ...s.features, ...(patch.features || {}) }, prices: { ...s.prices, ...(patch.prices || {}) } };
  return who.call("PUT", "/api/admin/maps", { ...body, ...patch, features: body.features, prices: body.prices });
}
const ALL = { venueDetails: true, placesSearch: true, pinMap: true, eventMap: true, discoveryMap: true, messages: true };
const PRICES = { autocomplete: 283, details: 500, geocode: 500 };
const siteMaps = async () => (await (await guest()).call("GET", "/api/site")).maps;
async function guest() { const c = new Client(BASE, DATA); await c.refreshCsrf(); return c; }
const sess = () => crypto.randomBytes(18).toString("base64url");
const freshLimits = () => q(`DELETE FROM rate_limits WHERE "key" LIKE 'maps%' OR "key" LIKE 'venuesave%'`);
async function csp(p = "/") { const r = await fetch(BASE + p); return r.headers.get("content-security-policy") || ""; }

// An event made through the organiser API (so the location rules run), then
// published with one free ticket type (direct writes, tests only).
const common = () => ({ category: "music", venueName: "Mary Fitzgerald Square", address: "Mary Fitzgerald Square, Newtown", city: "Johannesburg", province: "Gauteng", isFree: true, capacity: 200,
  startsAt: iso(30 * 24 * H), endsAt: iso(30 * 24 * H + 4 * H), summary: "An evening of live music in the square" });
const create = (extra = {}) => org.call("POST", `${OB}/events`, { ...common(), title: `Maps test ${stamp} ${crypto.randomBytes(2).toString("hex")}`, ...extra }, 201).then((r) => r.event);
function publish(ev) {
  q("UPDATE events SET status = 'published', published_at = ? WHERE id = ?", [iso(0), ev.id]);
  const tt = one("SELECT * FROM ticket_types WHERE event_id = ? LIMIT 1", [SEED.events.free.id]);
  const row = { ...tt, id: uuid(), event_id: ev.id, quantity_total: 100, quantity_sold: 0, quantity_held: 0, per_order_limit: 4, release_after: null, status: "on_sale" };
  q(`INSERT INTO ticket_types (${Object.keys(row).map((c) => `"${c}"`).join(",")}) VALUES (${Object.keys(row).map(() => "?").join(",")})`, Object.values(row));
  return { ...ev, ttId: row.id };
}
const book = (c, ev, body = {}) => c.call("POST", "/api/public/orders", { eventSlug: ev.slug, items: [{ ticketTypeId: ev.ttId, quantity: 1 }], idempotencyKey: uuid(), ...body });
const orderView = (c, r) => c.call("GET", `/api/public/orders/${r.order.reference}?k=${encodeURIComponent(r.accessKey || "")}`);
const detail = async (ev) => (await (await guest()).call("GET", `/api/public/events/${ev.slug}`)).event;

// The suites after this one expect Maps as they found it (off, no keys), so the
// settings, keys, usage and saved venues are kept here and put back at the end.
const KEPT = { site_settings: ["maps"], integration_settings: ["maps"], maps_usage: null, organiser_venues: null };
const where = (keys) => keys ? ` WHERE "key" IN (${keys.map(() => "?").join(",")})` : "";
let kept = null;
function keepSettings() { kept = Object.fromEntries(Object.entries(KEPT).map(([t, keys]) => [t, q(`SELECT * FROM ${t}${where(keys)}`, keys || [])])); }
function restoreSettings() {
  if (!kept) return;
  for (const [t, keys] of Object.entries(KEPT)) {
    q(`DELETE FROM ${t}${where(keys)}`, keys || []);
    for (const row of kept[t]) {
      const cols = Object.keys(row);
      q(`INSERT INTO ${t} (${cols.map((c) => `"${c}"`).join(",")}) VALUES (${cols.map(() => "?").join(",")})`, cols.map((c) => row[c]));
    }
  }
  freshLimits();
}

let mockProc;
async function main() {
  mockProc = spawn(process.execPath, [path.join(__dirname, "..", "mock-maps.js"), MPORT, SKEY], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((res, rej) => { mockProc.stdout.once("data", res); mockProc.once("exit", (c) => rej(new Error(`mock-maps.js exited ${c}`))); });
  if ((await mock("/__mock/calls")).pid !== mockProc.pid) throw new Error("the mock port is answered by another process");
  writeConfig();
  await sleep(2500); // opcache may keep the old config.php for up to 2 seconds
  keepSettings();
  admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, ADMIN_PW);
  org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  cust = new Client(BASE, DATA); await cust.login(SEED.customer.email, SEED.customer.password, "customer");
  freshLimits();

  await test("MP1 defaults: every part off, no key in the site data, venue search refused, nothing sent", async () => {
    const v = await view();
    assert(v.settings.enabled === false && Object.values(v.settings.features).every((f) => f === false), "a part is on by default: " + js(v.settings.features));
    assert(v.keys.browserKey === false && v.keys.serverKey === false, "keys reported on a fresh site");
    const m = await siteMaps();
    assert(m && m.browserKey === null && !m.venueDetails && !m.placesSearch && !m.eventMap && !m.discoveryMap, "site data: " + js(m));
    const r = await fails(org.call("GET", `${OB}/maps/autocomplete?q=Mary%20Fitz&session=${sess()}`));
    assert(r.status === 404 && /not switched on/.test(r.text), `search while off: ${r.status} ${r.text}`);
    assert((await fails(org.call("GET", `${OB}/venues`))).status === 404, "saved venues while off");
    assert(!fs.existsSync(path.join(SITE, "maps.on")), "maps.on on a fresh site");
    assert(!/googleapis|gstatic/.test(await csp()), "the security policy allows Google while off");
    // Location fields sent while the parts are off are ignored, as before.
    const ev = await create({ locationMode: "online", lat: "-26.2041", lng: "28.0336", locationInfo: js({ entrance: "Gate 3" }) });
    const row = one("SELECT location_mode, lat, location_info FROM events WHERE id = ?", [ev.id]);
    assert(row.location_mode === "venue" && row.lat === null && !row.location_info, "stored while off: " + js(row));
    assert((await calls()).length === 0, "a request reached the mock");
  });

  await test("MP2 keys under Integrations: the admin password, never returned", async () => {
    assert((await fails(admin.call("PUT", "/api/admin/integrations/maps", { currentPassword: "wrong-" + stamp, values: { serverKey: SKEY } }))).status >= 400, "saved without the admin password");
    // Switching a part on before its key is refused.
    const r = await fails(setMaps({ enabled: true, features: { eventMap: true } }));
    assert(r.status === 422 && /browser key/.test(r.text), `on without a key: ${r.status} ${r.text}`);
    await admin.call("PUT", "/api/admin/integrations/maps", { currentPassword: ADMIN_PW, values: { browserKey: BKEY, serverKey: SKEY } });
    const integ = await admin.call("GET", "/api/admin/integrations");
    noKeys(js(integ), "GET /api/admin/integrations");
    const v = await view();
    noKeys(js(v), "GET /api/admin/maps");
    assert(v.keys.browserKey && v.keys.serverKey, "keys not reported as saved");
    // Saved but switched off: the site data still has no key.
    noKeys(js(await siteMaps()), "the site data while off");
    const stored = js(q(`SELECT * FROM integration_settings WHERE "key" = 'maps'`));
    noKeys(stored, "the database (keys must be stored encrypted)");
  });

  await test("MP3 switching on needs Google's prices for place search", async () => {
    const r = await fails(setMaps({ enabled: true, features: { placesSearch: true } }));
    assert(r.status === 422 && /prices/.test(r.text), `on without prices: ${r.status} ${r.text}`);
    const v = await setMaps({ enabled: true, features: ALL, prices: PRICES });
    assert(v.settings.enabled && Object.values(v.features).every((f) => f.works), "parts not working: " + js(v.features));
    const audit = one(`SELECT details FROM audit_log WHERE action = 'maps.settings_saved' ORDER BY id DESC LIMIT 1`);
    assert(audit && /placesSearch/.test(audit.details || ""), "not audited");
  });

  await test("MP4 Test connection: a wrong key fails and is not echoed; the right one passes", async () => {
    await mock("/__mock/reset", {});
    await admin.call("PUT", "/api/admin/integrations/maps", { currentPassword: ADMIN_PW, values: { serverKey: "AIzaWrong" + stamp + "0000000000000000" } });
    try {
      const bad = await admin.call("POST", "/api/admin/maps/test", {});
      assert(bad.result.ok === false && /did not accept/.test(bad.result.detail), "wrong key: " + js(bad.result));
      assert(!js(bad).includes("AIzaWrong"), "the wrong key was echoed");
    } finally { await admin.call("PUT", "/api/admin/integrations/maps", { currentPassword: ADMIN_PW, values: { serverKey: SKEY } }); }
    const good = await admin.call("POST", "/api/admin/maps/test", {});
    assert(good.result.ok === true && good.result.ms >= 0, "right key: " + js(good.result));
    noKeys(js(good), "the test result");
    const c = (await calls()).filter((x) => x.path === "/maps/api/geocode/json");
    assert(c.length === 2 && c[1].query.key === SKEY && /Mary Fitzgerald/.test(c[1].query.address), "test call: " + js(c.map((x) => x.query.address)));
    assert(good.usage.byApi.some((a) => a.api === "test" && a.calls === 2 && a.errors === 1), "test calls not counted: " + js(good.usage.byApi));
  });

  await test("MP5 security policy: Google allowed only while a map is on", async () => {
    assert(fs.existsSync(path.join(SITE, "maps.on")), "maps.on not written");
    const on = await csp();
    assert(/script-src[^;]*https:\/\/maps\.googleapis\.com/.test(on) && /frame-src[^;]*https:\/\/www\.google\.com/.test(on), "policy while on: " + on);
    assert((await fetch(BASE + "/maps.on")).status >= 400, "maps.on can be downloaded");
    const m = await siteMaps();
    assert(m.browserKey === BKEY && m.eventMap && m.discoveryMap && m.pinMap && m.placesSearch, "site data while on: " + js(m));
    noServerKey(js(m), "the site data");
    // Only the parts without a map: the policy goes back to strict.
    await setMaps({ features: { pinMap: false, eventMap: false, discoveryMap: false } });
    assert(!fs.existsSync(path.join(SITE, "maps.on")) && !/googleapis/.test(await csp()), "policy with no map on");
    assert((await siteMaps()).browserKey === null, "the browser key is sent with no map on");
    await setMaps({ features: ALL });
    assert(fs.existsSync(path.join(SITE, "maps.on")), "maps.on not written again");
  });

  let session;
  await test("MP6 venue search: short input not sent, key in a header, South Africa only, one session", async () => {
    await mock("/__mock/reset", {}); freshLimits();
    session = sess();
    const short = await org.call("GET", `${OB}/maps/autocomplete?q=Ma&session=${session}`);
    assert(short.suggestions.length === 0 && (await calls()).length === 0, "short input was sent");
    assert((await fails(org.call("GET", `${OB}/maps/autocomplete?q=Mary%20Fitz`))).status === 400, "no session token accepted");
    const r = await org.call("GET", `${OB}/maps/autocomplete?q=${encodeURIComponent("Mary Fitz")}&session=${session}`);
    assert(r.suggestions.length === 1 && r.suggestions[0].placeId === "ChIJ_newtown_square_0001" && r.suggestions[0].main === "Mary Fitzgerald Square", "suggestions: " + js(r));
    noServerKey(js(r), "the suggestions");
    const c = (await calls())[0];
    assert(c.method === "POST" && c.path === "/v1/places:autocomplete" && c.headers["x-goog-api-key"] === SKEY && !c.query.key, "how the key was sent: " + js({ q: c.query }));
    assert(c.body.sessionToken === session && js(c.body.includedRegionCodes) === js(["za"]) && c.body.input === "Mary Fitz", "request body: " + js(c.body));
    assert([403, 404].includes((await fails(cust.call("GET", `${OB}/maps/autocomplete?q=Mary%20Fitz&session=${session}`))).status), "a customer could search");
  });

  await test("MP7 place details with the same session, the address from the pin, a pin outside the region", async () => {
    await mock("/__mock/reset", {});
    const p = (await org.call("GET", `${OB}/maps/place/ChIJ_moses_mabhida_0003?session=${session}`)).place;
    assert(p.venueName === "Moses Mabhida Stadium" && p.city === "Durban" && p.province === "KwaZulu-Natal" && p.address === "44 Isaiah Ntshangase Road, Stamford Hill", "place: " + js(p));
    assert(Math.abs(p.lat + 29.8293) < 1e-6 && Math.abs(p.lng - 31.0302) < 1e-6, "position");
    const c = (await calls())[0];
    assert(c.query.sessionToken === session && /location/.test(c.headers["x-goog-fieldmask"] || "") && c.headers["x-goog-api-key"] === SKEY, "details request: " + js({ q: c.query, f: c.headers["x-goog-fieldmask"] }));
    const r = (await org.call("GET", `${OB}/maps/reverse?lat=-33.9276&lng=18.4571`)).place;
    assert(r.city === "Cape Town" && r.province === "Western Cape" && /Albert Road/.test(r.address), "reverse: " + js(r));
    assert((await fails(org.call("GET", `${OB}/maps/reverse?lat=51.5&lng=-0.12`))).status === 400, "a pin in London was looked up");
    assert((await fails(org.call("GET", `${OB}/maps/place/bad?session=${session}`))).status === 400, "a malformed place id was sent");
  });

  await test("MP8 limits refuse before sending; Google's quota and outages show a way forward", async () => {
    freshLimits(); await mock("/__mock/reset", {});
    await setMaps({ perUserMinute: 2 });
    try {
      for (let i = 0; i < 2; i++) await org.call("GET", `${OB}/maps/autocomplete?q=Biscuit&session=${sess()}`);
      const r = await fails(org.call("GET", `${OB}/maps/autocomplete?q=Biscuit&session=${sess()}`));
      assert(r.status === 429 && (await calls()).length === 2, `per-minute limit: ${r.status}, sent ${(await calls()).length}`);
    } finally { await setMaps({ perUserMinute: 30 }); freshLimits(); }
    const today = (await view()).usage.day.calls;
    await setMaps({ dailyCalls: today });
    try {
      await mock("/__mock/reset", {});
      const r = await fails(org.call("GET", `${OB}/maps/autocomplete?q=Biscuit&session=${sess()}`));
      assert(r.status === 429 && /maps_daily_cap/.test(r.text) && /yourself/.test(r.text) && (await calls()).length === 0, `daily cap: ${r.status} ${r.text}`);
    } finally { await setMaps({ dailyCalls: 500 }); }
    await setMaps({ monthlyRandCents: 1 });
    try {
      const r = await fails(org.call("GET", `${OB}/maps/autocomplete?q=Biscuit&session=${sess()}`));
      assert(r.status === 429 && /maps_budget/.test(r.text) && (await calls()).length === 0, `budget: ${r.status} ${r.text}`);
    } finally { await setMaps({ monthlyRandCents: 20000 }); }
    await failMock("quota");
    try {
      const r = await fails(org.call("GET", `${OB}/maps/autocomplete?q=Biscuit&session=${sess()}`));
      assert(r.status === 429 && /maps_quota/.test(r.text) && /Type the venue/.test(r.text), `quota: ${r.status} ${r.text}`);
      await failMock("500");
      const r2 = await fails(org.call("GET", `${OB}/maps/place/ChIJ_old_biscuit_mill_0002?session=${sess()}`));
      assert(r2.status === 502 && /not answering/.test(r2.text), `outage: ${r2.status} ${r2.text}`);
    } finally { await failMock(null); }
    const v = await view();
    assert(v.settings.lastError && v.settings.lastError.api === "details" && v.usage.month.errors >= 2, "errors not counted: " + js(v.settings.lastError));
    assert(v.usage.month.costCents > 0, "spending not counted");
    noKeys(js(v), "the Maps page data");
  });

  let pinned;
  await test("MP9 an event with a pin: directions, entrance and parking, the map", async () => {
    pinned = publish(await create({ lat: "-26.2041", lng: "28.0336", placeId: "ChIJ_newtown_square_0001",
      locationInfo: js({ entrance: "Gate 3 on Jeppe Street", parking: "Secure parking at the Newtown precinct, R30", arrival: "Taxi drop-off on Bree Street" }) }));
    const e = await detail(pinned);
    const l = e.location;
    assert(l.mode === "venue" && l.lat === -26.2041 && l.entrance === "Gate 3 on Jeppe Street" && /R30/.test(l.parking), "location: " + js(l));
    assert(/^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=-26\.204100%2C28\.033600&destination_place_id=ChIJ_newtown_square_0001$/.test(l.directionsUrl), "directions: " + l.directionsUrl);
    assert(l.embedUrl.startsWith("https://www.google.com/maps/embed/v1/place?") && l.embedUrl.includes("key=" + BKEY) && l.embedUrl.includes("place_id%3AChIJ_newtown_square_0001"), "embed: " + l.embedUrl);
    noServerKey(js(e), "the event page data");
    assert(!("location_info" in e) && !("secret_location" in e), "raw location columns in the event data");
    const list = await (await guest()).call("GET", "/api/public/events?limit=60");
    const hit = (list.events || []).find((x) => x.id === pinned.id || x.slug === pinned.slug);
    assert(hit && Number(hit.lat) === -26.2041, "listing pin: " + js(hit && { lat: hit.lat, lng: hit.lng }));
    // The booking email: arrival notes and a directions link.
    const email = `maps-venue+${stamp}@example.test`;
    const since = new Date(Date.now() - 2000).toISOString();
    await book(await guest(), pinned, { guest: { fullName: "Venue Guest", email } });
    const m = outbox(DATA, email, /Entrance: Gate 3 on Jeppe Street[\s\S]*Directions: (https:\/\/www\.google\.com\/maps\/dir\/\S+)/, { after: since });
    assert(m[1].includes("destination_place_id=ChIJ_newtown_square_0001"), "email directions: " + m[1]);
  });

  await test("MP10 location rules", async () => {
    const cases = [
      [{ lat: "-26.2041" }, /incomplete/],
      [{ lat: "51.5", lng: "-0.12" }, /outside Southern Africa/],
      [{ locationMode: "online", locationInfo: js({ onlineUrl: "http://example.test/live" }) }, /https/],
      [{ locationMode: "hidden", revealAt: iso(29 * 24 * H) }, /real venue/],
      [{ locationMode: "hidden", secretLocation: js({ venueName: "The Vault" }) }, /when ticket holders/],
      [{ locationMode: "hidden", secretLocation: js({ venueName: "The Vault" }), revealAt: iso(30 * 24 * H - 30 * 60e3) }, /an hour before/],
      [{ locationInfo: "{not json" }, /could not be read/],
    ];
    for (const [extra, re] of cases) {
      const r = await fails(create(extra));
      assert(r.status === 400 || r.status === 422, `${js(extra)}: ${r.status}`);
      assert(re.test(r.text), `${js(extra)}: ${r.text.slice(0, 200)}`);
    }
  });

  await test("MP11 online event: the link only for ticket holders and in their email", async () => {
    const url = `https://meet.example.test/tr-${stamp}`;
    const ev = publish(await create({ venueName: "Zoom", locationMode: "online", lat: "-26.2041", lng: "28.0336", locationInfo: js({ onlineUrl: url, arrival: "Join five minutes early" }) }));
    assert(one("SELECT lat FROM events WHERE id = ?", [ev.id]).lat === null, "an online event kept a pin");
    const e = await detail(ev);
    assert(e.location.mode === "online" && e.location.directionsUrl === null && e.location.embedUrl === null, "public: " + js(e.location));
    assert(!js(e).includes(url), "the join link is public");
    const email = `maps-online+${stamp}@example.test`;
    const since = new Date(Date.now() - 2000).toISOString();
    const g = await guest();
    const r = await book(g, ev, { guest: { fullName: "Online Guest", email } });
    const o = (await orderView(g, r)).order;
    assert(o.location && o.location.onlineUrl === url && o.location.directionsUrl === null, "holder: " + js(o.location));
    outbox(DATA, email, new RegExp(`Join online: ${url.replace(/[.]/g, "\\.")}`), { after: since });
    // Without the order's key: nothing.
    assert((await fails((await guest()).call("GET", `/api/public/orders/${r.order.reference}`))).status >= 400, "the order opened without its key");
  });

  await test("MP12 secret venue: never public; told once at the chosen time", async () => {
    const secret = { venueName: `The Vault ${stamp}`, address: "12 Hidden Lane, Newtown", city: "Johannesburg", province: "Gauteng", lat: -26.2051, lng: 28.0301 };
    const ev = publish(await create({ venueName: "Secret warehouse, Newtown", address: "", locationMode: "hidden", secretLocation: js(secret), revealAt: iso(30 * 24 * H - 3 * H) }));
    const row = one("SELECT lat, address FROM events WHERE id = ?", [ev.id]);
    assert(row.lat === null, "the public pin holds the secret place");
    const e = await detail(ev);
    const pub = js(e);
    assert(!pub.includes("The Vault") && !pub.includes("Hidden Lane") && !pub.includes("-26.2051"), "the secret venue is public");
    assert(e.location.mode === "hidden" && e.location.revealAt && e.location.directionsUrl === null && e.location.embedUrl === null, "public: " + js(e.location));
    const listing = js(await (await guest()).call("GET", "/api/public/events?limit=60"));
    assert(!listing.includes("The Vault") && !listing.includes("Hidden Lane"), "the secret venue is in the listing");
    const r = await book(cust, ev);
    let o = (await orderView(cust, r)).order;
    assert(o.location.revealed === false && !js(o).includes("The Vault") && o.location.directionsUrl === null, "before the reveal: " + js(o.location));
    const sendNow = () => Number(php(`echo maps_send_reveals();`));
    assert(sendNow() === 0, "told before the time");
    q("UPDATE events SET reveal_at = ? WHERE id = ?", [iso(-60e3), ev.id]);
    const since = new Date(Date.now() - 2000).toISOString();
    assert(sendNow() === 1, "not told at the time");
    assert(sendNow() === 0, "told twice");
    outbox(DATA, SEED.customer.email, new RegExp(`The Vault ${stamp}[\\s\\S]*12 Hidden Lane`), { after: since });
    o = (await orderView(cust, r)).order;
    assert(o.location.revealed === true && o.location.venue === secret.venueName && o.event.venue === secret.venueName && /destination=-26\.205100/.test(o.location.directionsUrl), "after the reveal: " + js(o.location));
    assert(!js(await detail(ev)).includes("The Vault"), "public after the reveal");
  });

  await test("MP13 a pin moved more than about 500 m after sales: admin review, and ticket holders are told", async () => {
    const material = (lat) => JSON.parse(php(`$e = row('SELECT * FROM events WHERE id = ?', [$argv[2]]); echo json_encode(org_event_change_assert($e, ['lat' => (float) $argv[3], 'lng' => 28.0336], true)['materialFields']);`, pinned.id, lat));
    assert(!material(-26.2045).includes("lat"), "a 50 m move counted as a new place");
    assert(material(-26.15).includes("lat"), "a 6 km move did not count as a new place");
    const cr = (await org.call("POST", `${OB}/events/${pinned.id}/change-requests`, { reason: "The stage moved to the north entrance (test)", eventChanges: { lat: "-26.1500", lng: "28.0336" } }, 201)).changeRequest;
    assert(cr.changes.event.lat !== undefined, "the pin is not in the request: " + js(cr.changes));
    const since = new Date(Date.now() - 2000).toISOString();
    const r = await admin.call("POST", `/api/admin/event-change-requests/${cr.id}/review`, { action: "approve", reviewNote: "Checked the new entrance on the map (test).",
      checks: { eventDetailsVerified: true, inventoryAndOrdersChecked: true, attendeeImpactReviewed: true, complianceAndOperationsChecked: true } });
    assert(r.status === "approved" && r.attendeeNoticesQueued >= 1, "approval: " + js(r));
    assert(Math.abs(one("SELECT lat FROM events WHERE id = ?", [pinned.id]).lat + 26.15) < 1e-6, "the pin did not move");
    outbox(DATA, `maps-venue+${stamp}@example.test`, /Directions: https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=-26\.150000/, { after: since });
  });

  await test("MP14 saved venues", async () => {
    const v = { name: `Newtown Junction ${stamp}`, address: "100 Carr Street, Newtown", city: "Johannesburg", province: "Gauteng", lat: "-26.2010", lng: "28.0290", locationInfo: js({ parking: "Basement parking" }) };
    const made = (await org.call("POST", `${OB}/venues`, v, 201)).venue;
    assert(made.name === v.name && Number(made.lat) === -26.201 && /Basement/.test(made.details_json), "saved: " + js(made));
    const dup = await fails(org.call("POST", `${OB}/venues`, { ...v, name: v.name.toUpperCase() }, 201));
    assert(dup.status === 409 && /already saved/.test(dup.text), "duplicate: " + dup.status);
    assert((await org.call("GET", `${OB}/venues`)).venues.some((x) => x.id === made.id), "not listed");
    const up = (await org.call("PUT", `${OB}/venues/${made.id}`, { ...v, address: "102 Carr Street, Newtown" })).venue;
    assert(up.address === "102 Carr Street, Newtown", "not updated");
    assert((await fails(org.call("POST", `${OB}/venues`, { ...v, name: "Far away", lat: "40.7", lng: "-74.0" }, 201))).status === 400, "a venue outside the region");
    assert([403, 404].includes((await fails(cust.call("GET", `${OB}/venues`))).status), "a customer read the venues");
    await org.call("DELETE", `${OB}/venues/${made.id}`);
    assert((await fails(org.call("DELETE", `${OB}/venues/${made.id}`))).status === 404, "deleted twice");
  });

  await test("MP15 emergency stop: any staff can stop, only admins restart", async () => {
    const email = `maps-support+${stamp}@example.test`, pw = `Tst-${crypto.randomBytes(12).toString("base64url")}`;
    await admin.call("POST", "/api/admin/staff", { email, fullName: "Maps Support", roles: ["support"] });
    php(`q('UPDATE users SET password_hash = ?, email_verified_at = COALESCE(email_verified_at, ?) WHERE email = ?', [hash_secret($argv[2]), now_iso(), $argv[3]]);`, pw, email);
    const sup = new Client(BASE, DATA); await sup.staffLogin(email, pw);
    await sup.call("POST", "/api/admin/maps/stop", {});
    try {
      await mock("/__mock/reset", {});
      assert((await fails(org.call("GET", `${OB}/maps/autocomplete?q=Biscuit&session=${sess()}`))).status === 404, "search after the stop");
      const m = await siteMaps();
      assert(!m.eventMap && m.browserKey === null && !fs.existsSync(path.join(SITE, "maps.on")), "maps still on after the stop: " + js(m));
      assert((await detail(pinned)).location.embedUrl === null, "the event map after the stop");
      assert((await calls()).length === 0, "sent after the stop");
      assert((await fails(sup.call("POST", "/api/admin/maps/start", {}))).status === 403, "support restarted Maps");
      assert(one(`SELECT 1 AS x FROM audit_log WHERE action = 'maps.emergency_stop' LIMIT 1`), "the stop was not audited");
    } finally { await admin.call("POST", "/api/admin/maps/start", {}); }
    assert((await siteMaps()).eventMap && fs.existsSync(path.join(SITE, "maps.on")), "not back on after the restart");
  });

  await test("MP17 the pages in a browser: admin Maps, the venue picker, the event map, the home page map", async () => {
    let chromium; try { ({ chromium } = require("playwright")); } catch { throw new Error("playwright not installed"); }
    const browser = await chromium.launch({ executablePath: fs.existsSync(CHROME) ? CHROME : undefined });
    const outside = [];
    // Stand-ins for Google's map script and embedded map; every other outside address is blocked.
    const STUB = `(() => {
      const on = (o) => { o._l = {}; o.addListener = (ev, fn) => { (o._l[ev] ||= []).push(fn); return { remove() {} }; }; o._fire = (ev, ...a) => (o._l[ev] || []).forEach((f) => f(...a)); };
      class LatLng { constructor(a, b) { if (typeof a === "object") { b = a.lng; a = a.lat; } this._a = +a; this._b = +b; } lat() { return this._a; } lng() { return this._b; } }
      class LatLngBounds { constructor() { this.p = []; } extend(x) { this.p.push(x); return this; } getCenter() { const n = this.p.length; return new LatLng(this.p.reduce((s, x) => s + x.lat, 0) / n, this.p.reduce((s, x) => s + x.lng, 0) / n); } }
      const idle = (m) => setTimeout(() => m._fire("idle"), 20);
      class Map { constructor(el, o) { on(this); this.el = el; this.c = o.center; this.z = o.zoom; el.dataset.stubMap = "1"; el.style.background = "repeating-linear-gradient(45deg,#dfe7ef 0 12px,#e9eff5 12px 24px)"; (window.__maps ||= []).push(this); idle(this); }
        setCenter(c) { this.c = c; idle(this); } setZoom(z) { this.z = z; idle(this); } getZoom() { return this.z; } getBounds() { return {}; } fitBounds() { idle(this); }
        getProjection() { return { fromLatLngToPoint: (ll) => ({ x: (ll.lng() + 180) / 360 * 256, y: (90 - ll.lat()) / 180 * 256 }) }; } }
      class Marker { constructor(o) { on(this); this.p = o.position; this.d = document.createElement("i"); this.d.className = "stub-pin"; this.d.style.cssText = "display:inline-block;width:14px;height:14px;margin:40px;border-radius:50%;background:#c0392b;color:#fff;font:10px sans-serif;text-align:center"; this.d.title = o.title || ""; this.d.textContent = (o.label && o.label.text) || ""; o.map.el.append(this.d); this.d.onclick = () => this._fire("click"); (window.__pins ||= []).push(this); }
        getPosition() { return new LatLng(this.p.lat, this.p.lng); } setPosition(p) { this.p = p; } setMap(m) { if (!m) this.d.remove(); } }
      class InfoWindow { setContent(d) { this.d = d; } open(o) { o.map.el.append(this.d); } }
      const lib = { maps: { Map }, marker: { Marker, AdvancedMarkerElement: Marker } };
      window.google = { maps: { importLibrary: async (n) => lib[n], LatLng, LatLngBounds, InfoWindow } };
      window[new URL(document.currentScript.src).searchParams.get("callback")]();
    })();`;
    async function ctxFor(who, opts = {}) {
      const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1, ...opts });
      if (who) await ctx.addCookies(Object.entries(who.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      await ctx.route(/^https?:\/\/(?!localhost)/, (r) => { outside.push(r.request().url()); return r.abort(); });
      await ctx.route("https://maps.googleapis.com/maps/api/js**", (r) => r.fulfill({ status: 200, contentType: "text/javascript", body: STUB }));
      await ctx.route("https://www.google.com/maps/embed/**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><body style='margin:0;background:#dfe7ef;font:14px sans-serif'><p style='padding:12px'>Map</p></body>" }));
      const page = await ctx.newPage();
      page.errors = [];
      page.on("pageerror", (e) => page.errors.push(e.message));
      page.on("console", (m) => { if (m.type() === "error") page.errors.push(m.text()); });
      return page;
    }
    const noSideways = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    try {
      // Admin: the Maps page.
      const a = await ctxFor(admin);
      await a.goto(`${BASE}/admin#/maps`);
      await a.waitForSelector("#maps-form", { timeout: 15000 });
      noKeys(await a.content(), "the admin Maps page");
      assert(await a.locator("a[href='#/maps']").count() === 1, "no menu link");
      assert(await a.locator(".maps-feats input[type=checkbox]").count() >= 6, "the parts are not listed");
      if (SHOTS) await a.screenshot({ path: path.join(SHOTS, "maps-admin.png"), fullPage: true });
      await a.emulateMedia({ colorScheme: "dark" }); await a.reload(); await a.waitForSelector("#maps-form");
      if (SHOTS) await a.screenshot({ path: path.join(SHOTS, "maps-admin-dark.png") });
      assert(await noSideways(a), "the admin Maps page scrolls sideways");
      assert(a.errors.length === 0, "admin console errors: " + a.errors.join(" | "));

      // Organiser: the venue picker on a new event.
      freshLimits();
      const o = await ctxFor(org);
      await o.goto(`${BASE}/organisers#/events/new`);
      await o.waitForSelector("[data-maps-venue] #loc-q", { timeout: 15000 });
      await o.fill("#loc-q", "Old Biscuit");
      await o.waitForSelector("#loc-list [role=option]", { timeout: 5000 });
      await o.click("#loc-list [role=option] >> nth=0");
      await o.waitForFunction(() => document.querySelector("[name=lat]")?.value !== "", null, { timeout: 5000 });
      const filled = await o.evaluate(() => ({ lat: document.querySelector("[name=lat]").value, place: document.querySelector("[name=placeId]").value,
        venue: document.querySelector("#venueName")?.value, city: document.querySelector("#city")?.value }));
      assert(filled.place === "ChIJ_old_biscuit_mill_0002" && /^-33\.9275/.test(filled.lat) && /Biscuit/.test(filled.venue || "") && filled.city === "Cape Town", "picker filled: " + js(filled));
      const sent = (await calls()).filter((c) => c.path.startsWith("/v1/places"));
      assert(sent.length >= 2 && sent.every((c) => (c.body?.sessionToken || c.query.sessionToken) === (sent[0].body?.sessionToken)), "the search and the chosen place used different sessions");
      if (await o.locator("[data-pin-load]").count()) await o.click("[data-pin-load]");
      await o.waitForSelector("[data-pin-map] .stub-pin", { timeout: 5000 });
      await o.click("input[name=loc_mode][value=hidden]", { force: true });
      assert(await o.locator("[data-secret]").isVisible() && !(await o.locator("[data-pin-wrap]").isVisible()), "secret venue fields");
      await o.click("input[name=loc_mode][value=online]", { force: true });
      assert(await o.locator("#loc-url").isVisible(), "online link field");
      await o.click("input[name=loc_mode][value=venue]", { force: true });
      if (SHOTS) await o.locator("[data-maps-venue]").screenshot({ path: path.join(SHOTS, "maps-picker.png") });
      noServerKey(await o.content(), "the organiser page");
      assert(o.errors.length === 0, "organiser console errors: " + o.errors.join(" | "));

      // The event page: the map on request or when scrolled to, directions.
      const p = await ctxFor(null);
      await p.goto(`${BASE}/events/${pinned.slug}`);
      await p.waitForSelector("[data-event-location]", { timeout: 15000 });
      assert(/Event location/.test(await p.locator("[data-event-location] h2").innerText()), "section title");
      assert(/Gate 3 on Jeppe Street/.test(await p.locator("[data-event-location]").innerText()), "entrance note");
      const dir = await p.locator("[data-event-location] a[href^='https://www.google.com/maps/dir/']").first().getAttribute("href");
      assert(dir && dir.includes("destination_place_id=ChIJ_newtown_square_0001"), "directions link: " + dir);
      await p.locator("[data-map-embed]").scrollIntoViewIfNeeded();
      await p.waitForSelector("[data-map-embed] iframe[loading=lazy]", { timeout: 5000 });
      noServerKey(await p.content(), "the event page");
      if (SHOTS) await p.locator("[data-event-location]").screenshot({ path: path.join(SHOTS, "maps-event.png") });
      await p.emulateMedia({ colorScheme: "dark" });
      if (SHOTS) await p.locator("[data-event-location]").screenshot({ path: path.join(SHOTS, "maps-event-dark.png") });
      assert(p.errors.length === 0, "event page console errors: " + p.errors.join(" | "));

      // The home page: list or map, on a phone.
      const h = await ctxFor(null, { viewport: { width: 390, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1 });
      await h.goto(`${BASE}/`);
      await h.waitForSelector("[data-map-toggle]:not([hidden])", { timeout: 15000 });
      await h.click("[data-map-toggle] [data-view=map]");
      await h.waitForSelector("#ev-map .stub-pin", { timeout: 8000 });
      assert(await h.locator("#ev-map").isVisible(), "the map is not shown");
      assert(await noSideways(h), "the home page scrolls sideways on a phone");
      if (SHOTS) await h.screenshot({ path: path.join(SHOTS, "maps-home-phone.png") });
      await h.click("[data-map-toggle] [data-view=list]");
      assert(!(await h.locator("#ev-map").isVisible()), "the list did not come back");
      assert(h.errors.length === 0, "home page console errors: " + h.errors.join(" | "));
      const bad = outside.filter((u) => !/^https:\/\/(maps\.googleapis\.com\/maps\/api\/js|www\.google\.com\/maps\/embed)/.test(u) && !/^https:\/\/(challenges\.cloudflare\.com|fonts\.)/.test(u));
      assert(bad.length === 0, "pages called other outside addresses: " + bad.slice(0, 3).join(" "));
    } finally { await browser.close(); }
  });

  await test("MP16 everything off again: event pages keep the address and directions", async () => {
    await setMaps({ enabled: false });
    const m = await siteMaps();
    assert(m.browserKey === null && !m.eventMap && !m.venueDetails, "site data when off: " + js(m));
    assert(!fs.existsSync(path.join(SITE, "maps.on")) && !/googleapis/.test(await csp()), "the policy still allows Google");
    const e = await detail(pinned);
    assert(e.venue_name === "Mary Fitzgerald Square" && e.location.embedUrl === null && /google\.com\/maps\/dir/.test(e.location.directionsUrl), "event when off: " + js(e.location));
    assert((await fails(org.call("GET", `${OB}/maps/autocomplete?q=Biscuit&session=${sess()}`))).status === 404, "search when off");
  });
}

main().catch((e) => { failures++; console.log("FAIL  setup  " + e.stack); }).finally(() => {
  if (mockProc) mockProc.kill();
  try { restoreSettings(); php(`maps_csp_sync();`); } catch (e) { console.log("cleanup: " + e.message); }
  try { writeConfig(false); } catch { /* the harness may be gone */ }
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
});
