// Admin portal, Calendar. Against a local instance from dev/serve.sh:
//
//   TR_TEST_ADMIN_PASSWORD=... node ticketroom/live/dev/tests/calendar.js <dir> [port]
//
// CL1 South African public holidays for any year: the Sunday rule, Easter,
//     and the same days as the site's own 2026 and 2027 list.
// CL2 a customer's birthday: day and month only, checked, cleared, in "my data".
// CL3 the month: holidays, events (listed and real only) and birthdays by day;
//     coming up; the day's detail (names for admin and support, a count for
//     finance); organisers can't see it.
// CL4 busy months: events and tickets by month, the busiest month.
// CL5 birthday wishes: off by default; settings checked; after 9am only; once
//     a year per person; customers with a confirmed email only; 29 February
//     on 28 February in other years.
// CL6 in a browser: the Calendar page (desktop and phone) and the account birthday field.
// Wishes are switched off again at the end.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const { chromium, devices } = require("playwright");
const { Client, ADMIN_EMAIL, outbox } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = process.argv[3] || "8640";
const BASE = `http://localhost:${PORT}`;
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
if (!process.argv[2] || !fs.existsSync(path.join(DIR, "seed.json"))) { console.error("usage: calendar.js <dir from serve.sh> [port]"); process.exit(2); }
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
const errOf = async (p) => { try { await p; return "allowed"; } catch (e) { return String(e.message || e); } };
function php(code) {
  let out;
  try { out = execFileSync("php", ["-r", `require ${js(LIB)}; tm_boot(${js(DIR)}); ${code}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); }
  catch (e) { throw new Error(`PHP failed: ${String(e.stdout || "").slice(-600)} ${String(e.stderr || "").slice(-600)}`.replace(/\s+/g, " ")); }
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
const saToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" });

(async () => {
  const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, process.env.TR_TEST_ADMIN_PASSWORD);
  const keep = (await admin.call("GET", "/api/admin/settings")).settings.wishes;
  let cust;
  try {
    await test("CL1 public holidays for any year: Sunday rule, Easter, and the site's own 2026 and 2027 list", async () => {
      const r = php(`$o = []; foreach ([2022, 2023, 2025, 2026, 2027, 2028, 2033, 2040] as $y) $o[$y] = array_column(sa_public_holidays($y), 'name', 'date');
        tm_out(['h' => $o, 'site' => array_map(fn($h) => $h[0], SA_HOLIDAYS)]);`);
      for (const d of r.site) assert(r.h[d.slice(0, 4)][d], `site holiday ${d} missing`);
      assert(r.h[2023]["2023-01-02"] === "New Year's Day (observed)", `2023 ${js(r.h[2023])}`);
      assert(r.h[2025]["2025-04-28"] === "Freedom Day (observed)" && r.h[2025]["2025-04-18"] === "Good Friday" && r.h[2025]["2025-04-21"] === "Family Day", `2025 ${js(r.h[2025])}`);
      assert(r.h[2022]["2022-12-26"] === "Day of Goodwill" && !r.h[2022]["2022-12-27"], `2022: Christmas on a Sunday, Monday is already a holiday ${js(r.h[2022])}`);
      assert(r.h[2028]["2028-04-14"] === "Good Friday" && r.h[2028]["2028-04-17"] === "Family Day", `2028 ${js(r.h[2028])}`);
      for (const y of Object.keys(r.h)) assert(Object.keys(r.h[y]).length >= 12, `${y} has ${Object.keys(r.h[y]).length}`);
    });

    await test("CL2 a customer's birthday: day and month only, checked, cleared, in my data", async () => {
      cust = await signUp(`cal+${crypto.randomBytes(4).toString("hex")}@example.test`, "Naledi Khumalo");
      assert((await cust.call("PUT", "/api/auth/me/birthday", { day: 29, month: 2 })).birthday === "02-29", "29 February refused");
      assert((await cust.call("GET", "/api/auth/me")).user.birthday === "02-29", "not in the profile");
      for (const [b, field] of [[{ day: 31, month: 4 }, "day"], [{ day: 5 }, "month"], [{ month: 13, day: 1 }, "month"], [{ day: 0, month: 1 }, "day"]]) {
        const e = await errOf(cust.call("PUT", "/api/auth/me/birthday", b));
        assert(/-> 422/.test(e) && e.includes(field), `${js(b)}: ${e}`);
      }
      const exp = await cust.call("GET", "/api/auth/me/export");
      assert(exp.profile.birthday === "02-29", `export ${js(exp.profile)}`);
      assert((await cust.call("PUT", "/api/auth/me/birthday", { day: null, month: null })).birthday === null, "not cleared");
      assert((await cust.call("GET", "/api/auth/me")).user.birthday === null, "still in the profile");
      assert(/-> 401|-> 403/.test(await errOf(new Client(BASE, DATA).call("PUT", "/api/auth/me/birthday", { day: 1, month: 1 }))), "signed out allowed");
    });

    await test("CL3 the month: holidays, events and birthdays by day; coming up; the day's detail by role", async () => {
      const r = php(`tm_out(tm_rollback(function () {
        $tz = new DateTimeZone('Africa/Johannesburg');
        // Next month, on the first day from the 10th that no other test has used (their events
        // land on dates that move with today), so the counts below are only this test's.
        $first = new DateTimeImmutable('first day of next month', $tz);
        $busy = array_column(cal_month((int) $first->format('Y'), (int) $first->format('n')), 'date');
        $d = 10; while ($d < 27 && (in_array($first->format('Y-m-') . sprintf('%02d', $d), $busy, true) || in_array($first->format('Y-m-') . sprintf('%02d', $d + 1), $busy, true))) $d++;
        $day = $first->setDate((int) $first->format('Y'), (int) $first->format('n'), $d)->setTime(19, 0);
        $iso = $day->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\\\\TH:i:s.000\\\\Z');
        $a = tm_event(['starts_at' => $iso, 'ends_at' => $day->modify('+4 hours')->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\\\\TH:i:s.000\\\\Z')]);
        tm_buy($a, 2);
        // Late at night in South Africa is the next day in UTC terms only for times after 22:00; this one starts 23:30 on the 10th.
        $b = tm_event(['starts_at' => $day->setTime(23, 30)->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\\\\TH:i:s.000\\\\Z'), 'ends_at' => $day->modify('+1 day')->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\\\\TH:i:s.000\\\\Z')]);
        // Each needs its own end: the helper's default end is a fixed time from now, which a date next month can pass.
        $end = $day->modify('+4 hours')->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\\\\TH:i:s.000\\\\Z');
        tm_event(['starts_at' => $iso, 'ends_at' => $end, 'is_test' => 1]); tm_event(['starts_at' => $iso, 'ends_at' => $end, 'status' => 'draft']); tm_event(['starts_at' => $iso, 'ends_at' => $end, 'status' => 'cancelled']);
        $md = $day->format('m-d');
        $now = now_iso();
        foreach ([['Ayanda Birthday', 'customer', 'active'], ['Bongi Birthday', 'customer', 'active'], ['Gone Birthday', 'customer', 'deleted'], ['Staff Birthday', 'staff', 'active']] as [$n, $t, $st]) {
          $em = 'calbd+' . bin2hex(random_bytes(4)) . '@example.test';
          insert('users', ['id' => uuid(), 'email' => $em, 'email_key' => email_key($em), 'full_name' => $n, 'password_hash' => 'x', 'status' => $st, 'account_type' => $t, 'birthday' => $md, 'created_at' => $now, 'updated_at' => $now]);
        }
        $ym = $day->format('Y-m');
        $month = cal_month((int) $day->format('Y'), (int) $day->format('n'));
        $d10 = array_values(array_filter($month, fn($x) => $x['date'] === $day->format('Y-m-d')))[0] ?? null;
        $coming = cal_coming($day->modify('-2 days')->format('Y-m-d'));
        return ['date' => $day->format('Y-m-d'), 'ym' => $ym, 'd10' => $d10, 'coming' => $coming, 'admin' => cal_day($day->format('Y-m-d'), true), 'finance' => cal_day($day->format('Y-m-d'), false)];
      }));`);
      assert(r.d10 && r.d10.events.length === 2 && r.d10.birthdays === 2, `day ${js(r.d10)}`);
      assert(r.d10.events.some((e) => e.sold === 2), `tickets sold ${js(r.d10.events)}`);
      assert(r.coming.some((c) => c.date === r.date && c.kind === "events" && c.count === 2) && r.coming.some((c) => c.date === r.date && c.kind === "birthdays" && c.count === 2), `coming ${js(r.coming)}`);
      assert(r.admin.people.length === 2 && r.admin.people.every((p) => /Birthday/.test(p.name) && p.wished === false), `admin people ${js(r.admin.people)}`);
      assert(r.finance.people === null && r.finance.birthdays === 2, `finance ${js(r.finance)}`);
      // The API: a month with a known holiday, role checks and date checks.
      const dec = await admin.call("GET", "/api/admin/calendar?month=2026-12");
      assert(dec.days.find((x) => x.date === "2026-12-25")?.holidays.includes("Christmas Day"), `December ${js(dec.days.slice(0, 3))}`);
      assert(Array.isArray(dec.coming) && typeof dec.wishes.withBirthday === "number", "coming or wishes missing");
      for (const q of ["month=2026-13", "month=nope"]) assert(/-> 422/.test(await errOf(admin.call("GET", `/api/admin/calendar?${q}`))), q);
      assert(/-> 422/.test(await errOf(admin.call("GET", "/api/admin/calendar/day?date=2026-02-30"))), "bad day");
      const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
      assert(/-> 403/.test(await errOf(org.call("GET", "/api/admin/calendar"))), "organiser saw the calendar");
      assert(/-> 403|-> 401/.test(await errOf(cust.call("GET", "/api/admin/calendar/day?date=2026-12-25"))), "customer saw a day");
    });

    await test("CL4 busy months: events and tickets by month, the busiest month", async () => {
      const r = php(`tm_out(tm_rollback(function () {
        $y = (int) date('Y') + 3;
        foreach ([[3, 3], [3, 1], [7, 2]] as [$m, $qty]) { $e = tm_event(['starts_at' => sprintf('%04d-%02d-15T10:00:00.000Z', $y, $m), 'ends_at' => sprintf('%04d-%02d-15T14:00:00.000Z', $y, $m)]);
          q('UPDATE ticket_types SET quantity_sold = ? WHERE event_id = ?', [$qty, $e['id']]); }
        return cal_year($y);
      }));`);
      const by = Object.fromEntries(r.months.map((x) => [x.month, x]));
      assert(by[3].events === 2 && by[3].tickets === 4 && by[7].events === 1 && by[7].tickets === 2 && by[1].events === 0, `months ${js(r.months)}`);
      assert(r.busiest === 3 && by[12].holidays >= 3 && r.months.reduce((n, x) => n + x.holidays, 0) >= 12, `busiest ${r.busiest} ${js(by[12])}`);
      const api = await admin.call("GET", "/api/admin/calendar/year?year=2026");
      assert(api.year === 2026 && api.months.length === 12, `year ${js(api).slice(0, 200)}`);
      assert(/-> 422/.test(await errOf(admin.call("GET", "/api/admin/calendar/year?year=1999"))), "year 1999 allowed");
    });

    await test("CL5 birthday wishes: off by default, checked, after 9am, once a year, confirmed customers, 29 February", async () => {
      assert(keep.birthday === false, `wishes on by default ${js(keep)}`);
      for (const [b, f] of [[{ ...keep, message: "Hi" }, "message"], [{ ...keep, subject: "" }, "subject"]]) {
        const e = await errOf(admin.call("PUT", "/api/admin/settings/wishes", b));
        assert(/-> 422/.test(e) && e.includes(f), `${f}: ${e}`);
      }
      const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
      assert(/-> 403/.test(await errOf(org.call("PUT", "/api/admin/settings/wishes", { ...keep, birthday: true }))), "organiser switched wishes on");
      const r = php(`tm_out(tm_rollback(function () {
        $tz = new DateTimeZone('Africa/Johannesburg');
        $now = now_iso(); $made = [];
        $mk = function (string $name, string $bd, array $x = []) use ($now, &$made) { $em = 'wish+' . bin2hex(random_bytes(4)) . '@example.test';
          $u = insert('users', $x + ['id' => uuid(), 'email' => $em, 'email_key' => email_key($em), 'full_name' => $name, 'password_hash' => 'x', 'status' => 'active', 'account_type' => 'customer',
            'birthday' => $bd, 'email_verified_at' => $now, 'created_at' => $now, 'updated_at' => $now]); $made[$name] = $em; return $u; };
        $mk('Thandi Wish', '03-14'); $mk('Unconfirmed Wish', '03-14', ['email_verified_at' => null]); $mk('Guest Wish', '03-14', ['guest' => 1]);
        $mk('Organiser Wish', '03-14', ['account_type' => 'organiser']); $mk('Deleted Wish', '03-14', ['status' => 'deleted']); $mk('Other Day', '03-15');
        $mk('Leap Wish', '02-29');
        $sent = fn() => array_column(rows("SELECT to_address, subject, body FROM message_outbox WHERE body LIKE '%you added your birthday%'"), null, 'to_address');
        $off = cal_birthday_wishes(new DateTimeImmutable('2031-03-14 10:00', $tz));
        q("INSERT INTO site_settings (key, value, updated_at) VALUES ('wishes', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [json_encode(['birthday' => true, 'subject' => 'Happy birthday from TicketRoom', 'message' => 'Have a lovely day, {firstName}.']), $now]);
        settings_all(true);
        $early = cal_birthday_wishes(new DateTimeImmutable('2031-03-14 08:30', $tz));
        $first = cal_birthday_wishes(new DateTimeImmutable('2031-03-14 10:00', $tz));
        $again = cal_birthday_wishes(new DateTimeImmutable('2031-03-14 15:00', $tz));
        $mail = $sent();
        $leap = cal_birthday_wishes(new DateTimeImmutable('2031-02-28 10:00', $tz));
        $nextYear = cal_birthday_wishes(new DateTimeImmutable('2032-03-14 10:00', $tz));
        return ['off' => $off, 'early' => $early, 'first' => $first, 'again' => $again, 'leap' => $leap, 'nextYear' => $nextYear, 'mail' => $mail, 'made' => $made];
      }));`);
      assert(r.off === 0 && r.early === 0, `sent while off or before 9am ${js(r)}`);
      assert(r.first === 1 && r.again === 0 && r.leap === 1 && r.nextYear === 1, `counts ${js({ first: r.first, again: r.again, leap: r.leap, nextYear: r.nextYear })}`);
      const m = r.mail[r.made["Thandi Wish"]];
      assert(m && m.subject === "Happy birthday from TicketRoom" && m.body.startsWith("Hi Thandi,") && m.body.includes("Have a lovely day, Thandi.") && m.body.includes("remove your birthday"), `email ${js(m)}`);
      for (const n of ["Unconfirmed Wish", "Guest Wish", "Organiser Wish", "Deleted Wish", "Other Day"]) assert(!r.mail[r.made[n]], `${n} was wished`);
    });

    await test("CL6 browser: the Calendar page on desktop and phone, and the account birthday field", async () => {
      const browser = await chromium.launch({ executablePath: CHROME });
      try {
        for (const [label, opts] of [["desktop", { viewport: { width: 1366, height: 900 } }], ["phone", devices["iPhone 13"]]]) {
          const ctx = await browser.newContext(opts);
          await ctx.addCookies(Object.entries(admin.cookies).map(([name, value]) => ({ name, value, url: BASE })));
          const p = await ctx.newPage();
          const errors = []; p.on("pageerror", (e) => errors.push(e.message));
          await p.goto(`${BASE}/admin#/calendar`);
          await p.locator(".cal-grid .cal-cell[data-day]").first().waitFor({ timeout: 20000 });
          const today = saToday();
          assert(await p.locator(`.cal-cell.today[data-day="${today}"]`).count() === 1, `${label}: today not marked`);
          await p.locator("[data-cal='1']").click();
          await p.waitForFunction((t) => !document.querySelector(`.cal-cell[data-day="${t}"]`), today, { timeout: 15000 });
          await p.locator("[data-cal='0']").click();
          await p.locator(`.cal-cell[data-day="${today}"]`).waitFor({ timeout: 15000 });
          await p.locator(`.cal-cell[data-day="${today}"]`).click();
          await p.locator("dialog[open] h3").first().waitFor({ timeout: 15000 });
          assert((await p.locator("dialog[open]").textContent()).includes("Events"), `${label}: day dialog`);
          await p.locator("dialog[open] [data-close]").click();
          assert(await p.locator(".cal-mo").count() === 12, `${label}: busy months`);
          assert(await p.locator("#f-wish").count() === 1, `${label}: wishes form missing`);
          const wide = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          assert(wide <= 1, `${label}: page scrolls sideways by ${wide}px`);
          if (label === "desktop") {
            // A month with a holiday shows its name on the day.
            await p.evaluate(() => sessionStorage.setItem("adm_cal", "2026-12"));
            await p.reload();
            const xmas = p.locator('.cal-cell[data-day="2026-12-25"] .cal-tag.h');
            await xmas.waitFor({ timeout: 20000 });
            assert((await xmas.textContent()).includes("Christmas"), "Christmas not shown");
            await p.locator("#f-wish [name=birthday]").check();
            await p.locator("#f-wish button").click();
            await p.waitForFunction(() => document.querySelector("[data-wish-state]")?.textContent === "On", null, { timeout: 15000 });
            assert((await admin.call("GET", "/api/admin/settings")).settings.wishes.birthday === true, "switch not saved");
            await admin.call("PUT", "/api/admin/settings/wishes", keep);
          }
          assert(!errors.length, `${label}: page errors ${errors.join("; ")}`);
          await ctx.close();
        }
        // The customer's account: choose a birthday and save.
        const ctx = await browser.newContext(devices["iPhone 13"]);
        await ctx.addCookies(Object.entries(cust.cookies).map(([name, value]) => ({ name, value, url: BASE })));
        const p = await ctx.newPage();
        const errors = []; p.on("pageerror", (e) => errors.push(e.message));
        await p.goto(`${BASE}/account#/settings`);
        await p.locator("[name=bDay]").waitFor({ timeout: 20000 });
        await p.locator("[name=bDay]").selectOption("14");
        await p.locator("[name=bMonth]").selectOption("3");
        await p.locator("#prof button.btn-dark").click();
        let bd = null;
        for (let i = 0; i < 30 && bd !== "03-14"; i++) { await p.waitForTimeout(300); bd = (await cust.call("GET", "/api/auth/me")).user.birthday; }
        assert(bd === "03-14", `birthday not saved: ${bd}`);
        const wide = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert(wide <= 1, `account page scrolls sideways by ${wide}px`);
        assert(!errors.length, `account page errors ${errors.join("; ")}`);
        await ctx.close();
      } finally { await browser.close(); }
    });
  } finally {
    await admin.call("PUT", "/api/admin/settings/wishes", keep).catch(() => {});
  }
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
