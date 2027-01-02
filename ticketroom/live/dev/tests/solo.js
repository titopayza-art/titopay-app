// Running TicketRoom alone. Against a local instance from dev/serve.sh:
//
//   TR_TEST_ADMIN_PASSWORD=... node ticketroom/live/dev/tests/solo.js <dir> [port]
//
// SL1 staff file (Staff & roles): admins save and read it; dates and phone
//     numbers are checked; finance can't see it; only the owner edits the
//     owner's file; the audit log names the fields, never what they say.
// SL2 Autopilot's refund checks: Looks right only when every check passes.
// SL3 Autopilot's payout checks: verified, covered, same bank account, no refunds waiting.
// SL4 cash-outs: the only person in finance gives the second approval
//     themselves an hour after the first; with a colleague, the colleague does.
// SL5 daily summary: yesterday's money every day, team checks on Mondays.
// SL6 in a browser: the staff file dialog saves; refunds and payouts show the checks (desktop and phone).
// People and refunds made here are switched off or set aside at the end.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const { chromium, devices } = require("playwright");
const { Client, ADMIN_EMAIL, sql } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = process.argv[3] || "8640";
const BASE = `http://localhost:${PORT}`;
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
if (!process.argv[2] || !fs.existsSync(path.join(DIR, "seed.json"))) { console.error("usage: solo.js <dir from serve.sh> [port]"); process.exit(2); }
const SEED = JSON.parse(fs.readFileSync(path.join(DIR, "seed.json"), "utf8"));
const DATA = path.join(DIR, "ticketroom-data");
const LIB = path.join(__dirname, "money-lib.php");

let failures = 0, passes = 0;
const ONLY = process.env.TR_ONLY;
async function test(name, fn) {
  if (ONLY && !name.startsWith(ONLY)) return;
  try { await fn(); passes++; console.log(`PASS  ${name}`); }
  catch (e) { failures++; console.log(`FAIL  ${name}  ${process.env.TR_FULL ? String(e.message || e) : String(e.message || e).split("\n")[0].slice(0, 500)}`); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };
const js = (v) => JSON.stringify(v);
const errOf = async (p) => { try { await p; return "allowed"; } catch (e) { return String(e.message || e); } };
function php(code) {
  let out;
  try { out = execFileSync("php", ["-r", `require ${js(LIB)}; tm_boot(${js(DIR)}); ${code}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); }
  catch (e) { throw new Error(`PHP failed: ${String(e.stdout || "").slice(-600)} ${String(e.stderr || "").slice(-600)}`.replace(/\s+/g, " ")); }
  const m = out.match(/@@TM@@(.*)\n?$/m);
  if (!m) throw new Error(`PHP gave no result: ${out.slice(0, 500)}`);
  return JSON.parse(m[1]);
}
// A staff account with a known password, committed (switched off at the end).
const made = [];
function staff(role, name) {
  const pw = `Solo-${crypto.randomBytes(9).toString("base64url")}`;
  const r = php(`$now = now_iso(); $em = 'solo.${role}+' . bin2hex(random_bytes(4)) . '@example.test';
    $u = insert('users', ['id' => uuid(), 'email' => $em, 'email_key' => email_key($em), 'full_name' => ${js(name)}, 'password_hash' => hash_secret(${js(pw)}), 'status' => 'active',
      'account_type' => 'staff', 'email_verified_at' => $now, 'created_at' => $now, 'updated_at' => $now]);
    q('INSERT INTO platform_roles (user_id, role, granted_at) VALUES (?,?,?)', [$u['id'], ${js(role)}, $now]); tm_out(['id' => $u['id'], 'email' => $em]);`);
  made.push(r.id);
  return { ...r, pw };
}

(async () => {
  const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, process.env.TR_TEST_ADMIN_PASSWORD);
  const ownerId = php(`tm_out(adm_owner_id());`);
  let member, refundId;
  try {
    await test("SL1 staff file: saved and read by admins, checked, hidden from finance, owner's own, audit names fields only", async () => {
      member = staff("support", "Solo Support");
      const list0 = (await admin.call("GET", "/api/admin/staff")).staff.find((s) => s.id === member.id);
      assert(list0 && list0.job_title === null, `new person has a job title ${js(list0)}`);
      const empty = (await admin.call("GET", `/api/admin/staff/${member.id}/file`)).file;
      assert(empty.jobTitle === null && empty.notes === null && empty.addedAt, `empty file ${js(empty)}`);
      const body = { jobTitle: "Customer care", startedOn: "2026-11-02", phone: "+27 82 555 0101", emergencyContact: "Thandi Mokoena 082 555 0102", notes: "Contract signed.\nLeave: 2 days in December." };
      await admin.call("PUT", `/api/admin/staff/${member.id}/file`, body);
      const f = (await admin.call("GET", `/api/admin/staff/${member.id}/file`)).file;
      for (const k of Object.keys(body)) assert(f[k] === body[k], `${k}: ${js(f[k])}`);
      assert((await admin.call("GET", "/api/admin/staff")).staff.find((s) => s.id === member.id).job_title === "Customer care", "job title not in the team list");
      const a = sql(DATA, "SELECT details FROM audit_log WHERE action = 'staff.file_updated' AND entity_id = ? ORDER BY id DESC LIMIT 1", [member.id])[0];
      const d = typeof a.details === "string" ? a.details : js(a.details);
      assert(d.includes("phone") && d.includes("notes") && !d.includes("555") && !d.includes("Thandi"), `audit details ${d}`);
      // Saving the same file again changes nothing and adds no audit line.
      const n = () => sql(DATA, "SELECT count(*) AS n FROM audit_log WHERE action = 'staff.file_updated' AND entity_id = ?", [member.id])[0].n;
      const before = n(); await admin.call("PUT", `/api/admin/staff/${member.id}/file`, body);
      assert(n() === before, "an unchanged save was audited");
      // Clearing a field.
      await admin.call("PUT", `/api/admin/staff/${member.id}/file`, { ...body, phone: "" });
      assert((await admin.call("GET", `/api/admin/staff/${member.id}/file`)).file.phone === null, "phone not cleared");
      for (const [bad, field] of [[{ startedOn: "2026-02-30" }, "startedOn"], [{ startedOn: "next week" }, "startedOn"], [{ phone: "call me" }, "phone"], [{ jobTitle: "x".repeat(81) }, "jobTitle"]]) {
        const e = await errOf(admin.call("PUT", `/api/admin/staff/${member.id}/file`, { ...body, ...bad }));
        assert(/-> 422/.test(e) && e.includes(field), `${js(bad)}: ${e}`);
      }
      assert(/-> 404/.test(await errOf(admin.call("GET", `/api/admin/staff/${crypto.randomUUID()}/file`))), "unknown person");
      const fin = staff("finance", "Solo Finance");
      const fc = new Client(BASE, DATA); await fc.staffLogin(fin.email, fin.pw);
      assert(/-> 403/.test(await errOf(fc.call("GET", `/api/admin/staff/${member.id}/file`))), "finance read a staff file");
      assert(/-> 403/.test(await errOf(fc.call("PUT", `/api/admin/staff/${member.id}/file`, body))), "finance wrote a staff file");
      php(`q("UPDATE users SET status = 'suspended' WHERE id = ?", [${js(fin.id)}]); tm_out(true);`);
      // Another admin can't edit the owner's file; the owner can.
      const adm2 = staff("admin", "Solo Admin Two");
      const ac = new Client(BASE, DATA); await ac.staffLogin(adm2.email, adm2.pw);
      assert(/-> 403/.test(await errOf(ac.call("PUT", `/api/admin/staff/${ownerId}/file`, { jobTitle: "Not mine" }))), "another admin edited the owner's file");
      assert((await ac.call("GET", `/api/admin/staff/${member.id}/file`)).file.jobTitle === "Customer care", "second admin cannot read");
      php(`q("UPDATE users SET status = 'suspended' WHERE id = ?", [${js(adm2.id)}]); tm_out(true);`);
    });

    await test("SL2 Autopilot's refund checks: Looks right only when every check passes", async () => {
      const r = php(`tm_out(tm_rollback(function () {
        $a = tm_admin(); $now = now_iso();
        $rf = function (array $o, string $kind, int $cents, array $x = []) use ($a, $now) {
          return insert('refunds', $x + ['id' => uuid(), 'reference' => reference('RF'), 'order_id' => $o['id'], 'amount_cents' => $cents, 'fee_refund_cents' => 0, 'kind' => $kind, 'reason' => 'Solo test',
            'status' => 'requested', 'requested_by' => $a['id'], 'created_at' => $now, 'updated_at' => $now]);
        };
        $chk = fn($r) => ap_refund_check(row('SELECT * FROM refunds WHERE id = ?', [$r['id']]));
        $ev = tm_event(); $o = tm_buy($ev, 1);
        $plain = $chk($rf($o, 'customer', (int) $o['total_cents']));
        $o2 = tm_buy($ev, 1); $too = $chk($rf($o2, 'customer', (int) $o2['total_cents'] + 100));
        $o3 = tm_buy($ev, 1); $good = $chk($rf($o3, 'goodwill', 1000));
        $o4 = tm_buy($ev, 1); $x = $rf($o4, 'customer', 1000); $twin = $chk($rf($o4, 'customer', 1000));
        $o5 = tm_buy($ev, 1); $c = $rf($o5, 'event_cancelled', (int) $o5['total_cents']); $notCancelled = $chk($c);
        q("UPDATE events SET status = 'cancelled' WHERE id = ?", [$ev['id']]); $cancelled = $chk($c);
        $big = tm_event(['_price' => 600000]); $ob = tm_buy($big, 1); $bigChk = $chk($rf($ob, 'customer', (int) $ob['total_cents']));
        $ev2 = tm_event(); $buyer = tm_buyer();
        foreach ([1, 2] as $i) { $old = tm_buy($ev2, 1, $buyer); $rf($old, 'customer', 500, ['status' => 'completed']); }
        $o6 = tm_buy($ev2, 1, $buyer); $often = $chk($rf($o6, 'customer', 500));
        $late = tm_event(); $o7 = tm_buy($late, 1);
        q('UPDATE events SET starts_at = ?, ends_at = ? WHERE id = ?', [iso_in(-3600), iso_in(3600), $late['id']]);
        $lateChk = $chk($rf($o7, 'customer', 500));
        $money = ap_money_waiting();
        return compact('plain', 'too', 'good', 'twin', 'notCancelled', 'cancelled', 'bigChk', 'often', 'lateChk', 'money');
      }));`);
      const has = (c, s) => c.reasons.some((x) => x.includes(s));
      assert(r.plain.ok && has(r.plain, "Not more than the buyer paid"), `plain ${js(r.plain)}`);
      assert(!r.too.ok && has(r.too, "more than the order cost"), `too much ${js(r.too)}`);
      assert(!r.good.ok && has(r.good, "judgement call"), `goodwill ${js(r.good)}`);
      assert(!r.twin.ok && has(r.twin, "Another refund for this order"), `twin ${js(r.twin)}`);
      assert(!r.notCancelled.ok && has(r.notCancelled, "not cancelled"), `not cancelled ${js(r.notCancelled)}`);
      assert(r.cancelled.ok && has(r.cancelled, "owed"), `cancelled ${js(r.cancelled)}`);
      assert(!r.bigChk.ok && has(r.bigChk, "More than R"), `big ${js(r.bigChk)}`);
      assert(!r.often.ok && has(r.often, "2 other refunds"), `often ${js(r.often)}`);
      assert(!r.lateChk.ok && has(r.lateChk, "after the event started"), `late ${js(r.lateChk)}`);
      const line = r.money.find((m) => m.link === "#/refunds" && /waiting for finance/.test(m.text));
      assert(line && /\d+ looks? right/.test(line.text), `Autopilot money line ${js(r.money)}`);
    });

    await test("SL3 Autopilot's payout checks: verified, covered, same bank account, no refunds waiting", async () => {
      const orgId = SEED.organiser.orgId;
      const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
      php(`q("UPDATE organisers SET bank_name = COALESCE(bank_name, 'FNB'), bank_account_holder = COALESCE(bank_account_holder, 'Test Organiser'), bank_branch_code = COALESCE(bank_branch_code, '250655'),
        bank_account_last4 = COALESCE(bank_account_last4, '4321'), bank_account_enc = COALESCE(bank_account_enc, ?) WHERE id = ?", [encrypt_str('62004321'), ${js(orgId)}]); tm_out(true);`);
      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAAABJRU5ErkJggg==", "base64");
      const need = php(`try { kyc_require_for_payout(${js(orgId)}); tm_out(false); } catch (AppError $e) { tm_out(true); }`);
      if (need) for (const req of ["proof_of_address", "bank_confirmation"]) {
        const d = await org.call("POST", `/api/organiser/${orgId}/verification/documents?requirement=${req}`, png, 201, { "content-type": "image/png", "x-file-name": `${req}.png` });
        if (d.document.status !== "approved") await admin.call("POST", `/api/admin/verification/documents/${d.document.id}/decide`, { approve: true });
      }
      const r = php(`tm_out(tm_rollback(function () {
        $org = row('SELECT * FROM organisers WHERE id = ?', [${js(orgId)}]);
        q("UPDATE refunds SET status = 'rejected' WHERE status = 'requested'");
        $ev = tm_event(['starts_at' => iso_in(-61 * 86400), 'ends_at' => iso_in(-60 * 86400), 'organiser_id' => $org['id']]);
        ledger_post('adjustment', 'SOLOTEST-' . substr($ev['id'], 0, 8), [['bank:solo-test', 50000], ["organiser:{$org['id']}:event:{$ev['id']}", -50000]]);
        $mk = function (int $cents, string $status, string $last4, int $ago = 0) use ($org) { $at = iso_in(-$ago); return insert('payouts', ['id' => uuid(), 'reference' => reference('PO'), 'organiser_id' => $org['id'], 'amount_cents' => $cents, 'status' => $status,
          'bank_name' => 'FNB', 'bank_account_holder' => 'Test Organiser', 'bank_account_last4' => $last4, 'bank_branch_code' => '250655', 'created_at' => $at, 'updated_at' => $at, 'paid_at' => $status === 'paid' ? $at : null]); };
        q("UPDATE payouts SET status = 'rejected' WHERE organiser_id = ? AND status IN ('requested','approved')", [$org['id']]);
        q("UPDATE payouts SET status = 'rejected' WHERE organiser_id = ? AND status = 'paid'", [$org['id']]);
        $p = $mk(10000, 'requested', '4321');
        $first = ap_payout_check($p);
        $mk(1000, 'paid', '9999', 86400);
        $changed = ap_payout_check($p);
        $mk(1000, 'paid', '4321', 3600);
        $same = ap_payout_check($p);
        $tooBig = ap_payout_check($mk(99000000, 'requested', '4321'));
        q("UPDATE payouts SET status = 'rejected' WHERE amount_cents = 99000000 AND organiser_id = ?", [$org['id']]);
        $o = tm_buy(tm_event(), 1);
        insert('refunds', ['id' => uuid(), 'reference' => reference('RF'), 'order_id' => $o['id'], 'amount_cents' => 500, 'fee_refund_cents' => 0, 'kind' => 'customer', 'reason' => 'Solo test', 'status' => 'requested', 'created_at' => now_iso(), 'updated_at' => now_iso()]);
        $waiting = ap_payout_check($p);
        return compact('first', 'changed', 'same', 'tooBig', 'waiting');
      }));`);
      const has = (c, s) => c.reasons.some((x) => x.includes(s));
      assert(!r.first.ok && has(r.first, "First payout"), `first ${js(r.first)}`);
      assert(!r.changed.ok && has(r.changed, "Not the bank account"), `changed ${js(r.changed)}`);
      assert(r.same.ok && has(r.same, "verified") && has(r.same, "covers") && has(r.same, "Same bank account"), `same ${js(r.same)}`);
      assert(!r.tooBig.ok && has(r.tooBig, "available balance"), `too big ${js(r.tooBig)}`);
      assert(!r.waiting.ok && has(r.waiting, "refund on their events"), `waiting ${js(r.waiting)}`);
    });

    await test("SL4 cash-outs: the only person in finance approves twice an hour apart; a colleague otherwise", async () => {
      const r = php(`tm_out(tm_rollback(function () {
        $a = tm_admin(); $now = now_iso();
        q("UPDATE users SET status = 'suspended' WHERE id <> ? AND id IN (SELECT user_id FROM platform_roles WHERE role = 'finance')", [$a['id']]);
        $ev = tm_event(); $buyer = tm_buyer();
        $mk = fn() => insert('wallet_cashouts', ['id' => uuid(), 'reference' => reference('CO'), 'event_id' => $ev['id'], 'user_id' => $buyer['id'], 'method' => 'eft', 'amount_cents' => cashout_dual_cents() + 100, 'fee_cents' => 0, 'test' => 1, 'status' => 'requested',
          'bank_account_holder' => 'Money Tester', 'bank_name' => 'FNB', 'bank_branch_code' => '250655', 'bank_account_enc' => encrypt_str('62001111'), 'bank_account_last4' => '1111', 'created_at' => $now, 'updated_at' => $now]);
        $msg = function (callable $f) { try { $f(); return 'none'; } catch (AppError $e) { return $e->getMessage(); } };
        $c = $mk();
        $first = cashout_decide($a, $c['id'], true, null)['status'];
        $tooSoon = $msg(fn() => cashout_decide($a, $c['id'], true, null));
        q('UPDATE wallet_cashouts SET updated_at = ? WHERE id = ?', [iso_in(-3700), $c['id']]);
        $second = cashout_decide($a, $c['id'], true, null)['status'];
        $audit = row("SELECT details FROM audit_log WHERE action = 'wallet.cashout_approved' AND entity_id = ? ORDER BY id DESC LIMIT 1", [$c['id']])['details'];
        $f = tm_finance(); q("UPDATE users SET status = 'active' WHERE id = ?", [$f['id']]);
        $d = $mk(); cashout_decide($a, $d['id'], true, null);
        q('UPDATE wallet_cashouts SET updated_at = ? WHERE id = ?', [iso_in(-3700), $d['id']]);
        $colleague = $msg(fn() => cashout_decide($a, $d['id'], true, null));
        $byColleague = cashout_decide($f, $d['id'], true, null)['status'];
        return compact('first', 'tooSoon', 'second', 'audit', 'colleague', 'byColleague');
      }));`);
      assert(r.first === "approved_once", `first ${js(r)}`);
      assert(/only person in finance/.test(r.tooSoon) && /from \d\d:\d\d/.test(r.tooSoon), `too soon ${r.tooSoon}`);
      assert(r.second === "approved" && js(r.audit).includes("solo"), `second ${js(r)}`);
      assert(/second person in finance/.test(r.colleague) && r.byColleague === "approved", `colleague ${js(r)}`);
    });

    await test("SL5 daily summary: yesterday's money every day, team checks on Mondays", async () => {
      const r = php(`tm_out(tm_rollback(function () {
        $tz = new DateTimeZone('Africa/Johannesburg');
        $mon = new DateTimeImmutable('monday next week 09:00', $tz);
        $ev = tm_event(); $o = tm_buy($ev, 1);
        $at = fn(DateTimeImmutable $d) => $d->setTime(12, 0)->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\\TH:i:s.000\\Z');
        q('UPDATE orders SET test = 0, paid_at = ? WHERE id = ?', [$at($mon->modify('-1 day')), $o['id']]);
        $o2 = tm_buy($ev, 1); q('UPDATE orders SET test = 0, paid_at = ? WHERE id = ?', [$at($mon), $o2['id']]);
        $s = autopilot_settings();
        $run = function (DateTimeImmutable $at) use ($s) {
          q("DELETE FROM meta WHERE key = 'autopilot_digest_day'");
          q("DELETE FROM message_outbox WHERE subject LIKE 'Autopilot:%'");
          ap_digest_maybe($s, $at);
          return array_column(rows("SELECT subject, body FROM message_outbox WHERE subject LIKE 'Autopilot:%' ORDER BY created_at DESC, id DESC LIMIT 1"), 'body')[0] ?? null;
        };
        $monday = $run($mon);
        $tuesday = $run($mon->modify('+1 day'));
        return ['monday' => $monday, 'tuesday' => $tuesday, 'noTwoStep' => (int) val("SELECT count(*) FROM users u WHERE u.account_type = 'staff' AND u.status = 'active' AND u.totp_enabled_at IS NULL AND EXISTS (SELECT 1 FROM platform_roles r WHERE r.user_id = u.id)")];
      }));`);
      assert(r.monday && /Yesterday: [1-9]\d* paid orders? \(R/.test(r.monday), `Monday summary ${r.monday}`);
      if (r.noTwoStep) assert(r.monday.includes("Team checks (Mondays)") && r.monday.includes("no two-step sign-in"), `team checks missing ${r.monday}`);
      assert(r.tuesday && !r.tuesday.includes("Team checks"), `Tuesday summary has team checks ${r.tuesday}`);
    });

    await test("SL6 browser: staff file dialog saves; refunds and payouts show the checks (desktop and phone)", async () => {
      // A refund the buyer asked for, waiting for finance (set aside at the end).
      refundId = php(`$ev = tm_event(); $o = tm_buy($ev, 1); $u = row('SELECT * FROM users WHERE id = ?', [$o['user_id']]);
        $r = tx(fn() => refund_create($o, ['id' => $u['id'], 'fullName' => $u['full_name'], 'primaryRole' => 'user'], [], false, 'customer', 'Solo browser test')); tm_out($r['id']);`);
      const browser = await chromium.launch({ executablePath: CHROME });
      try {
        for (const [label, opts] of [["desktop", { viewport: { width: 1280, height: 900 } }], ["phone", devices["iPhone 13"]]]) {
          const ctx = await browser.newContext(opts);
          await ctx.addCookies(Object.entries(admin.cookies).map(([name, value]) => ({ name, value, url: BASE })));
          const p = await ctx.newPage();
          const errors = []; p.on("pageerror", (e) => errors.push(e.message));
          await p.goto(`${BASE}/admin#/staff`);
          const btn = p.locator(`[data-file="${member.id}"]`);
          await btn.waitFor({ timeout: 20000 });
          await btn.click();
          const job = p.locator("#sf-job");
          await job.waitFor({ timeout: 15000 });
          assert((await job.inputValue()) === (label === "desktop" ? "Customer care" : "Events lead"), `${label}: job title in the dialog ${await job.inputValue()}`);
          await job.fill(label === "desktop" ? "Events lead" : "Customer care");
          await p.locator("#sff button").click();
          await p.waitForFunction((t) => document.querySelector("main")?.textContent.includes(t), label === "desktop" ? "Events lead" : "Customer care", { timeout: 15000 });
          const wide = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          assert(wide <= 1, `${label}: staff page scrolls sideways by ${wide}px`);
          await p.goto(`${BASE}/admin#/refunds`);
          const row = p.locator(`tr:has([data-ok="${refundId}"]), tr:has-text("Solo browser test")`).first();
          await row.waitFor({ timeout: 20000 });
          const chk = row.locator("[data-check]");
          assert(await chk.count(), `${label}: no check on the refund`);
          assert(/Looks right|Needs a look/.test(await chk.textContent()), `${label}: check text ${await chk.textContent()}`);
          const wide2 = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          assert(wide2 <= 1, `${label}: refunds page scrolls sideways by ${wide2}px`);
          await p.goto(`${BASE}/admin#/payouts`);
          await p.waitForFunction(() => document.querySelector("main")?.textContent.includes("Payouts"), null, { timeout: 20000 });
          assert(!errors.length, `${label}: page errors ${errors.join("; ")}`);
          await ctx.close();
        }
      } finally { await browser.close(); }
    });
  } finally {
    if (refundId) php(`q("UPDATE refunds SET status = 'rejected', note = 'Solo test' WHERE id = ? AND status = 'requested'", [${js(refundId)}]); tm_out(true);`);
    if (made.length) php(`foreach (${js(made)} as $id) { q("UPDATE users SET status = 'suspended' WHERE id = ?", [$id]); q('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [now_iso(), $id]); } tm_out(true);`);
  }
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
