// Paid tickets and the money split between TicketRoom and the organiser, SP1-SP6.
//   SP1 a paid order in live mode: the buyer pays ticket + service fee; the books
//       split it exactly (service fee and commission to TicketRoom, the rest to
//       the organiser) and every journal balances
//   SP2 the organiser's event page shows the real amount owed (it was always R0)
//       and "Where the money goes" adds up to it
//   SP3 a one-ticket refund: the buyer gets the ticket price back, the organiser
//       gives back the ticket less its commission, and the split still adds up
//   SP4 when the organiser covers the service fee, buyers pay none and it comes
//       off the organiser's share instead
//   SP5 test (sandbox) sales never count as money owed
//   SP6 the organiser's page renders the breakdown with no errors and a buyer
//       sees one name for the fee ("Service fee") on the event page and checkout
//
// Real-money scenarios run in the PHP CLI inside a transaction that is rolled
// back (tests/money-lib.php): nothing is kept and nothing is sent anywhere.
//
//   TR_TEST_ADMIN_PASSWORD=... node tests/split.js <dir from serve.sh> <port>
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { Client } = require("../lib");
const { chromium } = require("playwright");

const DIR = path.resolve(process.argv[2] || "");
const PORT = process.argv[3] || "8788";
const BASE = `http://localhost:${PORT}`;
const SEED = JSON.parse(fs.readFileSync(path.join(DIR, "seed.json"), "utf8"));
const DATA = path.join(DIR, "ticketroom-data");
const LIB = path.join(__dirname, "money-lib.php");
const CHROME = process.env.TR_CHROME || undefined;
const ENV = { ...process.env, no_proxy: "localhost,127.0.0.1", NO_PROXY: "localhost,127.0.0.1" };
const js = (v) => JSON.stringify(v);

let failures = 0;
const check = (cond, name, detail = "") => { if (cond) console.log(`PASS  ${name}`); else { failures++; console.log(`FAIL  ${name}  ${detail}`); } };
function php(code) {
  const out = execFileSync("php", ["-r", `require ${js(LIB)}; tm_boot(${js(DIR)}); ${code}`], { encoding: "utf8", env: ENV, stdio: ["ignore", "pipe", "pipe"] });
  const m = out.split("\n@@TM@@").pop();
  return JSON.parse(m.trim());
}

// One paid order in live mode (PayFast with a made-up merchant), then the split.
const SCENARIO = (opts) => `tm_out(tm_rollback(function () {
  tm_go_live();
  $ev = tm_event(['_price' => 20000${opts.covers ? ", 'service_fee_payer' => 'organiser'" : ""}]);
  $o = tm_order($ev, 2);
  $start = payment_start(row('SELECT * FROM orders WHERE id = ?', [$o['id']]));
  $p = row("SELECT * FROM payments WHERE order_id = ? ORDER BY created_at DESC LIMIT 1", [$o['id']]);
  $res = payment_apply($p['provider'], $p['provider_reference'], 'paid', (int) $p['amount_cents']);
  $o = row('SELECT * FROM orders WHERE id = ?', [$o['id']]);
  $acct = "organiser:{$ev['organiser_id']}:event:{$ev['id']}";
  $journals = rows("SELECT lj.reference, SUM(le.amount_cents) AS s FROM ledger_journals lj JOIN ledger_entries le ON le.journal_id = lj.id WHERE lj.reference = ? GROUP BY lj.id, lj.reference", [$o['reference']]);
  $lines = rows("SELECT le.account, le.amount_cents FROM ledger_entries le JOIN ledger_journals lj ON lj.id = le.journal_id WHERE lj.reference = ? AND lj.kind = 'payment'", [$o['reference']]);
  $before = org_event_split($ev);
  $analytics = org_event_analytics($ev)['totals'];
  $after = null; $refund = null;
  ${opts.refund ? `
  $t = tm_tickets($o['id'])[0];
  $rf = tx(fn() => refund_create($o, tm_admin(), [$t['id']], false, 'customer', 'split test'));
  refund_process($rf['id'], tm_admin());
  $rf = row('SELECT * FROM refunds WHERE id = ?', [$rf['id']]);
  if ($rf['status'] === 'manual_pending') refund_complete($rf['id'], 'EFT-SPLIT-TEST', tm_admin());
  $refund = row('SELECT * FROM refunds WHERE id = ?', [$rf['id']]);
  $after = org_event_split($ev);` : ""}
  return ['provider' => $p['provider'], 'env' => $p['environment'], 'result' => $res, 'order' => ['test' => (int) $o['test'], 'total' => (int) $o['total_cents'], 'fee' => (int) $o['fee_cents'],
    'sub' => (int) $o['subtotal_cents'], 'commission' => (int) $o['organiser_fee_cents'], 'covered' => (int) $o['organiser_service_fee_cents'], 'status' => $o['status']],
    'journals' => $journals, 'lines' => $lines, 'split' => $before, 'payable' => $analytics['payableCents'], 'after' => $after, 'refund' => $refund ? ['status' => $refund['status'], 'amount' => (int) $refund['amount_cents'], 'fee' => (int) $refund['fee_refund_cents']] : null,
    'ledgerOwed' => -ledger_balance($acct), 'unbalanced' => (int) val("SELECT count(*) FROM (SELECT journal_id FROM ledger_entries GROUP BY journal_id HAVING SUM(amount_cents) <> 0) x")];
}));`;

const sumLines = (s) => s.earnedCents - s.refundsCents + s.otherCents;

(async () => {
  // SP1 and SP2: a paid order with the buyer paying the service fee.
  const a = php(SCENARIO({}));
  const s = a.split, r = s.rate;
  const expFee = 2 * (r.serviceFeeCents + Math.round(20000 * r.serviceFeeBps / 10000));
  const expCommission = Math.round(40000 * r.commissionBps / 10000) + 2 * r.commissionFixedCents;
  check(a.env === "live" && a.order.test === 0 && a.order.status === "paid", "SP1 the order is paid with real (live) money", js({ env: a.env, order: a.order, result: a.result }));
  check(a.order.sub === 40000 && a.order.fee === expFee && a.order.total === 40000 + expFee, "SP1 the buyer pays the tickets plus the service fee", js({ order: a.order, expFee }));
  check(a.order.commission === expCommission, `SP1 commission is ${r.commissionBps / 100}% of sales plus R${(r.commissionFixedCents / 100).toFixed(2)} per paid ticket`, js({ got: a.order.commission, expCommission }));
  const acct = (p) => (a.lines.find((l) => l.account.startsWith(p)) || {}).amount_cents;
  check(acct("organiser:") === -(40000 - expCommission) && acct("revenue:commission") === -expCommission && acct("revenue:booking_fees") === -expFee,
    "SP1 the books: organiser credited sales less commission; service fee and commission to TicketRoom", js(a.lines));
  check(a.journals.every((j) => Number(j.s) === 0) && a.unbalanced === 0, "SP1 every journal balances", js(a.journals));
  check(a.payable === a.ledgerOwed && a.payable === 40000 - expCommission && a.payable > 0, "SP2 'Owed to you' on the event page is the real balance, not R0", js({ payable: a.payable, ledgerOwed: a.ledgerOwed }));
  check(s.buyersPaidCents === a.order.total && s.serviceFeesCents === expFee && s.salesCents === 40000 && s.commissionCents === expCommission
    && s.earnedCents === 40000 - expCommission && s.otherCents === 0 && sumLines(s) === s.owedCents && s.ticketRoomCents === expFee + expCommission
    && s.buyersPaidCents === s.owedCents + s.ticketRoomCents,
    "SP2 'Where the money goes' adds up: buyers paid = TicketRoom's share + the organiser's", js(s));

  // SP3: refund one ticket (ticket price only; the service fee stays with TicketRoom).
  const b = php(SCENARIO({ refund: true }));
  const per = expCommission / 2;
  check(b.refund && b.refund.status === "completed" && b.refund.amount === 20000 && b.refund.fee === 0, "SP3 the buyer gets the ticket price back", js(b.refund));
  check(b.after.refundsCents === 20000 - per && b.after.owedCents === (40000 - expCommission) - (20000 - per) && sumLines(b.after) === b.after.owedCents && b.after.otherCents === 0,
    "SP3 the organiser gives back the ticket less its commission, and the split still adds up", js(b.after));
  check(b.after.refundedToBuyersCents === 20000 && b.after.ticketRoomCents === expFee + expCommission - per
    && b.after.buyersPaidCents - b.after.refundedToBuyersCents === b.after.owedCents + b.after.ticketRoomCents,
    "SP3 after the refund: buyers paid less refunds = TicketRoom's share + the organiser's", js(b.after));
  check(b.unbalanced === 0, "SP3 every journal still balances", String(b.unbalanced));

  // SP4: the organiser covers the service fee.
  const c = php(SCENARIO({ covers: true }));
  const covered = 2 * (r.serviceFeeCents + Math.round(20000 * r.serviceFeeBps / 10000));
  check(c.order.fee === 0 && c.order.total === 40000 && c.order.covered === covered, "SP4 buyers pay no service fee when the organiser covers it", js(c.order));
  check(c.split.serviceFeesCoveredCents === covered && c.split.owedCents === 40000 - expCommission - covered && sumLines(c.split) === c.split.owedCents
    && c.split.buyersPaidCents === c.split.owedCents + c.split.ticketRoomCents, "SP4 the covered fee comes off the organiser's share and the split adds up", js(c.split));

  // SP5: sandbox (test) money is not owed to anyone.
  const d = php(`tm_out(tm_rollback(function () { $ev = tm_event(['_price' => 20000]); $o = tm_buy($ev, 1); return ['test' => (int) $o['test'], 'split' => org_event_split($ev)]; }));`);
  check(d.test === 1 && d.split.owedCents === 0 && d.split.buyersPaidCents === 0, "SP5 test (sandbox) sales are not counted as money owed", js(d));

  // SP6: the page. The organiser's analytics answer carries the split from SP1.
  const org = new Client(BASE, DATA);
  await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const browser = await chromium.launch(CHROME ? { executablePath: CHROME } : {});
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addCookies(Object.entries(org.cookies).map(([name, value]) => ({ name, value, url: BASE })));
    await ctx.route("**/api/organiser/*/events/*/analytics", async (route) => {
      const res = await route.fetch(); const body = await res.json();
      body.split = s; body.totals.payableCents = s.owedCents;
      await route.fulfill({ response: res, json: body });
    });
    const pg = await ctx.newPage();
    const errors = [];
    pg.on("pageerror", (e) => errors.push(e.message));
    await pg.goto(`${BASE}/organisers#/events/${SEED.events.paid.id}`);
    await pg.locator(".money-split").waitFor({ timeout: 15000 });
    const txt = (await pg.locator(".money-split").innerText()).replace(/\s+/g, " ");
    const money = (c) => `R${(c / 100).toLocaleString("en-ZA", { minimumFractionDigits: 2 }).replace(/,/g, " ")}`.replace(/ /g, " ");
    check(/Buyers paid/.test(txt) && /service fee \(to TicketRoom\)/.test(txt) && /TicketRoom commission/.test(txt) && /Owed to you for this event/.test(txt) && !errors.length,
      "SP6 the organiser sees 'Where the money goes' with each line", txt.slice(0, 400) + " " + errors.join("; "));
    const kpi = (await pg.locator(".kpi", { hasText: "Owed to you" }).innerText()).replace(/\s+/g, " ");
    check(!/R\s?0\.00/.test(kpi), "SP6 the 'Owed to you' card is not R0.00", kpi);
    await ctx.close();

    const shop = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const sp = await shop.newPage();
    await sp.goto(`${BASE}/events/${SEED.events.paid.slug}`);
    await sp.waitForLoadState("networkidle");
    const plus = sp.locator(".tt .stepper button, [data-inc], button[aria-label^='Add']").first();
    if (await plus.count()) await plus.click().catch(() => {});
    await sp.waitForTimeout(400);
    const page = (await sp.locator("body").innerText());
    check(!/Booking fee/.test(page), "SP6 the event page calls the buyer's fee 'Service fee', as checkout does", (page.match(/.{0,40}Booking fee.{0,40}/) || [""])[0]);
    await shop.close();
  } finally {
    await browser.close();
  }
  console.log(failures ? `\n${failures} failed` : "\nAll split checks passed");
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
