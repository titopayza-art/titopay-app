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
