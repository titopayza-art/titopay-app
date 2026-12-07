// Organiser reports and the 5-day sales update, R1-R7:
//   R1  every event report downloads as a spreadsheet (CSV) with the right
//       columns and this event's data; test orders left out
//   R2  a cell that would run as a formula in Excel is made safe
//   R3  only the organiser's team can download; an unknown report is not found
//   R4  the all-events report lists the organiser's events
//   R5  5 days after publishing, the owner gets one sales update with sold,
//       left, the pace to sell out and advice; never twice for the same 5 days
//   R6  the email reads cleanly: bullets, a button, the poster advice when
//       there is no poster, no raw template text
//   R7  the owner can switch the updates off; then none are sent
//
//   node tests/reports.js <dir from serve.sh> [port]
const path = require("path");
const { execFileSync } = require("child_process");
const { Client, sql } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: reports.js <dir from serve.sh> [port]"); process.exit(2); }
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
const idem = () => `r-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
const stamp = Date.now();
async function download(c, url) {
  const res = await fetch(BASE + url, { headers: { cookie: c.cookieHeader(), origin: BASE } });
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, type: res.headers.get("content-type") || "", disp: res.headers.get("content-disposition") || "", bom: buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf, text: buf.slice(buf[0] === 0xef ? 3 : 0).toString("utf8") };
}

(async () => {
  const mine = php(`$src = ${js(SEED.events.free.id)};
    $e = row('SELECT * FROM events WHERE id = ?', [$src]); $id = uuid();
    $e['id'] = $id; $e['slug'] = 'report-night-' . strtolower(random_code(6)); $e['ref'] = new_ref('events'); $e['title'] = 'Report Night';
    $e['status'] = 'published'; $e['starts_at'] = iso_in(30 * 86400); $e['ends_at'] = iso_in(30 * 86400 + 6 * 3600); $e['published_at'] = iso_in(-6 * 86400); $e['image_upload_id'] = null; $e['description'] = 'Short.';
    insert('events', $e);
    $tt = row('SELECT * FROM ticket_types WHERE event_id = ? ORDER BY sort_order LIMIT 1', [$src]);
    $a = $tt; $a['id'] = uuid(); $a['event_id'] = $id; $a['name'] = 'Report General'; $a['quantity_sold'] = 0; $a['quantity_held'] = 0; $a['quantity_total'] = 50; $a['per_order_limit'] = 6; $a['status'] = 'on_sale'; $a['release_after'] = null; $a['sales_start_at'] = null; $a['sales_end_at'] = null; insert('ticket_types', $a);
    tm_out(['id' => $id, 'slug' => $e['slug'], 'ga' => $a['id']]);`);
  const refs = [];
  for (let i = 0; i < 2; i++) {
    const r = await new Client(BASE, DATA).call("POST", "/api/public/orders", { eventSlug: mine.slug, items: [{ ticketTypeId: mine.ga, quantity: 2 }], guest: { fullName: `Report Buyer ${i}`, email: `rep-${i}-${stamp}@example.test` }, idempotencyKey: idem() });
    refs.push(r.order.reference);
  }
  // One test order: must not appear.
  sql(DATA, "UPDATE orders SET test = 1 WHERE reference = ?", [refs[1]]);
  sql(DATA, "UPDATE tickets SET test = 1 WHERE order_id = (SELECT id FROM orders WHERE reference = ?)", [refs[1]]);
  const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const O = `/api/organiser/${SEED.organiser.orgId}`;
  const E = `${O}/events/${mine.id}/reports`;

  await test("R1 every event report downloads as CSV with this event's data, test orders left out", async () => {
    const want = { sales: "Ticket type", daily: "Date", orders: "Order", checkins: "Ticket code", marketing: "Kind" };
    for (const [k, first] of Object.entries(want)) {
      const r = await download(org, `${E}/${k}.csv`);
      assert(r.status === 200 && /text\/csv/.test(r.type) && /attachment; filename="report-night-/.test(r.disp), `${k}: ${r.status} ${r.type} ${r.disp}`);
      assert(r.bom && r.text.startsWith(`"${first}"`), `${k} header: ${r.text.slice(0, 40)}`);
    }
    const orders = (await download(org, `${E}/orders.csv`)).text;
    assert(!orders.includes(refs[1]) || orders.split(refs[1])[1].split("\r\n")[0].includes("\"Yes\""), "the test order is marked or left out");
    assert(orders.includes(refs[0]), "the real order is there");
    const sales = (await download(org, `${E}/sales.csv`)).text.split("\r\n");
    const row = sales.find((l) => l.includes("Report General"));
    assert(row && row.split(",")[4] === '"2"', `2 real tickets issued: ${row}`);
    const checkins = (await download(org, `${E}/checkins.csv`)).text.trim().split("\r\n");
    assert(checkins.length === 3, `2 tickets + header, got ${checkins.length}`);
  });

  await test("R2 a cell that would run as a formula is made safe", async () => {
    const r = php(`tm_out(rep_csv(['A'], [['=HYPERLINK("x")'], ['@SUM(1)'], ['Plain']]));`);
    assert(r.includes(`"'=HYPERLINK(""x"")"`) && r.includes(`"'@SUM(1)"`) && r.includes('"Plain"'), r);
  });

  await test("R3 only the organiser's team can download; unknown reports are not found", async () => {
    const cust = new Client(BASE, DATA); await cust.login(SEED.customer.email, SEED.customer.password, "customer");
    const a = await download(cust, `${E}/orders.csv`);
    assert(a.status === 403 || a.status === 404, `customer got ${a.status}`);
    const anon = await download(new Client(BASE, DATA), `${E}/orders.csv`);
    assert(anon.status === 401 || anon.status === 403, `anonymous got ${anon.status}`);
    assert((await download(org, `${E}/secrets.csv`)).status === 404, "unknown report");
    const n = Number(sql(DATA, "SELECT count(*) AS n FROM audit_log WHERE action = 'report.downloaded'")[0].n);
    assert(n >= 7, `downloads are audited: ${n}`);
  });

  await test("R4 the all-events report lists the organiser's events", async () => {
    const r = await download(org, `${O}/reports/events`);
    assert(r.status === 200 && r.text.includes('"Report Night"') && r.text.includes(SEED.events.free.title), r.text.slice(0, 300));
  });

  const mails = () => sql(DATA, "SELECT subject, body FROM message_outbox WHERE lower(to_address) = lower(?) AND body LIKE ? ORDER BY created_at", [SEED.organiser.email, `%/events/${mine.id}/reports%`]);
  await test("R5 after 5 days the owner gets one sales update, never twice for the same 5 days", async () => {
    php(`tm_out(send_sales_updates());`);
    const m = mails();
    assert(m.length === 1, `one email, got ${m.length}`);
    assert(m[0].subject === "Report Night: 2 sold, 46 left", m[0].subject);
    php(`tm_out(send_sales_updates());`);
    assert(mails().length === 1, "not sent twice");
    const row = sql(DATA, "SELECT slot, sold, remaining, recipients FROM event_sales_updates WHERE event_id = ?", [mine.id])[0];
    assert(Number(row.slot) === 1 && Number(row.sold) === 2 && Number(row.remaining) === 46 && Number(row.recipients) >= 1, js(row));
  });

  await test("R6 the email reads cleanly, with numbers, advice and the poster size", async () => {
    const b = mails()[0].body;
    for (const want of ["Tickets sold: 2", "Tickets left: 46", "By ticket:", "- Report General: 4 sold, 46 left", "How to sell faster:", "1920 × 1080 pixels", "/reports"]) assert(b.includes(want), `missing "${want}"`);
    assert(!/\{\$|\$[a-z]|undefined|Array/.test(b), "no raw template text");
    assert(!/—|!/.test(b.replace(/https?:\/\/\S+/g, "")), "no em dash or exclamation mark");
    const html = php(`tm_out(email_html('x', ${js(b)}));`);
    assert(html.includes("<ul") && html.includes("<li"), "bullets render as a list");
  });

  await test("R7 the owner switches the updates off, and then none are sent", async () => {
    const r = await org.call("PUT", `${O}/sales-updates`, { on: false });
    assert(r.on === false, js(r));
    const o = await org.call("GET", O);
    assert(o.organiser.salesUpdates === false, "shown as off");
    sql(DATA, "UPDATE events SET published_at = ? WHERE id = ?", [new Date(Date.now() - 11 * 86400000).toISOString(), mine.id]);
    php(`tm_out(send_sales_updates());`);
    assert(mails().length === 1, "nothing sent while off");
    await org.call("PUT", `${O}/sales-updates`, { on: true });
    php(`tm_out(send_sales_updates());`);
    assert(mails().length === 2, "sent again once switched back on");
  });

  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures) process.exit(1);
  console.log("All report tests passed.");
})().catch((e) => { console.error(e); process.exit(1); });
