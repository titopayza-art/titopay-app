// Google Maps in TicketRoom: the organiser's venue picker, the location part of
// an event page, getting there for ticket holders, the map of events and the
// admin settings. Every part is off until an admin turns it on (Admin portal,
// Google Maps). With a part off, the pages look and work as they did before.
//
// Keys: browsers only ever get the browser key (restricted to TicketRoom's web
// addresses in Google Cloud). Place search goes through TicketRoom's server,
// which holds the server key, counts each call and stops at the admin's limits.
//
// The pages hand in their own core.js helpers (mapsKit(core)), so this file
// never loads a second copy of core.js.

const PATHS = {
  pin: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z"/><path d="M9 4v14M15 6v14"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  route: '<circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="5" r="2.5"/><path d="M8.5 19H17a3.5 3.5 0 0 0 0-7H7a3.5 3.5 0 0 1 0-7h8.5"/>',
  locate: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="7"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  door: '<path d="M14 3H6v18h8"/><path d="M14 3l5 2v14l-5 2V3Z"/><path d="M11 12h.01"/>',
  car: '<path d="M5 17h14v-5l-2-5H7l-2 5v5Z"/><path d="M5 12h14"/><circle cx="8" cy="17" r="1.5"/><circle cx="16" cy="17" r="1.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  stop: '<circle cx="12" cy="12" r="9"/><rect x="9" y="9" width="6" height="6" rx="1"/>',
};
const SA = { lat: -28.8, lng: 24.9 };
const PROVINCES = ["Eastern Cape", "Free State", "Gauteng", "KwaZulu-Natal", "Limpopo", "Mpumalanga", "North West", "Northern Cape", "Western Cape"];
const json = (s) => { if (s && typeof s === "object") return s; try { const v = JSON.parse(s || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; } };
const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const fixed = (v) => (v === null ? "" : Number(v).toFixed(7).replace(/0+$/, "").replace(/\.$/, ""));
const token = () => { const a = new Uint8Array(24); crypto.getRandomValues(a); return btoa(String.fromCharCode(...a)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };

// The Maps JavaScript API, loaded once and only when a map is about to be shown.
let mapsJs = null;
function loadMapsJs(key) {
  if (window.google?.maps?.importLibrary) return Promise.resolve(window.google.maps);
  if (!mapsJs) {
    mapsJs = new Promise((resolve, reject) => {
      const cb = `trMaps${Date.now().toString(36)}`;
      const timer = setTimeout(() => { mapsJs = null; reject(new Error("Google Maps took too long to load.")); }, 15000);
      window[cb] = () => { clearTimeout(timer); delete window[cb]; resolve(window.google.maps); };
      const s = document.createElement("script");
      s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async&region=ZA&language=en&callback=${cb}`;
      s.async = true;
      s.onerror = () => { clearTimeout(timer); mapsJs = null; reject(new Error("Google Maps could not load.")); };
      document.head.append(s);
    });
  }
  return mapsJs;
}
// A pin that can be dragged: the newer marker with a map ID, the classic one without.
async function makeMarker(gm, map, position, { draggable = false, title = "", label = null, content = null } = {}) {
  if (map.trAdvanced) {
    const { AdvancedMarkerElement } = await gm.importLibrary("marker");
    const m = new AdvancedMarkerElement({ map, position, title, gmpDraggable: draggable, content: content || undefined });
    return { raw: m, on: (ev, fn) => m.addListener(ev === "drag" ? "dragend" : ev, fn), pos: () => { const p = m.position; return { lat: typeof p.lat === "function" ? p.lat() : p.lat, lng: typeof p.lng === "function" ? p.lng() : p.lng }; }, set: (p) => { m.position = p; }, drop: () => { m.map = null; } };
  }
  const { Marker } = await gm.importLibrary("marker");
  const m = new Marker({ map, position, title, draggable, label: label || undefined });
  return { raw: m, on: (ev, fn) => m.addListener(ev === "drag" ? "dragend" : ev, fn), pos: () => ({ lat: m.getPosition().lat(), lng: m.getPosition().lng() }), set: (p) => m.setPosition(p), drop: () => m.setMap(null) };
}
async function makeMap(gm, el, { center, zoom, mapId }) {
  const { Map } = await gm.importLibrary("maps");
  const map = new Map(el, { center, zoom, mapId: mapId || undefined, mapTypeControl: false, streetViewControl: false, fullscreenControl: true, clickableIcons: false, gestureHandling: "cooperative" });
  map.trAdvanced = !!mapId;
  return map;
}

export function mapsKit(k) {
  const { html, raw, render, $, $$, get, post, put, del, toast, fmtDateTime, toLocalInput, fromLocalInput, siteInfo, confirmDialog } = k;
  const ico = (n, s = 16) => raw(`<svg class="ico" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[n]}</svg>`);
  const config = async () => ((siteInfo ? await siteInfo() : null) || {}).maps || {};

  // ---- the public event page ----------------------------------------------------
  // Arrival notes (entrance, parking, getting there) and the map, under Venue.
  function notes(loc) {
    const rows = [["door", "Entrance", loc.entrance], ["car", "Parking", loc.parking], ["route", "Getting there", loc.arrival]].filter((r) => r[2]);
    return rows.length ? html`<dl class="loc-notes">${rows.map(([i, t, v]) => html`<div><dt>${ico(i)}${t}</dt><dd class="prose">${v}</dd></div>`)}</dl>` : "";
  }
  function venueExtras(e) {
    const loc = e.location || {};
    return html`${notes(loc)}${loc.embedUrl ? html`<div class="loc-map" data-map-embed="${loc.embedUrl}" data-map-title="Map of ${e.venue_name}, ${e.city}"><button type="button" class="btn btn-ghost btn-sm" data-map-now>${ico("map")}Show the map</button></div>` : ""}`;
  }
  // For an online event or a secret venue: what everyone may know, and when.
  function placeNote(e) {
    const loc = e.location || {};
    if (loc.mode === "online") return html`<section class="ev2-sec card"><h2>Event location</h2><div class="ev2-main"><div class="ev2-venue">${ico("globe", 20)}<div><h3 class="mb-0">Online event</h3>
      <p class="mb-0">${e.venue_name ? html`Hosted on ${e.venue_name}. ` : ""}The link to join is with your tickets once you have booked, and in your confirmation email.</p></div></div>${notes(loc)}</div></section>`;
    if (loc.mode === "hidden") return html`<section class="ev2-sec card"><h2>Event location</h2><div class="ev2-main"><div class="ev2-venue">${ico("lock", 20)}<div><h3 class="mb-0">Secret venue</h3>
      <p class="mb-0">In ${e.city}${e.province ? `, ${e.province}` : ""}. Ticket holders get the address by email${loc.revealAt ? html` on <strong>${fmtDateTime(loc.revealAt)}</strong>` : " before the event"}.</p></div></div>${notes(loc)}</div></section>`;
    return "";
  }
  // The embedded map loads when it scrolls into view (or when asked), never before.
  function wireEventLocation(root = document) {
    $$("[data-map-embed]", root).forEach((box) => {
      let done = false;
      const show = () => {
        if (done) return; done = true;
        const f = document.createElement("iframe");
        f.src = box.dataset.mapEmbed; f.title = box.dataset.mapTitle || "Map"; f.loading = "lazy"; f.referrerPolicy = "no-referrer-when-downgrade"; f.allowFullscreen = true;
        box.replaceChildren(f); box.classList.add("is-on");
      };
      $("[data-map-now]", box)?.addEventListener("click", show);
      if ("IntersectionObserver" in window) {
        const io = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) { io.disconnect(); show(); } }, { rootMargin: "200px" });
        io.observe(box);
      }
    });
  }
  const directionsLinks = (e) => {
    const loc = e.location || {};
    const place = [e.venue_name, e.address, e.city, e.province].filter(Boolean).join(", ");
    const at = loc.lat !== null && loc.lat !== undefined ? `${loc.lat},${loc.lng}` : place;
    return { google: loc.directionsUrl || `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(place)}`, apple: `https://maps.apple.com/?daddr=${encodeURIComponent(at)}`, waze: loc.lat !== null && loc.lat !== undefined ? `https://waze.com/ul?ll=${encodeURIComponent(at)}&navigate=yes` : `https://waze.com/ul?q=${encodeURIComponent(place)}&navigate=yes` };
  };

  // ---- ticket holders: the order page -------------------------------------------
  function holderCard(loc) {
    if (!loc) return "";
    const body = loc.mode === "online"
      ? html`<p class="mb-0">${loc.onlineUrl ? html`<a class="btn btn-primary btn-sm" href="${loc.onlineUrl}" target="_blank" rel="noopener noreferrer">${ico("globe")}Join online</a>` : "The organiser will send the link to join."}</p>${loc.onlineUrl ? html`<p class="tiny muted mb-0">Keep this link to yourself: it is for ticket holders.</p>` : ""}`
      : loc.mode === "hidden" && !loc.revealed
        ? html`<p class="mb-0">${ico("lock")} The venue is a secret until <strong>${fmtDateTime(loc.revealAt)}</strong>. We will email you the address then, and it will show here.</p>`
        : html`<p class="mb-0"><strong>${loc.venue}</strong>${loc.address ? html`<br>${loc.address}` : ""}${loc.city ? html`<br>${loc.city}` : ""}</p>${loc.directionsUrl ? html`<div class="row"><a class="btn btn-ghost btn-sm" href="${loc.directionsUrl}" target="_blank" rel="noopener noreferrer">${ico("route")}Get directions</a></div>` : ""}`;
    return html`<div class="card flat stack loc-holder" data-holder-location><h3 class="mb-0">${loc.mode === "online" ? "Joining" : "Getting there"}</h3>${body}${notes(loc)}</div>`;
  }

  // ---- organisers: the venue picker --------------------------------------------
  // Fills the "Where guests should go" part of the event form. The hidden fields
  // are sent with the form; parts that are switched off add nothing.
  async function wireVenuePicker(form, e = {}, base) {
    const box = $("[data-maps-venue]", form);
    if (!box) return;
    const cfg = await config();
    if (!cfg.venueDetails && !cfg.placesSearch && !cfg.pinMap) return;
    const info = json(e.location_info), secret = json(e.secret_location);
    const st = { mode: e.location_mode || "venue", lat: num(e.lat), lng: num(e.lng), placeId: e.place_id || "", info, secret, revealAt: e.reveal_at || "", session: "", venues: [] };
    const F = form.elements;
    const hidden = (n, v) => html`<input type="hidden" name="${n}" value="${v}">`;
    render(box, html`
      ${cfg.venueDetails ? html`<fieldset class="field loc-mode"><legend class="label">Type of location</legend><div class="seg" role="radiogroup">
        ${[["venue", "At a venue"], ["online", "Online"], ["hidden", "Secret venue"]].map(([v, l]) => html`<label class="seg-opt"><input type="radio" name="loc_mode" value="${v}" ${raw(st.mode === v ? "checked" : "")}><span>${l}</span></label>`)}</div>
        <span class="hint" data-mode-hint></span></fieldset>` : ""}
      ${cfg.venueDetails ? html`<div class="row loc-saved" data-saved hidden><div class="field grow"><label for="loc-saved">Saved venues</label><select id="loc-saved"><option value="">Choose a saved venue</option></select></div>
        <button type="button" class="btn btn-ghost btn-sm" data-save-venue>Save this venue</button></div>` : ""}
      ${cfg.placesSearch ? html`<div class="field loc-search" data-search-wrap><label for="loc-q" data-search-label>Find the venue on Google Maps</label>
        <div class="loc-combo"><span class="loc-combo-ico">${ico("search")}</span><input id="loc-q" type="search" autocomplete="off" maxlength="120" role="combobox" aria-expanded="false" aria-controls="loc-list" aria-autocomplete="list" placeholder="Venue name or street address">
        <ul id="loc-list" class="loc-list" role="listbox" hidden></ul></div>
        <span class="hint">Pick a result to fill in the name, address and pin. You can still change them.</span></div>` : ""}
      ${cfg.pinMap ? html`<div class="field loc-pin" data-pin-wrap><span class="label">Pin on the map</span><div class="loc-pin-map" data-pin-map><button type="button" class="btn btn-ghost btn-sm" data-pin-load>${ico("map")}Show the map</button></div>
        <span class="hint" data-pin-hint>Drag the pin to the entrance guests should use. Tap the map to place it.</span>
        <div class="row">${cfg.placesSearch ? html`<button type="button" class="btn btn-link btn-sm" data-pin-address hidden>Fill the address from the pin</button>` : ""}<button type="button" class="btn btn-link btn-sm" data-pin-clear hidden>Remove the pin</button></div></div>` : ""}
      ${cfg.venueDetails ? html`<div class="loc-online stack" data-online hidden><div class="field"><label for="loc-url">Link to join</label><input id="loc-url" type="url" maxlength="490" placeholder="https://" value="${info.onlineUrl || ""}"><span class="hint">Only ticket holders see it: on their tickets, the order page and in their emails.</span></div></div>
      <div class="loc-secret stack card flat" data-secret hidden><div><strong>The real venue</strong><p class="small muted mb-0">Kept private until the time below. The venue name and town above are what everyone sees, for example "Secret warehouse, Newtown".</p></div>
        <div class="grid-2"><div class="field"><label for="sec-name">Venue name</label><input id="sec-name" maxlength="140" value="${secret.venueName || ""}"></div>
          <div class="field"><label for="sec-address">Street address</label><input id="sec-address" maxlength="240" value="${secret.address || ""}"></div></div>
        <div class="grid-2"><div class="field"><label for="sec-city">City or town</label><input id="sec-city" maxlength="80" value="${secret.city || ""}"></div>
          <div class="field"><label for="sec-prov">Province</label><select id="sec-prov"><option value="">Choose province</option>${PROVINCES.map((p) => html`<option ${raw(secret.province === p ? "selected" : "")}>${p}</option>`)}</select></div></div>
        <div class="field"><label for="sec-reveal">Tell ticket holders on</label><input id="sec-reveal" type="datetime-local" value="${toLocalInput(st.revealAt)}"><span class="hint">At least an hour before the start. We email every ticket holder the address then, and it shows on their tickets.</span></div></div>
      <details class="loc-arrive" ${raw(info.entrance || info.parking || info.arrival ? "open" : "")}><summary>Arrival details <span class="muted">(optional)</span></summary>
        <div class="stack mt"><div class="field"><label for="loc-entrance">Entrance</label><input id="loc-entrance" maxlength="300" value="${info.entrance || ""}" placeholder="e.g. Gate 3 on Jeppe Street"></div>
        <div class="field"><label for="loc-parking">Parking</label><textarea id="loc-parking" rows="2" maxlength="600" placeholder="Where to park, the price, and when it opens">${info.parking || ""}</textarea></div>
        <div class="field"><label for="loc-arrival">Getting there</label><textarea id="loc-arrival" rows="2" maxlength="800" placeholder="Taxi drop-off, nearest station, landmarks">${info.arrival || ""}</textarea><span class="hint">Shown on the event page, the tickets and the reminder emails.</span></div></div></details>` : ""}
      <div hidden data-loc-hidden>${cfg.venueDetails ? html`${hidden("locationMode", st.mode)}${hidden("locationInfo", "")}${hidden("secretLocation", "")}${hidden("revealAt", st.revealAt)}` : ""}${cfg.placesSearch || cfg.pinMap ? html`${hidden("lat", fixed(st.lat))}${hidden("lng", fixed(st.lng))}${hidden("placeId", st.placeId)}` : ""}</div>`);

    const set = (n, v) => { if (F[n]) F[n].value = v ?? ""; };
    const pinFields = () => { set("lat", fixed(st.lat)); set("lng", fixed(st.lng)); set("placeId", st.placeId); };
    const sync = () => {
      if (!cfg.venueDetails) return pinFields();
      const i = {};
      for (const [k, id] of [["entrance", "#loc-entrance"], ["parking", "#loc-parking"], ["arrival", "#loc-arrival"]]) { const v = $(id, box).value.trim(); if (v) i[k] = v; }
      if (st.mode === "online") { const u = $("#loc-url", box).value.trim(); if (u) i.onlineUrl = u; }
      set("locationMode", st.mode);
      set("locationInfo", Object.keys(i).length ? JSON.stringify(i) : "");
      const sec = {};
      if (st.mode === "hidden") {
        for (const [k, id] of [["venueName", "#sec-name"], ["address", "#sec-address"], ["city", "#sec-city"], ["province", "#sec-prov"]]) { const v = $(id, box).value.trim(); if (v) sec[k] = v; }
        if (st.secret.lat !== undefined && st.secret.lat !== null) { sec.lat = st.secret.lat; sec.lng = st.secret.lng; }
        if (st.secret.placeId) sec.placeId = st.secret.placeId;
      }
      set("secretLocation", Object.keys(sec).length ? JSON.stringify(sec) : "");
      set("revealAt", st.mode === "hidden" && $("#sec-reveal", box).value ? fromLocalInput($("#sec-reveal", box).value) : "");
      if (st.mode === "venue") pinFields(); else { set("lat", ""); set("lng", ""); set("placeId", ""); }
    };
    const showMode = () => {
      const m = st.mode;
      if ($("[data-online]", box)) $("[data-online]", box).hidden = m !== "online";
      if ($("[data-secret]", box)) $("[data-secret]", box).hidden = m !== "hidden";
      if ($("[data-pin-wrap]", box)) $("[data-pin-wrap]", box).hidden = m !== "venue";
      if ($("[data-search-label]", box)) $("[data-search-label]", box).textContent = m === "hidden" ? "Find the real venue on Google Maps" : "Find the venue on Google Maps";
      if ($("[data-search-wrap]", box)) $("[data-search-wrap]", box).hidden = m === "online";
      const hint = $("[data-mode-hint]", box);
      if (hint) hint.textContent = m === "online" ? "Put the platform (for example Zoom or YouTube) as the venue, and your town." : m === "hidden" ? "Everyone sees the town. Ticket holders get the real address at the time you choose." : "";
      const vn = form.querySelector('label[for="venueName"]');
      if (vn) vn.textContent = m === "online" ? "Online platform" : m === "hidden" ? "Venue name everyone sees" : "Venue or online platform";
      sync();
    };
    $$('[name="loc_mode"]', box).forEach((r) => r.addEventListener("change", () => { st.mode = r.value; showMode(); }));
    $$("input, textarea, select", box).forEach((x) => { if (!x.closest("[data-loc-hidden]") && x.name !== "loc_mode") x.addEventListener("input", sync); });
    // Fill the public fields (at a venue) or the secret venue's fields from a place.
    const fill = (p) => {
      if (st.mode === "hidden") {
        $("#sec-name", box).value = p.venueName || $("#sec-name", box).value; $("#sec-address", box).value = p.address || p.formatted || ""; $("#sec-city", box).value = p.city || "";
        if (p.province) $("#sec-prov", box).value = p.province;
        st.secret = { ...st.secret, lat: num(p.lat), lng: num(p.lng), placeId: p.placeId || "" };
      } else {
        if (p.venueName && F.venueName) F.venueName.value = p.venueName;
        if (F.address) F.address.value = p.address || p.formatted || F.address.value;
        if (p.city && F.city) F.city.value = p.city;
        if (p.province && F.province) F.province.value = p.province;
        st.lat = num(p.lat); st.lng = num(p.lng); st.placeId = p.placeId || "";
        pin?.move();
      }
      sync();
    };

    // Saved venues.
    if (cfg.venueDetails) {
      const sel = $("#loc-saved", box);
      const loadSaved = async () => {
        try { st.venues = (await get(`${base}/venues`)).venues || []; } catch { st.venues = []; }
        sel.length = 1;
        st.venues.forEach((v) => sel.add(new Option(`${v.name}, ${v.city}`, v.id)));
        $("[data-saved]", box).hidden = false;
        sel.closest(".field").hidden = !st.venues.length;
      };
      sel.addEventListener("change", () => {
        const v = st.venues.find((x) => x.id === sel.value); if (!v) return;
        const d = json(v.details_json);
        fill({ venueName: v.name, address: v.address, city: v.city, province: v.province, lat: v.lat, lng: v.lng, placeId: v.place_id });
        for (const [kk, id] of [["entrance", "#loc-entrance"], ["parking", "#loc-parking"], ["arrival", "#loc-arrival"]]) if (d[kk]) $(id, box).value = d[kk];
        if (d.entrance || d.parking || d.arrival) $(".loc-arrive", box).open = true;
        sync();
      });
      $("[data-save-venue]", box).addEventListener("click", async (ev) => {
        const b = ev.currentTarget; b.disabled = true;
        try {
          const li = F.locationInfo.value ? json(F.locationInfo.value) : {}; delete li.onlineUrl;
          await post(`${base}/venues`, { name: F.venueName.value.trim(), address: F.address?.value.trim() || "", city: F.city.value.trim(), province: F.province?.value || "", placeId: st.placeId || "", lat: fixed(st.lat), lng: fixed(st.lng), locationInfo: Object.keys(li).length ? JSON.stringify(li) : "" });
          toast("Venue saved. Pick it from Saved venues next time.", "good"); await loadSaved();
        } catch (err) { toast(err.message, "bad"); }
        b.disabled = false;
      });
      loadSaved();
    }

    // Place search: suggestions after a pause in typing, from three letters, one
    // search session per venue picked (Google bills a session, not each letter).
    if (cfg.placesSearch) {
      const q = $("#loc-q", box), list = $("#loc-list", box);
      let timer = 0, seq = 0, items = [], active = -1;
      const close = () => { list.hidden = true; q.setAttribute("aria-expanded", "false"); q.removeAttribute("aria-activedescendant"); active = -1; };
      const draw = () => {
        render(list, html`${items.map((s, i) => html`<li id="loc-opt-${i}" role="option" class="${i === active ? "is-active" : ""}" aria-selected="${i === active}" data-i="${i}">${ico("pin")}<span><strong>${s.main}</strong>${s.secondary ? html`<br><span class="small muted">${s.secondary}</span>` : ""}</span></li>`)}`);
        list.hidden = !items.length; q.setAttribute("aria-expanded", String(!!items.length));
        if (active >= 0) q.setAttribute("aria-activedescendant", `loc-opt-${active}`);
        $$("li", list).forEach((li) => li.addEventListener("mousedown", (ev) => { ev.preventDefault(); pick(items[Number(li.dataset.i)]); }));
      };
      const pick = async (s) => {
        close(); q.value = s.main;
        try {
          const { place } = await get(`${base}/maps/place/${encodeURIComponent(s.placeId)}?session=${encodeURIComponent(st.session || token())}`);
          fill(place); q.value = ""; toast("Venue filled in. Check the details.", "good");
        } catch (err) { toast(err.message, "bad"); }
        st.session = "";
      };
      q.addEventListener("input", () => {
        clearTimeout(timer);
        const text = q.value.trim();
        if (text.length < 3) { items = []; close(); return; }
        if (!st.session) st.session = token();
        timer = setTimeout(async () => {
          const mine = ++seq;
          try {
            const r = await get(`${base}/maps/autocomplete?q=${encodeURIComponent(text)}&session=${encodeURIComponent(st.session)}`);
            if (mine !== seq) return;
            items = r.suggestions || []; active = -1; draw();
          } catch (err) { if (mine === seq) { items = []; close(); toast(err.message, "bad"); } }
        }, 300);
      });
      q.addEventListener("keydown", (ev) => {
        if (list.hidden) return;
        if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); active = (active + (ev.key === "ArrowDown" ? 1 : items.length - 1)) % items.length; draw(); }
        else if (ev.key === "Enter" && active >= 0) { ev.preventDefault(); pick(items[active]); }
        else if (ev.key === "Escape") close();
      });
      q.addEventListener("blur", () => setTimeout(close, 150));
    }

    // The pin: loaded when the organiser asks for the map, or straight away when
    // the event already has a pin.
    let pin = null;
    if (cfg.pinMap) {
      const wrap = $("[data-pin-map]", box);
      const addrBtn = $("[data-pin-address]", box), clearBtn = $("[data-pin-clear]", box);
      const buttons = () => { if (addrBtn) addrBtn.hidden = st.lat === null; clearBtn.hidden = st.lat === null; };
      pin = {
        map: null, marker: null, gm: null,
        async load() {
          if (this.map) return;
          try {
            this.gm = await loadMapsJs(cfg.browserKey);
            wrap.replaceChildren(); wrap.classList.add("is-on");
            const has = st.lat !== null;
            this.map = await makeMap(this.gm, wrap, { center: has ? { lat: st.lat, lng: st.lng } : SA, zoom: has ? 17 : 5, mapId: cfg.mapId });
            this.map.addListener("click", (ev) => { st.lat = ev.latLng.lat(); st.lng = ev.latLng.lng(); st.placeId = ""; this.move(false); sync(); });
            if (has) await this.place();
          } catch (err) { this.map = null; render(wrap, html`<p class="small muted mb-0">${err.message} Type the address instead; the event works the same.</p>`); }
        },
        async place() {
          if (this.marker) { this.marker.set({ lat: st.lat, lng: st.lng }); return; }
          this.marker = await makeMarker(this.gm, this.map, { lat: st.lat, lng: st.lng }, { draggable: true, title: "Venue pin" });
          this.marker.on("drag", () => { const p = this.marker.pos(); st.lat = p.lat; st.lng = p.lng; st.placeId = ""; sync(); buttons(); });
        },
        async move(recentre = true) {
          buttons();
          if (st.lat === null) { this.marker?.drop(); this.marker = null; return; }
          if (!this.map) return this.load();
          await this.place();
          if (recentre) { this.map.setCenter({ lat: st.lat, lng: st.lng }); this.map.setZoom(17); }
        },
      };
      $("[data-pin-load]", box)?.addEventListener("click", () => pin.load());
      clearBtn.addEventListener("click", () => { st.lat = null; st.lng = null; st.placeId = ""; pin.move(); sync(); });
      addrBtn?.addEventListener("click", async () => {
        try { const { place } = await get(`${base}/maps/reverse?lat=${st.lat}&lng=${st.lng}`); if (F.address && (place.address || place.formatted)) F.address.value = place.address || place.formatted; if (place.city && F.city) F.city.value = place.city; if (place.province && F.province) F.province.value = place.province; toast("Address filled in from the pin.", "good"); }
        catch (err) { toast(err.message, "bad"); }
      });
      buttons();
      if (st.lat !== null) pin.load();
    }
    showMode();
  }

  // ---- the map of events (home page) ---------------------------------------------
  // Pins for events with a public venue; nearby pins join into one numbered
  // circle until the visitor zooms in. The visitor's own position is asked for
  // only when they press "Near me".
  function discovery(el, cfg) {
    let gm = null, map = null, marks = [], events = [], info = null, me = null, round = 0;
    const draw = async () => {
      if (!map) return;
      const mine = ++round;
      marks.forEach((m) => m.drop()); marks = [];
      const proj = map.getProjection(); const zoom = map.getZoom(); const bounds = map.getBounds();
      if (!proj || !bounds) return;
      const cell = 56 / 2 ** zoom; // grid size in world units
      const groups = new Map();
      for (const e of events) {
        if (e.lat === null || e.lat === undefined) continue;
        const w = proj.fromLatLngToPoint(new gm.LatLng(e.lat, e.lng));
        const key = `${Math.floor(w.x / cell)}:${Math.floor(w.y / cell)}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(e);
      }
      for (const list of groups.values()) {
        const lat = list.reduce((s, e) => s + e.lat, 0) / list.length, lng = list.reduce((s, e) => s + e.lng, 0) / list.length;
        if (list.length === 1) {
          const e = list[0];
          const m = await makeMarker(gm, map, { lat, lng }, { title: e.title });
          if (mine !== round) { m.drop(); return; }
          m.on("click", () => {
            info ||= new gm.InfoWindow();
            const d = document.createElement("div"); d.className = "loc-pop";
            render(d, html`<strong>${e.title}</strong><br><span class="small">${fmtDateTime(e.starts_at)}</span><br><span class="small muted">${e.venue_name}, ${e.city}</span><br><a href="/events/${e.slug}">See the event</a>`);
            info.setContent(d); info.open({ map, anchor: m.raw });
          });
          marks.push(m);
        } else {
          const c = document.createElement("span"); c.className = "loc-cluster"; c.textContent = String(list.length);
          const m = await makeMarker(gm, map, { lat, lng }, { title: `${list.length} events`, label: { text: String(list.length), color: "#fff", fontWeight: "700" }, content: c });
          if (mine !== round) { m.drop(); return; }
          m.on("click", () => { map.setCenter({ lat, lng }); map.setZoom(Math.min(zoom + 2, 18)); });
          marks.push(m);
        }
      }
    };
    return {
      async show(list) {
        events = list;
        if (!map) {
          try {
            gm = await loadMapsJs(cfg.browserKey);
            el.replaceChildren();
            map = await makeMap(gm, el, { center: SA, zoom: 5, mapId: cfg.mapId });
            map.addListener("idle", draw);
          } catch (err) { render(el, html`<p class="muted center">${err.message} The list of events still works.</p>`); return; }
        }
        const pts = events.filter((e) => e.lat !== null && e.lat !== undefined);
        if (pts.length) { const b = new gm.LatLngBounds(); pts.forEach((e) => b.extend({ lat: e.lat, lng: e.lng })); if (pts.length === 1) { map.setCenter(b.getCenter()); map.setZoom(13); } else map.fitBounds(b, 40); }
        draw();
        return pts.length;
      },
      nearMe() {
        if (!navigator.geolocation) { toast("Your browser can't share its location.", "bad"); return; }
        navigator.geolocation.getCurrentPosition(async (p) => {
          const at = { lat: p.coords.latitude, lng: p.coords.longitude };
          if (!map) return;
          map.setCenter(at); map.setZoom(11);
          if (!me) { const dot = document.createElement("span"); dot.className = "loc-me"; me = await makeMarker(gm, map, at, { title: "You are here", content: dot }); } else me.set(at);
        }, () => toast("Location was not shared. You can still move the map.", "bad"), { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 });
      },
    };
  }

  // ---- admin: Google Maps --------------------------------------------------------
  async function adminPage(main, { head }) {
    let v = await get("/api/admin/maps");
    const rand = (c) => `R${(Number(c || 0) / 100).toFixed(2)}`;
    const draw = () => {
      const s = v.settings, u = v.usage;
      const t = s.lastTest;
      render(main, html`${head("Google Maps", "Venue search, maps on event pages and directions. Everything is off until you turn it on here.")}
        <div class="stack-lg maps-admin">
          ${s.stopped ? html`<p class="callout bad mb-0"><strong>Stopped${s.stoppedBy ? ` by ${s.stoppedBy}` : ""}${s.stoppedAt ? ` on ${fmtDateTime(s.stoppedAt)}` : ""}.</strong> No calls go to Google and no maps are shown. Event pages show the typed address and directions links as before.</p>` : ""}
          ${v.csp.wanted && !v.csp.flag ? html`<p class="callout warn mb-0">Maps are on, but TicketRoom could not write the file <span class="mono">maps.on</span> next to index.html, so browsers would block Google's map. Make the folder writable, then open this page again. Until then, maps stay hidden and the rest works.</p>` : ""}
          <section class="card stack"><h2 class="mb-0">Keys</h2>
            <p class="small muted mb-0">Saved under Integrations, Google Maps. Use two keys: a browser key restricted to your web addresses (HTTP referrers) and to the Maps JavaScript and Maps Embed APIs, and a server key restricted to this server's IP address and to Places API (New) and Geocoding. The server key never reaches a browser.</p>
            <ul class="maps-keys">${[["browserKey", "Browser key"], ["serverKey", "Server key"], ["mapId", "Map ID (optional, for the newer pins)"]].map(([kk, l]) => html`<li>${ico(v.keys[kk] ? "check" : "close")}<span>${l}: ${v.keys[kk] ? "saved" : "not saved"}</span></li>`)}</ul>
            <div class="row"><a class="btn btn-ghost btn-sm" href="#/integrations">Open Integrations</a><button class="btn btn-ghost btn-sm" type="button" data-test ${raw(v.keys.serverKey ? "" : "disabled")}>Test the server key</button></div>
            ${t ? html`<p class="small mb-0 ${t.ok ? "good" : "bad"}" data-test-result>${t.ok ? "Passed" : "Failed"} · ${fmtDateTime(t.at)} · ${t.ms} ms · ${t.detail}</p>` : html`<p class="small muted mb-0" data-test-result>Not tested yet.</p>`}</section>
          <form class="card stack" id="maps-form"><h2 class="mb-0">What is switched on</h2>
            <label class="check"><input type="checkbox" name="enabled" ${raw(s.enabled ? "checked" : "")}><span><strong>Google Maps on</strong><br><span class="small muted">Off turns every part below off at once.</span></span></label>
            <div class="maps-feats">${Object.entries(v.features).map(([f, x]) => html`<label class="check"><input type="checkbox" name="f_${f}" ${raw(x.on ? "checked" : "")}><span>${x.label}${x.needs ? html`<br><span class="small muted">Needs the ${x.needs === "serverKey" ? "server" : "browser"} key${!v.keys[x.needs] ? " (not saved yet)" : ""}</span>` : ""}${x.on && !x.works && s.enabled && !s.stopped ? html`<br><span class="small bad">Not working: check the key</span>` : ""}</span></label>`)}</div>
            <h3 class="mb-0">Limits</h3>
            <p class="small muted mb-0">These limit TicketRoom's own calls to Google (place search, place details, addresses from a pin). Map loads in browsers are limited in Google Cloud: set a daily quota on the browser key there.</p>
            <div class="grid-2"><div class="field"><label for="m-daily">Calls a day</label><input id="m-daily" name="dailyCalls" type="number" min="0" max="100000" value="${s.dailyCalls}"></div>
              <div class="field"><label for="m-month">Monthly budget (rand)</label><input id="m-month" name="monthlyRand" type="number" min="0" step="0.01" value="${(s.monthlyRandCents / 100).toFixed(2)}"></div></div>
            <div class="grid-2"><div class="field"><label for="m-min">Searches a minute, per person</label><input id="m-min" name="perUserMinute" type="number" min="1" max="600" value="${s.perUserMinute}"></div>
              <div class="field"><label for="m-day">Searches a day, per person</label><input id="m-day" name="perUserDay" type="number" min="1" max="20000" value="${s.perUserDay}"></div></div>
            <h3 class="mb-0">Google's prices</h3>
            <p class="small muted mb-0">From Google's price list, in US dollars per 1,000 calls, so spending is counted against the budget. Place search needs these before it can be turned on.</p>
            <div class="grid-3">${Object.entries({ autocomplete: "Place search", details: "Place details", geocode: "Address from a pin" }).map(([kk, l]) => html`<div class="field"><label for="m-p-${kk}">${l} (US$)</label><input id="m-p-${kk}" name="p_${kk}" type="number" min="0" step="0.01" value="${(s.prices[kk] / 100).toFixed(2)}"></div>`)}
              </div>
            <div class="field"><label for="m-fx">Rand per US dollar</label><input id="m-fx" name="fx" type="number" min="5" max="100" step="0.01" value="${(s.randPerDollarCents / 100).toFixed(2)}"></div>
            <div class="row"><button class="btn btn-primary" type="submit">Save</button></div></form>
          <section class="card stack"><h2 class="mb-0">Use</h2>
            <div class="kpis maps-kpis"><div><span class="small muted">Calls today</span><strong>${u.day.calls}</strong><span class="small muted">of ${s.dailyCalls}</span></div>
              <div><span class="small muted">Spent this month</span><strong>${rand(u.month.costCents)}</strong><span class="small muted">of ${rand(s.monthlyRandCents)}</span></div>
              <div><span class="small muted">Errors this month</span><strong>${u.month.errors}</strong></div>
              <div><span class="small muted">Events with a pin</span><strong>${v.events.withPin}</strong><span class="small muted">${v.events.online} online · ${v.events.secret} secret · ${v.events.savedVenues} saved venues</span></div></div>
            ${u.byApi.length ? html`<div class="table-wrap"><table><thead><tr><th>Call</th><th class="num">This month</th><th class="num">Errors</th><th class="num">Cost</th></tr></thead><tbody>${u.byApi.map((r) => html`<tr><td>${v.apis[r.api] || r.api}</td><td class="num">${r.calls}</td><td class="num">${r.errors}</td><td class="num">${rand(r.costCents)}</td></tr>`)}</tbody></table></div>` : html`<p class="small muted mb-0">No calls to Google yet this month.</p>`}
            ${s.lastError ? html`<p class="small mb-0">Last error: ${s.lastError.detail} (${fmtDateTime(s.lastError.at)})</p>` : ""}</section>
          <section class="card stack"><h2 class="mb-0">Emergency stop</h2><p class="small muted mb-0">Stops every call to Google and hides the maps straight away. Event pages keep the typed address and directions links. Anyone on the team can stop it; only an admin can turn it back on.</p>
            <div class="row">${s.stopped ? html`<button class="btn btn-primary" type="button" data-start>Turn back on</button>` : html`<button class="btn btn-danger" type="button" data-stop>${ico("stop")}Stop Google Maps</button>`}</div></section>
        </div>`);
      $("#maps-form").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const f = ev.currentTarget.elements;
        const cents = (x) => Math.round(Number(x || 0) * 100);
        const body = { enabled: f.enabled.checked, dailyCalls: Number(f.dailyCalls.value), monthlyRandCents: cents(f.monthlyRand.value), perUserMinute: Number(f.perUserMinute.value), perUserDay: Number(f.perUserDay.value),
          randPerDollarCents: cents(f.fx.value), features: Object.fromEntries(Object.keys(v.features).map((x) => [x, f[`f_${x}`].checked])), prices: Object.fromEntries(["autocomplete", "details", "geocode"].map((x) => [x, cents(f[`p_${x}`].value)])) };
        try { v = await put("/api/admin/maps", body); toast("Saved.", "good"); draw(); }
        catch (err) { toast(err.details ? Object.values(err.details).join(" ") : err.message, "bad"); }
      });
      $("[data-test]")?.addEventListener("click", async (ev) => { ev.currentTarget.disabled = true; try { v = await post("/api/admin/maps/test", {}); toast(v.result.ok ? "The server key works." : "The test failed. See the reason under the button.", v.result.ok ? "good" : "bad"); draw(); } catch (err) { toast(err.message, "bad"); draw(); } });
      $("[data-stop]")?.addEventListener("click", async () => { if (confirmDialog && !(await confirmDialog("Stop Google Maps?", "No more calls go to Google and maps are hidden until an admin turns them back on.", { confirm: "Stop" }))) return; v = await post("/api/admin/maps/stop", {}); toast("Google Maps stopped.", "good"); draw(); });
      $("[data-start]")?.addEventListener("click", async () => { v = await post("/api/admin/maps/start", {}); toast("Google Maps is back on.", "good"); draw(); });
    };
    draw();
  }

  return { config, ico, notes, venueExtras, placeNote, wireEventLocation, directionsLinks, holderCard, wireVenuePicker, discovery, adminPage };
}
