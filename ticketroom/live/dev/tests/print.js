// Printing tickets, PR1-PR3: one clean document.
//   PR1 "Print all" on an order prints every ticket, one per page, and nothing else
//   PR2 a ticket's own Print button prints just that ticket on one page
//   PR3 the printed ticket is visible (not blank) and shows its code
//
//   node tests/print.js <dir from serve.sh> [port]
const path = require("path");
const { Client } = require("../lib");
const DIR = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: print.js <dir from serve.sh> [port]"); process.exit(2); }
const BASE = `http://localhost:${process.argv[3] || 8787}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
let passes = 0, failures = 0, shown = null;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const pages = (buf) => (buf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) || []).length;

(async () => {
  const { chromium } = require("playwright");
  const c = new Client(BASE, DATA);
  const ev = await c.call("GET", `/api/public/events/${SEED.events.free.slug}`);
  const tt = ev.ticketTypes[0];
  const n = Math.min(3, tt.per_order_limit);
  const r = await c.call("POST", "/api/public/orders", { eventSlug: SEED.events.free.slug, items: [{ ticketTypeId: tt.id, quantity: n }], guest: { fullName: "Print Tester", email: `print-${Date.now()}@example.test` }, idempotencyKey: `pr-${Date.now()}` });
  const b = await chromium.launch({ executablePath: CHROME });
  try {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
    await ctx.addInitScript(() => { window.print = () => { window.__printed = (window.__printed || 0) + 1; }; });
    const p = await ctx.newPage();
    await p.goto(`${BASE}/orders/${r.order.reference}?k=${encodeURIComponent(r.accessKey)}`);
    await p.waitForSelector("[data-order-tickets] .tk-wrap");

    await test("PR1 Print all: every ticket of the order, one per page, nothing else", async () => {
      if (n > 1) await p.click("[data-print-all]");
      else await p.click("[data-order-tickets] [data-print]");
      await p.waitForFunction(() => window.__printed > 0);
      const inDoc = await p.evaluate(() => document.querySelectorAll("#print-doc .tk-wrap").length);
      assert(inDoc === n, `${inDoc} tickets in the document, want ${n}`);
      await p.emulateMedia({ media: "print" });
      const hidden = await p.evaluate(() => [...document.body.children].filter((el) => el.id !== "print-doc" && getComputedStyle(el).display !== "none").map((el) => el.tagName + "." + el.className).slice(0, 5));
      assert(!hidden.length, `also printed: ${hidden.join(", ")}`);
      // PR3 checks the printed ticket here too, before page.pdf() fires "afterprint" and tidies up.
      shown = await p.evaluate(() => { const t = document.querySelector("#print-doc .ticket"); const cs = getComputedStyle(t); return { vis: cs.visibility, disp: cs.display, code: t.querySelector(".tk-code")?.textContent || "", qr: !!t.querySelector(".t-qr img") }; });
      const pdf = await p.pdf({ format: "A4", printBackground: true });
      assert(pages(pdf) === n, `${pages(pdf)} pages, want ${n}`);
    });

    await test("PR2 a ticket's own Print button prints only that ticket", async () => {
      await p.evaluate(() => { window.__printed = 0; document.querySelector("[data-order-tickets] [data-print]").click(); });
      await p.waitForFunction(() => window.__printed > 0);
      const pdf = await p.pdf({ format: "A4", printBackground: true });
      assert(pages(pdf) === 1, `${pages(pdf)} pages`);
    });

    await test("PR3 the printed ticket is visible and shows its code", async () => {
      const s = shown || {};
      assert(s.vis === "visible" && s.disp !== "none" && /^[A-Z0-9]{6,}$/.test(s.code) && s.qr, JSON.stringify(s));
    });
  } finally { await b.close(); }
  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures) process.exit(1);
  console.log("All print tests passed.");
})().catch((e) => { console.error(e); process.exit(1); });
