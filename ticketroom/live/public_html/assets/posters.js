// Free poster templates for organisers (organiser portal, Poster templates).
// Drawn in the browser on a canvas from the event's own details. Nothing
// leaves the browser until the organiser downloads a file or sets it as the
// event poster. Thirteen designs, nine colour sets, five sizes, an optional photo
// and the event's QR code. The helpers come from organiser.js (one copy of
// core.js).
const TZ = "Africa/Johannesburg";
import { storyKit, STORY } from "./storyvideo.js?build=2026-10-22-phases";
import { PAPER, posterPdf, saveFile } from "./printpdf.js?build=2026-10-22-phases";

export const POSTER_FORMATS = [
  { key: "print", name: "Print poster", size: "A5 to A2", w: 2480, h: 3508, hint: "Download a PDF at the exact paper size for printing, or a picture (300 dpi at A4)." },
  { key: "event", name: "Event page", size: "1600 × 900", w: 1600, h: 900, hint: "The picture on your event page and event cards." },
  { key: "feed", name: "Feed post", size: "1080 × 1350", w: 1080, h: 1350, hint: "Instagram and Facebook feed" },
  { key: "story", name: "Story", size: "1080 × 1920", w: 1080, h: 1920, hint: "Stories, Reels, WhatsApp Status, TikTok" },
  { key: "square", name: "Square", size: "1080 × 1080", w: 1080, h: 1080, hint: "X, LinkedIn, WhatsApp" },
];
export const PALETTES = [
  { key: "night", name: "Night", bg: "#0B1D3F", deep: "#050E24", ink: "#FFFFFF", soft: "#C9D5EA", accent: "#F2A93B", onAccent: "#0B1D3F" },
  { key: "coral", name: "Coral", bg: "#1D1A2F", deep: "#100E1C", ink: "#FFFFFF", soft: "#D8D2EC", accent: "#FF6F5E", onAccent: "#1D1A2F" },
  { key: "forest", name: "Forest", bg: "#0F2B22", deep: "#071812", ink: "#F4F8EF", soft: "#CDE2D5", accent: "#B9E04C", onAccent: "#0F2B22" },
  { key: "plum", name: "Plum", bg: "#2B1239", deep: "#170820", ink: "#FFF8EE", soft: "#E3D0EC", accent: "#F5C85C", onAccent: "#2B1239" },
  { key: "ocean", name: "Ocean", bg: "#06343F", deep: "#021C23", ink: "#FFFFFF", soft: "#C8E7EA", accent: "#41D3CB", onAccent: "#06343F" },
  { key: "paper", name: "Paper", bg: "#F5EFE3", deep: "#E6DCC7", ink: "#1C1B19", soft: "#4F4A41", accent: "#C93F24", onAccent: "#FFFFFF", light: true },
  { key: "jacaranda", name: "Jacaranda", bg: "#2E2260", deep: "#1A133D", ink: "#FFFFFF", soft: "#D9D0F5", accent: "#B79CFF", onAccent: "#1A133D" },
  { key: "sunrise", name: "Sunrise", bg: "#FFF3E3", deep: "#F6DEC2", ink: "#2A160C", soft: "#5A4033", accent: "#E4572E", onAccent: "#FFFFFF", light: true },
  { key: "mono", name: "Black ink", bg: "#FFFFFF", deep: "#E9E9E9", ink: "#111111", soft: "#3D3D3D", accent: "#111111", onAccent: "#FFFFFF", light: true },
];
const TAGS = ["Tickets on sale", "Just announced", "Selling fast", "Last tickets", "This weekend", "Tonight", "Free entry"];

// ---------------------------------------------------------------- drawing kit
let fontsReady = null;
function loadFonts() {
  if (fontsReady) return fontsReady;
  const faces = [[500, "inter-500"], [800, "inter-800"], [900, "inter-900"]].map(([w, f]) => new FontFace("TR Inter", `url(/assets/fonts/${f}.woff2)`, { weight: String(w) }));
  fontsReady = Promise.all(faces.map((f) => f.load().then((x) => document.fonts.add(x)).catch(() => null)));
  return fontsReady;
}
const font = (weight, size) => `${weight} ${Math.round(size)}px "TR Inter", Inter, "Segoe UI", Arial, sans-serif`;
const track = (g, px) => { if ("letterSpacing" in g) g.letterSpacing = `${px}px`; };
function rr(g, x, y, w, h, r) { r = Math.max(0, Math.min(r, w / 2, h / 2)); g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
const loadImage = (src) => new Promise((ok) => { if (!src) return ok(null); const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
function cover(g, img, x, y, w, h) {
  const s = Math.max(w / img.width, h / img.height), sw = w / s, sh = h / s;
  g.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
}
function contain(g, img, x, y, w, h) {
  const s = Math.min(w / img.width, h / img.height), dw = img.width * s, dh = img.height * s;
  g.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}
// The whole poster, never cropped: a blurred, darker copy of it fills the space around it.
function whole(g, img, x, y, w, h) {
  const c = document.createElement("canvas"); c.width = 32; c.height = Math.max(1, Math.round((32 * h) / w));
  cover(c.getContext("2d"), img, 0, 0, c.width, c.height);
  g.save(); g.imageSmoothingEnabled = true; g.drawImage(c, x, y, w, h); g.fillStyle = "rgba(7,19,48,0.45)"; g.fillRect(x, y, w, h); g.restore();
  contain(g, img, x, y, w, h);
}
// Words into at most maxLines lines no wider than maxW, shrinking the size to fit.
function fit(g, text, { weight, size, min, maxW, maxLines, spacing = 0 }) {
  const wrap = (s) => {
    g.font = font(weight, s); track(g, spacing * s);
    const lines = []; let cur = "";
    for (const word of String(text).trim().split(/\s+/)) { const t = cur ? `${cur} ${word}` : word; if (cur && g.measureText(t).width > maxW) { lines.push(cur); cur = word; } else cur = t; }
    if (cur) lines.push(cur);
    return lines;
  };
  for (let s = size; s >= min; s -= Math.max(1, size / 60)) {
    const lines = wrap(s);
    if (lines.length <= maxLines && lines.every((l) => g.measureText(l).width <= maxW)) return { size: s, lines, lh: s * 1.04 };
  }
  const lines = wrap(min);
  const keep = lines.slice(0, maxLines);
  const last = keep.length - 1;
  if (lines.length > maxLines || g.measureText(keep[last]).width > maxW) { let l = keep[last]; while (l.length > 1 && g.measureText(l + "...").width > maxW) l = l.slice(0, -1); keep[last] = l.trimEnd() + "..."; }
  return { size: min, lines: keep, lh: min * 1.04 };
}
function lines(g, t, x, y, color) { g.fillStyle = color; t.lines.forEach((l, i) => g.fillText(l, x, y + t.size + i * t.lh)); return t.lines.length * t.lh; }
function pill(g, text, x, y, size, bg, fg, align = "left") {
  g.font = font(800, size); track(g, size * 0.06);
  const w = g.measureText(text.toUpperCase()).width + size * 1.6, h = size * 2;
  const left = align === "center" ? x - w / 2 : x;
  g.fillStyle = bg; rr(g, left, y, w, h, h / 2); g.fill();
  g.fillStyle = fg; g.textAlign = "left"; g.fillText(text.toUpperCase(), left + size * 0.8, y + size * 1.36);
  track(g, 0); g.textAlign = align;
  return { w, h };
}
// The photo, or a quiet pattern in the palette when there is none.
function picture(g, img, x, y, w, h, p, r = 0, kind = "stripes") {
  g.save(); rr(g, x, y, w, h, r); g.clip();
  if (img) whole(g, img, x, y, w, h);
  else {
    g.fillStyle = p.deep; g.fillRect(x, y, w, h);
    g.globalAlpha = p.light ? 0.5 : 0.22; g.strokeStyle = p.accent; g.lineWidth = Math.max(2, Math.min(w, h) / 40);
    if (kind === "rings") for (let i = 1; i < 9; i++) { g.beginPath(); g.arc(x + w * 0.85, y + h * 0.2, (Math.max(w, h) / 7) * i, 0, Math.PI * 2); g.stroke(); }
    else for (let i = -h; i < w + h; i += g.lineWidth * 4) { g.beginPath(); g.moveTo(x + i, y); g.lineTo(x + i - h, y + h); g.stroke(); }
    g.globalAlpha = 1;
  }
  g.restore();
}
function qrTile(g, qr, x, y, s, p, label) {
  g.fillStyle = "#FFFFFF"; rr(g, x, y, s, s, s * 0.08); g.fill();
  if (qr) g.drawImage(qr, x + s * 0.07, y + s * 0.07, s * 0.86, s * 0.86);
  if (label) { g.font = font(800, s * 0.1); track(g, s * 0.004); g.fillStyle = p.ink; g.textAlign = "center"; g.fillText(label, x + s / 2, y + s * 1.17); g.textAlign = "left"; track(g, 0); }
}

// ---------------------------------------------------------------- the event in words
const fmt = (iso, o) => new Intl.DateTimeFormat("en-ZA", { timeZone: TZ, ...o }).format(new Date(iso));
const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const andList = (a) => (a.length < 2 ? a[0] || "" : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);
// A run club, tour or attraction: the days and times of its daily calendar.
export function dailyOf(e) {
  let c = null;
  try { c = e && e.format && e.format !== "event" && e.schedule_json ? JSON.parse(e.schedule_json) : null; } catch { c = null; }
  if (!c || !Array.isArray(c.days) || !c.days.length) return null;
  const days = [...new Set(c.days.map(Number))].filter((n) => n >= 1 && n <= 7).sort((a, b) => a - b);
  const key = days.join("");
  const short = key === "1234567" ? "Every day" : key === "12345" ? "Weekdays" : key === "67" ? "Weekends" : andList(days.map((n) => WD[n - 1]));
  const times = Array.isArray(c.times) ? c.times.filter((t) => /^\d{2}:\d{2}$/.test(t)) : [];
  return { days, times, short, hours: c.opens && c.closes ? `${c.opens} to ${c.closes}` : "", until: c.until || "" };
}
export function whenOf(e) {
  const s = e.starts_at, f = e.ends_at || e.starts_at;
  const num = (o) => Number(fmt(s, o));
  const parts = { y: num({ year: "numeric" }), m: num({ month: "numeric" }), n: num({ day: "numeric" }) };
  const daily = dailyOf(e);
  if (daily) {
    return { day: fmt(s, { day: "numeric" }), mon: fmt(s, { month: "short" }).replace(".", "").toUpperCase(), weekday: fmt(s, { weekday: "long" }), parts, monthYear: fmt(s, { month: "long", year: "numeric" }),
      date: daily.until ? `${daily.short} until ${fmt(`${daily.until}T12:00:00Z`, { day: "numeric", month: "long" })}` : daily.short,
      time: daily.times.length ? `Sessions at ${andList(daily.times)}` : daily.hours ? `Open ${daily.hours}` : "Any time on the day" };
  }
  const sameDay = fmt(s, { day: "numeric", month: "numeric", year: "numeric" }) === fmt(f, { day: "numeric", month: "numeric", year: "numeric" });
  const time = (iso) => fmt(iso, { hour: "2-digit", minute: "2-digit", hour12: false });
  return {
    day: fmt(s, { day: "numeric" }), mon: fmt(s, { month: "short" }).replace(".", "").toUpperCase(), weekday: fmt(s, { weekday: "long" }), parts, monthYear: fmt(s, { month: "long", year: "numeric" }),
    date: sameDay ? fmt(s, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : `${fmt(s, { day: "numeric", month: "long" })} to ${fmt(f, { day: "numeric", month: "long", year: "numeric" })}`,
    time: sameDay ? `${time(s)} to ${time(f)}` : `From ${time(s)}`,
  };
}
const rand = (c) => `R${(c / 100).toLocaleString("en-ZA", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 }).replace(/[\s,]/g, " ")}`;
export function priceOf(e, types = []) {
  if (Number(e.is_free) === 1 || e.is_free === true) return "Free entry";
  const paid = types.filter((t) => t.status !== "hidden" && Number(t.price_cents) > 0).map((t) => Number(t.price_cents));
  return paid.length ? `Tickets from ${rand(Math.min(...paid))}` : "";
}

// ---------------------------------------------------------------- the shared text layout
// Lays out the tag, title, extra line, date, time, venue, price, QR code and
// link inside box; the details sit at the bottom and the title takes the rest.
function textBlock(g, d, p, box, o = {}) {
  const u = box.u, center = o.align === "center";
  const X = center ? box.x + box.w / 2 : box.x;
  const bottom = box.y + box.h;
  g.textAlign = center ? "center" : "left"; g.textBaseline = "alphabetic";
  const qrS = d.qr ? Math.min(o.qrMax || u * 24, box.w * (center ? 0.42 : 0.3)) : 0;
  const metaW = center ? box.w : box.w - (qrS ? qrS + u * 4 : 0);
  // Bottom up: the link, then the details, then the QR code beside (or above) them.
  let yb = bottom;
  if (d.link) {
    const t = fit(g, d.link, { weight: 500, size: u * 2.5, min: u * 1.6, maxW: box.w, maxLines: 1 });
    yb -= t.size * 1.2; lines(g, t, X, yb - t.size * 0.2, o.soft || p.soft);
    yb -= u * 2.6;
  }
  const rows = [
    [d.when.date, 800, u * 4.2, o.dateColor || p.accent],
    [d.when.time, 500, u * 3.4, o.soft || p.soft],
    [d.place, 500, u * 3.4, o.soft || p.soft],
  ].filter((r) => r[0]);
  const fitted = rows.map(([text, w, s, c]) => ({ w, c, t: fit(g, text, { weight: w, size: s, min: s * 0.62, maxW: metaW, maxLines: text === d.place ? 2 : 1 }) }));
  const detailsH = fitted.reduce((n, f) => n + f.t.lines.length * f.t.lh + u * 0.8, 0);
  const priceH = d.price ? u * 3.2 * 2 + u * 2 : 0;
  const blockH = detailsH + priceH;
  const yTop = yb - blockH;
  let qTop = yTop;
  if (qrS && !center) {
    qTop = Math.min(yTop, yb - qrS * 1.24);
    qrTile(g, d.qrImg, box.x + box.w - qrS, qTop, qrS, { ...p, ink: o.ink || p.ink }, "SCAN FOR TICKETS");
  }
  let y = yTop;
  if (d.price) { pill(g, d.price, X, y, u * 3.2, o.priceBg || p.accent, o.priceFg || p.onAccent, center ? "center" : "left"); y += priceH; }
  for (const f of fitted) { g.textAlign = center ? "center" : "left"; g.font = font(f.w, f.t.size); track(g, 0); y += lines(g, f.t, X, y, f.c) + u * 0.8; }
  let limit = qTop - u * 4;
  if (qrS && center) {
    const qy = yTop - qrS * 1.28;
    qrTile(g, d.qrImg, X - qrS / 2, qy, qrS, { ...p, ink: o.ink || p.ink }, "SCAN FOR TICKETS");
    limit = qy - u * 4;
  }
  // Top down: the tag, the title, the extra line.
  let yt = box.y;
  if (d.tag) { yt += pill(g, d.tag, X, yt, u * (o.tagSize || 2.8), o.tagBg || p.accent, o.tagFg || p.onAccent, center ? "center" : "left").h + u * 3.4; g.textAlign = center ? "center" : "left"; }
  // The title takes the room left: the largest size whose lines (and the extra line) fit.
  const title = o.upper ? d.title.toUpperCase() : d.title;
  const weight = o.titleWeight || 900, spacing = o.upper ? 0.01 : -0.02;
  const barH = o.bar ? u * 3.4 : 0;
  const avail = limit - yt;
  const wrapAt = (text, w, size, sp) => {
    g.font = font(w, size); track(g, sp * size);
    const out = []; let cur = "";
    for (const word of String(text).trim().split(/\s+/)) { const t = cur ? `${cur} ${word}` : word; if (cur && g.measureText(t).width > box.w) { out.push(cur); cur = word; } else cur = t; }
    if (cur) out.push(cur);
    return out.every((l) => g.measureText(l).width <= box.w) ? out : null;
  };
  let t = null, extra = null;
  const start = u * (o.titleSize || 12) * (box.h / box.w > 1.5 ? 1.2 : 1);
  for (let sz = start; sz >= u * 4.2 && !t; sz *= 0.95) {
    const tl = wrapAt(title, weight, sz, spacing);
    if (!tl || tl.length > (o.titleLines || 4)) continue;
    let ex = null;
    if (d.extra) { const es = Math.max(u * 2.4, Math.min(u * 3.6, sz * 0.34)); const el = wrapAt(d.extra, 500, es, 0); if (el && el.length <= 2) ex = { size: es, lines: el, lh: es * 1.25 }; }
    const need = tl.length * sz * 1.04 + barH + (ex ? ex.lines.length * ex.lh + u * 2.4 : 0);
    if (need <= avail) { t = { size: sz, lines: tl, lh: sz * 1.04 }; extra = ex; }
  }
  if (!t) t = fit(g, title, { weight, size: u * 4.2, min: u * 3.2, maxW: box.w, maxLines: Math.max(1, Math.floor((avail - barH) / (u * 3.4))), spacing });
  g.font = font(weight, t.size); track(g, spacing * t.size);
  yt += lines(g, t, X, yt, o.ink || p.ink); track(g, 0);
  if (o.bar) { g.fillStyle = p.accent; g.fillRect(center ? X - u * 9 : X, yt + u * 2, u * 18, u * 1.4); yt += barH; }
  if (extra) { g.font = font(500, extra.size); yt += u * 2.4; lines(g, extra, X, yt, o.soft || p.soft); }
  g.textAlign = "left";
}

// ---------------------------------------------------------------- the six designs
const layout = (W, H) => { const u = Math.min(W, H) / 100; return { u, land: W / H > 1.3, pad: u * 7 }; };
export const TEMPLATES = [
  { key: "headline", name: "Headline", note: "A big title with your photo in a frame", draw(g, W, H, d, p) {
    const { u, land, pad } = layout(W, H);
    g.fillStyle = p.bg; g.fillRect(0, 0, W, H);
    if (land) {
      picture(g, d.photo, W * 0.56, 0, W * 0.44, H, p, 0);
      textBlock(g, d, p, { x: pad, y: pad, w: W * 0.56 - pad * 1.6, h: H - pad * 2, u }, { bar: true, qrMax: u * 22 });
    } else {
      const ph = d.photo || H / W > 1.2 ? H * (H / W > 1.5 ? 0.34 : 0.3) : 0;
      if (ph) picture(g, d.photo, pad, pad, W - pad * 2, ph, p, u * 3);
      textBlock(g, d, p, { x: pad, y: pad + (ph ? ph + u * 5 : 0), w: W - pad * 2, h: H - pad * 2 - (ph ? ph + u * 5 : 0), u }, { bar: true });
    }
  } },
  { key: "photo", name: "Full photo", note: "Your photo across the whole poster", draw(g, W, H, d, p) {
    const { u, land, pad } = layout(W, H);
    picture(g, d.photo, 0, 0, W, H, p, 0, "rings");
    const grad = land ? g.createLinearGradient(0, 0, W * 0.75, 0) : g.createLinearGradient(0, H * 0.18, 0, H);
    grad.addColorStop(0, p.light ? "rgba(245,239,227,.96)" : hexA(p.deep, 0.94)); grad.addColorStop(land ? 0.55 : 0.55, p.light ? "rgba(245,239,227,.8)" : hexA(p.deep, 0.78)); grad.addColorStop(1, p.light ? "rgba(245,239,227,0)" : hexA(p.deep, land ? 0 : 0.2));
    if (land) { g.fillStyle = grad; g.fillRect(0, 0, W, H); } else {
      const g2 = g.createLinearGradient(0, 0, 0, H); g2.addColorStop(0, hexA(p.light ? "#F5EFE3" : p.deep, 0)); g2.addColorStop(0.35, hexA(p.light ? "#F5EFE3" : p.deep, 0.55)); g2.addColorStop(0.62, hexA(p.light ? "#F5EFE3" : p.deep, 0.92)); g2.addColorStop(1, hexA(p.light ? "#F5EFE3" : p.deep, 0.97));
      g.fillStyle = g2; g.fillRect(0, 0, W, H);
    }
    if (land) textBlock(g, d, p, { x: pad, y: pad, w: W * 0.55 - pad, h: H - pad * 2, u }, { qrMax: u * 22 });
    else textBlock(g, d, p, { x: pad, y: H * 0.3, w: W - pad * 2, h: H * 0.7 - pad, u }, { titleSize: 11 });
  } },
  { key: "ticket", name: "Ticket", note: "Your event as a big admission ticket", draw(g, W, H, d, p) {
    const { u, land } = layout(W, H);
    g.fillStyle = p.deep; g.fillRect(0, 0, W, H);
    g.globalAlpha = 0.07; g.fillStyle = p.accent; for (let i = 0; i < 6; i++) { g.beginPath(); g.arc(W * (i % 2 ? 0.95 : 0.05), H * (i / 5), u * 18, 0, Math.PI * 2); g.fill(); } g.globalAlpha = 1;
    const m = u * 6, x = m, y = m, w = W - m * 2, h = H - m * 2, r = u * 4;
    const tearAt = land ? x + w * 0.7 : y + h * 0.78;
    // The ticket: rounded card with two notches where the stub tears off.
    g.save(); rr(g, x, y, w, h, r); g.clip(); g.fillStyle = p.bg; g.fillRect(x, y, w, h);
    const ph = land ? 0 : (d.photo ? h * 0.3 : h * 0.14);
    if (land) picture(g, d.photo, x, y, w * 0.28, h, p, 0); else picture(g, d.photo, x, y, w, ph, p, 0);
    g.globalCompositeOperation = "destination-out"; g.beginPath();
    if (land) { g.arc(tearAt, y, u * 3.4, 0, Math.PI * 2); g.arc(tearAt, y + h, u * 3.4, 0, Math.PI * 2); } else { g.arc(x, tearAt, u * 3.4, 0, Math.PI * 2); g.arc(x + w, tearAt, u * 3.4, 0, Math.PI * 2); }
    g.fill(); g.globalCompositeOperation = "source-over";
    g.setLineDash([u * 1.6, u * 1.4]); g.strokeStyle = hexA(p.soft, 0.6); g.lineWidth = u * 0.5; g.beginPath();
    if (land) { g.moveTo(tearAt, y + u * 5); g.lineTo(tearAt, y + h - u * 5); } else { g.moveTo(x + u * 5, tearAt); g.lineTo(x + w - u * 5, tearAt); }
    g.stroke(); g.setLineDash([]); g.restore();
    // The stub: date and QR code.
    const qd = { ...d, qr: false, link: "", price: "" };
    if (land) {
      textBlock(g, qd, p, { x: x + w * 0.28 + u * 5, y: y + u * 6, w: tearAt - (x + w * 0.28) - u * 10, h: h - u * 12, u }, { qrMax: 0 });
      stub(g, d, p, tearAt, y, x + w - tearAt, h, u);
    } else {
      textBlock(g, qd, p, { x: x + u * 6, y: y + ph + u * 6, w: w - u * 12, h: tearAt - (y + ph) - u * 11, u }, { titleSize: 10.5 });
      stub(g, d, p, x, tearAt, w, y + h - tearAt, u);
    }
  } },
  { key: "date", name: "Big date", note: "The date leads, for gigs and club nights", draw(g, W, H, d, p) {
    const { u, land, pad } = layout(W, H);
    g.fillStyle = p.bg; g.fillRect(0, 0, W, H);
    const dw = land ? W * 0.36 : W, dh = land ? H : H * (d.photo ? 0.3 : 0.27);
    g.fillStyle = p.accent; g.fillRect(0, 0, dw, dh);
    if (d.photo) { g.save(); g.globalAlpha = 0.22; picture(g, d.photo, 0, 0, dw, dh, p, 0); g.restore(); }
    g.fillStyle = p.onAccent; g.textAlign = "left";
    const big = Math.min(dh * (land ? 0.42 : 0.62), dw * 0.5);
    g.font = font(900, big); track(g, -0.04 * big); g.fillText(d.when.day, pad * 0.9, (land ? H * 0.5 : dh - pad * 0.7));
    const dayW = g.measureText(d.when.day).width; track(g, 0);
    g.font = font(900, big * 0.32); g.fillText(d.when.mon, land ? pad * 0.9 : pad * 0.9 + dayW + u * 3, land ? H * 0.5 + big * 0.42 : dh - pad * 0.7 - big * 0.38);
    g.font = font(800, big * 0.16); g.fillText(d.when.weekday.toUpperCase(), land ? pad * 0.9 : pad * 0.9 + dayW + u * 3, land ? H * 0.5 + big * 0.62 : dh - pad * 0.7);
    const box = land ? { x: dw + pad * 0.8, y: pad, w: W - dw - pad * 1.6, h: H - pad * 2, u } : { x: pad, y: dh + pad * 0.8, w: W - pad * 2, h: H - dh - pad * 1.6, u };
    textBlock(g, d, p, box, { upper: true, titleSize: land ? 10 : 11, qrMax: land ? u * 20 : u * 22, dateColor: p.ink });
  } },
  { key: "minimal", name: "Minimal", note: "Calm and centred, for talks, dinners and the arts", draw(g, W, H, d, p) {
    const { u, land, pad } = layout(W, H);
    g.fillStyle = p.bg; g.fillRect(0, 0, W, H);
    g.strokeStyle = p.accent; g.lineWidth = u * 0.5; g.strokeRect(u * 4, u * 4, W - u * 8, H - u * 8);
    if (land) {
      const pw = W * 0.38;
      picture(g, d.photo, u * 4, u * 4, pw, H - u * 8, p, 0, "rings");
      textBlock(g, d, p, { x: u * 4 + pw + pad * 0.8, y: pad, w: W - pw - u * 8 - pad * 1.6, h: H - pad * 2, u }, { align: "center", titleWeight: 800, titleSize: 8.5, qrMax: u * 17 });
    } else {
      let top = pad * 1.1;
      if (d.photo) { const s = Math.min(W * 0.46, H * 0.24); g.save(); g.beginPath(); g.arc(W / 2, top + s / 2, s / 2, 0, Math.PI * 2); g.clip(); cover(g, d.photo, W / 2 - s / 2, top, s, s); g.restore(); g.beginPath(); g.arc(W / 2, top + s / 2, s / 2 + u * 1.2, 0, Math.PI * 2); g.stroke(); top += s + u * 6; }
      textBlock(g, d, p, { x: pad * 1.1, y: top, w: W - pad * 2.2, h: H - top - pad * 1.1, u }, { align: "center", titleWeight: 800, titleSize: 9.5, qrMax: u * 20 });
    }
  } },
  { key: "festival", name: "Festival", note: "Bold shapes and colour, for festivals and big days out", draw(g, W, H, d, p) {
    const { u, land, pad } = layout(W, H);
    g.fillStyle = p.deep; g.fillRect(0, 0, W, H);
    const S = Math.max(W, H);
    const blob = (x, y, r, c, a) => { g.globalAlpha = a; g.fillStyle = c; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1; };
    blob(W * 0.95, H * 0.02, S * 0.36, p.accent, 0.95); blob(W * 0.05, H * (land ? 1 : 0.62), S * 0.2, p.soft, 0.16); blob(W * 0.82, H * (land ? 0.95 : 0.5), S * 0.09, p.accent, 0.5);
    if (d.photo) { const s = land ? H * 0.62 : W * 0.5, cx = land ? W * 0.78 : W * 0.68, cy = land ? H * 0.42 : H * 0.2 + s * 0.1; g.save(); g.beginPath(); g.arc(cx, cy, s / 2, 0, Math.PI * 2); g.clip(); cover(g, d.photo, cx - s / 2, cy - s / 2, s, s); g.restore(); g.strokeStyle = p.ink; g.lineWidth = u * 1.2; g.beginPath(); g.arc(cx, cy, s / 2 + u * 1.6, 0, Math.PI * 2); g.stroke(); }
    const box = land ? { x: pad, y: pad, w: W * 0.55 - pad, h: H - pad * 2, u } : { x: pad, y: d.photo ? H * 0.46 : H * 0.4, w: W - pad * 2, h: H * (d.photo ? 0.54 : 0.6) - pad, u };
    textBlock(g, d, p, box, { upper: true, titleSize: 11.5, tagBg: p.ink, tagFg: p.deep });
  } },
];
function stub(g, d, p, x, y, w, h, u) {
  const tall = w < h;
  g.textAlign = "left";
  if (tall) {
    const s = Math.min(w * 0.62, u * 22);
    if (d.qr) qrTile(g, d.qrImg, x + (w - s) / 2, y + h - s * 1.24 - u * 4, s, p, "SCAN FOR TICKETS");
    const tx = x + u * 4, maxW = w - u * 8;
    let ty = y + u * 6;
    if (d.price) { pill(g, d.price, tx, ty, Math.min(u * 2.8, maxW / 12), p.accent, p.onAccent); ty += u * 7.4; }
    g.textAlign = "left";
    const t = fit(g, `${d.when.day} ${d.when.mon}`, { weight: 900, size: u * 8, min: u * 4, maxW, maxLines: 1 });
    ty += lines(g, t, tx, ty, p.ink);
    if (d.link) { const l = fit(g, d.link, { weight: 500, size: u * 2.2, min: u * 1.5, maxW, maxLines: 3 }); lines(g, l, tx, ty + u * 1.2, p.soft); }
    return;
  }
  const s = Math.min(h * 0.62, u * 22);
  if (d.qr) qrTile(g, d.qrImg, x + w - s - u * 6, y + (h - s * 1.18) / 2, s, p, "SCAN FOR TICKETS");
  const tx = x + u * 6, maxW = w - (d.qr ? s + u * 16 : u * 12);
  const pillS = Math.min(u * 2.8, h * 0.085), dateS = Math.min(u * 7, h * 0.26), linkS = Math.min(u * 2.2, h * 0.065);
  const blockH = (d.price ? pillS * 2 + h * 0.06 : 0) + dateS * 1.04 + (d.link ? linkS * 1.6 : 0);
  let ty = y + (h - blockH) / 2;
  if (d.price) { pill(g, d.price, tx, ty, pillS, p.accent, p.onAccent); ty += pillS * 2 + h * 0.06; }
  g.textAlign = "left";
  const t = fit(g, `${d.when.day} ${d.when.mon}`, { weight: 900, size: dateS, min: dateS * 0.6, maxW, maxLines: 1 });
  ty += lines(g, t, tx, ty, p.ink);
  if (d.link) { const l = fit(g, d.link, { weight: 500, size: linkS, min: linkS * 0.7, maxW, maxLines: 1 }); lines(g, l, tx, ty + linkS * 0.4, p.soft); }
}
function hexA(hex, a) { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; }

// ---------------------------------------------------------------- seven more designs
// The details (date, time, place, price, QR code, link) under a design's own artwork.
const details = (g, d, p, box, o = {}) => textBlock(g, { ...d, title: "", tag: "" }, p, box, o);
const artH = (W, H) => H * (H / W >= 1.6 ? 0.44 : H / W >= 1.35 ? 0.38 : H / W >= 1.15 ? 0.3 : 0.24);
// Same marks every time a design is drawn (preview, thumbnail and file match).
function seeded(n) { let s = n >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
// Centred lines, returning the height used.
function centred(g, t, x, y, color, weight, spacing = 0) { g.font = font(weight, t.size); track(g, spacing * t.size); g.textAlign = "center"; const h = lines(g, t, x, y, color); track(g, 0); g.textAlign = "left"; return h; }
// A photo as a screen of dots in the accent colour (light parts on dark colours, dark parts on light ones).
function halftone(g, img, x, y, w, h, p, cell) {
  g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
  g.fillStyle = p.deep; g.fillRect(x, y, w, h);
  const cols = Math.ceil(w / cell) + 1, rows = Math.ceil(h / cell) + 1;
  let px = null;
  if (img) { const c = document.createElement("canvas"); c.width = cols; c.height = rows; const cg = c.getContext("2d", { willReadFrequently: true }); cover(cg, img, 0, 0, cols, rows); try { px = cg.getImageData(0, 0, cols, rows).data; } catch { px = null; } }
  g.fillStyle = p.accent;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    let v;
    if (px) { const k = (j * cols + i) * 4, lum = (0.299 * px[k] + 0.587 * px[k + 1] + 0.114 * px[k + 2]) / 255; v = p.light ? 1 - lum : lum; }
    else v = Math.max(0, 1 - Math.hypot(i / cols - 0.82, (j / rows - 0.2) * (h / w)) * 1.5);
    const r = cell * 0.56 * Math.sqrt(v);
    if (r > cell * 0.05) { g.beginPath(); g.arc(x + (i + (j % 2 ? 0 : 0.5)) * cell, y + (j + 0.5) * cell, r, 0, Math.PI * 2); g.fill(); }
  }
  g.restore();
}
// The date's year, month and day (today if the data has none).
const partsOf = (d) => d.when.parts || (() => { const t = new Date(); return { y: t.getFullYear(), m: t.getMonth() + 1, n: t.getDate() }; })();
const monthOf = (d) => d.when.monthYear || new Date(Date.UTC(partsOf(d).y, partsOf(d).m - 1, 15)).toLocaleDateString("en-ZA", { month: "long", year: "numeric" });
function monthGrid(g, d, p, x, y, w, h, u) {
  const { y: yr, m, n } = partsOf(d);
  const first = (new Date(Date.UTC(yr, m - 1, 1)).getUTCDay() + 6) % 7, days = new Date(Date.UTC(yr, m, 0)).getUTCDate();
  const weeks = Math.ceil((first + days) / 7), cw = w / 7, head = Math.min(u * 7, h * 0.16), ch = Math.min(cw * 0.78, (h - head * 1.6) / (weeks + 0.4));
  g.textAlign = "left"; g.font = font(900, head * 0.62); track(g, head * 0.04); g.fillStyle = p.ink; g.fillText(monthOf(d).toUpperCase(), x, y + head * 0.62); track(g, 0);
  const gy = y + head * 1.5;
  g.textAlign = "center"; g.font = font(800, Math.min(cw * 0.26, ch * 0.34)); g.fillStyle = p.soft;
  "MTWTFSS".split("").forEach((c, i) => g.fillText(c, x + cw * (i + 0.5), gy));
  for (let k = 0; k < days; k++) {
    const i = (first + k) % 7, row = Math.floor((first + k) / 7), cx = x + cw * (i + 0.5), cy = gy + ch * (row + 0.95);
    const on = k + 1 === n;
    if (on) { g.fillStyle = p.accent; g.beginPath(); g.arc(cx, cy - ch * 0.12, Math.min(cw, ch) * 0.46, 0, Math.PI * 2); g.fill(); }
    g.font = font(on ? 900 : 500, Math.min(cw * 0.3, ch * 0.4)); g.fillStyle = on ? p.onAccent : hexA(p.ink, 0.72); g.fillText(String(k + 1), cx, cy);
  }
  g.textAlign = "left";
  return head * 1.5 + ch * (weeks + 0.4);
}
// The week of a one-off date: seven tiles with the day ringed (for square posters, where a month is too small to read).
function weekOf(g, d, p, x, y, w, h, u) {
  const { y: yr, m, n } = partsOf(d), day = Date.UTC(yr, m - 1, n), dow = (new Date(day).getUTCDay() + 6) % 7;
  const gap = Math.max(u * 0.8, w * 0.012), s = Math.min((w - gap * 6) / 7, h - u * 6), head = u * 3;
  g.textAlign = "left"; g.font = font(900, head); track(g, head * 0.06); g.fillStyle = p.ink; g.fillText(monthOf(d).toUpperCase(), x, y + head); track(g, 0);
  const ty = y + head + u * 2.4;
  ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].forEach((label, i) => {
    const tx = x + i * (s + gap), on = i === dow, date = new Date(day + (i - dow) * 864e5).getUTCDate();
    if (on) { g.fillStyle = p.accent; rr(g, tx, ty, s, s, s * 0.16); g.fill(); }
    else { g.strokeStyle = hexA(p.soft, 0.45); g.lineWidth = Math.max(2, s * 0.03); rr(g, tx + g.lineWidth / 2, ty + g.lineWidth / 2, s - g.lineWidth, s - g.lineWidth, s * 0.16); g.stroke(); }
    g.textAlign = "center"; g.fillStyle = on ? p.onAccent : hexA(p.soft, 0.75);
    g.font = font(800, s * 0.17); g.fillText(label, tx + s / 2, ty + s * 0.3);
    g.font = font(900, s * 0.4); g.fillStyle = on ? p.onAccent : p.ink; g.fillText(String(date), tx + s / 2, ty + s * 0.78);
  });
  g.textAlign = "left";
  return head + u * 2.4 + s;
}
function weekStrip(g, d, p, x, y, w, h, u) {
  const gap = Math.max(u * 0.8, w * 0.012), s = Math.min((w - gap * 6) / 7, h * 0.5);
  const on = new Set(d.daily.days);
  ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].forEach((label, i) => {
    const tx = x + i * (s + gap), active = on.has(i + 1);
    if (active) { g.fillStyle = p.accent; rr(g, tx, y, s, s, s * 0.16); g.fill(); }
    else { g.strokeStyle = hexA(p.soft, 0.45); g.lineWidth = Math.max(2, s * 0.03); rr(g, tx + g.lineWidth / 2, y + g.lineWidth / 2, s - g.lineWidth, s - g.lineWidth, s * 0.16); g.stroke(); }
    g.textAlign = "center"; g.font = font(900, s * 0.27); track(g, s * 0.01); g.fillStyle = active ? p.onAccent : hexA(p.soft, 0.7); g.fillText(label, tx + s / 2, y + s * 0.6); track(g, 0);
  });
  g.textAlign = "left";
  let used = s + u * 3;
  const times = d.daily.times.length ? d.daily.times.slice(0, 6) : (d.daily.hours ? [d.daily.hours] : []);
  if (times.length) {
    let tx = x; const size = Math.min(u * 3.2, s * 0.24);
    g.font = font(800, size); g.fillStyle = p.soft; g.fillText(d.daily.times.length ? "SESSIONS" : "OPEN", x, y + used + size); used += size * 1.9;
    for (const t of times) { const pw = pill(g, t, tx, y + used, size, hexA(p.accent, 0.18), p.ink).w; tx += pw + size * 0.6; if (tx > x + w - size * 6) break; }
    g.textAlign = "left"; used += size * 2.4;
  }
  return used;
}
function route(g, p, x, y, w, h, u, kind) {
  // Map lines first, then the route over them.
  const rnd = seeded(7), ox = x + w * 0.72, oy = y + h * 0.3;
  g.strokeStyle = hexA(p.soft, p.light ? 0.28 : 0.14); g.lineWidth = Math.max(1.5, u * 0.22);
  for (let k = 1; k <= 11; k++) {
    const base = Math.max(w, h) * 0.07 * k, a = rnd() * 6, b = rnd() * 6;
    g.beginPath();
    for (let t = 0; t <= 64; t++) { const th = (t / 64) * Math.PI * 2, r = base * (1 + 0.09 * Math.sin(3 * th + a) + 0.05 * Math.sin(5 * th + b)); const px = ox + r * Math.cos(th), py = oy + r * 0.72 * Math.sin(th); t ? g.lineTo(px, py) : g.moveTo(px, py); }
    g.closePath(); g.stroke();
  }
  const sx = x + w * 0.1, sy = y + h * 0.86, ex = x + w * 0.86, ey = y + h * 0.16;
  g.lineCap = "round"; g.lineJoin = "round"; g.strokeStyle = p.accent; g.lineWidth = u * 1.5; g.setLineDash([u * 0.1, u * 2.8]);
  g.beginPath(); g.moveTo(sx, sy);
  g.bezierCurveTo(x + w * 0.62, y + h * 1.02, x + w * 0.02, y + h * 0.42, x + w * 0.46, y + h * 0.4);
  g.bezierCurveTo(x + w * 0.86, y + h * 0.38, x + w * 0.5, y + h * 0.05, ex, ey);
  g.stroke(); g.setLineDash([]); g.lineCap = "butt";
  g.fillStyle = p.ink; g.beginPath(); g.arc(sx, sy, u * 2.2, 0, Math.PI * 2); g.fill();
  g.fillStyle = p.bg; g.beginPath(); g.arc(sx, sy, u * 0.9, 0, Math.PI * 2); g.fill();
  if (kind === "run_club") {
    // A chequered finish flag.
    const f = u * 1.6; g.fillStyle = p.ink; g.fillRect(ex - u * 0.25, ey - f * 3.2, u * 0.5, f * 3.6);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) { g.fillStyle = (i + j) % 2 ? p.bg : p.ink; g.fillRect(ex + u * 0.25 + i * f, ey - f * 3.2 + j * f, f, f); }
    g.strokeStyle = p.ink; g.lineWidth = u * 0.2; g.strokeRect(ex + u * 0.25, ey - f * 3.2, f * 3, f * 2);
    g.font = font(800, u * 2.4); track(g, u * 0.2); g.fillStyle = p.ink; g.textAlign = "left";
    g.fillText("START", sx + u * 3.6, sy + u * 0.9); g.textAlign = "right"; g.fillText("FINISH", ex - u * 1.4, ey + u * 3.6); g.textAlign = "left"; track(g, 0);
  } else {
    // A map pin at the end.
    const r = u * 2.6; g.fillStyle = p.accent; g.beginPath(); g.arc(ex, ey - r * 1.6, r, Math.PI, 0); g.lineTo(ex, ey); g.closePath(); g.fill();
    g.fillStyle = p.bg; g.beginPath(); g.arc(ex, ey - r * 1.6, r * 0.42, 0, Math.PI * 2); g.fill();
  }
}

const MORE = [
  { key: "letters", name: "Big letters", note: "Your event name in giant letters, edge to edge", draw(g, W, H, d, p) {
    const { u, land, pad } = layout(W, H);
    g.fillStyle = p.bg; g.fillRect(0, 0, W, H);
    const colW = land ? W * 0.56 - pad * 1.4 : W - pad * 2;
    let rows = d.title.toUpperCase().split(/\s+/).filter(Boolean);
    // At most five lines: the two shortest neighbours share a line until it fits.
    while (rows.length > 5) { let at = 0, best = Infinity; for (let i = 0; i < rows.length - 1; i++) { const n = rows[i].length + rows[i + 1].length; if (n < best) { best = n; at = i; } } rows.splice(at, 2, `${rows[at]} ${rows[at + 1]}`); }
    g.font = font(900, 100); track(g, -2);
    let sizes = rows.map((r) => Math.min((colW / Math.max(1, g.measureText(r).width)) * 100, H * 0.3));
    track(g, 0);
    let y = pad;
    if (d.tag) { y += pill(g, d.tag, pad, y, u * 2.6, p.accent, p.onAccent).h + u * 3; g.textAlign = "left"; }
    const room = land ? H - y - pad : H * (d.qr || d.photo ? 0.55 : 0.6) - y;
    const total = sizes.reduce((a, s) => a + s * 0.86, 0);
    if (total > room) sizes = sizes.map((s) => (s * room) / total);
    g.textAlign = "left";
    rows.forEach((r, i) => { const s = sizes[i]; g.font = font(900, s); track(g, -0.02 * s); y += s * 0.86; g.fillStyle = i % 2 ? p.accent : p.ink; g.fillText(r, pad - s * 0.035, y); });
    track(g, 0);
    g.fillStyle = p.accent;
    if (land) { g.fillRect(W * 0.56, pad, u * 0.6, H - pad * 2); details(g, { ...d, extra: "" }, p, { x: W * 0.56 + pad * 0.7, y: pad, w: W * 0.44 - pad * 1.7, h: H - pad * 2, u }, { qrMax: u * 20 }); }
    else { g.fillRect(pad, y + u * 3, u * 16, u * 1.1); details(g, d, p, { x: pad, y: y + u * 7, w: W - pad * 2, h: H - y - u * 7 - pad, u }, { qrMax: u * 22 }); }
  } },
  { key: "bill", name: "Gig bill", note: "An old-school printed bill, stacked and centred", draw(g, W, H, d, p) {
    const { u, land } = layout(W, H);
    g.fillStyle = p.bg; g.fillRect(0, 0, W, H);
    g.strokeStyle = p.ink; g.lineWidth = u * 0.9; g.strokeRect(u * 3, u * 3, W - u * 6, H - u * 6);
    g.lineWidth = u * 0.3; g.strokeRect(u * 4.8, u * 4.8, W - u * 9.6, H - u * 9.6);
    const side = u * (land ? 10 : 9), w = W - side * 2, cx = W / 2;
    const rule = (yy) => { g.fillStyle = p.ink; g.fillRect(cx - w * 0.36, yy, w * 0.72, u * 0.35); g.beginPath(); g.moveTo(cx, yy - u * 1.1); g.lineTo(cx + u * 1.3, yy + u * 0.18); g.lineTo(cx, yy + u * 1.45); g.lineTo(cx - u * 1.3, yy + u * 0.18); g.closePath(); g.fillStyle = p.accent; g.fill(); return u * 1.6; };
    const fitC = (text, weight, size, maxLines = 1, spacing = 0.02) => fit(g, text, { weight, size, min: size * 0.4, maxW: w, maxLines, spacing });
    // The bottom, upwards: link, QR code, price, place, time, the date band.
    let yb = H - u * 9;
    if (d.link) { const t = fitC(d.link, 500, u * 2.4); yb -= t.size * 1.2; centred(g, t, cx, yb - t.size * 0.2, p.soft, 500); yb -= u * 1.8; }
    if (d.qr) { const s = Math.min(u * (land ? 15 : 17), H * 0.16); yb -= s; qrTile(g, d.qrImg, cx - s / 2, yb, s, p, ""); yb -= u * 2.6; }
    if (d.price) { const t = fitC(d.price.toUpperCase(), 900, u * 3.4, 1, 0.06); yb -= t.size * 1.2; centred(g, t, cx, yb - t.size * 0.15, p.accent, 900, 0.06); yb -= u * 2; }
    const small = [d.place, d.when.time].filter(Boolean).map((s) => fitC(s, 500, u * 3.2, 2));
    for (const t of small) { yb -= t.lines.length * t.lh; centred(g, t, cx, yb - t.size * 0.12, p.soft, 500); yb -= u * 1.2; }
    const dt = fitC(d.when.date.toUpperCase(), 900, u * 3.8, 1, 0.04), bandH = dt.size * 2.1;
    yb -= bandH; g.fillStyle = p.ink; g.fillRect(side - u * 1.5, yb, w + u * 3, bandH);
    centred(g, dt, cx, yb + (bandH - dt.size) / 2 - dt.size * 0.12, p.bg, 900, 0.04);
    yb -= u * 3;
    // The top, downwards: who presents it, a rule, the title, the extra line.
    let yt = u * (land ? 8 : 10);
    if (d.organiser) { const t = fitC(`${d.organiser} presents`.toUpperCase(), 800, u * 2.8, 1, 0.16); yt += centred(g, t, cx, yt, p.soft, 800, 0.16) + u * 2.2; }
    if (d.tag) { const t = fitC(d.tag.toUpperCase(), 900, u * 2.4, 1, 0.2); yt += centred(g, t, cx, yt, p.accent, 900, 0.2) + u * 2; }
    yt += rule(yt + u * 1) + u * 3;
    const ex = d.extra ? fitC(d.extra, 500, u * 3.4, 2) : null;
    const exH = ex ? ex.lines.length * ex.lh + u * 2.4 : 0;
    const room = yb - yt - exH - u * 3.2;
    let t = null;
    for (let s = u * (land ? 15 : 17); s >= u * 4 && !t; s *= 0.94) { const f = fit(g, d.title.toUpperCase(), { weight: 900, size: s, min: s, maxW: w, maxLines: 3, spacing: -0.01 }); if (!f.lines.some((l) => l.endsWith("...")) && f.lines.length * f.lh <= room) t = f; }
    t ||= fitC(d.title.toUpperCase(), 900, u * 4, 3, -0.01);
    yt += Math.max(0, (room - t.lines.length * t.lh) / 2);
    yt += centred(g, t, cx, yt, p.ink, 900, -0.01);
    if (ex) { yt += u * 2.4; centred(g, ex, cx, yt, p.soft, 500); yt += ex.lines.length * ex.lh; }
    rule(Math.min(yt + u * 3, yb - u * 1.5));
  } },
  { key: "swiss", name: "Swiss grid", note: "A strict grid with a giant date, for design-led events", draw(g, W, H, d, p) {
    const { u, land, pad } = layout(W, H);
    g.fillStyle = p.bg; g.fillRect(0, 0, W, H);
    const cols = land ? 8 : 6, cw = (W - pad * 2) / cols;
    g.strokeStyle = hexA(p.soft, p.light ? 0.22 : 0.12); g.lineWidth = Math.max(1, u * 0.12);
    for (let i = 0; i <= cols; i++) { g.beginPath(); g.moveTo(pad + i * cw, 0); g.lineTo(pad + i * cw, H); g.stroke(); }
    const LW = land ? cw * 5 : W - pad * 2, sideW = land ? cw * 1.5 : cw * 1.9;
    const bigText = d.daily ? (d.daily.times[0] || "Daily") : d.when.day;
    g.font = font(900, 100); track(g, -4);
    const big = Math.min((land ? H * 0.4 : H * (H / W < 1.15 ? 0.22 : 0.2)) / 0.74, ((LW - sideW - u * 3) / g.measureText(bigText).width) * 100);
    g.font = font(900, big); track(g, -0.04 * big); g.fillStyle = p.accent; g.textAlign = "left";
    g.fillText(bigText, pad - big * 0.04, pad + big * 0.74); const bw = g.measureText(bigText).width; track(g, 0);
    const sx = pad + bw + u * 3, sw = LW - bw - u * 3;
    const s1 = fit(g, d.daily ? d.daily.short : d.when.mon, { weight: 900, size: Math.min(big * 0.22, u * 7), min: u * 2.2, maxW: sw, maxLines: 3 });
    const s2 = fit(g, (d.daily ? (d.daily.times.length > 1 ? `Also ${d.daily.times.slice(1, 4).join(", ")}` : d.daily.hours || "Sessions") : d.when.weekday).toUpperCase(), { weight: 800, size: Math.min(big * 0.1, u * 3), min: u * 1.6, maxW: sw, maxLines: 2, spacing: 0.1 });
    let sy = pad + big * 0.74 - (s1.lines.length * s1.lh + s2.lines.length * s2.lh + u * 0.8);
    g.font = font(900, s1.size); sy += lines(g, s1, sx, sy, p.ink);
    g.font = font(800, s2.size); track(g, 0.1 * s2.size); lines(g, s2, sx, sy + u * 0.8, p.soft); track(g, 0);
    let y = pad + big * 0.74 + u * 4;
    g.fillStyle = p.ink; g.fillRect(pad, y, LW, u * 0.9); y += u * 4;
    const cells = [["When", `${d.when.date}. ${d.when.time}`], ["Where", d.place || "Venue to be announced"], ["Tickets", [d.price, d.link.replace(/\//g, "/ ")].filter(Boolean).join(". ")]].filter(([, v]) => v);
    const lab = u * 2.2;
    let titleBottom;
    if (land) {
      // Right-hand column: the details stacked, the QR code at the foot.
      const rx = pad + cw * 5.5, rw = W - pad - rx, qrS = d.qr ? Math.min(rw * 0.62, u * 18) : 0;
      let ry = pad;
      for (const [l, v] of cells) {
        const t = fit(g, v, { weight: 500, size: u * 2.7, min: u * 2, maxW: rw, maxLines: 3 });
        if (ry + lab * 1.6 + t.lines.length * t.lh > H - pad - (qrS ? qrS + u * 3 : 0)) break;
        g.fillStyle = p.ink; g.fillRect(rx, ry, rw, u * 0.3);
        g.font = font(800, lab); track(g, lab * 0.12); g.fillStyle = p.accent; g.fillText(l.toUpperCase(), rx, ry + lab * 1.9); track(g, 0);
        g.font = font(500, t.size); ry += lab * 2.5 + lines(g, t, rx, ry + lab * 2.5, p.ink) + u * 2.4;
      }
      if (qrS) qrTile(g, d.qrImg, rx, H - pad - qrS, qrS, p, "");
      titleBottom = H - pad;
    } else {
      const qrS = d.qr ? Math.min(cw * 1.6, u * 20) : 0;
      const colsW = W - pad * 2 - (qrS ? qrS + u * 4 : 0), c3 = (colsW - u * 4) / 3, val = u * 2.9;
      const fitted = cells.map(([l, v]) => [l, fit(g, v, { weight: 500, size: val, min: val * 0.7, maxW: c3, maxLines: 4 })]);
      const colH = lab * 2 + Math.max(...fitted.map(([, t]) => t.lines.length * t.lh));
      const by = H - pad - Math.max(colH, qrS);
      g.fillStyle = p.ink; g.fillRect(pad, by - u * 2.4, W - pad * 2, u * 0.3);
      fitted.forEach(([l, t], i) => { const cx = pad + i * (c3 + u * 2); g.font = font(800, lab); track(g, lab * 0.12); g.fillStyle = p.accent; g.fillText(l.toUpperCase(), cx, by + lab); track(g, 0); g.font = font(500, t.size); lines(g, t, cx, by + lab * 1.6, p.ink); });
      if (qrS) qrTile(g, d.qrImg, W - pad - qrS, by, qrS, p, "");
      titleBottom = by - u * 6;
    }
    // The title fills the space left under the rule.
    let tag = 0;
    if (d.tag) { tag = pill(g, d.tag, pad, y, u * 2.4, p.ink, p.bg).h + u * 2.6; g.textAlign = "left"; }
    const room = titleBottom - y - tag;
    const t = fit(g, d.title, { weight: 800, size: Math.min(u * (land ? 9 : 13), room / 2.3), min: u * 3.2, maxW: LW, maxLines: 4, spacing: -0.03 });
    g.font = font(800, t.size); track(g, -0.03 * t.size); const ty = y + tag + lines(g, t, pad, y + tag, p.ink); track(g, 0);
    if (d.extra) { const e = fit(g, d.extra, { weight: 500, size: u * 3, min: u * 2.2, maxW: LW, maxLines: 2 }); if (ty + u * 2 + e.lines.length * e.lh < titleBottom) { g.font = font(500, e.size); lines(g, e, pad, ty + u * 2, p.soft); } }
  } },
  { key: "halftone", name: "Halftone", note: "Your photo as a print-shop dot screen", draw(g, W, H, d, p) {
    const { u, land, pad } = layout(W, H);
    g.fillStyle = p.bg; g.fillRect(0, 0, W, H);
    const cell = Math.max(6, u * 1.7);
    if (land) { halftone(g, d.photo, W * 0.5, 0, W * 0.5, H, p, cell); textBlock(g, d, p, { x: pad, y: pad, w: W * 0.5 - pad * 1.6, h: H - pad * 2, u }, { upper: true, qrMax: u * 20, titleSize: 9.5 }); return; }
    const hh = artH(W, H) * 1.08;
    halftone(g, d.photo, 0, 0, W, hh, p, cell);
    g.fillStyle = p.accent; g.fillRect(0, hh, W, u * 1.2);
    textBlock(g, d, p, { x: pad, y: hh + u * 6, w: W - pad * 2, h: H - hh - u * 6 - pad, u }, { upper: true, titleSize: 10 });
  } },
  { key: "notice", name: "Noticeboard", note: "A pinned-up flyer with tear-off tabs, for clubs and community days", draw(g, W, H, d, p) {
    const { u, land } = layout(W, H);
    g.fillStyle = p.deep; g.fillRect(0, 0, W, H);
    const rnd = seeded(31); g.fillStyle = hexA(p.soft, 0.08);
    for (let i = 0; i < 900; i++) { g.beginPath(); g.arc(rnd() * W, rnd() * H, u * (0.15 + rnd() * 0.35), 0, Math.PI * 2); g.fill(); }
    const paper = "#FBF8F1", ink = "#1E1C19", soft = "#4F4A41";
    const mx = u * 7, my = u * 8, x = mx, y = my, w = W - mx * 2, h = H - my * 2;
    g.save(); g.translate(W / 2, H / 2); g.rotate(-0.014); g.translate(-W / 2, -H / 2);
    g.shadowColor = "rgba(0,0,0,.38)"; g.shadowBlur = u * 3; g.shadowOffsetY = u * 1.2; g.fillStyle = paper; g.fillRect(x, y, w, h); g.shadowColor = "transparent"; g.shadowBlur = 0; g.shadowOffsetY = 0;
    const tabH = Math.min(h * (land ? 0.3 : H / W < 1.15 ? 0.14 : 0.17), u * 26), n = land ? 9 : 6, tw = w / n, ty = y + h - tabH;
    g.strokeStyle = hexA(ink, 0.45); g.lineWidth = Math.max(2, u * 0.22); g.setLineDash([u * 1.2, u * 1]);
    g.beginPath(); g.moveTo(x, ty); g.lineTo(x + w, ty); for (let i = 1; i < n; i++) { g.moveTo(x + i * tw, ty); g.lineTo(x + i * tw, y + h); } g.stroke(); g.setLineDash([]);
    const tabText = (d.link || d.title).replace(/\//g, "/ ");
    for (let i = 0; i < n; i++) {
      g.save(); g.translate(x + i * tw + tw / 2, ty + tabH / 2); g.rotate(-Math.PI / 2);
      const t = fit(g, tabText, { weight: 800, size: Math.min(tw * 0.24, u * 2.6), min: u * 1.2, maxW: tabH * 0.84, maxLines: 3 });
      g.font = font(800, t.size); g.textAlign = "center"; lines(g, t, 0, -(t.lines.length * t.lh) / 2 - t.size * 0.15, ink); g.restore();
    }
    const tape = (tx, rot) => { g.save(); g.translate(tx, y + u * 0.4); g.rotate(rot); g.fillStyle = hexA(p.accent, 0.78); g.fillRect(-u * 7, -u * 2.2, u * 14, u * 4.4); g.restore(); };
    tape(x + w * 0.14, -0.22); tape(x + w * 0.86, 0.18);
    const pin = { ...p, ink, soft, accent: p.light ? p.accent : "#C93F24", onAccent: "#FFFFFF" };
    if (land) {
      const pw = d.photo ? w * 0.34 : 0;
      if (pw) picture(g, d.photo, x + u * 4, y + u * 4, pw - u * 4, ty - y - u * 8, p, 0);
      textBlock(g, d, pin, { x: x + pw + u * 5, y: y + u * 5, w: w - pw - u * 10, h: ty - y - u * 9, u }, { ink, soft, dateColor: ink, qrMax: u * 16, titleSize: 8 });
    } else {
      const ph = d.photo && H / W >= 1.15 ? Math.min((ty - y) * 0.36, artH(W, H) * 0.72) : 0;
      if (ph) picture(g, d.photo, x + u * 5, y + u * 6, w - u * 10, ph, p, 0);
      textBlock(g, d, pin, { x: x + u * 6, y: y + u * 7 + (ph ? ph + u * 2 : 0), w: w - u * 12, h: ty - y - u * 12 - (ph ? ph + u * 2 : 0), u }, { ink, soft, dateColor: ink, titleSize: 10 });
    }
    g.restore();
  } },
  { key: "calendar", name: "Calendar", note: "The days it runs, for run clubs, classes and tours", draw(g, W, H, d, p) {
    const { u, pad } = layout(W, H);
    const side = W / H > 1.3, sq = !side && H / W < 1.15;
    g.fillStyle = p.bg; g.fillRect(0, 0, W, H);
    const colW = side ? W * 0.5 - pad * 1.2 : W - pad * 2;
    let y = pad;
    if (d.tag) { y += pill(g, d.tag, pad, y, u * 2.6, p.accent, p.onAccent).h + u * 3; g.textAlign = "left"; }
    const t = fit(g, d.title, { weight: 900, size: u * (side ? 7.5 : sq ? 7 : 10), min: u * 4, maxW: colW, maxLines: sq ? 2 : 3, spacing: -0.02 });
    g.font = font(900, t.size); track(g, -0.02 * t.size); y += lines(g, t, pad, y, p.ink); track(g, 0);
    if (d.extra && !sq) { const e = fit(g, d.extra, { weight: 500, size: u * 3, min: u * 2.2, maxW: colW, maxLines: 2 }); g.font = font(500, e.size); y += u * 1.6 + lines(g, e, pad, y + u * 1.6, p.soft); }
    const cx = side ? W * 0.52 + u * 2 : pad + u * 2, cw = side ? W * 0.48 - pad - u * 4 : W - pad * 2 - u * 4;
    // Stacked: the details need about 34 units at the foot.
    const ch = side ? H - pad * 2 - u * 4 : Math.max(H * 0.12, Math.min(H * 0.34, H - y - pad - u * (sq ? 39 : 41)));
    // How tall the calendar is, so its panel fits it.
    let need;
    if (d.daily) { const gap = Math.max(u * 0.8, cw * 0.012), s = Math.min((cw - gap * 6) / 7, ch * 0.5), size = Math.min(u * 3.2, s * 0.24); need = s + u * 3 + (d.daily.times.length || d.daily.hours ? size * 4.3 : 0); }
    else if (sq) { const gap = Math.max(u * 0.8, cw * 0.012); need = u * 5.4 + Math.min((cw - gap * 6) / 7, ch - u * 6); }
    else need = ch;
    const panelH = Math.min(ch, need) + u * 4;
    const cy = side ? (H - panelH) / 2 + u * 2 : y + u * (sq ? 4 : 6);
    g.fillStyle = hexA(p.soft, p.light ? 0.12 : 0.07); rr(g, cx - u * 2, cy - u * 2, cw + u * 4, panelH, u * 3); g.fill();
    if (d.daily) weekStrip(g, d, p, cx, cy, cw, ch, u); else if (sq) weekOf(g, d, p, cx, cy, cw, ch, u); else monthGrid(g, d, p, cx, cy, cw, ch, u);
    const top = side ? y + u * 5 : cy - u * 2 + panelH + u * 5;
    details(g, { ...d, extra: "" }, p, { x: pad, y: top, w: side ? colW : W - pad * 2, h: H - top - pad, u }, { qrMax: u * 20 });
  } },
  { key: "route", name: "Route", note: "A winding route from start to finish, for runs, walks and tours", draw(g, W, H, d, p) {
    const { u, land, pad } = layout(W, H);
    g.fillStyle = p.bg; g.fillRect(0, 0, W, H);
    if (land) { route(g, p, W * 0.5, pad, W * 0.5 - pad, H - pad * 2, u, d.kind); textBlock(g, d, p, { x: pad, y: pad, w: W * 0.5 - pad * 1.5, h: H - pad * 2, u }, { qrMax: u * 20, titleSize: 9 }); return; }
    const rh = artH(W, H);
    route(g, p, pad, pad * 0.6, W - pad * 2, rh, u, d.kind);
    textBlock(g, d, p, { x: pad, y: pad * 0.6 + rh + u * 5, w: W - pad * 2, h: H - rh - pad * 1.6 - u * 5, u }, { titleSize: 10 });
  } },
];
TEMPLATES.push(...MORE);

// The TicketRoom mark: a small ticket in the accent colour (notched sides and a perforation).
function ticketGlyph(g, x, y, w, h, p) {
  const r = h * 0.14, n = h * 0.18;
  g.beginPath();
  g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.arcTo(x + w, y, x + w, y + r, r);
  g.lineTo(x + w, y + h / 2 - n); g.arc(x + w, y + h / 2, n, -Math.PI / 2, Math.PI / 2, true);
  g.lineTo(x + w, y + h - r); g.arcTo(x + w, y + h, x + w - r, y + h, r);
  g.lineTo(x + r, y + h); g.arcTo(x, y + h, x, y + h - r, r);
  g.lineTo(x, y + h / 2 + n); g.arc(x, y + h / 2, n, Math.PI / 2, -Math.PI / 2, true);
  g.lineTo(x, y + r); g.arcTo(x, y, x + r, y, r); g.closePath();
  g.fillStyle = p.accent; g.fill();
  g.strokeStyle = p.deep; g.lineWidth = Math.max(1, h * 0.07); g.setLineDash([h * 0.11, h * 0.1]);
  g.beginPath(); g.moveTo(x + w * 0.68, y + h * 0.16); g.lineTo(x + w * 0.68, y + h * 0.84); g.stroke(); g.setLineDash([]);
}
// Every poster ends in the same quiet footer: "Tickets available on TicketRoom.co.za".
// It has its own strip, so it never sits on top of a design's words, photo or QR code.
export const brandH = (W, H) => Math.round((Math.min(W, H) / 100) * 8);
function brandStrip(g, W, H, p, data = {}) {
  const h = brandH(W, H), y = H - h, rule = Math.max(2, h * 0.05);
  g.fillStyle = p.deep; g.fillRect(0, y, W, h);
  g.fillStyle = hexA(p.accent, 0.9); g.fillRect(0, y, W, rule);
  // Run clubs and sport events are listed on MOVE by TicketRoom, so their posters say so.
  const move = !!data && (data.kind === "run_club" || data.category === "sport");
  // On MOVE posters the word MOVE leads in heavy type, like the MOVE page.
  const m = move ? "MOVE " : "", a = move ? "by TicketRoom  \u00b7  " : "Tickets available on ", b = move ? "TicketRoom.co.za/move" : "TicketRoom.co.za";
  let size = h * 0.34, wm = 0, wa, wb, iw;
  for (let i = 0; i < 8; i++) {
    g.font = font(900, size); track(g, size * 0.02); wm = m ? g.measureText(m).width : 0;
    g.font = font(500, size); track(g, size * 0.01); wa = g.measureText(a).width;
    g.font = font(800, size); wb = g.measureText(b).width; track(g, 0);
    iw = size * 1.5;
    if (iw + size * 0.6 + wm + wa + wb <= W * 0.86) break;
    size *= 0.9;
  }
  const total = iw + size * 0.6 + wm + wa + wb, x = (W - total) / 2, mid = y + rule / 2 + (h - rule) / 2;
  g.save(); g.translate(x + iw / 2, mid); g.rotate(-0.17); ticketGlyph(g, -iw / 2, -size * 0.52, iw, size * 1.04, p); g.restore();
  const tx = x + iw + size * 0.6, base = mid + size * 0.36;
  g.textAlign = "left"; g.textBaseline = "alphabetic";
  if (m) { g.font = font(900, size); track(g, size * 0.02); g.fillStyle = p.accent; g.fillText(m, tx, base); }
  g.font = font(500, size); track(g, size * 0.01); g.fillStyle = p.soft; g.fillText(a, tx + wm, base);
  g.font = font(800, size); track(g, 0); g.fillStyle = p.ink; g.fillText(b, tx + wm + wa, base);
}

// Draws one poster. scale < 1 for previews; the files are drawn at full size.
// The design gets the space above the TicketRoom footer strip.
export function drawPoster(canvas, { template, format, palette, data, scale = 1 }) {
  canvas.width = Math.round(format.w * scale); canvas.height = Math.round(format.h * scale);
  const g = canvas.getContext("2d");
  g.setTransform(scale, 0, 0, scale, 0, 0);
  g.textBaseline = "alphabetic"; g.textAlign = "left";
  const top = format.h - brandH(format.w, format.h);
  g.save(); g.beginPath(); g.rect(0, 0, format.w, top); g.clip();
  template.draw(g, format.w, top, data, palette);
  g.restore();
  g.textBaseline = "alphabetic"; g.textAlign = "left";
  brandStrip(g, format.w, format.h, palette, data);
  g.setTransform(1, 0, 0, 1, 0, 0);
}
const toBlob = (c, type, q) => new Promise((ok) => c.toBlob(ok, type, q));

// ---------------------------------------------------------------- the studio
const SV = storyKit({ loadFonts, font, track, fit, whole });
const PLAY = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 2.6v10.8l8.6-5.4z" fill="currentColor"/></svg>';
export function posterKit(h) {
  const { html, raw, render, $, $$, api, put, patch, toast, svgIcon, confirmDialog, categoryLabel } = h;
  return async function posterStudio(main, { base, event: e, ticketTypes = [], canEdit, head, organiser = "" }) {
    // Posters are for events published on TicketRoom only (organiser.js explains this before it gets here).
    if (e.status !== "published") { render(main, html`<p class="callout warn">Posters are only for events published on TicketRoom.</p>`); return; }
    await loadFonts();
    // A poster made here and put on the event is not offered as the photo by default (no poster inside a poster).
    const madeKey = `tr_poster_made_${e.id}`;
    let made = ""; try { made = localStorage.getItem(madeKey) || ""; } catch { /* storage blocked */ }
    const s = { template: "headline", palette: "night", format: "print", photo: e.image_upload_id && e.image_upload_id !== made ? "event" : "none", qr: true, tag: e.status === "published" ? "Tickets on sale" : (categoryLabel(e.category) || ""), extra: "", price: true };
    let upload = null, qrImg = null, photoImg = null, busy = false;
    try {
      const r = await api("GET", `${base}/events/${e.id}/qr`);
      qrImg = await loadImage(URL.createObjectURL(new Blob([r.svg], { type: "image/svg+xml" })));
    } catch { qrImg = null; }
    const link = `${location.host}/events/${e.slug}`;
    const data = () => ({ title: e.title, when: whenOf(e), place: [e.venue_name, e.city].filter(Boolean).join(", "), price: s.price ? priceOf(e, ticketTypes) : "",
      tag: s.tag.trim().slice(0, 28), extra: s.extra.trim().slice(0, 90), qr: s.qr && !!qrImg, qrImg, link, photo: s.photo === "none" ? null : photoImg,
      organiser, daily: dailyOf(e), kind: e.format || "event", category: e.category || "" });
    const pick = (list, key) => list.find((x) => x.key === key);
    async function loadPhoto() { photoImg = s.photo === "event" && e.image_upload_id ? await loadImage(`/media/${e.image_upload_id}`) : s.photo === "upload" && upload ? await loadImage(upload) : null; }
    await loadPhoto();
    const live = ["published", "suspended"].includes(e.status), closed = ["cancelled", "completed"].includes(e.status);
    render(main, html`${head("Poster templates", html`Free designs filled in from <strong>${e.title}</strong>. Pick one, change the colours and download it, or put it on your event page.`, html`<a class="btn btn-ghost" href="#/posters">All events</a>`)}
      <div class="ps-grid">
        <section class="card ps-controls stack" aria-label="Poster settings">
          <div><h3 class="ps-h">Design</h3><div class="ps-thumbs" role="radiogroup" aria-label="Design">${TEMPLATES.map((t) => html`<button type="button" class="ps-thumb" role="radio" data-tpl="${t.key}" aria-checked="${t.key === s.template ? "true" : "false"}" title="${t.note}"><canvas width="1" height="1" aria-hidden="true"></canvas><span>${t.name}</span></button>`)}</div></div>
          <div><h3 class="ps-h">Colours</h3><div class="ps-swatches" role="radiogroup" aria-label="Colours">${PALETTES.map((p) => html`<button type="button" class="ps-swatch" role="radio" data-pal="${p.key}" aria-checked="${p.key === s.palette ? "true" : "false"}" title="${p.name}"><span style="background:${p.bg}"></span><span style="background:${p.accent}"></span><b>${p.name}</b></button>`)}</div></div>
          <div><h3 class="ps-h">Size</h3><div class="chips" role="radiogroup" aria-label="Size">${POSTER_FORMATS.map((f) => html`<button type="button" class="chip" role="radio" data-fmt="${f.key}" aria-pressed="${f.key === s.format ? "true" : "false"}" aria-checked="${f.key === s.format ? "true" : "false"}">${f.name}</button>`)}</div><p class="small muted mb-0" data-fmt-hint></p></div>
          <div><h3 class="ps-h">Photo</h3><div class="chips" role="radiogroup" aria-label="Photo">
            ${e.image_upload_id ? html`<button type="button" class="chip" data-photo="event" aria-pressed="${s.photo === "event" ? "true" : "false"}">My event poster</button>` : ""}
            <label class="chip ps-upload">${svgIcon("upload", 14)}Upload a photo<input type="file" accept="image/png,image/jpeg,image/webp" class="sr-only" data-photo-file></label>
            <button type="button" class="chip" data-photo="none" aria-pressed="${s.photo === "none" ? "true" : "false"}">No photo</button></div>
            <p class="small muted mb-0">A photo you upload here stays on your device until you set the poster on your event page.</p></div>
          <div class="field"><label for="ps-tag">Label at the top</label><input id="ps-tag" list="ps-tags" maxlength="28" value="${s.tag}" data-k="tag"><datalist id="ps-tags">${TAGS.map((t) => html`<option value="${t}">`)}</datalist></div>
          <div class="field"><label for="ps-extra">Extra line <span class="muted">(optional: line-up, host or theme)</span></label><input id="ps-extra" maxlength="90" value="" data-k="extra" placeholder="With DJ Lerato and friends"></div>
          <label class="check"><input type="checkbox" data-k="qr" ${raw(qrImg ? "checked" : "disabled")}><span>QR code to your event page${e.status === "published" ? "" : html` <span class="muted">(it opens once the event is published)</span>`}</span></label>
          ${priceOf(e, ticketTypes) ? html`<label class="check"><input type="checkbox" data-k="price" checked><span>Show the price: <span data-user-text>${priceOf(e, ticketTypes)}</span></span></label>` : ""}
          <p class="small muted mb-0">The title, date, time and venue come from your event. Change them on the event and they change here.</p>
        </section>
        <section class="ps-preview" aria-label="Preview">
          <div class="ps-stage"><canvas data-preview role="img" aria-label="Poster preview"></canvas></div>
          <div class="row ps-actions">
            <button class="btn btn-primary" data-download>${svgIcon("download", 16)}Download</button>
            ${canEdit && !closed ? html`<button class="btn btn-ghost" data-use>${svgIcon("image", 16)}Use on my event page</button>` : ""}
          </div>
          <p class="small muted mb-0" data-use-hint></p>
          <div class="ps-print" data-print-box>
            <div class="ps-print-row"><div class="field"><label for="ps-paper">Paper size</label><select id="ps-paper" data-paper>${PAPER.map((p) => html`<option value="${p.key}" ${raw(p.key === "a4" ? "selected" : "")}>${p.name} (${p.mm[0]} × ${p.mm[1]} mm)</option>`)}</select></div>
              <button type="button" class="btn btn-dark" data-pdf>${svgIcon("download", 16)}PDF for printing</button></div>
            <label class="check"><input type="checkbox" data-bleed><span>For a print shop: add 3 mm bleed and crop marks</span></label>
          </div>
        </section>
      </div>
      <section class="card sv-card" aria-labelledby="sv-h">
        <div class="sv-stage"><canvas data-sv width="540" height="960" role="img" aria-label="Story video preview: the TicketRoom door opens onto ${e.title}"></canvas></div>
        <div class="stack sv-side">
          <div><h2 class="sv-h" id="sv-h">Story video</h2>
            <p class="mb-0">A 12 second video for Stories, Reels, WhatsApp Status and TikTok (1080 × 1920). The TicketRoom door opens and your event is waiting inside.</p></div>
          <p class="small muted mb-0">It uses the photo, label and price chosen above. It is made on this device and nothing is uploaded. It has no sound, so you can add music in the app you post it to.</p>
          <div class="row"><button type="button" class="btn btn-ghost" data-sv-play aria-pressed="false">${raw(PLAY)}<span>Play preview</span></button>
            <button type="button" class="btn btn-primary" data-sv-make>${svgIcon("download", 16)}Make the video</button></div>
          <div class="sv-progress" data-sv-progress hidden><progress max="100" value="0" aria-label="Making the video"></progress><span class="small muted" data-sv-state role="status"></span></div>
        </div>
      </section>`);
    const preview = $("[data-preview]", main);
    function draw() {
      const format = pick(POSTER_FORMATS, s.format), d = data();
      const max = 1100 / Math.max(format.w, format.h);
      drawPoster(preview, { template: pick(TEMPLATES, s.template), format, palette: pick(PALETTES, s.palette), data: d, scale: Math.min(1, max) * (window.devicePixelRatio > 1 ? 1 : 0.8) });
      preview.style.aspectRatio = `${format.w} / ${format.h}`;
      preview.setAttribute("aria-label", `Preview: ${pick(TEMPLATES, s.template).name} design, ${pick(PALETTES, s.palette).name} colours, ${format.name}`);
      $("[data-fmt-hint]", main).textContent = `${format.size}. ${format.hint}`;
      $("[data-print-box]", main).hidden = s.format !== "print";
      const hint = $("[data-use-hint]", main);
      if (hint) hint.textContent = closed ? "" : live ? "Uses the Event page size of this design. Your event page changes straight away; TicketRoom staff can see poster changes." : "Uses the Event page size of this design, whichever size you are looking at.";
      $$("[data-tpl]", main).forEach((b) => b.setAttribute("aria-checked", String(b.dataset.tpl === s.template)));
      $$("[data-pal]", main).forEach((b) => b.setAttribute("aria-checked", String(b.dataset.pal === s.palette)));
      $$("[data-fmt]", main).forEach((b) => { b.setAttribute("aria-pressed", String(b.dataset.fmt === s.format)); b.setAttribute("aria-checked", String(b.dataset.fmt === s.format)); });
      $$("[data-photo]", main).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.photo === s.photo)));
      $(".ps-upload", main)?.setAttribute("aria-pressed", String(s.photo === "upload"));
    }
    function thumbs() {
      const sq = pick(POSTER_FORMATS, "feed"), d = data();
      $$("[data-tpl] canvas", main).forEach((c) => drawPoster(c, { template: pick(TEMPLATES, c.parentElement.dataset.tpl), format: sq, palette: pick(PALETTES, s.palette), data: d, scale: 0.16 }));
    }
    // ---- the story video
    const sv = $("[data-sv]", main);
    let svFn = null, svKey = "", svRun = 0, svBusy = false;
    async function storyFn() {
      const d = data(), key = JSON.stringify([d.title, d.tag, d.price, d.place, s.photo, upload, !!d.photo]);
      if (!svFn || key !== svKey) { svFn = await SV.story(d); svKey = key; }
      return svFn;
    }
    async function svStill() { const f = await storyFn(); if (!svRun) f(sv.getContext("2d"), STORY.seconds, sv.width / STORY.w); }
    const playBtn = $("[data-sv-play]", main);
    function svStop() { svRun = 0; playBtn.setAttribute("aria-pressed", "false"); $("span", playBtn).textContent = "Play preview"; svStill(); }
    playBtn.addEventListener("click", async () => {
      if (svRun) { svStop(); return; }
      const f = await storyFn(), run = svRun = performance.now();
      playBtn.setAttribute("aria-pressed", "true"); $("span", playBtn).textContent = "Stop";
      const step = (now) => {
        if (svRun !== run) return;
        const t = (now - run) / 1000;
        f(sv.getContext("2d"), Math.min(t, STORY.seconds), sv.width / STORY.w);
        if (t < STORY.seconds) requestAnimationFrame(step); else svStop();
      };
      requestAnimationFrame(step);
    });
    $("[data-sv-make]", main).addEventListener("click", async (ev) => {
      if (svBusy) return;
      svBusy = true;
      const btn = ev.currentTarget, box = $("[data-sv-progress]", main), bar = $("progress", box), state = $("[data-sv-state]", main);
      btn.disabled = true; box.hidden = false; bar.value = 0; state.textContent = "Making the video. Keep this page open.";
      try {
        const f = await storyFn();
        const { blob, ext } = await SV.encode(f, { onProgress: (p) => { bar.value = Math.round(p * 100); } });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob); a.download = `${e.slug}-story-video.${ext}`;
        document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 8000);
        state.textContent = ext === "mp4" ? "Done. Your video is in your downloads." : "Done. This browser made a WebM file. Instagram and WhatsApp prefer MP4, which Chrome, Edge and Safari make.";
      } catch (err) { state.textContent = err.message || "The video could not be made on this device."; toast(state.textContent, "bad"); }
      finally { svBusy = false; btn.disabled = false; }
    });
    const redraw = () => { draw(); thumbs(); svStill(); };
    redraw();
    $$("[data-tpl]", main).forEach((b) => b.addEventListener("click", () => { s.template = b.dataset.tpl; draw(); }));
    $$("[data-pal]", main).forEach((b) => b.addEventListener("click", () => { s.palette = b.dataset.pal; redraw(); }));
    $$("[data-fmt]", main).forEach((b) => b.addEventListener("click", () => { s.format = b.dataset.fmt; draw(); }));
    $$("[data-photo]", main).forEach((b) => b.addEventListener("click", async () => { s.photo = b.dataset.photo; await loadPhoto(); redraw(); }));
    $("[data-photo-file]", main).addEventListener("change", async (ev) => {
      const f = ev.target.files[0]; if (!f) return;
      if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { toast("Choose a PNG, JPEG or WebP photo.", "bad"); return; }
      if (upload) URL.revokeObjectURL(upload);
      upload = URL.createObjectURL(f); s.photo = "upload"; await loadPhoto();
      if (!photoImg) { toast("That photo could not be opened.", "bad"); s.photo = "none"; }
      redraw();
    });
    let typing;
    $$("input[data-k]", main).forEach((i) => i.addEventListener(i.type === "checkbox" ? "change" : "input", () => { s[i.dataset.k] = i.type === "checkbox" ? i.checked : i.value; clearTimeout(typing); typing = setTimeout(redraw, 120); }));
    const full = (key) => { const c = document.createElement("canvas"); drawPoster(c, { template: pick(TEMPLATES, s.template), format: pick(POSTER_FORMATS, key), palette: pick(PALETTES, s.palette), data: data() }); return c; };
    $("[data-download]", main).addEventListener("click", async () => {
      const c = full(s.format), blob = await toBlob(c, "image/png");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = `${e.slug}-${s.template}-${s.format}.png`;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    });
    $("[data-pdf]", main).addEventListener("click", async (ev) => {
      const btn = ev.currentTarget; if (btn.disabled) return;
      btn.disabled = true;
      try {
        const paper = PAPER.find((p) => p.key === $("[data-paper]", main).value) || PAPER[1], bleed = $("[data-bleed]", main).checked, fmt = pick(POSTER_FORMATS, "print");
        const pdf = await posterPdf((c, w) => drawPoster(c, { template: pick(TEMPLATES, s.template), format: fmt, palette: pick(PALETTES, s.palette), data: data(), scale: w / fmt.w }), paper, { bleed, title: `${e.title} poster` });
        saveFile(pdf, `${e.slug}-${s.template}-${paper.key}${bleed ? "-print-shop" : ""}.pdf`);
      } catch (err) { toast(`${err.message || "The PDF could not be made."} Try a smaller paper size.`, "bad"); }
      finally { btn.disabled = false; }
    });
    $("[data-use]", main)?.addEventListener("click", async () => {
      if (busy) return;
      const ok = await confirmDialog("Use this on your event page?", `It replaces ${e.image_upload_id ? "the current poster" : "the plain picture"} on your event page and event cards${live ? ", straight away" : ""}.`, { confirm: "Use this poster" });
      if (!ok) return;
      busy = true;
      const btn = $("[data-use]", main); btn.disabled = true;
      try {
        const c = full("event");
        let blob = null;
        for (const q of [0.9, 0.82, 0.72, 0.6]) { blob = await toBlob(c, "image/jpeg", q); if (blob && blob.size < 1900000) break; }
        const up = await api("POST", `${base}/uploads`, undefined, { raw: blob, headers: { "content-type": "image/jpeg" } });
        if (live) await put(`${base}/events/${e.id}/poster`, { imageUploadId: up.uploadId });
        else await patch(`${base}/events/${e.id}`, { imageUploadId: up.uploadId });
        e.image_upload_id = up.uploadId;
        try { localStorage.setItem(madeKey, up.uploadId); } catch { /* storage blocked */ }
        toast("Your event page now uses this poster.", "good");
      } catch (err) { toast(err.message, "bad"); }
      finally { busy = false; btn.disabled = false; }
    });
  };
}
export { SV as storyVideo }; // the story video kit, for scripted checks
