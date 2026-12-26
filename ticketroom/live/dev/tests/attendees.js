// Who's coming, A1-A6: names (and emails) for the other tickets in an order.
//   A1  a buyer names two guests: each ticket carries its own name, the buyer
//       keeps one, and a guest with an email is sent their ticket to accept
//   A2  wrong lists are refused: an email with no name, a guest for every
//       ticket (one is the buyer's), a ticket type not in the order
//   A3  the buyer's own email as a guest's is ignored: no transfer to themselves
//   A4  "names required": the event says so, an order without the names is
//       refused, and one with them goes through
//   A5  with transfers switched off, names still go on the tickets but nothing is sent
//   A6  the organiser can switch "names required" on from the event form's API
//
//   node tests/attendees.js <dir from serve.sh> [port]
const path = require("path");
const { execFileSync } = require("child_process");
const { Client, sql } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: attendees.js <dir from serve.sh> [port]"); process.exit(2); }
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
const idem = () => `a-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
const stamp = Date.now();
const buyer = (n) => ({ fullName: `Group Buyer ${n}`, email: `att-buyer-${n}-${stamp}@example.test` });
const refused = async (p, text) => { try { await p; } catch (e) { if (!text || e.message.includes(text)) return e.message; throw e; } throw new Error(`expected a refusal${text ? ` (${text})` : ""}`); };

(async () => {
  // An event of its own: a copy of the seeded free event with two free ticket types.
  const mine = php(`$src = ${js(SEED.events.free.id)};
    $e = row('SELECT * FROM events WHERE id = ?', [$src]); $id = uuid();
    $e['id'] = $id; $e['slug'] = 'whos-coming-' . strtolower(random_code(6)); $e['ref'] = new_ref('events'); $e['title'] = 'Who Is Coming Night'; $e['transfers_enabled'] = 1; $e['attendee_names_required'] = 0;
    insert('events', $e);
    $tt = row('SELECT * FROM ticket_types WHERE event_id = ? ORDER BY sort_order LIMIT 1', [$src]);
    $a = $tt; $a['id'] = uuid(); $a['event_id'] = $id; $a['name'] = 'General'; $a['quantity_sold'] = 0; $a['quantity_held'] = 0; $a['quantity_total'] = 100; $a['per_order_limit'] = 6; $a['status'] = 'on_sale'; $a['release_after'] = null; $a['sales_start_at'] = null; $a['sales_end_at'] = null; insert('ticket_types', $a);
    $b = $a; $b['id'] = uuid(); $b['name'] = 'Balcony'; insert('ticket_types', $b);
    tm_out(['id' => $id, 'slug' => $e['slug'], 'ga' => $a['id'], 'bal' => $b['id']]);`);
  const { slug, ga, bal } = mine;
  const order = (g, items, attendees) => new Client(BASE, DATA).call("POST", "/api/public/orders", { eventSlug: slug, items, attendees, guest: g, idempotencyKey: idem() });
  const tickets = (ref) => sql(DATA, "SELECT t.id, t.holder_name, t.ticket_type_id FROM tickets t JOIN orders o ON o.id = t.order_id WHERE o.reference = ? ORDER BY t.holder_name", [ref]);
  const transfers = (ref) => sql(DATA, "SELECT tr.to_email, tr.status FROM ticket_transfers tr JOIN tickets t ON t.id = tr.ticket_id JOIN orders o ON o.id = t.order_id WHERE o.reference = ?", [ref]);

  await test("A1 two guests named: each ticket has its own name, the buyer keeps one, the emailed guest is sent theirs", async () => {
    const g = buyer(1), friend = `att-friend-${stamp}@example.test`;
    const r = await order(g, [{ ticketTypeId: ga, quantity: 3 }], [{ ticketTypeId: ga, fullName: "Lerato  Mokoena" }, { ticketTypeId: ga, fullName: "Sipho Dlamini", email: friend.toUpperCase() }]);
    const t = tickets(r.order.reference);
    assert(t.length === 3, `3 tickets, got ${t.length}`);
    const names = t.map((x) => x.holder_name).sort();
    assert(js(names) === js(["Group Buyer 1", "Lerato Mokoena", "Sipho Dlamini"].sort()), js(names));
    const tr = transfers(r.order.reference);
    assert(tr.length === 1 && tr[0].to_email === friend && tr[0].status === "pending", js(tr));
    const mail = sql(DATA, "SELECT count(*) AS n FROM message_outbox WHERE lower(to_address) = ?", [friend])[0];
    assert(Number(mail.n) >= 1, "the friend is emailed");
    const sent = sql(DATA, "SELECT t.holder_name FROM ticket_transfers tr JOIN tickets t ON t.id = tr.ticket_id WHERE tr.to_email = ?", [friend])[0];
    assert(sent.holder_name === "Sipho Dlamini", "the ticket sent on is the one with the friend's name");
  });

  await test("A2 wrong guest lists are refused", async () => {
    await refused(order(buyer(2), [{ ticketTypeId: ga, quantity: 2 }], [{ ticketTypeId: ga, email: "nobody@example.test" }]), "name");
    await refused(order(buyer(3), [{ ticketTypeId: ga, quantity: 2 }], [{ ticketTypeId: ga, fullName: "One Person" }, { ticketTypeId: ga, fullName: "Two Person" }]), "One ticket is yours");
    await refused(order(buyer(4), [{ ticketTypeId: ga, quantity: 2 }], [{ ticketTypeId: bal, fullName: "Wrong Type" }]), "not in this order");
  });

  await test("A3 the buyer's own email as a guest's sends nothing", async () => {
    const g = buyer(5);
    const r = await order(g, [{ ticketTypeId: ga, quantity: 1 }, { ticketTypeId: bal, quantity: 1 }], [{ ticketTypeId: bal, fullName: "Same Person", email: g.email }]);
    assert(transfers(r.order.reference).length === 0, "no transfer");
    const t = tickets(r.order.reference);
    assert(t.find((x) => x.ticket_type_id === bal).holder_name === "Same Person" && t.find((x) => x.ticket_type_id === ga).holder_name === "Group Buyer 5", js(t));
  });

  await test("A4 names required: the event says so, an order without names is refused, one with them goes through", async () => {
    sql(DATA, "UPDATE events SET attendee_names_required = 1 WHERE id = ?", [mine.id]);
    const ev = await new Client(BASE, DATA).call("GET", `/api/public/events/${slug}`);
    assert(ev.event.attendee_names_required === true, `public flag: ${ev.event.attendee_names_required}`);
    await refused(order(buyer(6), [{ ticketTypeId: ga, quantity: 3 }], [{ ticketTypeId: ga, fullName: "Only One" }]), "name of everyone");
    const r = await order(buyer(7), [{ ticketTypeId: ga, quantity: 2 }], [{ ticketTypeId: ga, fullName: "Second Guest" }]);
    assert(tickets(r.order.reference).length === 2, "booked");
    await order(buyer(8), [{ ticketTypeId: ga, quantity: 1 }], []);
    sql(DATA, "UPDATE events SET attendee_names_required = 0 WHERE id = ?", [mine.id]);
  });

  await test("A5 transfers off: names go on the tickets, nothing is sent", async () => {
    sql(DATA, "UPDATE events SET transfers_enabled = 0 WHERE id = ?", [mine.id]);
    const r = await order(buyer(9), [{ ticketTypeId: ga, quantity: 2 }], [{ ticketTypeId: ga, fullName: "No Send", email: `att-nosend-${stamp}@example.test` }]);
    assert(transfers(r.order.reference).length === 0, "no transfer");
    assert(tickets(r.order.reference).some((x) => x.holder_name === "No Send"), "name kept");
    sql(DATA, "UPDATE events SET transfers_enabled = 1 WHERE id = ?", [mine.id]);
  });

  await test("A6 the organiser switches names required on and off", async () => {
    const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
    const O = `/api/organiser/${SEED.organiser.orgId}/events/${mine.id}`;
    const before = sql(DATA, "SELECT status FROM events WHERE id = ?", [mine.id])[0].status;
    try {
      sql(DATA, "UPDATE events SET status = 'draft' WHERE id = ?", [mine.id]);
      await org.call("PATCH", O, { attendeeNamesRequired: true });
      assert(Number(sql(DATA, "SELECT attendee_names_required AS v FROM events WHERE id = ?", [mine.id])[0].v) === 1, "saved on");
      await org.call("PATCH", O, { attendeeNamesRequired: false });
      assert(Number(sql(DATA, "SELECT attendee_names_required AS v FROM events WHERE id = ?", [mine.id])[0].v) === 0, "saved off");
    } finally { sql(DATA, "UPDATE events SET status = ? WHERE id = ?", [before, mine.id]); }
  });

  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures) process.exit(1);
  console.log("All attendee tests passed.");
})().catch((e) => { console.error(e); process.exit(1); });
