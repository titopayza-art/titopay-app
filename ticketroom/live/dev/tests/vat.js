// VAT (Admin portal, Site settings, VAT). Against a local instance from dev/serve.sh:
//
//   TR_TEST_ADMIN_PASSWORD=... node ticketroom/live/dev/tests/vat.js <dir> [port]
//
// VT1 off by default: no VAT on receipts, statements or the report.
// VT2 it can't be switched on without a valid VAT number and address (Legal
//     details), a start date and a rate; only an admin can change it; the change is audited.
// VT3 on, with real (live) money: the buyer's service fee shows the VAT inside
//     it (receipt and email), the organiser's statement shows the VAT inside
//     TicketRoom's commission, the report's VAT matches, and no price changed.
//     Before the start date none of this shows. Test money is not reported.
// VT4 the report: date checks, admin and finance only.
// VT5 in a browser: the admin VAT card saves and runs the report; the buyer's
//     order page shows the tax invoice for the service fee (desktop and phone).
// VAT and the VAT number are set back as they were at the end.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const { chromium, devices } = require("playwright");
const { Client, ADMIN_EMAIL, outbox, sql } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = process.argv[3] || "8640";
const BASE = `http://localhost:${PORT}`;
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
if (!process.argv[2] || !fs.existsSync(path.join(DIR, "seed.json"))) { console.error("usage: vat.js <dir from serve.sh> [port]"); process.exit(2); }
const SEED = JSON.parse(fs.readFileSync(path.join(DIR, "seed.json"), "utf8"));
const DATA = path.join(DIR, "ticketroom-data");
const LIB = path.join(__dirname, "money-lib.php");

let failures = 0, passes = 0;
const ONLY = process.env.TR_ONLY;
async function test(name, fn) {
  if (ONLY && !name.startsWith(ONLY)) return;
  try { await fn(); passes++; console.log(`PASS  ${name}`); }
  catch (e) { failures++; console.log(`FAIL  ${name}  ${String(e.message || e).split("\n")[0].slice(0, 500)}`); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };
const js = (v) => JSON.stringify(v);
const one = (q, p = []) => sql(DATA, q, p)[0];
const uuid = () => crypto.randomUUID();
const errOf = async (p) => { try { await p; return "allowed"; } catch (e) { return String(e.message || e); } };
function php(code) {
  const out = execFileSync("php", ["-r", `require ${js(LIB)}; tm_boot(${js(DIR)}); ${code}`], { encoding: "utf8" });
  const m = out.match(/@@TM@@(.*)\n?$/m);
  if (!m) throw new Error(`PHP gave no result: ${out.slice(0, 500)}`);
  return JSON.parse(m[1]);
}
async function signUp(email, name) {
  const c = new Client(BASE, DATA);
  await c.call("POST", "/api/auth/register", { fullName: name, email, password: `Tst-${crypto.randomBytes(12).toString("base64url")}`, marketingOptIn: false, acceptTerms: true }, 201);
  const link = outbox(DATA, email, /#\/verify\/([A-Za-z0-9._~%-]+)/);
  await c.call("POST", "/api/auth/verify-email", { token: decodeURIComponent(link[1]) });
  c.me = (await c.refreshCsrf()).user;
  return c;
}
async function sandboxPay(c, redirectUrl) {
  const u = new URL(redirectUrl, BASE);
  return c.call("POST", `/api/public/payments/${u.searchParams.get("p")}/sandbox`, { k: u.searchParams.get("k"), outcome: "paid" });
}
// The VAT inside a VAT-inclusive amount, rounded half up, as the server does.
const part = (cents, bps) => Math.floor((cents * bps + Math.floor((10000 + bps) / 2)) / (10000 + bps));
const saDay = (offsetDays = 0) => new Date(Date.now() + offsetDays * 86400000).toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" });

// One paid order with real (live) money, VAT registered from $from.
const LIVE = (from) => `tm_out(tm_rollback(function () {
  $adm = tm_admin();
  setting_set($adm, 'legal', array_merge(setting('legal'), ['vatNumber' => '4123456789', 'physicalAddress' => '12 Example Street, Cape Town']));
  setting_set($adm, 'vat', ['registered' => true, 'rateBps' => 1500, 'effectiveFrom' => ${js(from)}]);
  $today = local_parts(time())['date'];
  $before = vat_report($today, $today);
  tm_go_live();
  $ev = tm_event(['_price' => 20000]);
  $o = tm_order($ev, 2);
  payment_start(row('SELECT * FROM orders WHERE id = ?', [$o['id']]));
  $p = row("SELECT * FROM payments WHERE order_id = ? ORDER BY created_at DESC LIMIT 1", [$o['id']]);
  payment_apply($p['provider'], $p['provider_reference'], 'paid', (int) $p['amount_cents']);
  $o = row('SELECT * FROM orders WHERE id = ?', [$o['id']]);
  $mail = val("SELECT body FROM message_outbox WHERE lower(to_address) = lower(?) ORDER BY created_at DESC LIMIT 1", [$o['buyer_email']]);
  $split = org_event_split($ev);
  $after = vat_report($today, $today);
  return ['env' => $p['environment'], 'order' => ['status' => $o['status'], 'test' => (int) $o['test'], 'fee' => (int) $o['fee_cents'], 'total' => (int) $o['total_cents'], 'sub' => (int) $o['subtotal_cents'],
      'commission' => (int) $o['organiser_fee_cents'], 'covered' => (int) $o['organiser_service_fee_cents']],
    'vo' => vat_order($o), 'mail' => $mail, 'splitVat' => $split['vat'], 'before' => $before, 'after' => $after];
}));`;
const line = (rep, acct) => rep.lines.find((l) => l.account === acct) || { incomeCents: 0, vatableCents: 0, vatCents: 0, exclCents: 0 };

(async () => {
  const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, process.env.TR_TEST_ADMIN_PASSWORD);
  const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const start = (await admin.call("GET", "/api/admin/settings")).settings;
  const keepLegal = start.legal, keepVat = start.vat;
  const today = saDay();
  const cust = await signUp(`vat+${Date.now()}@example.test`, "Vat Buyer");
  const E = SEED.events.paid;
  const tt = one("SELECT id FROM ticket_types WHERE event_id = ? AND price_cents > 0 AND status = 'on_sale' ORDER BY sort_order LIMIT 1", [E.id]).id;
  const buy = async () => {
    const r = await cust.call("POST", "/api/public/orders", { eventSlug: E.slug, items: [{ ticketTypeId: tt, quantity: 1 }], idempotencyKey: uuid() });
    if (r.payment?.redirectUrl) await sandboxPay(cust, r.payment.redirectUrl);
    return r;
  };
  const view = async (r) => (await cust.call("GET", `/api/public/orders/${r.order.reference}${r.accessKey ? `?k=${encodeURIComponent(r.accessKey)}` : ""}`)).order;

  try {
    await test("VT1 off by default: no VAT on receipts or in the report", async () => {
      assert(keepVat.registered === false && keepVat.rateBps === 1500 && keepVat.effectiveFrom === null, `defaults ${js(keepVat)}`);
      const r = await buy(); const o = await view(r);
      assert(o.status === "paid" && o.feeCents > 0 && o.vat === null, `order ${js({ status: o.status, fee: o.feeCents, vat: o.vat })}`);
      const rep = await admin.call("GET", `/api/admin/vat-report?from=${today}&to=${today}`);
      assert(rep.registered === false && rep.totals.vatCents === 0 && rep.totals.vatableCents === 0, `report ${js(rep)}`);
      const split = php(`tm_out(org_event_split(row('SELECT * FROM events WHERE id = ?', [${js(E.id)}]))['vat']);`);
      assert(split === null, `split vat ${js(split)}`);
    });

    await test("VT2 needs a valid VAT number, a start date and a rate; admin only; audited", async () => {
      const put = (v) => admin.call("PUT", "/api/admin/settings/vat", v);
      assert(/-> 403/.test(await errOf(org.call("PUT", "/api/admin/settings/vat", { registered: false, rateBps: 1500, effectiveFrom: null }))), "an organiser changed VAT");
      await admin.call("PUT", "/api/admin/settings/legal", { ...keepLegal, vatNumber: "" });
      let e = await errOf(put({ registered: true, rateBps: 1500, effectiveFrom: today }));
      assert(/-> 422/.test(e) && /registered/.test(e) && /Legal details/.test(e), `no number: ${e}`);
      await admin.call("PUT", "/api/admin/settings/legal", { ...keepLegal, vatNumber: "12345" });
      e = await errOf(put({ registered: true, rateBps: 1500, effectiveFrom: today }));
      assert(/-> 422/.test(e) && /registered/.test(e), `bad number: ${e}`);
      await admin.call("PUT", "/api/admin/settings/legal", { ...keepLegal, vatNumber: "412 345 6789", physicalAddress: "" });
      e = await errOf(put({ registered: true, rateBps: 1500, effectiveFrom: today }));
      assert(/-> 422/.test(e) && /physical address/.test(e), `no address: ${e}`);
      await admin.call("PUT", "/api/admin/settings/legal", { ...keepLegal, vatNumber: "412 345 6789", physicalAddress: "12 Example Street, Cape Town" });
      e = await errOf(put({ registered: true, rateBps: 1500, effectiveFrom: null }));
      assert(/-> 422/.test(e) && /effectiveFrom/.test(e), `no date: ${e}`);
      e = await errOf(put({ registered: true, rateBps: 1500, effectiveFrom: "2027-02-30" }));
      assert(/-> 422/.test(e) && /effectiveFrom/.test(e), `bad date: ${e}`);
      e = await errOf(put({ registered: true, rateBps: 0, effectiveFrom: today }));
      assert(/-> 422/.test(e) && /rateBps/.test(e), `no rate: ${e}`);
      e = await errOf(put({ registered: true, rateBps: 4000, effectiveFrom: today }));
      assert(/-> 422/.test(e) && /rateBps/.test(e), `rate too high: ${e}`);
      const since = new Date(Date.now() - 2000).toISOString();
      const saved = (await put({ registered: true, rateBps: 1500, effectiveFrom: today })).value;
      assert(saved.registered === true && saved.effectiveFrom === today && saved.rateBps === 1500, `saved ${js(saved)}`);
      const a = one("SELECT details FROM audit_log WHERE action = 'settings.vat_updated' AND occurred_at > ? ORDER BY id DESC LIMIT 1", [since]);
      assert(a && JSON.parse(a.details).registered === true && JSON.parse(a.details).effectiveFrom === today, `audit ${js(a)}`);
      // The number is read with its spaces taken out.
      const r = await buy(); const o = await view(r);
      assert(o.vat && o.vat.number === "4123456789" && o.vat.feeVatCents === part(o.feeCents, 1500), `order vat ${js(o.vat)}`);
    });

    await test("VT3 live money: receipt, email, organiser statement and report show the VAT inside; prices unchanged; nothing before the start date", async () => {
      const a = php(LIVE(today));
      assert(a.env === "live" && a.order.status === "paid" && a.order.test === 0, `order ${js(a.order)}`);
      // No price changed: the buyer paid tickets plus the same service fee.
      assert(a.order.total === a.order.sub + a.order.fee && a.order.fee > 0, `prices ${js(a.order)}`);
      const fv = part(a.order.fee, 1500);
      assert(a.vo && a.vo.feeCents === a.order.fee && a.vo.feeVatCents === fv && a.vo.number === "4123456789", `receipt ${js(a.vo)}`);
      assert(a.mail && a.mail.includes(`includes VAT of R`) && a.mail.includes("VAT number 4123456789"), `email ${String(a.mail).slice(0, 600)}`);
      const charged = a.order.commission + a.order.covered;
      assert(a.splitVat && a.splitVat.chargedCents === charged && a.splitVat.vatCents === part(charged, 1500) && a.splitVat.from === today, `statement ${js(a.splitVat)} charged ${charged}`);
      for (const [acct, cents] of [["revenue:booking_fees", a.order.fee], ["revenue:commission", a.order.commission]]) {
        const d = line(a.after, acct), b = line(a.before, acct);
        assert(d.incomeCents - b.incomeCents === cents && d.vatableCents - b.vatableCents === cents, `${acct} report ${js({ before: b, after: d, cents })}`);
        assert(d.vatCents === part(d.vatableCents, 1500) && d.exclCents === d.vatableCents - d.vatCents, `${acct} vat ${js(d)}`);
      }
      const t = a.after.totals;
      assert(t.vatCents === a.after.lines.reduce((s, l) => s + l.vatCents, 0) && t.exclCents === t.vatableCents - t.vatCents, `totals ${js(t)}`);
      // Registered from tomorrow: nothing yet.
      const b = php(LIVE(saDay(1)));
      assert(b.vo === null && b.splitVat === null && !String(b.mail).includes("includes VAT"), `before the start ${js({ vo: b.vo, split: b.splitVat })}`);
      assert(b.after.registered === true && b.after.totals.vatableCents === 0 && b.after.totals.vatCents === 0 && b.after.totals.incomeCents > 0, `report before the start ${js(b.after.totals)}`);
      // Test money never reaches the report: the sandbox orders above are not in it.
      const rep = await admin.call("GET", `/api/admin/vat-report?from=${today}&to=${today}`);
      const live = Number(one("SELECT COALESCE(SUM(-l.amount_cents),0) AS s FROM ledger_entries l JOIN ledger_journals j ON j.id = l.journal_id WHERE l.account LIKE 'revenue:%' AND j.created_at >= ?", [php(`tm_out(vat_day_start(${js(today)}));`)]).s);
      assert(rep.totals.incomeCents === live, `report ${rep.totals.incomeCents} vs live books ${live}`);
    });

    await test("VT4 the report checks its dates and is for admin and finance only", async () => {
      for (const [q, field] of [[`from=${today}&to=2020-01-01`, "to"], ["from=2025-01-01&to=2026-12-31", "to"], ["from=nope&to=2026-01-01", "from"]]) {
        const e = await errOf(admin.call("GET", `/api/admin/vat-report?${q}`));
        assert(/-> 422/.test(e) && e.includes(field), `${q}: ${e}`);
      }
      assert(/-> 403/.test(await errOf(org.call("GET", `/api/admin/vat-report?from=${today}&to=${today}`))), "an organiser read the report");
      // Finance can read it too.
      const pw = `Fin-${crypto.randomBytes(9).toString("base64url")}`;
      const em = php(`$now = now_iso(); $em = 'vat.finance+' . bin2hex(random_bytes(4)) . '@example.test';
        $u = insert('users', ['id' => uuid(), 'email' => $em, 'email_key' => email_key($em), 'full_name' => 'Vat Finance', 'password_hash' => hash_secret(${js(pw)}), 'status' => 'active',
          'account_type' => 'staff', 'email_verified_at' => $now, 'created_at' => $now, 'updated_at' => $now]);
        q('INSERT INTO platform_roles (user_id, role, granted_at) VALUES (?,?,?)', [$u['id'], 'finance', $now]); tm_out($em);`);
      const fin = new Client(BASE, DATA); await fin.staffLogin(em, pw);
      const rep = await fin.call("GET", `/api/admin/vat-report?from=${today}&to=${today}`);
      assert(rep.registered === true && Array.isArray(rep.lines), `finance report ${js(rep)}`);
    });

    await test("VT5 browser: the admin VAT card saves and runs the report; the order page shows the tax invoice (desktop and phone)", async () => {
      const browser = await chromium.launch({ executablePath: CHROME });
      try {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        await ctx.addCookies(Object.entries(admin.cookies).map(([name, value]) => ({ name, value, url: BASE })));
        const p = await ctx.newPage();
        const errors = []; p.on("pageerror", (e) => errors.push(e.message));
        await p.goto(`${BASE}/admin#/site`);
        const card = p.locator("[data-vat-card]");
        await card.waitFor({ timeout: 20000 });
        assert((await card.locator(".badge").textContent()).includes("VAT on"), "badge not on");
        assert((await card.textContent()).includes("412 345 6789"), "VAT number not shown");
        await card.locator("[name=registered]").uncheck();
        await card.locator("#f-vat button").click();
        await p.waitForFunction(() => document.querySelector("[data-vat-card] .badge")?.textContent.includes("Off"), null, { timeout: 15000 });
        assert((await admin.call("GET", "/api/admin/settings")).settings.vat.registered === false, "untick not saved");
        await p.locator("[data-vat-card] [name=registered]").check();
        await p.locator("[data-vat-card] #f-vat button").click();
        await p.waitForFunction(() => document.querySelector("[data-vat-card] .badge")?.textContent.includes("VAT on"), null, { timeout: 15000 });
        await p.locator("#f-vat-rep button").click();
        await p.waitForFunction(() => { const b = document.querySelector("#vat-rep"); return b && (b.querySelector("[data-vat-table]") || /No TicketRoom income/.test(b.textContent)); }, null, { timeout: 15000 });
        assert(!(await p.locator("#vat-rep .warn").count()), `report error ${await p.locator("#vat-rep").textContent()}`);
        assert(!errors.length, `admin page errors ${errors.join("; ")}`);
        await ctx.close();
        const r = await buy();
        for (const [label, opts] of [["desktop", { viewport: { width: 1280, height: 900 } }], ["phone", devices["iPhone 13"]]]) {
          const c = await browser.newContext(opts);
          await c.addCookies(Object.entries(cust.cookies).map(([name, value]) => ({ name, value, url: BASE })));
          const q = await c.newPage();
          const errs = []; q.on("pageerror", (e) => errs.push(e.message));
          await q.goto(`${BASE}/orders/${r.order.reference}${r.accessKey ? `?k=${encodeURIComponent(r.accessKey)}` : ""}`);
          const inv = q.locator("[data-vat-invoice]");
          await inv.waitFor({ timeout: 20000 });
          const text = await inv.textContent();
          assert(text.includes("Tax invoice for the service fee") && text.includes("4123456789") && text.includes("12 Example Street") && text.includes(r.order.reference), `${label}: invoice ${text}`);
          assert((await q.locator("[data-vat-line]").textContent()).includes("15%"), `${label}: no VAT line`);
          const wide = await q.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          assert(wide <= 1, `${label}: page scrolls sideways by ${wide}px`);
          assert(!errs.length, `${label}: page errors ${errs.join("; ")}`);
          await c.close();
        }
      } finally { await browser.close(); }
    });
  } finally {
    await admin.call("PUT", "/api/admin/settings/vat", { registered: false, rateBps: keepVat.rateBps, effectiveFrom: keepVat.effectiveFrom });
    await admin.call("PUT", "/api/admin/settings/legal", keepLegal);
  }

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
