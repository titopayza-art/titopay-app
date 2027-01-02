// Tickets as a PDF in the order email, and the scanner set-up email, PM1-PM5:
//   PM1 the order email is queued with the order's tickets to attach, and says so
//   PM2 the PDF has one A4 page per ticket, and each page's QR code scans back
//       to that ticket (checked with pdftoppm and zxing-cpp where installed)
//   PM3 the email that goes out is multipart/mixed with the PDF attached;
//       sending records the file
//   PM4 about 3 days before an event its owners get the scanner steps, once
//   PM5 the admin can turn the scanner email off
//
//   node tests/pdfmail.js <dir from serve.sh> [port]
const path = require("path");
const fs = require("fs");
const os = require("os");
const { execFileSync } = require("child_process");
const { Client, sql, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: pdfmail.js <dir from serve.sh> [port]"); process.exit(2); }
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
  try { out = execFileSync("php", ["-r", `require ${js(LIB)}; tm_boot(${js(DIR)}); ${code}`], { encoding: "utf8", env: ENV, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 }); }
  catch (e) { throw new Error(`PHP failed: ${(e.stderr || "") + (e.stdout || "")}`.slice(0, 1200)); }
  const m = out.match(/@@TM@@(.*)\n?$/m);
  if (!m) throw new Error(`PHP gave no result: ${out.slice(0, 600)}`);
  return JSON.parse(m[1]);
}
const has = (cmd, args) => { try { execFileSync(cmd, args, { stdio: "ignore" }); return true; } catch { return false; } };
const one = (q, p = []) => sql(DATA, q, p)[0];

(async () => {
  const stamp = Date.now();
  const email = `pdf-${stamp}@example.test`;
  let order;

  await test("PM1 the order email carries the tickets to attach and says so", async () => {
    const c = new Client(BASE, DATA);
    const ev = await c.call("GET", `/api/public/events/${SEED.events.free.slug}`);
    const r = await c.call("POST", "/api/public/orders", { eventSlug: SEED.events.free.slug, items: [{ ticketTypeId: ev.ticketTypes[0].id, quantity: 2 }], guest: { fullName: "Pdf Tester", email }, idempotencyKey: `pdf-${stamp}` });
    order = one("SELECT id, reference FROM orders WHERE reference = ?", [r.order.reference]);
    const m = one("SELECT attach_order_id, body FROM message_outbox WHERE to_address = ? AND attach_order_id IS NOT NULL", [email]);
    assert(m && m.attach_order_id === order.id, js(m));
    assert(/attached to this email as a PDF/.test(m.body), "the email does not mention the PDF");
  });

  await test("PM2 one A4 page per ticket; each QR code scans back to its ticket", async () => {
    const file = path.join(os.tmpdir(), `tr-pdf-${stamp}.pdf`);
    const r = php(`file_put_contents(${js(file)}, ticket_pdf(${js(order.id)})); tm_out(array_map(fn($t) => qr_payload($t), rows("SELECT * FROM tickets WHERE order_id = ? AND status = 'valid' ORDER BY created_at, code", [${js(order.id)}])));`);
    const pdf = fs.readFileSync(file);
    assert(pdf.slice(0, 5).toString() === "%PDF-" && /%%EOF\s*$/.test(pdf.toString("latin1")), "not a PDF");
    if (has("pdfinfo", ["-v"])) {
      const info = execFileSync("pdfinfo", [file], { encoding: "utf8" });
      assert(/Pages:\s+2\b/.test(info) && /595 x 842/.test(info), info);
    }
    if (has("pdftoppm", ["-v"]) && has("python3", ["-c", "import zxingcpp, PIL"])) {
      const prefix = file.replace(/\.pdf$/, "");
      execFileSync("pdftoppm", ["-r", "110", "-png", file, prefix]);
      const read = execFileSync("python3", ["-c", `import zxingcpp, glob, json\nfrom PIL import Image\nprint(json.dumps([[b.text for b in zxingcpp.read_barcodes(Image.open(f))] for f in sorted(glob.glob(${js(prefix + "-*.png")}))]))`], { encoding: "utf8" });
      assert(js(JSON.parse(read).map((x) => x[0])) === js(r), `scanned ${read.trim()} expected ${js(r)}`);
    } else console.log("      (QR read-back skipped: pdftoppm or zxing-cpp not installed)");
  });

  await test("PM2b the PDF follows the ticket design: logo, labels, venue once, the spaced code", async () => {
    const r = php(`$t = row("SELECT t.*, tt.name AS type_name, tt.admits FROM tickets t JOIN ticket_types tt ON tt.id = t.ticket_type_id WHERE t.order_id = ? LIMIT 1", [${js(order.id)}]);
      $e = row('SELECT * FROM events WHERE id = (SELECT event_id FROM orders WHERE id = ?)', [${js(order.id)}]);
      $e['venue_name'] = 'Stand B0336 Mangweni, eMangweni'; $e['address'] = 'Stand B0336 Mangweni, eMangweni'; $e['city'] = 'Mbombela';
      $page = ticket_pdf_page($t, $e, row('SELECT * FROM orders WHERE id = ?', [${js(order.id)}]), 1, 2);
      tm_out(['page' => $page, 'code' => $t['code']]);`);
    for (const want of ["(TICKET)", "(ROOM)", "(TICKETROOM TICKET)", "(Ticket)", "(Holder)", "(Order)", "(Scan at the entrance)", "(TICKET CODE)", `(${r.code})`, "(Your event. Your ticket.)", "Ticket 1 of 2."]) {
      assert(r.page.includes(want), `missing ${want}`);
    }
    assert(r.page.split("Stand B0336 Mangweni").length === 2, "the venue is printed more than once");
    assert(r.page.includes("(Stand B0336 Mangweni, eMangweni, Mbombela)"), "venue and town line");
    assert(!/\(NAME\)|Show this code at the gate/.test(r.page), "old layout words are still there");
  });

  await test("PM3 the email goes out as multipart/mixed with the PDF attached", async () => {
    const r = php(`$a = ticket_pdf_attachment(${js(order.id)}); [$h, $b] = build_mime('x@example.test', 'Tickets', 'Hello', [$a]);
      $before = (string) @file_get_contents(data_dir() . '/mail.log'); send_email('log', 'x@example.test', 'Tickets', 'Hello', [$a]);
      $log = substr((string) @file_get_contents(data_dir() . '/mail.log'), strlen($before));
      tm_out(['type' => $h['Content-Type'], 'pdfPart' => str_contains($b, 'Content-Type: application/pdf; name="' . $a['name'] . '"'), 'alt' => str_contains($b, 'multipart/alternative'), 'name' => $a['name'], 'log' => $log]);`);
    assert(/^multipart\/mixed/.test(r.type) && r.pdfPart && r.alt, js(r));
    assert(r.name === `TicketRoom-tickets-${order.reference}.pdf`, r.name);
    assert(r.log.includes(r.name), "sending did not record the file");
  });

  await test("PM4 about 3 days before, the owners get the scanner steps once", async () => {
    const r = php(`$e = row('SELECT * FROM events WHERE id = ?', [${js(SEED.events.paid.id)}]); $id = uuid();
      $e['id'] = $id; $e['slug'] = 'scan-guide-' . strtolower(random_code(6)); $e['ref'] = new_ref('events'); $e['title'] = 'Scanner Guide Night';
      $e['status'] = 'published'; $e['is_test'] = 0; $e['starts_at'] = iso_in(2 * 86400); $e['ends_at'] = iso_in(2 * 86400 + 6 * 3600); insert('events', $e);
      $first = send_scanner_guides(); $again = send_scanner_guides(); tm_out(['id' => $id, 'first' => $first, 'again' => $again]);`);
    assert(r.first >= 1 && r.again === 0, js(r));
    const m = one("SELECT subject, body FROM message_outbox WHERE to_address = ? AND subject = 'Set up your ticket scanners for Scanner Guide Night'", [SEED.organiser.email]);
    assert(m && /Gate staff/.test(m.body) && /Link a device/.test(m.body) && /Nobody can scan tickets for this event yet/.test(m.body), js(m));
  });

  await test("PM5 the admin can turn the scanner email off", async () => {
    const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, process.env.TR_TEST_ADMIN_PASSWORD);
    const s = (await admin.call("GET", "/api/admin/settings")).settings.emails;
    assert(s.scannerGuide === true, js(s));
    await admin.call("PUT", "/api/admin/settings/emails", { ...s, scannerGuide: false });
    const r = php(`$e = row('SELECT * FROM events WHERE id = ?', [${js(SEED.events.paid.id)}]); $e['id'] = uuid(); $e['slug'] = 'scan-off-' . strtolower(random_code(6)); $e['ref'] = new_ref('events');
      $e['status'] = 'published'; $e['is_test'] = 0; $e['starts_at'] = iso_in(2 * 86400); $e['ends_at'] = iso_in(2 * 86400 + 6 * 3600); insert('events', $e); tm_out(send_scanner_guides());`);
    await admin.call("PUT", "/api/admin/settings/emails", { ...s, scannerGuide: true });
    assert(r === 0, `sent ${r} while off`);
  });

  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures) process.exit(1);
  console.log("All PDF ticket and scanner email tests passed.");
})().catch((e) => { console.error(e); process.exit(1); });
