// Free poster templates for organisers (organiser portal, Poster templates).
// Drawn in the browser on a canvas from the event's own details. Nothing
// leaves the browser until the organiser downloads a file or sets it as the
// event poster. Six designs, six colour sets, five sizes, an optional photo
// and the event's QR code. The helpers come from organiser.js (one copy of
// core.js).
const TZ = "Africa/Johannesburg";
export const POSTER_FORMATS = [
  { key: "print", name: "Print poster", size: "A4 and A3", w: 2480, h: 3508, hint: "300 dpi. Prints sharp at A4 and at A3." },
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
function whenOf(e) {
  const s = e.starts_at, f = e.ends_at || e.starts_at;
  const sameDay = fmt(s, { day: "numeric", month: "numeric", year: "numeric" }) === fmt(f, { day: "numeric", month: "numeric", year: "numeric" });
  const time = (iso) => fmt(iso, { hour: "2-digit", minute: "2-digit", hour12: false });
  return {
    day: fmt(s, { day: "numeric" }), mon: fmt(s, { month: "short" }).replace(".", "").toUpperCase(), weekday: fmt(s, { weekday: "long" }),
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

// Draws one poster. scale < 1 for previews; the files are drawn at full size.
export function drawPoster(canvas, { template, format, palette, data, scale = 1 }) {
  canvas.width = Math.round(format.w * scale); canvas.height = Math.round(format.h * scale);
  const g = canvas.getContext("2d");
  g.setTransform(scale, 0, 0, scale, 0, 0);
  g.textBaseline = "alphabetic"; g.textAlign = "left";
  template.draw(g, format.w, format.h, data, palette);
  g.setTransform(1, 0, 0, 1, 0, 0);
}
const toBlob = (c, type, q) => new Promise((ok) => c.toBlob(ok, type, q));

// ---------------------------------------------------------------- the studio
export function posterKit(h) {
  const { html, raw, render, $, $$, api, put, patch, toast, svgIcon, confirmDialog, categoryLabel } = h;
  return async function posterStudio(main, { base, event: e, ticketTypes = [], canEdit, head }) {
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
      tag: s.tag.trim().slice(0, 28), extra: s.extra.trim().slice(0, 90), qr: s.qr && !!qrImg, qrImg, link, photo: s.photo === "none" ? null : photoImg });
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
          ${priceOf(e, ticketTypes) ? html`<label class="check"><input type="checkbox" data-k="price" checked><span>Show the price: ${priceOf(e, ticketTypes)}</span></label>` : ""}
          <p class="small muted mb-0">The title, date, time and venue come from your event. Change them on the event and they change here.</p>
        </section>
        <section class="ps-preview" aria-label="Preview">
          <div class="ps-stage"><canvas data-preview role="img" aria-label="Poster preview"></canvas></div>
          <div class="row ps-actions">
            <button class="btn btn-primary" data-download>${svgIcon("download", 16)}Download</button>
            ${canEdit && !closed ? html`<button class="btn btn-ghost" data-use>${svgIcon("image", 16)}Use on my event page</button>` : ""}
          </div>
          <p class="small muted mb-0" data-use-hint></p>
        </section>
      </div>`);
    const preview = $("[data-preview]", main);
    function draw() {
      const format = pick(POSTER_FORMATS, s.format), d = data();
      const max = 1100 / Math.max(format.w, format.h);
      drawPoster(preview, { template: pick(TEMPLATES, s.template), format, palette: pick(PALETTES, s.palette), data: d, scale: Math.min(1, max) * (window.devicePixelRatio > 1 ? 1 : 0.8) });
      preview.style.aspectRatio = `${format.w} / ${format.h}`;
      preview.setAttribute("aria-label", `Preview: ${pick(TEMPLATES, s.template).name} design, ${pick(PALETTES, s.palette).name} colours, ${format.name}`);
      $("[data-fmt-hint]", main).textContent = `${format.size}. ${format.hint}`;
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
    const redraw = () => { draw(); thumbs(); };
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
