// Social posts for an event, in TicketRoom's own design: navy, amber and
// white, the ticket motif, Inter at its heaviest. Drawn in the browser on a
// canvas, so staff download finished PNGs for Instagram, Facebook, X,
// WhatsApp Status and TikTok without any design tool.
import { html, raw, render, $, $$, get, post, toast, empty } from "/assets/core.js";
import { PAPER, posterPdf, saveFile } from "/assets/printpdf.js?build=2026-10-22-phases";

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
  const step = Math.round(54 * W / 1080);
  g.strokeStyle = "rgba(255,255,255,0.035)"; g.lineWidth = Math.max(1, Math.round(W / 1080));
  for (let x = step; x < W; x += step) { g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, H); g.stroke(); }
  for (let y = step; y < H; y += step) { g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(W, y + 0.5); g.stroke(); }
  const glow = g.createRadialGradient(W * 0.88, H * 0.42, 0, W * 0.88, H * 0.42, W * 0.75);
  glow.addColorStop(0, "rgba(242,169,59,0.16)"); glow.addColorStop(1, "rgba(242,169,59,0)");
  g.fillStyle = glow; g.fillRect(0, 0, W, H);
}
// The logo: the two tilted tickets, then TICKET in white and ROOM in amber.
// On a light background the front ticket and TICKET take the dark ink instead.
function logo(g, x, y, h, { ink = WHITE, cut = NAVY } = {}) {
  const s = h / 48;
  g.save(); g.translate(x, y); g.scale(s, s);
  g.save(); g.translate(32, 24); g.rotate(-24 * Math.PI / 180); g.translate(-32, -24); g.translate(-4, -3);
  g.fillStyle = AMBER; g.fill(new Path2D("M10 10h30a3 3 0 0 1 3 3v6a4 4 0 0 0 0 8v6a3 3 0 0 1-3 3H10a3 3 0 0 1-3-3v-6a4 4 0 0 0 0-8v-6a3 3 0 0 1 3-3z")); g.restore();
  g.save(); g.translate(36, 26); g.rotate(-14 * Math.PI / 180); g.translate(-36, -26);
  g.fillStyle = ink; g.fill(new Path2D("M20 12h32a3 3 0 0 1 3 3v6.5a4.5 4.5 0 0 0 0 9V37a3 3 0 0 1-3 3H20a3 3 0 0 1-3-3v-6.5a4.5 4.5 0 0 0 0-9V15a3 3 0 0 1 3-3z"));
  g.strokeStyle = cut; g.lineWidth = 2.4; g.lineCap = "round"; g.setLineDash([3.2, 3.6]); g.beginPath(); g.moveTo(44, 16); g.lineTo(44, 36); g.stroke(); g.setLineDash([]);
  g.restore(); g.restore();
  const tx = x + 68 * s, size = h * 0.74;
  g.font = font(900, size); track(g, -0.02 * size); g.textBaseline = "middle";
  g.fillStyle = ink; g.fillText("TICKET", tx, y + h / 2 + 1);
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
  if (img) whole(g, img, x, y, w, h);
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
  const k = d.scale || 1; // TicketRoom print posters are drawn larger
  g.save(); g.shadowColor = "rgba(0,0,0,0.35)"; g.shadowBlur = 50 * k; g.shadowOffsetY = 18 * k;
  g.fillStyle = WHITE; rr(g, x, y, w, h, 30 * k); g.fill(); g.restore();
  const qrBox = d.qr ? h - 44 * k : 0, tear = x + w - qrBox - 66 * k;
  if (d.qr) {
    // Notches and the dashed tear line before the QR code.
    g.fillStyle = bg; const nr = h * 0.075;
    g.beginPath(); g.arc(tear, y, nr, 0, Math.PI * 2); g.fill(); g.beginPath(); g.arc(tear, y + h, nr, 0, Math.PI * 2); g.fill();
    g.strokeStyle = "#C3CCDB"; g.lineWidth = 3 * k; g.setLineDash([10 * k, 10 * k]); g.beginPath(); g.moveTo(tear, y + nr + 10 * k); g.lineTo(tear, y + h - nr - 10 * k); g.stroke(); g.setLineDash([]);
    g.imageSmoothingEnabled = false; g.drawImage(d.qr, x + w - qrBox - 22 * k, y + 22 * k, qrBox, qrBox); g.imageSmoothingEnabled = true;
  }
  const lx = x + 46 * k, inner = (d.qr ? tear - 30 * k : x + w - 46 * k) - lx;
  g.textBaseline = "alphabetic";
  const label = d.stripLabel || (d.free ? "ENTRY" : d.soldOut || d.hidePrice ? "TICKETS" : "TICKETS FROM");
  const big = d.stripBig || (d.free ? "Free" : d.soldOut ? "Sold out" : d.hidePrice ? "On sale now" : d.priceText);
  const ls = h * 0.085;
  g.font = font(900, ls); track(g, ls * 0.22); g.fillStyle = AMBER_DARK; g.fillText(label, lx, y + h * 0.3);
  const f = fit(g, big, { weight: 900, size: h * 0.38, min: h * 0.16, maxW: inner, maxLines: 1, spacing: -0.03 });
  g.font = font(900, f.size); track(g, -0.03 * f.size); g.fillStyle = NAVY; g.fillText(f.lines[0], lx - 3 * k, y + h * 0.3 + f.size * 0.98);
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
  const posterMax = Math.round(pw * Math.min(Math.max(d.img ? d.img.height / d.img.width : 0, 9 / 16), story ? 1.25 : 0.9)), posterMin = Math.round(pw * (square ? 0.36 : 0.46));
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


// ---------------------------------------------------------------- TicketRoom posters
// General posters that market TicketRoom itself (not one event), in the same
// design, for social media and print. Only facts that are true for everyone:
// no prices, fees or rates. A photo added here stays in the browser.
const BRAND_FORMATS = [...FORMATS, { key: "a4", name: "Print poster", size: "A4 · 2480 × 3508", w: 2480, h: 3508, hint: "Print at A4 or A3 (300 dpi)" }];
const BRAND_LINKS = [["/", "Events (home page)"], ["/sell", "Sell tickets (for organisers)"], ["/help", "Help"]];
const BRAND = [
  { key: "discover", name: "Find events", who: "Ticket buyers", path: "/", art: "tickets", ticketWord: "ADMIT ONE",
    tag: "Your next night out", title: "Find your next event", sub: "Concerts, comedy, festivals, sport and more across South Africa. Book in a minute and your ticket lands on your phone.",
    list: [], stripLabel: "FIND EVENTS AT", note: "Scan the code to see what's on", tags: "#TicketRoom #SouthAfrica #Events #WhatsOn" },
  { key: "how", name: "How it works", who: "Ticket buyers", path: "/", art: "steps", ticketWord: "ADMIT ONE",
    tag: "How it works", title: "Your ticket in three steps", sub: "",
    list: ["Pick your event", "Book in a minute", "Show the QR code on your phone at the door"], stripLabel: "GET TICKETS AT", note: "Scan the code to find an event", tags: "#TicketRoom #SouthAfrica #Events" },
  { key: "sell", name: "Sell with TicketRoom", who: "Event organisers", path: "/sell", art: "checks", ticketWord: "ADMIT ONE",
    tag: "For event organisers", title: "Selling tickets? List your event on TicketRoom", sub: "",
    list: ["Your event page, ready in minutes", "QR tickets emailed to every buyer", "Scan tickets at the door with any phone", "Sales and check-ins, live"],
    stripLabel: "START SELLING AT", note: "Scan the code to list your event", tags: "#TicketRoom #EventOrganisers #SouthAfrica" },
  { key: "free", name: "Free events", who: "Event organisers", path: "/sell", art: "tickets", ticketWord: "FREE ENTRY", ticketBig: "Free",
    tag: "Free to list", title: "Hosting a free event? List it for free", sub: "Bookings, QR tickets and door scanning at no cost to you or your guests.",
    list: [], stripLabel: "LIST YOUR EVENT AT", note: "Scan the code to get started", tags: "#TicketRoom #FreeEvents #SouthAfrica" },
  // "Big and bold": a light poster with a giant number or word (drawBold).
  { key: "bold", name: "Big and bold", who: "Ticket buyers", path: "/", layout: "bold", big: String(new Date().getFullYear() + (new Date().getMonth() >= 9 ? 1 : 0)),
    tag: "Your night out starts here", title: "Your year of events", sub: "Concerts, comedy, festivals and sport across South Africa.", cta: "Find events",
    list: [], tags: "#TicketRoom #SouthAfrica #Events #WhatsOn" },
  { key: "boldsell", name: "Big and bold: sell", who: "Event organisers", path: "/sell", layout: "bold", big: String(new Date().getFullYear() + (new Date().getMonth() >= 9 ? 1 : 0)),
    tag: "For event organisers", title: "Sell out your next event", sub: "Sell tickets online and scan them at the door with any phone.", cta: "Start selling",
    list: [], tags: "#TicketRoom #EventOrganisers #SouthAfrica" },
  // "Tickets booked": the platform's real numbers, rounded down, to show momentum.
  { key: "traction", name: "Tickets booked", who: "Everyone", path: "/", layout: "bold", traction: true, big: "", tag: "Thank you, South Africa",
    title: "Tickets booked on TicketRoom", sub: "", cta: "Find events", list: [], tags: "#TicketRoom #SouthAfrica #Events #ThankYou" },
  // Private events: shared only by link, for free or paid tickets (inviteArt).
  { key: "private", name: "Private events", who: "Event organisers", path: "/sell", art: "invite", ticketWord: "BY INVITATION",
    tag: "Private events", title: "Your event, for your guests only", sub: "From free tickets to paid events. Share one link, and only the people you send it to can see your event and book.",
    list: ["Not listed on TicketRoom or Google", "One link or QR code to share", "Make a new link any time"],
    stripLabel: "HOST A PRIVATE EVENT AT", note: "Scan the code to get started", tags: "#TicketRoom #PrivateEvents #SouthAfrica" },
  { key: "boldprivate", name: "Big and bold: private", who: "Event organisers", path: "/sell", layout: "bold", big: "Private",
    tag: "For event organisers", title: "From free tickets to paid events", sub: "Only the people you send the link to can see your event and book.", cta: "Get started",
    list: [], tags: "#TicketRoom #PrivateEvents #SouthAfrica" },
  { key: "own", name: "Your own message", who: "Anyone", path: "/", art: "tickets", ticketWord: "ADMIT ONE",
    tag: "", title: "Your headline here", sub: "A line or two about your news or offer.", list: [], stripLabel: "FIND OUT MORE AT", note: "Scan the code to open TicketRoom", tags: "#TicketRoom #SouthAfrica" },
];

// The ticket illustration: three tickets fanned out, the front one with the QR code.
function ticketShape(g, w, h, tearAt) {
  const r = h * 0.12, nr = h * 0.1, tx = -w / 2 + w * tearAt;
  g.beginPath();
  g.moveTo(-w / 2 + r, -h / 2); g.lineTo(tx - nr, -h / 2); g.arc(tx, -h / 2, nr, Math.PI, 0, true); g.lineTo(w / 2 - r, -h / 2);
  g.arcTo(w / 2, -h / 2, w / 2, -h / 2 + r, r); g.lineTo(w / 2, h / 2 - r); g.arcTo(w / 2, h / 2, w / 2 - r, h / 2, r);
  g.lineTo(tx + nr, h / 2); g.arc(tx, h / 2, nr, 0, Math.PI, true); g.lineTo(-w / 2 + r, h / 2);
  g.arcTo(-w / 2, h / 2, -w / 2, h / 2 - r, r); g.lineTo(-w / 2, -h / 2 + r); g.arcTo(-w / 2, -h / 2, -w / 2 + r, -h / 2, r); g.closePath();
}
function ticketsArt(g, x, y, w, h, d) {
  const tw = Math.min(w * 0.8, h * 1.7), th = tw * 0.5, cx = x + w / 2, cy = y + h / 2, tear = 0.68;
  const one = (dx, dy, deg, paint) => { g.save(); g.translate(cx + dx * tw, cy + dy * th); g.rotate(deg * Math.PI / 180); paint(); g.restore(); };
  one(-0.1, -0.12, -11, () => { const ag = g.createLinearGradient(-tw / 2, -th / 2, tw / 2, th / 2); ag.addColorStop(0, "#F6B955"); ag.addColorStop(1, "#C98118"); g.fillStyle = ag; ticketShape(g, tw, th, tear); g.fill(); });
  one(0.09, 0.04, 7, () => { g.fillStyle = "#1B3770"; ticketShape(g, tw, th, tear); g.fill(); g.strokeStyle = "rgba(255,255,255,0.14)"; g.lineWidth = th * 0.012; g.stroke(); });
  one(0, 0.02, -3, () => {
    g.save(); g.shadowColor = "rgba(0,0,0,0.4)"; g.shadowBlur = th * 0.22; g.shadowOffsetY = th * 0.08; g.fillStyle = WHITE; ticketShape(g, tw, th, tear); g.fill(); g.restore();
    const tx = -tw / 2 + tw * tear, lx = -tw / 2 + tw * 0.08, inner = tx - lx - tw * 0.06;
    g.strokeStyle = "#C3CCDB"; g.lineWidth = th * 0.014; g.setLineDash([th * 0.05, th * 0.05]); g.beginPath(); g.moveTo(tx, -th / 2 + th * 0.14); g.lineTo(tx, th / 2 - th * 0.14); g.stroke(); g.setLineDash([]);
    const ls = th * 0.085; g.textBaseline = "alphabetic";
    g.font = font(900, ls); track(g, ls * 0.22); g.fillStyle = AMBER_DARK; g.fillText(d.ticketWord, lx, -th / 2 + th * 0.26); track(g, 0);
    if (d.ticketBig) {
      const f = fit(g, d.ticketBig, { weight: 900, size: th * 0.36, min: th * 0.2, maxW: inner, maxLines: 1, spacing: -0.03 });
      g.font = font(900, f.size); track(g, -0.03 * f.size); g.fillStyle = NAVY; g.fillText(f.lines[0], lx - 2, -th / 2 + th * 0.26 + f.size * 1.05); track(g, 0);
    } else {
      // Lines standing in for the event name, date and venue.
      [[0.62, 0.1, NAVY], [0.86, 0.06, "#C3CCDB"], [0.55, 0.06, "#C3CCDB"]].forEach(([len, bh, c], i) => {
        g.fillStyle = c; rr(g, lx, -th / 2 + th * (0.38 + i * 0.15), inner * len, th * bh, th * bh / 2); g.fill();
      });
    }
    g.fillStyle = AMBER; rr(g, lx, th / 2 - th * 0.2, inner * 0.34, th * 0.08, th * 0.04); g.fill();
    const q = Math.min(tw * (1 - tear) - tw * 0.1, th * 0.62), qx = tx + (tw / 2 - tx - q) / 2, qy = -q / 2;
    if (d.qr) { g.imageSmoothingEnabled = false; g.drawImage(d.qr, qx, qy, q, q); g.imageSmoothingEnabled = true; }
    else { g.strokeStyle = NAVY; g.lineWidth = th * 0.02; rr(g, qx, qy, q, q, q * 0.1); g.stroke(); }
  });
}
// A padlock and a chain link, drawn (no emoji or font icons on posters).
function lockGlyph(g, cx, cy, s, ink, hole) {
  const bw = s * 0.78, bh = s * 0.56, by = cy - s * 0.06, sy = cy - s * 0.23;
  g.strokeStyle = ink; g.lineWidth = s * 0.13; g.lineCap = "round";
  g.beginPath(); g.moveTo(cx - bw * 0.3, by + 1); g.lineTo(cx - bw * 0.3, sy); g.arc(cx, sy, bw * 0.3, Math.PI, 0); g.lineTo(cx + bw * 0.3, by + 1); g.stroke(); g.lineCap = "butt";
  g.fillStyle = ink; rr(g, cx - bw / 2, by, bw, bh, s * 0.1); g.fill();
  if (hole) { g.fillStyle = hole; g.beginPath(); g.arc(cx, by + bh * 0.4, s * 0.075, 0, Math.PI * 2); g.fill(); g.fillRect(cx - s * 0.032, by + bh * 0.4, s * 0.064, bh * 0.32); }
}
function linkGlyph(g, cx, cy, s, ink) {
  const lw = s * 0.62, lh = s * 0.36;
  g.save(); g.translate(cx, cy); g.rotate(-Math.PI / 4); g.strokeStyle = ink; g.lineWidth = s * 0.13;
  rr(g, -lw + s * 0.11, -lh / 2, lw, lh, lh / 2); g.stroke(); rr(g, -s * 0.11, -lh / 2, lw, lh, lh / 2); g.stroke();
  g.restore();
}
// Private events: an envelope with an invitation ticket coming out of it, an
// amber seal with a padlock, and the private link on a tag in front.
function inviteArt(g, x, y, w, h, d) {
  const ew = Math.min(w * 0.8, h / 0.98), eh = ew * 0.6, tw = ew * 0.84, th = tw * 0.5, stick = th * 0.62;
  const cx = x + w / 2, ex = cx - ew / 2, ey = y + (h - (stick + eh + ew * 0.06)) / 2 + stick;
  const vY = ey + eh * 0.34, sideY = ey + eh * 0.06, r = ew * 0.035;
  // The inside of the envelope and its open flap, behind the ticket.
  g.fillStyle = "#132B5E"; rr(g, ex, ey, ew, eh, r); g.fill();
  g.fillStyle = "#1F3F7D"; g.strokeStyle = "#1F3F7D"; g.lineJoin = "round"; g.lineWidth = ew * 0.02;
  g.beginPath(); g.moveTo(ex + r, ey); g.lineTo(cx, ey - eh * 0.48); g.lineTo(ex + ew - r, ey); g.closePath(); g.fill(); g.stroke();
  // The ticket, half out.
  g.save(); g.translate(cx + ew * 0.015, ey - stick + th / 2); g.rotate(-3 * Math.PI / 180);
  g.save(); g.shadowColor = "rgba(0,0,0,0.35)"; g.shadowBlur = th * 0.2; g.shadowOffsetY = th * 0.06; g.fillStyle = WHITE; ticketShape(g, tw, th, 0.7); g.fill(); g.restore();
  const tx = -tw / 2 + tw * 0.7, lx = -tw / 2 + tw * 0.08, inner = tx - lx - tw * 0.06;
  g.strokeStyle = "#C3CCDB"; g.lineWidth = th * 0.014; g.setLineDash([th * 0.05, th * 0.05]); g.beginPath(); g.moveTo(tx, -th / 2 + th * 0.14); g.lineTo(tx, th / 2 - th * 0.14); g.stroke(); g.setLineDash([]);
  const ls = th * 0.082, word = fit(g, d.ticketWord || "BY INVITATION", { weight: 900, size: ls, min: ls * 0.7, maxW: inner, maxLines: 1, spacing: 0.2 });
  g.font = font(900, word.size); track(g, word.size * 0.2); g.fillStyle = AMBER_DARK; g.textBaseline = "alphabetic"; g.fillText(word.lines[0], lx, -th / 2 + th * 0.25); track(g, 0);
  [[0.7, 0.1, NAVY], [0.88, 0.06, "#C3CCDB"], [0.5, 0.06, "#C3CCDB"]].forEach(([len, bh, c], i) => { g.fillStyle = c; rr(g, lx, -th / 2 + th * (0.34 + i * 0.14), inner * len, th * bh, th * bh / 2); g.fill(); });
  lockGlyph(g, tx + (tw / 2 - tx) / 2, -th / 2 + th * 0.33, th * 0.24, NAVY, WHITE);
  g.restore();
  // The front of the envelope, with its folds.
  const fg = g.createLinearGradient(0, sideY, 0, ey + eh); fg.addColorStop(0, "#22468A"); fg.addColorStop(1, "#173470");
  g.fillStyle = fg; g.beginPath(); g.moveTo(ex, sideY); g.lineTo(cx, vY); g.lineTo(ex + ew, sideY);
  g.arcTo(ex + ew, ey + eh, ex, ey + eh, r); g.arcTo(ex, ey + eh, ex, sideY, r); g.closePath(); g.fill();
  g.strokeStyle = "rgba(255,255,255,0.08)"; g.lineWidth = ew * 0.006;
  g.beginPath(); g.moveTo(ex + r * 0.6, ey + eh - r * 0.6); g.lineTo(cx, ey + eh * 0.6); g.lineTo(ex + ew - r * 0.6, ey + eh - r * 0.6); g.stroke();
  g.strokeStyle = "rgba(255,255,255,0.2)"; g.beginPath(); g.moveTo(ex, sideY); g.lineTo(cx, vY); g.lineTo(ex + ew, sideY); g.stroke();
  // The seal: amber, with a padlock.
  const sr = ew * 0.09, sy = vY + sr * 0.1;
  g.save(); g.shadowColor = "rgba(0,0,0,0.35)"; g.shadowBlur = sr * 0.4; g.shadowOffsetY = sr * 0.12;
  const sg = g.createRadialGradient(cx - sr * 0.3, sy - sr * 0.3, sr * 0.1, cx, sy, sr); sg.addColorStop(0, "#F8C46A"); sg.addColorStop(1, AMBER);
  g.fillStyle = sg; g.beginPath(); g.arc(cx, sy, sr, 0, Math.PI * 2); g.fill(); g.restore();
  g.strokeStyle = "rgba(138,82,0,0.45)"; g.lineWidth = sr * 0.07; g.beginPath(); g.arc(cx, sy, sr * 0.8, 0, Math.PI * 2); g.stroke();
  lockGlyph(g, cx, sy, sr * 0.9, NAVY, AMBER);
  // The private link, on a tag in front of the envelope.
  const ph = ew * 0.1, pw = ew * 0.7, px = cx - pw / 2 + ew * 0.14, py = ey + eh - ph * 0.5;
  g.save(); g.translate(px + pw / 2, py + ph / 2); g.rotate(2 * Math.PI / 180);
  g.save(); g.shadowColor = "rgba(0,0,0,0.35)"; g.shadowBlur = ph * 0.45; g.shadowOffsetY = ph * 0.12; g.fillStyle = WHITE; rr(g, -pw / 2, -ph / 2, pw, ph, ph / 2); g.fill(); g.restore();
  const ir = ph * 0.36; g.fillStyle = AMBER; g.beginPath(); g.arc(-pw / 2 + ph / 2, 0, ir, 0, Math.PI * 2); g.fill();
  linkGlyph(g, -pw / 2 + ph / 2, 0, ir * 1.25, NAVY);
  const lt = fit(g, `${d.host || "ticketroom.co.za"}/events/your-event-k7qwm4bz`, { weight: 700, size: ph * 0.36, min: ph * 0.22, maxW: pw - ph * 1.35, maxLines: 1 });
  g.font = font(700, lt.size); track(g, 0); g.fillStyle = NAVY; g.textBaseline = "middle"; g.fillText(lt.lines[0], -pw / 2 + ph * 1.05, ph * 0.03);
  g.restore();
}
// Numbered steps or ticked points, in amber circles.
function listArt(g, items, kind, x, y, w, size) {
  const c = size * 1.55, rowH = size * 2.05, gap = size * 0.7;
  items.forEach((text, i) => {
    const cy = y + i * rowH + c / 2;
    g.fillStyle = AMBER; g.beginPath(); g.arc(x + c / 2, cy, c / 2, 0, Math.PI * 2); g.fill();
    if (kind === "steps") {
      g.font = font(900, size * 0.9); track(g, 0); g.fillStyle = NAVY; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(String(i + 1), x + c / 2, cy + size * 0.04); g.textAlign = "left";
    } else {
      g.strokeStyle = NAVY; g.lineWidth = size * 0.16; g.lineCap = "round"; g.lineJoin = "round";
      g.beginPath(); g.moveTo(x + c * 0.3, cy + c * 0.02); g.lineTo(x + c * 0.45, cy + c * 0.17); g.lineTo(x + c * 0.72, cy - c * 0.16); g.stroke(); g.lineCap = "butt";
    }
    const f = fit(g, text, { weight: 800, size, min: size * 0.7, maxW: w - c - gap, maxLines: 1 });
    g.font = font(800, f.size); g.fillStyle = WHITE; g.textBaseline = "middle"; g.fillText(f.lines[0], x + c + gap, cy + size * 0.04);
  });
  return items.length ? items.length * rowH - (rowH - c) : 0;
}
function drawBrand(canvas, fmt, d) {
  const W = fmt.w, H = fmt.h, u = W / 1080, g = canvas.getContext("2d");
  canvas.width = W; canvas.height = H;
  background(g, W, H);
  const story = fmt.key === "story", square = fmt.key === "square", print = fmt.key === "a4";
  const P = (story ? 84 : square ? 64 : print ? 96 : 72) * u;
  const top = (story ? 150 : square ? 56 : print ? 110 : 64) * u, logoH = (story ? 62 : square ? 48 : 58) * u;
  logo(g, P, top, logoH);
  g.font = font(800, (story ? 30 : square ? 25 : 27) * u); track(g, 0); g.textBaseline = "middle"; g.fillStyle = SOFT; g.textAlign = "right";
  g.fillText(d.host || "ticketroom.co.za", W - P, top + logoH / 2); g.textAlign = "left";
  const pw = W - P * 2;
  const stripH = (story ? 250 : square ? 164 : print ? 250 : 206) * u, bottom = (story ? 260 : square ? 56 : print ? 130 : 64) * u;
  const startY = top + logoH + (story ? 70 : square ? 40 : 56) * u, endY = H - bottom - stripH - (story ? 64 : square ? 30 : 44) * u;
  const tagSize = (story ? 26 : square ? 18 : 22) * u, tagH = d.tag ? tagSize * 2.3 : 0, tagGap = (story ? 30 : square ? 16 : 24) * u;
  const listSize = (story ? 40 : square ? 28 : print ? 38 : 34) * u, list = d.list.slice(0, 4);
  const listH = list.length ? list.length * listSize * 2.05 - listSize * 0.5 : 0, listGap = list.length ? (square ? 26 : 40) * u : 0;
  const subSize = (story ? 36 : square ? 25 : print ? 34 : 31) * u, artGap = (story ? 64 : square ? 30 : 50) * u;
  let t, s, artH = 0, used = 0;
  for (let cap = (story ? 132 : square ? 78 : print ? 120 : 104); ; cap -= 4) {
    t = fit(g, d.title, { weight: 900, size: cap * u, min: Math.min(cap, story ? 64 : 44) * u, maxW: pw, maxLines: 3, spacing: -0.035 });
    s = d.sub ? fit(g, d.sub, { weight: 500, size: subSize, min: subSize * 0.8, maxW: pw, maxLines: square ? 2 : 3 }) : null;
    const textH = tagH + (d.tag ? tagGap : 0) + t.lines.length * t.size + (s ? subSize * 0.7 + s.lines.length * s.size * 1.32 : 0) + listGap + listH;
    artH = endY - startY - textH - artGap;
    used = textH;
    if (artH >= pw * 0.34 || cap <= 48) break;
  }
  // Too little room for the picture (square posts with points): leave it out.
  const showArt = artH >= pw * (square ? 0.3 : 0.26);
  artH = showArt ? Math.min(artH, pw * (print ? 1.0 : 0.82)) : 0;
  const spare = Math.max(0, endY - startY - used - (showArt ? artH + artGap : 0));
  let y = startY + spare * (story || !showArt ? 0.5 : 0.35);
  if (showArt) {
    if (d.img) posterCard(g, d.img, P, y, pw, artH, d.title);
    else if (d.art === "invite") inviteArt(g, P, y, pw, artH, d);
    else ticketsArt(g, P, y, pw, artH, d);
    y += artH + artGap;
  }
  if (d.tag) { pill(g, d.tag, P, y, tagSize); y += tagH + tagGap; }
  g.fillStyle = WHITE; g.textBaseline = "alphabetic"; g.font = font(900, t.size); track(g, -0.035 * t.size);
  t.lines.forEach((l, i) => g.fillText(l, P - 4 * u, y + t.size * 0.82 + i * t.size));
  y += t.lines.length * t.size;
  if (s) {
    y += subSize * 0.7;
    g.font = font(500, s.size); track(g, 0); g.fillStyle = SOFT;
    s.lines.forEach((l, i) => g.fillText(l, P, y + s.size * 0.95 + i * s.size * 1.32));
    y += s.lines.length * s.size * 1.32;
  }
  if (list.length) { y += listGap; listArt(g, list, d.art === "steps" ? "steps" : "checks", P, y, pw, listSize); }
  ticketStrip(g, { ...d, scale: u, hidePrice: true }, P, H - bottom - stripH, pw, stripH, DEEP);
  if (story) {
    g.font = font(800, 28 * u); track(g, 28 * u * 0.2); g.textAlign = "center"; g.fillStyle = SOFT; g.textBaseline = "middle";
    g.fillText("SCAN THE CODE OR TAP THE LINK", W / 2, H - bottom + Math.min(110 * u, bottom / 2)); g.textAlign = "left"; track(g, 0);
  }
}

// ---------------------------------------------------------------- Big and bold
// A light poster: a giant number or word cut by amber bands, a short headline
// ending in an amber dot, and a column on the right with the button and the
// QR code. Same sizes as the other TicketRoom posters.
const CREAM = "#F7F3EA";
const BOLD_COLOURS = [["blue", "Blue and amber", "#1F3FAF"], ["navy", "Navy and amber", NAVY]];
const boldInk = (k) => (BOLD_COLOURS.find((c) => c[0] === k) || BOLD_COLOURS[0])[2];
function rng(seed) { let s = seed >>> 0; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296; }
function logoWidth(g, h) { const size = h * 0.74; g.font = font(900, size); track(g, -0.02 * size); const w = g.measureText("TICKETROOM").width; track(g, 0); return 68 * h / 48 + w; }
// The big word: ink letters, light where they cross the column, two amber "/"
// bands across them and full stops in amber.
function bigWord(g, text, x, base, size, ink, colX) {
  const sp = -0.055 * size;
  g.font = font(900, size); track(g, sp); g.textBaseline = "alphabetic";
  g.lineJoin = "round"; g.strokeStyle = CREAM; g.lineWidth = Math.max(2, size * 0.014); g.strokeText(text, x, base);
  const w = Math.ceil(g.measureText(text).width + size * 0.3), h = Math.ceil(size * 1.15), bx = size * 0.1, bb = size * 0.98;
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const o = c.getContext("2d");
  o.font = font(900, size); track(o, sp); o.textBaseline = "alphabetic"; o.fillStyle = ink; o.fillText(text, bx, bb);
  o.globalCompositeOperation = "source-atop";
  o.fillStyle = CREAM; o.fillRect(colX - (x - bx), 0, w, h);
  o.fillStyle = AMBER;
  o.save(); o.translate(w / 2, bb - size * 0.36); o.rotate(-0.26 * Math.PI);
  const L = Math.hypot(w, h);
  o.fillRect(-L, -size * 0.5, 2 * L, size * 0.2); o.fillRect(-L, size * 0.1, 2 * L, size * 0.26);
  o.restore();
  [...text].forEach((ch, i) => { if (ch === ".") o.fillText(".", bx + o.measureText(text.slice(0, i)).width, bb); });
  g.drawImage(c, x - bx, base - bb);
  track(g, 0);
}
function drawBold(canvas, fmt, d) {
  const W = fmt.w, H = fmt.h, u = W / 1080, g = canvas.getContext("2d");
  canvas.width = W; canvas.height = H;
  const ink = boldInk(d.palette);
  const story = fmt.key === "story", square = fmt.key === "square", print = fmt.key === "a4";
  const P = (story ? 72 : square ? 56 : print ? 80 : 64) * u;
  const top = (story ? 150 : square ? 46 : print ? 96 : 60) * u, logoH = (story ? 58 : square ? 44 : 52) * u;
  const x0 = Math.round(W * 0.7), colW = W - x0, m = 26 * u;
  const footH = (square ? 84 : story ? 112 : 96) * u, safeB = story ? 270 * u : 0;
  const Bh = H * (square ? 0.15 : story ? 0.15 : 0.17);

  // Background: cream, the amber disc at the top, the ink circle rising from the
  // bottom left with an amber circle in the corner, the column and its flare.
  g.fillStyle = CREAM; g.fillRect(0, 0, W, H);
  g.fillStyle = AMBER; g.beginPath(); g.arc(x0 + colW * 0.05, 0, W * 0.28, 0, Math.PI * 2); g.fill();
  const R = W * 0.78;
  g.fillStyle = ink; g.beginPath(); g.arc(W * 0.22, H - Bh + R, R, 0, Math.PI * 2); g.fill();
  g.fillStyle = AMBER; g.beginPath(); g.arc(W * 0.03, H + W * 0.02, W * 0.25, 0, Math.PI * 2); g.fill();
  // Above the rising circle, towards the column: dots on a grid that grow
  // towards the curve, like a printed halftone.
  const arcY = (x) => H - Bh + R - Math.sqrt(Math.max(0, R * R - (x - W * 0.22) ** 2));
  const s = 8 * u, band = 64 * u, rnd = rng(20261210);
  g.fillStyle = ink;
  for (let x = W * 0.46; x < x0; x += s) {
    const edge = arcY(x + s / 2), fade = Math.min(1, (x - W * 0.46) / (W * 0.1));
    for (let y = edge - band; y < edge + s; y += s) {
      const f = Math.min(1, Math.max(0, (y - (edge - band)) / band)) * fade;
      const r = s * 0.62 * Math.sqrt(f) * (0.75 + rnd() * 0.5);
      if (r < 0.4 * u) continue;
      g.beginPath(); g.arc(x + s / 2 + (rnd() - 0.5) * s * 0.4, y + s / 2 + (rnd() - 0.5) * s * 0.4, r, 0, Math.PI * 2); g.fill();
    }
  }
  g.fillStyle = ink; g.fillRect(x0, 0, colW, H);

  // The column: the corner line, the button and the QR code.
  const qrS = d.qr ? Math.min(colW - 2 * m, (square ? 236 : 270) * u) : 0, pillH = (square ? 58 : 66) * u;
  const qrBottom = H - Math.max(footH, safeB) - (square ? 24 : 40) * u;
  const pillTop = qrBottom - (qrS ? qrS + 22 * u : 0) - pillH;
  if (d.tag) {
    // One line when it fits at a readable size; otherwise two.
    const one = fit(g, d.tag, { weight: 500, size: (story ? 26 : 22) * u, min: 16 * u, maxW: colW - 2 * m, maxLines: 1, spacing: 0.02 });
    const t = one.lines[0].endsWith("...") ? fit(g, d.tag, { weight: 500, size: (story ? 26 : 22) * u, min: 15 * u, maxW: colW - 2 * m, maxLines: 2, spacing: 0.02 }) : one;
    g.font = font(500, t.size); track(g, 0.02 * t.size); g.fillStyle = CREAM; g.textAlign = "right"; g.textBaseline = "middle";
    t.lines.forEach((l, i) => g.fillText(l, W - m, top + logoH / 2 + (i - (t.lines.length - 1) / 2) * t.size * 1.25));
    g.textAlign = "left"; track(g, 0);
  }
  if (d.cta) {
    const px = x0 + m, pw = colW - 2 * m;
    g.fillStyle = AMBER; rr(g, px, pillTop, pw, pillH, pillH / 2); g.fill();
    const a = pillH * 0.22; // the arrow, drawn
    const t = fit(g, d.cta, { weight: 800, size: pillH * 0.4, min: pillH * 0.26, maxW: pw - pillH * 0.8 - a * 2.2, maxLines: 1 });
    g.font = font(800, t.size); track(g, 0); g.textBaseline = "middle"; g.fillStyle = ink;
    const tw = g.measureText(t.lines[0]).width, sx = px + (pw - tw - a * 2.2) / 2;
    g.fillText(t.lines[0], sx, pillTop + pillH / 2 + 1);
    const ax = sx + tw + a * 1.4, ay = pillTop + pillH / 2;
    g.strokeStyle = ink; g.lineWidth = Math.max(2, pillH * 0.06); g.lineCap = "round"; g.lineJoin = "round";
    g.beginPath(); g.moveTo(ax, ay - a); g.lineTo(ax, ay + a); g.moveTo(ax - a * 0.7, ay + a * 0.3); g.lineTo(ax, ay + a); g.lineTo(ax + a * 0.7, ay + a * 0.3); g.stroke(); g.lineCap = "butt";
  }
  if (d.qr) {
    const qx = x0 + (colW - qrS) / 2, qy = qrBottom - qrS, pad = qrS * 0.07;
    g.save(); g.shadowColor = "rgba(0,0,0,0.25)"; g.shadowBlur = 24 * u; g.shadowOffsetY = 8 * u;
    g.fillStyle = WHITE; rr(g, qx, qy, qrS, qrS, 22 * u); g.fill(); g.restore();
    g.imageSmoothingEnabled = false; g.drawImage(d.qr, qx + pad, qy + pad, qrS - pad * 2, qrS - pad * 2); g.imageSmoothingEnabled = true;
  }
  // The strip at the bottom right: the web address and the logo.
  const fl = W * 0.4;
  g.fillStyle = CREAM; g.fillRect(fl, H - footH, W - fl, footH);
  const lh = footH * 0.44, lw = logoWidth(g, lh);
  logo(g, W - m - lw, H - footH / 2 - lh / 2, lh, { ink, cut: CREAM });
  const host = fit(g, d.host || "ticketroom.co.za", { weight: 800, size: footH * 0.24, min: footH * 0.16, maxW: W - m - lw - 40 * u - (fl + m), maxLines: 1 });
  g.font = font(800, host.size); track(g, 0); g.fillStyle = ink; g.textBaseline = "middle"; g.textAlign = "right";
  const hx = W - m - lw - 40 * u;
  g.fillText(host.lines[0], hx, H - footH / 2);
  g.fillStyle = ink; g.fillRect(hx + 18 * u, H - footH / 2 - lh * 0.45, Math.max(2, 2 * u), lh * 0.9);
  g.textAlign = "left";

  // Top left: the logo. Then the big word, the headline and the text.
  logo(g, P, top, logoH, { ink, cut: CREAM });
  const bigText = String(d.big || "").trim().slice(0, 8);
  const leftW = x0 - P - 30 * u, leftBottom = H - Bh - 30 * u;
  const title = String(d.title || "").trim().replace(/[.\s]+$/, "");
  const bigTop = top + logoH + (story ? 110 : square ? 30 : 56) * u, gapB = (story ? 90 : square ? 34 : 56) * u;
  const subSize = (story ? 38 : square ? 26 : print ? 34 : 31) * u;
  let size = 0;
  if (bigText) { g.font = font(900, 100); track(g, -5.5); size = Math.min(100 * (W - P * 1.4) / g.measureText(bigText).width, H * (story ? 0.24 : 0.3)); track(g, 0); }
  let t, sub, room, textH;
  for (;;) {
    const after = bigTop + size * 0.73 + (bigText ? gapB : 0);
    room = leftBottom - after;
    t = fit(g, title, { weight: 900, size: Math.min((story ? 124 : square ? 86 : print ? 112 : 104) * u, Math.max(40 * u, room * 0.42)), min: 40 * u, maxW: leftW - 40 * u, maxLines: 2, spacing: -0.04 });
    sub = d.sub ? fit(g, d.sub, { weight: 500, size: subSize, min: subSize * 0.8, maxW: leftW, maxLines: square ? 2 : 3 }) : null;
    textH = t.lines.length * t.size * 1.02 + (sub ? subSize * 0.7 + sub.lines.length * sub.size * 1.3 : 0);
    const clear = !bigText || bigTop + size * 0.73 <= pillTop - 30 * u;
    if ((textH <= room && clear) || size < 120 * u) break;
    size *= 0.94;
  }
  const spare = Math.max(0, room - textH);
  const shift = bigText ? Math.max(0, Math.min(spare * 0.35, pillTop - 30 * u - (bigTop + size * 0.73))) : spare * 0.35;
  if (bigText) bigWord(g, bigText, P - size * 0.03, bigTop + shift + size * 0.73, size, ink, x0);
  let y = bigTop + shift + (bigText ? size * 0.73 + gapB : 0) + (spare - shift) * (story ? 0.55 : 0.3);
  g.fillStyle = ink; g.textBaseline = "alphabetic"; g.font = font(900, t.size); track(g, -0.04 * t.size);
  t.lines.forEach((l, i) => g.fillText(l, P - 3 * u, y + t.size * 0.8 + i * t.size * 1.02));
  const last = t.lines[t.lines.length - 1] || "", dotR = t.size * 0.105;
  const lw2 = g.measureText(last).width; track(g, 0);
  g.fillStyle = AMBER; g.beginPath(); g.arc(P - 3 * u + lw2 + dotR * 1.6, y + t.size * 0.8 + (t.lines.length - 1) * t.size * 1.02 - dotR, dotR, 0, Math.PI * 2); g.fill();
  y += t.lines.length * t.size * 1.02;
  if (sub) {
    y += subSize * 0.7;
    g.font = font(500, sub.size); g.fillStyle = ink; track(g, -0.01 * sub.size);
    sub.lines.forEach((l, i) => g.fillText(l, P, y + sub.size * 0.95 + i * sub.size * 1.3));
    track(g, 0);
  }
}

// Round a count down for a public post: 37, 370+, 3 700+, 37 000+, 1.2M+.
export function roundDown(n) {
  n = Math.max(0, Math.floor(Number(n) || 0));
  const sp = (v) => String(v).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  if (n < 100) return String(n);
  if (n < 1000) return `${Math.floor(n / 10) * 10}+`;
  if (n < 10000) return `${sp(Math.floor(n / 100) * 100)}+`;
  if (n < 1e6) return `${sp(Math.floor(n / 1000) * 1000)}+`;
  return `${(Math.floor(n / 1e5) / 10).toFixed(1).replace(/\.0$/, "")}M+`;
}
const TRACTION_METRICS = {
  tickets: ["Tickets booked", "Tickets booked on TicketRoom"],
  events: ["Events listed", "Events on TicketRoom"],
  organisers: ["Organisers", "Organisers selling on TicketRoom"],
  customers: ["Customers", "Fans on TicketRoom"],
};
async function brandStudio(main, head) {
  await loadFonts();
  const pick = () => BRAND.find((b) => b.key === sessionStorage.getItem("adm_brand")) || BRAND[0];
  let tpl = pick(), photo = null, qrCache = {};
  const state = {};
  const reset = () => Object.assign(state, { tag: tpl.tag, title: tpl.title, sub: tpl.sub, list: [...tpl.list], path: tpl.path, showQr: true, big: tpl.big || "", cta: tpl.cta || "", palette: state.palette || "blue" });
  const bold = () => tpl.layout === "bold";
  // The real counts for "Tickets booked", fetched once when it is opened.
  let traction = null;
  const loadTraction = async () => { if (tpl.traction && !traction) traction = await get("/api/admin/traction").catch(() => null); };
  const fillTraction = () => {
    if (!tpl.traction || !traction) return;
    const m = state.metric || "tickets";
    state.big = roundDown(traction[m]); state.title = TRACTION_METRICS[m][1];
    const bits = [traction.cities > 1 ? `${roundDown(traction.cities)} towns and cities` : "", m !== "organisers" && traction.organisers > 1 ? `${roundDown(traction.organisers)} organisers` : ""].filter(Boolean);
    state.sub = bits.length ? `Across ${bits.join(", from ")}. Thank you for coming out.` : "Thank you for coming out.";
  };
  reset();
  await loadTraction(); fillTraction();
  const url = () => location.origin + (state.path === "/" ? "" : state.path);
  const shortUrl = () => url().replace(/^https?:\/\//, "");
  const qrFor = async (link) => qrCache[link] ||= await post("/api/admin/qr", { text: link, dark: "#0B1D3F", light: "#FFFFFF" })
    .then((r) => loadImage(URL.createObjectURL(new Blob([r.svg], { type: "image/svg+xml" })))).catch(() => null);
  const caption = () => {
    const pts = bold() ? [] : state.list.filter(Boolean);
    return [state.title, state.sub, pts.length ? pts.map((p, i) => (tpl.art === "steps" ? `${i + 1}. ` : "• ") + p).join("\n") : "", shortUrl(), tpl.tags]
      .filter((x) => x && String(x).trim()).join("\n\n");
  };

  render(main, html`${head("TicketRoom posters", "Posters that market TicketRoom itself, for social media and print, in TicketRoom's design. Pick a template, change the words if you like, and download.", html`<a class="btn btn-ghost" href="#/social">Event posts</a><button class="btn btn-primary" data-all>Download all</button>`)}
    <div class="brand-picks" role="radiogroup" aria-label="Template">${BRAND.map((b) => html`<button class="brand-pick" role="radio" data-t="${b.key}" aria-checked="${b.key === tpl.key}"><strong>${b.name}</strong><span class="tiny muted">${b.who}</span></button>`)}</div>
    <section class="card stack social-controls mt" id="bp-form"></section>
    <div class="social-grid brand-grid mt">${BRAND_FORMATS.map((f) => html`<figure class="card social-card" data-fmt="${f.key}">
      <canvas class="social-canvas social-${f.key}" aria-label="${f.name} preview"></canvas>
      <figcaption class="row between"><span><strong>${f.name}</strong> <span class="small muted">${f.size}</span><br><span class="tiny muted">${f.hint}</span></span>
        <button class="btn btn-dark btn-sm" data-dl="${f.key}">Download PNG</button></figcaption>
      ${f.key === "a4" ? html`<div class="ps-print"><div class="ps-print-row"><div class="field"><label for="bp-paper">Print size</label><select id="bp-paper" data-paper>${PAPER.map((p) => html`<option value="${p.key}" ${raw(p.key === "a4" ? "selected" : "")}>${p.name} (${p.mm[0]} × ${p.mm[1]} mm)</option>`)}</select></div>
        <button class="btn btn-ghost btn-sm" data-pdf>PDF for printing</button></div>
        <label class="check"><input type="checkbox" data-bleed><span>For a print shop: 3 mm bleed and crop marks</span></label></div>` : ""}</figure>`)}</div>
    <section class="card stack mt"><div class="card-title"><h3 class="mb-0">Caption</h3><button class="btn btn-ghost btn-sm" data-copy>Copy</button></div>
      <textarea id="bp-caption" rows="7"></textarea><p class="tiny muted mb-0">Edit before you post.</p></section>`);

  let queued = false;
  // One poster on a canvas at a given size (the previews, and the print PDFs at paper size).
  const drawOne = async (canvas, f) => {
    const qr = state.showQr ? await qrFor(url()) : null;
    if (bold()) drawBold(canvas, f, { ...state, qr, host: location.host });
    else drawBrand(canvas, f, { ...state, list: state.list.filter(Boolean), art: tpl.art, ticketWord: tpl.ticketWord, ticketBig: tpl.ticketBig, img: photo, qr, stripLabel: tpl.stripLabel, stripBig: shortUrl(), host: location.host, cta: tpl.note });
  };
  const paint = async () => {
    for (const f of BRAND_FORMATS) await drawOne($(`[data-fmt="${f.key}"] canvas`, main), f);
    $("#bp-caption").value = caption();
  };
  const repaint = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; paint(); }); };
  const form = () => {
    if (bold()) return boldForm();
    render($("#bp-form", main), html`<div class="grid-3">
        <div class="field"><label for="bp-tag">Label</label><input id="bp-tag" maxlength="26" value="${state.tag}" placeholder="No label"><span class="hint">The amber tag. Leave it empty for none.</span></div>
        <div class="field"><label for="bp-title">Headline</label><input id="bp-title" maxlength="80" value="${state.title}"><span class="hint">Shorter reads bigger.</span></div>
        <div class="field"><label for="bp-link">Link and QR code</label><select id="bp-link">${BRAND_LINKS.map(([p, l]) => html`<option value="${p}" ${raw(p === state.path ? "selected" : "")}>${l}</option>`)}</select></div></div>
      <div class="grid-2">
        <div class="field"><label for="bp-sub">Text <span class="muted">(optional)</span></label><textarea id="bp-sub" rows="4" maxlength="200">${state.sub}</textarea></div>
        <div class="field"><label for="bp-list">${tpl.art === "steps" ? "Steps" : "Points"}, one per line <span class="muted">(optional, up to 4)</span></label><textarea id="bp-list" rows="4" maxlength="240">${state.list.join("\n")}</textarea></div></div>
      <div class="row">
        <label class="check"><input type="checkbox" id="bp-qr" ${raw(state.showQr ? "checked" : "")}><span>Show the QR code</span></label>
        <label class="btn btn-ghost btn-sm bp-photo">${photo ? "Change photo" : "Add your own photo"}<input type="file" id="bp-photo" accept="image/png,image/jpeg,image/webp" hidden></label>
        ${photo ? html`<button class="btn-link" data-nophoto>Use the ticket picture</button>` : ""}
        <button class="btn-link" data-reset>Back to the template's words</button></div>
      <p class="tiny muted mb-0">A photo you add stays on this computer; it is not uploaded. Keep the words factual: no prices or fees on these posters.</p>`);
    const on = (id, ev, fn) => $(id, main).addEventListener(ev, fn);
    on("#bp-tag", "input", (e) => { state.tag = e.target.value.trim(); repaint(); });
    on("#bp-title", "input", (e) => { state.title = e.target.value.trim() || tpl.title; repaint(); });
    on("#bp-sub", "input", (e) => { state.sub = e.target.value.trim(); repaint(); });
    on("#bp-list", "input", (e) => { state.list = e.target.value.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 4); repaint(); });
    on("#bp-link", "change", (e) => { state.path = e.target.value; repaint(); });
    on("#bp-qr", "change", (e) => { state.showQr = e.target.checked; repaint(); });
    on("#bp-photo", "change", async (e) => {
      const file = e.target.files?.[0]; if (!file) return;
      const img = await loadImage(URL.createObjectURL(file));
      if (!img) { toast("That image could not be opened. Try a JPG or PNG.", "bad"); return; }
      photo = img; form(); repaint();
    });
    $("[data-nophoto]", main)?.addEventListener("click", () => { photo = null; form(); repaint(); });
    $("[data-reset]", main).addEventListener("click", () => { reset(); form(); repaint(); });
  };
  // The "Big and bold" templates: a big number or word, a button, the colours.
  const boldForm = () => {
    render($("#bp-form", main), html`${tpl.traction ? html`<div class="grid-3"><div class="field"><label for="bp-metric">Number to show</label><select id="bp-metric">${Object.entries(TRACTION_METRICS).map(([k, [l]]) => html`<option value="${k}" ${raw(k === (state.metric || "tickets") ? "selected" : "")}>${l}${traction ? ` (${Number(traction[k]).toLocaleString("en-ZA")})` : ""}</option>`)}</select></div>
        <p class="small muted span-2" data-traction-note>${traction ? `Real numbers from TicketRoom, rounded down. Test events and test orders are left out. Counted ${new Date(traction.at).toLocaleString("en-ZA", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Johannesburg" })}.` : "The numbers could not be loaded. Type them in yourself."}</p></div>` : ""}
      <div class="grid-3">
        <div class="field"><label for="bp-big">Big number or word</label><input id="bp-big" maxlength="8" value="${state.big}" placeholder="e.g. 2027 or 12.10"><span class="hint">Up to 8 characters: a year, a date like 12.10, or a short word.</span></div>
        <div class="field"><label for="bp-title">Headline</label><input id="bp-title" maxlength="60" value="${state.title}"><span class="hint">Ends with an amber dot.</span></div>
        <div class="field"><label for="bp-link">Link and QR code</label><select id="bp-link">${BRAND_LINKS.map(([p, l]) => html`<option value="${p}" ${raw(p === state.path ? "selected" : "")}>${l}</option>`)}</select></div></div>
      <div class="grid-3">
        <div class="field"><label for="bp-tag">Corner line <span class="muted">(optional)</span></label><input id="bp-tag" maxlength="40" value="${state.tag}" placeholder="No corner line"></div>
        <div class="field"><label for="bp-cta">Button words</label><input id="bp-cta" maxlength="22" value="${state.cta}"></div>
        <div class="field"><label for="bp-colours">Colours</label><select id="bp-colours">${BOLD_COLOURS.map(([k, l]) => html`<option value="${k}" ${raw(k === state.palette ? "selected" : "")}>${l}</option>`)}</select></div></div>
      <div class="field"><label for="bp-sub">Text <span class="muted">(optional)</span></label><textarea id="bp-sub" rows="2" maxlength="120">${state.sub}</textarea></div>
      <div class="row">
        <label class="check"><input type="checkbox" id="bp-qr" ${raw(state.showQr ? "checked" : "")}><span>Show the QR code</span></label>
        <button class="btn-link" data-reset>Back to the template's words</button></div>
      <p class="tiny muted mb-0">Keep the words factual: no prices or fees on these posters.</p>`);
    const on = (id, ev, fn) => $(id, main).addEventListener(ev, fn);
    on("#bp-big", "input", (e) => { state.big = e.target.value.trim(); repaint(); });
    on("#bp-title", "input", (e) => { state.title = e.target.value.trim() || tpl.title; repaint(); });
    on("#bp-tag", "input", (e) => { state.tag = e.target.value.trim(); repaint(); });
    on("#bp-cta", "input", (e) => { state.cta = e.target.value.trim(); repaint(); });
    on("#bp-sub", "input", (e) => { state.sub = e.target.value.trim(); repaint(); });
    on("#bp-colours", "change", (e) => { state.palette = e.target.value; repaint(); });
    on("#bp-link", "change", (e) => { state.path = e.target.value; repaint(); });
    on("#bp-qr", "change", (e) => { state.showQr = e.target.checked; repaint(); });
    $("[data-reset]", main).addEventListener("click", () => { reset(); fillTraction(); form(); repaint(); });
    $("#bp-metric", main)?.addEventListener("change", (e) => { state.metric = e.target.value; fillTraction(); form(); repaint(); });
  };
  form(); await paint();

  $$("[data-t]", main).forEach((b) => b.addEventListener("click", () => {
    sessionStorage.setItem("adm_brand", b.dataset.t); tpl = pick(); reset();
    $$("[data-t]", main).forEach((x) => x.setAttribute("aria-checked", String(x === b)));
    form(); repaint();
    if (tpl.traction) loadTraction().then(() => { if (!tpl.traction) return; fillTraction(); form(); repaint(); });
  }));
  const save = (key) => new Promise((ok) => $(`[data-fmt="${key}"] canvas`, main).toBlob((blob) => {
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `ticketroom-${tpl.key}-${key}.png`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); ok();
  }, "image/png"));
  $$("[data-dl]", main).forEach((b) => b.addEventListener("click", () => save(b.dataset.dl)));
  $("[data-pdf]", main).addEventListener("click", async (ev) => {
    const btn = ev.currentTarget; if (btn.disabled) return;
    btn.disabled = true;
    try {
      const paper = PAPER.find((p) => p.key === $("[data-paper]", main).value) || PAPER[1], bleed = $("[data-bleed]", main).checked;
      const a4 = BRAND_FORMATS.find((f) => f.key === "a4");
      const pdf = await posterPdf((c, w, h) => drawOne(c, { ...a4, w, h }), paper, { bleed, title: `TicketRoom ${tpl.name} poster` });
      saveFile(pdf, `ticketroom-${tpl.key}-${paper.key}${bleed ? "-print-shop" : ""}.pdf`);
    } catch (err) { toast(`${err.message || "The PDF could not be made."} Try a smaller paper size.`, "bad"); }
    finally { btn.disabled = false; }
  });
  $("[data-all]", main).addEventListener("click", async () => { for (const f of BRAND_FORMATS) { await save(f.key); await new Promise((r) => setTimeout(r, 350)); } toast("Four posters downloaded.", "good"); });
  $("[data-copy]", main).addEventListener("click", async () => { try { await navigator.clipboard.writeText($("#bp-caption").value); toast("Caption copied.", "good"); } catch { $("#bp-caption").select(); } });
}

// ---------------------------------------------------------------- greeting videos
// A Happy New Year story video (1080 x 1920, 12 seconds) drawn by the story video kit in
// storyvideo.js and made into an MP4 on this device, the same way organisers make their
// event story video. The year fills itself in: from November it is next year.
async function greetingStudio(main, head) {
  const [{ storyVideo: SV }, { STORY }] = await Promise.all([import("/assets/posters.js?build=2026-10-22-phases"), import("/assets/storyvideo.js?build=2026-10-22-phases")]);
  const now = new Date(), autoYear = now.getFullYear() + (now.getMonth() >= 10 ? 1 : 0);
  const site = /(^|\.)ticketroom\.co\.za$/i.test(location.hostname) ? "www.TicketRoom.co.za" : location.host;
  const message = (y) => `Thank you for every night out in ${y - 1}.\nSee you at the next one.`;
  const caption = (y) => [`Happy New Year from TicketRoom.`, `Thank you for every night out in ${y - 1}. See you at the next show in ${y}.`, site, "", `#HappyNewYear #${y} #TicketRoom #NightOut #LiveEvents #SouthAfrica`].join("\n");
  const state = { year: autoYear, message: message(autoYear), msgEdited: false, capEdited: false };
  const PLAY = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 2.6v10.8l8.6-5.4z" fill="currentColor"/></svg>';
  render(main, html`${head("Greeting videos", "Story videos in TicketRoom's design for Stories, Reels, WhatsApp Status and TikTok.", html`<a class="btn btn-ghost" href="#/social">Social posts</a>`)}
    <section class="card sv-card" aria-labelledby="gv-h">
      <div class="sv-stage"><canvas data-sv width="540" height="960" role="img" aria-label="Happy New Year story video preview"></canvas></div>
      <div class="stack sv-side">
        <div><h2 class="sv-h" id="gv-h">Happy New Year</h2>
          <p class="mb-0">A 12 second video (1080 × 1920). Last year's ticket is torn at the door, the new year's ticket slides in, and the door opens onto TicketRoom's web address.</p></div>
        <div class="grid-2">
          <div class="field"><label for="gv-year">New year</label><input id="gv-year" type="number" inputmode="numeric" min="2024" max="2099" step="1" value="${state.year}"><span class="hint">The torn ticket shows the year before.</span></div>
        </div>
        <div class="field"><label for="gv-msg">Message</label><textarea id="gv-msg" rows="2" maxlength="110">${state.message}</textarea><span class="hint">Two short lines read best. Start a new line with Enter.</span></div>
        <p class="small muted mb-0">Made on this device, nothing is uploaded. It has no sound, so you can add music in the app you post it to.</p>
        <div class="row"><button type="button" class="btn btn-ghost" data-sv-play aria-pressed="false">${raw(PLAY)}<span>Play preview</span></button>
          <button type="button" class="btn btn-primary" data-sv-make>Make the video</button></div>
        <div class="sv-progress" data-sv-progress hidden><progress max="100" value="0" aria-label="Making the video"></progress><span class="small muted" data-sv-state role="status"></span></div>
      </div>
    </section>
    <section class="card stack mt"><div class="card-title"><h3 class="mb-0">Caption</h3><button type="button" class="btn btn-ghost btn-sm" data-copy>Copy</button></div>
      <textarea id="gv-caption" rows="5">${caption(state.year)}</textarea><p class="tiny muted mb-0">Edit before you post.</p></section>`);

  const sv = $("[data-sv]", main), playBtn = $("[data-sv-play]", main);
  let fn = null, key = "", run = 0, busy = false;
  const year = () => { const y = Math.round(Number(state.year)); return y >= 2024 && y <= 2099 ? y : autoYear; };
  async function videoFn() {
    const k = JSON.stringify([year(), state.message]);
    if (!fn || k !== key) { fn = await SV.newYear({ year: year(), message: state.message, site }); key = k; }
    return fn;
  }
  async function still() { const f = await videoFn(); if (!run) f(sv.getContext("2d"), STORY.seconds, sv.width / STORY.w); }
  function stop() { run = 0; playBtn.setAttribute("aria-pressed", "false"); $("span", playBtn).textContent = "Play preview"; still(); }
  playBtn.addEventListener("click", async () => {
    if (run) { stop(); return; }
    const f = await videoFn(), me = run = performance.now();
    playBtn.setAttribute("aria-pressed", "true"); $("span", playBtn).textContent = "Stop";
    const step = (t) => {
      if (run !== me) return;
      const s = (t - me) / 1000;
      f(sv.getContext("2d"), Math.min(s, STORY.seconds), sv.width / STORY.w);
      if (s < STORY.seconds) requestAnimationFrame(step); else stop();
    };
    requestAnimationFrame(step);
  });
  $("#gv-year", main).addEventListener("input", (ev) => {
    state.year = ev.target.value;
    if (!state.msgEdited) { state.message = message(year()); $("#gv-msg", main).value = state.message; }
    if (!state.capEdited) $("#gv-caption", main).value = caption(year());
    still();
  });
  $("#gv-msg", main).addEventListener("input", (ev) => { state.message = ev.target.value; state.msgEdited = true; still(); });
  $("#gv-caption", main).addEventListener("input", () => { state.capEdited = true; });
  $("[data-copy]", main).addEventListener("click", async () => { try { await navigator.clipboard.writeText($("#gv-caption", main).value); toast("Caption copied.", "good"); } catch { $("#gv-caption", main).select(); } });
  $("[data-sv-make]", main).addEventListener("click", async (ev) => {
    if (busy) return;
    busy = true;
    const btn = ev.currentTarget, box = $("[data-sv-progress]", main), bar = $("progress", box), msg = $("[data-sv-state]", main);
    btn.disabled = true; box.hidden = false; bar.value = 0; msg.textContent = "Making the video. Keep this page open.";
    try {
      const f = await videoFn();
      const { blob, ext } = await SV.encode(f, { onProgress: (p) => { bar.value = Math.round(p * 100); } });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = `ticketroom-happy-new-year-${year()}.${ext}`;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 8000);
      msg.textContent = ext === "mp4" ? "Done. Your video is in your downloads." : "Done. This browser made a WebM file. Instagram and WhatsApp prefer MP4, which Chrome, Edge and Safari make.";
    } catch (err) { msg.textContent = err.message || "The video could not be made on this device."; toast(msg.textContent, "bad"); }
    finally { busy = false; btn.disabled = false; }
  });
  still();
}

export async function socialStudio(main, { id, head }) {
  if (id === "ticketroom") return brandStudio(main, head);
  if (id === "videos") return greetingStudio(main, head);
  if (!id) {
    const { events } = await get("/api/admin/events?status=published");
    // Private events are shared only by their organiser's link, never posted by TicketRoom.
    const upcoming = events.filter((e) => !Number(e.is_private) && Date.parse(e.starts_at) > Date.now() - 86400000).sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
    render(main, html`${head("Social posts", "Pick an event to make posts for Instagram, Facebook, X, WhatsApp and TikTok in TicketRoom's design, ready to download.")}
      <a class="card flat row between social-pick brand-entry" href="#/social/ticketroom"><span><strong>TicketRoom posters</strong><br><span class="small muted">Market TicketRoom itself: find events, how it works, sell with TicketRoom, free events, big and bold, or your own message. Social sizes and an A4 print poster.</span></span><span class="btn btn-primary btn-sm">Make posters</span></a>
      <a class="card flat row between social-pick" href="#/social/videos"><span><strong>Greeting videos</strong><br><span class="small muted">A Happy New Year story video in TicketRoom's design, with the year filled in for you. Made on this device as an MP4.</span></span><span class="btn btn-ghost btn-sm">Make a video</span></a>
      <h2 class="social-sect">Event posts</h2>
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
