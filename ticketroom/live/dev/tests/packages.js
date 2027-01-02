// Table and combo packages, and the event video, PK1-PK6:
//   PK1 organisers set up a table (10 people, each their own ticket, what's included, a minimum
//       spend) and a combo (buy 2 get 1 free: 3 people priced as 2); lists are tidied; own tickets
//       need more than one person; more than 12 lines is refused
//   PK2 the event video takes YouTube and Vimeo links in any common form and stores one form;
//       other sites are refused; blank removes it
//   PK3 buying a table and a combo gives one ticket per person, sharing the price and fee to the
//       cent; named guests get their tickets; stock counts purchases and capacity counts people
//   PK4 guests are capped by tickets: one ticket of a combo is the buyer's
//   PK5 the ticket page: per-person price, what's included, minimum spend, basket counts tickets;
//       the video plays from the privacy-friendly player only when tapped; pages may frame only
//       those players
//   PK6 own tickets cannot change once a ticket type has sold
//
//   node tests/packages.js <dir from serve.sh> [port]
const path = require("path");
const { execFileSync } = require("child_process");
const { Client, sql } = require("../lib");
const { chromium } = require("playwright");

const DIR = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: packages.js <dir from serve.sh> [port]"); process.exit(2); }
const BASE = `http://localhost:${process.argv[3] || 8787}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const LIB = path.join(__dirname, "money-lib.php");
const SHOTS = process.env.TR_SHOTS || "";
const ENV = { ...process.env, no_proxy: "localhost,127.0.0.1", NO_PROXY: "localhost,127.0.0.1" };
let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const js = (v) => JSON.stringify(v);
function php(code) {
  let out;
  try { out = execFileSync("php", ["-r", `require ${js(LIB)}; tm_boot(${js(DIR)}); ${code}`], { encoding: "utf8", env: ENV, stdio: ["ignore", "pipe", "pipe"] }); }
  catch (e) { throw new Error(`PHP failed: ${(e.stderr || "") + (e.stdout || "")}`.slice(0, 1200)); }
  const m = out.match(/@@TM@@(.*)\n?$/m);
  if (!m) throw new Error(`PHP gave no result: ${out.slice(0, 600)}`);
  return JSON.parse(m[1]);
}
const status = async (p) => { try { await p; return 200; } catch (e) { const m = String(e.message).match(/-> (\d{3})/); return m ? +m[1] : 0; } };
const one = (q, p = []) => sql(DATA, q, p)[0];
const idem = () => `pk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
async function pay(c, res) {
  const u = new URL(res.payment.redirectUrl, BASE);
  await c.call("POST", `/api/public/payments/${u.searchParams.get("p")}/sandbox`, { k: u.searchParams.get("k"), outcome: "paid" });
}

(async () => {
  // A draft copy of the seeded paid event, with no ticket types, so the other suites are untouched.
  const ev = php(`$e = row('SELECT * FROM events WHERE id = ?', [${js(SEED.events.paid.id)}]); $id = uuid();
    $e['id'] = $id; $e['slug'] = 'packages-' . strtolower(random_code(6)); $e['ref'] = new_ref('events'); $e['title'] = 'Packages Test Night';
    $e['status'] = 'draft'; $e['published_at'] = null; $e['capacity'] = 500; $e['attendee_names_required'] = 0; $e['race_next'] = null;
    insert('events', array_filter($e, fn($v) => $v !== null)); tm_out(['id' => $id, 'slug' => $e['slug']]);`);
  const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const O = `/api/organiser/${SEED.organiser.orgId}/events/${ev.id}`;
  let table, combo;

  await test("PK1 a table and a combo set up by the organiser; lists tidied; limits kept", async () => {
    table = (await org.call("POST", `${O}/ticket-types`, { name: "VIP on Sky | Table 22", kind: "table", admits: 10, ownTickets: true, priceCents: 200000, quantityTotal: 5,
      includes: "- 10 VIP tickets\n\u2022 A bottle of your choice\n\n  Your own waiter  \n* Private toilets", minSpendCents: 1500000 })).ticketType;
    assert(table.includes === "10 VIP tickets\nA bottle of your choice\nYour own waiter\nPrivate toilets", "includes " + js(table.includes));
    assert(Number(table.own_tickets) === 1 && Number(table.min_spend_cents) === 1500000 && Number(table.admits) === 10, js(table));
    combo = (await org.call("POST", `${O}/ticket-types`, { name: "General group special (buy 2 get 1 free)", kind: "group", admits: 3, ownTickets: true, priceCents: 160000, quantityTotal: 20 })).ticketType;
    assert(Number(combo.own_tickets) === 1 && combo.includes === null && combo.min_spend_cents === null, js(combo));
    const single = (await org.call("POST", `${O}/ticket-types`, { name: "General", kind: "general", admits: 1, ownTickets: true, priceCents: 80000, quantityTotal: 100, minSpendCents: 0 })).ticketType;
    assert(Number(single.own_tickets) === 0 && single.min_spend_cents === null, "one person cannot have own tickets " + js(single));
    const long = Array.from({ length: 13 }, (_, i) => `Item ${i + 1}`).join("\n");
    assert(await status(org.call("POST", `${O}/ticket-types`, { name: "Too much", priceCents: 10000, quantityTotal: 1, includes: long })) === 400, "13 lines accepted");
    // Changing a draft ticket: clearing the list and the minimum spend.
    const ed = (await org.call("PATCH", `${O}/ticket-types/${single.id}`, { includes: "Entry before 10pm", minSpendCents: 50000 })).ticketType;
    assert(ed.includes === "Entry before 10pm" && Number(ed.min_spend_cents) === 50000, js(ed));
    const cl = (await org.call("PATCH", `${O}/ticket-types/${single.id}`, { includes: "", minSpendCents: 0 })).ticketType;
    assert(cl.includes === null && cl.min_spend_cents === null, js(cl));
  });

  await test("PK2 event video: YouTube and Vimeo links in any form, one stored form; others refused; blank removes", async () => {
    const set = async (v) => (await org.call("PATCH", O, { videoUrl: v })).event?.video_url ?? one("SELECT video_url FROM events WHERE id = ?", [ev.id]).video_url;
    for (const [given, want] of [["youtu.be/dQw4w9WgXcQ", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"], ["https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=42s", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"],
      ["https://www.youtube.com/shorts/dQw4w9WgXcQ", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"], ["https://vimeo.com/123456789/abcdef1234", "https://vimeo.com/123456789/abcdef1234"],
      ["https://player.vimeo.com/video/123456789?h=abcdef1234", "https://vimeo.com/123456789/abcdef1234"]]) {
      await set(given);
      const got = one("SELECT video_url FROM events WHERE id = ?", [ev.id]).video_url;
      assert(got === want, `${given} stored as ${got}`);
    }
    for (const bad of ["https://evil.example/watch?v=dQw4w9WgXcQ", "javascript:alert(1)", "https://www.youtube.com/watch?v=short"]) {
      assert(await status(org.call("PATCH", O, { videoUrl: bad })) === 400, `${bad} accepted`);
    }
    await set("");
    assert(one("SELECT video_url FROM events WHERE id = ?", [ev.id]).video_url === null, "blank did not remove the video");
    await set("https://youtu.be/dQw4w9WgXcQ");
    php(`q("UPDATE events SET status = 'published', published_at = ? WHERE id = ?", [now_iso(), ${js(ev.id)}]); tm_out([]);`);
  });

  let ref;
  await test("PK3 one ticket per person, price and fee shared to the cent, guests named; stock counts purchases", async () => {
    const c = new Client(BASE, DATA);
    const r = await c.call("POST", "/api/public/orders", { eventSlug: ev.slug, items: [{ ticketTypeId: table.id, quantity: 1 }, { ticketTypeId: combo.id, quantity: 1 }],
      attendees: [{ ticketTypeId: combo.id, fullName: "Lerato Dlamini" }, { ticketTypeId: combo.id, fullName: "Sipho Nkosi" }],
      guest: { fullName: "Package Buyer", email: `pk-${Date.now()}@example.test` }, idempotencyKey: idem() });
    await pay(c, r);
    ref = r.order.reference;
    const ts = sql(DATA, "SELECT t.ticket_type_id, t.price_cents, t.fee_cents, t.holder_name FROM tickets t JOIN orders o ON o.id = t.order_id WHERE o.reference = ?", [ref]);
    const of = (id) => ts.filter((t) => t.ticket_type_id === id);
    assert(of(table.id).length === 10 && of(combo.id).length === 3, `tickets ${of(table.id).length} + ${of(combo.id).length}`);
    const sum = (a, k) => a.reduce((s, t) => s + Number(t[k]), 0);
    const items = sql(DATA, "SELECT ticket_type_id, unit_price_cents, unit_fee_cents FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.reference = ?", [ref]);
    for (const it of items) {
      const mine = of(it.ticket_type_id);
      assert(sum(mine, "price_cents") === Number(it.unit_price_cents) && sum(mine, "fee_cents") === Number(it.unit_fee_cents), `shares do not add up for ${it.ticket_type_id}: ${js(mine.map((t) => [t.price_cents, t.fee_cents]))}`);
    }
    assert(of(combo.id).map((t) => Number(t.price_cents)).sort().join(",") === "53333,53333,53334", js(of(combo.id).map((t) => t.price_cents)));
    const names = of(combo.id).map((t) => t.holder_name).sort();
    assert(names.join("|") === "Lerato Dlamini|Package Buyer|Sipho Nkosi", "holders " + names.join("|"));
    const tt = sql(DATA, "SELECT id, quantity_sold FROM ticket_types WHERE id IN (?, ?)", [table.id, combo.id]);
    assert(tt.every((t) => Number(t.quantity_sold) === 1), "stock " + js(tt));
    const view = await c.call("GET", `/api/public/orders/${ref}?k=${encodeURIComponent(r.accessKey)}`);
    assert(view.tickets.length === 13 && view.tickets.every((t) => Number(t.admits) === 1), "each ticket admits one person " + js(view.tickets.map((t) => t.admits)));
    const used = one("SELECT SUM((quantity_sold + quantity_held) * admits) AS n FROM ticket_types WHERE event_id = ?", [ev.id]);
    assert(Number(used.n) === 13, "capacity counts people " + js(used));
  });

  await test("PK4 guests capped: one ticket of a combo is the buyer's", async () => {
    const c = new Client(BASE, DATA);
    const code = await status(c.call("POST", "/api/public/orders", { eventSlug: ev.slug, items: [{ ticketTypeId: combo.id, quantity: 1 }],
      attendees: ["A One", "B Two", "C Three"].map((n) => ({ ticketTypeId: combo.id, fullName: n })), guest: { fullName: "Cap Buyer", email: `pk-cap-${Date.now()}@example.test` }, idempotencyKey: idem() }));
    assert(code === 400, "three guests for three tickets accepted: " + code);
  });

  await test("PK5 ticket page: per-person price, included list, minimum spend, basket counts tickets; video plays on tap only", async () => {
    const pub = await new Client(BASE, DATA).call("GET", `/api/public/events/${ev.slug}`);
    const t = (pub.ticketTypes || pub.event?.ticketTypes || []).find((x) => x.id === table.id);
    assert(t && t.includes && Number(t.min_spend_cents) === 1500000 && Number(t.own_tickets) === 1, "public ticket " + js(t));
    const browser = await chromium.launch(process.env.TR_CHROME ? { executablePath: process.env.TR_CHROME } : {});
    try {
      for (const scheme of ["light", "dark"]) {
        const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: scheme, deviceScaleFactor: SHOTS ? 2 : 1 });
        await ctx.addInitScript(() => { try { localStorage.setItem("tr_consent", JSON.stringify({ v: 1, at: new Date().toISOString(), functional: false, analytics: false })); } catch {} });
        const p = await ctx.newPage(); const errors = []; const framed = [];
        p.on("pageerror", (e) => errors.push(e.message));
        p.on("request", (q) => { if (/youtube|vimeo/.test(q.url())) framed.push(q.url()); });
        await p.goto(`${BASE}/events/${ev.slug}/tickets`);
        const card = p.locator(".tt-ticket", { hasText: "Table 22" });
        await card.waitFor({ timeout: 15000 });
        const txt = (await card.innerText()).replace(/\s+/g, " ");
        assert(/10 tickets, each with its own QR code · R200\.00 each/.test(txt), "table meta " + txt);
        assert(await card.locator(".tt-incl li").count() === 4, "included list");
        assert(/Minimum spend R15 000(\.00)? per table, paid at the event\. Not part of the ticket price\./.test(txt), "min spend " + txt);
        const cb = p.locator(".tt-ticket", { hasText: "group special" });
        assert(/3 tickets, each with its own QR code · R533\.33 each/.test((await cb.innerText()).replace(/\s+/g, " ")), "combo meta");
        if (scheme === "light" && SHOTS) { await card.evaluate((el) => el.scrollIntoView({ block: "center" })); await p.waitForTimeout(300); await card.screenshot({ path: path.join(SHOTS, "table-package.png") }); await cb.screenshot({ path: path.join(SHOTS, "combo-package.png") }); }
        const inc = cb.locator("[data-inc]");
        await inc.evaluate((el) => el.scrollIntoView({ block: "center" })); await p.waitForTimeout(300); await inc.click();
        await p.locator(".tix-bar").waitFor({ timeout: 5000 });
        assert(/Basket: 3 tickets/.test(await p.locator(".tix-bar").innerText()), "basket counts tickets: " + (await p.locator(".tix-bar").innerText()));
        // Video on the event page.
        await p.goto(`${BASE}/events/${ev.slug}`);
        const play = p.locator("[data-video-play]");
        await play.waitFor({ timeout: 15000 });
        await p.waitForTimeout(500);
        assert(framed.length === 0, "the player loaded before the tap: " + framed.join(" "));
        if (scheme === "light" && SHOTS) { await play.evaluate((el) => el.scrollIntoView({ block: "center" })); await p.waitForTimeout(300); await p.locator(".ev-video").screenshot({ path: path.join(SHOTS, "event-video.png") }); }
        await play.click();
        const src = await p.locator(".ev-video iframe").getAttribute("src");
        assert(/^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?/.test(src), "player " + src);
        assert(!errors.length, errors.join("; "));
        await ctx.close();
      }
    } finally { await browser.close(); }
    const res = await fetch(`${BASE}/events/${ev.slug}`);
    const csp = res.headers.get("content-security-policy") || "";
    assert(/frame-src[^;]*https:\/\/www\.youtube-nocookie\.com[^;]*https:\/\/player\.vimeo\.com/.test(csp) && !/frame-src[^;]*https:\/\/www\.youtube\.com/.test(csp), "csp " + csp);
  });

  await test("PK6 own tickets locked once sold", async () => {
    const code = await status(org.call("POST", `${O}/change-requests`, { reason: "Switch the combo to one QR code for the group.", ticketType: { id: combo.id, changes: { ownTickets: false } } }));
    assert(code === 409, "changed after sales: " + code);
  });

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
