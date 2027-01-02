// Story video for an event (organiser portal, poster studio): the TicketRoom doorway opens,
// the camera walks into the light and the event is waiting inside: its photo, name, date,
// place and link. 12 seconds, 1080 x 1920, for Stories, Reels, WhatsApp Status and TikTok.
// Every frame is drawn on a canvas here and the MP4 is made on the organiser's own device
// (WebCodecs H.264 and the small MP4 writer at the end of this file). Nothing is uploaded.
// Browsers without WebCodecs H.264 record the canvas in real time instead (MP4 where the
// browser can, else WebM). The drawing helpers (fonts, text fitting) come from posters.js.
export const STORY = { w: 1080, h: 1920, fps: 30, seconds: 12 };
const { w: W, h: H, fps: FPS, seconds: DUR } = STORY;
const AMBER = "#F2A93B", NAVY = "#0B1D3F", SOFT = "#3D4657", RUST = "#9A5208";

// CSS cubic-bezier easing (the same curves as the site splash in tr.css).
function bezier(x1, y1, x2, y2) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const X = (t) => ((ax * t + bx) * t + cx) * t, Y = (t) => ((ay * t + by) * t + cy) * t;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0, hi = 1, t = x;
    for (let i = 0; i < 26; i++) { const v = X(t); if (Math.abs(v - x) < 1e-5) break; if (v < x) lo = t; else hi = t; t = (lo + hi) / 2; }
    return Y(t);
  };
}
const OUT = bezier(0.2, 0.8, 0.2, 1), DRAW = bezier(0.3, 0.7, 0.2, 1), DOORS = bezier(0.65, 0, 0.25, 1), POP = bezier(0.2, 0.9, 0.25, 1.15),
  WALK = bezier(0.55, 0, 0.85, 0.35), EASE_OUT = bezier(0, 0, 0.58, 1), EASE_IN = bezier(0.42, 0, 1, 1), EASE_IO = bezier(0.42, 0, 0.58, 1);
const at = (t, start, dur, e = OUT) => e((t - start) / dur);
const mix = (a, b, p) => a + (b - a) * p;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
// Run clubs and sport events are listed on MOVE by TicketRoom.
const isMove = (d) => !!d && (d.kind === "run_club" || d.category === "sport");

export function storyKit({ loadFonts, font, track, fit, whole }) {
  // ------------------------------------------------------------ shapes
  let T1, T2;
  // The TicketRoom mark (two tickets), centred on 0,0 and w wide.
  function mark(g, w) {
    T1 = T1 || new Path2D("M10 10h30a3 3 0 0 1 3 3v6a4 4 0 0 0 0 8v6a3 3 0 0 1-3 3H10a3 3 0 0 1-3-3v-6a4 4 0 0 0 0-8v-6a3 3 0 0 1 3-3z");
    T2 = T2 || new Path2D("M20 12h32a3 3 0 0 1 3 3v6.5a4.5 4.5 0 0 0 0 9V37a3 3 0 0 1-3 3H20a3 3 0 0 1-3-3v-6.5a4.5 4.5 0 0 0 0-9V15a3 3 0 0 1 3-3z");
    const s = w / 64;
    g.save(); g.scale(s, s); g.translate(-32, -24);
    g.save(); g.translate(32, 24); g.rotate((-24 * Math.PI) / 180); g.translate(-36, -27); g.fillStyle = AMBER; g.fill(T1); g.restore();
    g.save(); g.translate(36, 26); g.rotate((-14 * Math.PI) / 180); g.translate(-36, -26); g.fillStyle = "#FFFFFF"; g.fill(T2);
    g.shadowColor = "transparent"; g.strokeStyle = NAVY; g.lineWidth = 2.4; g.lineCap = "round"; g.setLineDash([3.2, 3.6]);
    g.beginPath(); g.moveTo(44, 16); g.lineTo(44, 36); g.stroke(); g.setLineDash([]); g.restore();
    g.restore();
  }
  // An ellipse-shaped radial gradient (CSS radial-gradient with two radii) over a rectangle.
  function glowFill(g, cx, cy, rx, ry, stops, x, y, w, h) {
    g.save(); g.translate(cx, cy); g.scale(1, ry / rx);
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, rx);
    stops.forEach(([o, c]) => gr.addColorStop(o, c));
    g.fillStyle = gr; g.fillRect(x - cx, ((y - cy) * rx) / ry, w, (h * rx) / ry);
    g.restore();
  }
  // A doorway: straight sides and a round top (open at the bottom when open = true).
  function arch(g, x, y, w, h, open = false) {
    const r = w / 2;
    g.beginPath(); g.moveTo(x, y + h); g.lineTo(x, y + r); g.arc(x + r, y + r, r, Math.PI, 2 * Math.PI); g.lineTo(x + w, y + h);
    if (!open) g.closePath();
  }
  const arcPts = (cx, cy, r, a0, a1, n) => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + ((a1 - a0) * i) / n; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });

  // ------------------------------------------------------------ act one: the door
  const D = 360, DH = D * 1.48, R = D / 2, PER = D * 3.2, PX = D / 2, PY = DH / 2;
  const DOOR_X = (W - D) / 2, DOOR_Y = 488.6, WORD_Y = 1202;
  const LEAF = [[0, DH], ...arcPts(R, R, R, Math.PI, 1.5 * Math.PI, 24), [R, DH]];
  const P0 = 0.18 * R, P1 = R - 0.18 * R, PT = 0.22 * DH, PB = 0.9 * DH, PR = D * 0.3;
  const PANEL = [[P0, PB], ...arcPts(P0 + PR, PT + PR, PR, Math.PI, 1.5 * Math.PI, 16), [P1, PT], [P1, PB]];
  // A door leaf turned by ang about its hinge, seen with the splash's perspective.
  function leafPath(g, side, ang, pts) {
    const c = Math.cos(ang), s = Math.sin(ang);
    g.beginPath();
    pts.forEach(([u, y], i) => {
      const x3 = side < 0 ? u * c : D - u * c, p = PER / (PER + u * s);
      const X = PX + (x3 - PX) * p, Y = PY + (y - PY) * p;
      if (i) g.lineTo(X, Y); else g.moveTo(X, Y);
    });
    g.closePath();
  }
  function leaf(g, side, ang) {
    const gr = g.createLinearGradient(0, 0, 0, DH); gr.addColorStop(0, "#23437F"); gr.addColorStop(1, "#162F66");
    leafPath(g, side, ang, LEAF); g.fillStyle = gr; g.fill();
    g.strokeStyle = "rgba(255,255,255,0.07)"; g.lineWidth = 2; g.stroke();
    leafPath(g, side, ang, PANEL); g.strokeStyle = "rgba(255,255,255,0.1)"; g.stroke();
    const u = R * 0.9 - 8, y = DH * 0.56 + 8, c = Math.cos(ang), p = PER / (PER + u * Math.sin(ang));
    const x3 = side < 0 ? u * c : D - u * c;
    g.save(); g.shadowColor = "rgba(242,169,59,0.7)"; g.shadowBlur = 14 * SC;
    g.beginPath(); g.ellipse(PX + (x3 - PX) * p, PY + (y - PY) * p, Math.max(0.5, 8 * p * Math.max(c, 0.25)), 8 * p, 0, 0, Math.PI * 2);
    g.fillStyle = AMBER; g.fill(); g.restore();
  }
  let SC = 1;
  const WORD = "TICKETROOM";
  function doorScene(g, t, move = false) {
    glowFill(g, W / 2, H * 0.4, W * 0.95, H * 0.6, [[0, "#13306A"], [0.45, NAVY], [1, "#050E24"]], 0, 0, W, H);
    const glow = at(t, 1.2, 1.2, EASE_OUT);
    if (glow > 0) {
      g.save(); g.globalAlpha = glow;
      const gr = g.createRadialGradient(W / 2, 820, 0, W / 2, 820, 650);
      gr.addColorStop(0, "rgba(242,169,59,0.2)"); gr.addColorStop(0.55, "rgba(242,169,59,0.07)"); gr.addColorStop(1, "rgba(242,169,59,0)");
      g.fillStyle = gr; g.fillRect(0, 0, W, H); g.restore();
    }
    const walk = mix(1, 11, at(t, 3.4, 0.95, WALK));
    g.save();
    g.translate(DOOR_X, DOOR_Y); g.translate(R, 0.58 * DH); g.scale(walk, walk); g.translate(-R, -0.58 * DH);
    // the floor line and the light spilling onto it
    const fl = at(t, 0.15, 0.7, EASE_OUT);
    if (fl > 0) {
      const gr = g.createLinearGradient(-1.5 * D, 0, 2.5 * D, 0);
      gr.addColorStop(0, "rgba(255,255,255,0)"); gr.addColorStop(0.35, "rgba(255,255,255,0.22)"); gr.addColorStop(0.65, "rgba(255,255,255,0.22)"); gr.addColorStop(1, "rgba(255,255,255,0)");
      g.globalAlpha = fl; g.fillStyle = gr; g.fillRect(-1.5 * D, DH, 4 * D, 2); g.globalAlpha = 1;
    }
    const sp = at(t, 1.25, 0.9, EASE_OUT);
    if (sp > 0) {
      const l = -0.6 * D, w = 2.2 * D, h = 0.62 * D;
      const gr = g.createLinearGradient(0, DH, 0, DH + h);
      gr.addColorStop(0, "rgba(255,190,100,0.36)"); gr.addColorStop(0.5, "rgba(242,169,59,0.12)"); gr.addColorStop(1, "rgba(242,169,59,0)");
      g.globalAlpha = sp; g.fillStyle = gr;
      g.beginPath(); g.moveTo(l + 0.273 * w, DH); g.lineTo(l + 0.727 * w, DH); g.lineTo(l + w, DH + h); g.lineTo(l, DH + h); g.closePath(); g.fill(); g.globalAlpha = 1;
    }
    // the warm room behind the doors
    arch(g, 0, 0, D, DH);
    g.save(); g.clip();
    glowFill(g, R, 0.62 * DH, 0.75 * D, 0.6 * DH, [[0, "#FFF3DC"], [0.38, "#FFD99A"], [0.78, AMBER], [1, "#C57414"]], 0, 0, D, DH);
    g.restore();
    // the ticket mark arrives, then fades as the camera passes it
    const m = at(t, 1.65, 0.9, POP), mo = clamp01(m) * (1 - at(t, 3.45, 0.3, EASE_IN));
    if (mo > 0) {
      const mw = D * 0.64, mh = (mw * 48) / 64;
      g.save(); g.globalAlpha = mo; g.translate(R, DH / 2 + mix(0.2 * mh, 0, m)); g.rotate((mix(-6, 0, m) * Math.PI) / 180); g.scale(mix(0.72, 1, m), mix(0.72, 1, m));
      g.shadowColor = "rgba(7,19,48,0.4)"; g.shadowBlur = 22 * SC * walk; g.shadowOffsetY = 18 * SC * walk;
      mark(g, mw); g.restore();
    }
    // the doors open into the room
    const op = at(t, 0.95, 1.15, DOORS) * (78 * Math.PI) / 180;
    leaf(g, -1, op); leaf(g, 1, op);
    // the amber frame draws itself from the floor up
    const fr = at(t, 0.3, 0.9, DRAW);
    if (fr > 0) {
      const o = 0.07 * D, left = -o + 3, right = D + o - 3, top = -o + 3, bottom = DH;
      g.save(); g.beginPath(); g.rect(left - 10, top - 10 + (1 - fr) * (bottom - top + 10), right - left + 20, bottom - top + 20); g.clip();
      arch(g, left, top, right - left, bottom - top, true); g.strokeStyle = AMBER; g.lineWidth = 6; g.stroke(); g.restore();
    }
    g.restore();
    // the name, letter by letter
    const down = at(t, 3.35, 0.4, EASE_IN);
    if (down < 1) {
      g.font = font(900, 70); track(g, 0);
      const ws = [...WORD].map((c) => g.measureText(c).width), gap = 7, total = ws.reduce((a, b) => a + b, 0) + gap * (WORD.length - 1);
      let x = (W - total) / 2;
      [...WORD].forEach((c, i) => {
        const p = at(t, 1.95 + i * 0.048, 0.6, OUT);
        if (p > 0) { g.globalAlpha = p * (1 - down); g.fillStyle = i < 6 ? "#FFFFFF" : AMBER; g.fillText(c, x, WORD_Y + (1 - p) * 31.5 + down * 35); }
        x += ws[i] + gap;
      });
      // Run clubs and sport events: MOVE rises in big type under the name.
      const mv = move ? at(t, 2.5, 0.65, POP) : 0;
      if (mv > 0) {
        g.textAlign = "center"; g.font = font(900, 168); track(g, -0.02 * 168);
        g.globalAlpha = clamp01(mv) * (1 - down); g.fillStyle = AMBER; g.fillText("MOVE", W / 2, WORD_Y + 196 + (1 - mv) * 40 + down * 35);
        track(g, 0); g.textAlign = "left";
      }
      g.globalAlpha = 1;
    }
  }

  // ------------------------------------------------------------ act two: inside, the event
  const PAD = 80, MAXW = W - PAD * 2, TOP = 240, AVAIL = 1440;
  const one = (g, text, weight, size, min = size * 0.7, maxW = MAXW) => {
    let s = size; g.font = font(weight, s);
    while (s > min && g.measureText(text).width > maxW) { s -= 1; g.font = font(weight, s); }
    return { text, weight, size: s };
  };
  // The event link, on one line if it fits, else split after "/events/".
  function linkLines(g, link) {
    const show = String(link || "").replace(/^(https?:\/\/)?(www\.)?ticketroom\.co\.za/i, "TicketRoom.co.za");
    const room = MAXW - 120;
    for (let s = 44; s >= 30; s--) { g.font = font(800, s); if (g.measureText(show).width <= room) return { size: s, lines: [show] }; }
    const cut = show.indexOf("/", show.indexOf("/") + 1);
    const parts = cut > 0 ? [show.slice(0, cut + 1), show.slice(cut + 1)] : [show];
    for (let s = 40; s >= 22; s--) { g.font = font(800, s); if (parts.every((p) => g.measureText(p).width <= room)) return { size: s, lines: parts }; }
    return { size: 22, lines: parts };
  }
  // The picture in the doorway: the event photo (whole, never cropped), or the date on navy.
  function picture(d, w, h) {
    const c = document.createElement("canvas"); c.width = Math.round(w); c.height = Math.round(h);
    const g = c.getContext("2d");
    if (d.photo) { whole(g, d.photo, 0, 0, c.width, c.height); return c; }
    glowFill(g, w / 2, h * 0.35, w * 0.9, h * 0.8, [[0, "#1B3D7E"], [0.55, NAVY], [1, "#081631"]], 0, 0, w, h);
    g.textAlign = "center";
    if (d.daily || !d.when) {
      g.save(); g.translate(w / 2, h * 0.58); g.shadowColor = "rgba(0,0,0,0.35)"; g.shadowBlur = 24; g.shadowOffsetY = 14; mark(g, w * 0.5); g.restore();
    } else {
      g.font = font(800, h * 0.085); track(g, h * 0.085 * 0.16); g.fillStyle = AMBER; g.fillText(d.when.mon, w / 2 + h * 0.007, h * 0.4);
      g.font = font(900, h * 0.34); track(g, -h * 0.34 * 0.03); g.fillStyle = "#FFFFFF"; g.fillText(d.when.day, w / 2, h * 0.74);
      g.font = font(500, h * 0.06); track(g, 0); g.fillStyle = "#C9D3E6"; g.fillText(d.when.weekday, w / 2, h * 0.86);
      track(g, 0);
    }
    return c;
  }
  function plan(d) {
    const g = document.createElement("canvas").getContext("2d");
    const L = { tag: String(d.tag || "").trim().toUpperCase() };
    L.title = fit(g, d.title || "", { weight: 900, size: 112, min: 60, maxW: MAXW, maxLines: 3, spacing: -0.02 });
    track(g, 0);
    const det = [];
    if (d.when && d.when.date) det.push({ ...one(g, d.when.date, 800, 44), color: NAVY });
    if (d.when && d.when.time) det.push({ ...one(g, d.when.time, 500, 38), color: SOFT });
    if (d.place) { const f = fit(g, d.place, { weight: 500, size: 38, min: 30, maxW: MAXW, maxLines: 2 }); f.lines.forEach((l) => det.push({ text: l, weight: 500, size: f.size, color: SOFT })); }
    if (d.price) det.push({ ...one(g, d.price, 800, 38), color: RUST });
    track(g, 0);
    L.det = det;
    L.link = linkLines(g, d.link);
    L.pillH = L.link.lines.length === 1 ? L.link.size * 2.3 : L.link.size * 1.25 * L.link.lines.length + L.link.size * 1.1;
    g.font = font(800, L.link.size);
    L.pillW = Math.max(...L.link.lines.map((l) => g.measureText(l).width)) + 112;
    const tagH = L.tag ? 30 + 30 : 0, titleH = L.title.lines.length * L.title.lh, detH = det.reduce((a, x) => a + x.size * 1.32, 0);
    const rest = 60 + tagH + titleH + 34 + detH + 48 + 52 + 24 + L.pillH + 52 + 36;
    L.archH = Math.max(420, Math.min(620, AVAIL - 16 - rest));
    L.archW = 600;
    const total = 16 + L.archH + rest;
    L.s = total > AVAIL ? AVAIL / total : 1;
    L.top = TOP + (AVAIL - total * L.s) / 2;
    L.pic = picture(d, L.archW, L.archH);
    return L;
  }
  function inside(g, t, d, L) {
    const a = at(t, 4.0, 0.45, EASE_OUT);
    if (a <= 0) return;
    g.save(); g.globalAlpha = a;
    glowFill(g, W / 2, H * 0.44, W * 0.8, H * 0.55, [[0, "#FFF9EF"], [0.48, "#FFEBC8"], [0.82, "#FFD594"], [1, "#F7BC62"]], 0, 0, W, H);
    const push = mix(1, 1.03, clamp01((t - 4.4) / (DUR - 4.4)));
    g.translate(W / 2, H / 2); g.scale(push, push); g.translate(-W / 2, -H / 2);
    g.translate(W / 2, L.top); g.scale(L.s, L.s); g.translate(-W / 2, 0);
    const alpha = (p) => { g.globalAlpha = a * clamp01(p); };
    g.textAlign = "center";
    // the doorway with the event in it, rising from the floor
    let y = 16;
    const ax = (W - L.archW) / 2, ar = at(t, 4.3, 1.0, DRAW);
    if (ar > 0) {
      g.save(); g.beginPath(); g.rect(0, y - 40 + (1 - ar) * (L.archH + 40), W, L.archH + 80); g.clip();
      alpha(1);
      g.save(); arch(g, ax, y, L.archW, L.archH); g.clip();
      const z = mix(1.08, 1, at(t, 4.3, 1.6, EASE_OUT));
      g.translate(W / 2, y + L.archH / 2); g.scale(z, z); g.drawImage(L.pic, -L.archW / 2, -L.archH / 2, L.archW, L.archH);
      g.restore();
      arch(g, ax - 16, y - 16, L.archW + 32, L.archH + 16, true); g.strokeStyle = "rgba(11,29,63,0.18)"; g.lineWidth = 4; g.stroke();
      g.restore();
      alpha(ar);
      const gr = g.createLinearGradient(60, 0, W - 60, 0);
      gr.addColorStop(0, "rgba(11,29,63,0)"); gr.addColorStop(0.25, "rgba(11,29,63,0.16)"); gr.addColorStop(0.75, "rgba(11,29,63,0.16)"); gr.addColorStop(1, "rgba(11,29,63,0)");
      g.fillStyle = gr; g.fillRect(60, y + L.archH - 2, W - 120, 4);
    }
    y += L.archH + 60;
    // the label, the name and the details
    if (L.tag) {
      const p = at(t, 4.7, 0.6); alpha(p);
      g.font = font(800, 30); track(g, 30 * 0.16); g.fillStyle = RUST; g.fillText(L.tag, W / 2 + 2.4, y + 26 + (1 - p) * 20); track(g, 0);
      y += 60;
    }
    g.font = font(900, L.title.size); track(g, -0.02 * L.title.size); g.fillStyle = NAVY;
    L.title.lines.forEach((line, i) => {
      const p = at(t, 4.78 + i * 0.1, 0.75), top = y + i * L.title.lh;
      if (p <= 0) return;
      g.save(); g.beginPath(); g.rect(0, top - L.title.size * 0.08, W, L.title.lh + L.title.size * 0.3); g.clip();
      alpha(1); g.fillText(line, W / 2, top + L.title.size * 0.92 + (1 - p) * L.title.lh * 1.1); g.restore();
    });
    track(g, 0);
    y += L.title.lines.length * L.title.lh + 34;
    L.det.forEach((x, j) => {
      const p = at(t, 5.1 + j * 0.07, 0.6); alpha(p);
      g.font = font(x.weight, x.size); g.fillStyle = x.color; g.fillText(x.text, W / 2, y + x.size * 0.95 + (1 - p) * 18);
      y += x.size * 1.32;
    });
    y += 48;
    // the call to action and the link
    const cp = at(t, 5.45, 0.6); alpha(cp);
    g.font = font(900, 52); track(g, -0.52); g.fillStyle = NAVY; g.fillText("Get Your Tickets Today", W / 2, y + 46 + (1 - cp) * 18); track(g, 0);
    y += 52 + 24;
    const pp = at(t, 5.55, 0.7);
    if (pp > 0) {
      g.save(); alpha(pp);
      const sc = mix(0.94, 1, pp);
      g.translate(W / 2, y + L.pillH / 2 + (1 - pp) * 24); g.scale(sc, sc);
      const pw = L.pillW, ph = L.pillH, r = Math.min(ph / 2, 60);
      g.save(); g.shadowColor = "rgba(11,29,63,0.4)"; g.shadowBlur = 40 * SC; g.shadowOffsetY = 18 * SC;
      g.beginPath(); g.roundRect ? g.roundRect(-pw / 2, -ph / 2, pw, ph, r) : g.rect(-pw / 2, -ph / 2, pw, ph); g.fillStyle = NAVY; g.fill(); g.restore();
      g.font = font(800, L.link.size); g.fillStyle = "#FFFFFF";
      const n = L.link.lines.length, lh = L.link.size * 1.25;
      L.link.lines.forEach((line, i) => g.fillText(line, 0, (i - (n - 1) / 2) * lh + L.link.size * 0.36));
      const sh = at(t, 7.0, 1.1, EASE_IO);
      if (sh > 0 && sh < 1) {
        g.save(); g.beginPath(); g.roundRect ? g.roundRect(-pw / 2, -ph / 2, pw, ph, r) : g.rect(-pw / 2, -ph / 2, pw, ph); g.clip();
        const bx = mix(-pw * 0.9, pw * 0.9, sh), bw = pw * 0.36;
        const gr = g.createLinearGradient(bx - bw / 2, 0, bx + bw / 2, 0);
        gr.addColorStop(0, "rgba(255,255,255,0)"); gr.addColorStop(0.5, "rgba(255,255,255,0.26)"); gr.addColorStop(1, "rgba(255,255,255,0)");
        g.transform(1, 0, -0.32, 1, 0, 0); g.fillStyle = gr; g.fillRect(bx - bw / 2, -ph, bw, ph * 2); g.restore();
      }
      g.restore();
    }
    y += L.pillH + 52;
    // the quiet TicketRoom line every poster ends with
    const bp = at(t, 5.9, 0.8, EASE_OUT);
    if (bp > 0) {
      alpha(bp);
      // MOVE events (run clubs and sport) say where they are listed.
      const move = isMove(d), s = 32, M = move ? "MOVE " : "", A = move ? "by TicketRoom  \u00b7  " : "Tickets available on ", B = move ? "TicketRoom.co.za/move" : "TicketRoom.co.za";
      g.font = font(900, s); const wm = M ? g.measureText(M).width : 0;
      g.font = font(500, s); const wa = g.measureText(A).width; g.font = font(800, s); const wb = g.measureText(B).width;
      const iw = s * 1.6, total = iw + s * 0.5 + wm + wa + wb, x0 = (W - total) / 2, base = y + s * 0.9;
      g.save(); g.translate(x0 + iw / 2, base - s * 0.36); mark(g, iw); g.restore();
      g.textAlign = "left";
      if (M) { g.font = font(900, s); g.fillStyle = RUST; g.fillText(M, x0 + iw + s * 0.5, base); }
      g.font = font(500, s); g.fillStyle = "#4F5869"; g.fillText(A, x0 + iw + s * 0.5 + wm, base);
      g.font = font(800, s); g.fillStyle = NAVY; g.fillText(B, x0 + iw + s * 0.5 + wm + wa, base);
    }
    g.restore();
  }

  // ------------------------------------------------------------ the whole story
  // A drawing function for this event: draw(g, seconds, scale) paints one frame.
  async function story(d) {
    await loadFonts();
    const L = plan(d);
    return (g, t, scale = 1) => {
      SC = scale;
      g.setTransform(scale, 0, 0, scale, 0, 0);
      g.globalAlpha = 1; g.textBaseline = "alphabetic"; g.textAlign = "left"; g.shadowColor = "transparent";
      if (t < 4.5) doorScene(g, t, isMove(d));
      inside(g, t, d, L);
      g.setTransform(1, 0, 0, 1, 0, 0);
    };
  }

  // ------------------------------------------------------------ New Year greeting (admin, Social posts)
  // Last year's ticket is torn at the door, the new year's ticket slides in, "Happy New Year"
  // and a short message rise in, and the TicketRoom door opens at the bottom over the site
  // address. Same 12 seconds and size as the event story.
  const CREAM = "#FFF6E6", BURNT = "#C06E10";
  const AWAY = bezier(0.55, 0, 0.8, 0.3), FALL = bezier(0.5, 0, 0.85, 0.4), SLIDE = bezier(0.18, 1.18, 0.35, 1);
  const TK = { x: 130, y: 470, mw: 600, sw: 220, h: 400, r: 30, n: 30 };
  const SPARKS = [[96, 440, 1, AMBER], [968, 452, 0.7, "#FFFFFF"], [60, 700, 0.6, "#FFFFFF"], [1000, 760, 1.1, AMBER], [230, 900, 0.55, "#FFE1A8"], [860, 905, 0.75, "#FFFFFF"], [520, 420, 0.5, "#FFE1A8"], [700, 908, 0.5, AMBER]];
  let STAR = null;
  const rad = (d) => (d * Math.PI) / 180;
  // The two halves of a ticket, each with half of the round notches where they meet.
  function mainPath(g) {
    const { mw: w, h, r, n } = TK;
    g.beginPath(); g.moveTo(r, 0); g.lineTo(w - n, 0); g.arc(w, 0, n, Math.PI, Math.PI / 2, true);
    g.lineTo(w, h - n); g.arc(w, h, n, 1.5 * Math.PI, Math.PI, true); g.lineTo(r, h); g.arcTo(0, h, 0, h - r, r); g.lineTo(0, r); g.arcTo(0, 0, r, 0, r); g.closePath();
  }
  function stubPath(g) {
    const { sw: w, h, r, n } = TK;
    g.beginPath(); g.moveTo(n, 0); g.lineTo(w - r, 0); g.arcTo(w, 0, w, r, r); g.lineTo(w, h - r); g.arcTo(w, h, w - r, h, r);
    g.lineTo(n, h); g.arc(0, h, n, 0, 1.5 * Math.PI, true); g.lineTo(0, n); g.arc(0, 0, n, Math.PI / 2, 0, true); g.closePath();
  }
  function lift(g) { g.shadowColor = "rgba(2,8,24,0.45)"; g.shadowBlur = 40 * SC; g.shadowOffsetY = 30 * SC; }
  function band(g, w, h, p, alpha) {
    const bw = 0.34 * w;
    g.translate(mix(-1.6 * bw, 4.2 * bw, p) + bw / 2, h / 2); g.transform(1, 0, Math.tan(rad(-18)), 1, 0, 0);
    const gr = g.createLinearGradient(-bw / 2, 0, bw / 2, 0);
    gr.addColorStop(0, "rgba(255,255,255,0)"); gr.addColorStop(0.5, `rgba(255,255,255,${alpha})`); gr.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = gr; g.fillRect(-bw / 2, -0.8 * h, bw, 1.6 * h);
  }
  function ticketMain(g, fresh, year, shine) {
    g.save(); lift(g); mainPath(g);
    if (fresh) { const gr = g.createLinearGradient(0, 0, TK.mw, TK.h); gr.addColorStop(0, "#F8BD5C"); gr.addColorStop(0.55, AMBER); gr.addColorStop(1, "#EC9E2C"); g.fillStyle = gr; } else g.fillStyle = CREAM;
    g.fill(); g.restore();
    g.font = font(800, 30); track(g, 7.2); g.fillStyle = fresh ? "rgba(11,29,63,0.72)" : BURNT; g.fillText("ADMIT ONE", 58, 81);
    g.font = font(900, 192); track(g, -6.7); g.fillStyle = NAVY; g.fillText(String(year), 54, 340); track(g, 0);
    if (shine > 0 && shine < 1) { g.save(); mainPath(g); g.clip(); band(g, TK.mw, TK.h, shine, 0.5); g.restore(); }
  }
  function ticketStub(g, fresh) {
    g.save(); lift(g); stubPath(g);
    if (fresh) { const gr = g.createLinearGradient(0, 0, TK.sw, TK.h); gr.addColorStop(0, "#F3AE45"); gr.addColorStop(1, "#E8972A"); g.fillStyle = gr; } else g.fillStyle = CREAM;
    g.fill(); g.restore();
    g.fillStyle = "rgba(11,29,63,0.28)";
    for (let y = 49; y <= TK.h - 49; y += 12) { g.beginPath(); g.arc(3, y, 3, 0, 2 * Math.PI); g.fill(); }
    g.save(); g.translate(TK.sw / 2, TK.h / 2); g.rotate(-Math.PI / 2); g.font = font(900, 34); track(g, 6.8); g.textBaseline = "middle";
    const a = g.measureText("TICKET").width, b = g.measureText("ROOM").width, x0 = -(a + b) / 2 + 3.4;
    g.fillStyle = NAVY; g.fillText("TICKET", x0, 0); g.fillStyle = fresh ? "#FFFFFF" : BURNT; g.fillText("ROOM", x0 + a, 0);
    track(g, 0); g.restore();
  }
  // A short message in up to two centred lines (smaller type if it needs it).
  function wrapLines(g, text, maxW) {
    for (const size of [42, 38, 34]) {
      g.font = font(500, size);
      const lines = [];
      for (const para of String(text).split(/\n/)) {
        let cur = "";
        for (const word of para.split(/\s+/).filter(Boolean)) {
          const next = cur ? `${cur} ${word}` : word;
          if (cur && g.measureText(next).width > maxW) { lines.push(cur); cur = word; } else cur = next;
        }
        if (cur) lines.push(cur);
      }
      if (lines.length <= 2 || size === 34) return { size, lines: lines.slice(0, 3) };
    }
  }
  function pillPath(g, w, h) {
    const r = h / 2;
    g.beginPath(); g.moveTo(-w / 2 + r, -r); g.lineTo(w / 2 - r, -r); g.arc(w / 2 - r, 0, r, -Math.PI / 2, Math.PI / 2); g.lineTo(-w / 2 + r, r); g.arc(-w / 2 + r, 0, r, Math.PI / 2, 1.5 * Math.PI); g.closePath();
  }
  async function newYear({ year, message, site = "www.TicketRoom.co.za" } = {}) {
    await loadFonts();
    STAR = STAR || new Path2D("M12 0c1 7 5 11 12 12-7 1-11 5-12 12-1-7-5-11-12-12 7-1 11-5 12-12z");
    const y1 = Math.round(Number(year)) || new Date().getFullYear(), y0 = y1 - 1;
    const text = String(message || "").trim() || `Thank you for every night out in ${y0}.\nSee you at the next one.`;
    const ri = site.indexOf("Room"), parts = ri > 0 ? [[site.slice(0, ri), NAVY], ["Room", BURNT], [site.slice(ri + 4), NAVY]] : [[site, NAVY]];
    let msg = null;
    return (g, t, scale = 1) => {
      SC = scale;
      g.setTransform(scale, 0, 0, scale, 0, 0);
      g.globalAlpha = 1; g.textBaseline = "alphabetic"; g.textAlign = "left"; g.shadowColor = "transparent"; track(g, 0);
      glowFill(g, W / 2, H * 0.34, W * 0.9, H * 0.55, [[0, "#15336F"], [0.48, NAVY], [1, "#050E24"]], 0, 0, W, H);
      // the name at the top
      const b = at(t, 0.15, 0.8);
      if (b > 0) {
        g.save(); g.globalAlpha = clamp01(b); g.translate(0, mix(-16, 0, b));
        g.font = font(900, 52); track(g, 5.2);
        const tw = g.measureText("TICKET").width, ww = tw + g.measureText("ROOM").width - 5.2, x = (W - (104 + 22 + ww)) / 2;
        g.save(); g.translate(x + 52, 253); mark(g, 104); g.restore();
        g.textBaseline = "middle"; g.fillStyle = "#FFFFFF"; g.fillText("TICKET", x + 126, 255); g.fillStyle = AMBER; g.fillText("ROOM", x + 126 + tw, 255);
        track(g, 0); g.restore();
      }
      // the new year's ticket slides in from the right, with a shine, then floats
      if (t >= 3.02) {
        const sl = at(t, 3.02, 0.9, SLIDE);
        let fy = 0;
        if (t > 4.1) { const ph = (t - 4.1) / 3.2, k = Math.floor(ph), f = EASE_IO(ph - k); fy = -12 * (k % 2 ? 1 - f : f); }
        g.save(); g.translate(TK.x + 410, TK.y + 200); g.translate(1150 * (1 - sl), fy); g.rotate(rad(6 * (1 - sl))); g.translate(-410, -200);
        ticketMain(g, true, y1, t >= 3.95 && t <= 4.95 ? EASE_IO(t - 3.95) : 0);
        g.translate(TK.mw, 0); ticketStub(g, true);
        g.restore();
      }
      // last year's ticket rises in, then the stub is torn off and the rest slides away
      const rise = at(t, 0.7, 0.8);
      if (rise > 0 && t < 3.5) {
        g.save(); g.globalAlpha = clamp01(rise); g.translate(TK.x, TK.y + mix(120, 0, rise));
        const aw = at(t, 2.62, 0.55, AWAY);
        if (aw < 1) {
          g.save(); g.globalAlpha *= 1 - aw; g.translate(300, 200); g.translate(-1180 * aw, 60 * aw); g.rotate(rad(-7 * aw)); g.translate(-300, -200);
          ticketMain(g, false, y0, 0); g.restore();
        }
        const tp = (t - 2.1) / 0.3, tug = tp > 0 && tp < 1 ? (tp < 0.45 ? EASE_IO(tp / 0.45) : EASE_IO(1 - (tp - 0.45) / 0.55)) : 0, fa = at(t, 2.42, 0.95, FALL);
        if (fa < 1) {
          g.save(); g.globalAlpha *= 1 - fa; g.translate(TK.mw, 200); g.translate(14 * tug + 90 * fa, 1000 * fa); g.rotate(rad(2 * tug + 26 * fa)); g.translate(0, -200);
          ticketStub(g, false); g.restore();
        }
        g.restore();
      }
      // small stars around the new ticket, each on its own beat
      SPARKS.forEach(([x, y, s, c], i) => {
        const d = 3.85 + i * 0.29;
        if (t < d) return;
        const p = ((t - d) % 1.9) / 1.9, v = p < 0.5 ? EASE_IO(p / 0.5) : EASE_IO((1 - p) / 0.5), size = 34 * s, k = (mix(0.3, 1, v) * size) / 24;
        g.save(); g.globalAlpha = v; g.translate(x - 17 + size / 2, y - 17 + size / 2); g.rotate(rad(45 * v)); g.scale(k, k); g.translate(-12, -12); g.fillStyle = c; g.fill(STAR); g.restore();
      });
      // Happy New Year, then the message
      const hp = at(t, 4.3, 0.8);
      if (hp > 0) {
        g.save(); g.beginPath(); g.rect(0, 962, W, 121); g.clip();
        g.font = font(900, 112); track(g, -2.2); g.textAlign = "center"; g.fillStyle = "#FFFFFF"; g.fillText("Happy New Year", W / 2 + 1.1, 1059 + 133 * (1 - hp));
        track(g, 0); g.restore();
      }
      const mp = at(t, 4.85, 0.8);
      if (mp > 0) {
        msg = msg || wrapLines(g, text, 960);
        const lh = msg.size * 1.42;
        g.save(); g.globalAlpha = clamp01(mp); g.font = font(500, msg.size); g.textAlign = "center"; g.fillStyle = "rgba(236,241,252,0.8)";
        msg.lines.forEach((ln, i) => g.fillText(ln, W / 2, 1112 + (lh - msg.size * 1.211) / 2 + msg.size * 0.969 + i * lh + 22 * (1 - mp)));
        g.restore();
      }
      // the door opens at the bottom
      const dp = at(t, 4.95, 0.5, EASE_OUT);
      if (dp > 0) {
        const glow = at(t, 5.5, 1.4, EASE_OUT);
        if (glow > 0) {
          const gr = g.createRadialGradient(W / 2, 1480, 0, W / 2, 1480, 550);
          gr.addColorStop(0, "rgba(242,169,59,0.24)"); gr.addColorStop(0.55, "rgba(242,169,59,0.08)"); gr.addColorStop(1, "rgba(242,169,59,0)");
          g.save(); g.globalAlpha = glow; g.fillStyle = gr; g.fillRect(0, 930, W, 1100); g.restore();
        }
        const k = 220 / D;
        g.save(); g.globalAlpha = dp; g.translate((W - 220) / 2, 1306); g.scale(k, k);
        const fl = at(t, 5.0, 0.7, EASE_OUT);
        if (fl > 0) {
          const gr = g.createLinearGradient(-1.9 * D, 0, 2.9 * D, 0);
          gr.addColorStop(0, "rgba(255,255,255,0)"); gr.addColorStop(0.35, "rgba(255,255,255,0.22)"); gr.addColorStop(0.65, "rgba(255,255,255,0.22)"); gr.addColorStop(1, "rgba(255,255,255,0)");
          g.globalAlpha = dp * fl; g.fillStyle = gr; g.fillRect(-1.9 * D, DH, 4.8 * D, 2 / k); g.globalAlpha = dp;
        }
        const sp = at(t, 5.9, 0.9, EASE_OUT);
        if (sp > 0) {
          const l = -0.6 * D, w = 2.2 * D, h = 0.5 * D, gr = g.createLinearGradient(0, DH, 0, DH + h);
          gr.addColorStop(0, "rgba(255,190,100,0.34)"); gr.addColorStop(0.55, "rgba(242,169,59,0.1)"); gr.addColorStop(1, "rgba(242,169,59,0)");
          g.globalAlpha = dp * sp; g.fillStyle = gr;
          g.beginPath(); g.moveTo(l + 0.273 * w, DH); g.lineTo(l + 0.727 * w, DH); g.lineTo(l + w, DH + h); g.lineTo(l, DH + h); g.closePath(); g.fill(); g.globalAlpha = dp;
        }
        arch(g, 0, 0, D, DH);
        g.save(); g.clip();
        glowFill(g, R, 0.62 * DH, 0.75 * D, 0.6 * DH, [[0, "#FFF3DC"], [0.38, "#FFD99A"], [0.78, AMBER], [1, "#C57414"]], 0, 0, D, DH);
        if (t > 7) { const ph = (t - 7) / 2.4, n = Math.floor(ph), f = EASE_IO(ph - n); g.fillStyle = `rgba(255,255,255,${0.06 * (n % 2 ? 1 - f : f)})`; g.fillRect(0, 0, D, DH); }
        g.restore();
        const m = at(t, 6.3, 0.9, POP);
        if (m > 0) {
          const mw = D * 0.62, mh = (mw * 48) / 64;
          g.save(); g.globalAlpha = dp * clamp01(m); g.translate(R, DH / 2 + mix(0.2 * mh, 0, m)); g.rotate(rad(mix(-6, 0, m))); g.scale(mix(0.72, 1, m), mix(0.72, 1, m));
          g.shadowColor = "rgba(7,19,48,0.35)"; g.shadowBlur = 18 * SC; g.shadowOffsetY = 14 * SC;
          mark(g, mw); g.restore();
        }
        const op = at(t, 5.6, 1.2, DOORS) * rad(78);
        leaf(g, -1, op); leaf(g, 1, op);
        const fr = at(t, 5.0, 0.9, DRAW);
        if (fr > 0) {
          const o = 0.07 * D, left = -o + 3, right = D + o - 3, top = -o + 3, bottom = DH;
          g.save(); g.beginPath(); g.rect(left - 10, top - 10 + (1 - fr) * (bottom - top + 10), right - left + 20, bottom - top + 20); g.clip();
          arch(g, left, top, right - left, bottom - top, true); g.strokeStyle = AMBER; g.lineWidth = 5 / k; g.stroke(); g.restore();
        }
        g.restore();
      }
      // the site address
      const pp = at(t, 6.7, 0.7);
      if (pp > 0) {
        g.font = font(800, 42);
        const pw = g.measureText(site).width + 104, ph = 96, s = mix(0.94, 1, pp);
        g.save(); g.globalAlpha = clamp01(pp); g.translate(W / 2, 1700 + ph / 2 + 24 * (1 - pp)); g.scale(s, s);
        g.save(); g.shadowColor = "rgba(0,0,0,0.45)"; g.shadowBlur = 40 * SC; g.shadowOffsetY = 22 * SC; pillPath(g, pw, ph); g.fillStyle = CREAM; g.fill(); g.restore();
        g.textBaseline = "middle"; let x = -pw / 2 + 52;
        parts.forEach(([str, c]) => { g.fillStyle = c; g.fillText(str, x, 2); x += g.measureText(str).width; });
        if (t >= 8.1 && t <= 9.2) { g.save(); pillPath(g, pw, ph); g.clip(); g.translate(-pw / 2, -ph / 2); band(g, pw, ph, EASE_IO((t - 8.1) / 1.1), 0.7); g.restore(); }
        g.restore();
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
    };
  }
  return { story, encode, newYear };
}

// ------------------------------------------------------------ making the file
const tick = () => new Promise((ok) => setTimeout(ok, 0));
// draw(g, seconds) paints a 1080 x 1920 frame. Resolves to { blob, ext }.
async function encode(draw, { onProgress = () => {} } = {}) {
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d", { alpha: false });
  if (typeof VideoEncoder === "function" && typeof VideoFrame === "function") {
    const out = await viaWebCodecs(c, g, draw, onProgress).catch(() => null);
    if (out) return out;
  }
  if (typeof MediaRecorder === "function" && typeof c.captureStream === "function") return viaRecorder(c, g, draw, onProgress);
  throw new Error("This browser cannot make videos. Try a recent Chrome, Edge, Safari or Firefox.");
}
async function viaWebCodecs(c, g, draw, onProgress) {
  let config = null;
  for (const codec of ["avc1.640028", "avc1.4d0028", "avc1.42e028"]) {
    const cfg = { codec, width: W, height: H, bitrate: 6_000_000, framerate: FPS, avc: { format: "avc" } };
    try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) { config = cfg; break; } } catch { /* try the next profile */ }
  }
  if (!config) return null;
  const samples = []; let avcC = null, failed = null;
  const enc = new VideoEncoder({
    output: (chunk, meta) => {
      const desc = meta && meta.decoderConfig && meta.decoderConfig.description;
      if (desc && !avcC) avcC = ArrayBuffer.isView(desc) ? new Uint8Array(desc.buffer.slice(desc.byteOffset, desc.byteOffset + desc.byteLength)) : new Uint8Array(desc.slice(0));
      const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data);
      samples.push({ data, key: chunk.type === "key", ts: chunk.timestamp });
    },
    error: (e) => { failed = e; },
  });
  enc.configure(config);
  const n = FPS * DUR;
  for (let i = 0; i < n; i++) {
    if (failed) throw failed;
    draw(g, i / FPS);
    const f = new VideoFrame(c, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
    enc.encode(f, { keyFrame: i % (FPS * 2) === 0 }); f.close();
    while (enc.encodeQueueSize > 4) await new Promise((ok) => setTimeout(ok, 4));
    if (i % 5 === 0) { onProgress(i / n); await tick(); }
  }
  await enc.flush(); enc.close();
  if (failed) throw failed;
  if (!avcC || samples.length !== n) return null;
  onProgress(1);
  return { blob: mp4(samples, avcC), ext: "mp4" };
}
async function viaRecorder(c, g, draw, onProgress) {
  const type = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"].find((x) => MediaRecorder.isTypeSupported(x));
  if (!type) throw new Error("This browser cannot make videos. Try a recent Chrome, Edge, Safari or Firefox.");
  const rec = new MediaRecorder(c.captureStream(FPS), { mimeType: type, videoBitsPerSecond: 6_000_000 });
  const parts = []; rec.ondataavailable = (ev) => { if (ev.data && ev.data.size) parts.push(ev.data); };
  const stopped = new Promise((ok) => { rec.onstop = ok; });
  draw(g, 0); rec.start(250);
  const t0 = performance.now();
  await new Promise((ok) => {
    const step = () => {
      const t = (performance.now() - t0) / 1000;
      draw(g, Math.min(t, DUR)); onProgress(Math.min(1, t / DUR));
      if (t >= DUR) ok(); else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  rec.stop(); await stopped;
  const mime = type.split(";")[0];
  return { blob: new Blob(parts, { type: mime }), ext: mime === "video/mp4" ? "mp4" : "webm" };
}

// ------------------------------------------------------------ MP4 writer (one H.264 track)
function bytes(parts) {
  const flat = []; let len = 0;
  const walk = (p) => {
    if (p instanceof Uint8Array) { flat.push(p); len += p.length; }
    else if (Array.isArray(p)) {
      if (p.every((x) => typeof x === "number")) { const a = Uint8Array.from(p); flat.push(a); len += a.length; } else p.forEach(walk);
    }
  };
  parts.forEach(walk);
  const out = new Uint8Array(len); let o = 0;
  for (const a of flat) { out.set(a, o); o += a.length; }
  return out;
}
function mp4(samples, avcC) {
  const TS = FPS * 1000, DT = 1000, n = samples.length;
  const u32 = (v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
  const u16 = (v) => [(v >>> 8) & 255, v & 255];
  const s4 = (s) => [...s].map((ch) => ch.charCodeAt(0));
  const box = (type, ...parts) => { const b = bytes(parts); return bytes([u32(b.length + 8), s4(type), b]); };
  const fbox = (type, v, flags, ...parts) => box(type, [v, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255], ...parts);
  const matrix = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].map(u32);
  const mediaDur = n * DT, movieDur = Math.round((n * 1000) / FPS);
  // Frames come out in decoding order; if the encoder reordered any, say when each is shown.
  let off = samples.map((s, i) => Math.round((s.ts * TS) / 1e6) - i * DT);
  const reorder = off.some((o) => o !== 0), shift = reorder ? Math.max(0, -Math.min(...off)) : 0;
  off = off.map((o) => o + shift);
  const ctts = reorder ? fbox("ctts", 0, 0, u32(n), ...off.map((o) => [...u32(1), ...u32(o)])) : [];
  const edts = reorder ? box("edts", fbox("elst", 0, 0, u32(1), u32(movieDur), u32(shift), u16(1), u16(0))) : [];
  const keys = []; samples.forEach((s, i) => { if (s.key) keys.push(i + 1); });
  const moov = (offset) => box("moov",
    fbox("mvhd", 0, 0, u32(0), u32(0), u32(1000), u32(movieDur), u32(0x10000), u16(0x100), u16(0), u32(0), u32(0), ...matrix, new Uint8Array(24), u32(2)),
    box("trak",
      fbox("tkhd", 0, 3, u32(0), u32(0), u32(1), u32(0), u32(movieDur), u32(0), u32(0), u16(0), u16(0), u16(0), u16(0), ...matrix, u32(W * 65536), u32(H * 65536)),
      edts,
      box("mdia",
        fbox("mdhd", 0, 0, u32(0), u32(0), u32(TS), u32(mediaDur), u16(0x55c4), u16(0)),
        fbox("hdlr", 0, 0, u32(0), s4("vide"), u32(0), u32(0), u32(0), s4("TicketRoom video"), [0]),
        box("minf",
          fbox("vmhd", 0, 1, u16(0), u16(0), u16(0), u16(0)),
          box("dinf", fbox("dref", 0, 0, u32(1), fbox("url ", 0, 1))),
          box("stbl",
            fbox("stsd", 0, 0, u32(1), box("avc1", new Uint8Array(6), u16(1), u16(0), u16(0), new Uint8Array(12), u16(W), u16(H),
              u32(0x480000), u32(0x480000), u32(0), u16(1), new Uint8Array(32), u16(0x18), u16(0xffff), box("avcC", avcC))),
            fbox("stts", 0, 0, u32(1), u32(n), u32(DT)),
            ctts,
            fbox("stss", 0, 0, u32(keys.length), ...keys.map(u32)),
            fbox("stsc", 0, 0, u32(1), u32(1), u32(n), u32(1)),
            fbox("stsz", 0, 0, u32(0), u32(n), ...samples.map((s) => u32(s.data.length))),
            fbox("stco", 0, 0, u32(1), u32(offset)))))));
  const ftyp = box("ftyp", s4("isom"), u32(512), s4("isom"), s4("iso2"), s4("avc1"), s4("mp41"));
  const size = samples.reduce((a, s) => a + s.data.length, 0);
  const head = moov(ftyp.length + moov(0).length + 8);
  return new Blob([ftyp, head, bytes([u32(size + 8), s4("mdat")]), ...samples.map((s) => s.data)], { type: "video/mp4" });
}
