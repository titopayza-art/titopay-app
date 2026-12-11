// Own maps without Google (lib/maps.php provider "own", assets/maps.js,
// assets/vendor/maplibre, assets/maps, api/data/places-za.sqlite).
//
//   OM1  saved settings without a provider stay on Google; new sites start on Google, everything off
//   OM2  own maps cannot be switched on without the map file; a bad file path is refused
//   OM3  no Google at all: no key, the strict security policy, no maps.on
//   OM4  venue search from the own place list: stadiums, suburbs, words in any order, the town from a pin
//   OM5  an event placed with the own list: the event page gets its own map and key-free directions
//   OM6  the map file is sent in parts (what the browser map reads)
//   OM7  the pages in a browser: admin Maps, the venue picker with the pin map, the
//        event map and the home page map (light, dark and phone). Needs a real map
//        file: TR_TEST_PMTILES=<file.pmtiles>; skipped, and said so, without one.
//   OM8  back to Google and off: as before, the map file is not needed any more
//
//   node tests/ownmaps.js <dir from serve.sh> [port]
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const { Client, sql, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = Number(process.argv[3] || 8787);
const BASE = `http://localhost:${PORT}`;
const DATA = path.join(DIR, "ticketroom-data");
const SITE = path.join(DIR, "public_html");
const SEED = require(path.join(DIR, "seed.json"));
const ADMIN_PW = process.env.TR_TEST_ADMIN_PASSWORD;
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const TILES = process.env.TR_TEST_PMTILES || "";
const SHOTS = process.env.TR_SHOTS || "";
const MAPFILE = path.join(SITE, "maps", "za.pmtiles");
const stamp = Date.now().toString(36);
const H = 36e5;

let passes = 0, failures = 0, skips = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const js = (v) => JSON.stringify(v);
const q = (query, params = []) => sql(DATA, query, params);
const one = (query, params = []) => q(query, params)[0];
const uuid = () => crypto.randomUUID();
const iso = (ms) => new Date(Date.now() + ms).toISOString().replace(/\.\d{3}Z$/, "Z");
async function fails(p) { try { await p; return { status: 200, text: "" }; } catch (e) { const m = String(e.message).match(/-> (\d{3}) ?(.*)$/s); return { status: m ? +m[1] : 0, text: m ? m[2] : String(e.message) }; } }

// A map file header only (PMTiles version 3, vector tiles, Johannesburg): enough
// for the server's checks; the browser test needs a real file (TR_TEST_PMTILES).
function headerOnly() {
  const b = Buffer.alloc(127);
  b.write("PMTiles", 0, "ascii"); b[7] = 3; b.writeBigUInt64LE(127n, 8); b[99] = 1; b[100] = 0; b[101] = 14;
  [27.95, -26.25, 28.1, -26.13].forEach((v, i) => b.writeInt32LE(Math.round(v * 1e7), 102 + i * 4));
  return b;
}
function putMapFile() {
  fs.mkdirSync(path.dirname(MAPFILE), { recursive: true });
  if (TILES) fs.copyFileSync(TILES, MAPFILE); else fs.writeFileSync(MAPFILE, headerOnly());
}

let admin, org;
const orgId = SEED.organiser.orgId;
const OB = `/api/organiser/${orgId}`;
const view = () => admin.call("GET", "/api/admin/maps");
async function setMaps(patch = {}) {
  const s = (await view()).settings;
  const body = { provider: s.provider, enabled: s.enabled, dailyCalls: s.dailyCalls, monthlyRandCents: s.monthlyRandCents, perUserMinute: s.perUserMinute, perUserDay: s.perUserDay,
    randPerDollarCents: s.randPerDollarCents, features: { ...s.features, ...(patch.features || {}) }, prices: s.prices };
  return admin.call("PUT", "/api/admin/maps", { ...body, ...patch, features: body.features });
}
const ALL = { venueDetails: true, placesSearch: true, pinMap: true, eventMap: true, discoveryMap: true, messages: true };
async function guest() { const c = new Client(BASE, DATA); await c.refreshCsrf(); return c; }
const siteMaps = async () => (await (await guest()).call("GET", "/api/site")).maps;
const freshLimits = () => q(`DELETE FROM rate_limits WHERE "key" LIKE 'maps%'`);
async function csp(p = "/") { const r = await fetch(BASE + p); return r.headers.get("content-security-policy") || ""; }
const sess = () => crypto.randomBytes(18).toString("base64url");
const search = (text) => org.call("GET", `${OB}/maps/autocomplete?q=${encodeURIComponent(text)}&session=${sess()}`).then((r) => r.suggestions);

const common = () => ({ category: "music", venueName: "Ellis Park Stadium", address: "Staib Street, Doornfontein", city: "Johannesburg", province: "Gauteng", isFree: true, capacity: 200,
  startsAt: iso(30 * 24 * H), endsAt: iso(30 * 24 * H + 4 * H), summary: "An evening of live music at the stadium" });
const create = (extra = {}) => org.call("POST", `${OB}/events`, { ...common(), title: `Own maps test ${stamp} ${crypto.randomBytes(2).toString("hex")}`, ...extra }, 201).then((r) => r.event);
function publish(ev) {
  q("UPDATE events SET status = 'published', published_at = ? WHERE id = ?", [iso(0), ev.id]);
  const tt = one("SELECT * FROM ticket_types WHERE event_id = ? LIMIT 1", [SEED.events.free.id]);
  const row = { ...tt, id: uuid(), event_id: ev.id, quantity_total: 100, quantity_sold: 0, quantity_held: 0, per_order_limit: 4, release_after: null, status: "on_sale" };
  q(`INSERT INTO ticket_types (${Object.keys(row).map((c) => `"${c}"`).join(",")}) VALUES (${Object.keys(row).map(() => "?").join(",")})`, Object.values(row));
  return ev;
}
const detail = async (ev) => (await (await guest()).call("GET", `/api/public/events/${ev.slug}`)).event;

// The suites after this one expect Maps as they found it, so the settings are put back.
let kept = null, created = [];
const keepSettings = () => { kept = q(`SELECT * FROM site_settings WHERE "key" = 'maps'`); };
function restoreSettings() {
  if (!kept) return;
  q(`DELETE FROM site_settings WHERE "key" = 'maps'`);
  for (const row of kept) { const cols = Object.keys(row); q(`INSERT INTO site_settings (${cols.map((c) => `"${c}"`).join(",")}) VALUES (${cols.map(() => "?").join(",")})`, cols.map((c) => row[c])); }
  for (const id of created) q("UPDATE events SET status = 'cancelled' WHERE id = ?", [id]);
  freshLimits();
}

async function main() {
  keepSettings();
  admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, ADMIN_PW);
  org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  freshLimits();
  fs.rmSync(MAPFILE, { force: true });

  await test("OM1 saved settings without a provider stay on Google; new sites start on Google, everything off", async () => {
    let v = await view();
    assert(v.settings.provider === "google" && v.settings.enabled === false, "a fresh site is not on Google and off: " + js([v.settings.provider, v.settings.enabled]));
    // A saved row from before own maps (no provider in it) reads as Google.
    const row = one(`SELECT value FROM site_settings WHERE "key" = 'maps'`);
    const old = { ...(row ? JSON.parse(row.value) : {}), enabled: false };
    delete old.provider; delete old.tilesFile;
    q(`DELETE FROM site_settings WHERE "key" = 'maps'`);
    q(`INSERT INTO site_settings ("key", value, updated_at) VALUES ('maps', ?, ?)`, [js(old), iso(0)]);
    v = await view();
    assert(v.settings.provider === "google", "an older saved setting moved off Google: " + v.settings.provider);
    assert(v.own && v.own.places && v.own.places.rows > 10000, "the place list is not found: " + js(v.own));
    assert(v.own.tiles === null, "a map file is reported before one was uploaded");
  });

  await test("OM2 own maps cannot be switched on without the map file; a bad file path is refused", async () => {
    let r = await fails(setMaps({ provider: "own", enabled: true, features: ALL }));
    assert(r.status === 422 && /map file/i.test(r.text), "switched on without the map file: " + r.status + " " + r.text);
    r = await fails(setMaps({ provider: "own", tilesFile: "../ticketroom-data/config.php", enabled: false }));
    assert(r.status === 422, "a path outside maps/ was accepted: " + r.status);
    putMapFile();
    const v = await setMaps({ provider: "own", enabled: true, features: ALL });
    assert(v.settings.provider === "own" && v.settings.enabled, "not switched on with the map file");
    assert(v.own.tiles && v.own.tiles.file === "maps/za.pmtiles" && v.own.tiles.maxZoom >= 14, "the map file is not read: " + js(v.own.tiles));
    assert(Object.values(v.features).every((f) => f.works), "a part does not work with own maps: " + js(v.features));
    assert(v.features.pinMap.label.includes("own map file"), "the parts are still described as Google's");
  });

  await test("OM3 no Google at all: no key, the strict security policy, no maps.on", async () => {
    const m = await siteMaps();
    assert(m.provider === "own" && m.pinMap && m.eventMap && m.discoveryMap && m.placesSearch, "the site does not offer own maps: " + js(m));
    assert(m.tiles === "/maps/za.pmtiles" && m.browserKey === null && Array.isArray(m.bounds), "the site data is wrong: " + js(m));
    assert(!fs.existsSync(path.join(SITE, "maps.on")), "maps.on was written for own maps");
    for (const p of ["/", "/organisers", "/admin"]) assert(!/googleapis|gstatic/.test(await csp(p)), `the policy allows Google on ${p}`);
    assert(/connect-src 'self'/.test(await csp("/")), "the policy no longer limits connections to this site");
  });

  await test("OM4 venue search from the own place list: stadiums, suburbs, words in any order, the town from a pin", async () => {
    let s = await search("ellis park");
    assert(s.length && s[0].main === "Ellis Park Stadium" && /Johannesburg/.test(s[0].secondary) && /^geonames-\d+$/.test(s[0].placeId), "Ellis Park not found first: " + js(s));
    const place = (await org.call("GET", `${OB}/maps/place/${s[0].placeId}?session=${sess()}`)).place;
    assert(place.venueName === "Ellis Park Stadium" && place.city === "Johannesburg" && place.province === "Gauteng", "the place is not filled in: " + js(place));
    assert(place.lat < -26.1 && place.lat > -26.3 && place.lng > 27.9 && place.lng < 28.2, "the point is not in Johannesburg: " + js(place));
    s = await search("stadium moses");
    assert(s.some((x) => x.main === "Moses Mabhida Stadium"), "words in another order did not match: " + js(s));
    s = await search("sandton");
    const sub = (await org.call("GET", `${OB}/maps/place/${s.find((x) => x.main === "Sandton").placeId}?session=${sess()}`)).place;
    assert(sub.venueName === "" && sub.city === "Johannesburg" && sub.address === "Sandton", "a suburb fills the venue name or the wrong town: " + js(sub));
    assert((await search("zzqxv nowhere")).length === 0, "nonsense found a place");
    const r = await org.call("GET", `${OB}/maps/reverse?lat=-26.2041&lng=28.0473`);
    assert(r.place.city === "Johannesburg" && r.place.province === "Gauteng", "the town from a pin is wrong: " + js(r.place));
    assert((await fails(org.call("GET", `${OB}/maps/place/geonames-999999999?session=${sess()}`))).status === 404, "an unknown place did not give 404");
    // Nothing went to Google and nothing was counted against the Google budget.
    assert((await view()).usage.month.calls === 0, "own searches were counted as Google calls");
    // A customer cannot search.
    const cust = new Client(BASE, DATA); await cust.login(SEED.customer.email, SEED.customer.password, "customer");
    const denied = (await fails(cust.call("GET", `${OB}/maps/autocomplete?q=ellis&session=${sess()}`))).status;
    assert(denied >= 401 && denied <= 404, "a customer could search venues: " + denied);
  });

  let ev = null;
  await test("OM5 an event placed with the own list: the event page gets its own map and key-free directions", async () => {
    const s = await search("ellis park");
    const p = (await org.call("GET", `${OB}/maps/place/${s[0].placeId}?session=${sess()}`)).place;
    ev = publish(await create({ lat: String(p.lat), lng: String(p.lng), placeId: p.placeId, locationMode: "venue", locationInfo: js({ entrance: "Gate 4 on Staib Street" }) }));
    created.push(ev.id);
    const loc = (await detail(ev)).location;
    assert(loc.ownMap === true && loc.embedUrl === null, "no own map on the event: " + js(loc));
    assert(Math.abs(loc.lat - p.lat) < 1e-6 && Math.abs(loc.lng - p.lng) < 1e-6, "the pin moved");
    assert(/^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=-26\.\d+%2C28\.\d+$/.test(loc.directionsUrl), "directions carry the own place id or no point: " + loc.directionsUrl);
    const html = await (await fetch(`${BASE}/events/${ev.slug}`)).text();
    assert(!/AIza|maps\.googleapis/.test(html), "the event page mentions a Google key or script");
  });

  await test("OM6 the map file is sent in parts (what the browser map reads)", async () => {
    const r = await fetch(`${BASE}/maps/za.pmtiles`, { headers: { range: "bytes=0-126" } });
    const b = Buffer.from(await r.arrayBuffer());
    assert(r.status === 206 && b.length === 127 && b.toString("ascii", 0, 7) === "PMTiles", "the first part is wrong: " + r.status + " " + b.length);
    assert(/^bytes 0-126\/\d+$/.test(r.headers.get("content-range") || ""), "no Content-Range: " + r.headers.get("content-range"));
    // Every body is read in full: an unread body can trip Node's HTTP client.
    const get = async (f) => { const res = await fetch(BASE + f); const body = Buffer.from(await res.arrayBuffer()); return { res, body }; };
    const lib = await get("/assets/vendor/maplibre/maplibre-gl.js");
    assert(lib.res.ok && /javascript/.test(lib.res.headers.get("content-type") || ""), "the map script is not served as a script: " + lib.res.status + " " + lib.res.headers.get("content-type"));
    for (const f of ["/assets/maps/style-light.json", "/assets/maps/style-dark.json", "/assets/maps/sprites/light.json", "/assets/maps/fonts/NotoSansRegular/0-255.pbf", "/assets/vendor/maplibre/maplibre-gl-worker.js", "/assets/vendor/maplibre/pmtiles.js"])
      assert((await get(f)).res.ok, `${f} is missing`);
    const list = await get("/api/data/places-za.sqlite");
    assert(!list.body.toString("latin1", 0, 6).startsWith("SQLite"), "the place list file can be downloaded");
  });

  await test("OM7 the pages in a browser: admin Maps, the venue picker with the pin map, the event map and the home page map", async () => {
    if (!TILES) { skips++; passes--; console.log("SKIP  OM7 needs a real map file: TR_TEST_PMTILES=<file.pmtiles>"); return; }
    const { chromium } = require("playwright");
    const browser = await chromium.launch({ executablePath: CHROME, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
    const ctxFor = async (client, opts = {}) => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...opts });
      await ctx.addCookies(Object.entries(client.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      // Everything comes from this site: any outside address is a failure.
      await ctx.route((u) => !u.href.startsWith(BASE), (r) => { outside.push(r.request().url()); r.abort(); });
      const page = await ctx.newPage();
      page.errors = []; page.parts = 0;
      page.on("pageerror", (e) => page.errors.push(e.message));
      page.on("console", (m) => { if (m.type() === "error") page.errors.push(m.text()); });
      page.on("response", (r) => { if (r.url().includes("/maps/za.pmtiles") && r.status() === 206) page.parts++; });
      return page;
    };
    const outside = [];
    const drawn = async (p, sel) => {
      await p.waitForSelector(`${sel} canvas.maplibregl-canvas`, { timeout: 20000 });
      await p.waitForFunction(() => document.querySelectorAll(".maplibregl-ctrl-attrib").length > 0, null, { timeout: 10000 });
      await p.waitForTimeout(2500); // the tiles of the first view
    };
    const noSideways = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    try {
      const a = await ctxFor(admin);
      await a.goto(`${BASE}/admin#/maps`);
      await a.waitForSelector("#maps-form [name=provider][value=own]:checked", { timeout: 15000 });
      assert(await a.locator("[data-own-tiles]").innerText().then((t) => /found/.test(t)), "the admin page does not show the map file");
      assert(await a.locator("[data-google]").first().isHidden(), "the Google parts show with own maps");
      if (SHOTS) await a.screenshot({ path: path.join(SHOTS, "ownmaps-admin.png"), fullPage: true });
      assert(a.errors.length === 0, "admin console errors: " + a.errors.join(" | "));

      freshLimits();
      const o = await ctxFor(org);
      await o.goto(`${BASE}/organisers#/events/new`);
      await o.waitForSelector("[data-maps-venue] #loc-q", { timeout: 15000 });
      assert(/^Find the venue$/.test((await o.locator("[data-search-label]").innerText()).trim()), "the search still names Google");
      await o.fill("#loc-q", "Ellis Park");
      await o.waitForSelector("#loc-list [role=option]", { timeout: 5000 });
      await o.locator("#loc-list [role=option]").first().dispatchEvent("mousedown");
      await o.waitForFunction(() => document.querySelector("[name=venueName]")?.value === "Ellis Park Stadium", null, { timeout: 8000 }).catch(() => { throw new Error("picking a suggestion did not fill the venue: " + o.errors.join(" | ")); });
      assert(await o.inputValue("[name=city]") === "Johannesburg", "the town is not filled in");
      await drawn(o, "[data-pin-map]");
      assert(await o.locator("[data-pin-map] .maplibregl-marker").count() === 1, "no pin on the map");
      const before = await o.inputValue("[name=lat]");
      await o.locator("[data-pin-map]").scrollIntoViewIfNeeded();
      const box = await o.locator("[data-pin-map] canvas").boundingBox();
      await o.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.6);
      await o.waitForFunction((b) => document.querySelector("[name=lat]").value !== b, before, { timeout: 8000 }).catch(() => { throw new Error("a tap on the map did not move the pin"); });
      if (SHOTS) await o.locator("[data-maps-venue]").screenshot({ path: path.join(SHOTS, "ownmaps-picker.png") });
      assert(o.parts >= 2, "the pin map did not read the map file: " + o.parts);
      assert(o.errors.length === 0, "organiser console errors: " + o.errors.join(" | "));

      for (const scheme of ["light", "dark"]) {
        const g = await ctxFor({ cookies: {} }, { colorScheme: scheme });
        await g.goto(`${BASE}/events/${ev.slug}`);
        await g.locator("[data-map-own]").scrollIntoViewIfNeeded();
        await drawn(g, "[data-map-own]");
        assert(await g.locator("[data-map-own] .maplibregl-marker").count() === 1, "no pin on the event map");
        assert(/OpenStreetMap/.test(await g.locator("[data-map-own] .maplibregl-ctrl-attrib").innerText().catch(() => "")) || await g.locator("[data-map-own] .maplibregl-ctrl-attrib a[href*=openstreetmap]").count() === 1, "the map data is not credited");
        if (SHOTS) await g.locator("[data-event-location]").screenshot({ path: path.join(SHOTS, `ownmaps-event-${scheme}.png`) });
        assert(g.errors.length === 0, `event page (${scheme}) console errors: ` + g.errors.join(" | "));
        await g.context().close();
      }

      const h = await ctxFor({ cookies: {} }, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      await h.goto(`${BASE}/`);
      await h.waitForSelector("[data-map-toggle]:not([hidden])", { timeout: 15000 });
      await h.click("[data-view=map]");
      await drawn(h, "#ev-map");
      if (SHOTS) await h.screenshot({ path: path.join(SHOTS, "ownmaps-home-phone.png") });
      assert(await noSideways(h), "the home page scrolls sideways on a phone");
      assert(h.errors.length === 0, "home page console errors: " + h.errors.join(" | "));
      assert(outside.length === 0, "the pages tried outside addresses: " + [...new Set(outside)].slice(0, 5).join(" "));
    } finally { await browser.close(); }
  });

  await test("OM8 back to Google and off: as before, the map file is not needed any more", async () => {
    const v = await setMaps({ provider: "google", enabled: false, features: Object.fromEntries(Object.keys(ALL).map((k) => [k, false])) });
    assert(v.settings.provider === "google" && !v.settings.enabled, "not back on Google and off");
    fs.rmSync(MAPFILE, { force: true });
    const m = await siteMaps();
    assert(m.provider === "google" && !m.pinMap && !m.eventMap && !m.placesSearch, "parts still on: " + js(m));
    const loc = (await detail(ev)).location;
    assert(loc.ownMap === false && /destination=/.test(loc.directionsUrl || ""), "the event lost its directions or kept the map: " + js(loc));
  });
}

main().catch((e) => { failures++; console.log("FAIL  setup  " + (e.stack || e.message)); }).finally(() => {
  try { restoreSettings(); fs.rmSync(MAPFILE, { force: true }); } catch (e) { console.log("restore failed: " + e.message); }
  console.log(`\n${passes} passed, ${failures} failed${skips ? `, ${skips} skipped` : ""}`);
  process.exit(failures ? 1 : 0);
});
