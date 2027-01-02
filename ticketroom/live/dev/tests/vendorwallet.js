// Stalls take the TicketRoom wallet, phones only. Against a local instance from dev/serve.sh:
//
//   TR_TEST_ADMIN_PASSWORD=... node ticketroom/live/dev/tests/vendorwallet.js <dir> [port]
//
// V1 off while the TicketRoom wallet is off: no pay codes, a pay code at the
//    till is declined, the stall's QR cannot be paid from it.
// V2 a pay code on the customer's phone pays a stall: balance down once, the
//    vendor's share and the commission booked, the books balance, the till
//    never sees the balance, the customer's statement shows the stall.
// V3 a pay code works once and for two minutes; three tills scanning the same
//    code at the same moment charge once; an unknown code is declined.
// V4 larger amounts need the spending PIN on the till, as with a wristband;
//    a wrong PIN leaves the code usable.
// V5 the stall's QR: a customer without a ticket pays from the TicketRoom
//    wallet on their phone; the till sees APPROVED and no balance.
// V6 a void and an approved refund put the money back on the TicketRoom
//    wallet; the vendor's share and the commission are reversed.
// V7 in a browser (desktop and phone): the wallet page shows a pay code whose
//    picture the till's camera code reads; the till charges it and the phone
//    shows PAID; the stall's QR page approves from the TicketRoom wallet.
// The QR pictures are read with the same jsQR the till uses, so the codes are
// tested as a camera sees them. The wallet is set back as it was at the end.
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
if (!process.argv[2] || !fs.existsSync(path.join(DIR, "seed.json"))) { console.error("usage: vendorwallet.js <dir from serve.sh> [port]"); process.exit(2); }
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
  const password = `Tst-${crypto.randomBytes(12).toString("base64url")}`;
  await c.call("POST", "/api/auth/register", { fullName: name, email, password, marketingOptIn: false, acceptTerms: true }, 201);
  const link = outbox(DATA, email, /#\/verify\/([A-Za-z0-9._~%-]+)/);
  await c.call("POST", "/api/auth/verify-email", { token: decodeURIComponent(link[1]) });
  c.me = (await c.refreshCsrf()).user;
  c.password = password;
  return c;
}
async function sandboxPay(c, redirectUrl, outcome = "paid") {
  const u = new URL(redirectUrl, BASE);
  return c.call("POST", `/api/public/payments/${u.searchParams.get("p")}/sandbox`, { k: u.searchParams.get("k"), outcome });
}
const wallet = (uid) => Number((one("SELECT test_balance_cents FROM account_wallets WHERE user_id = ?", [uid]) || { test_balance_cents: 0 }).test_balance_cents);
// Test money: what the ledger owes the holder must equal the balance.
const books = (uid) => ({ ledger: -Number(one("SELECT COALESCE(SUM(amount_cents),0) AS s FROM ledger_entries WHERE account = ?", [`test:account:${uid}`]).s), balance: wallet(uid) });
const journal = (ref) => sql(DATA, "SELECT e.account, e.amount_cents FROM ledger_entries e JOIN ledger_journals j ON j.id = e.journal_id WHERE j.reference = ? ORDER BY e.id", [ref])
  .map((r) => [r.account, Number(r.amount_cents)]);
const unbalanced = () => Number(one("SELECT count(*) AS n FROM (SELECT journal_id FROM ledger_entries GROUP BY journal_id HAVING SUM(amount_cents) <> 0) x").n);

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  // Reads a QR picture the way the till's camera code does (jsQR).
  const reader = await browser.newPage();
  await reader.goto(`${BASE}/robots.txt`).catch(() => {});
  await reader.addScriptTag({ url: `${BASE}/assets/jsQR.min.js` });
  const readQr = (dataUrl) => reader.evaluate(async (src) => {
    const img = new Image(); img.src = src; await img.decode();
    const c = document.createElement("canvas"); c.width = 480; c.height = 480;
    const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, 480, 480); x.drawImage(img, 0, 0, 480, 480);
    return window.jsQR(x.getImageData(0, 0, 480, 480).data, 480, 480)?.data || null;
  }, dataUrl);

  // A cashless event of its own, on now, with a stall, its till and a menu.
  const ev = php(`$src = row('SELECT * FROM events WHERE id = ?', [${js(SEED.events.paid.id)}]); $id = uuid();
    $src['id'] = $id; $src['slug'] = 'stall-wallet-' . strtolower(random_code(6)); $src['ref'] = new_ref('events'); $src['title'] = 'Stall Wallet Fest';
    $src['cashless_enabled'] = 1; $src['status'] = 'published'; $src['starts_at'] = iso_in(-1800); $src['ends_at'] = iso_in(6 * 3600);
    insert('events', $src);
    tm_out(['id' => $id, 'slug' => $src['slug']]);`);
  const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, process.env.TR_TEST_ADMIN_PASSWORD);
  const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const O = `/api/organiser/${SEED.organiser.orgId}/events/${ev.id}`;
  const v = await org.call("POST", `${O}/vendors`, { name: "Braai Corner", category: "food", firstTill: "Till 1" });
  const vendorId = v.vendor.id;
  const key = v.terminal?.terminalKey || v.terminalKey;
  const H = { "x-terminal-key": key };
  const small = (await org.call("POST", `${O}/vendors/${vendorId}/products`, { name: "Boerie roll", priceCents: 6500 })).product;
  const big = (await org.call("POST", `${O}/vendors/${vendorId}/products`, { name: "Family platter", priceCents: 25000 })).product;
  const ctx = await org.call("GET", "/api/pos/context", undefined, undefined, H);
  const bps = Number(one("SELECT commission_bps FROM vendors WHERE id = ?", [vendorId]).commission_bps);
  const vendorAcct = `test:vendor:${vendorId}:event:${ev.id}`;
  const charge = (tagInput, product = small, extra = {}) => org.call("POST", "/api/pos/sales", { items: [{ productId: product.id, quantity: 1 }], tagInput, idempotencyKey: uuid(), ...extra }, undefined, H);
  // A pay code as the customer opens it, read off its picture.
  const payCode = async (c) => { const r = await c.call("POST", "/api/me/balance/pay-codes", {}); return { ...r, value: await readQr(r.qrDataUrl) }; };
  const tillQr = async (product = small) => {
    const r = await org.call("POST", "/api/pos/qr-intents", { items: [{ productId: product.id, quantity: 1 }] }, undefined, H);
    const url = await readQr(r.qrDataUrl);
    return { ...r, token: decodeURIComponent(String(url).split("/pos-pay/")[1] || "") };
  };

  const before = (await admin.call("GET", "/api/admin/settings")).settings?.accountWallet;
  const setWallet = (enabled) => admin.call("PUT", "/api/admin/settings/accountWallet", { enabled, minTopupCents: 5000, maxTopupCents: 300000, maxBalanceCents: 500000 });
  const topUp = async (c, cents) => { const r = await c.call("POST", "/api/me/balance/topups", { amountCents: cents, idempotencyKey: uuid() }); await sandboxPay(c, r.payment.redirectUrl); };

  const cust = await signUp(`stallpay+${stamp}@example.test`, "Thabo Stall");
  const uid = cust.me.id;
  let sale1, qrSale;
  try {
    await test("V1 off while the TicketRoom wallet is off", async () => {
      await setWallet(false);
      assert(await status(cust.call("POST", "/api/me/balance/pay-codes", {})) === 409, "a pay code was made while the wallet is off");
      const fake = `TRP1.${crypto.randomBytes(24).toString("base64url")}`;
      const s = await charge(fake);
      assert(s.status === "declined" && s.declineReason === "paycode_invalid", `fake code: ${js(s)}`);
      const q = await tillQr();
      assert(q.token.length >= 40, `the till QR did not read: ${js(q).slice(0, 200)}`);
      assert(await status(cust.call("POST", "/api/me/pos-qr-intents/quote", { token: q.token })) === 409, "a customer without a ticket could pay the stall QR while off");
      assert(await status(cust.call("POST", "/api/me/pos-qr-intents/confirm", { token: q.token, idempotencyKey: uuid(), source: "account" })) === 409, "paid from the TicketRoom wallet while off");
      await org.call("POST", `/api/pos/qr-intents/${q.intentId}/cancel`, {}, undefined, H);
      await setWallet(true);
    });

    await test("V2 a pay code pays a stall: balance down once, vendor share and commission booked, books balance, till sees no balance", async () => {
      await topUp(cust, 30000);
      assert(wallet(uid) === 30000, `top-up: ${wallet(uid)}`);
      const pc = await payCode(cust);
      assert(/^TRP1\.[A-Za-z0-9_-]{32}$/.test(pc.value || ""), `pay code picture reads as ${pc.value}`);
      const { value: _v, ...sent } = pc;
      assert(!js(sent).includes(pc.value.slice(5)), "the code itself was sent as text");
      sale1 = await charge(pc.value);
      assert(sale1.status === "confirmed" && sale1.totalCents === 6500 && sale1.paidFrom === "ticketroom_wallet", `sale: ${js(sale1).slice(0, 300)}`);
      assert(sale1.balanceCents === undefined, `the till was shown the balance: ${sale1.balanceCents}`);
      assert(wallet(uid) === 23500, `balance after sale: ${wallet(uid)}`);
      const row = one("SELECT paid_from, test, user_id FROM pos_sales WHERE id = ?", [sale1.id]);
      assert(row.paid_from === "account" && Number(row.test) === 1 && row.user_id === uid, `sale row ${js(row)}`);
      const commission = Math.round((6500 * bps) / 10000);
      const j = Object.fromEntries(journal(sale1.reference));
      assert(j[`test:account:${uid}`] === 6500 && j[vendorAcct] === -(6500 - commission) && (j["test:revenue:cashless_commission"] || 0) === -commission, `split ${js(j)} (bps ${bps})`);
      const b = books(uid);
      assert(b.ledger === b.balance, `books ${js(b)}`);
      assert(unbalanced() === 0, "a journal does not balance");
      const st = await cust.call("GET", `/api/me/balance/pay-codes/${pc.id}`);
      assert(st.status === "used" && st.sale?.vendor === "Braai Corner" && st.sale.totalCents === 6500 && st.balanceCents === 23500, `phone view ${js(st)}`);
      const w = await cust.call("GET", "/api/me/balance");
      assert(w.history[0].kind === "pos_sale" && w.history[0].amountCents === -6500 && w.history[0].note === "Braai Corner", `statement ${js(w.history[0])}`);
      const evHist = php(`tm_out(wallet_history(${js(uid)}, ${js(ev.id)}));`);
      assert(!evHist.some((h) => h.reference === sale1.reference), "the sale shows on the event wallet too");
    });

    await test("V3 a pay code works once and for two minutes; three tills at once charge once; unknown codes declined", async () => {
      const pc1 = await payCode(cust);
      const used = await charge(pc1.value);
      assert(used.status === "confirmed", `second code: ${js(used).slice(0, 200)}`);
      assert(one("SELECT sale_id FROM account_pay_codes WHERE id = ?", [pc1.id]).sale_id === used.id, "code not marked with its sale");
      // The code just used, again.
      const again = await charge(pc1.value);
      assert(again.status === "declined" && again.declineReason === "paycode_expired", `reused code: ${js(again)}`);
      // A new code cancels the old one.
      const a = await payCode(cust); const b = await payCode(cust);
      const old = await charge(a.value);
      assert(old.status === "declined" && old.declineReason === "paycode_expired", `replaced code: ${js(old)}`);
      // Expired.
      const balBefore = wallet(uid);
      sql(DATA, "UPDATE account_pay_codes SET expires_at = ? WHERE id = ?", [new Date(Date.now() - 1000).toISOString(), b.id]);
      const late = await charge(b.value);
      assert(late.status === "declined" && late.declineReason === "paycode_expired", `expired code: ${js(late)}`);
      assert((await cust.call("GET", `/api/me/balance/pay-codes/${b.id}`)).status === "expired", "phone not told it expired");
      // Three tills at the same moment.
      const c = await payCode(cust);
      const tries = await Promise.all([0, 1, 2].map(() => charge(c.value).catch((e) => ({ status: "error", message: e.message }))));
      const ok = tries.filter((t) => t.status === "confirmed");
      assert(ok.length === 1, `charged ${ok.length} times: ${js(tries.map((t) => t.status + ":" + (t.declineReason || t.message || "")))}`);
      assert(tries.every((t) => t.status === "confirmed" || t.declineReason === "paycode_expired" || /409/.test(t.message || "")), `other outcomes ${js(tries)}`);
      assert(wallet(uid) === balBefore - 6500, `balance ${wallet(uid)} vs ${balBefore - 6500}`);
      const unknown = await charge(`TRP1.${crypto.randomBytes(24).toString("base64url")}`);
      assert(unknown.status === "declined" && unknown.declineReason === "paycode_invalid", `unknown: ${js(unknown)}`);
      const bk = books(uid);
      assert(bk.ledger === bk.balance && unbalanced() === 0, `books ${js(bk)}`);
    });

    await test("V4 larger amounts need the spending PIN on the till; a wrong PIN leaves the code usable", async () => {
      assert(25000 >= ctx.limits.pinThresholdCents, `platter under the PIN line ${ctx.limits.pinThresholdCents}`);
      await topUp(cust, 30000);
      const pc = await payCode(cust);
      const noPin = await charge(pc.value, big);
      assert(noPin.status === "declined" && noPin.declineReason === "pin_not_set", `no PIN set: ${js(noPin)}`);
      await cust.call("POST", "/api/auth/me/pin", { pin: "4826", password: cust.password });
      const ask = await charge(pc.value, big);
      assert(ask.declineReason === "pin_required", `PIN not asked: ${js(ask)}`);
      const wrong = await charge(pc.value, big, { pin: "1111" });
      assert(wrong.declineReason === "pin_incorrect", `wrong PIN: ${js(wrong)}`);
      const bal = wallet(uid);
      const right = await charge(pc.value, big, { pin: "4826" });
      assert(right.status === "confirmed" && wallet(uid) === bal - 25000, `right PIN: ${js(right).slice(0, 200)} balance ${wallet(uid)}`);
    });

    await test("V5 the stall's QR: a customer with no ticket pays from the TicketRoom wallet; the till sees APPROVED, no balance", async () => {
      const q = await tillQr();
      const quote = await cust.call("POST", "/api/me/pos-qr-intents/quote", { token: q.token });
      assert(quote.eventWallet === false && quote.accountWallet?.balanceCents === wallet(uid), `quote ${js(quote)}`);
      const viaEvent = await cust.call("POST", "/api/me/pos-qr-intents/confirm", { token: q.token, idempotencyKey: uuid() });
      assert(viaEvent.status === "declined", `event wallet without a ticket: ${js(viaEvent).slice(0, 200)}`);
      const bal = wallet(uid);
      const k = uuid();
      qrSale = await cust.call("POST", "/api/me/pos-qr-intents/confirm", { token: q.token, idempotencyKey: k, source: "account" });
      assert(qrSale.status === "confirmed" && qrSale.paidFrom === "ticketroom_wallet" && qrSale.walletBalanceCents === bal - 6500, `paid ${js(qrSale).slice(0, 300)}`);
      const replay = await cust.call("POST", "/api/me/pos-qr-intents/confirm", { token: q.token, idempotencyKey: k, source: "account" });
      assert(replay.replay === true && wallet(uid) === bal - 6500, "a repeat charged again");
      const till = await org.call("GET", `/api/pos/qr-intents/${q.intentId}`, undefined, undefined, H);
      assert(till.status === "paid" && till.sale?.status === "confirmed" && till.sale.balanceCents === undefined, `till view ${js(till).slice(0, 300)}`);
      const bk = books(uid);
      assert(bk.ledger === bk.balance && unbalanced() === 0, `books ${js(bk)}`);
    });

    await test("V6 a void and an approved refund put the money back on the TicketRoom wallet; the split is reversed", async () => {
      const vendorBefore = Number(one("SELECT COALESCE(SUM(amount_cents),0) AS s FROM ledger_entries WHERE account = ?", [vendorAcct]).s);
      const commBefore = Number(one("SELECT COALESCE(SUM(amount_cents),0) AS s FROM ledger_entries WHERE account = 'test:revenue:cashless_commission'").s);
      const bal = wallet(uid);
      const vd = await org.call("POST", `/api/pos/sales/${qrSale.id}/void`, { reason: "Wrong item rung up" }, undefined, H);
      assert(vd.refund.status === "completed" && vd.sale.status === "reversed", `void ${js(vd).slice(0, 300)}`);
      assert(wallet(uid) === bal + 6500, `after void ${wallet(uid)}`);
      // A refund the organiser approves.
      const rq = await org.call("POST", `/api/pos/sales/${sale1.id}/refund`, { reason: "Roll was cold" }, undefined, H);
      const rid = rq.refund?.id || one("SELECT id FROM refunds WHERE pos_sale_id = ? ORDER BY created_at DESC LIMIT 1", [sale1.id]).id;
      // Whoever asks for a refund cannot approve it: TicketRoom finance does here.
      await admin.call("POST", `/api/admin/refunds/${rid}/decide`, { approve: true });
      assert(one("SELECT status FROM refunds WHERE id = ?", [rid]).status === "completed", "refund not completed");
      assert(wallet(uid) === bal + 13000, `after refund ${wallet(uid)}`);
      const commission = Math.round((6500 * bps) / 10000);
      const vendorAfter = Number(one("SELECT COALESCE(SUM(amount_cents),0) AS s FROM ledger_entries WHERE account = ?", [vendorAcct]).s);
      const commAfter = Number(one("SELECT COALESCE(SUM(amount_cents),0) AS s FROM ledger_entries WHERE account = 'test:revenue:cashless_commission'").s);
      assert(vendorAfter - vendorBefore === 2 * (6500 - commission) && commAfter - commBefore === 2 * commission, `split not reversed: vendor ${vendorAfter - vendorBefore}, commission ${commAfter - commBefore}`);
      const hist = (await cust.call("GET", "/api/me/balance")).history;
      assert(hist.filter((h) => h.kind === "pos_refund").length === 2, `statement ${js(hist.slice(0, 3))}`);
      const bk = books(uid);
      assert(bk.ledger === bk.balance && unbalanced() === 0, `books ${js(bk)}`);
      const checks = php("tm_out(ledger_check());");
      const rows = Array.isArray(checks) ? checks : (checks.checks || checks.accounts || []);
      const bad = rows.filter((r) => r && r.ok === false && /wallet/.test(r.account || ""));
      assert(!bad.length, `wallet checks ${js(bad)}`);
    });

    await test("V7 browser: the pay code picture is read by the till's camera code and the phone shows PAID; the stall QR page pays from the TicketRoom wallet", async () => {
      for (const [label, opts] of [["desktop", { viewport: { width: 1280, height: 900 } }], ["phone", { ...devices["iPhone 13"] }]]) {
        const bctx = await browser.newContext({ ...opts, baseURL: BASE });
        const p = await bctx.newPage();
        const errors = []; p.on("pageerror", (e) => errors.push(e.message));
        const login = await signUp(`stallui${label}+${stamp}@example.test`, `Stall ${label}`);
        await topUp(login, 20000);
        await bctx.addCookies(Object.entries(login.cookies).map(([name, value]) => ({ name, value, url: BASE })));
        await p.goto("/account#/balance");
        await p.locator(".cookie-banner [data-c=\"accept\"]").click({ timeout: 3000 }).catch(() => {});
        await p.locator("[data-balance] .amt").waitFor({ timeout: 15000 });
        await p.locator("[data-paycode]").click({ timeout: 15000 }).catch(async (e) => { await p.screenshot({ path: path.join(DIR, `vendorwallet-${label}-fail.png`) }).catch(() => {}); throw e; });
        const img = p.locator("[data-paycode-box] img.pos-payment-qr");
        await img.waitFor({ timeout: 10000 });
        const value = await readQr(await img.getAttribute("src"));
        assert(/^TRP1\./.test(value || ""), `${label}: the picture reads as ${value}`);
        const s = await charge(value);
        assert(s.status === "confirmed", `${label}: till ${js(s).slice(0, 200)}`);
        await p.locator("[data-pc-paid]").waitFor({ timeout: 10000 });
        const paid = await p.locator("[data-pc-paid]").innerText();
        assert(/Braai Corner/.test(paid), `${label}: paid card says ${paid}`);
        await p.screenshot({ path: path.join(DIR, `vendorwallet-${label}.png`) }).catch(() => {});
        // The stall's QR page.
        const q = await tillQr();
        await p.goto(`/account#/pos-pay/${q.token}`);
        await p.locator("[data-approve]").waitFor({ timeout: 15000 });
        assert(await p.locator("[data-approve]").isEnabled(), `${label}: approve disabled`);
        await p.locator("[data-approve]").click({ timeout: 10000 }).catch(async (e) => { await p.screenshot({ path: path.join(DIR, `vendorwallet-${label}-approve.png`) }).catch(() => {}); throw e; });
        await p.getByText("APPROVED").first().waitFor({ timeout: 10000 });
        assert((await org.call("GET", `/api/pos/qr-intents/${q.intentId}`, undefined, undefined, H)).status === "paid", `${label}: till not paid`);
        assert(!errors.length, `${label}: page errors ${errors.join("; ")}`);
        await bctx.close();
      }
    });
  } finally {
    try { await setWallet(before?.enabled === true); } catch (e) { console.log(`could not set the wallet back: ${e.message}`); }
    await browser.close();
  }

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
