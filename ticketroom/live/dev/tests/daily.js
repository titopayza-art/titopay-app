// Run clubs and tours or attractions on a daily calendar (lib/schedule.php,
// the event form in assets/organiser.js, the date picker in assets/site.js).
//
//   DY1  the organiser sets a calendar; dates and capacity follow it; bad calendars are refused
//   DY2  buyers see it: Run clubs filter, a short summary, and each session with places left
//   DY3  booking a session: places are counted per session, full sessions and closed days refused
//   DY4  a free ticket limit counts per session, so a member can book every week
//   DY5  tickets carry the session: account list, email, offline gate pack
//   DY6  the gate admits on the booked day only (live and offline rules)
//   DY7  a ticket handed back frees its place; a refused order holds nothing
//   DY8  calendar changes after bookings: booked sessions stay, no switch back to a one-off event
//   DY9  reminders go out per session, once each
//   DY10 in a browser: the organiser form and the buyer's calendar (phone and desktop)
//
//   node tests/daily.js <dir from serve.sh> [port]
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const { Client, sql } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = Number(process.argv[3] || 8787);
const BASE = `http://localhost:${PORT}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const SHOTS = process.env.TR_SHOTS || "";
const stamp = Date.now().toString(36);

let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const js = (v) => JSON.stringify(v);
const q = (query, params = []) => sql(DATA, query, params);
const one = (query, params = []) => q(query, params)[0];
const uuid = () => crypto.randomUUID();
const PRELUDE = `error_reporting(E_ALL); require $argv[1] . '/public_html/api/bootstrap.php'; tr_load(); tr_load_routes();`;
const php = (code, ...args) => execFileSync("php", ["-r", PRELUDE + code, DIR, ...args.map(String)], { encoding: "utf8" });
async function fails(p) { try { await p; return { status: 200, text: "" }; } catch (e) { const m = String(e.message).match(/-> (\d{3}) ?(.*)$/s); return { status: m ? +m[1] : 0, text: m ? m[2] : String(e.message) }; } }
async function guest() { const c = new Client(BASE, DATA); await c.refreshCsrf(); return c; }
const freshLimits = () => q(`DELETE FROM rate_limits`);
// South African dates, counted from today.
const saDay = (n = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg" }).format(new Date(Date.now() + n * 864e5));
const weekday = (day) => { const d = new Date(`${day}T12:00:00Z`).getUTCDay(); return d || 7; };
const saIso = (day, hm) => new Date(`${day}T${hm}:00+02:00`).toISOString().replace(/\.\d{3}Z$/, "Z");
const same = (a, b) => Date.parse(a) === Date.parse(b);

const orgId = SEED.organiser.orgId;
const OB = `/api/organiser/${orgId}`;
const made = [];
let org, cust;
const base = () => ({ category: "sport", venueName: "Zoo Lake", address: "Prince of Wales Drive, Parkview", city: "Johannesburg", province: "Gauteng", isFree: true,
  summary: "An easy 5 km loop, all paces welcome", capacity: 1 });
const create = async (extra) => { const ev = (await org.call("POST", `${OB}/events`, { ...base(), title: `Daily test ${stamp} ${crypto.randomBytes(2).toString("hex")}`, ...extra }, 201)).event; made.push(ev.id); return ev; };
// Published, with its one free ticket type set to plenty over all dates (direct writes, tests only).
function publish(ev, per = 4) {
  q("UPDATE events SET status = 'published', published_at = ? WHERE id = ?", [new Date().toISOString(), ev.id]);
  q("UPDATE ticket_types SET quantity_total = 5000, per_order_limit = ? WHERE event_id = ?", [per, ev.id]);
  return { ...ev, ttId: one("SELECT id FROM ticket_types WHERE event_id = ?", [ev.id]).id };
}
const order = (who, ev, visitAt, quantity = 1) => who.call("POST", "/api/public/orders", { eventSlug: ev.slug, items: [{ ticketTypeId: ev.ttId, quantity }], idempotencyKey: uuid(), ...(visitAt === undefined ? {} : { visitAt }) }, 201);
const slots = (id) => Object.fromEntries(q("SELECT slot, sold, held FROM event_slots WHERE event_id = ?", [id]).map((r) => [r.slot, [Number(r.sold), Number(r.held)]]));

async function main() {
  org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  cust = new Client(BASE, DATA); await cust.login(SEED.customer.email, SEED.customer.password, "customer");
  freshLimits();
  // A run club from tomorrow for 8 weeks, every day but one closed date, at 05:30 and 17:30.
  const from = saDay(1), until = saDay(56), closedDay = saDay(3);
  const runCal = { from, until, days: [1, 2, 3, 4, 5, 6, 7], times: ["17:30", "5:30"], minutes: 60, places: 3, closed: [closedDay] };
  let RC, AT;

  await test("DY1 the calendar sets the dates and capacity; bad calendars are refused", async () => {
    RC = await create({ format: "run_club", schedule: JSON.stringify(runCal) });
    const r = one("SELECT format, schedule_json, starts_at, ends_at, capacity, waitlist_enabled FROM events WHERE id = ?", [RC.id]);
    const s = JSON.parse(r.schedule_json);
    assert(r.format === "run_club" && js(s.times) === js(["05:30", "17:30"]) && s.closed[0] === closedDay && s.places === 3, "saved " + js(r));
    assert(same(r.starts_at, saIso(from, "05:30")) && same(r.ends_at, saIso(until, "18:30")), `dates ${r.starts_at} ${r.ends_at}`);
    assert(Number(r.capacity) === 3 * 2 * 55 && Number(r.waitlist_enabled) === 0, `capacity ${r.capacity} waitlist ${r.waitlist_enabled}`);
    // A tour that is open on weekends, any time from 09:00 to 16:00.
    AT = await create({ format: "attraction", category: "family", title: `Daily tour ${stamp}`, schedule: JSON.stringify({ from, until, days: [6, 7], times: [], opens: "09:00", closes: "16:00", places: 2, closed: [] }) });
    assert(one("SELECT format FROM events WHERE id = ?", [AT.id]).format === "attraction", "the tour was not saved");
    for (const [bad, re] of [[{ ...runCal, until: saDay(400) }, /12 months/], [{ ...runCal, days: [] }, /day of the week/], [{ ...runCal, times: ["25:00"] }, /not a time/],
      [{ ...runCal, places: 0 }, /Places per session/], [{ ...runCal, from: saDay(-3) }, /already passed/], [{ ...runCal, times: [], opens: "17:00", closes: "09:00" }, /Closing time/]]) {
      const f = await fails(org.call("POST", `${OB}/events`, { ...base(), title: `Daily bad ${stamp}`, format: "run_club", schedule: JSON.stringify(bad) }));
      assert(f.status === 400 && re.test(f.text), `${js(bad).slice(0, 80)} gave ${f.status} ${f.text.slice(0, 140)}`);
    }
    const f = await fails(org.call("POST", `${OB}/events`, { ...base(), title: `Daily none ${stamp}`, format: "attraction" }));
    assert(f.status === 400 && /days and times/.test(f.text), "no calendar was accepted " + f.status);
    // A one-off event is unchanged by all this.
    const one_off = await create({ format: "event", capacity: 80, startsAt: saIso(saDay(20), "18:00"), endsAt: saIso(saDay(20), "22:00") });
    const o = one("SELECT format, schedule_json, capacity FROM events WHERE id = ?", [one_off.id]);
    assert(o.format === "event" && !o.schedule_json && Number(o.capacity) === 80, "one-off " + js(o));
  });

  await test("DY2 buyers see the Run clubs filter, a summary and each session", async () => {
    RC = publish(RC, 4); AT = publish(AT, 4);
    const g = await guest();
    const list = (await g.call("GET", "/api/public/events?format=run_club")).events;
    assert(list.some((e) => e.id === RC.id) && !list.some((e) => e.id === AT.id), "run club filter " + js(list.map((e) => e.title)));
    const tours = (await g.call("GET", "/api/public/events?format=attraction")).events;
    assert(tours.some((e) => e.id === AT.id) && !tours.some((e) => e.id === RC.id), "attraction filter");
    const e = (await g.call("GET", `/api/public/events/${RC.slug}`)).event;
    assert(e.format === "run_club" && e.when_label === "Daily at 05:30, 17:30" && same(e.next_at, saIso(from, "05:30")) && !("schedule_json" in e), "detail " + js({ f: e.format, w: e.when_label, n: e.next_at }));
    const t = (await g.call("GET", `/api/public/events/${AT.slug}`)).event;
    assert(t.when_label === "Weekends, 09:00 to 16:00", "tour summary " + t.when_label);
    const s = await g.call("GET", `/api/public/events/${RC.slug}/sessions?from=${from}&days=7`);
    assert(s.timed === true && s.places === 3 && s.sessions.length === 12, `sessions ${s.sessions.length} (one closed day)`);
    assert(!s.sessions.some((x) => x.date === closedDay), "the closed day has sessions");
    assert(s.sessions.every((x) => x.left === 3 && x.open), "places left " + js(s.sessions[0]));
    const w = await g.call("GET", `/api/public/events/${AT.slug}/sessions?days=14`);
    assert(w.timed === false && w.sessions.length > 0 && w.sessions.every((x) => [6, 7].includes(weekday(x.date)) && x.time === null), "tour days " + js(w.sessions.slice(0, 2)));
    const n = await fails(g.call("GET", `/api/public/events/${SEED.events.free.slug}/sessions`));
    assert(n.status === 404, "a one-off event has a calendar " + n.status);
  });

  const slotA = `${from}T05:30`;
  await test("DY3 places are counted per session; full sessions and closed days are refused", async () => {
    const r = await order(cust, RC, slotA, 2);
    assert(r.order.visitAt === slotA && r.order.status === "paid", "order " + js({ v: r.order.visitAt, s: r.order.status }));
    assert(js(slots(RC.id)[slotA]) === js([2, 0]), "slot counts " + js(slots(RC.id)));
    const buyer2 = await guest();
    const f = await fails(buyer2.call("POST", "/api/public/orders", { eventSlug: RC.slug, items: [{ ticketTypeId: RC.ttId, quantity: 2 }], idempotencyKey: uuid(), visitAt: slotA, guest: { fullName: "Lerato Mokoena", email: `dy3+${stamp}@example.test` } }));
    assert(f.status === 409 && /Only 1 place left/.test(f.text), "overbooked " + f.status + " " + f.text.slice(0, 120));
    await buyer2.call("POST", "/api/public/orders", { eventSlug: RC.slug, items: [{ ticketTypeId: RC.ttId, quantity: 1 }], idempotencyKey: uuid(), visitAt: slotA, guest: { fullName: "Lerato Mokoena", email: `dy3+${stamp}@example.test` } }, 201);
    const s = await (await guest()).call("GET", `/api/public/events/${RC.slug}/sessions?from=${from}&days=1`);
    const a = s.sessions.find((x) => x.slot === slotA);
    assert(a.left === 0 && a.open === false, "a full session shows open " + js(a));
    const full = await fails(order(cust, RC, slotA, 1));
    assert(full.status === 409 && /session is full/.test(full.text), "full " + full.status + " " + full.text.slice(0, 100));
    for (const [v, re] of [[`${closedDay}T05:30`, /not open/], [`${from}T06:00`, /not open/], [`${saDay(70)}T05:30`, /not open/], [`${saDay(-1)}T05:30`, /not open|started/]]) {
      const x = await fails(order(cust, RC, v, 1));
      assert(x.status === 409 && re.test(x.text), `${v} gave ${x.status} ${x.text.slice(0, 100)}`);
    }
    const none = await fails(order(cust, RC, undefined, 1));
    assert(none.status === 400 && /Choose a date/.test(none.text), "no date " + none.status + " " + none.text.slice(0, 100));
    const bad = await fails(order(cust, RC, "next tuesday", 1));
    assert(bad.status === 422 || bad.status === 400, "a malformed date was accepted " + bad.status);
    // Counts stay right after all the refusals: nothing left held.
    assert(js(slots(RC.id)[slotA]) === js([3, 0]), "after refusals " + js(slots(RC.id)[slotA]));
  });

  await test("DY4 the free ticket limit counts per session", async () => {
    // Two free tickets per person: every week can be booked, but not more than two in one session.
    q("UPDATE ticket_types SET per_order_limit = 2 WHERE id = ?", [RC.ttId]);
    const w1 = `${saDay(8)}T17:30`, w2 = `${saDay(15)}T17:30`, w3 = `${saDay(22)}T17:30`;
    for (const w of [w1, w2, w3]) await order(cust, RC, w, 2);
    const f = await fails(order(cust, RC, w1, 1));
    assert(f.status === 409 && /limited to 2/.test(f.text) && /already have 2/.test(f.text), "per-session limit " + f.status + " " + f.text.slice(0, 120));
    const n = Number(one("SELECT count(*) AS n FROM tickets WHERE event_id = ? AND owner_user_id = (SELECT id FROM users WHERE lower(email) = lower(?))", [RC.id, SEED.customer.email]).n);
    assert(n === 8, `the customer has ${n} tickets over four sessions, expected 8`);
    q("UPDATE ticket_types SET per_order_limit = 4 WHERE id = ?", [RC.ttId]);
  });

  await test("DY5 tickets carry their session: account, email, offline pack", async () => {
    const mine = (await cust.call("GET", "/api/me/tickets")).tickets.filter((t) => t.event_id === RC.id);
    const a = mine.find((t) => t.visit_at === slotA);
    assert(a && same(a.starts_at, saIso(from, "05:30")) && same(a.ends_at, saIso(from, "06:30")), "account ticket " + js(a && { s: a.starts_at, e: a.ends_at }));
    const row = one("SELECT visit_at, visit_starts_at, visit_ends_at FROM tickets WHERE id = ?", [a.id]);
    assert(row.visit_at === slotA && same(row.visit_starts_at, saIso(from, "05:30")), "ticket row " + js(row));
    const page = (await cust.call("GET", `/api/public/orders/${encodeURIComponent(one("SELECT reference FROM orders WHERE id = (SELECT order_id FROM tickets WHERE id = ?)", [a.id]).reference)}`)).order;
    assert(page.event.visitAt === slotA && /, 05:30$/.test(page.event.visitLabel) && same(page.event.startsAt, saIso(from, "05:30")), "order page " + js(page.event));
    const bodies = q("SELECT body FROM message_outbox WHERE lower(to_address) = lower(?) AND body LIKE ?", [SEED.customer.email, `%${RC.title}%`]).map((m) => m.body);
    const label = new Date(`${from}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).replace(/,/g, "");
    assert(bodies.some((b) => b.includes(`${label}, 05:30`)), `no confirmation email gives "${label}, 05:30": ` + (bodies[0] || "none").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 300));
    const pack = await org.call("GET", `/api/staff/events/${RC.id}/offline-pack`);
    assert(pack.tickets.length >= 9 && pack.tickets.every((t) => typeof t[8] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t[8])), "pack " + js(pack.tickets.slice(0, 1)));
  });

  await test("DY6 the gate admits on the booked day only", async () => {
    const t = one("SELECT code FROM tickets WHERE event_id = ? AND visit_at = ? ORDER BY created_at LIMIT 1", [RC.id, slotA]);
    const staffId = one("SELECT id FROM users WHERE lower(email) = lower(?)", [SEED.organiser.email]).id;
    const scan = (at) => JSON.parse(php("echo json_encode(admit(['id' => $argv[2]], ['eventId' => $argv[3], 'payload' => $argv[4], 'at' => $argv[5]]));", staffId, RC.id, t.code, at));
    const wrong = scan(saIso(saDay(2), "05:20"));
    assert(wrong.outcome === "wrong_day" && /not valid today/.test(wrong.message), "another day " + js(wrong));
    const ok = scan(saIso(from, "05:20"));
    assert(ok.outcome === "admitted", "the booked day " + js(ok));
    const again = scan(saIso(from, "05:25"));
    assert(again.outcome === "already_used", "scanned twice " + js(again));
    const logged = one("SELECT outcome, reason FROM admission_log WHERE event_id = ? AND reason = 'wrong_day'", [RC.id]);
    assert(logged && logged.outcome === "invalid", "log " + js(logged));
  });

  await test("DY7 a ticket handed back frees its place; a refused order holds nothing", async () => {
    const tour = (await (await guest()).call("GET", `/api/public/events/${AT.slug}/sessions?days=14`)).sessions[0].slot;
    const r = await order(cust, AT, tour, 2);
    assert(r.order.visitAt === tour && /^\d{4}-\d{2}-\d{2}$/.test(tour), "a day ticket " + tour);
    assert(js(slots(AT.id)[tour]) === js([2, 0]), "tour slot " + js(slots(AT.id)));
    const t = one("SELECT t.id FROM tickets t JOIN orders o ON o.id = t.order_id WHERE o.reference = ? LIMIT 1", [r.order.reference]);
    await cust.call("POST", `/api/me/tickets/${t.id}/release`, {});
    assert(js(slots(AT.id)[tour]) === js([1, 0]), "after handing one back " + js(slots(AT.id)[tour]));
    // A paid ticket type with card payments off: the order is refused and the place is not held.
    const paidTt = uuid();
    const tt = one("SELECT * FROM ticket_types WHERE id = ?", [AT.ttId]);
    q("UPDATE events SET is_free = 0 WHERE id = ?", [AT.id]);
    q(`INSERT INTO ticket_types (${Object.keys(tt).map((c) => `"${c}"`).join(",")}) VALUES (${Object.keys(tt).map(() => "?").join(",")})`, Object.values({ ...tt, id: paidTt, name: "Guided tour", price_cents: 15000, quantity_sold: 0, quantity_held: 0 }));
    const paid = await fails(cust.call("POST", "/api/public/orders", { eventSlug: AT.slug, items: [{ ticketTypeId: paidTt, quantity: 1 }], idempotencyKey: uuid(), visitAt: tour }));
    if (paid.status === 201 || paid.status === 200) {
      // Payments are set up on this site: the place is held until the order is paid or let go.
      const o = one("SELECT id FROM orders WHERE event_id = ? AND status = 'pending_payment' ORDER BY created_at DESC", [AT.id]);
      assert(js(slots(AT.id)[tour]) === js([1, 1]), "held " + js(slots(AT.id)[tour]));
      php("expire_order($argv[2]);", o.id);
    } else assert(paid.status === 503 || paid.status === 409, "paid order " + paid.status + " " + paid.text.slice(0, 100));
    assert(js(slots(AT.id)[tour]) === js([1, 0]), "after the paid order " + js(slots(AT.id)[tour]));
  });

  await test("DY8 calendar changes after bookings keep booked sessions", async () => {
    const change = (changes) => org.call("POST", `${OB}/events/${RC.id}/change-requests`, { reason: "Changing the run club calendar", eventChanges: changes });
    let f = await fails(change({ format: "run_club", schedule: JSON.stringify({ ...runCal, times: ["06:00"] }) }));
    assert(f.status === 409 && /People are booked/.test(f.text), "removed a booked time " + f.status + " " + f.text.slice(0, 120));
    f = await fails(change({ format: "run_club", schedule: JSON.stringify({ ...runCal, places: 2 }) }));
    assert(f.status === 409 && /more than 2 places/.test(f.text), "places below bookings " + f.status + " " + f.text.slice(0, 120));
    f = await fails(change({ format: "event", startsAt: saIso(saDay(9), "05:30"), endsAt: saIso(saDay(9), "07:00"), capacity: 50 }));
    assert(f.status === 409 && /cannot switch/.test(f.text), "switched to a one-off " + f.status + " " + f.text.slice(0, 120));
    // Adding a closed day nobody booked, and more places: allowed (goes to review on a live listing).
    const ok = await change({ format: "run_club", schedule: JSON.stringify({ ...runCal, places: 5, closed: [closedDay, saDay(30)] }) });
    assert(ok.changeRequest && ok.changeRequest.status === "pending", "the change was not accepted " + js(ok).slice(0, 200));
    // A draft without bookings changes freely, straight away.
    const D = await create({ format: "run_club", schedule: JSON.stringify(runCal) });
    await org.call("PATCH", `${OB}/events/${D.id}`, { format: "run_club", schedule: JSON.stringify({ ...runCal, days: [2, 4], times: ["18:00"] }) });
    const d = one("SELECT schedule_json, starts_at FROM events WHERE id = ?", [D.id]);
    assert(JSON.parse(d.schedule_json).days.join() === "2,4", "draft change " + d.schedule_json);
    await org.call("PATCH", `${OB}/events/${D.id}`, { format: "event", startsAt: saIso(saDay(12), "18:00"), endsAt: saIso(saDay(12), "20:00"), capacity: 40 });
    const back = one("SELECT format, schedule_json, capacity FROM events WHERE id = ?", [D.id]);
    assert(back.format === "event" && !back.schedule_json && Number(back.capacity) === 40, "back to a one-off " + js(back));
  });

  await test("DY9 reminders go out per session, once each", async () => {
    const soon = `${saDay(1)}T17:30`;
    q("UPDATE tickets SET visit_starts_at = ? WHERE event_id = ? AND visit_at = ?", [new Date(Date.now() + 20 * 36e5).toISOString().replace(/\.\d{3}Z$/, "Z"), RC.id, slotA]);
    const before = Number(one("SELECT count(*) AS n FROM notification_log WHERE key LIKE ?", [`reminder:day:${RC.id}:%`]).n);
    php("send_reminders();");
    php("send_reminders();");
    const keys = q("SELECT key FROM notification_log WHERE key LIKE ?", [`reminder:day:${RC.id}:%`]).map((r) => r.key);
    assert(keys.length - before >= 1 && keys.every((k) => k.endsWith(`:${slotA}`)) && new Set(keys).size === keys.length, "reminders " + js(keys) + " " + soon);
  });

  await test("DY10 in a browser: the organiser form and the buyer's calendar", async () => {
    let chromium; try { ({ chromium } = require("playwright")); } catch { throw new Error("playwright is not installed"); }
    const browser = await chromium.launch({ executablePath: CHROME });
    async function open(who, url, opts = {}) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1, ...opts });
      await ctx.addInitScript(() => { try { localStorage.setItem("tr_consent", JSON.stringify({ v: 1, at: new Date().toISOString(), functional: false, analytics: false })); } catch {} });
      if (who) await ctx.addCookies(Object.entries(who.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      await ctx.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
      const page = await ctx.newPage();
      page.errors = [];
      page.on("pageerror", (e) => page.errors.push(e.message));
      page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
      await page.goto(BASE + url);
      return page;
    }
    const noSideways = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    try {
      freshLimits();
      // Organiser: choosing Run club swaps the date boxes for the calendar.
      const o = await open(org, "/organisers#/events/new");
      await o.waitForSelector("input[name=format][value=run_club]", { timeout: 15000 });
      assert(await o.locator("[data-sched]").isHidden(), "the calendar shows for a one-off event");
      await o.check("input[name=format][value=run_club]");
      assert(await o.locator("[data-sched]").isVisible() && await o.locator("#startsAt").isHidden(), "the calendar did not replace the dates");
      await o.fill("#title", `Daily browser ${stamp}`);
      await o.fill("#venueName", "Delta Park");
      await o.fill("#city", "Johannesburg");
      await o.fill("#sc-from", from);
      await o.fill("#sc-until", saDay(30));
      await o.fill("#sc-times", "06:00, 18:00");
      await o.fill("#sc-places", "25");
      await o.waitForFunction(() => /sessions?, [\d\s ,]+ places in all/.test(document.querySelector("[data-sc-sum]")?.textContent || ""), null, { timeout: 5000 });
      if (SHOTS) await o.locator("[data-sched]").screenshot({ path: path.join(SHOTS, "daily-organiser-calendar.png") });
      await o.click("#evf button[type=submit], #evf .btn-primary >> nth=-1");
      await o.waitForFunction(() => /\/tickets$/.test(location.hash) || document.querySelector("dialog[open]"), null, { timeout: 15000 });
      const saved = one("SELECT id, format, capacity FROM events WHERE title = ?", [`Daily browser ${stamp}`]);
      assert(saved && saved.format === "run_club" && Number(saved.capacity) === 25 * 2 * 30, "saved from the form " + js(saved));
      made.push(saved.id);
      assert(o.errors.length === 0, "organiser errors: " + o.errors.join(" | "));

      // The organiser's overview lists bookings for each session coming up.
      await o.goto(`${BASE}/organisers#/events/${RC.id}`);
      await o.waitForSelector("[data-days] table", { timeout: 15000 });
      const days = await o.locator("[data-days]").innerText();
      assert(/Bookings by day/i.test(days) && /05:30/.test(days) && /places left/i.test(days), "bookings card " + days.replace(/\s+/g, " ").slice(0, 200));
      assert(o.errors.length === 0, "overview errors: " + o.errors.join(" | "));

      // Buyer on a phone: pick a day and a time, then add a ticket.
      for (const [w, h] of [[390, 844], [1280, 900]]) {
        const g = await open(null, `/events/${RC.slug}/tickets`, { viewport: { width: w, height: h } });
        await g.waitForSelector(".cal-day.is-open", { timeout: 15000 });
        assert(await g.locator("[data-continue]").isDisabled(), "Continue works before a date is chosen");
        const day = saDay(2);
        await g.click(`[data-day="${day}"]`);
        await g.waitForSelector("[data-slot]", { timeout: 5000 });
        await g.click(`[data-slot="${day}T17:30"]`);
        await g.click(`[data-inc="${RC.ttId}"]`);
        await g.waitForFunction(() => !document.querySelector("[data-continue]").disabled, null, { timeout: 5000 });
        const line = await g.locator("[data-visit-line]").innerText();
        assert(/17:30/.test(line), "the cart does not show the session: " + line);
        assert(await noSideways(g), `the ticket page scrolls sideways at ${w}`);
        if (SHOTS) await g.screenshot({ path: path.join(SHOTS, `daily-buyer-${w}.png`), fullPage: false });
        assert(g.errors.length === 0, `buyer errors at ${w}: ` + g.errors.join(" | "));
      }
      // Event page and the Run clubs chip on the home page.
      const p = await open(null, `/events/${RC.slug}`, { viewport: { width: 390, height: 844 } });
      await p.waitForSelector(".event-facts", { timeout: 15000 });
      const facts = await p.locator(".event-facts").innerText();
      assert(/Daily at 05:30, 17:30/.test(facts) && /Book any open day until/.test(facts), "event facts " + facts.slice(0, 160));
      const h = await open(null, "/", { viewport: { width: 390, height: 844 } });
      await h.waitForSelector("[data-format=run_club]", { timeout: 15000 });
      await h.click("[data-format=run_club]");
      await h.waitForFunction((t) => [...document.querySelectorAll("#grid .event-card h3")].some((x) => x.textContent === t), RC.title, { timeout: 15000 });
      assert(h.errors.length === 0 && p.errors.length === 0, "page errors: " + [...h.errors, ...p.errors].join(" | "));
    } finally { await browser.close(); }
  });

  for (const id of made) try { q("UPDATE events SET status = 'draft', published_at = NULL WHERE id = ?", [id]); } catch {}
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); for (const id of made) try { q("UPDATE events SET status = 'draft', published_at = NULL WHERE id = ?", [id]); } catch {} process.exit(1); });
