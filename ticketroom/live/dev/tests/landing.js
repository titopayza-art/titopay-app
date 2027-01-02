// The public home page (landing page), L1-L11:
//   L1 the announcement is a slim, dismissible bar above the site header (still
//      set in Admin > Site settings), and the events follow the hero directly
//   L2 the sample ticket: in the opening section on a phone (realistic size),
//      in "How your ticket works" on a computer, wallets named only when on
//   L3 the "Cashless events" band is always there: a rail when cashless events
//      are on sale, otherwise one line and a link for organisers
//   L4 "Browse by city" tiles from the API's city list (hidden under 2 cities)
//   L5 fewer than 4 events: wider cards and a "More events are on the way" card
//   L6 one "How your ticket works" section (four steps, a small safety link) and
//      one strip for organisers and businesses (selling, advertising, partners)
//   L7 the hero's featured event card on a computer (hidden on a phone)
//   L8 the whole page at 390x844 and 1366x900: no sideways scroll, no console
//      errors, text contrast of the new parts, tap targets, Help button clear of
//      the footer
//   L9 on a phone the plain list shows the first 4 events and "See all N events";
//      a search shows them all
//   L10 the stock announcement ("Start selling") is off until an admin saves one
//   L11 phone: tapping quick filters one after another keeps the chips row (the
//      side-scroll fade must not turn it into "Show more events"); a filter with no
//      events offers Change filters and Clear filters, and Clear filters brings them back
//
//   node ticketroom/live/dev/tests/landing.js <dir from serve.sh> [port]
//   TR_ONLY=L3 runs one item.
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
const { Client, sql, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = process.argv[3] || "8640";
const BASE = `http://localhost:${PORT}`;
const ADMIN_PW = process.env.TR_TEST_ADMIN_PASSWORD;
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
if (!process.argv[2] || !fs.existsSync(path.join(DIR, "seed.json"))) { console.error("usage: landing.js <dir from serve.sh> [port]"); process.exit(2); }
if (!ADMIN_PW) { console.error("TR_TEST_ADMIN_PASSWORD is required"); process.exit(2); }
const SEED = JSON.parse(fs.readFileSync(path.join(DIR, "seed.json"), "utf8"));
const DATA = path.join(DIR, "ticketroom-data");
const SHOTS = path.join(DIR, "landing-shots");
fs.mkdirSync(SHOTS, { recursive: true });

let failures = 0, passes = 0;
const ONLY = process.env.TR_ONLY;
async function test(name, fn) {
  if (ONLY && !name.startsWith(ONLY)) return;
  try { await fn(); passes++; console.log(`PASS  ${name}`); }
  catch (e) { failures++; console.log(`FAIL  ${name}  ${String(e.message || e).slice(0, 1600)}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
const PHONE = [390, 844], DESKTOP = [1366, 900];

let browser;
// A fresh visitor (cookie choice made, so the cookie box stays out of the way).
// `events` rewrites the unfiltered /api/public/events answer; `config` the /api/config one.
async function open([width, height], { events, config, cashless } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => { try { localStorage.setItem("tr_consent", JSON.stringify({ v: 1, at: new Date().toISOString(), functional: false, analytics: false })); } catch {} });
  // (A request still on its way when the test closes the page is simply dropped.)
  if (events || cashless) await ctx.route(/\/api\/public\/events(\?.*)?$/, async (route) => {
    try {
      const res = await route.fetch();
      const body = await res.json();
      const isCashless = /[?&]cashless=1/.test(route.request().url());
      const out = isCashless ? (cashless ? cashless(body) : body) : (events ? events(body) : body);
      await route.fulfill({ response: res, json: out });
    } catch { /* page closed */ }
  });
  if (config) await ctx.route(/\/api\/config$/, async (route) => { try { const res = await route.fetch(); await route.fulfill({ response: res, json: config(await res.json()) }); } catch { /* page closed */ } });
  const p = await ctx.newPage();
  p.problems = [];
  p.on("console", (m) => { if (m.type() === "error") p.problems.push(`console: ${m.text().slice(0, 200)}`); });
  p.on("pageerror", (e) => p.problems.push(`pageerror: ${e.message.slice(0, 200)}`));
  p.on("response", (r) => { if (r.status() >= 400) p.problems.push(`HTTP ${r.status()} ${r.url()}`); });
  await p.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await p.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  await p.waitForFunction(() => !document.documentElement.classList.contains("booting") && document.querySelector("#grid") && !document.querySelector("#grid .spinner"), null, { timeout: 10000 });
  await p.waitForTimeout(300);
  p.ctx = ctx;
  return p;
}
async function shot(p, name) { try { await p.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }); } catch {} }
const rect = (p, sel) => p.evaluate((s) => { const el = document.querySelector(s); if (!el) return null; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { x: r.left, y: r.top + scrollY, w: r.width, h: r.height, right: r.right, bottom: r.bottom + scrollY, shown: cs.display !== "none" && cs.visibility !== "hidden" && r.width > 0 && r.height > 0 }; }, sel);
// n copies of the first real event with their own titles, cities and slugs.
function manyEvents(body, n, cities = ["Cape Town", "Johannesburg", "Durban"]) {
  const base = body.events[0];
  const events = Array.from({ length: n }, (_, i) => ({ ...base, id: `${base.id}-${i}`, title: `${base.title} ${i + 1}`, city: cities[i % cities.length], featured: 0 }));
  return { ...body, events, total: n };
}

(async () => {
  browser = await chromium.launch({ executablePath: CHROME });
  const admin = new Client(BASE, DATA);
  await admin.staffLogin(ADMIN_EMAIL, ADMIN_PW);
  const site = await admin.call("GET", "/api/admin/settings");
  const bannerBefore = (site.settings || site).banner;
  const cashlessBefore = sql(DATA, "SELECT id, cashless_enabled FROM events");

  await test("L1 announcement sits inside the page under the opening section, dismissible and admin-controlled", async () => {
    const text = `Card payments are now live for every organiser ${Date.now().toString(36)}.`;
    await admin.call("PUT", "/api/admin/settings/banner", { enabled: true, text, linkText: "Start selling", linkUrl: "/sell" });
    for (const size of [DESKTOP, PHONE]) {
      const p = await open(size);
      const r = await p.evaluate(() => {
        const b = document.querySelector(".site-banner"), h = document.querySelector("#header");
        return { exists: !!b, next: b?.nextElementSibling?.id, inMain: !!b?.closest("main"), text: b?.innerText || "", bh: b?.getBoundingClientRect().height, bBottom: b?.getBoundingClientRect().bottom, hTop: h.getBoundingClientRect().top,
          afterHero: document.querySelector(".hero")?.closest("section").nextElementSibling?.className || "", link: b?.querySelector("a")?.getAttribute("href"), close: b?.querySelector("[data-hide]")?.getBoundingClientRect().height };
      });
      // The owner wants the notice inside the page, under the opening section, never in or above the header.
      assert(r.exists && r.inMain && r.bBottom > r.hTop, `${size[0]}: the notice is not inside the page under the header ${JSON.stringify(r)}`);
      assert(r.text.includes(text) && r.link === "/sell", `${size[0]}: admin text or link missing ${JSON.stringify(r)}`);
      assert(r.close >= 32, `${size[0]}: dismiss button ${r.close}px tall`);
      await p.click(".site-banner [data-hide]");
      assert(!(await p.$(".site-banner")), `${size[0]}: dismiss did not hide the bar`);
      await p.reload({ waitUntil: "networkidle" }); await p.waitForTimeout(300);
      assert(!(await p.$(".site-banner")), `${size[0]}: the bar came back after dismissing`);
      if (size === PHONE) await shot(p, "L1-phone");
      assert(!p.problems.length, p.problems.join("; "));
      await p.ctx.close();
    }
    await admin.call("PUT", "/api/admin/settings/banner", { ...bannerBefore, enabled: false });
    const p = await open(DESKTOP);
    assert(!(await p.$(".site-banner")), "a switched-off banner still shows");
    await p.ctx.close();
    await admin.call("PUT", "/api/admin/settings/banner", bannerBefore);
  });

  await test("L2 sample ticket: in the opening section on a phone at a realistic size, \"How your ticket works\" on a computer, wallets named only when on", async () => {
    const p = await open(PHONE, { config: (c) => ({ ...c, features: { ...(c.features || {}), walletApple: false, walletGoogle: false } }) });
    const r = await p.evaluate(() => {
      const t = document.querySelector(".hero .hero-ticket .ticket");
      const b = t && t.getBoundingClientRect();
      return { shown: !!b && b.width > 0, width: b ? Math.round(b.width) : 0, vw: document.documentElement.clientWidth, trust: !!document.querySelector("[data-trust], .home-trust"), lead: document.querySelector("#your-ticket .lead")?.textContent || "", wide: document.documentElement.scrollWidth > document.documentElement.clientWidth };
    });
    assert(!r.wide, "phone: the home page scrolls sideways");
    assert(r.shown, "phone: no sample ticket in the opening section");
    assert(r.width <= r.vw * 0.5, `phone: the sample ticket is too big (${r.width}px of ${r.vw}px)`);
    assert(!r.trust, "the trust strip is back");
    assert(!/Wallet/.test(r.lead), `wallets named while switched off: ${r.lead}`);
    assert(!p.problems.length, p.problems.join("; "));
    await p.ctx.close();
    const d = await open(DESKTOP, { config: (c) => ({ ...c, features: { ...(c.features || {}), walletApple: true, walletGoogle: true } }) });
    const r2 = await d.evaluate(() => ({ art: !!document.querySelector("#your-ticket .ticket-demo-art .ticket")?.getBoundingClientRect().width, lead: document.querySelector("#your-ticket .lead")?.textContent || "" }));
    assert(r2.art, "desktop: no sample ticket in \"How your ticket works\"");
    // Sample tickets are scaled with a transform inside a box of the scaled size,
    // never with CSS zoom (iPad Safari ignored it and the page slid sideways).
    const fit = await d.evaluate(() => ({
      zoomed: [...document.querySelectorAll(".tk-wrap")].filter((w) => getComputedStyle(w).zoom !== "1" && getComputedStyle(w).zoom !== "normal").length,
      boxes: [...document.querySelectorAll(".tk-scale")].filter((b) => b.getBoundingClientRect().width > 0).map((b) => {
        const r = b.getBoundingClientRect(), a = b.querySelector(".ticket").getBoundingClientRect();
        return { h: b.style.getPropertyValue("--tk-h"), fits: a.height <= r.height * 1.15 && a.width <= r.width * 1.35 };
      }),
      wide: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }));
    assert(!fit.zoomed, `${fit.zoomed} sample ticket(s) still sized with CSS zoom`);
    assert(fit.boxes.length && fit.boxes.every((b) => b.h && b.fits), `a sample ticket does not fit its box: ${JSON.stringify(fit.boxes)}`);
    assert(!fit.wide, "desktop: the home page scrolls sideways");
    assert(/Apple Wallet/.test(r2.lead) && /Google Wallet/.test(r2.lead), `wallets on but not named: ${r2.lead}`);
    await d.ctx.close();
  });

  await test("L3 cashless band is always there: one line when nothing is on sale, a rail when it is", async () => {
    sql(DATA, "UPDATE events SET cashless_enabled = 0");
    for (const size of [DESKTOP, PHONE]) {
      const p = await open(size);
      const r = await p.evaluate(() => {
        const band = document.querySelector("#cashless");
        const vis = (el) => !!el && getComputedStyle(el).display !== "none" && el.getBoundingClientRect().height > 0;
        return { shown: vis(band), h: Math.round(band.getBoundingClientRect().height), line: document.querySelector("#cashless-h")?.innerText.replace(/\s+/g, " ") || "", lists: band.querySelectorAll("ol, ul").length, rail: vis(document.querySelector("#cashless-rail")), org: document.querySelector("[data-cl-org]")?.getAttribute("href"), all: vis(document.querySelector("[data-cl-all]")), state: band?.querySelector(".cashless-home")?.dataset.cashlessState };
      });
      assert(r.shown, `${size[0]}: no cashless band without cashless events`);
      assert(/wristband/i.test(r.line) && /top up/i.test(r.line) && /tap/i.test(r.line) && /don.t spend/i.test(r.line) && !r.lists, `${size[0]}: not one line ${JSON.stringify(r)}`);
      assert(r.h <= (size === PHONE ? 300 : 140), `${size[0]}: the cashless band is ${r.h}px tall`);
      assert(r.org === "/sell" && !r.rail && !r.all && r.state === "line", `${size[0]}: ${JSON.stringify(r)}`);
      assert(!p.problems.length, p.problems.join("; "));
      await p.ctx.close();
    }
    sql(DATA, "UPDATE events SET cashless_enabled = 1 WHERE id = ?", [SEED.events.paid.id]);
    const p = await open(DESKTOP);
    const r = await p.evaluate(() => {
      const vis = (el) => !!el && getComputedStyle(el).display !== "none" && el.getBoundingClientRect().height > 0;
      return { cards: [...document.querySelectorAll("#cashless-rail .event-card")].map((a) => a.getAttribute("href")), all: vis(document.querySelector("[data-cl-all]")), state: document.querySelector(".cashless-home").dataset.cashlessState };
    });
    assert(r.cards.length === 1 && r.cards[0] === `/events/${SEED.events.paid.slug}` && r.all && r.state === "events", JSON.stringify(r));
    await p.click("[data-cl-all]");
    await p.waitForFunction(() => /cashless=1/.test(location.search));
    assert(!p.problems.length, p.problems.join("; "));
    await p.ctx.close();
  });
  for (const row of cashlessBefore) sql(DATA, "UPDATE events SET cashless_enabled = ? WHERE id = ?", [row.cashless_enabled, row.id]);

  await test("L4 city tiles: top cities with upcoming events, hidden under two, a tile filters the list", async () => {
    let p = await open(DESKTOP, { events: (b) => ({ ...b, cities: [{ city: "Cape Town", n: 2 }] }) });
    assert(!(await rect(p, "#cities")).shown, "one city should not show the tiles");
    await p.ctx.close();
    const cities = [["Cape Town", 4], ["Johannesburg", 3], ["Durban", 2], ["Pretoria", 2], ["Gqeberha", 1], ["Bloemfontein", 1], ["Polokwane", 1]].map(([city, n]) => ({ city, n }));
    for (const size of [DESKTOP, PHONE]) {
      p = await open(size, { events: (b) => ({ ...b, cities }) });
      const r = await p.evaluate(() => ({ tiles: [...document.querySelectorAll("#city-grid .city-tile")].map((a) => ({ t: a.innerText.replace(/\s+/g, " "), h: a.getBoundingClientRect().height, right: a.getBoundingClientRect().right })), vw: document.documentElement.clientWidth }));
      assert(r.tiles.length === 6, `${size[0]}: expected the top 6 cities, got ${r.tiles.length}`);
      assert(/Cape Town/.test(r.tiles[0].t) && /4 upcoming events/.test(r.tiles[0].t) && /Gqeberha/.test(r.tiles[4].t) && /1 upcoming event\b/.test(r.tiles[4].t), JSON.stringify(r.tiles));
      assert(r.tiles.every((t) => t.h >= 44 && t.right <= r.vw + 1), `${size[0]}: tile size ${JSON.stringify(r.tiles)}`);
      if (size === DESKTOP) {
        await p.click('#city-grid [data-city-tile="Johannesburg"]');
        await p.waitForFunction(() => /city=Johannesburg/.test(location.search));
        assert(await p.evaluate(() => document.querySelector("#city").value === "Johannesburg"), "the city box did not follow the tile");
      }
      assert(!p.problems.length, p.problems.join("; "));
      await p.ctx.close();
    }
  });

  await test("L5 fewer than 4 events: wider cards and a 'More events are on the way' card", async () => {
    for (const n of [1, 2, 3]) {
      const p = await open(DESKTOP, { events: (b) => manyEvents(b, n) });
      const r = await p.evaluate(() => {
        const g = document.querySelector("#grid"), gr = g.getBoundingClientRect();
        const kids = [...g.children].map((c) => { const b = c.getBoundingClientRect(); return { cls: c.className, top: Math.round(b.top), right: b.right, w: b.width }; });
        const soon = g.querySelector("[data-more-soon]");
        return { gridRight: gr.right, kids, soonText: soon?.innerText || "", alerts: soon?.querySelector("a.btn")?.getAttribute("href") };
      });
      assert(r.kids.length === n + 1 && /more-soon/.test(r.kids[n].cls), `${n} events: ${JSON.stringify(r.kids)}`);
      assert(/More events are on the way/.test(r.soonText) && r.alerts === "/subscribe", `${n} events: ${r.soonText} ${r.alerts}`);
      assert(new Set(r.kids.map((k) => k.top)).size === 1 && Math.abs(r.kids[n].right - r.gridRight) < 2, `${n} events: the row leaves empty space ${JSON.stringify(r)}`);
      assert(!p.problems.length, p.problems.join("; "));
      if (n === 2) await shot(p, "L5-desktop-2");
      await p.ctx.close();
    }
    const p = await open(PHONE, { events: (b) => manyEvents(b, 2) });
    const r = await p.evaluate(() => ({ soon: !!document.querySelector("#grid [data-more-soon]"), side: document.documentElement.scrollWidth - document.documentElement.clientWidth }));
    assert(r.soon && r.side <= 0, `phone: ${JSON.stringify(r)}`);
    await p.ctx.close();
    const q = await open(DESKTOP, { events: (b) => manyEvents(b, 6) });
    const r6 = await q.evaluate(() => ({ soon: !!document.querySelector("#grid [data-more-soon]"), cls: document.querySelector("#grid").className, cards: document.querySelectorAll("#grid .event-card").length }));
    assert(!r6.soon && !/few/.test(r6.cls) && r6.cards === 6, `6 events: ${JSON.stringify(r6)}`);
    await q.ctx.close();
  });

  await test("L6 one 'How your ticket works' section with a safety link, one strip for organisers and businesses", async () => {
    for (const size of [DESKTOP, PHONE]) {
      const p = await open(size);
      const r = await p.evaluate(() => {
        const t = (sel) => document.querySelector(sel)?.innerText.replace(/\s+/g, " ") || "";
        const h2 = [...document.querySelectorAll("main h2")].map((h) => h.textContent.trim());
        return {
          h2, steps: [...document.querySelectorAll("#your-ticket .ticket-demo-points li")].map((li) => li.innerText.replace(/\s+/g, " ")),
          safety: document.querySelector("#your-ticket [data-safety-link]")?.getAttribute("href"),
          old: !!document.querySelector("[data-home-pair], .how-card, .ad-band, .safety-teaser"),
          biz: t("#for-business"), links: [...document.querySelectorAll("#for-business a")].map((a) => a.getAttribute("href")),
          bands: document.querySelectorAll("main .promo-band").length,
        };
      });
      assert(r.h2.includes("How your ticket works") && !r.h2.some((h) => /This is what you get|From checkout to the gate/.test(h)), `${size[0]}: headings ${JSON.stringify(r.h2)}`);
      assert(r.steps.length === 4 && /Buy/.test(r.steps[0]) && /phone/.test(r.steps[1]) && /gate/.test(r.steps[2]) && /resell/i.test(r.steps[3]), `${size[0]}: steps ${JSON.stringify(r.steps)}`);
      assert(r.safety === "/safety" && !r.old, `${size[0]}: safety link or old sections ${JSON.stringify(r)}`);
      assert(r.bands === 1 && /For organisers and businesses/i.test(r.biz) && ["/sell", "/organisers", "/advertise", "/partners"].every((h) => r.links.includes(h)), `${size[0]}: business strip ${JSON.stringify(r)}`);
      assert(!p.problems.length, p.problems.join("; "));
      await p.ctx.close();
    }
  });

  await test("L7 hero card: featured (or next big) event on a computer, hidden on a phone", async () => {
    const feature = (b) => ({ ...b, events: b.events.map((e) => ({ ...e, featured: e.slug === SEED.events.paid.slug ? 1 : 0 })).sort((x, y) => y.featured - x.featured) });
    let p = await open(DESKTOP, { events: feature });
    const r = await p.evaluate(() => {
      const a = document.querySelector("[data-hero-pick]"); const h = document.querySelector(".hero-main").getBoundingClientRect(), x = a?.getBoundingClientRect();
      return { href: a?.getAttribute("href"), text: a?.innerText.replace(/\s+/g, " "), right: x && x.left > h.right, inHero: !!a?.closest(".hero"), railPick: [...document.querySelectorAll("#featured .feature")].filter((f) => getComputedStyle(f).display !== "none").length };
    });
    assert(r.href === `/events/${SEED.events.paid.slug}` && /Featured/i.test(r.text) && /Get tickets/.test(r.text) && r.right && r.inHero, JSON.stringify(r));
    assert(r.railPick === 0, `the hero's event repeats in the rail: ${JSON.stringify(r)}`);
    await p.ctx.close();
    p = await open(DESKTOP, { events: (b) => ({ ...b, events: b.events.map((e) => ({ ...e, featured: 0 })) }) });
    const t = await p.locator("[data-hero-pick]").innerText();
    assert(/Coming up/i.test(t), `no featured event: ${t}`);
    await p.ctx.close();
    p = await open(PHONE, { events: feature });
    const ph = await rect(p, "#hero-pick");
    const hero = await rect(p, ".hero");
    assert(!ph.shown && hero.h < 640, `phone: hero card shown or hero too tall ${JSON.stringify({ ph, hero })}`);
    await p.ctx.close();
  });

  await test("L8 whole page at 390 and 1366: no sideways scroll or console errors, contrast, tap targets, Help clear of the footer", async () => {
    for (const size of [PHONE, DESKTOP]) {
      const p = await open(size, { events: (b) => manyEvents(b, 2) });
      await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await p.waitForTimeout(300);
      const r = await p.evaluate((phone) => {
        const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return [0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]), m[3] ?? 1]; };
        const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); const bg = s.backgroundColor; if (s.backgroundImage !== "none" && !/^url/.test(s.backgroundImage)) { const cs = s.backgroundImage.match(/rgba?\([^)]+\)|#[0-9a-f]{3,6}/gi); if (cs) return cs; } if (bg && lum(bg)[1] > 0.5) return [bg]; } return ["rgb(255,255,255)"]; };
        const low = [];
        for (const el of document.querySelectorAll(".site-banner *, #your-ticket *, #cities *, #cashless *, #grid .more-soon *, #for-business *, .hero-pick *")) {
          if (!el.childNodes.length || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
          const r = el.getBoundingClientRect(); if (!r.width || getComputedStyle(el).visibility === "hidden") continue;
          const fg = lum(getComputedStyle(el).color)[0];
          for (const bg of bgOf(el)) { const b = /^#/.test(bg) ? null : lum(bg)[0]; if (b === null) continue; const ratio = (Math.max(fg, b) + 0.05) / (Math.min(fg, b) + 0.05); if (ratio < 4.5) low.push(`${ratio.toFixed(2)} "${el.textContent.trim().slice(0, 30)}"`); }
        }
        const tap = [];
        if (phone) for (const el of document.querySelectorAll("main .btn, main button, main .chip, .site-banner button, main select, main input, .city-tile, .cl-org, .more-soon-link, .safety-link, .promo-partner")) {
          const r = el.getBoundingClientRect(); if (!r.width || getComputedStyle(el).display === "none" || el.closest(".sr-only, [hidden]")) continue;
          if (r.height < 40 - 0.5) tap.push(`${Math.round(r.height)} "${el.innerText.trim().slice(0, 20)}"`);
        }
        const fab = document.querySelector(".chat-fab")?.getBoundingClientRect();
        const last = [...document.querySelectorAll(".site-footer a, .site-footer button, .site-footer select")].filter((e) => e.getBoundingClientRect().width).map((e) => e.getBoundingClientRect());
        const covered = fab ? last.filter((b) => !(b.right <= fab.left || b.left >= fab.right || b.bottom <= fab.top || b.top >= fab.bottom)).length : 0;
        const text = document.body.innerText;
        return { side: document.documentElement.scrollWidth - document.documentElement.clientWidth, low, tap, covered, dash: /—|!/.test(document.querySelector("main").innerText) };
      }, size === PHONE);
      assert(r.side <= 0, `${size[0]}: sideways scroll ${r.side}px`);
      assert(!r.low.length, `${size[0]}: low contrast ${r.low.slice(0, 6).join("; ")}`);
      assert(!r.tap.length, `${size[0]}: small tap targets ${r.tap.join("; ")}`);
      assert(!r.covered, `${size[0]}: the Help button covers ${r.covered} footer links at the end of the page`);
      assert(!r.dash, `${size[0]}: em dash or exclamation mark on the page`);
      assert(!p.problems.length, `${size[0]}: ${p.problems.join("; ")}`);
      await shot(p, `L8-${size[0]}`);
      await p.ctx.close();
    }
  });

  await test("L9 phone: the plain list shows 4 events and 'See all N events'; a search shows them all", async () => {
    let p = await open(PHONE, { events: (b) => manyEvents(b, 9) });
    const vis = () => p.evaluate(() => [...document.querySelectorAll("#grid > *")].filter((c) => getComputedStyle(c).display !== "none").length);
    const btn = p.locator("[data-see-all]");
    assert((await vis()) === 4, `phone: ${await vis()} events shown before See all`);
    assert(await btn.isVisible() && /See all 9 events/.test(await btn.innerText()), `phone: button ${await btn.innerText().catch(() => "missing")}`);
    assert(!(await p.locator("[data-result-count]").isVisible()), "the 'Showing' line shows while the list is cut short");
    await shot(p, "L9-phone");
    await btn.click();
    assert((await vis()) === 9 && !(await btn.isVisible()), `after See all: ${await vis()} shown`);
    assert(await p.evaluate(() => document.activeElement?.closest("#grid > :nth-child(5)") !== null), "focus did not move to the 5th event");
    assert(!p.problems.length, p.problems.join("; "));
    await p.ctx.close();
    p = await open(PHONE, { events: (b) => manyEvents(b, 9) });
    await p.fill("#q", "a");
    await p.click("#search button");
    await p.waitForFunction(() => !document.querySelector("#grid .spinner"));
    await p.waitForTimeout(300);
    assert(!(await p.locator("[data-see-all]").isVisible()) && !(await p.evaluate(() => document.querySelector("#grid").classList.contains("is-trimmed"))), "a search still cuts the list short");
    await p.ctx.close();
    const d = await open(DESKTOP, { events: (b) => manyEvents(b, 9) });
    assert((await d.evaluate(() => document.querySelectorAll("#grid .event-card").length)) === 9 && !(await d.locator("[data-see-all]").isVisible()), "a computer cuts the list short");
    await d.ctx.close();
  });

  await test("L10 the stock 'Start selling' announcement is off until an admin saves one; a saved one stays as saved", async () => {
    const stock = sql(DATA, "SELECT value FROM site_settings WHERE \"key\" = 'banner'");
    sql(DATA, "DELETE FROM site_settings WHERE \"key\" = 'banner'");
    try {
      const pub = await (await fetch(`${BASE}/api/site`)).json();
      assert(pub.banner === null, `stock announcement switched on: ${JSON.stringify(pub.banner)}`);
      let p = await open(PHONE);
      assert(!(await p.$(".site-banner")), "the stock announcement shows on the home page");
      await p.ctx.close();
      const mine = { enabled: true, text: `Gates open at 5pm ${Date.now().toString(36)}.`, linkText: "", linkUrl: "" };
      await admin.call("PUT", "/api/admin/settings/banner", mine);
      const read = async () => { const x = await admin.call("GET", "/api/admin/settings"); return (x.settings || x).banner || {}; };
      const saved = await read();
      assert(saved.enabled === true && saved.text === mine.text, `admin save lost: ${JSON.stringify(saved)}`);
      // Saving it again with what the admin page read back (extra keys included) still works.
      await admin.call("PUT", "/api/admin/settings/banner", { ...saved, enabled: false });
      const again = await read();
      assert(again.enabled === false && again.text === mine.text, `second save: ${JSON.stringify(again)}`);
    } finally {
      sql(DATA, "DELETE FROM site_settings WHERE \"key\" = 'banner'");
      for (const row of stock) sql(DATA, "INSERT INTO site_settings (\"key\", value, updated_at) VALUES ('banner', ?, ?)", [row.value, new Date().toISOString()]);
    }
  });

  await test("L11 phone: quick filters keep working tap after tap; an empty result offers Clear filters", async () => {
    const p = await open(PHONE);
    // "Today" finds nothing here, whatever the seeded dates are.
    await p.route(/\/api\/public\/events\?.*when=today/, async (route) => {
      try { const res = await route.fetch(); const b = await res.json(); await route.fulfill({ response: res, json: { ...b, events: [], total: 0 } }); } catch { /* page closed */ }
    });
    const row = () => p.evaluate(() => { const r = document.querySelector(".chips[aria-label='Quick filters']"); return { n: r.querySelectorAll("button.chip").length, text: r.textContent }; });
    const settle = async () => { await p.waitForFunction(() => !document.querySelector("#grid .spinner")); await p.waitForTimeout(400); };
    const start = await row();
    assert(start.n >= 4, `quick chips at the start: ${start.n}`);
    for (const when of ["week", "today", "weekend", "today"]) {
      await p.click(`.chips [data-when='${when}']`); await settle();
      const r = await row();
      assert(r.n === start.n && !/Show more events/.test(r.text), `after ${when}: ${r.n} chips, row says "${r.text.trim().slice(0, 40)}"`);
      assert(await p.evaluate(() => { const b = document.querySelector("[data-more-events]"); return !!b && b.tagName === "BUTTON" && !!b.closest("[data-more-wrap]"); }), `after ${when}: the Show more events button moved`);
    }
    assert(await p.locator("#grid .empty-filters").isVisible(), "no empty message for Today");
    assert(await p.locator("[data-filters-again]").isVisible() && await p.locator("[data-clear-filters]").isVisible(), "the empty message lacks Change filters or Clear filters");
    await shot(p, "L11-empty");
    await p.click("[data-clear-filters]"); await settle();
    assert(await p.locator("#grid .event-card").count() > 0, "Clear filters did not bring the events back");
    assert(await p.evaluate(() => !document.querySelector("[data-active] .active-chip")), "a filter is still on after Clear filters");
    assert((await row()).n === start.n, "chips row changed after Clear filters");
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "sideways scroll");
    assert(!p.problems.length, p.problems.join("; "));
    await p.ctx.close();
  });

  await admin.call("PUT", "/api/admin/settings/banner", bannerBefore).catch(() => {});
  await browser.close();
  console.log(`\nlanding: ${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch(async (e) => { console.error(e.stack || String(e)); try { await browser?.close(); } catch {} process.exit(1); });
