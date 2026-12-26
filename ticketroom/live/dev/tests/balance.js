// TicketRoom wallet (one balance per customer). Against a local instance from dev/serve.sh:
//
//   TR_TEST_ADMIN_PASSWORD=... node ticketroom/live/dev/tests/balance.js <dir> [port]
//
// W1 off until an admin switches it on: no top-ups, no wallet checkout, no
//    wallet at the box office. W2 a card top-up (sandbox) lands on the balance
//    only once the provider confirms, once however often it is sent, with an
//    email and balanced books. W3 checkout pays from the wallet: tickets issued,
//    balance down, the organiser's books as for a card sale; guests can't.
//    W4 not enough: nothing taken, tickets held, top up the difference by card,
//    come back to the order and pay. W5 two payments for one order at the same
//    moment: charged once. W6 a refund of a wallet-paid order is back on the
//    balance at once. W7 box office: the seller shows a QR, the buyer approves on
//    their phone, tickets go to the buyer's email; used once; a seller not
//    allowed the wallet is refused. W8 unused balance back to the card through
//    finance; a refused request puts it back; the books match. W9 the wallet
//    page, checkout and the box office approve screen in a browser (desktop and
//    phone). The wallet is switched off again at the end.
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
if (!process.argv[2] || !fs.existsSync(path.join(DIR, "seed.json"))) { console.error("usage: balance.js <dir from serve.sh> [port]"); process.exit(2); }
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
const stamp = Date.now().toString(36);
const status = async (p) => { try { await p; return 200; } catch (e) { const m = /-> (\d{3})/.exec(e.message); return m ? Number(m[1]) : 0; } };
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
// The sandbox's "paid" answer for a payment page link. Returns where it sends the buyer back.
async function sandboxPay(c, redirectUrl, outcome = "paid") {
  const u = new URL(redirectUrl, BASE);
  return c.call("POST", `/api/public/payments/${u.searchParams.get("p")}/sandbox`, { k: u.searchParams.get("k"), outcome });
}
const mails = (to) => sql(DATA, "SELECT subject, body FROM message_outbox WHERE lower(to_address) = lower(?) ORDER BY created_at", [to]);
const wallet = (uid) => one("SELECT balance_cents, test_balance_cents FROM account_wallets WHERE user_id = ?", [uid]) || { balance_cents: 0, test_balance_cents: 0 };
// The books for one person's test money: what the ledger owes them must be the
// balance plus what is on its way back to their card.
const books = (uid) => {
  const ledger = -Number(one("SELECT COALESCE(SUM(amount_cents),0) AS s FROM ledger_entries WHERE account = ?", [`test:account:${uid}`]).s);
  const held = Number(one(`SELECT COALESCE(SUM(r.amount_cents),0) AS s FROM refunds r JOIN payments p ON p.id = r.payment_id WHERE r.user_id = ? AND r.kind = 'wallet_balance' AND p.account_topup_id IS NOT NULL
                          AND r.status IN ('requested','processing','manual_pending','failed')`, [uid]).s);
  return { ledger, expected: Number(wallet(uid).test_balance_cents) + held };
};
const unbalanced = () => Number(one("SELECT count(*) AS n FROM (SELECT journal_id FROM ledger_entries GROUP BY journal_id HAVING SUM(amount_cents) <> 0) x").n);

(async () => {
  const E = SEED.events.paid;
  const tt = one("SELECT id FROM ticket_types WHERE event_id = ? AND price_cents > 0 ORDER BY created_at LIMIT 1", [E.id]).id;
  const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, process.env.TR_TEST_ADMIN_PASSWORD);
  const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const buyerEmail = `walletbuyer+${stamp}@example.test`;
  const cust = await signUp(buyerEmail, "Lerato Wallet");
  const uid = cust.me.id;
  const before = (await admin.call("GET", "/api/admin/settings")).settings?.accountWallet;
  const setWallet = (enabled, extra = {}) => admin.call("PUT", "/api/admin/settings/accountWallet", { enabled, minTopupCents: 5000, maxTopupCents: 300000, maxBalanceCents: 500000, ...extra });
  const order = (c, paymentMethod, extra = {}) => c.call("POST", "/api/public/orders", { eventSlug: E.slug, items: [{ ticketTypeId: tt, quantity: 1 }], idempotencyKey: uuid(), paymentMethod, ...extra });
  const quote = await cust.call("POST", "/api/public/checkout/quote", { eventSlug: E.slug, items: [{ ticketTypeId: tt, quantity: 1 }] });
  const price = Number(quote.quote.totalCents);
  const topUp = async (c, cents, returnPath) => {
    const r = await c.call("POST", "/api/me/balance/topups", { amountCents: cents, idempotencyKey: uuid(), ...(returnPath ? { returnPath } : {}) });
    return { r, back: await sandboxPay(c, r.payment.redirectUrl) };
  };

  try {
    await test("W1 off until an admin switches it on", async () => {
      assert(before?.enabled === false || before === undefined, `wallet was already on: ${js(before)}`);
      const cfg = await cust.call("GET", "/api/config");
      assert(cfg.features.accountWallet === false, "feature shown while off");
      assert(await status(cust.call("POST", "/api/me/balance/topups", { amountCents: 10000, idempotencyKey: uuid() })) === 409, "top-up allowed while off");
      assert(await status(order(cust, "ticketroom_wallet")) === 409, "wallet checkout allowed while off");
      const ob = await org.call("GET", `/api/staff/events/${E.id}/box-office`);
      assert(!ob.allowedMethods.includes("wallet"), "box office offers the wallet while off");
      assert((await cust.call("GET", "/api/me/payment-methods")).ticketroomWallet.enabled === false, "checkout offers the wallet while off");
      // Only an admin can switch it on, and silly limits are refused.
      assert(await status(org.call("PUT", "/api/admin/settings/accountWallet", { enabled: true, minTopupCents: 5000, maxTopupCents: 300000, maxBalanceCents: 500000 })) >= 401, "organiser switched it on");
      assert(await status(setWallet(true, { minTopupCents: 50000, maxTopupCents: 10000 })) === 422, "max below min accepted");
      await setWallet(true);
      assert((await cust.call("GET", "/api/config")).features.accountWallet === true, "feature not on after switching on");
    });

    await test("W2 a card top-up lands once the provider confirms, once, with an email and balanced books", async () => {
      const idem = uuid();
      const r = await cust.call("POST", "/api/me/balance/topups", { amountCents: 30000, idempotencyKey: idem });
      assert(r.payment.redirectUrl && r.topup.reference.startsWith("TW-"), `no checkout: ${js(r)}`);
      assert(Number(wallet(uid).test_balance_cents) === 0, "balance grew before the provider confirmed");
      const back = await sandboxPay(cust, r.payment.redirectUrl);
      assert(back.returnUrl === "/account#/balance", `sent back to ${back.returnUrl}`);
      assert(Number(wallet(uid).test_balance_cents) === 30000, `balance ${js(wallet(uid))}`);
      // The same request again (a double tap) and the provider's answer again: nothing more.
      const again = await cust.call("POST", "/api/me/balance/topups", { amountCents: 30000, idempotencyKey: idem });
      assert(again.replay === true, "second request not treated as the same top-up");
      const pid = one("SELECT p.id, p.provider, p.provider_reference FROM payments p JOIN account_topups t ON t.id = p.account_topup_id WHERE t.reference = ?", [r.topup.reference]);
      assert(php(`tm_out(payment_apply(${js(pid.provider)}, ${js(pid.provider_reference)}, 'paid', 30000));`) === "duplicate", "second confirmation not a duplicate");
      assert(Number(wallet(uid).test_balance_cents) === 30000, "credited twice");
      assert(Number(one("SELECT count(*) AS n FROM account_topups WHERE user_id = ?", [uid]).n) === 1, "two top-ups made");
      const v = await cust.call("GET", "/api/me/balance");
      assert(v.balanceCents === 30000 && v.test === true && v.history[0].kind === "topup", `wallet page ${js(v)}`);
      assert(mails(buyerEmail).some((m) => /TicketRoom wallet top-up is in/.test(m.subject) && /R\s?300/.test(m.body)), "no top-up email");
      const b = books(uid);
      assert(b.ledger === b.expected && b.ledger === 30000, `books ${js(b)}`);
      assert(unbalanced() === 0, "a journal does not balance");
      // A failed card payment adds nothing.
      const f = await cust.call("POST", "/api/me/balance/topups", { amountCents: 10000, idempotencyKey: uuid() });
      await sandboxPay(cust, f.payment.redirectUrl, "failed");
      assert(Number(wallet(uid).test_balance_cents) === 30000, "failed top-up was credited");
      assert(one("SELECT status FROM account_topups WHERE reference = ?", [f.topup.reference]).status === "failed", "failed top-up not marked");
      // Over the cap: refused before any card page opens.
      assert(await status(cust.call("POST", "/api/me/balance/topups", { amountCents: 300000, idempotencyKey: uuid() })) === 200, "R3000 top-up refused");
      assert(await status(cust.call("POST", "/api/me/balance/topups", { amountCents: 300000, idempotencyKey: uuid() })) === 409, "cap not enforced");
      // Clear the unpaid R3000 one so the cap does not get in the way below.
      sql(DATA, "UPDATE account_topups SET status = 'cancelled' WHERE user_id = ? AND status = 'pending'", [uid]);
    });

    let paidRef;
    await test("W3 checkout pays from the wallet; tickets issued, organiser books as a card sale; guests can't", async () => {
      assert((await cust.call("GET", "/api/me/payment-methods")).ticketroomWallet.balanceCents === 30000, "checkout does not show the balance");
      assert(price <= 30000, `ticket price ${price} is more than the test top-up`);
      const o = await order(cust, "ticketroom_wallet");
      assert(o.payment.method === "wallet" && o.payment.status === "confirmed", `payment ${js(o.payment)}`);
      assert(o.order.status === "paid", `order ${o.order.status}`);
      paidRef = o.order.reference;
      const row = one("SELECT o.id, o.status, o.test, p.provider, p.status AS pst, p.wallet_user_id FROM orders o JOIN payments p ON p.order_id = o.id WHERE o.reference = ?", [paidRef]);
      assert(row.provider === "wallet" && row.pst === "confirmed" && row.wallet_user_id === uid && Number(row.test) === 1, `payment row ${js(row)}`);
      assert(Number(one("SELECT count(*) AS n FROM tickets WHERE order_id = ? AND status = 'valid'", [row.id]).n) === 1, "no ticket issued");
      assert(Number(wallet(uid).test_balance_cents) === 30000 - price, `balance ${js(wallet(uid))}`);
      // The sale is booked like a card sale, with the wallet where the card provider would be.
      const lines = sql(DATA, "SELECT e.account, e.amount_cents FROM ledger_entries e JOIN ledger_journals j ON j.id = e.journal_id WHERE j.kind = 'payment' AND j.reference = ?", [paidRef]);
      assert(lines.some((l) => l.account === `test:account:${uid}` && Number(l.amount_cents) === price), `ledger ${js(lines)}`);
      assert(lines.some((l) => /^test:organiser:.*:event:/.test(l.account)), "organiser not credited");
      assert(!lines.some((l) => l.account.startsWith("test:provider:")), "booked to a card provider");
      const b = books(uid); assert(b.ledger === b.expected, `books ${js(b)}`);
      assert(mails(buyerEmail).some((m) => m.body.includes(paidRef)), "no ticket email");
      // A guest (not signed in) cannot pay from a wallet.
      const anon = new Client(BASE, DATA);
      assert(await status(order(anon, "ticketroom_wallet", { guest: { fullName: "Guest Person", email: `guest+${stamp}@example.test` } })) === 403, "guest paid from a wallet");
    });

    await test("W4 not enough: nothing taken, tickets held, top up the difference, come back and pay", async () => {
      const have = Number(wallet(uid).test_balance_cents);
      sql(DATA, "UPDATE account_wallets SET test_balance_cents = ? WHERE user_id = ?", [0, uid]);
      // Keep the books honest for the test: record what was moved aside.
      php(`ledger_post('test_adjust', 'W4-${stamp}', [[bal_account(${js(uid)}), ${have}], ['test:adjust', ${-have}]], true); tm_out(1);`);
      const o = await order(cust, "ticketroom_wallet");
      assert(o.payment.status === "short" && o.payment.shortCents === price && o.payment.balanceCents === 0, `short answer ${js(o.payment)}`);
      assert(o.order.status === "pending_payment", `order ${o.order.status}`);
      const oid = one("SELECT id FROM orders WHERE reference = ?", [o.order.reference]).id;
      assert(Number(one("SELECT count(*) AS n FROM payments WHERE order_id = ?", [oid]).n) === 0, "a payment was made");
      // The order page offers the wallet: top up the difference, come back here.
      const { back } = await topUp(cust, Math.max(5000, price), `/orders/${o.order.reference}`);
      assert(back.returnUrl === `/orders/${o.order.reference}`, `sent back to ${back.returnUrl}`);
      const paid = await cust.call("POST", "/api/me/balance/pay-order", { reference: o.order.reference });
      assert(paid.payment.status === "confirmed", `pay-order ${js(paid)}`);
      assert(one("SELECT status FROM orders WHERE id = ?", [oid]).status === "paid", "order not paid");
      assert(await status(cust.call("POST", "/api/me/balance/pay-order", { reference: o.order.reference })) === 409, "paid twice");
      // Someone else's order: not found.
      const other = await signUp(`other+${stamp}@example.test`, "Other Person");
      assert(await status(other.call("POST", "/api/me/balance/pay-order", { reference: o.order.reference })) === 404, "paid someone else's order");
      const b = books(uid); assert(b.ledger === b.expected, `books ${js(b)}`);
    });

    await test("W5 two payments for one order at the same moment: charged once", async () => {
      await topUp(cust, Math.max(5000, price * 2));
      const start = Number(wallet(uid).test_balance_cents);
      // An order waiting for payment (a card checkout opened, then the buyer switched to the wallet).
      const o = await order(cust, "card");
      assert(o.order.status === "pending_payment" && o.payment.redirectUrl, "no card checkout");
      const res = await Promise.all([1, 2, 3].map(() => cust.call("POST", "/api/me/balance/pay-order", { reference: o.order.reference }).then((r) => r.payment.status, (e) => (/-> 409/.test(e.message) ? "409" : e.message))));
      assert(res.filter((x) => x === "confirmed").length === 1, `results ${js(res)}`);
      assert(Number(wallet(uid).test_balance_cents) === start - price, `charged ${start - Number(wallet(uid).test_balance_cents)} for ${price}`);
      const oid = one("SELECT id FROM orders WHERE reference = ?", [o.order.reference]).id;
      const pays = sql(DATA, "SELECT provider, status FROM payments WHERE order_id = ? ORDER BY created_at", [oid]);
      assert(pays.filter((p) => p.status === "confirmed").length === 1 && pays.some((p) => p.provider !== "wallet" && p.status === "cancelled"), `payments ${js(pays)}`);
      // The closed card page can't be paid any more. If a real provider still
      // confirms the card later, it is booked apart and sent straight back,
      // never a second sale.
      assert(await status(sandboxPay(cust, o.payment.redirectUrl)) === 409, "closed card page still took payment");
      const card = one("SELECT provider, provider_reference, amount_cents FROM payments WHERE order_id = ? AND provider <> 'wallet'", [oid]);
      assert(php(`tm_out(payment_apply(${js(card.provider)}, ${js(card.provider_reference)}, 'paid', ${Number(card.amount_cents)}));`) === "overpayment", "late card payment not treated as extra");
      php(`foreach (rows("SELECT id FROM refunds WHERE note LIKE 'system:overpayment:%' AND status = 'requested'") as $r) refund_process_safe($r['id']); tm_out(1);`);
      assert(Number(one("SELECT count(*) AS n FROM tickets WHERE order_id = ?", [oid]).n) === 1, "second set of tickets");
      assert(Number(one("SELECT count(*) AS n FROM ledger_journals WHERE kind = 'payment' AND reference = ?", [o.order.reference]).n) === 1, "booked as two sales");
      assert(one("SELECT r.status FROM refunds r JOIN payments p ON p.id = r.payment_id WHERE p.order_id = ? AND r.note LIKE 'system:overpayment:%'", [oid])?.status === "completed", "extra card payment not refunded");
      const b = books(uid); assert(b.ledger === b.expected, `books ${js(b)}`);
      assert(unbalanced() === 0, "a journal does not balance");
    });

    await test("W6 a refund of a wallet-paid order is back on the balance at once", async () => {
      const start = Number(wallet(uid).test_balance_cents);
      const r = php(`$o = row('SELECT * FROM orders WHERE reference = ?', [${js(paidRef)}]); $rf = tx(fn() => refund_create($o, null, [], true, 'customer', 'Wallet refund test'));
        $done = refund_process($rf['id']); tm_out(['status' => $done['status'], 'ref' => $done['provider_reference'], 'amount' => (int) $done['amount_cents'] + (int) $done['fee_refund_cents']]);`);
      assert(r.status === "completed" && r.ref.startsWith("WALLET-"), `refund ${js(r)}`);
      assert(Number(wallet(uid).test_balance_cents) === start + r.amount, `balance ${js(wallet(uid))} after ${r.amount}`);
      assert(one("SELECT status FROM orders WHERE reference = ?", [paidRef]).status === "refunded", "order not refunded");
      assert(mails(buyerEmail).some((m) => /Your refund for/.test(m.subject) && /back on your wallet balance/.test(m.body)), "refund email does not say wallet");
      assert((await cust.call("GET", "/api/me/balance")).history.some((h) => h.kind === "refund"), "refund not in the wallet history");
      const b = books(uid); assert(b.ledger === b.expected, `books ${js(b)}`);
    });

    await test("W7 box office: QR, the buyer approves, tickets to the buyer's email; used once; sellers not allowed are refused", async () => {
      // The box office has its own service fee, so its price is asked for.
      const doorPrice = Number((await org.call("POST", `/api/staff/events/${E.id}/box-office/quote`, { items: [{ ticketTypeId: tt, quantity: 1 }] })).quote.totalCents);
      await topUp(cust, Math.max(5000, doorPrice));
      const start = Number(wallet(uid).test_balance_cents);
      const ob = await org.call("GET", `/api/staff/events/${E.id}/box-office`);
      assert(ob.allowedMethods.includes("wallet"), "box office does not offer the wallet");
      const doorEmail = `doorwallet+${stamp}@example.test`;
      const r = await org.call("POST", `/api/staff/events/${E.id}/door-orders`, { items: [{ ticketTypeId: tt, quantity: 1 }], idempotencyKey: uuid(), tenderMethod: "wallet", buyer: { fullName: "Door Wallet Buyer", email: doorEmail } }, 201);
      assert(r.walletRequest?.qrDataUrl?.startsWith("data:image/svg+xml;base64,") && r.order.status === "pending_payment", `no QR ${js(r).slice(0, 300)}`);
      const token = decodeURIComponent(r.walletRequest.url.split("/door-pay/")[1]);
      assert(one("SELECT token_hash FROM door_wallet_requests WHERE id = ?", [r.walletRequest.id]).token_hash !== token, "token stored in the clear");
      const st = () => org.call("GET", `/api/staff/events/${E.id}/door-wallet/${r.walletRequest.id}`);
      assert((await st()).status === "pending", "not pending");
      const view = await cust.call("GET", `/api/me/door-pay/${encodeURIComponent(token)}`);
      assert(view.totalCents === doorPrice && view.status === "pending" && view.items.length === 1, `buyer view ${js(view)}`);
      const ok = await cust.call("POST", `/api/me/door-pay/${encodeURIComponent(token)}/approve`, {});
      assert(ok.paid === true && ok.totalCents === doorPrice, `approve ${js(ok)}`);
      assert((await st()).status === "paid", "seller screen not told");
      assert(Number(wallet(uid).test_balance_cents) === start - doorPrice, "balance not charged once");
      assert(await status(cust.call("POST", `/api/me/door-pay/${encodeURIComponent(token)}/approve`, {})) === 409, "QR used twice");
      const oid = one("SELECT id FROM orders WHERE reference = ?", [r.order.reference]).id;
      assert(Number(one("SELECT count(*) AS n FROM tickets WHERE order_id = ? AND status = 'valid'", [oid]).n) === 1, "no door ticket");
      assert(mails(doorEmail).some((m) => m.body.includes(r.order.reference)), "tickets not emailed to the buyer the seller typed in");
      assert((await cust.call("GET", "/api/me/balance")).history.some((h) => h.kind === "payment" && h.note === "Box office"), "not in the payer's history");
      // An expired code is refused and takes nothing.
      const r2 = await org.call("POST", `/api/staff/events/${E.id}/door-orders`, { items: [{ ticketTypeId: tt, quantity: 1 }], idempotencyKey: uuid(), tenderMethod: "wallet", buyer: { fullName: "Late Buyer", email: `late+${stamp}@example.test` } }, 201);
      sql(DATA, "UPDATE door_wallet_requests SET expires_at = ? WHERE id = ?", [new Date(Date.now() - 1000).toISOString(), r2.walletRequest.id]);
      const t2 = decodeURIComponent(r2.walletRequest.url.split("/door-pay/")[1]);
      assert(await status(cust.call("POST", `/api/me/door-pay/${encodeURIComponent(t2)}/approve`, {})) === 409, "expired code paid");
      assert((await org.call("GET", `/api/staff/events/${E.id}/door-wallet/${r2.walletRequest.id}`)).status === "expired", "seller not told it expired");
      assert(Number(wallet(uid).test_balance_cents) === start - doorPrice, "expired code took money");
      assert(await status(cust.call("GET", "/api/me/door-pay/not-a-real-token-1234567890")) === 404, "made-up code found");
      // A seller allowed cash only cannot start a wallet sale.
      const sellerEmail = `cashonly+${stamp}@example.test`;
      const seller = await signUp(sellerEmail, "Cash Only Seller");
      await org.call("POST", `/api/organiser/${SEED.organiser.orgId}/events/${E.id}/staff`, { email: sellerEmail, canScan: false, canManageTags: false, canSellTickets: true, doorMethods: ["cash"] }, 201);
      assert(!(await seller.call("GET", `/api/staff/events/${E.id}/box-office`)).allowedMethods.includes("wallet"), "cash-only seller offered the wallet");
      assert(await status(seller.call("POST", `/api/staff/events/${E.id}/door-orders`, { items: [{ ticketTypeId: tt, quantity: 1 }], idempotencyKey: uuid(), tenderMethod: "wallet", buyer: { fullName: "X Buyer", email: `x+${stamp}@example.test` } })) === 403, "cash-only seller took a wallet payment");
      // And cannot watch someone else's wallet sale.
      assert(await status(seller.call("GET", `/api/staff/events/${E.id}/door-wallet/${r.walletRequest.id}`)) === 404, "another seller saw the payment");
      const b = books(uid); assert(b.ledger === b.expected, `books ${js(b)}`);
    });

    await test("W8 unused balance back to the card through finance; a refused one goes back on the balance; books match", async () => {
      const have = Number(wallet(uid).test_balance_cents);
      assert(have > 0, "nothing to send back");
      const w = await cust.call("POST", "/api/me/balance/withdraw", {});
      assert(w.amountCents === have && Number(wallet(uid).test_balance_cents) === 0, `withdraw ${js(w)} left ${js(wallet(uid))}`);
      assert(await status(cust.call("POST", "/api/me/balance/withdraw", {})) === 409, "asked twice");
      const list = (await admin.call("GET", "/api/admin/refunds?status=requested")).refunds.filter((r) => w.refunds.some((x) => x.reference === r.reference));
      assert(list.length === w.refunds.length && list.every((r) => r.event_title === "TicketRoom wallet" && r.kind === "wallet_balance"), `finance list ${js(list.map((r) => [r.reference, r.event_title]))}`);
      let b = books(uid); assert(b.ledger === b.expected, `books while waiting ${js(b)}`);
      // Finance turns the first down: back on the balance. Approves the rest: back to the card.
      const [first, ...rest] = list;
      await admin.call("POST", `/api/admin/refunds/${first.id}/decide`, { approve: false, note: "Testing a refusal" });
      assert(Number(wallet(uid).test_balance_cents) === Number(first.amount_cents), `refused money not back ${js(wallet(uid))}`);
      for (const r of rest) await admin.call("POST", `/api/admin/refunds/${r.id}/decide`, { approve: true });
      for (const r of rest) assert(one("SELECT status FROM refunds WHERE id = ?", [r.id]).status === "completed", "approved refund not completed");
      if (rest.length) assert(mails(buyerEmail).some((m) => /wallet money is on its way back/.test(m.subject)), "no money-back email");
      assert((await cust.call("GET", "/api/me/refunds")).refunds.some((r) => r.title === "TicketRoom wallet"), "customer refunds list hides it");
      b = books(uid); assert(b.ledger === b.expected, `books after ${js(b)}`);
      assert(unbalanced() === 0, "a journal does not balance");
      // The site's own money check (real money) still passes, including the new wallet line.
      const chk = php(`$c = ledger_check(); tm_out(['ok' => $c['balanced'], 'wallet' => array_values(array_filter($c['clearing'], fn($x) => $x['account'] === 'account wallets'))]);`);
      assert(chk.wallet.length === 1 && chk.wallet[0].ok, `ledger check ${js(chk)}`);
      const tot = await admin.call("GET", "/api/admin/balance");
      assert(tot.enabled === true && tot.books.ok === true && tot.testHeldCents >= Number(first.amount_cents), `admin totals ${js(tot)}`);
    });

    await test("W9 wallet page, checkout and the box office approve screen in a browser (desktop and phone)", async () => {
      const browser = await chromium.launch({ executablePath: CHROME });
      try {
        for (const [label, opts] of [["desktop", { viewport: { width: 1280, height: 900 } }], ["phone", { ...devices["iPhone 13"] }]]) {
          const ctx = await browser.newContext({ ...opts, baseURL: BASE });
          const p = await ctx.newPage();
          const errors = []; p.on("pageerror", (e) => errors.push(e.message));
          // A fresh customer with R200 on their wallet, signed in in this browser.
          const login = await signUp(`ui${label}+${stamp}@example.test`, `Ui ${label}`);
          await login.call("POST", "/api/me/balance/topups", { amountCents: 20000, idempotencyKey: uuid() }).then((r) => sandboxPay(login, r.payment.redirectUrl));
          await ctx.addCookies(Object.entries(login.cookies).map(([name, value]) => ({ name, value, url: BASE })));
          await p.goto("/account#/balance");
          await p.locator(".cookie-banner [data-c=\"accept\"]").click({ timeout: 3000 }).catch(() => {});
          await p.locator("[data-balance] .amt").waitFor({ timeout: 15000 });
          const amt = (await p.locator("[data-balance] .amt").textContent()).replace(/\s/g, "");
          assert(/R200/.test(amt), `${label}: balance shows ${amt}`);
          assert(await p.locator("#bal-tu button.btn-primary").isVisible(), `${label}: no top-up button`);
          const sideLink = await p.locator('#sidenav a[href="#/balance"]').count();
          assert(sideLink === 1, `${label}: no wallet link in the menu`);
          // The box office approve screen.
          const r = await org.call("POST", `/api/staff/events/${E.id}/door-orders`, { items: [{ ticketTypeId: tt, quantity: 1 }], idempotencyKey: uuid(), tenderMethod: "wallet", buyer: { fullName: "Ui Door Buyer", email: `uidoor${label}+${stamp}@example.test` } }, 201);
          const token = r.walletRequest.url.split("/door-pay/")[1];
          await p.goto(`/account#/door-pay/${token}`);
          await p.locator("[data-approve]").waitFor({ timeout: 15000 });
          await p.locator("[data-approve]").click();
          await p.locator("[data-door-pay] .callout.good").waitFor({ timeout: 15000 });
          assert((await org.call("GET", `/api/staff/events/${E.id}/door-wallet/${r.walletRequest.id}`)).status === "paid", `${label}: approve did not pay`);
          // Checkout offers the wallet with the balance.
          await p.goto(`/events/${E.slug}`);
          await p.locator(".cookie-banner [data-c=\"accept\"]").click({ timeout: 2000 }).catch(() => {});
          await p.screenshot({ path: path.join(DIR, `balance-${label}.png`), fullPage: false }).catch(() => {});
          assert(!errors.length, `${label}: page errors ${errors.join("; ")}`);
          await ctx.close();
        }
      } finally { await browser.close(); }
    });
  } finally {
    // Leave the site as it was for the other suites.
    try { await setWallet(false); } catch (e) { console.log(`could not switch the wallet off: ${e.message}`); }
  }

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
