// Social posts for an event, in TicketRoom's own design: navy, amber and
// white, the ticket motif, Inter at its heaviest. Drawn in the browser on a
// canvas, so staff download finished PNGs for Instagram, Facebook, X,
// WhatsApp Status and TikTok without any design tool.
import { html, raw, render, $, $$, get, post, toast, empty } from "/assets/core.js";

const NAVY = "#0B1D3F", DEEP = "#050E24", AMBER = "#F2A93B", AMBER_DARK = "#8A5200", WHITE = "#FFFFFF", SOFT = "#C9D5EA", MUTED = "#5E6C84";
const TZ = "Africa/Johannesburg";
const FORMATS = [
  { key: "feed", name: "Feed post", size: "1080 × 1350", w: 1080, h: 1350, hint: "Instagram and Facebook feed" },
  { key: "story", name: "Story", size: "1080 × 1920", w: 1080, h: 1920, hint: "Stories, Reels cover, WhatsApp Status, TikTok" },
  { key: "square", name: "Square", size: "1080 × 1080", w: 1080, h: 1080, hint: "X, LinkedIn, WhatsApp" },
];
const TAGS = ["Tickets on sale", "Just announced", "Selling fast", "Last tickets", "This weekend", "Tonight", "Free entry"];

// ---------------------------------------------------------------- fonts
let fontsReady = null;
function loadFonts() {
  if (fontsReady) return fontsReady;
  const faces = [[500, "inter-500"], [800, "inter-800"], [900, "inter-900"]].map(([weight, file]) => new FontFace("TR Inter", `url(/assets/fonts/${file}.woff2)`, { weight: String(weight) }));
  fontsReady = Promise.all(faces.map((f) => f.load().then((x) => document.fonts.add(x)).catch(() => null)));
  return fontsReady;
}
const font = (weight, size) => `${weight} ${Math.round(size)}px "TR Inter", Inter, "Segoe UI", Arial, sans-serif`;
function track(g, px) { if ("letterSpacing" in g) g.letterSpacing = `${px}px`; }

// ---------------------------------------------------------------- drawing helpers
function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function loadImage(src) {
  return new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
}
function cover(g, img, x, y, w, h) {
  const s = Math.max(w / img.width, h / img.height), sw = w / s, sh = h / s;
  g.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
}
// Words into lines no wider than maxW; shrinks the size until it fits maxLines.
function fit(g, text, { weight, size, min, maxW, maxLines, spacing = 0 }) {
  for (let s = size; s >= min; s -= 2) {
    g.font = font(weight, s); track(g, spacing * s);
    const lines = [];
    let cur = "";
    for (const word of String(text).split(/\s+/)) {
      const t = cur ? `${cur} ${word}` : word;
      if (cur && g.measureText(t).width > maxW) { lines.push(cur); cur = word; } else cur = t;
    }
    if (cur) lines.push(cur);
    if (lines.length <= maxLines && lines.every((l) => g.measureText(l).width <= maxW)) return { size: s, lines };
  }
  g.font = font(weight, min); track(g, spacing * min);
  const words = String(text).split(/\s+/), lines = [];
  let cur = "";
  for (const word of words) { const t = cur ? `${cur} ${word}` : word; if (cur && g.measureText(t).width > maxW) { lines.push(cur); cur = word; } else cur = t; }
  if (cur) lines.push(cur);
  const keep = lines.slice(0, maxLines);
  if (lines.length > maxLines) { let l = keep[maxLines - 1]; while (l.length > 1 && g.measureText(l + "...").width > maxW) l = l.slice(0, -1); keep[maxLines - 1] = l.trimEnd() + "..."; }
  return { size: min, lines: keep };
}
function background(g, W, H) {
  const lg = g.createLinearGradient(0, 0, W, H);
  lg.addColorStop(0, "#10265A"); lg.addColorStop(0.55, NAVY); lg.addColorStop(1, DEEP);
  g.fillStyle = lg; g.fillRect(0, 0, W, H);
  g.strokeStyle = "rgba(255,255,255,0.035)"; g.lineWidth = 1;
  for (let x = 54; x < W; x += 54) { g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, H); g.stroke(); }
  for (let y = 54; y < H; y += 54) { g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(W, y + 0.5); g.stroke(); }
  const glow = g.createRadialGradient(W * 0.88, H * 0.42, 0, W * 0.88, H * 0.42, W * 0.75);
  glow.addColorStop(0, "rgba(242,169,59,0.16)"); glow.addColorStop(1, "rgba(242,169,59,0)");
  g.fillStyle = glow; g.fillRect(0, 0, W, H);
}
// The logo: the two tilted tickets, then TICKET in white and ROOM in amber.
function logo(g, x, y, h) {
  const s = h / 48;
  g.save(); g.translate(x, y); g.scale(s, s);
  g.save(); g.translate(32, 24); g.rotate(-24 * Math.PI / 180); g.translate(-32, -24); g.translate(-4, -3);
  g.fillStyle = AMBER; g.fill(new Path2D("M10 10h30a3 3 0 0 1 3 3v6a4 4 0 0 0 0 8v6a3 3 0 0 1-3 3H10a3 3 0 0 1-3-3v-6a4 4 0 0 0 0-8v-6a3 3 0 0 1 3-3z")); g.restore();
  g.save(); g.translate(36, 26); g.rotate(-14 * Math.PI / 180); g.translate(-36, -26);
  g.fillStyle = WHITE; g.fill(new Path2D("M20 12h32a3 3 0 0 1 3 3v6.5a4.5 4.5 0 0 0 0 9V37a3 3 0 0 1-3 3H20a3 3 0 0 1-3-3v-6.5a4.5 4.5 0 0 0 0-9V15a3 3 0 0 1 3-3z"));
  g.strokeStyle = NAVY; g.lineWidth = 2.4; g.lineCap = "round"; g.setLineDash([3.2, 3.6]); g.beginPath(); g.moveTo(44, 16); g.lineTo(44, 36); g.stroke(); g.setLineDash([]);
  g.restore(); g.restore();
  const tx = x + 68 * s, size = h * 0.74;
  g.font = font(900, size); track(g, -0.02 * size); g.textBaseline = "middle";
  g.fillStyle = WHITE; g.fillText("TICKET", tx, y + h / 2 + 1);
  const w1 = g.measureText("TICKET").width;
  g.fillStyle = AMBER; g.fillText("ROOM", tx + w1, y + h / 2 + 1);
  track(g, 0);
}
function pill(g, text, x, y, size) {
  g.font = font(900, size); track(g, size * 0.16); g.textBaseline = "middle";
  const t = text.toUpperCase(), w = g.measureText(t).width + size * 1.7, h = size * 2.3;
  g.fillStyle = AMBER; rr(g, x, y, w, h, h / 2); g.fill();
  g.fillStyle = NAVY; g.fillText(t, x + size * 0.85, y + h / 2 + 1);
  track(g, 0);
  return h;
}
// The poster in a rounded frame, with an amber ticket tilted behind it.
function posterCard(g, img, x, y, w, h, title) {
  g.save(); g.translate(x + w / 2, y + h / 2); g.rotate(-3.2 * Math.PI / 180);
  const ag = g.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2); ag.addColorStop(0, "#F6B955"); ag.addColorStop(1, "#C98118");
  g.fillStyle = ag; rr(g, -w / 2 + 10, -h / 2 + 18, w, h, 34); g.fill(); g.restore();
  g.save(); g.shadowColor = "rgba(0,0,0,0.45)"; g.shadowBlur = 60; g.shadowOffsetY = 24;
  g.fillStyle = NAVY; rr(g, x, y, w, h, 30); g.fill(); g.restore();
  g.save(); rr(g, x, y, w, h, 30); g.clip();
  if (img) cover(g, img, x, y, w, h);
  else {
    const pg = g.createLinearGradient(x, y, x + w, y + h); pg.addColorStop(0, "#1B3770"); pg.addColorStop(1, "#0B1D3F");
    g.fillStyle = pg; g.fillRect(x, y, w, h);
    g.globalAlpha = 0.08; g.fillStyle = WHITE; g.font = font(900, h * 0.9); track(g, -0.05 * h * 0.9); g.textBaseline = "middle";
    g.fillText(String(title || "").split(/\s+/).map((s) => s[0]).join("").slice(0, 3).toUpperCase(), x + w * 0.05, y + h * 0.55); track(g, 0);
    g.globalAlpha = 1;
  }
  g.restore();
  g.strokeStyle = "rgba(255,255,255,0.10)"; g.lineWidth = 2; rr(g, x + 1, y + 1, w - 2, h - 2, 29); g.stroke();
}
// The ticket at the bottom: price on the left, a tear line, the QR code.
function ticketStrip(g, d, x, y, w, h, bg) {
  g.save(); g.shadowColor = "rgba(0,0,0,0.35)"; g.shadowBlur = 50; g.shadowOffsetY = 18;
  g.fillStyle = WHITE; rr(g, x, y, w, h, 30); g.fill(); g.restore();
  const qrBox = d.qr ? h - 44 : 0, tear = x + w - qrBox - 66;
  if (d.qr) {
    // Notches and the dashed tear line before the QR code.
    g.fillStyle = bg; const nr = h * 0.075;
    g.beginPath(); g.arc(tear, y, nr, 0, Math.PI * 2); g.fill(); g.beginPath(); g.arc(tear, y + h, nr, 0, Math.PI * 2); g.fill();
    g.strokeStyle = "#C3CCDB"; g.lineWidth = 3; g.setLineDash([10, 10]); g.beginPath(); g.moveTo(tear, y + nr + 10); g.lineTo(tear, y + h - nr - 10); g.stroke(); g.setLineDash([]);
    g.imageSmoothingEnabled = false; g.drawImage(d.qr, x + w - qrBox - 22, y + 22, qrBox, qrBox); g.imageSmoothingEnabled = true;
  }
  const lx = x + 46, inner = (d.qr ? tear - 30 : x + w - 46) - lx;
  g.textBaseline = "alphabetic";
  const label = d.free ? "ENTRY" : d.soldOut || d.hidePrice ? "TICKETS" : "TICKETS FROM";
  const big = d.free ? "Free" : d.soldOut ? "Sold out" : d.hidePrice ? "On sale now" : d.priceText;
  const ls = h * 0.085;
  g.font = font(900, ls); track(g, ls * 0.22); g.fillStyle = AMBER_DARK; g.fillText(label, lx, y + h * 0.3);
  const f = fit(g, big, { weight: 900, size: h * 0.38, min: h * 0.2, maxW: inner, maxLines: 1, spacing: -0.03 });
  g.font = font(900, f.size); track(g, -0.03 * f.size); g.fillStyle = NAVY; g.fillText(f.lines[0], lx - 3, y + h * 0.3 + f.size * 0.98);
  const us = h * 0.085;
  const u = fit(g, d.cta, { weight: 800, size: us, min: us * 0.7, maxW: inner, maxLines: 1 });
  g.font = font(800, u.size); track(g, 0); g.fillStyle = MUTED; g.fillText(u.lines[0], lx, y + h - h * 0.13);
}

// One finished post. Everything is measured first, then the space is shared
// out: the poster as large as it can be, the title as big as fits.
function draw(canvas, fmt, d) {
  const W = fmt.w, H = fmt.h, g = canvas.getContext("2d");
  canvas.width = W; canvas.height = H;
  background(g, W, H);
  const story = fmt.key === "story", square = fmt.key === "square";
  const P = story ? 84 : square ? 64 : 72;
  const top = story ? 150 : square ? 56 : 64, logoH = story ? 62 : square ? 48 : 54;
  logo(g, P, top, logoH);
  g.font = font(800, story ? 30 : square ? 25 : 27); track(g, 0); g.textBaseline = "middle"; g.fillStyle = SOFT; g.textAlign = "right";
  g.fillText("ticketroom.co.za", W - P, top + logoH / 2); g.textAlign = "left";

  const pw = W - P * 2;
  const stripH = story ? 260 : square ? 168 : 206;
  const bottom = story ? 260 : square ? 56 : 64;           // stories: keep clear of the reply bar
  const startY = top + logoH + (story ? 70 : square ? 40 : 50);
  const endY = H - bottom;                                 // the strip's bottom edge
  const tagSize = story ? 26 : square ? 18 : 22, tagH = d.tag ? tagSize * 2.3 : 0;
  const ws = story ? 40 : square ? 27 : 33, vs = story ? 32 : square ? 23 : 28;
  const gap = { poster: story ? 64 : square ? 34 : 46, tag: story ? 30 : square ? 16 : 22, when: story ? 22 : 14, venue: story ? 12 : 8, strip: story ? 64 : square ? 30 : 40 };
  const posterMax = Math.round(pw * 9 / 16), posterMin = Math.round(pw * (square ? 0.36 : 0.46));
  let t, posterH, used;
  for (let cap = story ? 128 : square ? 76 : 100; ; cap -= 4) {
    t = fit(g, d.title, { weight: 900, size: cap, min: Math.min(cap, story ? 60 : 40), maxW: pw, maxLines: story ? 3 : 2, spacing: -0.035 });
    const titleH = t.lines.length * t.size * 1.0;
    const rest = gap.poster + (d.tag ? tagH + gap.tag : 0) + titleH + gap.when + ws + gap.venue + vs * 1.2 + gap.strip + stripH;
    posterH = Math.min(posterMax, endY - startY - rest);
    used = posterH + rest;
    if (posterH >= posterMin || cap <= 44) break;
  }
  posterH = Math.max(posterH, Math.round(pw * 0.3));
  const spare = Math.max(0, endY - startY - used);
  // Stories: the whole card sits in the middle. Feed and square: a little
  // more air above the poster, the rest above the ticket.
  let y = startY + (story ? spare / 2 : spare * 0.35);
  posterCard(g, d.img, P, y, pw, posterH, d.title);
  y += posterH + gap.poster;
  if (d.tag) { pill(g, d.tag, P, y, tagSize); y += tagH + gap.tag; }
  const lh = t.size * 1.0;
  g.fillStyle = WHITE; g.textBaseline = "alphabetic"; g.font = font(900, t.size); track(g, -0.035 * t.size);
  t.lines.forEach((l, i) => g.fillText(l, P - 4, y + t.size * 0.82 + i * lh));
  y += t.lines.length * lh + gap.when;
  g.font = font(900, ws); track(g, ws * 0.02); g.fillStyle = AMBER; g.fillText(d.when, P, y + ws * 0.8);
  y += ws + gap.venue;
  const v = fit(g, d.where, { weight: 500, size: vs, min: vs * 0.75, maxW: pw, maxLines: 1 });
  g.font = font(500, v.size); track(g, 0); g.fillStyle = SOFT; g.fillText(v.lines[0], P, y + v.size * 0.85);
  y += vs * 1.2 + gap.strip + (story ? 0 : spare * 0.65);
  ticketStrip(g, d, P, y, pw, stripH, DEEP);
  if (story) {
    g.font = font(800, 28); track(g, 28 * 0.2); g.textAlign = "center"; g.fillStyle = SOFT; g.textBaseline = "middle";
    g.fillText("TAP THE LINK FOR TICKETS", W / 2, y + stripH + Math.min(110, (H - (y + stripH)) / 2)); g.textAlign = "left"; track(g, 0);
  }
}

// ---------------------------------------------------------------- the page
const whenText = (iso) => {
  const d = new Date(iso);
  const day = new Intl.DateTimeFormat("en-ZA", { weekday: "short", day: "numeric", month: "short", timeZone: TZ }).formatToParts(d);
  const part = (k) => day.find((p) => p.type === k)?.value || "";
  const time = new Intl.DateTimeFormat("en-ZA", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: TZ }).format(d);
  return `${part("weekday")} ${part("day")} ${part("month")}`.toUpperCase().replace(/\./g, "") + ` · ${time}`;
};
const randText = (c) => `R${(c / 100).toLocaleString("en-ZA", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 }).replace(/,/g, " ")}`;

export async function socialStudio(main, { id, head }) {
  if (!id) {
    const { events } = await get("/api/admin/events?status=published");
    const upcoming = events.filter((e) => Date.parse(e.starts_at) > Date.now() - 86400000).sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
    render(main, html`${head("Social posts", "Pick an event to make posts for Instagram, Facebook, X, WhatsApp and TikTok in TicketRoom's design, ready to download.")}
      ${upcoming.length ? html`<div class="stack">${upcoming.map((e) => html`<a class="card flat row between social-pick" href="#/social/${e.id}"><span><strong>${e.title}</strong><br><span class="small muted">${new Date(e.starts_at).toLocaleString("en-ZA", { dateStyle: "medium", timeStyle: "short", timeZone: TZ })} · ${e.city || ""} · ${e.organiser_name}</span></span><span class="btn btn-ghost btn-sm">Make posts</span></a>`)}</div>`
        : empty("No upcoming published events yet.")}`);
    return;
  }
  const [d] = await Promise.all([get(`/api/admin/events/${id}/social`), loadFonts()]);
  const e = d.event;
  const [img, qr] = await Promise.all([
    e.image_upload_id ? loadImage(`/media/${e.image_upload_id}`) : null,
    post("/api/admin/qr", { text: d.url, dark: "#0B1D3F", light: "#FFFFFF" }).then((r) => loadImage(URL.createObjectURL(new Blob([r.svg], { type: "image/svg+xml" })))).catch(() => null),
  ]);
  const autoTag = d.free ? "Free entry" : d.soldOut ? "" : (Date.parse(e.starts_at) - Date.now() < 36 * 3600000 ? "Tonight" : "Tickets on sale");
  const state = { tag: autoTag, showPrice: true, showQr: true, title: e.title };
  const shortUrl = d.url.replace(/^https?:\/\//, "");
  const caption = () => [`${e.title}`, `${whenText(e.starts_at).replace(" · ", " at ")}, ${[e.venue_name, e.city].filter(Boolean).join(", ")}.`, "", d.free ? `Free entry. Book your spot: ${shortUrl}` : d.soldOut ? `Sold out. Join the waitlist: ${shortUrl}` : d.priceFromCents != null ? `Tickets from ${randText(d.priceFromCents)} at ${shortUrl}` : `Tickets at ${shortUrl}`, "", "#TicketRoom #SouthAfrica" + (e.city ? ` #${e.city.replace(/\s+/g, "")}` : "")].join("\n");

  render(main, html`${head("Social posts", html`${e.title} · ${e.organiser_name}`, html`<a class="btn btn-ghost" href="#/social">Other events</a><button class="btn btn-primary" data-all>Download all</button>`)}
    <section class="card stack social-controls">
      <div class="grid-3">
        <div class="field"><label for="sp-tag">Label</label><select id="sp-tag">${["", ...TAGS].map((t) => html`<option value="${t}" ${raw(t === state.tag ? "selected" : "")}>${t || "No label"}</option>`)}<option value="__custom">Your own words…</option></select></div>
        <div class="field" data-custom hidden><label for="sp-own">Your label</label><input id="sp-own" maxlength="26" placeholder="e.g. Early bird ends Friday"></div>
        <div class="field"><label for="sp-title">Headline</label><input id="sp-title" maxlength="90" value="${e.title}"><span class="hint">Shorter reads bigger. The event name by default.</span></div>
      </div>
      <div class="row">
        <label class="check"><input type="checkbox" id="sp-price" checked><span>Show the price</span></label>
        <label class="check"><input type="checkbox" id="sp-qr" checked><span>Show the QR code to the event page</span></label>
      </div>
      ${!e.image_upload_id ? html`<p class="callout warn mb-0 small">This event has no poster yet, so the posts use a TicketRoom background. Posts look best with the organiser's poster.</p>` : ""}
    </section>
    <div class="social-grid mt">${FORMATS.map((f) => html`<figure class="card social-card" data-fmt="${f.key}">
      <canvas class="social-canvas social-${f.key}" aria-label="${f.name} preview"></canvas>
      <figcaption class="row between"><span><strong>${f.name}</strong> <span class="small muted">${f.size}</span><br><span class="tiny muted">${f.hint}</span></span>
        <button class="btn btn-dark btn-sm" data-dl="${f.key}">Download PNG</button></figcaption></figure>`)}</div>
    <section class="card stack mt"><div class="card-title"><h3 class="mb-0">Caption</h3><button class="btn btn-ghost btn-sm" data-copy>Copy</button></div>
      <textarea id="sp-caption" rows="6"></textarea><p class="tiny muted mb-0">Edit before you post. The link opens the event page with tickets.</p></section>`);

  const data = () => ({ img, qr: state.showQr ? qr : null, title: state.title || e.title, tag: state.tag, free: d.free, soldOut: d.soldOut,
    hidePrice: !state.showPrice || d.priceFromCents == null, priceText: d.priceFromCents != null ? randText(d.priceFromCents) : "", when: whenText(e.starts_at),
    where: [e.venue_name, e.city].filter(Boolean).join(", "), cta: shortUrl });
  const paint = () => FORMATS.forEach((f) => draw($(`[data-fmt="${f.key}"] canvas`, main), f, data()));
  paint();
  $("#sp-caption").value = caption();

  const tagSel = $("#sp-tag"), own = $("#sp-own");
  tagSel.addEventListener("change", () => { const c = tagSel.value === "__custom"; $("[data-custom]").hidden = !c; state.tag = c ? own.value.trim() : tagSel.value; paint(); if (c) own.focus(); });
  own.addEventListener("input", () => { state.tag = own.value.trim(); paint(); });
  $("#sp-title").addEventListener("input", (ev) => { state.title = ev.target.value.trim(); paint(); });
  $("#sp-price").addEventListener("change", (ev) => { state.showPrice = ev.target.checked; paint(); });
  $("#sp-qr").addEventListener("change", (ev) => { state.showQr = ev.target.checked; paint(); });
  const save = (key) => new Promise((ok) => $(`[data-fmt="${key}"] canvas`, main).toBlob((b) => {
    const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `ticketroom-${e.slug}-${key}.png`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); ok();
  }, "image/png"));
  $$("[data-dl]", main).forEach((b) => b.addEventListener("click", () => save(b.dataset.dl)));
  $("[data-all]", main).addEventListener("click", async () => { for (const f of FORMATS) { await save(f.key); await new Promise((r) => setTimeout(r, 350)); } toast("Three posts downloaded.", "good"); });
  $("[data-copy]", main).addEventListener("click", async () => { try { await navigator.clipboard.writeText($("#sp-caption").value); toast("Caption copied.", "good"); } catch { $("#sp-caption").select(); } });
}
