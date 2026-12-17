// Appearance: Auto follows the device (light or dark); Light or Dark chosen on
// this device is kept in this browser only. Applied here, before the page
// paints, so a dark page never flashes white. tr.css reads <html data-theme>.
(() => {
  const root = document.documentElement, mq = matchMedia("(prefers-color-scheme: dark)");
  const valid = (t) => (t === "light" || t === "dark" ? t : "auto");
  let pref = "auto";
  try { pref = valid(localStorage.getItem("tr_theme")); } catch {}
  const apply = () => { root.dataset.theme = pref === "auto" ? (mq.matches ? "dark" : "light") : pref; dispatchEvent(new Event("tr:theme")); };
  apply();
  mq.addEventListener?.("change", () => { if (pref === "auto") apply(); });
  addEventListener("storage", (e) => { if (e.key === "tr_theme") { pref = valid(e.newValue); apply(); } });
  self.__trTheme = {
    get: () => pref,
    set: (t) => { pref = valid(t); try { if (pref === "auto") localStorage.removeItem("tr_theme"); else localStorage.setItem("tr_theme", pref); } catch {} apply(); },
  };
})();
// Page-to-page fades (tr.css @view-transition). A fade cut short by another
// navigation (a redirect after payment, a quick second tap) is not an error.
// A plain script in <head> so it is listening before the new page first shows.
for (const type of ["pageswap", "pagereveal"]) {
  addEventListener(type, (e) => { const t = e.viewTransition; if (t) for (const k of ["ready", "finished", "updateCallbackDone"]) t[k]?.catch?.(() => {}); });
}
// Any such fade the browser drops before this script could listen is ignored too.
addEventListener("unhandledrejection", (e) => {
  const r = e.reason;
  if (r && r.name === "InvalidStateError" && /Transition was aborted|view transition/i.test(String(r.message))) e.preventDefault();
});
// The two small settings requests (the same for everyone) start now, while the
// page's scripts are still loading; core.js takes these answers the first time
// it needs them (appConfig and siteInfo) instead of asking again.
if (!/^\/(scan|sim)(\/|$)/.test(location.pathname)) {
  const early = (u) => fetch(u, { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  self.__trEarly = { config: early("/api/config").then((j) => j || {}), site: early("/api/site") };
}
// Splash: the doors of the room open onto the page (tr.css .trs). The first page
// of a visit gets the full show (about 1.5 seconds). Every later page load shows
// the closed doors and the name at once while the page loads, and opens them as
// soon as the page is ready (html.booting gone, see pageReady in core.js), so a
// half-drawn page is never seen. A tap or key skips it. Not on the gate, till,
// payment, ticket and pass screens, not for reduced motion, and not in automated
// browsers (tests and crawlers) unless a test asks for it.
(() => {
  const root = document.documentElement, t0 = performance.now();
  let flag = null, last = 0;
  try { flag = sessionStorage.getItem("tr_splash"); last = Number(localStorage.getItem("tr_splash_at")) || 0; } catch { return; }
  const testing = flag === "test" || flag === "test-seen";
  if (navigator.webdriver && !testing) return;
  if (/^\/(scan|sim|pos|pay|pass|orders|login-otp|unsubscribe|subscribe|proposal)(\/|$)/.test(location.pathname)) return;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  // The full show once a visit (and not again within 20 minutes in another tab).
  let quick = flag === "seen" || flag === "test-seen" || (flag !== "test" && Date.now() - last < 20 * 60e3);
  try { sessionStorage.setItem("tr_splash", testing ? "test-seen" : "seen"); if (!quick) localStorage.setItem("tr_splash_at", String(Date.now())); } catch { return; }
  root.classList.add("tr-splash");
  const MARK = '<svg class="trs-mark" viewBox="0 0 64 48" aria-hidden="true"><g transform="rotate(-24 32 24)"><path fill="#F2A93B" d="M10 10h30a3 3 0 0 1 3 3v6a4 4 0 0 0 0 8v6a3 3 0 0 1-3 3H10a3 3 0 0 1-3-3v-6a4 4 0 0 0 0-8v-6a3 3 0 0 1 3-3z" transform="translate(-4 -3)"/></g>'
    + '<g transform="rotate(-14 36 26)"><path fill="#FFFFFF" d="M20 12h32a3 3 0 0 1 3 3v6.5a4.5 4.5 0 0 0 0 9V37a3 3 0 0 1-3 3H20a3 3 0 0 1-3-3v-6.5a4.5 4.5 0 0 0 0-9V15a3 3 0 0 1 3-3z"/><path stroke="#0B1D3F" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="3.2 3.6" d="M44 16v20"/></g></svg>';
  const letters = (w) => [...w].map((c) => `<span>${c}</span>`).join("");
  let built = false;
  const build = () => {
    if (built || !document.body) return;
    built = true;
    // A page that took long to start gets the quick doors, not the full show.
    if (performance.now() - t0 > 1500) quick = true;
    const el = document.createElement("div");
    el.className = quick ? "trs quick" : "trs"; el.setAttribute("aria-hidden", "true");
    el.innerHTML = `<div class="trs-stage"><div class="trs-door"><span class="trs-floor"></span><span class="trs-spill"></span><span class="trs-light"></span>${MARK}<span class="trs-leaf l"></span><span class="trs-leaf r"></span><span class="trs-frame"></span></div>`
      + `<div class="trs-word">${letters("TICKET")}<b>${letters("ROOM")}</b></div></div>`;
    el.querySelectorAll(".trs-word span").forEach((s, i) => s.style.setProperty("--i", i));
    document.body.prepend(el);
    let gone = false, shown = quick, ready = !root.classList.contains("booting");
    const out = () => {
      if (gone) return;
      gone = true; root.classList.remove("tr-splash"); el.classList.add("out");
      removeEventListener("keydown", out); watch.disconnect();
      setTimeout(() => el.remove(), 800);
    };
    // Leave once the page is ready (and, the first time, the show has played).
    const maybe = () => { if (ready && shown) out(); };
    const watch = new MutationObserver(() => { if (!root.classList.contains("booting")) { ready = true; maybe(); } });
    watch.observe(root, { attributes: true, attributeFilter: ["class"] });
    el.addEventListener("pointerdown", out);
    addEventListener("keydown", out);
    if (!quick) setTimeout(() => { shown = true; maybe(); }, 1500);
    if (ready) requestAnimationFrame(() => requestAnimationFrame(maybe));
    setTimeout(out, 7000); // never longer than this, whatever happens
  };
  if (document.body) build();
  else {
    const mo = new MutationObserver(() => { if (document.body) { mo.disconnect(); build(); } });
    mo.observe(root, { childList: true });
    document.addEventListener("DOMContentLoaded", () => { mo.disconnect(); build(); }, { once: true });
  }
})();
