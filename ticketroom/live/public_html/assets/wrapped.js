// Year in review ("Wrapped"): a customer's year on TicketRoom as a story of
// full-screen slides, in that year's theme, ending with a picture to save or
// share. The pages hand in their own core.js helpers (wrappedKit(core)), so
// this file never loads a second copy of core.js.
//
// The themes, one a year in turn (api/lib/wrapped.php names them).
export const WRAPPED_THEMES = {
  golden: { name: "Golden Hour", bg: ["#2B0B3F", "#8E1C5A", "#F2A93B"], ink: "#FFF6E5", accent: "#FFC857", accent2: "#FF5D8F", soft: "rgba(255,246,229,0.72)" },
  neon: { name: "Neon Nights", bg: ["#07070F", "#1B0B3A", "#0B3A2E"], ink: "#F4FFF9", accent: "#39FF88", accent2: "#FF3DC8", soft: "rgba(244,255,249,0.7)" },
  ocean: { name: "Ocean Drive", bg: ["#03233F", "#065A82", "#1C8C9C"], ink: "#F2FBFF", accent: "#FF7A59", accent2: "#7FE7DC", soft: "rgba(242,251,255,0.74)" },
  jacaranda: { name: "Jacaranda", bg: ["#1E0F3C", "#5B2A9E", "#A77BE0"], ink: "#FBF7FF", accent: "#C6F432", accent2: "#FFD1F0", soft: "rgba(251,247,255,0.74)" },
  sunrise: { name: "Sunrise Fest", bg: ["#FF6B3D", "#FF3D7F", "#FFC93C"], ink: "#1A0F2E", accent: "#1A0F2E", accent2: "#FFFFFF", soft: "rgba(26,15,46,0.74)" },
  midnight: { name: "Midnight Gold", bg: ["#050E24", "#0B1D3F", "#1B3770"], ink: "#FFFFFF", accent: "#F2A93B", accent2: "#C9D5EA", soft: "rgba(255,255,255,0.72)" },
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const TZ = "Africa/Johannesburg";
const day = (iso) => new Date(iso).toLocaleDateString("en-ZA", { day: "numeric", month: "long", timeZone: TZ });
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const ICONS = {
  close: '<path d="M6 6l12 12M18 6 6 18"/>', prev: '<path d="m15 18-6-6 6-6"/>', next: '<path d="m9 18 6-6-6-6"/>', pause: '<path d="M9 5v14M15 5v14"/>', play: '<path d="m8 5 11 7-11 7z"/>',
  download: '<path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/>', share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8"/>',
};

let fontsReady = null;
function loadFonts() {
  if (fontsReady) return fontsReady;
  const faces = [[500, "inter-500"], [800, "inter-800"], [900, "inter-900"]].map(([w, f]) => new FontFace("TR Inter", `url(/assets/fonts/${f}.woff2)`, { weight: String(w) }));
  fontsReady = Promise.all(faces.map((f) => f.load().then((x) => document.fonts.add(x)).catch(() => null)));
  return fontsReady;
}

export function wrappedKit(k) {
  const { html, raw, render, post, toast, categoryLabel } = k;
  const ico = (n, s = 20) => raw(`<svg class="ico" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]}</svg>`);
  const cat = (c) => (categoryLabel ? categoryLabel(c) : c);

  // The slides, from the numbers. Slides without anything to say are left out.
  function slides(d) {
    const s = d.stats, y = d.year, out = [];
    out.push({ key: "intro", kicker: `${d.themeName || ""} edition`, big: String(y), line: "Your year on TicketRoom", sub: "Tap to see how it went." });
    out.push({ key: "events", kicker: "This year you went to", count: s.events, big: s.events === 1 ? "event" : "events",
      line: s.tickets > s.events ? `With ${s.tickets} tickets, so you brought ${s.guests} ${s.guests === 1 ? "friend" : "friends"} along.` : `${s.tickets} ${s.tickets === 1 ? "ticket" : "tickets"}, all yours.` });
    if (s.first) out.push({ key: "first", kicker: "It all started on", big: day(s.first.startsAt), line: s.first.title, sub: [s.first.venue, s.first.city].filter(Boolean).join(", ") });
    if (s.topCategory) out.push({ key: "persona", kicker: `Most loved: ${cat(s.topCategory.name)}`, big: s.persona.name, line: s.persona.line, sub: s.topCategory.distinct > 1 ? `${s.topCategory.distinct} kinds of events in all.` : "" });
    if (s.busiestMonth && s.events > 1) out.push({ key: "months", kicker: "Your busiest month", big: MONTH_NAMES[s.busiestMonth.month - 1], line: `${s.busiestMonth.count} ${s.busiestMonth.count === 1 ? "event" : "events"} in one month.`, months: s.months, top: s.busiestMonth.month });
    if (s.topCity) out.push({ key: "places", kicker: s.topCity.distinct > 1 ? `${s.topCity.distinct} towns and cities, and your favourite was` : "Your city", big: s.topCity.name,
      line: s.topVenue && s.topVenue.count > 1 ? `You kept going back to ${s.topVenue.name}.` : s.topVenue ? `From ${s.topVenue.name} and beyond.` : "" });
    if (s.topOrganiser) out.push({ key: "organiser", kicker: "You could not get enough of", big: s.topOrganiser.name, line: `${s.topOrganiser.count} of their events this year.` });
    if (s.topPercent) out.push({ key: "rank", kicker: "You were in the", big: `Top ${s.topPercent}%`, line: "of TicketRoom fans this year." });
    if (s.checkedIn) out.push({ key: "doors", kicker: "Scanned in at the door", count: s.checkedIn, big: s.checkedIn === 1 ? "time" : "times", line: s.freeEvents ? `And ${s.freeEvents} of your events were free.` : "Phone out, straight in." });
    out.push({ key: "summary" });
    return out;
  }
  const bars = (months, top) => html`<div class="wr-bars" aria-hidden="true">${months.map((n, i) => html`<span class="wr-bar${i + 1 === top ? " is-top" : ""}" style="--h:${Math.max(4, Math.round((n / Math.max(1, ...months)) * 100))}%"><i></i><b>${MONTHS[i][0]}</b></span>`)}</div>`;
  function summaryCard(d) {
    const s = d.stats;
    const cells = [["Events", s.events], ["Tickets", s.tickets], s.topCategory ? ["Most loved", cat(s.topCategory.name)] : null, s.topCity ? ["City", s.topCity.name] : null,
      s.busiestMonth && s.events > 1 ? ["Busiest month", MONTH_NAMES[s.busiestMonth.month - 1]] : null, s.topPercent ? ["Top fans", `${s.topPercent}%`] : s.organisers ? ["Organisers", s.organisers] : null].filter(Boolean);
    return html`<div class="wr-sum"><p class="wr-kicker">My ${d.year} on TicketRoom</p><h2 class="wr-persona">${s.persona.name}</h2>
      <dl class="wr-grid">${cells.map(([l, v]) => html`<div><dt>${l}</dt><dd>${String(v)}</dd></div>`)}</dl>
      <div class="wr-actions"><button type="button" class="wr-btn" data-wr-save>${ico("download", 18)}Save the picture</button>${navigator.share ? html`<button type="button" class="wr-btn ghost" data-wr-share>${ico("share", 18)}Share</button>` : ""}
        <a class="wr-btn ghost" href="/">Find events for ${d.year + 1}</a></div></div>`;
  }

  // The picture to save or share: 1080 x 1920, the size of a story.
  async function picture(d) {
    await loadFonts();
    const T = WRAPPED_THEMES[d.theme] || WRAPPED_THEMES.golden, s = d.stats;
    const c = document.createElement("canvas"); c.width = 1080; c.height = 1920;
    const g = c.getContext("2d");
    const lg = g.createLinearGradient(0, 0, 1080, 1920); lg.addColorStop(0, T.bg[0]); lg.addColorStop(0.55, T.bg[1]); lg.addColorStop(1, T.bg[2]);
    g.fillStyle = lg; g.fillRect(0, 0, 1080, 1920);
    const blob = (x, y, r, col, a) => { const rg = g.createRadialGradient(x, y, 0, x, y, r); rg.addColorStop(0, col); rg.addColorStop(1, "rgba(0,0,0,0)"); g.globalAlpha = a; g.fillStyle = rg; g.fillRect(x - r, y - r, r * 2, r * 2); g.globalAlpha = 1; };
    blob(880, 260, 520, T.accent, 0.55); blob(120, 1500, 620, T.accent2, 0.4);
    const f = (w, px) => `${w} ${px}px "TR Inter", Inter, Arial, sans-serif`;
    g.fillStyle = T.ink; g.textBaseline = "alphabetic";
    g.font = f(900, 40); g.fillText("TICKETROOM", 90, 150);
    g.font = f(800, 44); g.fillStyle = T.soft; g.fillText(`My ${d.year} on TicketRoom`, 90, 330);
    g.fillStyle = T.ink; g.font = f(900, 300); g.fillText(String(d.year), 72, 600);
    // The persona, wrapped onto two lines if it needs them.
    let size = 96; g.font = f(900, size);
    while (g.measureText(s.persona.name).width > 900 && size > 60) { size -= 4; g.font = f(900, size); }
    const words = s.persona.name.split(" "), lines = []; let cur = "";
    for (const w of words) { const t = cur ? `${cur} ${w}` : w; if (cur && g.measureText(t).width > 900) { lines.push(cur); cur = w; } else cur = t; }
    lines.push(cur);
    g.fillStyle = T.accent; lines.slice(0, 2).forEach((l, i) => g.fillText(l, 90, 780 + i * size * 1.05));
    const cells = [["EVENTS", String(s.events)], ["TICKETS", String(s.tickets)], s.topCategory ? ["MOST LOVED", cat(s.topCategory.name)] : null, s.topCity ? ["CITY", s.topCity.name] : null,
      s.busiestMonth && s.events > 1 ? ["BUSIEST MONTH", MONTH_NAMES[s.busiestMonth.month - 1]] : null, s.topPercent ? ["TOP FANS", `${s.topPercent}%`] : null].filter(Boolean).slice(0, 6);
    const top = 1000 + (lines.length > 1 ? size : 0);
    cells.forEach(([l, v], i) => {
      const x = 90 + (i % 2) * 460, y = top + Math.floor(i / 2) * 230;
      g.fillStyle = "rgba(255,255,255,0.12)"; g.beginPath(); g.roundRect(x, y, 430, 200, 28); g.fill();
      g.fillStyle = T.soft; g.font = f(800, 28); g.fillText(l, x + 34, y + 62);
      let vs = 72; g.font = f(900, vs); while (g.measureText(v).width > 370 && vs > 34) { vs -= 4; g.font = f(900, vs); }
      g.fillStyle = T.ink; g.fillText(v, x + 34, y + 150);
    });
    g.fillStyle = T.soft; g.font = f(800, 34); g.fillText(location.host || "ticketroom.co.za", 90, 1830);
    return new Promise((ok) => c.toBlob((b) => ok(b), "image/png"));
  }

  // The story itself, over the page. Tap the right side (or press the right
  // arrow) for the next slide, the left side for the one before; hold to pause.
  async function story(d, { onClose, preview = false } = {}) {
    const T = WRAPPED_THEMES[d.theme] || WRAPPED_THEMES.golden;
    const list = slides(d);
    const box = document.createElement("div");
    box.className = `wr wr-${d.theme}`;
    box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true"); box.setAttribute("aria-label", `Your ${d.year} on TicketRoom`);
    Object.entries({ "--wr-bg1": T.bg[0], "--wr-bg2": T.bg[1], "--wr-bg3": T.bg[2], "--wr-ink": T.ink, "--wr-accent": T.accent, "--wr-accent2": T.accent2, "--wr-soft": T.soft }).forEach(([kk, v]) => box.style.setProperty(kk, v));
    document.body.append(box);
    const before = document.activeElement;
    document.documentElement.classList.add("wr-open");
    let i = 0, timer = 0, paused = reduced(), started = 0, left = 0;
    const DUR = 6500;
    const draw = () => {
      const sl = list[i];
      render(box, html`<div class="wr-card">
        <div class="wr-blobs" aria-hidden="true"><span></span><span></span><span></span></div>
        <div class="wr-top"><div class="wr-progress">${list.map((_, n) => html`<span class="${n < i ? "done" : n === i ? "now" : ""}"><i></i></span>`)}</div>
          <div class="wr-bar-row"><span class="wr-brand">TICKETROOM${preview ? " · preview" : ""}</span><span class="wr-tools"><button type="button" class="wr-icon" data-wr-pause aria-label="${paused ? "Play" : "Pause"}">${ico(paused ? "play" : "pause")}</button><button type="button" class="wr-icon" data-wr-close aria-label="Close">${ico("close")}</button></span></div></div>
        <div class="wr-slide wr-s-${sl.key}" aria-live="polite">${sl.key === "summary" ? summaryCard(d) : html`
          ${sl.kicker ? html`<p class="wr-kicker">${sl.kicker}</p>` : ""}
          ${sl.count !== undefined ? html`<p class="wr-count" data-count="${sl.count}">${reduced() ? String(sl.count) : "0"}</p>` : ""}
          <h2 class="wr-big">${sl.big}</h2>
          ${sl.line ? html`<p class="wr-line">${sl.line}</p>` : ""}
          ${sl.months ? bars(sl.months, sl.top) : ""}
          ${sl.sub ? html`<p class="wr-sub">${sl.sub}</p>` : ""}`}</div>
        <button type="button" class="wr-tap prev" data-wr-prev aria-label="Previous" ${raw(i === 0 ? "disabled" : "")}></button>
        <button type="button" class="wr-tap next" data-wr-next aria-label="Next" ${raw(i === list.length - 1 ? "disabled" : "")}></button>
        <div class="wr-nav"><button type="button" class="wr-icon" data-wr-prev2 aria-label="Previous" ${raw(i === 0 ? "disabled" : "")}>${ico("prev")}</button><span class="wr-step">${i + 1} / ${list.length}</span><button type="button" class="wr-icon" data-wr-next2 aria-label="Next" ${raw(i === list.length - 1 ? "disabled" : "")}>${ico("next")}</button></div>
      </div>`);
      const n = box.querySelector("[data-count]");
      if (n && !reduced()) { const to = Number(n.dataset.count); const t0 = performance.now(); const step = (t) => { const p = Math.min(1, (t - t0) / 900); n.textContent = String(Math.round(to * (1 - (1 - p) ** 3))); if (p < 1) requestAnimationFrame(step); }; requestAnimationFrame(step); }
      box.querySelector("[data-wr-close]").addEventListener("click", close);
      box.querySelector("[data-wr-pause]").addEventListener("click", () => { paused = !paused; if (paused) stop(); else run(DUR); draw(); });
      for (const [sel, by] of [["[data-wr-prev]", -1], ["[data-wr-prev2]", -1], ["[data-wr-next]", 1], ["[data-wr-next2]", 1]]) box.querySelector(sel)?.addEventListener("click", () => go(i + by));
      box.querySelector("[data-wr-save]")?.addEventListener("click", save);
      box.querySelector("[data-wr-share]")?.addEventListener("click", share);
      const bar = box.querySelector(".wr-progress .now i");
      if (bar) { bar.style.animationDuration = `${DUR}ms`; bar.style.animationPlayState = paused ? "paused" : "running"; }
      (box.querySelector(".wr-s-summary [data-wr-save]") || box.querySelector("[data-wr-next2]") || box.querySelector("[data-wr-close]"))?.focus({ preventScroll: true });
    };
    const stop = () => { clearTimeout(timer); timer = 0; };
    const run = (ms) => { stop(); if (paused || i >= list.length - 1) return; started = Date.now(); left = ms; timer = setTimeout(() => go(i + 1), ms); };
    const go = (n) => { if (n < 0 || n >= list.length) return; i = n; draw(); run(DUR); };
    const hold = (on) => {
      if (paused || i >= list.length - 1) return;
      const bar = box.querySelector(".wr-progress .now i");
      if (on) { stop(); left = Math.max(300, left - (Date.now() - started)); if (bar) bar.style.animationPlayState = "paused"; }
      else { if (bar) bar.style.animationPlayState = "running"; run(left); }
    };
    box.addEventListener("pointerdown", (e) => { if (e.target.closest(".wr-tap")) hold(true); });
    box.addEventListener("pointerup", () => hold(false));
    const keys = (e) => { if (e.key === "Escape") close(); else if (e.key === "ArrowRight") go(i + 1); else if (e.key === "ArrowLeft") go(i - 1); else if (e.key === "Tab") { const f = [...box.querySelectorAll("button:not([disabled]), a[href]")]; if (!f.length) return; const a = f[0], z = f[f.length - 1]; if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); } } };
    document.addEventListener("keydown", keys);
    async function save() {
      const b = await picture(d);
      const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `my-${d.year}-on-ticketroom.png`;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast("Saved. Share it on your story.", "good");
    }
    async function share() {
      try {
        const b = await picture(d);
        const file = new File([b], `my-${d.year}-on-ticketroom.png`, { type: "image/png" });
        if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: `My ${d.year} on TicketRoom` });
        else await navigator.share({ title: `My ${d.year} on TicketRoom`, url: location.origin });
      } catch { /* closed the share sheet */ }
    }
    function close() {
      stop(); document.removeEventListener("keydown", keys); box.remove(); document.documentElement.classList.remove("wr-open");
      before?.focus?.({ preventScroll: true }); onClose?.();
    }
    draw(); run(DUR);
    if (!preview) post("/api/account/wrapped/seen", {}).catch(() => {});
    return { close, go: (n) => go(n), count: list.length };
  }

  // After signing in: a short invitation, once, while it has not been seen.
  function invite(d) {
    const T = WRAPPED_THEMES[d.theme] || WRAPPED_THEMES.golden;
    const el = document.createElement("div");
    el.className = "wr-invite"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", `Your ${d.year} on TicketRoom`);
    el.style.setProperty("--wr-bg1", T.bg[0]); el.style.setProperty("--wr-bg2", T.bg[1]); el.style.setProperty("--wr-bg3", T.bg[2]); el.style.setProperty("--wr-ink", T.ink); el.style.setProperty("--wr-accent", T.accent);
    render(el, html`<div class="wr-invite-card"><span class="wr-invite-ico">${ico("spark", 22)}</span><div><strong>Your ${d.year} on TicketRoom is here</strong><span>${d.stats.events} ${d.stats.events === 1 ? "event" : "events"}, one story. ${T.name} edition.</span></div>
      <button type="button" class="wr-btn" data-wr-open>See my year</button><button type="button" class="wr-icon" data-wr-later aria-label="Later">${ico("close", 18)}</button></div>`);
    document.body.append(el);
    const gone = () => el.remove();
    el.querySelector("[data-wr-open]").addEventListener("click", () => { gone(); story(d); });
    el.querySelector("[data-wr-later]").addEventListener("click", () => { try { sessionStorage.setItem("tr_wr_later", String(d.year)); } catch { /* blocked */ } gone(); });
    return el;
  }
  return { story, invite, slides, picture };
}
