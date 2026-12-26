// Local stand-in for Google's Places API (New) and Geocoding API, for
// dev/tests/maps.js. Nothing here talks to Google.
//
//   node dev/mock-maps.js <port> <serverKey>
//
//   POST /v1/places:autocomplete        GET /v1/places/<placeId>
//   GET  /maps/api/geocode/json?address=…|latlng=…&key=…
//
// Each refuses what the real API refuses:
//   Places:    a wrong key in X-Goog-Api-Key (403 PERMISSION_DENIED); a key in
//              the query string instead of the header (403); place details
//              without an X-Goog-FieldMask header (400); autocomplete without
//              "input" (400)
//   Geocoding: a wrong key answers 200 with status REQUEST_DENIED (as Google does)
// POST /__mock/config {fail: "quota"|"500"|"denied"} makes every request fail
// that way until {fail: null}. GET /__mock/calls lists the requests (with
// headers); POST /__mock/reset clears them.
const http = require("http");

const port = Number(process.argv[2] || 8817);
const KEY = process.argv[3] || "server-key";
let calls = [];
let fail = null;

const PLACES = {
  ChIJ_newtown_square_0001: { name: "Mary Fitzgerald Square", address: "Mary Fitzgerald Square, Newtown, Johannesburg, 2001", lat: -26.2041, lng: 28.0336,
    parts: [["Newtown", ["sublocality_level_1", "sublocality"]], ["Johannesburg", ["locality"]], ["Gauteng", ["administrative_area_level_1"]], ["South Africa", ["country"]]] },
  ChIJ_old_biscuit_mill_0002: { name: "The Old Biscuit Mill", address: "375 Albert Rd, Woodstock, Cape Town, 7925", lat: -33.9275, lng: 18.4572,
    parts: [["375", ["street_number"]], ["Albert Road", ["route"]], ["Woodstock", ["sublocality_level_1"]], ["Cape Town", ["locality"]], ["Western Cape", ["administrative_area_level_1"]]] },
  ChIJ_moses_mabhida_0003: { name: "Moses Mabhida Stadium", address: "44 Isaiah Ntshangase Rd, Stamford Hill, Durban, 4023", lat: -29.8293, lng: 31.0302,
    parts: [["44", ["street_number"]], ["Isaiah Ntshangase Road", ["route"]], ["Stamford Hill", ["sublocality_level_1"]], ["Durban", ["locality"]], ["KwaZulu Natal", ["administrative_area_level_1"]]] },
};

function send(res, code, body) { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); }
const gErr = (code, status, message) => ({ error: { code, message, status } });

function failNow(res, kind, geocode) {
  if (fail === "500") return send(res, 500, gErr(500, "INTERNAL", "Internal error encountered."));
  if (geocode) return send(res, 200, { results: [], status: fail === "quota" ? "OVER_QUERY_LIMIT" : "REQUEST_DENIED", error_message: fail === "quota" ? "You have exceeded your daily request quota for this API." : "This API project is not authorized to use this API." });
  if (fail === "quota") return send(res, 429, gErr(429, "RESOURCE_EXHAUSTED", "Quota exceeded for quota metric 'Requests' and limit 'Requests per day'."));
  return send(res, 403, gErr(403, "PERMISSION_DENIED", "This API method is blocked."));
}

http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => {
    const url = new URL(req.url, `http://localhost:${port}`);
    let body = null; try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
    if (url.pathname === "/__mock/calls") return send(res, 200, { pid: process.pid, calls });
    if (url.pathname === "/__mock/reset") { calls = []; return send(res, 200, { ok: true }); }
    if (url.pathname === "/__mock/config") { fail = body && "fail" in body ? body.fail : fail; return send(res, 200, { fail }); }
    calls.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body, at: Date.now() });

    // ---- Geocoding API ----
    if (url.pathname === "/maps/api/geocode/json") {
      if (fail) return failNow(res, "geocode", true);
      if (url.searchParams.get("key") !== KEY) return send(res, 200, { results: [], status: "REQUEST_DENIED", error_message: "The provided API key is invalid. " });
      const a = url.searchParams.get("address"), ll = url.searchParams.get("latlng");
      let p = null;
      if (a) p = Object.values(PLACES).find((x) => x.address.toLowerCase().includes(a.toLowerCase().split(",")[0])) || null;
      if (ll) { const [la, ln] = ll.split(",").map(Number); p = Object.values(PLACES).sort((x, y) => Math.hypot(x.lat - la, x.lng - ln) - Math.hypot(y.lat - la, y.lng - ln))[0]; }
      if (!p) return send(res, 200, { results: [], status: "ZERO_RESULTS" });
      const id = Object.keys(PLACES).find((k) => PLACES[k] === p);
      return send(res, 200, { status: "OK", results: [{ place_id: id, formatted_address: p.address, geometry: { location: { lat: p.lat, lng: p.lng } },
        address_components: p.parts.map(([n, t]) => ({ long_name: n, short_name: n, types: t })) }] });
    }

    // ---- Places API (New) ----
    if (url.pathname.startsWith("/v1/places")) {
      if (url.searchParams.get("key")) return send(res, 403, gErr(403, "PERMISSION_DENIED", "Send the API key in the X-Goog-Api-Key header."));
      if (req.headers["x-goog-api-key"] !== KEY) return send(res, 403, gErr(403, "PERMISSION_DENIED", "API key not valid. Please pass a valid API key."));
      if (fail) return failNow(res, "places", false);
      if (url.pathname === "/v1/places:autocomplete" && req.method === "POST") {
        if (!body || typeof body.input !== "string" || !body.input) return send(res, 400, gErr(400, "INVALID_ARGUMENT", "Missing required field: input"));
        const q = body.input.toLowerCase();
        const hits = Object.entries(PLACES).filter(([, p]) => p.name.toLowerCase().includes(q) || p.address.toLowerCase().includes(q));
        return send(res, 200, { suggestions: hits.map(([id, p]) => ({ placePrediction: { placeId: id, place: `places/${id}`, text: { text: `${p.name}, ${p.address}` },
          structuredFormat: { mainText: { text: p.name }, secondaryText: { text: p.address } } } })) });
      }
      const m = /^\/v1\/places\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
      if (m && req.method === "GET") {
        if (!req.headers["x-goog-fieldmask"]) return send(res, 400, gErr(400, "INVALID_ARGUMENT", "FieldMask is a required parameter."));
        const p = PLACES[m[1]];
        if (!p) return send(res, 404, gErr(404, "NOT_FOUND", "Place not found."));
        return send(res, 200, { id: m[1], displayName: { text: p.name, languageCode: "en" }, formattedAddress: p.address, location: { latitude: p.lat, longitude: p.lng },
          addressComponents: p.parts.map(([n, t]) => ({ longText: n, shortText: n, types: t })) });
      }
    }
    send(res, 404, gErr(404, "NOT_FOUND", "Unknown path."));
  });
}).listen(port, "127.0.0.1", () => console.log(`mock-maps on ${port}`));
