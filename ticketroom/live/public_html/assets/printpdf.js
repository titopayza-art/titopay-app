// Print-ready PDFs of a poster (organiser Poster templates, admin TicketRoom posters).
// One page at the exact paper size with the poster as a picture filling it, so a home
// printer or a print shop prints it at the right size. The print shop version adds 3 mm
// of bleed beyond the cut line and crop marks in the margin, and sets TrimBox and
// BleedBox so the shop's software knows where to cut. Made in the browser: nothing is
// uploaded.
export const PAPER = [
  { key: "a5", name: "A5 flyer", mm: [148, 210], dpi: 300 },
  { key: "a4", name: "A4", mm: [210, 297], dpi: 300 },
  // The big sizes drop a little in resolution so the picture stays within what phones can
  // draw (about 16.7 million pixels). Both are sharp at the distance a poster is read from.
  { key: "a3", name: "A3", mm: [297, 420], dpi: 250 },
  { key: "a2", name: "A2 poster", mm: [420, 594], dpi: 200 },
];
const BLEED = 3, SLUG = 7, MARK_GAP = 3, MARK = 5; // millimetres
const PT = 72 / 25.4;
const px = (mm, dpi) => Math.round((mm / 25.4) * dpi);
export const paperPx = (p) => ({ w: px(p.mm[0], p.dpi), h: px(p.mm[1], p.dpi) });

// draw(canvas, width, height) draws the poster at that many pixels (it may be async).
export async function posterPdf(draw, paper, { bleed = false, title = "Poster" } = {}) {
  const { w, h } = paperPx(paper);
  let c = document.createElement("canvas");
  await draw(c, w, h);
  if (bleed) {
    // The poster stretched under the bleed first, so its background carries on past the
    // cut line, then the poster itself on top at its true size.
    const b = px(BLEED, paper.dpi), big = document.createElement("canvas");
    big.width = c.width + 2 * b; big.height = c.height + 2 * b;
    const g = big.getContext("2d");
    g.drawImage(c, 0, 0, big.width, big.height);
    g.drawImage(c, b, b);
    c.width = c.height = 0; c = big;
  }
  const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.92));
  if (!blob) throw new Error("This device could not draw a poster this big.");
  const jpg = new Uint8Array(await blob.arrayBuffer());
  const iw = c.width, ih = c.height;
  c.width = c.height = 0;

  const tw = paper.mm[0] * PT, th = paper.mm[1] * PT;
  const off = bleed ? (BLEED + SLUG) * PT : 0, bl = BLEED * PT;
  const W = tw + 2 * off, H = th + 2 * off;
  const n = (v) => String(Math.round(v * 1000) / 1000);
  const box = (x0, y0, x1, y1) => `[${n(x0)} ${n(y0)} ${n(x1)} ${n(y1)}]`;
  const [ix, iy, iW, iH] = bleed ? [off - bl, off - bl, tw + 2 * bl, th + 2 * bl] : [0, 0, tw, th];
  let content = `q ${n(iW)} 0 0 ${n(iH)} ${n(ix)} ${n(iy)} cm /Im0 Do Q\n`;
  if (bleed) {
    // Crop marks: two short lines at each corner, in line with the cut, outside the bleed.
    content += "q 0.3 w 0 0 0 RG\n";
    for (const [x, sx] of [[off, -1], [off + tw, 1]]) for (const [y, sy] of [[off, -1], [off + th, 1]]) {
      content += `${n(x)} ${n(y + sy * MARK_GAP * PT)} m ${n(x)} ${n(y + sy * (MARK_GAP + MARK) * PT)} l S\n`;
      content += `${n(x + sx * MARK_GAP * PT)} ${n(y)} m ${n(x + sx * (MARK_GAP + MARK) * PT)} ${n(y)} l S\n`;
    }
    content += "Q\n";
  }

  const enc = new TextEncoder(), parts = [], offsets = [];
  let len = 0;
  const put = (x) => { const b = typeof x === "string" ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (i, body) => { offsets[i] = len; put(`${i} 0 obj\n`); body(); put("\nendobj\n"); };
  const text = (s) => String(s).replace(/[^\x20-\x7E]/g, "").replace(/[\\()]/g, (m) => `\\${m}`).slice(0, 120);
  put("%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n");
  obj(1, () => put("<< /Type /Catalog /Pages 2 0 R >>"));
  obj(2, () => put("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"));
  obj(3, () => put(`<< /Type /Page /Parent 2 0 R /MediaBox ${box(0, 0, W, H)}`
    + (bleed ? ` /BleedBox ${box(off - bl, off - bl, off + tw + bl, off + th + bl)} /TrimBox ${box(off, off, off + tw, off + th)}` : ` /TrimBox ${box(0, 0, W, H)}`)
    + " /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>"));
  obj(4, () => { put(`<< /Type /XObject /Subtype /Image /Width ${iw} /Height ${ih} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`); put(jpg); put("\nendstream"); });
  const cs = enc.encode(content);
  obj(5, () => { put(`<< /Length ${cs.length} >>\nstream\n`); put(cs); put("\nendstream"); });
  obj(6, () => put(`<< /Title (${text(title)}) /Creator (TicketRoom) /Producer (TicketRoom) >>`));
  const xref = len;
  put(`xref\n0 7\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`
    + `trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: "application/pdf" });
}

export function saveFile(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
