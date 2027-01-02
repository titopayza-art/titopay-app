// TicketRoom shared client. Every dynamic value that reaches innerHTML goes
// through esc() / html``. No inline handlers or styles (CSP forbids them).

export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const RAW = Symbol("raw");
export const raw = (s) => ({ [RAW]: String(s) });
export function html(strings, ...values) {
  let out = strings[0];
  values.forEach((v, i) => {
    const part = Array.isArray(v) ? v.map((x) => (x && x[RAW] !== undefined ? x[RAW] : esc(x))).join("") : v && v[RAW] !== undefined ? v[RAW] : esc(v);
    out += part + strings[i + 1];
  });
  return raw(out);
}
export const render = (el, tpl) => { el.innerHTML = tpl && tpl[RAW] !== undefined ? tpl[RAW] : esc(tpl); return el; };
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ---------- formatting (South Africa) ----------
const TZ = "Africa/Johannesburg";
export function money(cents) {
  const n = Number(cents || 0);
  const abs = Math.abs(n);
  const r = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${n < 0 ? "−" : ""}R${r}${abs % 100 ? "." + String(abs % 100).padStart(2, "0") : ""}`;
}
export const moneyExact = (c) => { const n = Number(c || 0), a = Math.abs(n); return `${n < 0 ? "−" : ""}R${Math.floor(a / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ")}.${String(a % 100).padStart(2, "0")}`; };
export const fmtDate = (d, o = { weekday: "short", day: "numeric", month: "short", year: "numeric" }) => d ? new Intl.DateTimeFormat("en-ZA", { timeZone: TZ, ...o }).format(new Date(d)) : "";
export const fmtTime = (d) => d ? new Intl.DateTimeFormat("en-ZA", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(d)) : "";
export const fmtDateTime = (d) => d ? `${fmtDate(d)} · ${fmtTime(d)}` : "";
export const dayNum = (d) => new Intl.DateTimeFormat("en-ZA", { timeZone: TZ, day: "numeric" }).format(new Date(d));
export const monShort = (d) => new Intl.DateTimeFormat("en-ZA", { timeZone: TZ, month: "short" }).format(new Date(d));
// Date and time boxes (datetime-local) always mean South African time, the
// same zone every date is shown in, whatever zone the browser is set to.
// South Africa keeps +02:00 all year (no daylight saving).
export const toLocalInput = (d) => {
  if (!d) return "";
  const x = new Date(d);
  if (Number.isNaN(x.getTime())) return "";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(x).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
};
export const fromLocalInput = (v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(v || ""));
  return m ? new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] || "00"}+02:00`).toISOString() : undefined;
};
export const parseRand = (s) => { const t = String(s || "").replace(/^R\s*/i, "").replace(/\s/g, "").replace(",", "."); if (!/^\d{1,9}(\.\d{1,2})?$/.test(t)) return null; const [w, f = ""] = t.split("."); return Number(w) * 100 + Number((f + "00").slice(0, 2)); };
export const idem = () => (crypto.randomUUID ? crypto.randomUUID() : `k${Date.now()}${Math.random().toString(36).slice(2)}`);
// Event categories as people read them (the database keeps the short key).
export const CATEGORY_LABELS = { music: "Music", festival: "Festival", comedy: "Comedy", sport: "Sport", arts: "Arts & theatre", food: "Food & drink", business: "Business", family: "Family", nightlife: "Nightlife", other: "Other" };
export const categoryLabel = (c) => CATEGORY_LABELS[c] || (c ? String(c).charAt(0).toUpperCase() + String(c).slice(1).replace(/_/g, " ") : "");
// "1 ticket", "2 tickets"; pass the plural when it is not just an added "s".
export const plural = (n, one, many = `${one}s`) => `${Number(n || 0).toLocaleString("en-ZA")} ${Number(n) === 1 ? one : many}`;
export const initials = (name) => String(name || "?").split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();

// ---------- edition features ----------
// The PHP edition (shared hosting) has no payments, cashless, POS or SMS yet;
// /api/config says so and feature-specific UI marked data-feature="…" hides.
// Promote (the paid event promotion package), the cash desk and organisers'
// wristband registration are in the PHP edition only.
const ALL_FEATURES = { payments: true, cashless: true, pos: true, finance: true, sms: true, tags: true, promote: false, cashDesk: false, tagRegistry: false, giftCards: false };
let featurePromise;
let configPromise;
// Page-to-page fades (tr.css @view-transition): a fade cut short by another
// navigation (a redirect after payment, a quick second tap) is not an error.
for (const type of ["pageswap", "pagereveal"]) {
  addEventListener(type, (e) => { const t = e.viewTransition; if (t) for (const k of ["ready", "finished", "updateCallbackDone"]) t[k]?.catch?.(() => {}); });
}
// An answer vt.js already asked for, used once.
const earlyAnswer = (k) => { const e = self.__trEarly, p = e?.[k]; if (p) e[k] = null; return p || null; };
// A failed answer is not kept: it is asked for once more at once, and if that
// fails too, again the next time it is needed. So a moment's network hiccup
// does not hide Sign in with Google (or the bot check) until a full reload.
const askConfig = () => fetch("/api/config", { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
export const appConfig = () => (configPromise ||= Promise.resolve(earlyAnswer("config")).then((j) => j || askConfig())
  .then((j) => { if (j) return j; configPromise = null; featurePromise = null; return {}; }));
export function features() {
  featurePromise ||= appConfig().then((c) => ({ ...ALL_FEATURES, ...(c.features || {}) }));
  return featurePromise;
}
features().then((f) => { for (const [k, on] of Object.entries(f)) document.documentElement.classList.toggle(`no-${k}`, !on); });

// Wraps a portal route so it shows a friendly "coming soon" page when the
// feature is off in this edition (e.g. someone opens an old link).
const SOON = {
  cashless: ["Cashless isn't switched on yet", "Wristbands, top-ups and tap-to-pay switch on as soon as TicketRoom's card payments are set up. Get in touch to plan a cashless event.", ["Contact us", "/contact"]],
  payments: ["Saved payment methods aren't available", "Pay by card at checkout; nothing needs to be saved here."],
  finance: ["Payouts aren't switched on yet", "Payouts, settlements and refunds start as soon as TicketRoom's card payments are set up. Free events don't involve any money."],
  tags: ["Wristbands aren't switched on yet", "Linking wristbands to tickets switches on together with cashless payments."],
  pos: ["The vendor till isn't switched on yet", "The vendor till switches on together with cashless payments."],
};
export function gate(feature, fn) {
  return async (params) => {
    if ((await features())[feature]) return fn(params);
    const [title, text, link] = SOON[feature] || ["Coming soon", "This part of TicketRoom isn't switched on yet."];
    render($("#main"), html`<div class="card pad-lg stack"><h1>${title}</h1><p class="muted mb-0">${text}</p>${link ? html`<p class="mb-0"><a class="btn btn-ghost" href="${link[1]}">${link[0]}</a></p>` : ""}</div>`);
  };
}

// ---------- calm first paint ----------
// Pages start with class="booting": the header shows straight away, and the
// rest appears in one go when the page has its content, instead of jumping
// about while each piece loads on a slow connection.
const root = document.documentElement;
export function pageReady() {
  placeBanner();
  if (!root.classList.contains("booting")) return;
  const show = () => root.classList.remove("booting");
  // After the next paint, so it all appears together; the timer covers tabs
  // opened in the background, where browsers pause painting.
  requestAnimationFrame(() => requestAnimationFrame(show));
  setTimeout(show, 120);
}
setTimeout(pageReady, 6000); // never hide a page for long, whatever happens
{
  // Portal pages: ready when the main area first shows real content. The
  // public website calls pageReady() itself (root.dataset.manualReady).
  const m = document.getElementById("main");
  if (m) {
    const done = () => m.childElementCount && !(m.childElementCount === 1 && m.firstElementChild.classList.contains("spinner"));
    const obs = new MutationObserver(() => { if (!root.dataset.manualReady && done()) { obs.disconnect(); pageReady(); } });
    obs.observe(m, { childList: true });
  }
}

// ---------- API ----------
let leaving = false;
addEventListener("pagehide", () => { leaving = true; });
addEventListener("beforeunload", () => { leaving = true; });
addEventListener("pageshow", () => { leaving = false; });
let csrfToken = null;
let meCache;
let recentActivityAt = 0;
const activityHeaders = () => recentActivityAt && Date.now() - recentActivityAt < 60_000 ? { "x-tr-activity": "1" } : {};
export class ApiError extends Error { constructor(status, body) { super(body?.error?.message || `Request failed (${status})`); this.status = status; this.code = body?.error?.code; this.details = body?.error?.details; } }

export async function api(method, path, body, { headers = {}, timeoutMs = 20000, raw: rawBody } = {}) {
  // This tab's session ended or changed in another tab: nothing more is
  // asked for in the old one's name (the page already says what happened).
  if (sessionCheck) await sessionCheck;
  if (sessionGone) await new Promise(() => {});
  const opts = { method, headers: { ...activityHeaders(), ...headers }, credentials: "same-origin" };
  if (body !== undefined && !rawBody) { opts.headers["content-type"] = "application/json"; opts.body = JSON.stringify(body); }
  if (rawBody) { opts.body = rawBody; }
  if (method !== "GET") {
    if (!csrfToken) await me();
    if (csrfToken) opts.headers["x-csrf-token"] = csrfToken;
  }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  opts.signal = ctl.signal;
  let res;
  try { res = await fetch(path, opts); } catch (err) {
    // Leaving the page cancels its requests; that is not an error to show.
    if (leaving) await new Promise(() => {});
    const e = new ApiError(0, { error: { code: err.name === "AbortError" ? "timeout" : "network", message: err.name === "AbortError" ? "The server did not answer in time." : "You appear to be offline." } });
    throw e;
  } finally { clearTimeout(timer); }
  const type = res.headers.get("content-type") || "";
  let data;
  try { data = type.includes("json") ? await res.json() : await res.text(); } catch {
    // The answer was cut off (page reloading, or the connection dropped).
    if (leaving) await new Promise(() => {});
    throw new ApiError(0, { error: { code: "network", message: "The connection dropped. Please try again." } });
  }
  if (!res.ok) {
    if (res.status === 403 && data?.error?.code === "csrf_failed") { meCache = undefined; csrfToken = null; }
    // Refused: perhaps someone signed out, or in as someone else, in another tab.
    if ((res.status === 401 || res.status === 403) && watched && await checkSession(true)) await new Promise(() => {});
    throw new ApiError(res.status, data);
  }
  return data;
}
export const get = (p, o) => api("GET", p, undefined, o);
export const post = (p, b = {}, o) => api("POST", p, b, o);
export const patch = (p, b = {}, o) => api("PATCH", p, b, o);
export const put = (p, b = {}, o) => api("PUT", p, b, o);
export const del = (p, o) => api("DELETE", p, undefined, o);

export async function me(force = false) {
  if (meCache !== undefined && !force) {
    if (meCache) startIdleSession(meCache);
    return meCache;
  }
  try {
    const r = await fetch("/api/auth/me", { credentials: "same-origin", headers: activityHeaders() }).then((x) => x.json());
    meCache = r.user || null;
    csrfToken = r.csrfToken || null;
    if (meCache) startIdleSession(meCache); else stopIdleSession();
    noteSession(meCache);
  } catch { return null; } // no signal: ask again next time
  return meCache;
}

// ---------- one session per browser, many tabs ----------
// Every portal shares one sign-in per browser. Each tab notes who is signed in
// (localStorage "tr-session"), so the others hear about a sign-out or a new
// sign-in at once, and a portal tab left open checks again when it comes back
// into view or a call is refused. It then says what happened instead of
// carrying on with the last person's page.
const SESSION_KEY = "tr-session";
const WALLET_KEY = "tr_wallet_v1"; // the customer's saved tickets (account.js)
let watched = null; // { portal, user, now } for the portal page in this tab
let sessionCheck = null;
let sessionGone = false;
let lastSessionCheck = 0;
function noteSession(user) {
  const id = user?.id || "";
  let prev = null, leftovers = false;
  try {
    prev = localStorage.getItem(SESSION_KEY);
    leftovers = !!(localStorage.getItem(WALLET_KEY) || localStorage.getItem("tr_scan_event"));
    if (prev !== id) localStorage.setItem(SESSION_KEY, id);
  } catch { /* storage blocked */ }
  // Signed out, or someone else signed in: what the last person kept on this
  // device for offline use goes.
  if ((prev && prev !== id) || (!id && leftovers)) forgetDeviceData();
}
// Saved tickets with their QR codes, and the gate scanner's offline ticket
// lists. Scans made offline that have not reached the server yet are kept,
// so no admission is lost; they are sent when the scanner is next used.
export function forgetDeviceData() {
  try { localStorage.removeItem(WALLET_KEY); localStorage.removeItem("tr_scan_event"); } catch { /* storage blocked */ }
  try {
    const r = indexedDB.open("ticketroom-scan", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => {
      const db = r.result;
      const tx = db.transaction("kv", "readwrite");
      const store = tx.objectStore("kv");
      const keys = store.getAllKeys();
      keys.onsuccess = () => {
        for (const k of keys.result) {
          if (String(k).startsWith("pack:")) store.delete(k);
          else if (String(k).startsWith("queue:")) { const q = store.get(k); q.onsuccess = () => { if (!(q.result || []).length) store.delete(k); }; }
        }
      };
      tx.oncomplete = tx.onabort = () => db.close();
    };
  } catch { /* no IndexedDB here */ }
}
// Signs out here and in every other tab, and clears this device.
export async function signOut() {
  try { await post("/api/auth/logout"); } finally {
    meCache = null; csrfToken = null;
    forgetDeviceData();
    try { localStorage.setItem(SESSION_KEY, ""); } catch { /* storage blocked */ }
  }
}
const PORTAL_ACCOUNTS = { customer: ["customer"], organiser: ["organiser"], admin: ["staff"], scanner: ["customer", "organiser"], pos: ["customer", "organiser"] };
function watchSession(portal, user) {
  if (!PORTAL_ACCOUNTS[portal]) return;
  if (!user) { watched = null; return; }
  const first = !watched;
  watched = { portal, user, now: user.id };
  if (!first) return;
  addEventListener("storage", (e) => { if (e.key === SESSION_KEY && watched && (e.newValue || "") !== watched.now) checkSession(true); });
  addEventListener("focus", () => checkSession());
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkSession(); });
}
// True when the session is no longer the one this tab was opened with.
async function checkSession(force = false) {
  if (!watched) return false;
  if (sessionCheck) return sessionCheck;
  if (!force && Date.now() - lastSessionCheck < 3000) return sessionGone;
  lastSessionCheck = Date.now();
  sessionCheck = (async () => {
    let data;
    try { data = await fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" }).then((r) => (r.ok ? r.json() : null)); } catch { return sessionGone; } // no signal: carry on as before
    if (!data) return sessionGone;
    const now = data.user || null;
    if ((now?.id || "") === watched.now) return sessionGone;
    watched.now = now?.id || "";
    // The person this page was opened for is back: start the page again.
    if (now && now.id === watched.user.id) { location.reload(); return true; }
    meCache = now; csrfToken = data.csrfToken || null;
    sessionGone = true;
    stopIdleSession();
    sessionChanged(now);
    return true;
  })().finally(() => { sessionCheck = null; });
  return sessionCheck;
}
function sessionChanged(now) {
  const { portal } = watched;
  document.querySelectorAll("dialog[open]").forEach((d) => { d.dataset.left = "1"; d.close(); });
  dispatchEvent(new CustomEvent("tr:session-changed", { detail: { user: now } }));
  if (now && !PORTAL_ACCOUNTS[portal].includes(accountType(now))) return wrongAccountPage(now, portal, { elsewhere: true });
  const side = $("#sidenav");
  if (side) render(side, "");
  render($("#main"), html`<section class="welcome card" data-session-changed><span class="tk-label">${PORTALS[portal].name}</span>
    <h1>${now ? "You're signed in as someone else" : "You've been signed out"}</h1>
    <p class="lead">${now ? `This browser is now signed in as ${now.email}, from another tab or window. What this page showed has been put away, so nobody's details get mixed up.`
      : "You signed out in another tab or window, or your session ended. What this page showed has been put away to keep your details safe."}</p>
    <div class="row"><button class="btn btn-primary" data-again>${now ? "Continue" : "Sign in again"}</button></div></section>`);
  $("[data-again]").addEventListener("click", () => location.reload());
  pageReady();
}
export const roles = (u) => new Set(u?.platform_roles || []);

// Keep browser and server sessions aligned: activity is shared between tabs,
// the server refreshes the cookie deadline, and an idle tab signs out at 15m.
const IDLE_LIMIT = 15 * 60 * 1000;
const IDLE_WARNING = 60 * 1000;
let idleKey = "tr-last-activity";
const IDLE_LOGOUT_KEY = "tr-idle-logout";
let idleTimer = 0;
let idleLastActivity = 0;
let idleWriteAt = 0;
let idleHeartbeatAt = 0;
let idleManaged = false;
let idleListenersInstalled = false;
let idleWarningShown = false;
function startIdleSession(user) {
  const nextKey = `tr-last-activity:${user.id || user.email || "user"}`;
  if (idleManaged && nextKey !== idleKey) stopIdleSession();
  idleKey = nextKey;
  if (!idleManaged) {
    idleManaged = true;
    try {
      const stored = Number(localStorage.getItem(idleKey)) || 0;
      const now = Date.now();
      idleLastActivity = stored || now;
      if (!stored) localStorage.setItem(idleKey, String(now));
    } catch { idleLastActivity = Date.now(); }
    recentActivityAt = idleLastActivity > Date.now() - 60_000 ? idleLastActivity : 0;
    idleHeartbeatAt = Date.now(); // /me was just requested or the cache is fresh.
    if (!idleListenersInstalled) {
      for (const type of ["pointerdown", "keydown", "touchstart", "wheel", "input"]) {
        window.addEventListener(type, noteActivity, { passive: true });
      }
      window.addEventListener("storage", syncActivity);
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkIdle(); });
      idleListenersInstalled = true;
    }
  }
  scheduleIdleCheck();
}
function markSignedIn(user) {
  const now = Date.now();
  idleKey = `tr-last-activity:${user?.id || user?.email || "user"}`;
  idleLastActivity = now;
  recentActivityAt = now;
  idleWarningShown = false;
  try { localStorage.setItem(idleKey, String(now)); } catch { /* storage may be disabled */ }
}
function stopIdleSession() {
  clearTimeout(idleTimer);
  idleTimer = 0;
  idleManaged = false;
  recentActivityAt = 0;
}
function noteActivity() {
  if (!idleManaged) return;
  const now = Date.now();
  recentActivityAt = now;
  idleLastActivity = now;
  idleWarningShown = false;
  if (now - idleWriteAt > 2000) {
    idleWriteAt = now;
    try { localStorage.setItem(idleKey, String(now)); } catch { /* storage may be disabled */ }
  }
  if (now - idleHeartbeatAt > 60_000) {
    idleHeartbeatAt = now;
    fetch("/api/auth/me", { credentials: "same-origin", headers: activityHeaders() }).then(async (r) => {
      if (r.status === 401) { meCache = null; csrfToken = null; stopIdleSession(); location.reload(); return; }
      if (r.ok) { const data = await r.json(); meCache = data.user || null; csrfToken = data.csrfToken || null; if (!meCache) { stopIdleSession(); location.reload(); } }
    }).catch(() => {});
  }
  scheduleIdleCheck();
}
function syncActivity(event) {
  if (!idleManaged) return;
  if (event.key === idleKey) {
    const timestamp = Number(event.newValue) || 0;
    if (timestamp > idleLastActivity) { idleLastActivity = timestamp; recentActivityAt = timestamp > Date.now() - 60_000 ? timestamp : 0; idleWarningShown = false; scheduleIdleCheck(); }
  } else if (event.key === IDLE_LOGOUT_KEY && event.newValue) {
    meCache = null;
    csrfToken = null;
    stopIdleSession();
    location.reload();
  }
}
function scheduleIdleCheck() {
  clearTimeout(idleTimer);
  const remaining = IDLE_LIMIT - (Date.now() - idleLastActivity);
  if (remaining <= 0) { idleLogout(); return; }
  if (remaining <= IDLE_WARNING && !idleWarningShown) {
    idleWarningShown = true;
    toast("You’ll be signed out in one minute due to inactivity. Move or use the page to stay signed in.", "bad");
  }
  idleTimer = setTimeout(checkIdle, Math.min(remaining, remaining > IDLE_WARNING ? remaining - IDLE_WARNING : remaining));
}
function checkIdle() {
  if (!idleManaged) return;
  if (Date.now() - idleLastActivity >= IDLE_LIMIT) idleLogout();
  else scheduleIdleCheck();
}
function idleLogout() {
  if (!idleManaged) return;
  stopIdleSession();
  meCache = null;
  forgetDeviceData();
  try { localStorage.setItem(IDLE_LOGOUT_KEY, String(Date.now())); localStorage.setItem(SESSION_KEY, ""); } catch { /* storage may be disabled */ }
  const headers = { "content-type": "application/json" };
  if (csrfToken) headers["x-csrf-token"] = csrfToken;
  fetch("/api/auth/logout", { method: "POST", headers, body: "{}", credentials: "same-origin", keepalive: true })
    .catch(() => {}).finally(() => { try { sessionStorage.setItem("tr-idle-signed-out", "1"); } catch { /* storage may be disabled */ } location.reload(); });
}

// ---------- UI primitives ----------
export function toast(msg, kind = "") {
  let box = $(".toasts");
  if (!box) { box = document.createElement("div"); box.className = "toasts"; box.setAttribute("role", "status"); box.setAttribute("aria-live", "polite"); document.body.append(box); }
  const t = document.createElement("div");
  t.className = `toast ${kind}`;
  t.textContent = msg;
  box.append(t);
  setTimeout(() => t.remove(), kind === "bad" ? 6000 : 3500);
}

export function dialog(title, bodyTpl, { wide = false, sheet = false, onClose } = {}) {
  const d = document.createElement("dialog");
  if (wide) d.classList.add("wide");
  if (sheet) d.classList.add("sheet");
  d.setAttribute("aria-labelledby", "dlg-title");
  render(d, html`<div class="dialog-head"><h2 id="dlg-title">${title}</h2><button class="icon-btn" data-close aria-label="Close">×</button></div><div class="dialog-body">${bodyTpl}</div>`);
  document.body.append(d);
  d.addEventListener("click", (e) => { if (e.target.closest("[data-close]") || e.target === d) d.close(); });
  // Closed because the person moved to another page: its follow-up (often a
  // reload of the old page) no longer applies.
  d.addEventListener("close", () => { d.remove(); if (!d.dataset.left) onClose?.(); });
  d.showModal();
  return d;
}

export function confirmDialog(title, message, { confirm = "Confirm", danger = false, input } = {}) {
  return new Promise((resolve) => {
    let result = false;
    const d = dialog(title, html`<form class="stack" data-f><p>${message}</p>
      ${input ? html`<div class="field"><label for="cd-in">${input.label}</label><input id="cd-in" name="v" type="${input.type || "text"}" ${raw(input.required ? "required" : "")} maxlength="400" placeholder="${input.placeholder || ""}" value="${input.value || ""}" autocomplete="${input.autocomplete || "off"}">${input.hint ? html`<span class="hint">${input.hint}</span>` : ""}</div>` : ""}
      <div class="row end"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn ${danger ? "btn-danger" : "btn-dark"}">${confirm}</button></div></form>`,
    { onClose: () => resolve(result) });
    $("form", d).addEventListener("submit", (e) => { e.preventDefault(); result = input ? ($("#cd-in", d).value.trim() || false) : true; d.close(); });
  });
}

export function formValues(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === "checkbox") out[el.name] = el.checked;
    else if (el.type === "radio") { if (el.checked) out[el.name] = el.value; }
    else if (el.value !== "") out[el.name] = el.value;
  }
  return out;
}

// Shows server validation errors next to fields; returns true if handled.
// New-password forms have a second box; check both match before sending.
// Throws a field error that showErrors() puts under the confirm box.
export function matchPasswords(v, field, confirm) {
  const pw = v[field] || "";
  const again = v[confirm] || "";
  delete v[confirm];
  if (pw.length < 14) throw new ApiError(422, { error: { message: "Use at least 14 characters.", details: { [field]: "Use at least 14 characters." } } });
  if (pw !== again) throw new ApiError(422, { error: { message: "The two passwords don't match.", details: { [confirm]: "The two passwords don't match." } } });
  return v;
}

export function showErrors(form, err) {
  $$("[aria-invalid]", form).forEach((el) => el.removeAttribute("aria-invalid"));
  $$(".err", form).forEach((el) => el.remove());
  $(".form-error", form)?.remove();
  const details = err?.details && typeof err.details === "object" ? err.details : null;
  let firstBad;
  if (details) for (const [k, msg] of Object.entries(details)) {
    const el = form.elements[k];
    if (!el || !el.closest) continue;
    el.setAttribute("aria-invalid", "true");
    const e = document.createElement("div"); e.className = "err"; e.id = `${el.id || k}-err`; e.textContent = msg;
    el.setAttribute("aria-describedby", e.id);
    el.closest(".field")?.append(e);
    firstBad ||= el;
  }
  const box = document.createElement("div");
  box.className = "form-error"; box.setAttribute("role", "alert"); box.textContent = err?.message || "Something went wrong.";
  form.prepend(box);
  (firstBad || box).focus?.();
}

// Wraps a form submit: busy state, error display, double-submit protection.
// ---- "I am human" on public forms ---------------------------------------------
// humanFields() goes inside a form: a hidden trap field people never see (bots
// fill it in), and the Cloudflare Turnstile check when it is switched on
// (Admin portal, Site settings, Security). mountHuman(form) draws the check.
// Both end up in the form's values, which the form sends as they are.
// Printing tickets: one clean document with only the tickets, each on its own
// page, and nothing else from the screen (menus, buttons, other tickets).
export function printTickets(wraps) {
  wraps = [...wraps].filter(Boolean);
  if (!wraps.length) return;
  document.getElementById("print-doc")?.remove();
  const doc = document.createElement("div");
  doc.id = "print-doc";
  for (const w of wraps) {
    const c = w.cloneNode(true);
    c.querySelectorAll(".no-print, .tk-actions, .wallet-row").forEach((n) => n.remove());
    doc.append(c);
  }
  document.body.append(doc);
  document.body.classList.add("printing-doc");
  const done = () => { document.body.classList.remove("printing-doc"); doc.remove(); removeEventListener("afterprint", done); };
  addEventListener("afterprint", done);
  // The QR codes must be loaded before the print preview is made.
  Promise.all([...doc.querySelectorAll("img")].map((i) => (i.complete ? 0 : new Promise((r) => { i.onload = i.onerror = r; })))).then(() => window.print());
}
export function humanFields() {
  return html`<div class="hp-trap" aria-hidden="true"><label>Leave this empty <input name="fax_number" type="text" tabindex="-1" autocomplete="off"></label></div><div class="ts-box" data-turnstile hidden></div>`;
}
let turnstileScript = null;
// Cloudflare's Turnstile script, loaded once (forms and the website chat).
function loadTurnstile() {
  turnstileScript ||= new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true; s.onload = res; s.onerror = rej;
    document.head.append(s);
  });
  return turnstileScript.then(() => { if (!window.turnstile) throw new Error("Turnstile did not load"); });
}
export async function mountHuman(form) {
  const box = form && form.querySelector("[data-turnstile]");
  if (!box) return;
  const key = (await appConfig()).turnstileSiteKey;
  if (!key) return;
  try { await loadTurnstile(); } catch { return; }
  box.hidden = false;
  const id = window.turnstile.render(box, { sitekey: key, theme: "light", size: "flexible" });
  // A token works once: after each send, the check starts again.
  form.addEventListener("submit", () => setTimeout(() => { try { window.turnstile.reset(id); } catch { /* gone */ } }, 800));
}
// For forms that send chosen fields rather than all their values.
export const humanValues = (v) => ({ fax_number: v.fax_number || "", ...(v["cf-turnstile-response"] ? { turnstileToken: v["cf-turnstile-response"] } : {}) });
export function onSubmit(form, fn) {
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = form.querySelector("button[type=submit], button:not([type])");
    if (btn?.getAttribute("aria-busy") === "true") return;
    $$('[aria-invalid]', form).forEach((el) => el.removeAttribute('aria-invalid'));
    $$('.err', form).forEach((el) => el.remove());
    $('.form-error', form)?.remove();
    if (!form.reportValidity()) return;
    btn?.setAttribute("aria-busy", "true");
    try { await fn(formValues(form), form); }
    catch (err) { showErrors(form, err); }
    finally { btn?.removeAttribute("aria-busy"); }
  });
}

// Account deletion is a reviewed request, not an immediate destructive
// action. Shared by customer and organiser settings for consistent wording.
export function accountDeletionDialog({ email = '' } = {}) {
  const d = dialog('Request account deletion', html`<form class="stack" data-account-deletion>
    <p>Your request will be reviewed by TicketRoom. Nothing is deleted now, and your account stays active while we check upcoming tickets, balances, organisation responsibilities and records we may need to keep.</p>
    <div class="field"><label for="account-deletion-password">Confirm your password</label><input id="account-deletion-password" name="password" type="password" required autocomplete="current-password"></div>
    <label class="check"><input type="checkbox" name="confirmRequest" required><span>I understand this is a request for review, not immediate deletion.</span></label>
    <div class="row end"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-danger">Send request</button></div>
  </form>`);
  onSubmit($('form', d), async (v) => {
    const result = await post('/api/auth/me/deletion-request', v);
    d.close();
    toast(result.alreadySubmitted
      ? `Request ${result.reference} is already with our team.`
      : `Request ${result.reference} received. We sent confirmation to ${email || 'your account email'}.`, 'good');
  });
  return d;
}

export const badge = (status) => {
  const map = { valid: "good", used: "info", paid: "good", confirmed: "good", completed: "good", approved: "good", published: "good", active: "good", sent: "good", matched: "good", admitted: "good",
    subscribed: "good", unsubscribed: "plain", pending: "warn", pending_payment: "warn", requested: "warn", pending_approval: "warn", processing: "warn", scheduled: "warn", draft: "plain", assigned: "info", unassigned: "plain", in_progress: "warn", open: "warn", queued: "warn",
    refunded: "info", partially_refunded: "info", reversed: "info", transferred: "info",
    failed: "bad", declined: "bad", cancelled: "bad", expired: "bad", revoked: "bad", blocked: "bad", lost: "bad", rejected: "bad", suspended: "bad", paid_unfulfilled: "bad", replaced: "plain",
    // organiser verification
    missing: "plain", submitted: "warn", in_review: "warn", action_needed: "bad", complete: "good", not_verified: "plain", recommended: "plain", verified: "good", refer: "warn",
    // electronic checks (VerifyNow)
    not_started: "plain", passed: "good", review: "warn", error: "bad", running: "warn", superseded: "plain",
    // Promote
    posted: "good", ended: "plain", "event ended": "plain",
    // Waitlists and TicketRoom Exchange
    resold: "info", "handed back": "plain", sold: "good", "paid to you": "good", "up for resale": "warn", "offered to waitlist": "warn", "being paid": "warn", waiting: "warn", offered: "warn", left: "plain", closed: "plain", "ticket offered": "info", manual_pending: "warn" };
  const text = String(status || "").replace(/_/g, " ");
  return html`<span class="badge ${map[status] || ""}">${text.charAt(0).toUpperCase() + text.slice(1)}</span>`;
};

export function empty(text, action = "") {
  return html`<div class="empty"><svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 9V7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a3 3 0 0 0 0 6v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a3 3 0 0 0 0-6Z"/><path d="M14 5v14" stroke-dasharray="2 2"/></svg><p>${text}</p>${action}</div>`;
}
// Loading: grey placeholder blocks in the shape of the content (tr.css), not a
// spinning wheel. The class stays "spinner" so pages know it is still loading.
export const spinner = () => html`<div class="spinner skel" role="status" aria-label="Loading"></div>`;

export function poster(ev, cls = "") {
  // The whole poster is shown (nothing cut off); a blurred copy fills the spare space.
  if (ev.image_upload_id) return html`<div class="poster has-img ${cls}"><img class="poster-bg" src="/media/${ev.image_upload_id}" alt="" aria-hidden="true" loading="lazy"><img class="poster-img" src="/media/${ev.image_upload_id}" alt="" loading="lazy"></div>`;
  return html`<div class="poster fallback cat-${ev.category || "other"} ${cls}"><span class="poster-mark"><img src="/assets/logo-mark.svg" alt="" width="56" height="42"><b>${categoryLabel(ev.category) || "Live event"}</b></span></div>`;
}

// ---------- brand chrome ----------
export function brand(tagline = true) {
  return html`<a class="brand" href="/" aria-label="TicketRoom home"><img src="/assets/logo-mark.svg" alt="" width="40" height="30"><span><span class="wordmark">TICKET<b>ROOM</b></span>${tagline ? html`<span class="brand-sub">Your event. Your ticket.</span>` : ""}</span></a>`;
}

// The three portals, and the two event-day tools, always go by these names.
export const PORTALS = {
  customer: { href: "/account", name: "Customer portal", note: "Your tickets, orders and transfers" },
  organiser: { href: "/organisers", name: "Organiser portal", note: "Your events, sales and gate staff" },
  admin: { href: "/admin", name: "Admin portal", note: "TicketRoom staff only" },
  scanner: { href: "/scan", name: "Gate scanner", note: "Checking tickets at the entrance" },
  pos: { href: "/pos", name: "Vendor POS", note: "Selling at the event" },
};
export const isStaff = (u) => ["admin", "finance", "support"].some((x) => roles(u).has(x));
// The portals this person can open, in a fixed order.
// One account, one portal: customers, organisers and TicketRoom staff each
// have their own. Gate scanning is open to whoever an organiser added.
export const accountType = (u) => u?.account_type || "customer";
export function portalsFor(u) {
  if (!u) return [];
  const type = accountType(u);
  if (type === "staff") return ["admin"];
  const list = [type === "organiser" ? "organiser" : "customer"];
  if (u.staff_events?.length || (type === "organiser" && u.organisers?.length)) list.push("scanner");
  if (u.vendors?.length) list.push("pos");
  return list;
}
// Where someone lands after signing in: their own portal.
// The basket: tickets someone has picked but not paid for, kept on this device so it survives
// signing in, a reload or leaving the page. One event at a time, cleared after 24 hours, when the
// order is made, or when it is emptied. Only the choice is kept: nothing is held until checkout.
const BASKET_KEY = "tr_basket", BASKET_MS = 24 * 3600 * 1000;
export function basketGet() {
  try { const b = JSON.parse(localStorage.getItem(BASKET_KEY) || "null"); return b && b.count > 0 && Date.now() - (b.at || 0) < BASKET_MS ? b : null; } catch { return null; }
}
export function basketSet(b) {
  try { if (b && b.count > 0) localStorage.setItem(BASKET_KEY, JSON.stringify({ ...b, at: Date.now() })); else localStorage.removeItem(BASKET_KEY); } catch { /* storage may be off */ }
  document.dispatchEvent(new CustomEvent("tr:basket"));
}
const basketLink = () => { const b = basketGet(); return b ? html`<a class="head-basket" href="/events/${encodeURIComponent(b.slug)}/tickets" aria-label="Your basket: ${b.count} ${b.count === 1 ? "ticket" : "tickets"} for ${b.title}">${svgIcon("cart", 20)}<span class="hb-count">${b.count}</span></a>` : ""; };
export const homePortal = (u) => ({ staff: "/admin", organiser: "/organisers" })[accountType(u)] || "/account";
const PORTAL_OF_TYPE = { customer: "customer", organiser: "organiser", staff: "admin" };
// Signed in, but with an account that belongs to another portal.
export function wrongAccountPage(u, portal, { elsewhere = false } = {}) {
  const theirs = PORTALS[PORTAL_OF_TYPE[accountType(u)]];
  const kind = { customer: "a customer account", organiser: "an organiser account", staff: "a TicketRoom staff account" }[accountType(u)];
  const why = { organiser: "The organiser portal is for organiser accounts: to sell tickets, sign out and create an organiser account with a different email.", customer: "The customer portal is for customer accounts.",
    scanner: "The gate scanner is for the event team an organiser adds, signed in with their own customer or organiser account.", pos: "The vendor till is for vendor staff and the organiser's own team." }[portal] || "";
  // Not every portal page has a side menu (the scanner and the till don't).
  const side = $("#sidenav");
  if (side) render(side, "");
  render($("#main"), html`<section class="welcome card"><span class="tk-label">${PORTALS[portal].name}</span>
    <h1>This portal isn't for this account</h1>
    <p class="lead">You're signed in as <span class="break">${u.email}</span>, ${kind}${elsewhere ? ", from another tab or window" : ""}. ${why}</p>
    <div class="row"><a class="btn btn-primary" href="${theirs.href}">Open the ${theirs.name.toLowerCase()}</a><button class="btn btn-ghost" data-out>Sign out</button></div></section>`);
  $("[data-out]").addEventListener("click", async () => { await signOut(); location.reload(); });
  pageReady();
}

// Year in review: once a session, a customer whose year is ready and not yet
// seen gets a small invitation to open it (assets/wrapped.js).
function wrappedNudge(u) {
  if (!u || accountType(u) !== "customer") return;
  try { if (sessionStorage.getItem("tr_wr_checked")) return; sessionStorage.setItem("tr_wr_checked", "1"); } catch { return; }
  if (location.hash.startsWith("#/wrapped")) return;
  get("/api/account/wrapped").then(async (d) => {
    if (!d.available || d.seen) return;
    const { wrappedKit } = await import("/assets/wrapped.js?build=2026-10-22-phases");
    wrappedKit({ html, raw, render, post, toast, categoryLabel }).invite(d);
  }, () => {});
}
export async function header(el, { portal, active, box: signInBox, authContext, onSignInDone } = {}) {
  // The app is open in this tab: a later visit to /account is on purpose (see account.js).
  try { sessionStorage.setItem("tr-launched", "1"); } catch { /* storage blocked */ }
  const [u, site] = await Promise.all([me(), siteInfo()]);
  // Back from Google with a problem: say what happened, once.
  const gq = new URLSearchParams(location.search);
  if (gq.get("google")) {
    toast(GOOGLE_ERRORS[gq.get("google")] || GOOGLE_ERRORS.unavailable, "bad");
    gq.delete("google");
    history.replaceState(history.state, "", location.pathname + (gq.toString() ? `?${gq}` : "") + location.hash);
  }
  const here = PORTALS[portal];
  const mine = portalsFor(u);
  if (!portal || portal === "customer") wrappedNudge(u);
  // On the public website: Events, Sell tickets, Help, Event Safety,
  // Retail & Partners and Company, then the person's main portal. Inside a portal: the website, then every
  // other portal by its full name.
  // Each portal links only to the tools that role actually uses. The public
  // site never shows an Admin portal link, not even to signed-in staff (anyone
  // can see a screen): staff open /admin directly.
  // Inside Admin, staff can return to the public website but not other portals.
  const ALLOWED = { admin: [], organiser: ["scanner", "pos"], customer: ["organiser", "scanner", "pos"], scanner: ["organiser"], pos: ["organiser"] };
  const main = mine.includes("organiser") ? "organiser" : "customer";
  const shown = here ? mine.filter((k) => ALLOWED[portal].includes(k))
    : u ? mine.includes("admin") ? [] : [main, ...(main === "customer" && mine.includes("scanner") ? ["scanner"] : [])] : [];
  const links = [...(here ? [["/", "TicketRoom website"]] : [["/", "Events"], ["/move", "MOVE"], ["/sell", "Sell tickets"], ["/help", "Help"], ["/safety", "Event Safety"], ["/partners", "Retail & Partners"]]), ...shown.map((k) => [PORTALS[k].href, PORTALS[k].name])];
  const companyActive = ["/about", "/careers"].includes(active);
  const company = !here ? html`<details class="nav-group" ${raw(companyActive ? "open" : "")}><summary>Company</summary><div class="nav-submenu">
    <a href="/about" ${raw(active === "/about" ? 'aria-current="page"' : "")}>About TicketRoom</a>
    <a href="/careers" ${raw(active === "/careers" ? 'aria-current="page"' : "")}>Careers</a>
  </div></details>` : "";
  render(el, html`<a class="skip" href="#main">Skip to content</a><div class="wrap">${brand(false)}
    ${!u && !here && !["admin", "scanner"].includes(signInBox || portal) ? html`<div class="head-auth"><button type="button" class="btn btn-sm head-in" data-head-signin aria-label="Sign in">${svgIcon("user", 18)}<span>Sign in</span></button><button type="button" class="btn btn-sm btn-primary head-up" data-head-signup>Sign up</button></div>` : ""}
    ${["admin", "scanner", "organiser"].includes(signInBox || portal) ? "" : html`<span class="head-basket-slot">${basketLink()}</span>`}
    <button class="menu-toggle" aria-label="Open menu" aria-expanded="false" aria-controls="nav"><span class="menu-icon" aria-hidden="true"><span></span><span></span><span></span></span></button>
    <nav class="nav" id="nav" aria-label="Main">
      ${here ? html`<span class="nav-here">You're in the ${here.name}</span>` : ""}
      ${links.map(([href, label]) => html`<a href="${href}" ${raw(active === href ? 'aria-current="page"' : "")}>${label}</a>`)}
      ${company}
      ${u ? html`<button class="link" data-signout><span class="user-chip"><span class="avatar" aria-hidden="true">${initials(u.full_name)}</span>Sign out</span></button>`
      : html`<button class="link ${["admin", "scanner"].includes(signInBox || portal) ? "" : "account-entry"}" data-signin aria-label="${["admin", "scanner"].includes(signInBox || portal) ? "Sign in" : portal === "organiser" ? "Sign in or start selling" : "Sign in or create an account"}">${["admin", "scanner"].includes(signInBox || portal) ? "Sign in" : html`${svgIcon("user", 17)}<span>Account</span>`}</button>`}
    </nav></div>`);
  // Portal pages: the menu sits in a navy side panel with who is signed in at the top.
  const sn = $(".shell > #sidenav");
  if (here && sn) {
    const side = document.createElement("aside");
    side.className = "side";
    side.setAttribute("aria-label", `${here.name} menu`);
    sn.before(side);
    side.append(sn);
  }
  // Inside the side panel, top to bottom: the logo and portal, who is signed in
  // (with a menu), a quick search of the sections, the main action, then the
  // sections, with help and sign-out at the foot. On a phone the header and a
  // strip of sections are used instead.
  const side = $(".side");
  if (side) {
    document.body.classList.toggle("has-side", !!(here && u));
    for (const x of $$(".side > :not(#sidenav)", side)) x.remove();
    if (here && u) {
      const who = accountType(u) === "staff" ? (u.platform_roles || []).map((r) => r[0].toUpperCase() + r.slice(1)).join(", ") || "Staff"
        : accountType(u) === "organiser" ? (u.organisers?.[0]?.name || "Organiser") : "Customer";
      const ACTION = { organiser: ["#/events/new", "Create event"], customer: ["/", "Find events"], admin: ["#/lookup", "Find an order"] }[portal];
      const top = document.createElement("div");
      top.className = "side-top";
      render(top, html`<a class="side-brand" href="${here.href}" aria-label="${here.name} home"><img src="/assets/logo-mark.svg" alt="" width="34" height="26"><span><span class="wordmark">TICKET<b>ROOM</b></span><span class="side-portal pb-${portal}">${here.name}</span></span></a>
        <div class="side-me"><button type="button" class="side-profile" aria-haspopup="true" aria-expanded="false" data-me><span class="avatar" aria-hidden="true">${initials(u.full_name)}</span><span class="who"><strong>${u.full_name}</strong><span>${who}</span></span><span class="caret">${svgIcon("chevron", 14)}</span></button>
          <div class="side-menu" role="menu" hidden><a role="menuitem" href="/">TicketRoom website</a>${shown.map((k) => html`<a role="menuitem" href="${PORTALS[k].href}">${PORTALS[k].name}</a>`)}<button type="button" role="menuitem" data-signout-side>Sign out</button></div></div>
        <label class="side-search"><span class="sr-only">Search the menu</span><input type="search" placeholder="Search" autocomplete="off" data-side-search></label>
        ${ACTION ? html`<a class="btn side-action ${portal === "organiser" ? "plus" : ""}" href="${ACTION[0]}">${ACTION[1]}</a>` : ""}`);
      const foot = document.createElement("div");
      foot.className = "side-foot";
      render(foot, html`<a href="/help" target="_blank" rel="noopener">Help centre</a><button type="button" data-signout-side>Sign out</button>`);
      foot.lastElementChild.before(themeButton("side-theme"));
      side.prepend(top);
      side.append(foot);
      const meBtn = $("[data-me]", side), menu = $(".side-menu", side);
      meBtn.addEventListener("click", () => { const open = menu.hidden; menu.hidden = !open; meBtn.setAttribute("aria-expanded", String(open)); });
      document.addEventListener("click", (e) => { if (!e.target.closest(".side-me")) { menu.hidden = true; meBtn.setAttribute("aria-expanded", "false"); } });
      $$("[data-signout-side]", side).forEach((b) => b.addEventListener("click", async () => { await signOut(); location.href = "/"; }));
      // Typing narrows the menu; Enter opens the first match.
      const q = $("[data-side-search]", side);
      q.addEventListener("input", () => {
        const t = q.value.trim().toLowerCase();
        $$("#sidenav a, #sidenav .sect", side).forEach((x) => { x.hidden = !!t && (x.classList.contains("sect") || !x.textContent.toLowerCase().includes(t)); });
      });
      q.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); const first = $$("#sidenav a", side).find((x) => !x.hidden); if (first) { first.click(); q.value = ""; q.dispatchEvent(new Event("input")); } } });
    }
  }
  // A coloured bar under the header names the portal, so admin, organiser and
  // customer screens can never be mistaken for each other, on a phone too.
  // Portal pages ship with their bar already in place, so nothing is pushed
  // down when the page fills in; it is only added here if a page lacks one.
  const bar = $(".portal-bar");
  if (here) {
    if (!bar || !bar.classList.contains(`pb-${portal}`)) {
      bar?.remove();
      const b = document.createElement("div");
      b.className = `portal-bar pb-${portal}`;
      render(b, html`<div class="wrap"><strong>${here.name}</strong><span>${here.note}</span></div>`);
      el.after(b);
    }
  } else bar?.remove();
  $("[data-country]", el)?.addEventListener("click", () => countryDialog());
  const toggle = $(".menu-toggle", el);
  const nav = $("#nav", el);
  const closeMenu = () => { nav.classList.remove("open"); toggle.classList.remove("open"); toggle.setAttribute("aria-expanded", "false"); toggle.setAttribute("aria-label", "Open menu"); };
  toggle.addEventListener("click", (event) => {
    // Keep this activation out of the outside-click closer below. Some mobile
    // browsers retarget taps on the nested icon spans during event bubbling.
    event.stopPropagation();
    const open = !nav.classList.contains("open");
    nav.classList.toggle("open", open);
    toggle.classList.toggle("open", open);
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
  });
  nav.addEventListener("click", (e) => { if (e.target.closest("a, button")) closeMenu(); });
  window.addEventListener("resize", () => { if (window.innerWidth > 820 && nav.classList.contains("open")) closeMenu(); }, { passive: true });
  document.addEventListener("click", (e) => {
    const path = e.composedPath();
    if (nav.classList.contains("open") && !path.includes(nav) && !path.includes(toggle)) closeMenu();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && nav.classList.contains("open")) { closeMenu(); toggle.focus(); }
  });
  const box = signInBox || (here ? portal : "site");
  $("[data-signin]", el)?.addEventListener("click", () => authDialog("signin", { portal: box, context: authContext, onDone: onSignInDone }));
  $("[data-head-signin]", el)?.addEventListener("click", () => authDialog("signin", { portal: box, context: authContext, onDone: onSignInDone }));
  if (!el.dataset.basketWatch) { el.dataset.basketWatch = "1"; document.addEventListener("tr:basket", () => { const slot = $(".head-basket-slot", el); if (slot) render(slot, basketLink()); }); }
  $("[data-head-signup]", el)?.addEventListener("click", () => authDialog("signup", { portal: box, context: authContext, onDone: onSignInDone }));
  $("[data-signout]", el)?.addEventListener("click", async () => { await signOut(); location.href = "/"; });
  // A portal tab keeps an eye on who is signed in (see watchSession).
  if (here) watchSession(portal, u);
  // On a phone the portal menu is a bar of tabs at the bottom of the screen.
  if (here && u && TABS[portal] && $(".shell #sidenav")) tabBar(portal);
  if (u?.mustChangePassword && !$(".pw-nag")) {
    const nag = document.createElement("div");
    nag.className = "pw-nag";
    nag.setAttribute("role", "status");
    render(nag, html`<div class="wrap">You're signed in with the temporary password. <a href="${isStaff(u) ? "/admin#/password" : "/account#/settings"}">Change it now</a>.</div>`);
    ($(".portal-bar") || el).after(nag);
  }
  if (!u?.mustChangePassword) $(".pw-nag")?.remove();
  maintenanceScreen(u).catch(() => {});
  // Gate, till and back-office screens stay uncluttered: no banner or assistant there.
  if (!here && !/^\/(scan|pos|admin|proposal)(\/|$)/.test(location.pathname)) showBanner(site);
  if (!/^\/(scan|pos|admin)(\/|$)/.test(location.pathname)) siteExtras().catch(() => {});
  return u;
}

// While maintenance mode is on, visitors see only the message. TicketRoom
// staff see the site as normal, and the sign-in page stays open for them.
async function maintenanceScreen(u) {
  if ($(".maint-screen") || $(".maint-staff")) return;
  const s = await siteInfo();
  if (!s?.maintenance) return;
  // Staff work as normal, with a reminder that visitors are seeing the notice.
  if (roles(u).size) {
    const bar = document.createElement("div");
    bar.className = "maint-staff";
    bar.setAttribute("role", "status");
    render(bar, html`<div class="wrap"><strong>Maintenance mode is on.</strong> Visitors see the maintenance notice and can't sign in, book or sign up. <a href="/admin#/site">Turn it off</a></div>`);
    ($(".portal-bar") || $("#header")).after(bar);
    return;
  }
  if (/^\/admin(\/|$)/.test(location.pathname)) return;
  if (/^\/contact(?:\/|$)/.test(location.pathname)) return;
  // Gate staff keep scanning and selling during maintenance.
  if (/^\/(?:scan|pos)(?:\/|$)/.test(location.pathname)) return;
  const box = document.createElement("div");
  box.className = "maint-screen";
  render(box, html`<main class="maint-card"><img src="/assets/ticketroom-logo.png" alt="TicketRoom" width="520" height="260"><h1>We'll be right back</h1><p>${s.maintenance.message}</p>
    <p class="small">Need help? <a href="/contact">Use our contact form</a>; we'll email you a reference.</p></main>`);
  document.body.append(box);
  document.documentElement.classList.add("maint-on");
  document.title = "TicketRoom | Back soon";
}

// "Subscribe to updates" form, used in the footer and on /subscribe.
export function subscribeForm(source = "footer") {
  const box = document.createElement("div");
  render(box, html`<form class="sub-form" novalidate><label class="sr-only" for="sub-${source}">Email address</label>
    <input id="sub-${source}" name="email" type="email" autocomplete="email" inputmode="email" placeholder="Your email address" required>
    ${humanFields()}<button class="btn btn-primary">Subscribe</button></form>
    <p class="sub-note">New events and ticket news, about twice a month. Unsubscribe any time. See our <a href="/legal/privacy">Privacy Policy</a>.</p>`);
  const f = box.querySelector("form");
  me().then((u) => { if (u && !f.email.value) f.email.value = u.email; });
  mountHuman(f);
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = f.querySelector("button");
    const email = f.email.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { f.email.setAttribute("aria-invalid", "true"); f.email.focus(); toast("Enter a valid email address.", "bad"); return; }
    btn.setAttribute("aria-busy", "true");
    try {
      const r = await post("/api/site/subscribe", { email, source, ...humanValues(formValues(f)) });
      render(box, html`<p class="sub-done" role="status">${r.message}</p>`);
    } catch (err) { toast(err.message, "bad"); }
    finally { btn.removeAttribute("aria-busy"); }
  });
  return box;
}

export function footer(el) {
  render(el, html`<div class="wrap"><section class="sub-band" aria-labelledby="sub-h"><div><h2 id="sub-h">Subscribe to receive updates</h2>
      <p class="mb-0">Be first to hear about new events, ticket releases and free shows near you.</p></div><div data-sub></div></section>
    <div class="footer-grid">
      <div class="footer-brand">${brand()}<p class="footer-description">Tickets for live events.</p>
        <div class="footer-contact"><a href="/contact">Contact us</a><span data-hours-line>Weekdays, 9am to 5pm</span></div>
        <nav class="footer-socials" aria-label="TicketRoom on social media">
          <a class="footer-social" href="${INSTAGRAM}" target="_blank" rel="noopener" aria-label="Instagram: @ticketroom_za" title="Instagram">${svgIcon("instagram", 20)}</a>
          <a class="footer-social" href="${X_SOCIAL}" target="_blank" rel="noopener" aria-label="X: @ticketroom_za" title="X">${svgIcon("x", 20)}</a>
          <a class="footer-social" href="${FACEBOOK_SOCIAL}" target="_blank" rel="noopener" aria-label="Facebook: @ticketroom.za" title="Facebook">${svgIcon("facebook", 20)}</a>
        </nav>
      </div>
      <details class="footer-links footer-sec" open><summary><h4>Customers</h4></summary><ul><li><a href="/">Find events</a></li><li data-feature="giftCards"><a href="/gift-cards">Gift cards</a></li><li><a href="/retail#nearby">Shop at a retailer near you</a></li><li><a href="/account">Customer portal</a></li><li><a href="/account#/transfers">Transfer a ticket</a></li><li><a href="/help">Help centre</a></li><li><a href="/help#feedback" data-feedback>Feedback or report a problem</a></li><li><a href="/safety">Event Safety</a></li></ul></details>
      <details class="footer-links footer-sec" open><summary><h4>Organisers & vendors</h4></summary><ul><li><a href="/sell">Sell tickets</a></li><li><a href="/advertise">Advertise your business</a></li><li><a href="/organisers">Organiser portal</a></li><li data-feature="pos"><a href="/pos">Vendor POS</a></li></ul></details>
      <details class="footer-company footer-sec" open><summary><h4>Company</h4></summary><ul><li><a href="/about">About TicketRoom</a></li><li><a href="/partners">Retail &amp; Partners</a></li><li><a href="/careers">Careers</a></li></ul></details>
    </div><div class="footer-legal-row"><span class="footer-legal-title">Legal</span><ul class="footer-legal-links"><li><a href="/legal/terms-of-use">Terms of Use</a></li><li><a href="/legal/terms">Terms and Conditions</a></li><li><a href="/legal/privacy">Privacy Policy</a></li><li><a href="/legal/cookies">Cookie Policy</a></li><li><a href="/legal/paia">PAIA manual</a></li><li><a href="/unsubscribe">Unsubscribe</a></li><li><button type="button" class="btn-link footer-link" data-cookie-settings>Cookie settings</button></li></ul></div>
    <div class="legal-line"><div class="legal-details"><span class="legal-identity" data-legal-identity>${legalLine()}</span><span class="legal-rights">All rights reserved.</span></div><div class="legal-actions" data-legal-actions><button type="button" class="country-btn footer-link" data-country><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg><span>${countryLabel()}</span><span class="country-chevron">${svgIcon("chevron", 14)}</span></button></div></div></div>`);
  $("[data-sub]", el).append(subscribeForm("footer"));
  // Phones: the link sections fold away (tap a heading to open). Wider screens show them all.
  const wide = matchMedia("(min-width: 800px)");
  const fold = () => $$(".footer-sec", el).forEach((d) => { d.open = wide.matches; });
  fold(); wide.addEventListener?.("change", fold);
  $("[data-cookie-settings]", el).addEventListener("click", () => cookiePreferences());
  $("[data-feedback]", el)?.addEventListener("click", (ev) => { ev.preventDefault(); feedbackDialog(); });
  $("[data-country]", el).addEventListener("click", () => countryDialog());
  $("[data-legal-actions]", el).append(themeButton("country-btn footer-link theme-btn"));
  cookieBanner();
  siteExtras().catch(() => {});
  siteInfo().then((s) => {
    const x = $("[data-legal-identity]", el);
    if (!s?.legal || !x) return;
    // Each part on its own: a narrow screen breaks the line between parts, never
    // inside the name or the number (the extra line may wrap if it is long). The
    // dots between parts are drawn by tr.css and hidden at the start of a line.
    const span = ([t, keep]) => Object.assign(document.createElement("span"), { textContent: t, className: keep ? "nowrap" : "" });
    x.replaceChildren(...legalParts(s.legal).map(span));
  }).catch(() => {});
}
// The company line at the foot of every page, from Site settings, Legal details:
// [text, kept on one line].
function legalParts(L = {}) {
  const reg = L.showRegistration && String(L.registrationNumber || "").trim();
  const note = String(L.footerNote || "").trim();
  const line = String(L.companyLine || "").trim();
  return [[`© ${new Date().getFullYear()} ${String(L.entityName || "").trim() || "TicketRoom (Pty) Ltd"}`, true], line && [line, true], reg && [`Reg. no. ${reg}`, true], note && [note, false]].filter(Boolean);
}
export const legalLine = (L) => legalParts(L).map(([t]) => t).join(" · ");

// ---------- feedback and problem reports ----------
// What it is about, what happened, an optional screenshot (made smaller on the device
// first) and, when signed out, an optional email. The page and device type are added.
// The thank-you gives a private reply link, so a follow-up needs no email.
export async function shrinkImage(file, max = 1600) {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const b = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.85));
    return b && (k < 1 || b.size < file.size) ? b : file;
  } catch { return file; }
}
// The optional screenshot field: markup, then shotField(root) wires it and gives
// { get, upload } (upload sends the picture and gives its id, or undefined).
export const shotFieldHtml = () => html`<div class="field"><span class="label">Screenshot <span class="muted">(optional)</span></span><div class="fb-shot" data-fb-shot></div>
  <input type="file" accept="image/png,image/jpeg,image/webp" data-fb-file hidden><span class="hint">Take one with your phone or computer, then add it here.</span></div>`;
export function shotField(root) {
  const box = $("[data-fb-shot]", root), file = $("[data-fb-file]", root);
  let shot = null, url = "";
  const draw = () => {
    if (url) URL.revokeObjectURL(url);
    url = shot ? URL.createObjectURL(shot) : "";
    render(box, shot ? html`<img class="fb-thumb" src="${url}" alt="Your screenshot"><button type="button" class="btn-link" data-fb-clear>Remove</button>`
      : html`<button type="button" class="btn btn-ghost btn-sm" data-fb-pick>${svgIcon("image", 18)}<span>Add a screenshot</span></button>`);
    $("[data-fb-pick]", box)?.addEventListener("click", () => file.click());
    $("[data-fb-clear]", box)?.addEventListener("click", () => { shot = null; file.value = ""; draw(); });
  };
  draw();
  file.addEventListener("change", async () => {
    const f = file.files[0];
    if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { toast("Add a PNG, JPEG or WebP picture.", "bad"); file.value = ""; return; }
    const small = await shrinkImage(f);
    if (small.size > 2097152) { toast("That picture is too big. Try a smaller one.", "bad"); file.value = ""; return; }
    shot = small; draw();
  });
  return {
    get: () => shot,
    upload: async () => shot ? (await api("POST", "/api/site/feedback/uploads", undefined, { raw: shot, headers: { "content-type": shot.type || "image/jpeg" } })).screenshotId : undefined,
    done: () => { if (url) URL.revokeObjectURL(url); },
  };
}
// A link with a Copy button (and Share where the phone offers it).
export function copyLinkHtml(link, label = "Copy link") {
  return html`<div class="fb-link"><input class="mono" readonly value="${link}" aria-label="Private link" data-fb-link><button type="button" class="btn btn-ghost btn-sm" data-fb-copy>${svgIcon("copy", 16)}<span>${label}</span></button></div>`;
}
export function wireCopyLink(root) {
  const input = $("[data-fb-link]", root), btn = $("[data-fb-copy]", root);
  btn?.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(input.value); } catch { input.select(); document.execCommand?.("copy"); }
    toast("Link copied.");
  });
  input?.addEventListener("focus", () => input.select());
}
export async function feedbackDialog() {
  const u = await me().catch(() => null);
  const dlg = dialog("Feedback or a problem", html`<form class="stack fb-form" novalidate>
    <fieldset class="fb-kinds"><legend class="label">What is it about?</legend>
      ${[["problem", "A problem"], ["idea", "An idea"], ["other", "Something else"]].map(([v, l], i) => html`<label class="fb-kind"><input type="radio" name="kind" value="${v}" ${raw(i === 0 ? "checked" : "")}><span>${l}</span></label>`)}</fieldset>
    <div class="field"><label for="fb-msg">Tell us more</label><textarea id="fb-msg" name="message" rows="5" minlength="5" maxlength="3000" required placeholder="What happened, and what did you expect to happen?"></textarea></div>
    ${shotFieldHtml()}
    ${u ? "" : html`<div class="field"><label for="fb-email">Email <span class="muted">(optional)</span></label><input id="fb-email" name="email" type="email" maxlength="254" autocomplete="email"></div>`}
    ${humanFields()}
    <p class="small muted mb-0">We add the page you were on and your device type, to help us fix it.</p>
    <button class="btn btn-primary">Send</button></form>`);
  const form = $("form", dlg);
  const shot = shotField(form);
  mountHuman(form);
  onSubmit(form, async (v) => {
    const screenshotId = await shot.upload();
    const r = await post("/api/site/feedback", { kind: v.kind || "problem", message: v.message, ...(v.email ? { email: v.email } : {}), page: location.pathname + location.hash,
      device: `${navigator.userAgent.slice(0, 400)} | ${innerWidth}x${innerHeight}`, ...(screenshotId ? { screenshotId } : {}), ...humanValues(v) });
    shot.done();
    render(form, html`<div class="callout good" role="status"><strong>Thank you, we've got it.</strong> Your reference is <span class="mono">${r.reference}</span>.</div>
      <div class="stack-sm"><p class="mb-0">Keep this private link. If we need more detail, we'll ask there and you can reply. No email needed.</p>${copyLinkHtml(location.origin + r.followUp)}</div>`);
    wireCopyLink(form);
  });
}

// ---------- appearance ----------
// Auto (follows the device), Dark or Light; each tap moves to the next.
// vt.js applies the choice and keeps it in this browser.
const THEME_NEXT = { auto: "dark", dark: "light", light: "auto" };
const THEME_NAME = { auto: "Auto", dark: "Dark", light: "Light" };
const THEME_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" width="15" height="15"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor"/></svg>';
export function themeButton(cls = "") {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  b.dataset.themeBtn = "";
  const show = () => {
    const t = self.__trTheme?.get() || "auto";
    b.innerHTML = `${THEME_ICON}<span><span class="theme-word">Appearance: </span>${THEME_NAME[t]}</span>`;
    b.setAttribute("aria-label", `Appearance: ${THEME_NAME[t]}${t === "auto" ? " (follows this device)" : ""}. Tap for ${THEME_NAME[THEME_NEXT[t]]}.`);
    b.title = t === "auto" ? "Follows this device. Tap for Dark." : `Tap for ${THEME_NAME[THEME_NEXT[t]]}.`;
  };
  b.addEventListener("click", () => { self.__trTheme?.set(THEME_NEXT[self.__trTheme.get()] || "auto"); });
  addEventListener("tr:theme", show);
  show();
  return b;
}

// ---------- country ----------
// TicketRoom runs in South Africa today; the rest of SADC is coming. Choosing
// another country explains that and offers updates for it.
export const SADC = [
  ["ZA", "South Africa"], ["AO", "Angola"], ["BW", "Botswana"], ["KM", "Comoros"], ["CD", "DR Congo"],
  ["SZ", "Eswatini"], ["LS", "Lesotho"], ["MG", "Madagascar"], ["MW", "Malawi"], ["MU", "Mauritius"],
  ["MZ", "Mozambique"], ["NA", "Namibia"], ["SC", "Seychelles"], ["TZ", "Tanzania"], ["ZM", "Zambia"], ["ZW", "Zimbabwe"],
];
const LIVE_COUNTRIES = ["ZA"];
function countryLabel() { return SADC[0][1]; }
export function countryDialog() {
  const d = dialog("Choose your country", html`<div class="stack">
    <p class="small muted mb-0">TicketRoom is live in South Africa. We're bringing it to the rest of the SADC region next.</p>
    <ul class="country-list">${SADC.map(([code, name, flag]) => html`<li><button type="button" class="country-row" data-pick="${code}">
      <span class="flag" aria-hidden="true">${code}</span><span class="grow">${name}</span>
      ${LIVE_COUNTRIES.includes(code) ? html`<span class="badge good">Available</span>` : html`<span class="badge plain">Coming soon</span>`}</button></li>`)}</ul></div>`);
  $$("[data-pick]", d).forEach((b) => b.addEventListener("click", () => {
    const [code, name, flag] = SADC.find((c) => c[0] === b.dataset.pick);
    if (LIVE_COUNTRIES.includes(code)) { d.close(); return; }
    render($(".dialog-body", d), html`<div class="stack center">
      <div class="flag-lg" aria-hidden="true">${code}</div>
      <h3 class="mb-0">TicketRoom is coming to ${name}</h3>
      <p class="mb-0">We're not selling tickets in ${name} yet. Leave your email and we'll tell you the day we launch there. Until then you can browse and buy tickets for events in South Africa.</p>
      <div data-sub></div>
      <div class="row center"><button type="button" class="btn btn-ghost" data-back>Choose another country</button><button type="button" class="btn btn-primary" data-close>Browse South African events</button></div></div>`);
    $("[data-sub]", d).append(subscribeForm(`country:${code}`));
    $("[data-back]", d).addEventListener("click", () => { d.close(); countryDialog(); });
  }));
}

// ---------- cookie consent ----------
// Necessary cookies (sign-in, security, your basket) are always on. Optional
// ones are used only after you say yes: functional (remembering choices such
// as the organiser link that brought you here) and analytics (counting visits
// to improve the site; TicketRoom uses no third-party trackers or ads).
const CONSENT_KEY = "tr_consent";
const CONSENT_GROUPS = [
  ["necessary", "Necessary", "Keep you signed in, protect forms against misuse and hold your tickets while you check out. The site can't work without these.", true],
  ["functional", "Functional", "Remember choices you make, such as the organisation you last worked in, or the organiser link that brought you to an event so they're credited for the sale."],
  ["analytics", "Analytics", "Count visits and page views so we can see what works and fix what doesn't. Counted on TicketRoom's own servers without cookies or your IP address, never shared with ad networks. On unless you turn it off."],
];
const readConsent = () => { try { return JSON.parse(localStorage.getItem(CONSENT_KEY) || "null"); } catch { return null; } };
export const consent = (group) => group === "necessary" || !!readConsent()?.[group];
// Visit counting is cookieless and anonymous, so it runs until the visitor turns it off.
const analyticsOn = () => readConsent()?.analytics !== false;

// Count this page view (lib/analytics.php). Nothing is stored on the device.
// Skipped when analytics is off, or the browser asks not to be tracked.
export function trackVisit({ path = location.pathname } = {}) {
  try {
    if (!analyticsOn() || navigator.globalPrivacyControl || navigator.doNotTrack === "1") return;
    const q = new URLSearchParams(location.search);
    const utm = {};
    for (const k of ["source", "medium", "campaign"]) if (q.get(`utm_${k}`)) utm[k] = q.get(`utm_${k}`).slice(0, 60);
    post("/api/t", { path, referrer: document.referrer.slice(0, 300), utm, ref: q.get("ref") || undefined }).catch(() => {});
  } catch { /* counting never gets in the way */ }
}
function saveConsent(choice) {
  const c = { v: 1, at: new Date().toISOString(), functional: !!choice.functional, analytics: !!choice.analytics };
  try { localStorage.setItem(CONSENT_KEY, JSON.stringify(c)); } catch { /* private mode: asked again next visit */ }
  // Saying no later removes what was kept under that group.
  if (!c.functional) { try { localStorage.removeItem("tr_org"); for (const k of Object.keys(sessionStorage)) if (k.startsWith("tr_ref_")) sessionStorage.removeItem(k); } catch { /* ignore */ } }
  document.cookie = `${CONSENT_KEY}=${c.functional ? "f" : ""}${c.analytics ? "a" : ""}-;path=/;max-age=${180 * 86400};samesite=lax${location.protocol === "https:" ? ";secure" : ""}`;
  document.querySelector(".cookie-banner")?.remove();
}
export function cookieBanner() {
  if (readConsent() || document.querySelector(".cookie-banner")) return;
  const b = document.createElement("section");
  b.className = "cookie-banner";
  b.setAttribute("aria-label", "Cookie consent");
  render(b, html`<div><strong>We value your privacy</strong><p class="small mb-0">We use necessary cookies to run TicketRoom and count visits anonymously, without cookies, to improve it. With your permission we also use functional cookies. You can change your mind any time under Cookie settings. <a href="/legal/cookies">Cookie Policy</a></p></div>
    <div class="row"><button type="button" class="btn btn-ghost btn-sm" data-c="custom">Customise</button><button type="button" class="btn btn-ghost btn-sm" data-c="reject">Reject all</button><button type="button" class="btn btn-primary btn-sm" data-c="accept">Accept all</button></div>`);
  document.body.append(b);
  b.addEventListener("click", (e) => {
    const k = e.target.closest("[data-c]")?.dataset.c;
    if (k === "accept") saveConsent({ functional: true, analytics: true });
    else if (k === "reject") saveConsent({});
    else if (k === "custom") cookiePreferences();
  });
}
export function cookiePreferences() {
  const cur = readConsent() || {};
  const d = dialog("Customise consent preferences", html`<form class="stack">
    <p class="small mb-0">Choose which cookies TicketRoom may use. Necessary cookies are always active because the site doesn't work without them.</p>
    ${CONSENT_GROUPS.map(([k, l, about, always]) => html`<div class="consent-row"><div><strong>${l}</strong><p class="small muted mb-0">${about}</p></div>
      ${always ? html`<span class="badge good">Always active</span>` : html`<label class="switch"><input type="checkbox" name="${k}" ${raw(cur[k] || (k === "analytics" && cur.analytics !== false) ? "checked" : "")}><span class="sr-only">${l}</span><span class="track" aria-hidden="true"></span></label>`}</div>`)}
    <div class="row end"><button type="button" class="btn btn-ghost" data-c="reject">Reject all</button><button type="button" class="btn btn-ghost" data-c="save">Save my preferences</button><button type="button" class="btn btn-primary" data-c="accept">Accept all</button></div></form>`);
  d.addEventListener("click", (e) => {
    const k = e.target.closest("[data-c]")?.dataset.c;
    if (!k) return;
    const f = $("form", d);
    saveConsent(k === "accept" ? { functional: true, analytics: true } : k === "reject" ? {} : { functional: f.elements.functional.checked, analytics: f.elements.analytics.checked });
    d.close();
    toast("Your cookie preferences are saved.", "good");
  });
}

// ---------- site information: banner, hours, assistant, callback ----------
let sitePromise;
export const siteInfo = (force = false) => {
  if (!sitePromise && !force) sitePromise = earlyAnswer("site");
  if (!sitePromise || force) sitePromise = fetch("/api/site", { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  return sitePromise;
};
const store = { get: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { sessionStorage.setItem(k, v); } catch { /* private mode */ } } };
const hashText = (t) => { let h = 0; for (const c of String(t)) h = (h * 31 + c.charCodeAt(0)) | 0; return String(h); };
const DAY_NAMES = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };
const hm = (t) => { const [h, m] = String(t).split(":").map(Number); const ap = h >= 12 ? "pm" : "am"; const hh = h % 12 || 12; return m ? `${hh}:${String(m).padStart(2, "0")}${ap}` : `${hh}${ap}`; };

export function hoursText(hours) {
  if (!hours) return "";
  if (hours.openNow) return "We're open now";
  const n = hours.nextOpen;
  const when = n ? (n.date === hours.today ? `today at ${hm(n.time)}` : `${DAY_NAMES[n.day]} at ${hm(n.time)}`) : "soon";
  return `${hours.holiday ? `Closed for ${hours.holiday}` : "We're closed right now"} · back ${when}`;
}
export function weekTable(hours) {
  return html`<dl class="dl hours">${Object.keys(DAY_NAMES).map((d) => html`<dt>${DAY_NAMES[d]}</dt><dd>${hours.week[d] ? `${hm(hours.week[d].open)} to ${hm(hours.week[d].close)}` : "Closed"}</dd>`)}<dt>Public holidays</dt><dd>Closed</dd></dl>`;
}

function footerHours(hours) {
  const days = Object.keys(DAY_NAMES);
  if (!hours?.week) return "Weekdays, 9am to 5pm";
  const groups = [];
  for (let i = 0; i < days.length;) {
    const day = days[i], slot = hours.week[day];
    if (!slot) { i++; continue; }
    let end = i;
    while (end + 1 < days.length) {
      const next = hours.week[days[end + 1]];
      if (!next || next.open !== slot.open || next.close !== slot.close) break;
      end++;
    }
    const short = (d) => DAY_NAMES[d].slice(0, 3);
    groups.push(`${i === end ? short(day) : `${short(day)} to ${short(days[end])}`}, ${hm(slot.open)} to ${hm(slot.close)}`);
    i = end + 1;
  }
  return groups.length ? groups.join("  ·  ") : "Support hours vary";
}

export async function siteExtras() {
  const s = await siteInfo();
  if (!s) return;
  $$("[data-hours-line]").forEach((x) => { x.textContent = footerHours(s.hours); });
  if (s.chatbot?.enabled && !$(".chat-fab")) chatWidget(s);
}
// Keep public announcements in the page content, not in the site header.
// The notice lives inside the page, under its opening section, and is never
// put above the site header. It waits until the page has its content, and is
// put back if the page redraws.
let siteBanner = null;
function placeBanner() {
  const b = siteBanner, main = $("#main");
  if (!b || !b.isConnected && !main) return;
  if (!main || !main.childElementCount || (main.childElementCount === 1 && main.firstElementChild.classList.contains("spinner"))) return;
  const hero = $(".hero", main);
  // Under the opening section (and the trust strip on the home page, which belongs to it).
  const anchor = hero && hero.nextElementSibling?.classList.contains("home-trust") ? hero.nextElementSibling : hero;
  if (anchor) { if (anchor.nextElementSibling !== b) anchor.after(b); }
  else if (main.firstElementChild !== b) main.prepend(b);
}
function showBanner(s) {
  if (s?.banner && !$(".site-banner") && store.get("tr_banner_hidden") !== hashText(s.banner.text)) {
    const b = document.createElement("div");
    b.className = "site-banner"; b.setAttribute("role", "region"); b.setAttribute("aria-label", "Announcement");
    render(b, html`<div class="wrap"><div class="announcement-card"><div class="announcement-copy"><span class="pill">New</span><p>${s.banner.text}</p></div>${s.banner.linkText && s.banner.linkUrl ? html`<a class="announcement-link" href="${s.banner.linkUrl}">${s.banner.linkText}${svgIcon("arrow", 16)}</a>` : ""}<button class="icon-btn" data-hide aria-label="Dismiss announcement">×</button></div></div>`);
    $("[data-hide]", b).addEventListener("click", () => { store.set("tr_banner_hidden", hashText(s.banner.text)); siteBanner = null; b.remove(); });
    siteBanner = b;
    placeBanner();
    const main = $("#main");
    if (main) new MutationObserver(() => { if (siteBanner && !siteBanner.isConnected) placeBanner(); }).observe(main, { childList: true });
  }
}

export async function callbackDialog({ topic = "callback", message = "", source = "web" } = {}) {
  const [s, u] = await Promise.all([siteInfo(), me()]);
  const resp = s?.support?.responseTime || "24 to 48 hours";
  const d = dialog("Request a callback", html`<form class="stack" novalidate>
    <p class="muted mb-0">Leave your details and our team will get back to you within <strong>${resp}</strong>${s ? html` (${s.hours.note || "Monday to Friday, 9am to 5pm"})` : ""}.</p>
    ${s && !s.hours.openNow ? html`<p class="callout warn mb-0">${hoursText(s.hours)}. Your request is saved and handled first thing.</p>` : ""}
    ${callbackFields(u, topic, message)}${humanFields()}
    <button class="btn btn-primary btn-block">Request callback</button>
    <p class="tiny muted mb-0">We use these details only to respond to you. See our <a href="/legal/privacy" target="_blank">Privacy Policy</a>.</p></form>`);
  mountHuman($("form", d));
  onSubmit($("form", d), async (v) => {
    const r = await post("/api/site/callback", { ...v, source });
    render($(".dialog-body", d), html`<div class="stack center"><h3>Thanks, we've got it</h3><p>Your reference is <strong>${r.reference}</strong>. We'll contact you within ${r.responseTime}. A confirmation is on its way to your email.</p><button class="btn btn-dark" data-close>Done</button></div>`);
  });
  return d;
}

export function callbackFields(u, topic = "callback", message = "") {
  const topics = [["callback", "General question"], ["tickets", "My tickets or an order"], ["payment", "A payment"], ["refund", "A refund"], ["tag", "Wristband or tag"], ["account", "My account"], ["organiser", "Organiser support"], ["advertising", "Advertising with TicketRoom"], ["other", "Something else"]];
  return html`<div class="grid-2"><div class="field"><label for="cb-name">Full name</label><input id="cb-name" name="fullName" autocomplete="name" required maxlength="120" value="${u?.full_name || ""}"></div>
    <div class="field"><label for="cb-phone">Phone number</label><input id="cb-phone" name="phone" type="tel" autocomplete="tel" required placeholder="082 123 4567" value="${u?.phone || ""}"></div></div>
    <div class="grid-2"><div class="field"><label for="cb-email">Email</label><input id="cb-email" name="email" type="email" autocomplete="email" required value="${u?.email || ""}"></div>
    <div class="field"><label for="cb-topic">Topic</label><select id="cb-topic" name="topic">${topics.map(([v, l]) => html`<option value="${v}" ${raw(v === topic ? "selected" : "")}>${l}</option>`)}</select></div></div>
    <div class="field"><label for="cb-time">Best time to call <span class="muted">(optional)</span></label><input id="cb-time" name="preferredTime" maxlength="60" placeholder="e.g. weekday mornings"></div>
    <div class="field"><label for="cb-msg">How can we help?</label><textarea id="cb-msg" name="message" required maxlength="2000" placeholder="Include your order reference if you have one.">${message}</textarea></div>`;
}

// Help and support: a support headset, in the same line style as the other icons.
const HEADSET_ICON = '<svg class="ico" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14v-2a8 8 0 0 1 16 0v2"/><path d="M4 14h2.5a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H6a2 2 0 0 1-2-2v-3Z"/><path d="M20 14h-2.5a1 1 0 0 0-1 1v3a1 1 0 0 0 1 1H18a2 2 0 0 0 2-2v-3Z"/><path d="M20 17v1a3 3 0 0 1-3 3h-3"/></svg>';
// The assistant's words as plain text: no markdown marks, and links only to
// TicketRoom and Google Maps (anything else stays as text).
const chatClean = (t) => String(t || "").replace(/^#{1,6}\s*/gm, "").replace(/\*\*|__/g, "").replace(/^\s*[*-]\s+/gm, "• ");
function chatText(t) {
  return String(chatClean(t)).split(/(https?:\/\/[^\s<>"')]+)/).map((part, i) => {
    if (i % 2 === 0) return html`${part}`;
    const url = part.replace(/[.,;:!?]+$/, ""), rest = part.slice(url.length);
    let u; try { u = new URL(url); } catch { return html`${part}`; }
    const own = u.host === location.host || /(^|\.)ticketroom\.co\.za$/.test(u.hostname);
    const maps = u.hostname === "www.google.com" && u.pathname.startsWith("/maps");
    if (!own && !maps) return html`${part}`;
    return html`<a href="${own ? u.pathname + u.search + u.hash : u.href}"${raw(own ? "" : ' target="_blank" rel="noopener"')}>${own ? u.host + (u.pathname === "/" ? "" : u.pathname) : "Open the map"}</a>${rest}`;
  });
}
// An event the assistant found: drawn from TicketRoom's own data, not from the AI's words.
const chatCard = (c) => html`<a class="chat-card" href="${c.url}">${c.imageId ? html`<img src="/media/${c.imageId}" alt="" loading="lazy">` : html`<span class="chat-card-ph" aria-hidden="true">${svgIcon("ticket", 20)}</span>`}
  <span class="cc-body"><strong>${c.title}</strong><span class="tiny muted">${fmtDate(c.startsAt)}${c.city ? ` · ${c.city}` : ""}</span><span class="tiny cc-price">${c.soldOut ? "Sold out" : c.free ? "Free" : c.priceFromCents != null ? `From ${moneyExact(c.priceFromCents)}` : "Details"}</span></span></a>`;
// Sends a question. With stream, the answer comes as server-sent events
// (pieces of text, then the whole answer); otherwise as one JSON answer.
async function chatAsk(body, onDelta) {
  if (!csrfToken) await me();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 60000);
  try {
    let res;
    try {
      res = await fetch("/api/site/chat", { method: "POST", credentials: "same-origin", signal: ctl.signal,
        headers: { "content-type": "application/json", accept: "text/event-stream, application/json", ...(csrfToken ? { "x-csrf-token": csrfToken } : {}) }, body: JSON.stringify(body) });
    } catch (err) { throw new ApiError(0, { error: { code: "network", message: err.name === "AbortError" ? "The assistant took too long to answer." : "You appear to be offline." } }); }
    if (!(res.headers.get("content-type") || "").includes("text/event-stream")) {
      const data = await res.json().catch(() => null);
      if (!res.ok) { if (res.status === 403 && data?.error?.code === "csrf_failed") { meCache = undefined; csrfToken = null; } throw new ApiError(res.status, data); }
      return data;
    }
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = "", done = null, failed = null;
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = (block.match(/^event: (.*)$/m) || [])[1], data = (block.match(/^data: (.*)$/m) || [])[1];
        if (!data) continue;
        let d; try { d = JSON.parse(data); } catch { continue; }
        if (ev === "delta" && typeof d.text === "string") onDelta(d.text); else if (ev === "done") done = d; else if (ev === "error") failed = d;
      }
    }
    if (done) return done;
    throw new ApiError(500, { error: { message: failed?.message || "The assistant could not answer just now." } });
  } finally { clearTimeout(timer); }
}
// The chat's own words for its limits (the server sends the same).
const CHAT_LIMIT_TEXT = "You\u2019ve reached the current AI conversation limit. You can still explore our Help Centre or contact our support team.";
const CHAT_VERIFY_TEXT = "Please complete a quick security check to continue.";
function chatWidget(s) {
  const KEY = "tr_chat_v1";
  // Who is signed in (already known to the page): a greeting by name, and the tickets box knows.
  let who = null;
  me().then((u) => { who = u; }).catch(() => {});
  let state; try { state = JSON.parse(store.get(KEY) || "null"); } catch { state = null; }
  if (!state?.conversation) state = { conversation: idem().replace(/[^A-Za-z0-9]/g, "").slice(0, 24), log: [] };
  // South Africa's official languages: "auto" answers in the language people write in.
  const langs = s.chatbot.languages || [];
  if (!langs.some((l) => l.code === state.lang)) state.lang = "auto";
  const langOf = () => langs.find((l) => l.code === state.lang);
  const save = () => store.set(KEY, JSON.stringify({ conversation: state.conversation, lang: state.lang, log: state.log.slice(-30) }));
  const fab = document.createElement("button");
  fab.className = "chat-fab"; fab.setAttribute("aria-label", "Help and support"); fab.setAttribute("aria-expanded", "false"); fab.setAttribute("aria-controls", "chat-panel");
  render(fab, html`${raw(HEADSET_ICON)}<span>Help</span>`);
  const panel = document.createElement("section");
  panel.className = "chat-panel"; panel.id = "chat-panel"; panel.hidden = true; panel.setAttribute("aria-label", "Help and support");
  const smart = !!s.chatbot.smart;
  const starters = smart ? ["What's on this weekend?", "Find comedy shows near me", "Where are my tickets?", "How do refunds work?"]
    : ["Where are my tickets?", "How do I list a free event?", "What are your fees?", "How do refunds work?"];
  // Kept plain: a title, the language, a callback button and close; the
  // conversation; one box to type in.
  render(panel, html`<header><span class="chat-head">${raw(HEADSET_ICON)}<strong>Help and support</strong></span>${langs.length ? html`<label class="chat-lang" title="The language the assistant answers in"><span class="sr-only">Language</span>${svgIcon("globe", 18)}<b data-lang-code>${state.lang === "auto" ? "" : state.lang.toUpperCase()}</b><select data-lang><option value="auto">Any language</option>${langs.map((l) => html`<option value="${l.code}" ${raw(l.code === state.lang ? "selected" : "")}>${l.name}</option>`)}</select></label>` : ""}<button class="icon-btn" data-cb aria-label="Request a callback" title="Request a callback">${svgIcon("phone", 18)}</button><button class="icon-btn" data-x aria-label="Close chat">${svgIcon("close", 18)}</button></header>
    <div class="chat-log" aria-live="polite"></div>
    <div class="chat-starters">${starters.map((q) => html`<button class="chip" data-q="${q}">${q}</button>`)}</div>
    <div class="chat-check" role="status" hidden><p class="small mb-0" data-check-text></p><div data-ts></div></div>
    <form class="chat-form"><label class="sr-only" for="chat-in">Your question</label><input id="chat-in" maxlength="${s.chatbot.maxChars || 1000}" autocomplete="off" enterkeyhint="send" placeholder="Ask a question…"><button class="chat-send" aria-label="Send">${svgIcon("up", 18)}</button></form>`);
  document.body.append(fab, panel);
  const log = $(".chat-log", panel);
  const bubble = (m) => {
    const el = document.createElement("div");
    el.className = `msg ${m.role}`;
    render(el, html`<p${raw(/^[a-z]{2,3}$/.test(m.lang || "") ? ` lang="${m.lang}"` : "")}>${chatText(m.text)}</p>${m.link ? html`<a class="small" href="${m.link}">${m.linkLabel || "Open this page"} ${svgIcon("arrow", 14)}</a>` : ""}
      ${m.cards?.length ? html`<div class="chat-cards">${m.cards.map(chatCard)}</div>` : ""}
      ${m.ticketHelp ? html`<div class="chat-secure"><p class="small mb-0"><strong>Your tickets</strong><br>${who ? "You're signed in: your tickets are under My tickets, each with its QR code. If you bought with another email address, sign in with that one." : "Sign in with the email address you used at checkout to see them, each with its QR code. Your confirmation email also has them as a PDF."}</p><a class="btn btn-primary btn-sm" href="/account#/tickets">Open My tickets</a></div>` : ""}
      ${m.notice === "limit" ? html`<div class="row chat-limit"><a class="btn btn-ghost btn-sm" href="/help">Help Centre</a><a class="btn btn-ghost btn-sm" href="/contact">Contact support</a></div>` : ""}
      ${m.callback ? html`<button class="chat-action" data-cbq>${svgIcon("phone", 14)}Request a callback</button>` : ""}
      ${m.suggestions?.length ? html`<div class="chips">${m.suggestions.map((q) => html`<button class="chip" data-q="${q}">${q}</button>`)}</div>` : ""}
      ${m.id && m.helpful === undefined ? html`<div class="fb"><button class="icon-btn" data-fb="1" aria-label="Helpful" title="Helpful">${svgIcon("thumbUp", 15)}</button><button class="icon-btn" data-fb="0" aria-label="Not helpful" title="Not helpful">${svgIcon("thumbDown", 15)}</button></div>` : ""}`);
    $("[data-cbq]", el)?.addEventListener("click", () => openCallback(lastQuestion()));
    $$("[data-fb]", el).forEach((b) => b.addEventListener("click", () => {
      m.helpful = b.dataset.fb === "1"; save();
      post(`/api/site/chat/${m.id}/feedback`, { helpful: m.helpful, conversation: state.conversation }).catch(() => {});
      const fb = $(".fb", el);
      if (m.helpful) { fb.hidden = true; return; }
      fb.className = "fb-note small";
      render(fb, html`Sorry about that. <button class="btn-link" data-cbq2>Ask us to call you</button>`);
      $("[data-cbq2]", el)?.addEventListener("click", () => openCallback(lastQuestion()));
    }));
    $$("[data-q]", el).forEach((b) => b.addEventListener("click", () => ask(b.dataset.q)));
    log.append(el); log.scrollTop = log.scrollHeight;
  };
  const lastQuestion = () => [...state.log].reverse().find((m) => m.role === "user")?.text || "";
  // A callback request right in the conversation: name, phone, email and
  // what it is about. One form at a time; the reference comes back as a reply.
  let cbForm = null;
  const closeForm = () => { cbForm?.parentNode?.removeChild(cbForm); cbForm = null; };
  const openCallback = async (message = "") => {
    if (cbForm?.isConnected) { $("input", cbForm).focus(); return; }
    const u = await me().catch(() => null);
    const f = cbForm = document.createElement("form");
    f.className = "msg assistant chat-cb"; f.noValidate = true;
    render(f, html`<p><strong>Request a callback</strong></p>
      <div class="field"><label for="ccb-name">Name</label><input id="ccb-name" name="fullName" autocomplete="name" required maxlength="120" value="${u?.full_name || ""}"></div>
      <div class="field"><label for="ccb-phone">Phone number</label><input id="ccb-phone" name="phone" type="tel" autocomplete="tel" required placeholder="082 123 4567" value="${u?.phone || ""}"></div>
      <div class="field"><label for="ccb-email">Email</label><input id="ccb-email" name="email" type="email" autocomplete="email" required value="${u?.email || ""}"></div>
      <div class="field"><label for="ccb-msg">What is it about?</label><textarea id="ccb-msg" name="message" required maxlength="2000" rows="2">${message}</textarea></div>
      ${humanFields()}
      <div class="row"><button class="btn btn-primary btn-sm">Call me back</button><button type="button" class="btn btn-ghost btn-sm" data-cancel>Cancel</button></div>`);
    log.append(f); log.scrollTop = log.scrollHeight;
    $("[data-cancel]", f).addEventListener("click", closeForm);
    mountHuman(f);
    onSubmit(f, async (v) => {
      const r = await post("/api/site/callback", { ...v, topic: "callback", source: "chat" });
      closeForm();
      const name = String(v.fullName || "").trim().split(/\s+/)[0];
      const m = { role: "assistant", text: `Thanks, ${name}. Your reference is ${r.reference}. Our team will call you within ${r.responseTime}, and a confirmation is on its way to your email.` };
      state.log.push(m); bubble(m); save();
    });
    $(u?.full_name ? (u?.phone ? "#ccb-msg" : "#ccb-phone") : "#ccb-name", f).focus({ preventScroll: true });
  };
  const draw = () => {
    log.textContent = "";
    const l = langOf();
    const greeting = s.chatbot.greeting || "Hi, I'm the TicketRoom assistant. Ask me about tickets, events, refunds or selling tickets.";
    const first = String(who?.full_name || "").trim().split(/\s+/)[0];
    bubble({ role: "assistant", lang: l?.greet ? l.code : "", text: l?.greet || (first ? (/^Hi\b,?/.test(greeting) ? greeting.replace(/^Hi\b,?/, `Hi ${first},`) : `Hi ${first}. ${greeting}`) : greeting) });
    $("#chat-in").placeholder = l?.placeholder || "Ask a question…";
    state.log.forEach(bubble);
    $(".chat-starters", panel).hidden = state.log.length > 0;
  };
  // AI answers need a chat session, given after Cloudflare's check that this
  // is a person (usually nothing to do). Without one, the standard answers reply.
  const check = s.chatbot.check;
  const checkBox = $(".chat-check", panel);
  const showCheck = (on) => { checkBox.hidden = !on; $("[data-check-text]", checkBox).textContent = on ? CHAT_VERIFY_TEXT : ""; if (on) log.scrollTop = log.scrollHeight; };
  let tsWidget = null, ready = null;
  const turnstileToken = (visible) => new Promise((resolve) => {
    let done = false, timer = 0;
    const finish = (t) => { if (done) return; done = true; clearTimeout(timer); resolve(t || null); };
    if (!check?.siteKey) return finish(null);
    if (visible) showCheck(true);
    loadTurnstile().then(() => {
      timer = setTimeout(() => finish(null), 120000);
      try { if (tsWidget !== null) window.turnstile.remove(tsWidget); } catch { /* gone */ }
      tsWidget = window.turnstile.render($("[data-ts]", checkBox), { sitekey: check.siteKey, action: check.action || "chat", appearance: "interaction-only", theme: "light", size: "flexible",
        callback: finish, "error-callback": () => { finish(null); return true; }, "timeout-callback": () => finish(null), "before-interactive-callback": () => showCheck(true) });
    }).catch(() => finish(null));
  });
  const startSession = (renew) => {
    if (!check) return Promise.resolve(false);
    ready = (async () => {
      try {
        if (!renew || check.mode !== "turnstile") { const r = await post("/api/site/chat/session", {}); if (r.ok || check.mode !== "turnstile") return !!r.ok; }
        const token = await turnstileToken(renew);
        return token ? !!(await post("/api/site/chat/session", { token })).ok : false;
      } catch { return false; } finally { showCheck(false); }
    })();
    return ready;
  };
  let busy = false;
  const ask = async (q) => {
    q = String(q || "").trim();
    if (!q || busy) return;
    busy = true;
    $(".chat-starters", panel).hidden = true;
    const history = state.log.slice(-8).map((m) => ({ role: m.role, text: m.text.slice(0, 2000) }));
    const mine = { role: "user", text: q }; state.log.push(mine); bubble(mine);
    const typing = document.createElement("div"); typing.className = "msg assistant typing"; typing.setAttribute("aria-label", "The assistant is typing");
    render(typing, html`<span></span><span></span><span></span>`); log.append(typing); log.scrollTop = log.scrollHeight;
    // A streamed answer shows as it is written; the finished answer replaces it.
    let live = null, sofar = "";
    const onDelta = (t) => {
      sofar += t;
      if (!live) { live = document.createElement("div"); live.className = "msg assistant"; live.setAttribute("aria-busy", "true"); typing.replaceWith(live); }
      render(live, html`<p>${chatText(sofar)}</p>`); log.scrollTop = log.scrollHeight;
    };
    try {
      const send = (extra) => chatAsk({ message: q, conversation: state.conversation, history, stream: smart, requestId: idem().replace(/[^A-Za-z0-9]/g, "").slice(0, 32), ...(langs.length ? { lang: state.lang } : {}), ...extra }, onDelta);
      if (ready) await ready;
      let r = await send({});
      // A security check first (or again); if it cannot run, the standard answers reply.
      if (r.verify) { const ok = await startSession(true); r = await send(ok ? {} : { standard: true }); if (r.verify) r = await send({ standard: true }); }
      typing.remove(); live?.remove();
      if (r.notice === "limit" && r.text !== CHAT_LIMIT_TEXT) { const n = { role: "assistant", text: CHAT_LIMIT_TEXT, notice: "limit" }; state.log.push(n); bubble(n); }
      const m = { role: "assistant", id: r.id, text: r.text, lang: r.lang || "", link: r.link, linkLabel: r.linkLabel || "", callback: r.callback, suggestions: r.suggestions, cards: r.cards || [], ticketHelp: !!r.ticketHelp, notice: r.text === CHAT_LIMIT_TEXT ? "limit" : undefined };
      state.log.push(m); bubble(m);
      // "Call me back": the form opens under the reply, with the question before it.
      if (r.callbackForm) openCallback(state.log.filter((x) => x.role === "user").slice(-2, -1)[0]?.text || "");
    } catch (err) {
      typing.remove(); live?.remove();
      bubble({ role: "assistant", text: err.status === 429 || err.status === 409 || err.status === 422 ? (err.code && err.code !== "rate_limited" ? err.message : "You're sending messages quickly. Please wait a moment and try again.") : `${err.message} You can ask us to call you instead, and we'll get back to you within ${s.support.responseTime}.`, callback: err.status !== 429 && err.status !== 409 });
    } finally { busy = false; save(); }
  };
  // On a phone the chat fills the screen and the page behind it stays put:
  // scrolling the conversation never scrolls the page.
  const phone = () => matchMedia("(max-width: 640px)").matches;
  let lockedAt = null;
  const lockPage = (on) => {
    const b = document.body;
    if (on && lockedAt === null) {
      lockedAt = scrollY;
      Object.assign(b.style, { position: "fixed", top: `-${lockedAt}px`, left: "0", right: "0", width: "100%" });
      document.documentElement.classList.add("chat-open");
    } else if (!on && lockedAt !== null) {
      Object.assign(b.style, { position: "", top: "", left: "", right: "", width: "" });
      document.documentElement.classList.remove("chat-open");
      scrollTo(0, lockedAt);
      lockedAt = null;
    }
  };
  // iPad and iPhone keyboards cover the bottom of the screen without making
  // the page smaller, so while the chat is open it follows the part of the
  // screen still visible, keeping the typing box and the last answer in view.
  const vv = window.visualViewport;
  const fit = () => {
    if (!vv || panel.hidden) { panel.classList.remove("kb-open"); return; }
    const cover = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    const open = cover > 80;
    panel.classList.toggle("kb-open", open);
    if (!open) return;
    panel.style.setProperty("--kb", `${Math.round(cover)}px`);
    panel.style.setProperty("--vvh", `${Math.round(vv.height)}px`);
    panel.style.setProperty("--vvt", `${Math.round(vv.offsetTop)}px`);
    log.scrollTop = log.scrollHeight;
  };
  if (vv) { vv.addEventListener("resize", fit); vv.addEventListener("scroll", fit); }
  $("#chat-in", panel).addEventListener("focus", () => { fit(); setTimeout(fit, 350); });
  $("#chat-in", panel).addEventListener("blur", () => setTimeout(fit, 350));
  const toggle = (open) => {
    panel.hidden = !open; fab.setAttribute("aria-expanded", String(open)); fab.classList.toggle("open", open);
    lockPage(open && phone());
    fit();
    if (open) {
      if (check && !ready) startSession(false);
      if (!log.childElementCount) draw();
      log.scrollTop = log.scrollHeight;
      // On phones and tablets, wait for a tap before raising the keyboard over the conversation.
      if (!phone() && matchMedia("(hover: hover) and (pointer: fine)").matches) $("#chat-in").focus();
    }
  };
  addEventListener("resize", () => { if (!panel.hidden) lockPage(phone()); });
  fab.addEventListener("click", () => toggle(panel.hidden));
  $("[data-x]", panel).addEventListener("click", () => { toggle(false); fab.focus(); });
  panel.addEventListener("keydown", (e) => { if (e.key === "Escape") { toggle(false); fab.focus(); } });
  $("[data-cb]", panel).addEventListener("click", () => { if (!log.childElementCount) draw(); openCallback(lastQuestion()); });
  $("[data-lang]", panel)?.addEventListener("change", (e) => { state.lang = e.target.value; $("[data-lang-code]", panel).textContent = state.lang === "auto" ? "" : state.lang.toUpperCase(); save(); draw(); });
  $$("[data-q]", $(".chat-starters", panel)).forEach((b) => b.addEventListener("click", () => ask(b.dataset.q)));
  $(".chat-form", panel).addEventListener("submit", (e) => { e.preventDefault(); const i = $("#chat-in"); ask(i.value); i.value = ""; });
  window.addEventListener("tr:chat", (e) => { toggle(true); if (e.detail) ask(e.detail); });
}

// portal: which sign-in box this is. "site" (the public website) and
// "customer" offer customer sign-up; "organiser" offers organiser sign-up;
// "admin" offers neither, and no "Forgot password": staff passwords are reset
// by the platform owner from the admin portal; "scanner" has no sign-up.
export function authDialog(mode = "signin", { onDone, reason, portal = "site", context } = {}) {
  const staffBox = portal === "admin";
  if (mode === "signup" && portal === "organiser") return organiserSignupDialog();
  const signup = mode === "signup" && !staffBox && portal !== "scanner";
  const canSignUp = !staffBox && portal !== "scanner";
  const d = dialog(signup ? "Create your TicketRoom account" : "Sign in", html`
    ${reason ? html`<p class="callout">${reason}</p>` : ""}
    ${staffBox || portal === "scanner" ? "" : html`<div class="stack mb" data-google hidden></div>`}
    <form class="stack" novalidate>
      ${signup ? html`<div class="field"><label for="a-name">Full name</label><input id="a-name" name="fullName" autocomplete="name" required></div>` : ""}
      <div class="field"><label for="a-email">Email</label><input id="a-email" name="email" type="email" autocomplete="email" required></div>
      ${signup && portal !== "organiser" && context !== "retail" ? html`<p class="hint mb-0">Already bought tickets as a guest? Use the exact email address from checkout. Once your email is verified and your account is set up, those tickets and orders will appear here. You can still buy tickets without an account.</p>` : ""}
      ${signup ? html`<div class="field"><label for="a-phone">Mobile number <span class="muted">(optional)</span></label><input id="a-phone" name="phone" type="tel" autocomplete="tel" placeholder="082 123 4567"><span class="hint">For ticket SMSes if you choose.</span></div>` : ""}
      <div class="field"><label for="a-pass">Password</label><input id="a-pass" name="password" type="password" autocomplete="${signup ? "new-password" : "current-password"}" required minlength="${signup ? 14 : 1}">${signup ? html`<span class="hint">At least 14 characters.</span>` : ""}</div>
      ${signup ? html`<div class="field"><label for="a-pass2">Confirm password</label><input id="a-pass2" name="passwordConfirm" type="password" autocomplete="new-password" required minlength="14"></div>` : ""}
      ${signup ? html`<label class="check"><input type="checkbox" name="acceptTerms"><span>I accept the <a href="/legal/terms-of-use" target="_blank">Terms of Use</a> and <a href="/legal/terms" target="_blank">Terms and Conditions</a>, and have read the <a href="/legal/privacy" target="_blank">Privacy Policy</a>.</span></label>
        <label class="check"><input type="checkbox" name="marketingOptIn"><span>Send me TicketRoom event news by email. You can unsubscribe at any time.</span></label>` : ""}
      ${signup ? humanFields() : ""}<button class="btn btn-primary btn-block" type="submit">${signup ? "Create account" : "Sign in"}</button>
      ${staffBox ? html`<p class="small muted mb-0">TicketRoom staff only. Forgotten your password? Ask the platform owner to send you a new link.</p>`
        : html`<div class="row between small">${signup ? html`<span>Already have an account? <button type="button" class="btn-link" data-switch>Sign in</button></span>`
        : html`<button type="button" class="btn-link" data-forgot>Forgot password?</button>${canSignUp ? html`<span>New here? <button type="button" class="btn-link" data-switch>${portal === "organiser" ? "Start selling" : "Create account"}</button></span>` : ""}`}</div>`}
    </form>`);
  wireGoogle(d, portal, context);
  const form = $("form", d);
  if (signup) mountHuman(form);
  const completeSignIn = async (u) => {
    markSignedIn(u);
    await me(true);
    d.close();
    toast("Signed in.", "good");
    // Signing in with a basket in progress keeps the buyer where they are, basket and all.
    if (onDone) await onDone(); else if (portal === "site" && !basketGet()) location.href = homePortal(u); else location.reload();
  };
  onSubmit(form, async (v) => {
    if (signup) {
      matchPasswords(v, "password", "passwordConfirm");
      const r = await post("/api/auth/register", { ...v, ...(context ? { context } : {}) });
      // Accounts start once the email is confirmed: show where to look next.
      render($(".dialog-body", d), html`<div class="stack check-inbox">
        <span class="tk-label">One more step</span>
        <h3 class="mb-0">Check your inbox</h3>
        <p class="mb-0">We've emailed <strong>${r.email}</strong>. Follow the link to verify your email or finish setting up your account.${context === "retail" ? " After confirming, return to your retail application to finish applying." : " If you bought tickets as a guest using this exact email address, your tickets and order history will appear in your account. You can buy tickets without creating an account."}</p>
        <p class="small muted mb-0">Nothing there after a few minutes? Look in spam or promotions, or send it again.</p>
        <div class="row"><button class="btn btn-ghost btn-sm" data-resend>Send it again</button><button class="btn btn-primary btn-sm" data-close>Done</button></div></div>`);
      $("[data-resend]", d).addEventListener("click", async (e) => {
        try { const x = await post("/api/auth/verify-email/resend", { email: r.email, ...(context ? { context } : {}) }); toast(x.message, "good"); e.target.disabled = true; } catch (err) { toast(err.message, "bad"); }
      });
      return;
    }
    let result;
    try { result = await post("/api/auth/login", { ...v, portal, ...(context ? { context } : {}) }); }
    catch (err) {
      // The right password, on the wrong portal: say where this account signs in.
      if (err.code !== "wrong_portal") throw err;
      render($(".dialog-body", d), html`<div class="stack"><p class="callout warn mb-0">${err.message}</p>
        <div class="row"><a class="btn btn-primary" href="${err.details?.portal || "/"}">Take me there</a><button class="btn btn-ghost" data-close>Close</button></div></div>`);
      return;
    }
    if (result.mfaRequired) {
      const app = result.mfaType === "totp";
      const staffCode = result.mfaType === "staff" || app;
      render($(".dialog-body", d), html`<div class="stack"><h3 class="mb-0">${app ? "Two-step sign-in" : "Check your email"}</h3>
        <p class="muted">${app ? "Open your authenticator app and type the six-digit code it shows for TicketRoom." : html`We sent a six-digit, one-use code to your ${staffCode ? "TicketRoom staff email" : "account email"}. It expires in 10 minutes.`}</p>
        <form class="stack" id="login-otp"><input type="hidden" name="challenge" value="${result.challenge}">
          <div class="field"><label for="login-code">One-time code</label><input id="login-code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></div>
          <button class="btn btn-primary btn-block" type="submit">Verify and sign in</button></form>
        <p class="tiny muted mb-0">${app ? "Lost your phone? Ask an admin to reset your two-step sign-in." : "Didn't request this? Ignore the email. To get another code, close this dialog and sign in again."}</p></div>`);
      const otpForm = $("#login-otp", d);
      onSubmit(otpForm, async (values) => {
        const verified = await post(staffCode ? "/api/auth/staff-code/verify" : "/api/auth/login-code/verify", values);
        await completeSignIn(verified.user);
      });
      setTimeout(() => $("#login-code", otpForm)?.focus(), 50);
      return;
    }
    await completeSignIn(result.user);
  });
  $("[data-switch]", d)?.addEventListener("click", () => { d.close(); authDialog(signup ? "signin" : "signup", { onDone, reason, portal, context }); });
  $("[data-forgot]", d)?.addEventListener("click", () => { d.close(); forgotDialog(); });
  // Put the cursor in the first box, unless the person is already typing somewhere.
  setTimeout(() => { if (!form.contains(document.activeElement)) $("input", form)?.focus(); }, 50);
  return d;
}

// Becoming an organiser in one go: your account and your organisation.
// ---------- confirm a mobile number ----------
// Two steps in one box: the number, then the 6-digit code we SMS to it.
export function phoneVerifyDialog(current, onDone) {
  const d = dialog("Confirm your mobile number", html`<form class="stack" data-step="send" novalidate>
    <p class="small muted mb-0">We'll SMS you a 6-digit code. It expires in 10 minutes.</p>
    <div class="field"><label for="pv-phone">Mobile number</label><input id="pv-phone" name="phone" type="tel" autocomplete="tel" required value="${current || ""}" placeholder="082 123 4567"></div>
    <button class="btn btn-primary btn-block">Send the code</button></form>`);
  onSubmit($("form", d), async (v) => {
    const r = await post("/api/auth/phone/send", { phone: v.phone });
    render($(".dialog-body", d), html`<form class="stack" novalidate>
      <p class="mb-0">We sent a code to <strong>${r.sentTo}</strong>.</p>
      <div class="field"><label for="pv-code">Code</label><input id="pv-code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required pattern="[0-9]{6}"></div>
      <div class="row between"><button type="button" class="btn-link" data-again>Use another number</button><button class="btn btn-primary">Confirm</button></div></form>`);
    $("#pv-code", d).focus();
    $("[data-again]", d).addEventListener("click", () => { d.close(); phoneVerifyDialog(v.phone, onDone); });
    onSubmit($("form", d), async (x) => { const out = await post("/api/auth/phone/verify", { code: x.code }); d.close(); toast("Your mobile number is confirmed.", "good"); await onDone?.(out.user); });
  });
  return d;
}

// ---------- sign in with Google ----------
// Shown only when an admin has switched it on under Integrations, and only on
// the customer and organiser sign-in boxes: staff never sign in this way.
const GOOGLE_G = '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2c-2 1.5-4.5 2.4-7.2 2.4-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
export const GOOGLE_ERRORS = {
  off: "Sign in with Google isn't switched on. Use your email and password instead.",
  expired: "That Google sign-in took too long or was opened in another browser. Please try again.",
  cancelled: "Google sign-in was cancelled.",
  unavailable: "We couldn't reach Google just now. Please try again, or use your email and password.",
  unverified: "Google hasn't confirmed that email address, so we can't use it to sign you in.",
  suspended: "This account is suspended. Please use the contact form at /contact and include your account email.",
  not_allowed: "This account can't sign in with Google. Use your email and password.",
  organiser_account: "This email belongs to an organiser account. Continue with Google on the organiser portal.",
  customer_account: "This email belongs to a customer account. Continue with Google on the customer portal, or start selling with another email.",
  maintenance: "TicketRoom is down for maintenance. Please try again shortly.",
};
function wireGoogle(root, portal, context) {
  const box = $("[data-google]", root);
  if (!box || !["site", "customer", "organiser"].includes(portal)) return;
  appConfig().then((c) => {
    if (!c.googleSignIn) return;
    const next = context === "retail" ? "/retail#apply" : location.pathname + location.search + location.hash;
    render(box, html`<a class="btn btn-google btn-block" href="/api/auth/google/start?portal=${portal}&next=${encodeURIComponent(next)}">${raw(GOOGLE_G)}<span>Continue with Google</span></a>
      <p class="tiny muted mb-0 center">New to TicketRoom? Continuing with Google creates your ${portal === "organiser" ? "organiser" : ""} account and means you accept the <a href="/legal/terms-of-use" target="_blank">Terms of Use</a>, <a href="/legal/terms" target="_blank">Terms and Conditions</a> and <a href="/legal/privacy" target="_blank">Privacy Policy</a>.</p>
      <div class="or-line"><span>or</span></div>`);
    box.hidden = false;
  });
}

export function organiserSignupDialog() {
  const d = dialog("Start selling on TicketRoom", html`<form class="stack" novalidate>
    <p class="muted mb-0">One form, two minutes. TicketRoom checks every organiser before their first event goes live, usually within one working day. You can build your events while you wait.</p>
    <div class="stack" data-google hidden></div>
    <div class="field"><label for="os-org">Organisation or trading name</label><input id="os-org" name="organisation" required maxlength="120" autocomplete="organization"></div>
    <div class="grid-2"><div class="field"><label for="os-name">Your full name</label><input id="os-name" name="fullName" required autocomplete="name"></div>
      <div class="field"><label for="os-phone">Mobile number <span class="muted">(optional)</span></label><input id="os-phone" name="phone" type="tel" autocomplete="tel" placeholder="082 123 4567"></div></div>
    <div class="field"><label for="os-email">Email</label><input id="os-email" name="email" type="email" required autocomplete="email"><span class="hint">Where TicketRoom and your ticket buyers reach you.</span></div>
    <div class="grid-2"><div class="field"><label for="os-pass">Password</label><input id="os-pass" name="password" type="password" required minlength="14" autocomplete="new-password"><span class="hint">At least 14 characters.</span></div>
      <div class="field"><label for="os-pass2">Confirm password</label><input id="os-pass2" name="passwordConfirm" type="password" required minlength="14" autocomplete="new-password"></div></div>
    <label class="check"><input type="checkbox" name="acceptTerms"><span>I accept the <a href="/legal/terms-of-use" target="_blank">Terms of Use</a> and <a href="/legal/terms" target="_blank">Terms and Conditions</a>, and have read the <a href="/legal/privacy" target="_blank">Privacy Policy</a>.</span></label>
    ${humanFields()}<button class="btn btn-primary btn-block">Create my organiser account</button>
    <p class="small mb-0">Already have a TicketRoom account? <a href="/organisers">Sign in</a> and set up your organisation there.</p></form>`, { wide: true });
  wireGoogle(d, "organiser");
  mountHuman($("form", d));
  onSubmit($("form", d), async (v) => {
    matchPasswords(v, "password", "passwordConfirm");
    const r = await post("/api/organiser/signup", v);
    render($(".dialog-body", d), html`<div class="stack check-inbox"><span class="tk-label">One more step</span><h3 class="mb-0">Check your inbox</h3>
      <p class="mb-0">We've sent a confirmation link to <strong>${r.email}</strong>. Open it and your organiser portal is ready: create your first event straight away.</p>
      <div class="row"><button class="btn btn-ghost btn-sm" data-resend>Send it again</button><button class="btn btn-primary btn-sm" data-close>Done</button></div></div>`);
    $("[data-resend]", d).addEventListener("click", async (e) => { try { const x = await post("/api/auth/verify-email/resend", { email: r.email }); toast(x.message, "good"); e.target.disabled = true; } catch (err) { toast(err.message, "bad"); } });
  });
  // Start in the first box, unless the person has already started typing elsewhere.
  setTimeout(() => { const f = document.activeElement; if (!f || f === d || f === document.body || !d.contains(f)) $("#os-org", d)?.focus(); }, 50);
  return d;
}

function forgotDialog() {
  const d = dialog("Reset your password", html`<form class="stack"><p class="muted">We will email you a link to choose a new password.</p>
    <div class="field"><label for="f-email">Email</label><input id="f-email" name="email" type="email" required autocomplete="email"></div>
    ${humanFields()}<button class="btn btn-dark btn-block">Send reset link</button></form>`);
  mountHuman($("form", d));
  onSubmit($("form", d), async (v) => { const r = await post("/api/auth/password/forgot", v); d.close(); toast(r.message, "good"); });
}

export async function requireUser(reason, portal = "site") {
  const u = await me();
  if (u) return u;
  pageReady();
  await new Promise((resolve) => authDialog("signin", { reason, portal, onDone: resolve }));
  return me(true);
}

// An emailed link opened in a tab already showing the portal changes only the
// part after "#": load the page again so the link is handled from the start.
addEventListener("hashchange", () => { if (/^#\/(reset|verify)\//.test(location.hash)) location.reload(); });

// Links from emails (confirm your email, choose a password) open in the
// portal of the account they belong to, signed out. Returns true if the page
// was one of them.
export function emailLinkPage(portal, context) {
  const reset = location.hash.match(/^#\/reset\/([^/?#]+)(?:\?context=(retail))?$/);
  const verify = location.hash.match(/^#\/verify\/([^/?#]+)$/);
  if (!reset && !verify) return false;
  const main = $("#main");
  const side = $("#sidenav");
  if (side) render(side, "");
  // Going to another page loads it; staying on this page (only the "#" part
  // changes) needs a reload so it starts again signed in.
  const openFresh = (to) => {
    const u = new URL(to, location.href);
    // Only a change after "#" stays on the same document and needs the reload.
    const hashOnly = u.pathname === location.pathname && u.search === location.search && u.hash !== "";
    location.replace(u.href);
    if (hashOnly) location.reload();
  };
  const go = (u) => openFresh(homePortal(u) === "/account" ? "/account#/tickets" : homePortal(u));
  if (reset) {
    const token = reset[1];
    const retailReturn = reset[2] === "retail";
    // Event team, tills and the back office each open their own page after the password is set.
    const here = location.pathname.replace(/\/+$/, "");
    const toolPage = ["/scan", "/pos"].includes(here) ? here : "";
    const intro = here === "/admin" ? "Use at least 14 characters. You'll also enter a one-time code sent to your work email."
      : here === "/scan" ? "Use at least 14 characters. You'll use this password to open your event tools at ticketroom.co.za/scan."
      : "Use at least 14 characters.";
    render(main, html`<div class="page-head"><div><h1>Choose your password</h1><p class="muted">${intro}</p></div></div>
      <div class="card"><form class="stack" id="rs"><div class="field"><label for="np">New password</label><input id="np" name="password" type="password" minlength="14" required autocomplete="new-password"><span class="hint">At least 14 characters.</span></div>
      <div class="field"><label for="np2">Confirm new password</label><input id="np2" name="passwordConfirm" type="password" minlength="14" required autocomplete="new-password"></div><button class="btn btn-primary">Save password</button></form></div>`);
    onSubmit($("#rs"), async (v) => {
      matchPasswords(v, "password", "passwordConfirm");
      const r = await post("/api/auth/password/reset", { token, password: v.password, ...(retailReturn ? { context: "retail" } : {}) });
      toast(r.signedIn ? "Password saved. You're signed in." : (r.staff ? "Password saved. Sign in and enter the code sent to your staff email." : (r.needsEmailOtp ? "Password saved. Sign in and enter the code sent to your email." : "Password saved.")), "good");
      meCache = undefined;
      if (r.context === "retail") openFresh("/retail#apply");
      else if (toolPage) openFresh(toolPage);
      else go({ account_type: r.accountType });
    });
  } else {
    (async () => {
      render(main, spinner());
      try {
        const r = await post("/api/auth/verify-email", { token: verify[1] });
        meCache = undefined;
        const retailReturn = r.context === "retail";
        const home = retailReturn ? "/retail#apply" : homePortal({ account_type: r.accountType });
        render(main, html`<section class="welcome card"><span class="tk-label">Email confirmed</span><h1>Welcome to TicketRoom${r.firstName ? `, ${r.firstName}` : ""}</h1>
          <p class="lead">Your account is ready.${r.tickets ? ` ${r.tickets} ticket${r.tickets === 1 ? " you bought as a guest is" : "s you bought as a guest are"} now in your account.` : ""}</p>
          <div class="row"><a class="btn btn-primary" href="${home === "/account" ? "/account#/tickets" : home}" data-go>${retailReturn ? "Continue retail application" : r.accountType === "organiser" ? "Open my organiser portal" : "Go to my tickets"}</a><a class="btn btn-ghost" href="/">Browse events</a></div></section>`);
        $("[data-go]").addEventListener("click", (e) => { e.preventDefault(); openFresh(e.currentTarget.getAttribute("href")); });
      } catch (err) {
        render(main, html`<section class="welcome card"><span class="tk-label">Confirm your email</span><h1>This link has expired</h1>
          <p class="lead">${err.message} Sign in with your email and password and we'll send you a fresh link straight away.</p>
          <div class="row"><button class="btn btn-primary" data-in>Sign in</button></div></section>`);
        $("[data-in]").addEventListener("click", () => authDialog("signin", { portal, context,
          onDone: context === "retail" ? () => openFresh("/retail#apply") : undefined }));
      }
    })();
  }
  pageReady();
  return true;
}

// ---------- tiny hash router for portals ----------
export function router(routes, fallback) {
  let shown = null; // the section on screen now
  let turn = 0; // only the latest tap gets to draw
  const go = async () => {
    // Signed out or switched in another tab: this page stays on its notice.
    if (sessionGone) return;
    // A window left open belongs to the page being left.
    document.querySelectorAll("dialog[open]").forEach((d) => { d.dataset.left = "1"; d.close(); });
    const path = location.hash.replace(/^#/, "") || "/";
    const mine = ++turn;
    const main = $("#main");
    const moving = shown !== null && shown !== path;
    // Tabs inside one item (an event's Tickets, Orders, Check-ins) keep their place.
    const section = (x) => x.split("/").slice(0, 3).join("/");
    const toTop = moving && section(shown) !== section(path);
    // While the next section loads, the page keeps its height and fades a
    // little, instead of collapsing to a spinner and growing again.
    if (moving && main) { main.style.minHeight = `${main.offsetHeight}px`; main.setAttribute("aria-busy", "true"); }
    const settle = () => {
      if (mine !== turn || !main) return;
      main.style.minHeight = "";
      main.removeAttribute("aria-busy");
      // A new section always starts at its top, in one step.
      if (toTop) window.scrollTo({ top: 0, left: 0, behavior: "instant" });
      shown = path;
    };
    for (const [pattern, fn] of routes) {
      const keys = [];
      const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return "([^/]+)"; }) + "$");
      const m = path.match(re);
      if (m) {
        const params = Object.fromEntries(keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
        try { await fn(params); } catch (err) { console.error(err); toast(err.message || "Something went wrong.", "bad"); }
        if (mine !== turn) return; // a later tap took over
        settle();
        document.querySelectorAll(".sidenav a").forEach((a) => {
          const target = a.getAttribute("href").replace(/^#/, "");
          a.toggleAttribute("aria-current", target === "/" ? path === "/" : path === target || path.startsWith(target + "/"));
          if (a.hasAttribute("aria-current")) a.setAttribute("aria-current", "page");
        });
        syncTabBar(path);
        // A new section comes in with a short fade (none with reduced motion, see tr.css).
        if (toTop && main) { main.classList.remove("view-in"); void main.offsetWidth; main.classList.add("view-in"); }
        // A portal's home page that has no link of its own ("/" in the customer portal) is its first section.
        if (path === "/" && !document.querySelector('.sidenav a[aria-current="page"]')) document.querySelector('.sidenav a[href^="#/"]')?.setAttribute("aria-current", "page");
        // On a phone the menu is a sideways strip: keep the current page in view.
        const cur = document.querySelector('.sidenav a[aria-current="page"]');
        if (cur && cur.parentElement.scrollWidth > cur.parentElement.clientWidth) {
          const nav = cur.parentElement;
          nav.scrollTo({ left: Math.max(0, cur.offsetLeft - (nav.clientWidth - cur.offsetWidth) / 2), behavior: "smooth" });
        }
        $("#main")?.focus({ preventScroll: true });
        return;
      }
    }
    settle();
    fallback?.();
  };
  window.addEventListener("hashchange", go);
  go();
  return go;
}

// ---------- Refresh (admin and organiser portals) ----------
// A Refresh button beside every page title. It draws the page again from the
// server, in place: the scroll position stays, and so do filters and searches
// (they live in the address or in this tab's storage). Pages that draw their
// title again (a filter, a save) get the button back at once, before the
// screen is painted. Text typed into a form and not saved is never thrown
// away without asking.
export function refreshButtons(go) {
  const main = $("#main");
  if (!main) return;
  let busy = false, dirty = false;
  const label = "Refresh";
  const add = () => {
    const head = main.querySelector(".page-head");
    if (!head || head.querySelector("[data-page-refresh]")) return;
    dirty = false; // a page drawn again starts clean
    let row = head.querySelector(":scope > .row");
    if (!row) { row = document.createElement("div"); row.className = "row"; head.append(row); }
    row.insertAdjacentHTML("afterbegin", `<button type="button" class="btn btn-ghost btn-sm btn-refresh" data-page-refresh title="Refresh this page" aria-label="Refresh this page">${svgIcon("refresh", 16)[RAW]}<span class="btn-refresh-text">${label}</span></button>`);
  };
  new MutationObserver(add).observe(main, { childList: true, subtree: true });
  add();
  const typing = (el) => el.matches?.("textarea, input:not([type]), input[type=text], input[type=email], input[type=tel], input[type=url], input[type=number], input[type=date], input[type=time], input[type=datetime-local], [contenteditable]") && el.closest("form");
  main.addEventListener("input", (e) => { if (typing(e.target)) dirty = true; });
  main.addEventListener("submit", () => { dirty = false; });
  main.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-page-refresh]");
    if (!b || busy) return;
    if (dirty && !(await confirmDialog("Refresh this page?", "What you typed and did not save will be lost.", { confirm: "Refresh" }))) return;
    busy = true;
    b.classList.add("is-busy"); b.setAttribute("aria-disabled", "true");
    const y = window.scrollY;
    main.style.minHeight = `${main.offsetHeight}px`; // no collapse while the page loads again
    main.setAttribute("aria-busy", "true");
    try {
      await go();
      window.scrollTo({ top: Math.min(y, document.documentElement.scrollHeight - innerHeight), left: 0, behavior: "instant" });
      toast("Up to date.", "good");
    } finally {
      busy = false; dirty = false;
      main.style.minHeight = ""; main.removeAttribute("aria-busy");
      const nb = main.querySelector("[data-page-refresh]");
      nb?.classList.remove("is-busy"); nb?.removeAttribute("aria-disabled");
    }
  });
}

// ---------- single-series bar chart (SVG, native hover tooltips) ----------
export function barChart(data, { height = 180, label = (d) => d.label, value = (d) => d.value, fmt = (v) => String(v), title = "Chart", tickEvery = 1 } = {}) {
  const W = 720, H = height, padL = 44, padB = 26, padT = 10;
  const max = Math.max(1, ...data.map(value));
  const nice = Math.pow(10, Math.floor(Math.log10(max)));
  const top = Math.ceil(max / nice) * nice;
  const bw = (W - padL) / Math.max(1, data.length);
  const gap = Math.min(6, bw * 0.25);
  const y = (v) => padT + (H - padT - padB) * (1 - v / top);
  const grid = [0, 0.5, 1].map((f) => { const v = top * f; return `<line class="grid" x1="${padL}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${padL - 6}" y="${y(v) + 4}" text-anchor="end">${esc(fmt(v))}</text>`; }).join("");
  const bars = data.map((d, i) => {
    const v = value(d), x = padL + i * bw + gap / 2, h = Math.max(0, H - padB - y(v)), w = Math.max(1, bw - gap);
    const r = Math.min(4, w / 2, h);
    const yTop = H - padB - h;
    const path = h > 0 ? `M${x},${H - padB} V${yTop + r} Q${x},${yTop} ${x + r},${yTop} H${x + w - r} Q${x + w},${yTop} ${x + w},${yTop + r} V${H - padB} Z` : "";
    const tick = i % tickEvery === 0 ? `<text class="axis" x="${x + w / 2}" y="${H - 8}" text-anchor="middle">${esc(label(d))}</text>` : "";
    return `<g><rect x="${padL + i * bw}" y="${padT}" width="${bw}" height="${H - padT - padB}" fill="transparent"><title>${esc(label(d))}: ${esc(fmt(v))}</title></rect>${path ? `<path class="bar" d="${path}"><title>${esc(label(d))}: ${esc(fmt(v))}</title></path>` : ""}${tick}</g>`;
  }).join("");
  return raw(`<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">${grid}${bars}</svg>`);
}

// Width of meters is set via CSSOM (allowed under CSP), not style attributes.
// A ranked list with a bar for each row (where visitors came from, top pages).
// Bars are drawn by paintMeters().
export function rankList(items, { label = (x) => x.label, value = (x) => x.value, fmt = (v) => Number(v).toLocaleString("en-ZA"), none = "Nothing yet." } = {}) {
  if (!items.length) return html`<p class="muted small mb-0">${none}</p>`;
  const top = Math.max(1, ...items.map(value));
  return html`<ol class="rank-list">${items.map((x) => html`<li><div class="rank-row"><span class="rank-label">${label(x)}</span><strong class="rank-n">${fmt(value(x))}</strong></div><div class="meter"><i data-pct="${(value(x) / top) * 100}"></i></div></li>`)}</ol>`;
}
// Visitors from event page to ticket page to orders, each with its share of the first.
export function funnel(steps) {
  const first = Math.max(1, steps[0]?.n || 0);
  return html`<ol class="funnel">${steps.map((st, i) => html`<li><div class="funnel-n">${Number(st.n).toLocaleString("en-ZA")}</div><div class="funnel-l">${st.label}</div><div class="meter amber"><i data-pct="${Math.min(100, (st.n / first) * 100)}"></i></div><div class="tiny muted">${i ? `${Math.round((st.n / first) * 1000) / 10}% of visitors` : "everyone who opened the event"}</div></li>`)}</ol>`;
}
export function paintMeters(root = document) {
  $$(".meter > i[data-pct]", root).forEach((i) => { i.style.width = `${Math.max(0, Math.min(100, Number(i.dataset.pct)))}%`; });
}

// ---------- QR code downloads (organiser event QR, admin QR maker) ----------
// `svg` comes from our own API (squares only). PNG is drawn on a canvas at
// print size, with an optional caption under the code.
const fileSafe = (s) => String(s || "qr-code").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "qr-code";
function saveBlob(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
export async function qrPng(svg, { size = 1024, caption = "", background = "#FFFFFF", ink = "#0B1A33" } = {}) {
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  await new Promise((ok, fail) => { img.onload = ok; img.onerror = () => fail(new Error("Could not draw the QR code.")); img.src = url; });
  const pad = caption ? Math.round(size * 0.16) : 0;
  const c = document.createElement("canvas");
  c.width = size; c.height = size + pad;
  const g = c.getContext("2d");
  g.fillStyle = background; g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingEnabled = false;
  g.drawImage(img, 0, 0, size, size);
  URL.revokeObjectURL(url);
  if (caption) {
    g.fillStyle = ink; g.textAlign = "center"; g.textBaseline = "middle";
    let fs = Math.round(size * 0.06);
    do { g.font = `700 ${fs}px Inter, "Segoe UI", Arial, sans-serif`; fs -= 2; } while (g.measureText(caption).width > size * 0.9 && fs > 12);
    g.fillText(caption, size / 2, size + pad / 2 - size * 0.02);
  }
  return new Promise((ok) => c.toBlob(ok, "image/png"));
}
// A ticket as a picture for the phone's gallery, in TicketRoom's ticket
// design: logo, navy header with the event, the details, the QR code in a
// frame, a tear line, the ticket code, and the tagline underneath. A test
// ticket (t.test) carries an amber TEST TICKET band, like the one on screen.
export async function ticketPng(svg, t) {
  const load = (src) => new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => fail(new Error("Could not draw the ticket.")); i.src = src; });
  const qrUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  const [qr, mark] = await Promise.all([load(qrUrl), load("/assets/logo-mark-dark.svg")]);
  URL.revokeObjectURL(qrUrl);
  const C = { bg: "#EEF2F9", navy: "#0B1D3F", amber: "#F2A93B", ink: "#0E1A30", muted: "#5E6C84", line: "#E2E7F0", soft: "#C9D5EA", dash: "#C3CDE0" };
  const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
  const W = 1200, X = 100, CW = 1000, MID = W / 2;
  const font = (g, w, px) => { g.font = `${w} ${px}px ${SANS}`; };
  const spaced = (g, text, y, sp) => {
    const chars = [...text]; const total = chars.reduce((n, ch) => n + g.measureText(ch).width, 0) + sp * (chars.length - 1);
    let x = MID - total / 2; g.textAlign = "left";
    for (const ch of chars) { g.fillText(ch, x, y); x += g.measureText(ch).width + sp; }
    g.textAlign = "center";
  };
  const wrap = (g, text, max, lines) => {
    const out = []; let cur = "";
    for (const w of String(text).split(/\s+/)) { const next = cur ? `${cur} ${w}` : w; if (g.measureText(next).width <= max || !cur) cur = next; else { out.push(cur); cur = w; } }
    if (cur) out.push(cur);
    if (out.length > lines) { out.length = lines; let last = out[lines - 1]; while (g.measureText(`${last}…`).width > max && last.length > 1) last = last.slice(0, -1); out[lines - 1] = `${last.trimEnd()}…`; }
    return out;
  };
  const fit = (g, text, weight, px, max) => { do { font(g, weight, px); px -= 2; } while (g.measureText(text).width > max && px > 18); };
  const rrect = (g, x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };

  // Lay out once to learn the height, then draw.
  const paint = (g, draw) => {
    g.textAlign = "center"; g.textBaseline = "alphabetic";
    if (draw) { g.fillStyle = C.bg; g.fillRect(0, 0, W, g.canvas.height); }
    // Logo
    font(g, 800, 76);
    const wT = g.measureText("TICKET").width, wR = g.measureText("ROOM").width, mW = 112, mH = 84, gap = 18;
    const lx = MID - (mW + gap + wT + wR) / 2;
    if (draw) {
      g.drawImage(mark, lx, 78, mW, mH); g.textAlign = "left";
      g.fillStyle = C.navy; g.fillText("TICKET", lx + mW + gap, 148); g.fillStyle = C.amber; g.fillText("ROOM", lx + mW + gap + wT, 148); g.textAlign = "center";
    }
    // Header: card and navy band first, then the words on top.
    const top = 230;
    font(g, 800, 68); let lines = wrap(g, t.title, CW - 120, 2); if (lines.length > 1) { font(g, 800, 58); lines = wrap(g, t.title, CW - 120, 2); }
    const lh = lines.length > 1 ? 68 : 0;
    const headH = 92 + 92 + lh + 60 + 50 + 66;
    if (draw) {
      g.save(); g.shadowColor = "rgba(11,29,63,.14)"; g.shadowBlur = 50; g.shadowOffsetY = 16; g.fillStyle = "#fff"; rrect(g, X, top, CW, g.canvas.height - top - 200, 44); g.fill(); g.restore();
      g.save(); rrect(g, X, top, CW, g.canvas.height - top - 200, 44); g.clip(); g.fillStyle = C.navy; g.fillRect(X, top, CW, headH); g.restore();
    }
    let y = top + 92;
    font(g, 800, 30); if (draw) { g.fillStyle = C.amber; spaced(g, t.label || "TICKETROOM TICKET", y, 12); }
    y += 92; font(g, 800, lines.length > 1 ? 58 : 68);
    if (draw) { g.fillStyle = "#fff"; lines.forEach((l, i) => g.fillText(l, MID, y + i * 68)); }
    y += lh + 60;
    fit(g, t.when, 700, 36, CW - 120); if (draw) { g.fillStyle = C.soft; g.fillText(t.when, MID, y); }
    y += 50; fit(g, t.place, 700, 36, CW - 120); if (draw) g.fillText(t.place, MID, y);
    y = top + headH;
    // Test tickets (and tickets of a test event): an amber band straight under the header.
    if (t.test || t.testEvent) {
      if (draw) { g.fillStyle = C.amber; g.fillRect(X, y, CW, 96); font(g, 800, 38); g.fillStyle = C.navy; g.fillText(t.test ? "TEST TICKET · not valid for entry" : "TEST EVENT · not a real event", MID, y + 62); }
      y += 96;
    }
    // Details
    y += 84;
    for (const [k, v] of t.rows || [["Ticket", t.type], ["Holder", t.holder], ["Order", t.order]]) {
      if (draw) {
        font(g, 700, 36); g.textAlign = "left"; g.fillStyle = C.muted; g.fillText(k, X + 80, y);
        fit(g, v, 800, 38, CW - 360); g.textAlign = "right"; g.fillStyle = C.ink; g.fillText(v, X + CW - 80, y); g.textAlign = "center";
      }
      y += 62;
    }
    // QR
    y += 18; const box = 460;
    if (draw) {
      g.fillStyle = "#fff"; rrect(g, MID - box / 2, y, box, box, 34); g.fill(); g.lineWidth = 4; g.strokeStyle = C.line; g.stroke();
      g.imageSmoothingEnabled = false; g.drawImage(qr, MID - 190, y + 40, 380, 380); g.imageSmoothingEnabled = true;
    }
    y += box + 50; font(g, 700, 30); if (draw) { g.fillStyle = C.muted; g.fillText(t.test ? "Test ticket: the gate refuses it" : "Scan at the entrance", MID, y); }
    // Tear line with notches
    y += 46;
    if (draw) {
      g.setLineDash([22, 16]); g.lineWidth = 4; g.strokeStyle = C.dash; g.beginPath(); g.moveTo(X + 64, y); g.lineTo(X + CW - 64, y); g.stroke(); g.setLineDash([]);
      for (const cx of [X, X + CW]) { g.beginPath(); g.arc(cx, y, 36, 0, Math.PI * 2); g.fillStyle = C.bg; g.fill(); g.lineWidth = 3; g.strokeStyle = C.line; g.stroke(); }
    }
    // Code
    y += 100; font(g, 800, 30); if (draw) { g.fillStyle = C.muted; spaced(g, t.codeLabel || "TICKET CODE", y, 12); }
    y += 108; font(g, 900, 96); let sp = 22; while (sp > 4 && [...t.code].reduce((n, ch) => n + g.measureText(ch).width, 0) + sp * (t.code.length - 1) > CW - 100) sp -= 2;
    if (draw) { g.fillStyle = C.navy; spaced(g, t.code, y, sp); }
    y += 76; const note = t.note || "Present this ticket at the entrance. Do not share the code publicly.";
    fit(g, note, 700, 30, CW - 100); if (draw) { g.fillStyle = C.muted; g.fillText(note, MID, y); }
    y += 84;
    // Tagline
    y += 110; font(g, 800, 34); if (draw) { g.fillStyle = C.navy; g.fillText("Your event. Your ticket.", MID, y); }
    return y + 90;
  };
  const c = document.createElement("canvas"); c.width = W; c.height = 10;
  c.height = paint(c.getContext("2d"), false);
  paint(c.getContext("2d"), true);
  return new Promise((ok) => c.toBlob(ok, "image/png"));
}
export function qrPanel(svg, { name = "qr-code", caption = "", background, ink } = {}) {
  const box = document.createElement("div");
  box.className = "qr-panel";
  const sized = svg.replace("<svg ", '<svg role="img" aria-label="QR code" width="240" height="240" ');
  render(box, html`<div class="qr-preview">${raw(sized)}</div>
    <div class="row"><button class="btn btn-primary btn-sm" data-png>Download PNG</button><button class="btn btn-ghost btn-sm" data-svg>Download SVG</button></div>
    <p class="tiny muted mb-0">PNG for WhatsApp, socials and printing (1024 px${caption ? ", with the caption" : ""}). SVG stays sharp at any size, for designers and large banners.</p>`);
  $("[data-png]", box).addEventListener("click", async () => {
    try { saveBlob(await qrPng(svg, { caption, background, ink }), `${fileSafe(name)}.png`); } catch (err) { toast(err.message, "bad"); }
  });
  $("[data-svg]", box).addEventListener("click", () => saveBlob(new Blob([svg], { type: "image/svg+xml" }), `${fileSafe(name)}.svg`));
  return box;
}

// ---------- sharing and likes ----------
export const INSTAGRAM = "https://www.instagram.com/ticketroom_za/";
export const X_SOCIAL = "https://x.com/ticketroom_za";
export const FACEBOOK_SOCIAL = "https://www.facebook.com/ticketroom.za";
const ICONS = {
  cart: '<path d="M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6"/><circle cx="10" cy="20" r="1.3"/><circle cx="17" cy="20" r="1.3"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M5 21v-1a7 7 0 0 1 14 0v1"/>',
  heart: '<path d="M12 20.5s-7-4.4-9.4-8.6C.9 8.9 2.3 5.3 5.6 4.6c2-.4 3.8.5 4.9 2h3c1.1-1.5 2.9-2.4 4.9-2 3.3.7 4.7 4.3 3 7.3-2.4 4.2-9.4 8.6-9.4 8.6z"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  instagram: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor"/>',
  x: '<path d="M18.9 3h3l-6.6 7.5L23 21h-6.1l-4.8-6.3L6.5 21h-3l7.1-8.1L3 3h6.2l4.3 5.8L18.9 3z"/><path d="M7.2 5l10.7 14h2.3L9.5 5H7.2z" fill="currentColor" stroke="none"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  external: '<path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  arrow: '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
  ticket: '<path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4z"/><path d="M13 6v12" stroke-dasharray="2 2"/>',
  backspace: '<path d="M21 5H9l-6 7 6 7h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1z"/><path d="m12 9 6 6M18 9l-6 6"/>',
  more: '<circle cx="5" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="19" cy="12" r="1.4" fill="currentColor"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M7 12h10"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  tag: '<path d="M12 3H4a1 1 0 0 0-1 1v8l9 9 9-9z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  send: '<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/>',
  up: '<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18z"/>',
  phone: '<path d="M5 4h3.5l2 5-2.5 1.5a11 11 0 0 0 5.5 5.5l1.5-2.5 5 2V19a2 2 0 0 1-2 2A17 17 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
  thumbUp: '<path d="M7 10v11"/><path d="M15 5.9 14 10h5.8a2 2 0 0 1 1.9 2.6l-2.3 8a2 2 0 0 1-1.9 1.4H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.8a2 2 0 0 0 1.8-1.1L12 2a3.1 3.1 0 0 1 3 3.9z"/>',
  thumbDown: '<path d="M17 14V3"/><path d="M9 18.1 10 14H4.2a2 2 0 0 1-1.9-2.6l2.3-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.8a2 2 0 0 0-1.8 1.1L12 22a3.1 3.1 0 0 1-3-3.9z"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5"/>',
  card: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>',
  download: '<path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/>',
  upload: '<path d="M12 20V9"/><path d="m7 14 5-5 5 5"/><path d="M5 4h14"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  clip: '<path d="m21 11-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l8-8"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
  power: '<path d="M12 3v9"/><path d="M6.4 6.4a8 8 0 1 0 11.2 0"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  facebook: '<path d="M13.5 22v-8h2.7l.4-3h-3.1V9.1c0-.9.3-1.5 1.6-1.5h1.7V4.9c-.3 0-1.4-.1-2.6-.1-2.6 0-4.4 1.6-4.4 4.5V11H7v3h2.8v8h3.7Z" fill="currentColor" stroke="none"/>',
};
export const svgIcon = (name, size = 18) => raw(`<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`);

// Share an event (or any page): the phone's own share sheet where there is
// one (WhatsApp, Instagram, Telegram, SMS…), plus direct buttons.
export function shareBar(url, title, { text = "" } = {}) {
  const box = document.createElement("div");
  box.className = "share-bar";
  const msg = text || `${title} on TicketRoom`;
  const enc = encodeURIComponent;
  const links = [
    ["WhatsApp", `https://wa.me/?text=${enc(`${msg}: ${url}`)}`],
    ["Facebook", `https://www.facebook.com/sharer/sharer.php?u=${enc(url)}`],
    ["X", `https://twitter.com/intent/tweet?text=${enc(msg)}&url=${enc(url)}`],
    ["Email", `mailto:?subject=${enc(title)}&body=${enc(`${msg}\n\n${url}`)}`],
  ];
  render(box, html`<span class="share-label">Share</span>
    ${navigator.share ? html`<button type="button" class="btn btn-ghost btn-sm" data-native>${svgIcon("share", 16)} Share…</button>` : ""}
    ${links.map(([name, href]) => html`<a class="btn btn-ghost btn-sm" href="${href}" target="_blank" rel="noopener" data-share="${name}">${name}</a>`)}
    <button type="button" class="btn btn-ghost btn-sm" data-copy>${svgIcon("link", 16)} Copy link</button>`);
  $("[data-native]", box)?.addEventListener("click", () => navigator.share({ title, text: msg, url }).catch(() => {}));
  $("[data-copy]", box).addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(url); toast("Link copied.", "good"); } catch { toast(url); }
  });
  return box;
}

// Heart button. Signed-out people are asked to sign in first; the like is
// saved to their account ("Saved events" in the customer portal).
export function likeButton(slug, { liked = false, likes = 0 } = {}) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "like-btn";
  const draw = () => {
    b.classList.toggle("on", liked);
    b.setAttribute("aria-pressed", String(liked));
    b.setAttribute("aria-label", liked ? "Remove from saved events" : "Like this event");
    render(b, html`${svgIcon("heart", 20)}<span>${likes ? likes.toLocaleString("en-ZA") : ""}</span><span class="like-word">${liked ? "Saved" : "Like"}</span>`);
  };
  draw();
  b.addEventListener("click", async () => {
    if (!(await me()) && !(await requireUser("Sign in to like events. They're saved to your account so you can find them again."))) return;
    const want = !liked;
    liked = want; likes += want ? 1 : -1; draw();
    try { const r = await post(`/api/public/events/${encodeURIComponent(slug)}/like`, { liked: want }); liked = r.liked; likes = r.likes; draw(); }
    catch (err) { liked = !want; likes += want ? -1 : 1; draw(); toast(err.message, "bad"); }
  });
  return b;
}

// Wallet buttons, drawn here (no images from Apple or Google): black badges
// with the wording each wallet asks for. Apple Wallet is offered on an iPhone,
// iPad or Mac with touch, Google Wallet on Android, both on a computer. They
// show only once TicketRoom's wallet accounts are set up (features from /api/config).
export const WALLET_DEVICE = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) ? "apple"
  : /Android/i.test(navigator.userAgent) ? "google" : "desktop";
const APPLE_BADGE = `<svg viewBox="0 0 150 46" width="150" height="46" aria-hidden="true" focusable="false"><rect width="150" height="46" rx="9" fill="#000"/><rect x=".5" y=".5" width="149" height="45" rx="8.5" fill="none" stroke="#A6A6A6"/>
<g transform="translate(11 9)"><rect width="30" height="28" rx="5" fill="#fff"/><rect x="2.5" y="3" width="25" height="6" rx="1.5" fill="#3D8BFD"/><rect x="2.5" y="7" width="25" height="6" rx="1.5" fill="#34C759"/><rect x="2.5" y="11" width="25" height="6" rx="1.5" fill="#FFB800"/><rect x="2.5" y="15" width="25" height="6" rx="1.5" fill="#FF453A"/><path d="M2.5 18h7.5a5 4 0 0 0 10 0h7.5v6.5a1.5 1.5 0 0 1-1.5 1.5H4a1.5 1.5 0 0 1-1.5-1.5z" fill="#D8D8D8"/></g>
<text x="49" y="20" fill="#fff" font-family="-apple-system, system-ui, 'Segoe UI', Roboto, Arial, sans-serif" font-size="10.5" font-weight="500">Add to</text>
<text x="49" y="35.5" fill="#fff" font-family="-apple-system, system-ui, 'Segoe UI', Roboto, Arial, sans-serif" font-size="16.5" font-weight="600" letter-spacing="-.2">Apple Wallet</text></svg>`;
const GOOGLE_BADGE = `<svg viewBox="0 0 199 46" width="199" height="46" aria-hidden="true" focusable="false"><rect width="199" height="46" rx="23" fill="#1F1F1F"/><rect x=".5" y=".5" width="198" height="45" rx="22.5" fill="none" stroke="#747775"/>
<g transform="translate(15 12)"><rect width="24" height="9" rx="2.5" fill="#EA4335"/><rect y="4" width="24" height="9" rx="2.5" fill="#FBBC04"/><rect y="8" width="24" height="9" rx="2.5" fill="#34A853"/><path d="M0 14.5a2.5 2.5 0 0 1 2.5-2.5h4.2a5.3 5 0 0 0 10.6 0h4.2a2.5 2.5 0 0 1 2.5 2.5v5a2.5 2.5 0 0 1-2.5 2.5h-19A2.5 2.5 0 0 1 0 19.5z" fill="#4285F4"/></g>
<text x="48" y="28.5" fill="#E3E3E3" font-family="Roboto, system-ui, -apple-system, 'Segoe UI', Arial, sans-serif" font-size="14.5" font-weight="500">Add to Google Wallet</text></svg>`;
// apple: the .pkpass address; google: true to offer the Google button (its click is the caller's).
export function walletBadges(f, { apple, google }) {
  const showApple = f.walletApple && apple && WALLET_DEVICE !== "google";
  const showGoogle = f.walletGoogle && google && WALLET_DEVICE !== "apple";
  if (!showApple && !showGoogle) return "";
  return html`<span class="wallet-badges">${showApple ? html`<a class="wallet-badge" href="${apple}" aria-label="Add to Apple Wallet" data-wallet-apple>${raw(APPLE_BADGE)}</a>` : ""}${showGoogle ? html`<button type="button" class="wallet-badge" aria-label="Add to Google Wallet" data-gw>${raw(GOOGLE_BADGE)}</button>` : ""}</span>`;
}

// "Add to calendar": a standard .ics file that iPhone, Android (Google),
// Outlook and Mac calendars all open.
export function calendarFile({ title, starts, ends, place = "", url = "" }) {
  const t = (iso) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const esc = (s) => String(s).replace(/[\;,]/g, (c) => `\\${c}`).replace(/\n/g, "\\n");
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//TicketRoom//Events//EN", "CALSCALE:GREGORIAN", "BEGIN:VEVENT",
    `UID:${t(starts)}-${encodeURIComponent(url || title).slice(0, 60)}@ticketroom.co.za`, `DTSTAMP:${t(new Date().toISOString())}`,
    `DTSTART:${t(starts)}`, `DTEND:${t(ends)}`, `SUMMARY:${esc(title)}`, place ? `LOCATION:${esc(place)}` : "", url ? `URL:${url}` : "",
    url ? `DESCRIPTION:${esc(`Tickets and details: ${url}`)}` : "",
    "BEGIN:VALARM", "TRIGGER:-PT3H", "ACTION:DISPLAY", `DESCRIPTION:${esc(title)} starts in 3 hours`, "END:VALARM",
    "END:VEVENT", "END:VCALENDAR"].filter(Boolean).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  a.download = `${String(title).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 50) || "event"}.ics`;
  document.body.append(a); a.click(); a.remove();
}

// ---------- ticket kinds and age groups (same lists as php/api/lib/domain.php) ----------
// ---- the venue map ------------------------------------------------------
// Blocks of seats placed around the stage on one map: each block has a
// centre (x, y), a turn and a curve (rows bent into arcs facing the stage).
// Map units: a seat is 10 across; the stage sits at the top, centred on x 500.
export const SEAT_STEP = 10;
const VENUE_STAGE = { x: 350, y: 0, w: 300, h: 34 };
// Each seat of a block as a point around the block's centre, before turning.
export function blockGeometry(sec) {
  let cols = 1;
  for (const r of sec.rows) for (const st of r.seats) cols = Math.max(cols, st.p + 1);
  const W = cols * SEAT_STEP, H = sec.rows.length * SEAT_STEP;
  const curve = ((sec.curve || 0) * Math.PI) / 180;
  const pts = [];
  sec.rows.forEach((r, ri) => r.seats.forEach((st) => {
    const cx = (st.p + 0.5) * SEAT_STEP - W / 2, cy = (ri + 0.5) * SEAT_STEP - H / 2;
    if (!curve) { pts.push({ st, row: r.label, x: cx, y: cy }); return; }
    // Rows become arcs around a point in front of the block (towards the stage).
    const R0 = W / curve, R = R0 + (ri + 0.5) * SEAT_STEP, th = (cx / W) * curve;
    pts.push({ st, row: r.label, x: R * Math.sin(th), y: R * Math.cos(th) - R0 - H / 2 });
  }));
  return { W, H, pts };
}
// Blocks not placed yet go under the others, centred, one below the next.
export function venuePlaced(sections) {
  const geo = new Map(sections.map((s) => [s.name, blockGeometry(s)]));
  let y = VENUE_STAGE.y + VENUE_STAGE.h + 30;
  for (const s of sections) if (s.x != null && s.y != null) y = Math.max(y, s.y + geo.get(s.name).H / 2 + 30);
  return sections.map((s) => {
    if (s.x != null && s.y != null) return s;
    const g = geo.get(s.name);
    const out = { ...s, x: 500, y: Math.round(y + g.H / 2), rotation: s.rotation || 0, curve: s.curve || 0 };
    y += g.H + 30;
    return out;
  });
}
const turn = (x, y, deg) => { const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); return [x * c - y * s, x * s + y * c]; };
// The whole venue as SVG. state(sec, seat) gives each seat's look: "open",
// "taken", "sel", "off" (a block not on offer) or "blocked".
export function venueSvg(sections, layout = {}, { state = (sec, st) => (st.s === "open" ? "open" : st.s === "blocked" ? "blocked" : "taken"), selected = null, editing = false, summary = null } = {}) {
  const placed = venuePlaced(sections);
  let x0 = VENUE_STAGE.x, y0 = VENUE_STAGE.y, x1 = VENUE_STAGE.x + VENUE_STAGE.w, y1 = VENUE_STAGE.y + VENUE_STAGE.h;
  const img = layout.imageUrl && layout.imageWidth ? { w: layout.imageWidth, h: layout.imageHeight || layout.imageWidth * 0.75 } : null;
  if (img) { x0 = Math.min(x0, 0); y0 = Math.min(y0, 0); x1 = Math.max(x1, img.w); y1 = Math.max(y1, img.h); }
  const groups = placed.map((sec) => {
    const g = blockGeometry(sec);
    let seats = "";
    for (const p of g.pts) {
      const look = state(sec, p.st);
      if (look === "blocked" && !editing) continue;
      seats += `<rect x="${(p.x - 4).toFixed(1)}" y="${(p.y - 4).toFixed(1)}" width="8" height="8" rx="2" class="vs vs-${look}"${p.st.a ? ' data-a="1"' : ""}/>`;
      const [tx, ty] = turn(p.x, p.y, sec.rotation || 0);
      x0 = Math.min(x0, sec.x + tx - 6); x1 = Math.max(x1, sec.x + tx + 6); y0 = Math.min(y0, sec.y + ty - 6); y1 = Math.max(y1, sec.y + ty + 6);
    }
    const n = (((sec.rotation || 0) % 360) + 360) % 360, flip = n > 90 && n < 270;
    const top = Math.min(...g.pts.map((p) => p.y)) - 8;
    const s = summary ? summary(sec) : "";
    return `<g class="vb${selected === sec.name ? " vb-sel" : ""}" data-block="${esc(sec.name)}" transform="translate(${sec.x} ${sec.y}) rotate(${sec.rotation || 0})" tabindex="0" role="button" aria-label="${esc(sec.name)}${s ? ", " + esc(s) : ""}">`
      + `<rect class="vb-hit" x="${-g.W / 2 - 6}" y="${Math.min(-g.H / 2, top) - 10}" width="${g.W + 12}" height="${g.H + 22 + Math.max(0, -g.H / 2 - top)}" rx="6"/>${seats}`
      + `<text class="vb-label" x="0" y="${top.toFixed(1)}" text-anchor="middle"${flip ? ` transform="rotate(180 0 ${top.toFixed(1)})"` : ""}>${esc(sec.name)}</text></g>`;
  });
  y0 -= 14;
  const pad = 16;
  const vb = `${(x0 - pad).toFixed(0)} ${(y0 - pad).toFixed(0)} ${(x1 - x0 + 2 * pad).toFixed(0)} ${(y1 - y0 + 2 * pad).toFixed(0)}`;
  return raw(`<svg class="venue${editing ? " venue-edit" : ""}" viewBox="${vb}" role="group" aria-label="Venue map" preserveAspectRatio="xMidYMid meet">`
    + (img ? `<image href="${esc(layout.imageUrl)}" x="0" y="0" width="${img.w}" height="${img.h}" preserveAspectRatio="xMidYMid meet" class="venue-plan"/>` : "")
    + `<rect class="venue-stage" x="${VENUE_STAGE.x}" y="${VENUE_STAGE.y}" width="${VENUE_STAGE.w}" height="${VENUE_STAGE.h}" rx="6"/><text class="venue-stage-t" x="500" y="${VENUE_STAGE.y + 22}" text-anchor="middle">STAGE</text>`
    + groups.join("") + `</svg>`);
}
// A seat map (from /seats): the stage, then each section's rows of seats as
// buttons. canPick decides which seats can be tapped; picked are shown as chosen.
export function seatMapHtml(sections, { canPick = () => true, picked = new Set(), showBlocked = false, dim = () => false, stage = true, heading = true } = {}) {
  const gap = html`<span class="seat gap" aria-hidden="true"></span>`;
  return html`${stage ? html`<div class="seatmap-stage">Stage</div>` : ""}${sections.map((sec) => {
    // Every row as wide as the widest: a seat sits at its place in the block
    // (pos), so shorter rows stay centred and a gap stays a gap.
    let lo = Infinity, hi = -Infinity;
    for (const r of sec.rows) for (const st of r.seats) { lo = Math.min(lo, st.p); hi = Math.max(hi, st.p); }
    return html`<section class="seat-sec${dim(sec) ? " seat-sec-off" : ""}" aria-label="${sec.name}">
    ${heading ? html`<h4>${sec.name} <span class="tiny muted">${sec.ticketType && sec.ticketType !== sec.name ? `${sec.ticketType} · ` : ""}${sec.priceCents ? moneyExact(sec.priceCents) : "Free"}</span></h4>` : ""}
    ${sec.rows.map((r) => { let at = lo; const cells = [];
      for (const st of r.seats) {
        while (at < st.p) { cells.push(gap); at++; }
        at = st.p + 1;
        const sel = picked.has(st.id);
        if (st.s === "blocked" && !showBlocked) { cells.push(gap); continue; }
        const state = sel ? " sel" : st.s === "blocked" ? " blocked" : st.s !== "open" ? " taken" : "";
        const name = `${sec.name}, row ${r.label}, seat ${st.n}`;
        const note = st.s === "taken" && !sel ? ", taken" : st.s === "blocked" ? ", not for sale" : "";
        cells.push(html`<button type="button" class="seat${st.a ? " step" : ""}${state}" data-seat="${st.id}" data-short="${r.label}${st.n}" data-full="${name}" aria-label="${name}${note}${st.a ? ", step-free" : ""}" aria-pressed="${sel ? "true" : "false"}" ${raw(canPick(sec, st, sel) ? "" : "disabled")}>${st.n}</button>`);
      }
      while (at <= hi) { cells.push(gap); at++; }
      return html`<div class="seat-row"><span class="seat-rl" aria-hidden="true">${r.label}</span><div class="seat-line">${cells}</div><span class="seat-rl" aria-hidden="true">${r.label}</span></div>`; })}</section>`; })}`;
}
// Extras sold with tickets (lib/extras.php ADDON_KINDS).
export const ADDON_KINDS = { parking: "Parking", park_ride: "Park and ride", bus: "Bus or shuttle", merch: "Merchandise", vip: "VIP upgrade", food: "Food and drink", other: "Extra" };
export const TICKET_KINDS = {
  general: { label: "General admission" }, early_bird: { label: "Early bird" }, vip: { label: "VIP" }, vvip: { label: "VVIP" },
  golden_circle: { label: "Golden circle" }, seated: { label: "Reserved seating" }, standing: { label: "Standing" },
  student: { label: "Student", note: "Bring your student card" }, child: { label: "Child", note: "Proof of age may be checked" },
  pensioner: { label: "Pensioner", note: "Bring your ID" }, couple: { label: "Couple", admits: 2 }, group: { label: "Group", admits: 4 },
  table: { label: "Table / booth", admits: 8 }, day_pass: { label: "Day pass" }, multi_day: { label: "Weekend / multi-day pass" },
  season: { label: "Season pass" }, backstage: { label: "Backstage / meet & greet" }, hospitality: { label: "Hospitality" },
  accessible: { label: "Accessible", note: "A companion may enter with this ticket" }, late_entry: { label: "Late entry" },
};
export const AGE_GROUPS = { all: "All ages", kids: "Kids (under 13)", teens: "Teens (13 to 17)", "18_24": "18 to 24", "25_34": "25 to 34", "35_49": "35 to 49", "50_plus": "50 and over", families: "Families" };
export const ageGroupList = (v) => String(v || "").split(",").filter((k) => AGE_GROUPS[k]);
export const ageGroupText = (v) => ageGroupList(v).map((k) => AGE_GROUPS[k]).join(", ");

// ---------- strips that scroll sideways show there is more ----------
// Menu strips, tabs, chip rows and tables wider than their box: data-more says which edge has
// more (tr.css fades that edge), and the current menu entry is scrolled into
// view so the strip opens where the person is.
const STRIPS = ".sidenav, .tabs, .chips, .cashless-rail, .artist-rail, .feature-rail, .table-wrap";
function scrollCue(el) {
  const max = el.scrollWidth - el.clientWidth;
  if (max > 2 && !el._cueSeen) {
    el._cueSeen = true;
    const cur = el.querySelector('[aria-current="page"], [aria-selected="true"]');
    if (cur) {
      const a = cur.getBoundingClientRect(), b = el.getBoundingClientRect();
      if (a.right > b.right - 24 || a.left < b.left) el.scrollLeft += a.left - b.left - 24;
    }
  }
  const v = max <= 2 ? "" : el.scrollLeft <= 2 ? "right" : el.scrollLeft >= max - 2 ? "left" : "both";
  if ((el.getAttribute("data-more") || "") !== v) { if (v) el.setAttribute("data-more", v); else el.removeAttribute("data-more"); }
  if (!el._cue) { el._cue = true; el.addEventListener("scroll", () => scrollCue(el), { passive: true }); }
}
let cueQueued = false;
function scrollCues() {
  if (cueQueued) return;
  cueQueued = true;
  requestAnimationFrame(() => { cueQueued = false; document.querySelectorAll(STRIPS).forEach(scrollCue); });
}
if (typeof window !== "undefined" && typeof MutationObserver !== "undefined") {
  const startCues = () => { new MutationObserver(scrollCues).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-current", "aria-selected", "hidden"] }); scrollCues(); };
  if (document.body) startCues(); else document.addEventListener("DOMContentLoaded", startCues);
  window.addEventListener("resize", scrollCues);
}

// ---------- tables on a phone ----------
// A table with two or more text columns squeezes names, dates and references
// to a word a line on a phone. Each cell gets its column heading (data-label)
// and tr.css shows each row there as a small card: the first cell on top, then
// one "heading  value" line per cell. Wider screens keep the table. Roles keep
// it a table for screen readers. data-keep-table on a table or its box opts out.
function stackTable(t) {
  const head = t.tHead && t.tHead.rows[0];
  if (!head || !t.parentElement || !t.parentElement.classList.contains("table-wrap") || t.closest("[data-keep-table], .cop-card")) return;
  const cells = [...head.cells];
  // Three or more columns with two of text, or four or more of any kind.
  if (cells.length < 3 || (cells.length < 4 && cells.filter((c) => !c.classList.contains("num")).length < 2)) return;
  const labels = cells.map((c) => c.textContent.replace(/\s+/g, " ").trim());
  if (!t.classList.contains("tbl-stack")) {
    t.classList.add("tbl-stack");
    t.setAttribute("role", "table");
    t.tHead.setAttribute("role", "rowgroup"); head.setAttribute("role", "row");
    cells.forEach((c) => c.setAttribute("role", "columnheader"));
  }
  for (const body of t.tBodies) {
    if (!body.hasAttribute("role")) body.setAttribute("role", "rowgroup");
    for (const tr of body.rows) {
      if (tr.hasAttribute("role")) continue;
      tr.setAttribute("role", "row");
      [...tr.cells].forEach((td, i) => {
        td.setAttribute("role", "cell");
        if (!td.hasAttribute("data-label")) td.setAttribute("data-label", td.colSpan > 1 ? "" : labels[i] || "");
        // Long text (details, reasons, lists) gets the card's full width, under its heading.
        if (i > 0 && td.textContent.replace(/\s+/g, " ").trim().length > 48) td.classList.add("tbl-long");
      });
    }
  }
}
// Every table in a box: a cell with words in it asks for room for about two
// lines of its text (--fit, used by tr.css as its least width), so a crowded
// table on an iPad or laptop scrolls sideways in its box instead of squeezing
// names and dates to a word a line.
function fitTable(t) {
  if (!t.tHead || !t.parentElement || !t.parentElement.classList.contains("table-wrap")) return;
  for (const body of t.tBodies) for (const tr of body.rows) {
    if (tr._fit) continue;
    tr._fit = true;
    for (const td of tr.cells) {
      if (td.classList.contains("num")) continue;
      const words = [];
      const walk = document.createTreeWalker(td, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) words.push(...n.nodeValue.split(/\s+/).filter(Boolean));
      if (!words.length) continue;
      // A short name on two lines, a longer one on three, long notes about 16
      // letters a line, and never narrower than the longest word or code (a
      // reference never breaks at its hyphens). +4 covers the cell's padding.
      const longest = Math.min(Math.max(...words.map((w) => w.length)), 26);
      if (words.length === 1 && longest < 7) continue;
      const perLine = Math.max(Math.min(Math.ceil(words.join(" ").length / (words.length >= 5 ? 3 : 2)), 16), longest) + 1;
      td.style.setProperty("--fit", `${perLine + 4}ch`);
    }
  }
}
function stackTables(records) {
  const seen = new Set();
  for (const r of records) for (const n of r.addedNodes) {
    if (n.nodeType !== 1) continue;
    const up = n.closest("table"); // the table itself, or the one a new row went into
    if (up) seen.add(up);
    for (const t of n.getElementsByTagName("table")) seen.add(t);
  }
  seen.forEach((t) => { fitTable(t); stackTable(t); });
}
if (typeof window !== "undefined" && typeof MutationObserver !== "undefined") {
  const startStack = () => { new MutationObserver(stackTables).observe(document.body, { childList: true, subtree: true }); document.querySelectorAll(".table-wrap > table").forEach((t) => { fitTable(t); stackTable(t); }); };
  if (document.body) startStack(); else document.addEventListener("DOMContentLoaded", startStack);
}

// ---------- the app on a phone ----------
// Portal pages keep their side menu on a computer. On a phone the menu is a
// bar of tabs at the bottom of the screen with the most used sections, then
// "More" ("Account" for customers) opening the whole menu as a bottom sheet.
// The bar is drawn from the side menu, so counts and switched-off features
// follow it.
const TABS = {
  customer: { tabs: [["#/tickets", "My tickets"], ["#/workplace", "Workplace"], ["#/orders", "Orders"], ["#/transfers", "Transfers"]], more: ["Account", "user"], title: "Your account", home: "/tickets" },
  organiser: { tabs: [["#/", "Dashboard"], ["#/events", "Events"], ["/scan", "Scanner"], ["#/finance", "Finance"], ["#/team", "Team"]], more: ["More", "more"], title: "Menu" },
  admin: { tabs: [["#/", "Overview"], ["#/lookup", "Orders"], ["#/organisers", "Organisers"], ["#/events", "Events"], ["#/support", "Support"]], more: ["More", "more"], title: "Menu" },
};
let tabPortal = null;
const shownLink = (a) => !!a && !a.hidden && getComputedStyle(a).display !== "none";
const copyIcon = (from, to) => { const v = getComputedStyle(from).getPropertyValue("--ico"); if (v) to.style.setProperty("--ico", v); };
function tabBar(portal) {
  tabPortal = portal;
  if (!$(".tabbar")) {
    const bar = document.createElement("nav");
    bar.className = "tabbar";
    bar.setAttribute("aria-label", "Sections");
    document.body.append(bar);
    document.body.classList.add("has-tabbar");
    new MutationObserver(drawTabBar).observe($("#sidenav"), { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["hidden", "data-no-tab"] });
    features().then(drawTabBar);
  }
  drawTabBar();
}
function drawTabBar() {
  const bar = $(".tabbar"), side = $("#sidenav"), cfg = TABS[tabPortal];
  if (!bar || !side || !cfg) return;
  const tabs = cfg.tabs.map(([href, label]) => [side.querySelector(`a[href="${href}"]`), href, label]).filter(([a]) => shownLink(a) && !a.hasAttribute("data-no-tab")).slice(0, 4);
  // Something waiting in a section that has no tab of its own: a dot on More.
  const elsewhere = $$(".count", side).some((c) => shownLink(c.closest("a")) && !tabs.some(([a]) => a.contains(c)));
  // Drawn again only when a tab, a count or the dot changed, so the bar does not blink.
  const sig = JSON.stringify([tabPortal, tabs.map(([a, href, label]) => [href, label, a.querySelector(".count")?.textContent.trim() || "", getComputedStyle(a).getPropertyValue("--ico")]), elsewhere]);
  if (bar.dataset.sig === sig) { syncTabBar(); return; }
  bar.dataset.sig = sig;
  render(bar, html`${tabs.map(([a, href, label]) => { const n = a.querySelector(".count")?.textContent.trim(); return html`<a href="${href}"><span class="tab-ico" aria-hidden="true"></span><span class="tab-label">${label}</span>${n ? html`<span class="tab-badge">${n}</span>` : ""}</a>`; })}
    <button type="button" class="tab-more" data-tab-more aria-haspopup="dialog">${svgIcon(cfg.more[1], 22)}<span class="tab-label">${cfg.more[0]}</span>${elsewhere ? html`<span class="tab-dot"><span class="sr-only">, something needs you</span></span>` : ""}</button>`);
  $$("a", bar).forEach((t, i) => copyIcon(tabs[i][0], t));
  $("[data-tab-more]", bar).addEventListener("click", menuSheet);
  syncTabBar();
}
function syncTabBar(path = location.hash.replace(/^#/, "") || "/") {
  const bar = $(".tabbar");
  if (!bar) return;
  const home = TABS[tabPortal]?.home;
  let any = false;
  for (const a of $$("a", bar)) {
    const t = a.getAttribute("href").replace(/^#/, "");
    const on = t === "/" ? path === "/" : path === t || path.startsWith(t + "/") || (path === "/" && t === home);
    if (on) { a.setAttribute("aria-current", "page"); any = true; } else a.removeAttribute("aria-current");
  }
  $("[data-tab-more]", bar)?.classList.toggle("on", !any);
}
function menuSheet() {
  const side = $("#sidenav"), cfg = TABS[tabPortal];
  const d = dialog(cfg.title, html`<nav class="sheet-nav" aria-label="All sections"></nav>
    <div class="sheet-foot"><a href="/">TicketRoom website</a><a href="/help" target="_blank" rel="noopener">Help centre</a><button type="button" class="btn btn-ghost btn-block" data-sheet-out>Sign out</button></div>`, { sheet: true });
  const nav = $(".sheet-nav", d);
  for (const el of side.children) {
    if (el.classList.contains("nav-find")) continue;
    const c = el.cloneNode(true);
    c.removeAttribute("id");
    nav.append(c);
    if (el.matches("a")) copyIcon(el, c);
    // The organisation picker works from the sheet too.
    const sel = $("select", el), copy = $("select", c);
    if (sel && copy) { copy.removeAttribute("id"); copy.value = sel.value; copy.addEventListener("change", () => { sel.value = copy.value; sel.dispatchEvent(new Event("change")); }); }
  }
  nav.addEventListener("click", (e) => { if (e.target.closest("a")) d.close(); });
  $("[data-sheet-out]", d).before(themeButton("sheet-theme"));
  $("[data-sheet-out]", d).addEventListener("click", async () => { await signOut(); location.href = "/"; });
}

// ---------- add to the home screen ----------
// Customers and the event team get one quiet offer to add TicketRoom to the
// home screen. Not now (or adding it) is remembered on this phone.
const INSTALL_KEY = "tr_install_seen";
let installEvent = null;
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvent = e; dispatchEvent(new Event("tr:installable")); });
}
export function installPrompt() {
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  let seen = true;
  try { seen = !!localStorage.getItem(INSTALL_KEY); } catch { /* storage blocked: never ask */ }
  if (standalone || seen) return;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) && !/crios|fxios/i.test(navigator.userAgent);
  const show = () => {
    if ($(".install-card") || sessionGone) return;
    // Never over a payment someone is about to approve; it can come later.
    if (/^#\/(pos-pay|door-pay)\//.test(location.hash)) return;
    try { if (localStorage.getItem(INSTALL_KEY)) return; localStorage.setItem(INSTALL_KEY, String(Date.now())); } catch { return; }
    const card = document.createElement("aside");
    card.className = "install-card";
    card.setAttribute("aria-label", "Add TicketRoom to your home screen");
    render(card, html`<img src="/assets/app/icon-192.png" alt="" width="44" height="44"><div class="install-text"><strong>Add TicketRoom to your home screen</strong>
      <span>${ios ? "Tap Share, then Add to Home Screen. Your tickets open even with poor signal." : "It opens like an app, and your tickets open even with poor signal."}</span></div>
      <div class="install-actions">${ios ? "" : html`<button type="button" class="btn btn-primary btn-sm" data-install>Add</button>`}<button type="button" class="btn btn-ghost btn-sm" data-install-no>Not now</button></div>`);
    document.body.append(card);
    const offPayment = () => { if (/^#\/(pos-pay|door-pay)\//.test(location.hash)) { card.remove(); removeEventListener("hashchange", offPayment); } };
    addEventListener("hashchange", offPayment);
    $("[data-install-no]", card).addEventListener("click", () => card.remove());
    $("[data-install]", card)?.addEventListener("click", async () => {
      card.remove();
      try { await installEvent?.prompt(); } catch { /* the browser said no */ }
      installEvent = null;
    });
  };
  if (installEvent) setTimeout(show, 1200);
  else if (ios) setTimeout(show, 2500);
  else window.addEventListener("tr:installable", () => setTimeout(show, 1200), { once: true });
}

// ---------- pull to refresh ----------
// My tickets and the scanner's counts: pull down from the top to load again.
// Opened from the home screen there is no browser refresh, so every other page
// reloads on a pull, unless the person has typed something that would be lost.
let pull = null;
const standalone = () => navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
const typedSomething = () => [...document.querySelectorAll("main input, main textarea")].some((el) => !["hidden", "checkbox", "radio", "file", "submit", "button"].includes(el.type) && el.value !== el.defaultValue);
const reloadPage = { when: () => !typedSomething(), run: () => new Promise(() => location.reload()) };
export function pullToRefresh(when, run) {
  pull = { when, run };
  ptrSetup();
}
function ptrSetup() {
  if ($(".ptr")) return;
  document.documentElement.classList.add("ptr-on");
  const ind = document.createElement("div");
  ind.className = "ptr";
  ind.setAttribute("aria-hidden", "true");
  render(ind, svgIcon("refresh", 20));
  document.body.append(ind);
  const READY = 120;
  let y0 = null, dy = 0, busy = false, act = null;
  const place = (d) => { ind.style.transform = d ? `translate(-50%, ${Math.min(d * 0.5, 72)}px) rotate(${Math.round(d * 1.5)}deg)` : ""; };
  window.addEventListener("touchstart", (e) => {
    y0 = null;
    if (busy || e.touches.length !== 1 || window.scrollY > 0 || $("dialog[open], .scan-cam:not([hidden]), .nav.open")) return;
    // Not from inside something that scrolls or pans by itself (a menu, a map, a seat plan, a drawing).
    for (let n = e.target; n && n !== document.body; n = n.parentElement) if (n.scrollTop > 0 || n.matches?.("canvas, iframe, .seatmap, .loc-map, .chat-panel, [data-no-ptr]")) return;
    act = pull?.when() ? pull : reloadPage.when() ? reloadPage : null;
    if (!act) return;
    y0 = e.touches[0].clientY; dy = 0;
  }, { passive: true });
  window.addEventListener("touchmove", (e) => {
    if (y0 === null) return;
    dy = Math.max(0, e.touches[0].clientY - y0);
    ind.classList.toggle("pulling", dy > 8);
    ind.classList.toggle("ready", dy > READY);
    place(dy);
  }, { passive: true });
  const end = async () => {
    if (y0 === null) return;
    const go = dy > READY;
    y0 = null;
    ind.classList.remove("ready");
    if (!go) { ind.classList.remove("pulling"); place(0); return; }
    busy = true;
    ind.classList.add("busy");
    try { await act.run(); } catch (err) { toast(err.message || "Could not refresh. Try again.", "bad"); }
    busy = false;
    ind.classList.remove("busy", "pulling");
    place(0);
  };
  window.addEventListener("touchend", end, { passive: true });
  window.addEventListener("touchcancel", end, { passive: true });
}

// Cards and sections that start below the fold rise in as they scroll into view.
// Not on touch screens: there a quick swipe outruns it and cards blink in late.
function revealOnScroll() {
  if (navigator.webdriver || !("IntersectionObserver" in window) || matchMedia("(prefers-reduced-motion: reduce)").matches || matchMedia("(hover: none) and (pointer: coarse)").matches) return;
  if (document.querySelector(".shell > #sidenav, .side")) return;
  const io = new IntersectionObserver((entries) => entries.forEach((en) => { if (en.isIntersecting) { en.target.classList.add("rv-in"); io.unobserve(en.target); } }), { rootMargin: "0px 0px -8% 0px" });
  const seen = new WeakSet();
  const scan = () => {
    const fold = window.innerHeight;
    document.querySelectorAll("#main .event-card, #main .card, #main .prop-benefit, #main section > .wrap > h2").forEach((el, i) => {
      if (seen.has(el)) return;
      seen.add(el);
      if (el.closest("dialog, .ticket, form, [data-preview]") || el.getBoundingClientRect().top < fold) return;
      el.classList.add("rv");
      el.style.transitionDelay = `${(i % 4) * 60}ms`;
      io.observe(el);
    });
  };
  const main = document.getElementById("main");
  if (!main) return;
  new MutationObserver(() => requestAnimationFrame(scan)).observe(main, { childList: true, subtree: true });
  scan();
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", revealOnScroll); else revealOnScroll();
if (standalone() && matchMedia("(pointer: coarse)").matches) { if (document.body) ptrSetup(); else document.addEventListener("DOMContentLoaded", ptrSetup); }
