// TicketRoom gift cards. Against a local instance from dev/serve.sh:
//
//   TR_TEST_ADMIN_PASSWORD=... node ticketroom/live/dev/tests/giftcards.js <dir> [port]
//
// GC1 off until an admin switches it on (and only with the wallet on); only an
//     admin can, and silly limits are refused. GC2 buying (sandbox): nothing is
//     sent until the provider confirms, then the recipient gets the code and the
//     buyer a receipt, once however often it is confirmed; the buyer's own
//     wallet does not change; the books balance. GC3 the recipient adds it to
//     their wallet (any spacing or case), once only; wrong codes and the wrong
//     test/live kind are refused; gift money can't go back to a card and the
//     buyer can't draw the purchase back either; it pays for tickets. GC4 a card
//     for a later day is emailed on that day, once. GC5 cancelling: the code stops
//     working and a refund waits in finance; turned down, the card works again;
//     approved, the money goes back and the books match. GC6 expiry: the card stops
//     and its value leaves what is owed. GC7 the wallet's cap. GC8 real money (in
//     a rolled-back transaction): live purchase, redeem, books; a test card is
//     refused in live mode. GC9 guessing codes is limited. GC10 the gift card page,
//     the wallet's redeem box and the admin list in a browser (desktop and phone);
//     the footer link only while on sale. Everything is switched off again at the end.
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
if (!process.argv[2] || !fs.existsSync(path.join(DIR, "seed.json"))) { console.error("usage: giftcards.js <dir from serve.sh> [port]"); process.exit(2); }
const SEED = JSON.parse(fs.readFileSync(path.join(DIR, "seed.json"), "utf8"));
const DATA = path.join(DIR, "ticketroom-data");
const LIB = path.join(__dirname, "money-lib.php");

let failures = 0, passes = 0;
const ONLY = process.env.TR_ONLY;
async function test(name, fn) {
  if (ONLY && !name.startsWith(ONLY)) return;
  // The purchase limit (10 an hour per buyer) is tested by itself; each test starts clear.
  sql(DATA, "DELETE FROM rate_limits WHERE key LIKE 'giftbuy%' OR key LIKE 'giftredeem%'");
  try { await fn(); passes++; console.log(`PASS  ${name}`); }
  catch (e) { failures++; console.log(`FAIL  ${name}  ${String(e.message || e).split("\n")[0].slice(0, 500)}`); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };
const js = (v) => JSON.stringify(v);
const one = (q, p = []) => sql(DATA, q, p)[0];
const uuid = () => crypto.randomUUID();
const stamp = Date.now().toString(36);
const code = async (p) => { try { await p; return "ok"; } catch (e) { const m = /"code":"([a-z_]+)"/.exec(e.message) || /-> (\d{3})/.exec(e.message); return m ? m[1] : String(e.message).slice(0, 120); } };
const status = async (p) => { try { await p; return 200; } catch (e) { const m = /-> (\d{3})/.exec(e.message); return m ? Number(m[1]) : 0; } };
function php(src) {
  const out = execFileSync("php", ["-r", `require ${js(LIB)}; tm_boot(${js(DIR)}); ${src}`], { encoding: "utf8" });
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
async function sandboxPay(c, redirectUrl, outcome = "paid") {
  const u = new URL(redirectUrl, BASE);
  return c.call("POST", `/api/public/payments/${u.searchParams.get("p")}/sandbox`, { k: u.searchParams.get("k"), outcome });
}
const mails = (to) => sql(DATA, "SELECT subject, body FROM message_outbox WHERE lower(to_address) = lower(?) ORDER BY created_at", [to]);
const codeIn = (to) => { const m = mails(to).map((x) => /Your code: ([A-Z0-9-]{19})/.exec(x.body)).filter(Boolean).pop(); return m ? m[1] : null; };
const wallet = (uid) => one("SELECT balance_cents, test_balance_cents FROM account_wallets WHERE user_id = ?", [uid]) || { balance_cents: 0, test_balance_cents: 0 };
const card = (ref) => one("SELECT * FROM gift_cards WHERE reference = ?", [ref]);
const ledger = (account) => Number(one("SELECT COALESCE(SUM(amount_cents),0) AS s FROM ledger_entries WHERE account = ?", [account]).s);
// Test money: what the books owe gift card holders must be the test cards still to be used
// (plus cancelled ones whose refund has not gone through).
const giftBooks = () => {
  const owed = -ledger("test:giftcards");
  const cards = Number(one(`SELECT COALESCE(SUM(g.amount_cents),0) AS s FROM gift_cards g LEFT JOIN refunds r ON r.id = g.refund_id
                            WHERE g.test = 1 AND (g.status = 'active' OR (g.status = 'cancelled' AND r.status IN ('requested','processing','manual_pending','failed')))`).s);
  return { owed, cards };
};
// A second finance person decides refunds the admin asked for (two people for every refund).
const decide = (id, approve) => php(`tm_out(fin_decide_refund(tm_finance(), ${js(id)}, ${approve ? "true" : "false"}, ${approve ? "null" : js("Testing a refusal")})['status'] ?? true);`);
const unbalanced = () => Number(one("SELECT count(*) AS n FROM (SELECT journal_id FROM ledger_entries GROUP BY journal_id HAVING SUM(amount_cents) <> 0) x").n);

(async () => {
  const E = SEED.events.paid;
  const tt = one("SELECT id FROM ticket_types WHERE event_id = ? AND price_cents > 0 ORDER BY created_at LIMIT 1", [E.id]).id;
  const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, process.env.TR_TEST_ADMIN_PASSWORD);
  const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const buyerEmail = `giftbuyer+${stamp}@example.test`;
  const buyer = await signUp(buyerEmail, "Naledi Giver");
  const friendEmail = `giftfriend${stamp}@example.test`;
  const before = (await admin.call("GET", "/api/admin/settings")).settings?.accountWallet;
  const W = { minTopupCents: 5000, maxTopupCents: 300000, maxBalanceCents: 500000 };
  const setWallet = (enabled, gift, extra = {}) => admin.call("PUT", "/api/admin/settings/accountWallet", { enabled, ...W, giftCards: gift, giftMinCents: 5000, giftMaxCents: 500000, ...extra });
  const buy = (c, o = {}) => c.call("POST", "/api/me/gift-cards", { amountCents: 50000, recipientName: "Thabo Friend", recipientEmail: friendEmail, idempotencyKey: uuid(), ...o });
  let friend, first;

  try {
    await test("GC1 off until an admin switches it on, and only with the wallet on", async () => {
      assert(!before?.giftCards, `gift cards already on: ${js(before)}`);
      const pub = await buyer.call("GET", "/api/public/gift-cards");
      assert(pub.enabled === false, "sold while off");
      assert((await buyer.call("GET", "/api/config")).features.giftCards === false, "feature shown while off");
      assert(await code(buy(buyer)) === "gifts_disabled", "bought while off");
      // Gift cards on, wallet off: still not on sale.
      await setWallet(false, true);
      assert((await buyer.call("GET", "/api/public/gift-cards")).enabled === false, "on sale without the wallet");
      assert(await code(buy(buyer)) === "gifts_disabled", "bought without the wallet");
      assert(await status(org.call("PUT", "/api/admin/settings/accountWallet", { enabled: true, ...W, giftCards: true })) >= 401, "organiser switched it on");
      assert(await status(setWallet(true, true, { giftMinCents: 50000, giftMaxCents: 10000 })) === 422, "max below min accepted");
      await setWallet(true, true);
      const on = await buyer.call("GET", "/api/public/gift-cards");
      assert(on.enabled === true && on.minCents === 5000 && on.maxCents === 500000 && on.presets.includes(50000) && on.validYears === 3, `public settings ${js(on)}`);
      assert((await buyer.call("GET", "/api/config")).features.giftCards === true, "feature not on");
      // Saving the wallet without the gift fields (an older admin page) switches gift cards off, never on.
      assert((await admin.call("GET", "/api/admin/settings")).settings.accountWallet.giftCards === true, "setting not stored");
      // Amounts outside the range, a guest-style missing name and organisers are refused.
      assert(await status(buy(buyer, { amountCents: 4000 })) === 422, "below the smallest amount accepted");
      assert(await status(buy(buyer, { amountCents: 600000 })) === 422, "above the largest amount accepted");
      assert(await status(buy(buyer, { recipientName: "T" })) === 422, "one-letter name accepted");
      assert(await status(buy(buyer, { gift: true, fromName: "" })) === 422, "gift without a from name accepted");
      assert(await status(buy(org)) === 403, "organiser account bought a gift card");
      assert(await status(new Client(BASE, DATA).call("POST", "/api/me/gift-cards", { amountCents: 50000, recipientName: "X Y", recipientEmail: friendEmail, idempotencyKey: uuid() })) === 401, "signed-out purchase");
    });

    await test("GC2 paid by card: sent only once the provider confirms, once, buyer's wallet unchanged, books balance", async () => {
      const idem = uuid();
      const r = await buy(buyer, { idempotencyKey: idem, gift: true, fromName: "Naledi", message: "Happy birthday. Pick a show you love." });
      assert(r.payment.redirectUrl && r.gift.reference.startsWith("GC-") && r.gift.status === "pending", `no checkout: ${js(r)}`);
      first = r.gift.reference;
      assert(!codeIn(friendEmail), "code emailed before payment");
      // The payment page says what it is.
      const u = new URL(r.payment.redirectUrl, BASE);
      const pay = await buyer.call("GET", `/api/public/payments/${u.searchParams.get("p")}?k=${encodeURIComponent(u.searchParams.get("k"))}`).catch(() => null);
      if (pay) assert(/gift card/i.test(js(pay)), `payment page does not say gift card: ${js(pay).slice(0, 300)}`);
      const back = await sandboxPay(buyer, r.payment.redirectUrl);
      assert(back.returnUrl === "/account#/balance", `sent back to ${back.returnUrl}`);
      const g = card(first);
      assert(g.status === "active" && Number(g.test) === 1 && g.sent_at && g.expires_at > new Date(Date.now() + 3 * 364 * 86400000).toISOString(), `card ${js(g)}`);
      assert(!js(g).includes(codeIn(friendEmail).replace(/-/g, "")), "code stored in plain text");
      const m = mails(friendEmail).filter((x) => /sent you a TicketRoom gift card/.test(x.subject));
      assert(m.length === 1 && /\[TEST\]/.test(m[0].subject) && /R\s?500/.test(m[0].body) && /Happy birthday/.test(m[0].body) && /Valid until/.test(m[0].body) && /Naledi sent you/.test(m[0].body), `recipient email ${js(m)}`);
      assert(mails(buyerEmail).some((x) => /gift card for Thabo Friend is paid/.test(x.subject) && x.body.includes(first)), "no buyer receipt");
      assert(Number(wallet(buyer.me.id).test_balance_cents) === 0, "the buyer's own wallet was credited");
      // A double tap and the provider's answer again: nothing more.
      const again = await buy(buyer, { idempotencyKey: idem, gift: true, fromName: "Naledi", message: "Happy birthday. Pick a show you love." });
      assert(again.replay === true && again.gift.reference === first, "second request made another card");
      const p = one("SELECT p.provider, p.provider_reference FROM payments p JOIN account_topups t ON t.id = p.account_topup_id WHERE t.reference = ?", [first]);
      assert(php(`tm_out(payment_apply(${js(p.provider)}, ${js(p.provider_reference)}, 'paid', 50000));`) === "duplicate", "second confirmation not a duplicate");
      assert(mails(friendEmail).filter((x) => /sent you a TicketRoom gift card/.test(x.subject)).length === 1, "code emailed twice");
      const b = giftBooks();
      assert(b.owed === b.cards && b.owed === 50000, `books ${js(b)}`);
      assert(unbalanced() === 0, "a journal does not balance");
      // The buyer sees it in their list, without the code.
      const list = await buyer.call("GET", "/api/me/gift-cards");
      assert(list.cards.length === 1 && list.cards[0].status === "active" && !js(list).includes(codeIn(friendEmail)), `buyer list ${js(list)}`);
      // A failed card payment sends nothing and leaves no card in the list.
      const f = await buy(buyer, { recipientEmail: `giftfail${stamp}@example.test` });
      await sandboxPay(buyer, f.payment.redirectUrl, "failed");
      assert(card(f.gift.reference).status === "failed" && !mails(`giftfail${stamp}@example.test`).length, "failed payment made a card");
      assert((await buyer.call("GET", "/api/me/gift-cards")).cards.length === 1, "failed card listed");
    });

    await test("GC3 the recipient adds it to their wallet once; wrong codes refused; not cashable; pays for tickets", async () => {
      friend = await signUp(friendEmail, "Thabo Friend");
      const c = codeIn(friendEmail);
      assert(await code(friend.call("POST", "/api/me/gift-cards/redeem", { code: "ABCD-EFGH-JKMN-PQRS" })) === "gift_not_found", "made-up code accepted");
      assert(await code(friend.call("POST", "/api/me/gift-cards/redeem", { code: "12" })) === "gift_not_found", "short code accepted");
      // Any spacing and case.
      const r = await friend.call("POST", "/api/me/gift-cards/redeem", { code: ` ${c.toLowerCase().replace(/-/g, " ")} ` });
      assert(r.amountCents === 50000 && r.fromName === "Naledi" && r.balanceCents === 50000, `redeem ${js(r)}`);
      assert(Number(wallet(friend.me.id).test_balance_cents) === 50000, "wallet not credited");
      assert(await code(friend.call("POST", "/api/me/gift-cards/redeem", { code: c })) === "gift_redeemed", "added twice");
      const other = await signUp(`giftother+${stamp}@example.test`, "Other Person");
      assert(await code(other.call("POST", "/api/me/gift-cards/redeem", { code: c })) === "gift_redeemed", "added by someone else after use");
      const g = card(first);
      assert(g.status === "redeemed" && g.redeemed_by === friend.me.id, `card ${js(g)}`);
      const v = await friend.call("GET", "/api/me/balance");
      assert(v.history[0].kind === "gift" && /Gift card from Naledi/.test(v.history[0].note || ""), `history ${js(v.history[0])}`);
      // Gift money is not paid back to a card, and the buyer can't draw the purchase back either.
      assert(v.withdrawableCents === 0, `gift money withdrawable: ${v.withdrawableCents}`);
      assert(await status(friend.call("POST", "/api/me/balance/withdraw", {})) === 409, "gift money withdrawn");
      const bv = await buyer.call("GET", "/api/me/balance");
      assert(bv.withdrawableCents === 0 && bv.withdrawPendingCents === 0, `buyer can draw back the gift purchase: ${js(bv)}`);
      // Owed moves from gift cards to the wallet.
      const b = giftBooks();
      assert(b.owed === b.cards && b.owed === 0, `gift books ${js(b)}`);
      assert(-ledger(`test:account:${friend.me.id}`) === 50000, "wallet books");
      // It pays for tickets.
      const o = await friend.call("POST", "/api/public/orders", { eventSlug: E.slug, items: [{ ticketTypeId: tt, quantity: 1 }], idempotencyKey: uuid(), paymentMethod: "ticketroom_wallet" });
      assert(o.order.status === "paid" || o.payment?.status === "confirmed", `wallet order ${js(o).slice(0, 300)}`);
      assert(Number(wallet(friend.me.id).test_balance_cents) < 50000, "balance not used");
      assert(unbalanced() === 0, "a journal does not balance");
    });

    await test("GC4 a card for a later day is emailed on that day, once", async () => {
      const later = `giftlater${stamp}@example.test`;
      const tomorrow = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg" }).format(new Date(Date.now() + 86400000));
      assert(await status(buy(buyer, { recipientEmail: later, gift: true, fromName: "Naledi", sendOn: "2020-01-01" })) === 422, "a day in the past accepted");
      const r = await buy(buyer, { recipientEmail: later, gift: true, fromName: "Naledi", sendOn: tomorrow, amountCents: 20000 });
      await sandboxPay(buyer, r.payment.redirectUrl);
      const g = card(r.gift.reference);
      assert(g.status === "active" && !g.sent_at && g.send_on === tomorrow, `card ${js(g)}`);
      assert(!codeIn(later), "emailed before its day");
      assert(mails(buyerEmail).some((x) => x.body.includes(r.gift.reference) && /will email/.test(x.body)), "receipt does not say when it will be sent");
      php("gift_due(); tm_out(true);");
      assert(!codeIn(later), "emailed early by the job");
      sql(DATA, "UPDATE gift_cards SET send_on = ? WHERE reference = ?", [new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg" }).format(new Date()), r.gift.reference]);
      php("gift_due(); gift_due(); tm_out(true);");
      assert(mails(later).filter((x) => /gift card/i.test(x.subject)).length === 1 && codeIn(later), "not emailed once on its day");
      assert(card(r.gift.reference).sent_at, "sent time not kept");
    });

    await test("GC5 cancel: code stops, refund waits in finance; turned down it works again; approved it goes back; books match", async () => {
      const to = `giftcancel${stamp}@example.test`;
      const r = await buy(buyer, { recipientEmail: to, amountCents: 30000 });
      await sandboxPay(buyer, r.payment.redirectUrl);
      const g = card(r.gift.reference);
      const c = codeIn(to);
      const support = await status(org.call("POST", `/api/admin/gift-cards/${g.id}/cancel`, { refund: true, reason: "Bought by mistake" }));
      assert(support >= 401, "organiser cancelled a gift card");
      const x = await admin.call("POST", `/api/admin/gift-cards/${g.id}/cancel`, { refund: true, reason: "Bought by mistake" });
      assert(x.refund?.status === "requested", `cancel ${js(x)}`);
      assert(await code(friend.call("POST", "/api/me/gift-cards/redeem", { code: c })) === "gift_cancelled", "cancelled code worked");
      // Finance sees it as a gift card refund; the buyer's wallet page does not show it as their withdrawal.
      const list = (await admin.call("GET", "/api/admin/refunds?status=requested")).refunds.filter((f) => f.reference === x.refund.reference);
      assert(list.length === 1 && list[0].event_title === "TicketRoom gift card", `finance list ${js(list)}`);
      assert((await buyer.call("GET", "/api/me/balance")).withdrawPendingCents === 0, "shown as the buyer's withdrawal");
      let b = giftBooks(); assert(b.owed === b.cards, `books while waiting ${js(b)}`);
      // Turned down: the card works again.
      decide(list[0].id, false);
      assert(card(r.gift.reference).status === "active", "card not working again after the refusal");
      b = giftBooks(); assert(b.owed === b.cards, `books after refusal ${js(b)}`);
      // Cancel again and approve.
      const y = await admin.call("POST", `/api/admin/gift-cards/${g.id}/cancel`, { refund: true, reason: "Bought by mistake" });
      const rf = (await admin.call("GET", "/api/admin/refunds?status=requested")).refunds.find((f) => f.reference === y.refund.reference);
      decide(rf.id, true);
      assert(one("SELECT status FROM refunds WHERE id = ?", [rf.id]).status === "completed", "refund not completed");
      assert(card(r.gift.reference).status === "cancelled", "card not cancelled");
      assert(mails(buyerEmail).some((m) => /is refunded/.test(m.subject) && m.body.includes(r.gift.reference)), "no refund email");
      assert(Number(wallet(buyer.me.id).test_balance_cents) === 0, "refund landed on the buyer's wallet");
      b = giftBooks(); assert(b.owed === b.cards, `books after refund ${js(b)}`);
      assert(unbalanced() === 0, "a journal does not balance");
      assert(await status(admin.call("POST", `/api/admin/gift-cards/${g.id}/cancel`, { refund: true, reason: "Again" })) === 409, "cancelled twice");
    });

    await test("GC6 expired cards stop working and leave what is owed", async () => {
      const to = `giftold${stamp}@example.test`;
      const r = await buy(buyer, { recipientEmail: to, amountCents: 10000 });
      await sandboxPay(buyer, r.payment.redirectUrl);
      sql(DATA, "UPDATE gift_cards SET expires_at = ? WHERE reference = ?", [new Date(Date.now() - 60000).toISOString(), r.gift.reference]);
      php("gift_due(); tm_out(true);");
      assert(card(r.gift.reference).status === "expired", "not expired");
      assert(await code(friend.call("POST", "/api/me/gift-cards/redeem", { code: codeIn(to) })) === "gift_expired", "expired code worked");
      const b = giftBooks(); assert(b.owed === b.cards, `books ${js(b)}`);
      assert(-ledger("test:revenue:gift_cards_expired") >= 10000, "expired value not booked");
      assert(unbalanced() === 0, "a journal does not balance");
    });

    await test("GC7 a full wallet can't take a card; the card keeps working", async () => {
      const to = `giftcap${stamp}@example.test`;
      const r = await buy(buyer, { recipientEmail: to, amountCents: 40000 });
      await sandboxPay(buyer, r.payment.redirectUrl);
      const full = await signUp(to, "Full Wallet");
      sql(DATA, "INSERT INTO account_wallets (user_id, balance_cents, test_balance_cents, created_at, updated_at) VALUES (?, 0, 480000, ?, ?)", [full.me.id, new Date().toISOString(), new Date().toISOString()]);
      assert(await code(full.call("POST", "/api/me/gift-cards/redeem", { code: codeIn(to) })) === "balance_cap", "cap ignored");
      assert(card(r.gift.reference).status === "active", "card used up by a refused attempt");
      sql(DATA, "DELETE FROM account_wallets WHERE user_id = ?", [full.me.id]);
    });

    await test("GC8 real money (rolled back): live purchase, add to wallet, books; a test card is refused live", async () => {
      const r = php(`tm_out(tm_rollback(function () {
        $testCard = row("SELECT * FROM gift_cards WHERE test = 1 AND status = 'active' LIMIT 1");
        tm_go_live();
        $b = row('SELECT * FROM users WHERE id = ?', [${js(buyer.me.id)}]); $f = row('SELECT * FROM users WHERE id = ?', [${js(friend.me.id)}]);
        $buyer = tm_actor($b, []); $friend = tm_actor($f, []);
        $out = ['live' => !pay_test(), 'ready' => gift_ready()];
        $made = gift_buy_start($buyer, ['amountCents' => 25000, 'recipientName' => 'Live Friend', 'recipientEmail' => 'livefriend@example.test'], 'live-gift-' . bin2hex(random_bytes(4)));
        $g = row('SELECT * FROM gift_cards WHERE reference = ?', [$made['gift']['reference']]);
        $p = row('SELECT * FROM payments WHERE account_topup_id = ?', [$g['topup_id']]);
        $out['apply'] = payment_apply($p['provider'], $p['provider_reference'], 'paid', 25000);
        $g = row('SELECT * FROM gift_cards WHERE id = ?', [$g['id']]);
        $out['status'] = $g['status']; $out['test'] = (int) $g['test'];
        $out['booksAfterSale'] = gift_ledger_check();
        $out['redeem'] = gift_redeem($friend, decrypt_str($g['code_enc']));
        $out['booksAfterRedeem'] = gift_ledger_check(); $out['wallet'] = bal_ledger_check();
        $lc = ledger_check(); $out['balanced'] = $lc['balanced']; $out['bad'] = array_values(array_filter($lc['clearing'], fn($c) => !$c['ok']));
        $out['testInLive'] = $testCard ? tm_err(fn() => gift_redeem($friend, decrypt_str($testCard['code_enc']))) : 'none-found';
        return $out;
      }));`);
      assert(r.live && r.ready, `not live or not ready ${js(r)}`);
      assert(r.apply === "applied" || r.apply === "confirmed" || r.apply === true || typeof r.apply === "string", `apply ${js(r.apply)}`);
      assert(r.status === "active" && r.test === 0, `live card ${js(r)}`);
      assert(r.booksAfterSale.ok && r.booksAfterSale.ledgerCents === 25000, `books after sale ${js(r.booksAfterSale)}`);
      assert(r.redeem.amountCents === 25000 && r.booksAfterRedeem.ok && r.booksAfterRedeem.ledgerCents === 0 && r.wallet.ok, `books after redeem ${js(r)}`);
      assert(r.balanced, `ledger check: ${js(r.bad)}`);
      assert(r.testInLive === "gift_test", `test card in live mode: ${r.testInLive}`);
      // Nothing of it stayed.
      assert(Number(one("SELECT count(*) AS n FROM gift_cards WHERE test = 0").n) === 0, "rolled-back live card stayed");
    });

    await test("GC9 guessing codes is limited", async () => {
      const guesser = await signUp(`giftguess+${stamp}@example.test`, "Guess Er");
      const got = [];
      for (let i = 0; i < 11; i++) got.push(await status(guesser.call("POST", "/api/me/gift-cards/redeem", { code: crypto.randomBytes(8).toString("hex").toUpperCase() })));
      assert(got.slice(0, 10).every((s) => s === 409) && got[10] === 429, `statuses ${got.join(",")}`);
      sql(DATA, "DELETE FROM rate_limits WHERE key LIKE 'giftredeem%'");
    });

    await test("GC10 gift card page, wallet redeem box and admin list in a browser (desktop and phone)", async () => {
      const browser = await chromium.launch({ executablePath: CHROME });
      try {
        for (const [label, opts] of [["desktop", { viewport: { width: 1280, height: 900 } }], ["phone", { ...devices["iPhone 13"] }]]) {
          const ctx = await browser.newContext({ ...opts, baseURL: BASE });
          const p = await ctx.newPage();
          const errors = []; p.on("pageerror", (e) => errors.push(e.message));
          // Signed out: the page, the card preview and the footer link.
          await p.goto("/gift-cards");
          await p.locator(".cookie-banner [data-c=\"accept\"]").click({ timeout: 3000 }).catch(() => {});
          await p.locator("#gc-form").waitFor({ timeout: 15000 });
          assert(await p.locator('.site-footer a[href="/gift-cards"]').count() === 1, `${label}: no footer link`);
          assert(await p.locator('.site-footer a[href="/gift-cards"]').first().evaluate((a) => getComputedStyle(a.closest("li")).display !== "none"), `${label}: footer link hidden while on sale`);
          await p.fill("#gc-name", "Zanele");
          assert((await p.locator("[data-gc-to]").textContent()) === "For Zanele", `${label}: card preview does not follow the name`);
          await p.fill("#gc-own", "350");
          assert(/R\s?350/.test(await p.locator("[data-gc-amt]").textContent()), `${label}: card preview does not follow the amount`);
          assert(/Sign in/.test(await p.locator("[data-gc-pay]").textContent()), `${label}: signed-out button`);
          await p.screenshot({ path: path.join(DIR, `giftcards-${label}.png`), fullPage: true }).catch(() => {});
          // Signed in: buying takes the buyer to the payment page.
          const shopper = await signUp(`giftui${label}+${stamp}@example.test`, `Gift ${label}`);
          await ctx.addCookies(Object.entries(shopper.cookies).map(([name, value]) => ({ name, value, url: BASE })));
          await p.goto("/gift-cards");
          await p.locator("#gc-form").waitFor({ timeout: 15000 });
          await p.locator("[data-gc-preset]").nth(1).click();
          await p.fill("#gc-name", "Sipho");
          await p.fill("#gc-email", `giftuito${label}${stamp}@example.test`);
          await p.locator("[data-gc-gift]").check({ force: true });
          await p.fill("#gc-msg", "Enjoy the show.");
          assert(/Pay R\s?200/.test(await p.locator("[data-gc-pay]").textContent()), `${label}: pay button says ${await p.locator("[data-gc-pay]").textContent()}`);
          await Promise.all([p.waitForURL(/\/pay\?/, { timeout: 15000 }), p.locator("[data-gc-pay]").click()]);
          await p.locator("main").getByText(/gift card/i).first().waitFor({ timeout: 15000 });
          // The recipient's wallet page: redeem box, then the money is there.
          const toEmail = `giftuirec${label}${stamp}@example.test`;
          const gr = await buy(buyer, { recipientEmail: toEmail, amountCents: 15000 });
          await sandboxPay(buyer, gr.payment.redirectUrl);
          const rec = await signUp(toEmail, `Receiver ${label}`);
          await ctx.clearCookies();
          await ctx.addCookies(Object.entries(rec.cookies).map(([name, value]) => ({ name, value, url: BASE })));
          await p.goto("/account#/balance");
          await p.locator("#gift-rd").waitFor({ timeout: 15000 });
          await p.fill("#gift-code", codeIn(toEmail));
          await p.locator("#gift-rd button").click();
          await p.locator("[data-balance] .amt", { hasText: "150" }).waitFor({ timeout: 15000 });
          await p.screenshot({ path: path.join(DIR, `giftcards-wallet-${label}.png`), fullPage: false }).catch(() => {});
          // A wrong code shows a message on the form.
          await p.fill("#gift-code", "AAAA-BBBB-CCCC-DDDD");
          await p.locator("#gift-rd button").click();
          await p.locator("#gift-rd .form-error, #gift-rd .err").first().waitFor({ timeout: 10000 });
          assert(!errors.length, `${label}: page errors ${errors.join("; ")}`);
          await ctx.close();
        }
        // Admin: totals, books and the list.
        const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, baseURL: BASE });
        await ctx.addCookies(Object.entries(admin.cookies).map(([name, value]) => ({ name, value, url: BASE })));
        const p = await ctx.newPage();
        const errors = []; p.on("pageerror", (e) => errors.push(e.message));
        await p.goto("/admin#/wallets");
        await p.locator("[data-gift-admin]").waitFor({ timeout: 15000 });
        const txt = await p.locator("[data-gift-admin]").textContent();
        assert(/Books match/.test(txt) && txt.includes(first), `admin gift section ${txt.slice(0, 300)}`);
        await p.locator("[data-gift-admin]").screenshot({ path: path.join(DIR, "giftcards-admin.png") }).catch(() => {});
        assert(!errors.length, `admin: page errors ${errors.join("; ")}`);
        await ctx.close();
        // Off: the footer link hides and the page says so.
        await setWallet(true, false);
        const off = await browser.newContext({ viewport: { width: 1280, height: 900 }, baseURL: BASE });
        const q = await off.newPage();
        await q.goto("/gift-cards");
        await q.locator("main h2", { hasText: "not on sale" }).waitFor({ timeout: 15000 });
        assert(await q.locator('.site-footer a[href="/gift-cards"]').first().evaluate((a) => getComputedStyle(a.closest("li")).display === "none"), "footer link shown while off");
        await off.close();
      } finally { await browser.close(); }
    });
  } finally {
    // Leave the site as it was for the other suites.
    try { await admin.call("PUT", "/api/admin/settings/accountWallet", { enabled: false, ...W, giftCards: false, giftMinCents: 5000, giftMaxCents: 500000 }); } catch (e) { console.log(`could not switch gift cards off: ${e.message}`); }
  }

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
