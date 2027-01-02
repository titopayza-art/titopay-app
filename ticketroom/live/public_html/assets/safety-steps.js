// The six event safety steps as numbered circles along a winding path, with the emergency
// numbers underneath, between a TicketRoom header and a copyright line (organiser portal,
// Event safety tips). The steps, icons, numbers and owner come from the server
// (GET /api/public/safety-steps): the same as page 1 of the safety tips PDF.
// Self-contained on purpose (no imports), so any page can use it.
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const icon = (shapes = []) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shapes
  .map((s) => (s[0] === "c" ? `<circle cx="${Number(s[1])}" cy="${Number(s[2])}" r="${Number(s[3])}"/>` : `<path d="${esc(s[1])}"/>`)).join("")}</svg>`;

export function safetySteps(el, data) {
  el.innerHTML = `<header class="sf-brand"><div class="sf-brand-top"><span class="sf-logo"><img src="/assets/logo-mark.svg" alt="" width="40" height="30"><span class="wordmark">TICKET<b>ROOM</b></span></span><span class="sf-kick">Event safety tips</span></div>
      <h2>Have a good night. <b>Get home safe.</b></h2><p>Six habits for a great event, from leaving home to getting back.</p></header>
    <div class="sf-body"><ol class="sf-steps" data-sf-steps><svg class="sf-path" aria-hidden="true"><path/></svg>${data.steps.map((st, i) => `
      <li class="sf-step"><div class="sf-circle"><span class="sf-badge">${icon(data.icons[st.icon])}</span>
        <span class="sf-n" aria-hidden="true">${String(i + 1).padStart(2, "0")}</span>
        <p>${st.parts.map(([t, hi]) => (hi ? `<b>${esc(t)}</b>` : esc(t))).join("")}</p></div></li>`).join("")}</ol>
    <div class="sf-sos"><div><span class="sf-sos-k">In an emergency</span><strong>Call for help</strong></div>
      ${data.numbers.map((n) => `<a href="tel:${esc(n.number)}"><b>${esc(n.number)}</b><span>${esc(n.label)}</span></a>`).join("")}</div></div>
    <footer class="sf-own"><img src="/assets/logo-mark-dark.svg" alt="" width="28" height="21"><span data-sf-own>&copy; ${Number(data.year)} ${esc(data.owner)}</span><a href="/safety" target="_blank" rel="noopener">${esc(data.site)}</a></footer>`;

  // The path runs through the middle of each circle, drawn again whenever the layout changes.
  const box = el.querySelector("[data-sf-steps]"), svg = box.querySelector(".sf-path"), path = svg.querySelector("path");
  const draw = () => {
    if (!box.isConnected) { ro.disconnect(); return; }
    const b = box.getBoundingClientRect();
    const pts = [...box.querySelectorAll(".sf-circle")].map((c) => { const r = c.getBoundingClientRect(); return [r.left + r.width / 2 - b.left, r.top + r.height / 2 - b.top]; });
    svg.setAttribute("viewBox", `0 0 ${b.width} ${b.height}`);
    path.setAttribute("d", pts.map(([x, y], i) => {
      if (!i) return `M${x} ${y}`;
      const [px, py] = pts[i - 1], dx = (x - px) * 0.55;
      return `C${px + dx} ${py} ${x - dx} ${y} ${x} ${y}`;
    }).join(" "));
  };
  const ro = new ResizeObserver(draw);
  ro.observe(box);
  draw();
}
