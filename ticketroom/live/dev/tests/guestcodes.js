// VIP and guest codes, G1-G8:
//   G1  the organiser makes private single-use codes for a hidden VIP ticket;
//       the VIP ticket stays off the public event page
//   G2  without a code (or with a wrong one) the hidden ticket cannot be quoted or booked
//   G3  a guest code unlocks the ticket at R0; a plain discount code does not unlock anything
//   G4  booking with the code: free, no fees, and no more tickets than the code allows
//   G5  a used code is refused for anyone else; the organiser sees who used it
//   G6  the code discounts only its own ticket; other tickets in the order cost full price
//   G7  a disabled code is refused
//   G8  two people sending the same code at the same moment: only one gets the ticket
//
//   node tests/guestcodes.js <dir from serve.sh> [port]
const path = require("path");
const { execFileSync } = require("child_process");
const { Client, sql } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: guestcodes.js <dir from serve.sh> [port]"); process.exit(2); }
const BASE = `http://localhost:${process.argv[3] || 8787}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const LIB = path.join(__dirname, "money-lib.php");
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
const idem = () => `g-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
const guest = (n) => ({ fullName: `Guest Code ${n}`, email: `gc-${n}-${Date.now()}@example.test` });
const refused = async (p, code) => { try { await p; } catch (e) { if (!code || e.message.includes(code)) return e.message; throw e; } throw new Error(`expected a refusal${code ? ` (${code})` : ""}`); };

(async () => {
  // An event of its own: a copy of the seeded paid event with an on-sale ticket and a hidden VIP ticket.
  const mine = php(`$src = ${js(SEED.events.paid.id)};
    $e = row('SELECT * FROM events WHERE id = ?', [$src]); $id = uuid();
    $e['id'] = $id; $e['slug'] = 'guest-codes-' . strtolower(random_code(6)); $e['ref'] = new_ref('events'); $e['title'] = 'Guest Code Night';
    insert('events', $e);
    $tt = row('SELECT * FROM ticket_types WHERE event_id = ? ORDER BY sort_order LIMIT 1', [$src]);
    $ga = $tt; $ga['id'] = uuid(); $ga['event_id'] = $id; $ga['quantity_sold'] = 0; $ga['quantity_held'] = 0; $ga['price_cents'] = 20000; $ga['status'] = 'on_sale'; $ga['release_after'] = null; insert('ticket_types', $ga);
    $vip = $tt; $vip['id'] = uuid(); $vip['event_id'] = $id; $vip['name'] = 'VIP Guest'; $vip['quantity_sold'] = 0; $vip['quantity_held'] = 0; $vip['quantity_total'] = 20;
    $vip['price_cents'] = 50000; $vip['per_order_limit'] = 4; $vip['status'] = 'hidden'; $vip['release_after'] = null; $vip['sales_start_at'] = null; $vip['sales_end_at'] = null; insert('ticket_types', $vip);
    tm_out(['id' => $id, 'slug' => $e['slug'], 'ga' => $ga['id'], 'vip' => $vip['id']]);`);
  const { slug, ga, vip } = mine;
  const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const O = `/api/organiser/${SEED.organiser.orgId}/events/${mine.id}`;
  const anon = () => new Client(BASE, DATA);
  let codes = [];

  await test("G1 the organiser makes single-use codes for the hidden VIP ticket; it stays off the public page", async () => {
    const r = await org.call("POST", `${O}/promo-codes/guest`, { ticketTypeId: vip, count: 6, ticketsPerCode: 1, label: "Sponsors" }, 201);
    codes = r.codes;
    assert(codes.length === 6 && new Set(codes).size === 6, "six different codes");
    assert(codes.every((c) => /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/.test(c)), `code format: ${codes[0]}`);
    const ev = await anon().call("GET", `/api/public/events/${slug}`);
    assert(!ev.ticketTypes.some((t) => t.id === vip), "VIP must not be listed");
    assert(ev.ticketTypes.some((t) => t.id === ga), "GA is listed");
    const row = sql(DATA, "SELECT max_uses, max_uses_per_email, kind, value, tickets_per_use FROM promo_codes WHERE upper(code) = ?", [codes[0]])[0];
    assert(Number(row.max_uses) === 1 && Number(row.max_uses_per_email) === 1 && row.kind === "percent" && Number(row.value) === 100 && Number(row.tickets_per_use) === 1, js(row));
  });

  await test("G2 without a code, or with a wrong one, the hidden ticket cannot be quoted or booked", async () => {
    await refused(anon().call("POST", "/api/public/checkout/quote", { eventSlug: slug, items: [{ ticketTypeId: vip, quantity: 1 }] }), "ticket_type_unavailable");
    await refused(anon().call("POST", "/api/public/orders", { eventSlug: slug, items: [{ ticketTypeId: vip, quantity: 1 }], guest: guest("x"), idempotencyKey: idem() }), "ticket_type_unavailable");
    await refused(anon().call("POST", "/api/public/checkout/quote", { eventSlug: slug, items: [{ ticketTypeId: vip, quantity: 1 }], promoCode: "AAAA-BBBB-CCCC" }), "promo_invalid");
    await refused(anon().call("POST", `/api/public/events/${slug}/unlock`, { code: "AAAA-BBBB-CCCC" }), "promo_invalid");
  });

  await test("G3 a guest code unlocks the ticket at R0; a plain discount code unlocks nothing", async () => {
    const r = await anon().call("POST", `/api/public/events/${slug}/unlock`, { code: codes[0].toLowerCase() });
    assert(r.ticketType.id === vip && r.ticketType.price_cents === 0 && r.ticketType.fee_cents === 0 && r.ticketType.per_order_limit === 1, js(r.ticketType));
    assert(r.code === codes[0], "the code comes back as written by the organiser");
    await org.call("POST", `${O}/promo-codes`, { code: "TENOFF", kind: "percent", value: 10 }, 201);
    await refused(anon().call("POST", `/api/public/events/${slug}/unlock`, { code: "TENOFF" }), "promo_not_guest");
    // The plain code does not open the hidden ticket at checkout either.
    await refused(anon().call("POST", "/api/public/checkout/quote", { eventSlug: slug, items: [{ ticketTypeId: vip, quantity: 1 }], promoCode: "TENOFF" }), "ticket_type_unavailable");
  });

  let usedBy;
  await test("G4 booking with the code is free with no fees, and limited to the code's tickets", async () => {
    await refused(anon().call("POST", "/api/public/checkout/quote", { eventSlug: slug, items: [{ ticketTypeId: vip, quantity: 2 }], promoCode: codes[0] }), "limit_exceeded");
    const q = (await anon().call("POST", "/api/public/checkout/quote", { eventSlug: slug, items: [{ ticketTypeId: vip, quantity: 1 }], promoCode: codes[0] })).quote;
    assert(q.totalCents === 0 && q.feeCents === 0 && q.discountCents === 50000, js(q));
    const g = guest(1); usedBy = g.email;
    const res = await anon().call("POST", "/api/public/orders", { eventSlug: slug, items: [{ ticketTypeId: vip, quantity: 1 }], promoCode: codes[0], guest: g, idempotencyKey: idem() });
    assert(res.order.totalCents === 0 || res.order.total_cents === 0, js(res.order).slice(0, 300));
    const o = sql(DATA, "SELECT status, total_cents, fee_cents FROM orders WHERE reference = ?", [res.order.reference])[0];
    assert(o.status === "paid" && Number(o.total_cents) === 0 && Number(o.fee_cents) === 0, js(o));
  });

  await test("G5 a used code is refused for anyone else; the organiser sees who used it", async () => {
    await refused(anon().call("POST", `/api/public/events/${slug}/unlock`, { code: codes[0] }), "promo_invalid");
    await refused(anon().call("POST", "/api/public/orders", { eventSlug: slug, items: [{ ticketTypeId: vip, quantity: 1 }], promoCode: codes[0], guest: guest(2), idempotencyKey: idem() }), "promo_invalid");
    const d = await org.call("GET", O);
    const p = d.promoCodes.find((x) => x.code === codes[0]);
    assert(p && p.used_by === usedBy && p.ticket_type_name === "VIP Guest" && Number(p.used_count) === 1, js(p));
  });

  await test("G6 the code discounts only its own ticket; the other ticket costs full price with its fee", async () => {
    const q = (await anon().call("POST", "/api/public/checkout/quote", { eventSlug: slug, items: [{ ticketTypeId: vip, quantity: 1 }, { ticketTypeId: ga, quantity: 1 }], promoCode: codes[1] })).quote;
    assert(q.discountCents === 50000 && q.totalCents === 20000 + q.feeCents && q.feeCents > 0, js(q));
    const vipLine = q.lines.find((l) => l.ticketTypeId === vip);
    assert(vipLine.unitFeeCents === 0, "no fee on the free VIP ticket");
    await refused(anon().call("POST", "/api/public/checkout/quote", { eventSlug: slug, items: [{ ticketTypeId: ga, quantity: 1 }], promoCode: codes[1] }), "promo_wrong_ticket");
  });

  await test("G7 a disabled code is refused", async () => {
    const id = sql(DATA, "SELECT id FROM promo_codes WHERE upper(code) = ?", [codes[2]])[0].id;
    await org.call("PATCH", `${O}/promo-codes/${id}`, { active: false });
    await refused(anon().call("POST", `/api/public/events/${slug}/unlock`, { code: codes[2] }), "promo_invalid");
    await refused(anon().call("POST", "/api/public/orders", { eventSlug: slug, items: [{ ticketTypeId: vip, quantity: 1 }], promoCode: codes[2], guest: guest(3), idempotencyKey: idem() }), "promo_invalid");
  });

  await test("G8 two people sending the same code at once: only one gets the ticket", async () => {
    const send = (n) => anon().call("POST", "/api/public/orders", { eventSlug: slug, items: [{ ticketTypeId: vip, quantity: 1 }], promoCode: codes[3], guest: guest(`race${n}`), idempotencyKey: idem() }).then(() => "ok", (e) => e.message);
    const out = await Promise.all([send(1), send(2), send(3)]);
    assert(out.filter((x) => x === "ok").length === 1, js(out));
    const used = sql(DATA, "SELECT used_count FROM promo_codes WHERE upper(code) = ?", [codes[3]])[0];
    assert(Number(used.used_count) === 1, js(used));
    const held = sql(DATA, "SELECT quantity_sold + quantity_held AS n FROM ticket_types WHERE id = ?", [vip])[0];
    assert(Number(held.n) === 2, `VIP tickets out: ${js(held)}`);
  });

  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures) process.exit(1);
  console.log("All guest code tests passed.");
})().catch((e) => { console.error(e); process.exit(1); });
