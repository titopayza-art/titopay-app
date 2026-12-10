// Year in review (lib/wrapped.php, assets/wrapped.js), WR1-WR6:
//   WR1 the numbers: events, tickets, guests, category, city, month; test
//       events and other people's tickets are left out
//   WR2 nobody sees it until it is switched on; staff and organisers never do
//   WR3 admin only switches; emails need it shown first; preview with sample
//       numbers or a customer's real year; organisers and customers refused
//   WR4 the emails go to customers who agreed to emails, once each
//   WR5 in the browser: the invitation after signing in, the story, the
//       picture, and it is not offered again once watched
//   WR6 the admin page: counts, themes and the preview story
//
//   node tests/wrapped.js <dir from serve.sh> [port]
const path = require("path");
const fs = require("fs");
const { execFileSync } = require("child_process");
const { Client, ADMIN_EMAIL, sql } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: wrapped.js <dir from serve.sh> [port]"); process.exit(2); }
const BASE = `http://localhost:${process.argv[3] || 8787}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const LIB = path.join(__dirname, "money-lib.php");
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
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
const OFF = { enabled: false, emailOn: false };

(async () => {
  const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, process.env.TR_TEST_ADMIN_PASSWORD);
  const cust = new Client(BASE, DATA); await cust.login(SEED.customer.email, SEED.customer.password, "customer");
  const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const saved = (await admin.call("GET", "/api/admin/wrapped")).settings;

  try {
    await test("WR1 the numbers: events, tickets, guests, category, city, month; test events and others left out", async () => {
      const r = php(`tm_out(tm_rollback(function () {
        $buyer = tm_buyer();
        $a = tm_event(['city' => 'Wrapped City', 'category' => 'comedy', 'starts_at' => iso_in(86400), 'ends_at' => iso_in(86400 + 7200)]);
        $b = tm_event(['city' => 'Wrapped City', 'category' => 'comedy', 'starts_at' => iso_in(2 * 86400), 'ends_at' => iso_in(2 * 86400 + 7200)]);
        $t = tm_event(['city' => 'Test Town', 'category' => 'music', 'starts_at' => iso_in(86400), 'ends_at' => iso_in(86400 + 7200)]);
        tm_buy($a, 2, $buyer); tm_buy($b, 1, $buyer); tm_buy($t, 3, $buyer); tm_buy($a, 4);
        q('UPDATE events SET is_test = 1 WHERE id = ?', [$t['id']]);
        $year = (int) gmdate('Y', strtotime(iso_in(86400)));
        $s = wrapped_stats($buyer['id'], $year);
        $none = wrapped_stats($buyer['id'], $year - 3);
        return ['s' => $s, 'none' => $none['events'], 'year' => $year, 'month' => (int) gmdate('n', strtotime(iso_in(86400)))];
      }));`);
      const s = r.s;
      assert(s.events === 2 && s.tickets === 3 && s.guests === 1, js({ events: s.events, tickets: s.tickets, guests: s.guests }));
      assert(s.topCategory?.name === "comedy" && s.persona?.name && s.persona?.line, js({ c: s.topCategory, p: s.persona }));
      assert(s.topCity?.name === "Wrapped City" && s.topCity.count === 2, js(s.topCity));
      assert(s.months.length === 12 && s.months.reduce((a, x) => a + x, 0) === 2, js(s.months));
      assert(s.first?.title && s.busiestMonth?.count >= 1, js({ first: s.first, busiest: s.busiestMonth }));
      assert(r.none === 0, `another year: ${r.none}`);
    });

    await test("WR2 nobody sees it until it is switched on; staff and organisers never do", async () => {
      await admin.call("PUT", "/api/admin/wrapped", OFF);
      const c = await cust.call("GET", "/api/account/wrapped");
      assert(c.available === false && !c.stats, js(c));
      const r = php(`tm_out(tm_rollback(function () {
        $buyer = tm_buyer();
        $a = tm_event(['starts_at' => iso_in(86400), 'ends_at' => iso_in(86400 + 7200)]);
        tm_buy($a, 1, $buyer);
        $u = row('SELECT * FROM users WHERE id = ?', [$buyer['id']]);
        $year = (int) gmdate('Y', strtotime(iso_in(86400)));
        $off = wrapped_for($u);
        wrapped_save(['enabled' => true, 'year' => $year] + wrapped_settings(), null);
        $on = wrapped_for($u);
        $staff = wrapped_for(['account_type' => 'staff'] + $u);
        $org = wrapped_for(['account_type' => 'organiser'] + $u);
        return ['off' => $off, 'on' => $on ? ['year' => $on['year'], 'events' => $on['stats']['events'], 'seen' => $on['seen'], 'theme' => $on['theme']] : null, 'staff' => $staff, 'org' => $org, 'year' => $year];
      }));`);
      assert(r.off === null && r.on && r.on.events === 1 && r.on.seen === false && r.on.year === r.year && r.on.theme, js(r));
      assert(r.staff === null && r.org === null, js({ staff: r.staff, org: r.org }));
    });

    await test("WR3 admin only switches; emails need it shown; preview sample or real; others refused", async () => {
      await org.call("GET", "/api/admin/wrapped", undefined, 403);
      await cust.call("PUT", "/api/admin/wrapped", { enabled: true, emailOn: false }, 403);
      await admin.call("PUT", "/api/admin/wrapped", { enabled: false, emailOn: true }, 422).catch(async (e) => { if (!/-> 400/.test(e.message)) throw e; });
      await admin.call("PUT", "/api/admin/wrapped", { enabled: true, emailOn: true, theme: "nope" }, 422).catch(async (e) => { if (!/-> 400/.test(e.message)) throw e; });
      const v = await admin.call("PUT", "/api/admin/wrapped", { enabled: true, emailOn: false, theme: "neon" });
      assert(v.settings.enabled === true && v.settings.emailOn === false && v.theme === "neon" && v.settings.releasedAt && v.themes.neon === "Neon Nights", js(v.settings));
      assert(v.settings.hist && v.settings.hist.year === v.year, js(v.settings.hist));
      const audit = sql(DATA, "SELECT count(*) AS n FROM audit_log WHERE action = 'wrapped.settings_saved'");
      assert(audit[0].n >= 1, "no audit entry");
      const p = await admin.call("POST", "/api/admin/wrapped/preview", {});
      assert(p.sample === true && p.stats.events === 9 && p.theme === "neon", js({ sample: p.sample, e: p.stats.events, t: p.theme }));
      const p2 = await admin.call("POST", "/api/admin/wrapped/preview", { theme: "ocean" });
      assert(p2.theme === "ocean", p2.theme);
      await admin.call("POST", "/api/admin/wrapped/preview", { email: "nobody-wrapped@example.test" }, 404);
      const real = await admin.call("POST", "/api/admin/wrapped/preview", { email: SEED.customer.email });
      assert(real.sample === false && typeof real.stats.events === "number", js({ s: real.sample }));
      await org.call("POST", "/api/admin/wrapped/preview", {}, 403);
      await admin.call("PUT", "/api/admin/wrapped", OFF);
    });

    await test("WR4 the emails go to customers who agreed to emails, once each", async () => {
      const r = php(`tm_out(tm_rollback(function () {
        $yes = tm_buyer(); $no = tm_buyer();
        $a = tm_event(['starts_at' => iso_in(86400), 'ends_at' => iso_in(86400 + 7200)]);
        tm_buy($a, 2, $yes); tm_buy($a, 1, $no);
        q("UPDATE users SET status = 'active' WHERE id IN (?, ?)", [$yes['id'], $no['id']]);
        q("INSERT INTO marketing_consents (id, user_id, organiser_id, channel, granted, source, updated_at) VALUES (?, ?, NULL, 'email', 1, 'test', ?)", [uuid(), $yes['id'], now_iso()]);
        $year = (int) gmdate('Y', strtotime(iso_in(86400)));
        wrapped_save(['enabled' => true, 'emailOn' => false, 'year' => $year] + wrapped_settings(), null);
        $off = wrapped_send_batch();
        wrapped_save(['emailOn' => true] + wrapped_settings(), null);
        $first = wrapped_send_batch(1000);
        $again = wrapped_send_batch(1000);
        $mail = row("SELECT subject, body, kind FROM message_outbox WHERE to_address = ? ORDER BY created_at DESC LIMIT 1", [$yes['email']]);
        $other = (int) val("SELECT count(*) FROM message_outbox WHERE to_address = ? AND subject LIKE ?", [$no['email'], '%on TicketRoom is here%']);
        return ['off' => $off, 'first' => $first, 'again' => $again, 'mail' => $mail, 'other' => $other, 'year' => $year, 'view' => wrapped_admin_view()['counts']];
      }));`);
      assert(r.off === 0 && r.first >= 1 && r.again === 0, js({ off: r.off, first: r.first, again: r.again }));
      assert(r.mail && r.mail.kind === "marketing" && r.mail.subject === `Your ${r.year} on TicketRoom is here` && /\/account#\/wrapped/.test(r.mail.body), js(r.mail && { s: r.mail.subject, k: r.mail.kind }));
      assert(!/—|!/.test(r.mail.subject), r.mail.subject);
      assert(r.other === 0, `no consent but emailed: ${r.other}`);
      assert(r.view.emailed >= 1 && r.view.canEmail >= 1, js(r.view));
    });

    // A real ticket for the seeded customer this year, then the story in a browser.
    const ev = php(`tm_out((function () {
      $u = row('SELECT * FROM users WHERE lower(email) = lower(?)', [${js(SEED.customer.email)}]);
      $a = tm_event(['title' => 'Wrapped Browser Night', 'city' => 'Makhanda', 'category' => 'music', 'starts_at' => iso_in(3600), 'ends_at' => iso_in(3 * 3600)]);
      $o = tm_buy($a, 2, exchange_buyer($u));
      return ['id' => $a['id'], 'year' => (int) gmdate('Y', strtotime(iso_in(3600))), 'status' => $o['status'], 'user' => $u['id']];
    })());`);
    await admin.call("PUT", "/api/admin/wrapped", { enabled: true, emailOn: false, year: ev.year, theme: "golden" });

    const { chromium } = require("playwright");
    const br = await chromium.launch({ executablePath: CHROME });
    try {
      await test("WR5 the invitation after signing in, the story, the picture; not offered again once watched", async () => {
        const w = await cust.call("GET", "/api/account/wrapped");
        assert(w.available && w.stats.events >= 1 && w.seen === false && w.theme === "golden", js({ a: w.available, s: w.seen, t: w.theme, o: ev.status }));
        const ctx = await br.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true });
        await ctx.addCookies(Object.entries(cust.cookies).map(([name, value]) => ({ name, value, url: BASE })));
        const p = await ctx.newPage();
        const errors = [];
        p.on("pageerror", (e) => errors.push(e.message)); p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
        await p.goto(`${BASE}/account#/tickets`);
        await p.waitForSelector(".wr-invite", { timeout: 15000 });
        assert(/Your \d{4} on TicketRoom is here/.test(await p.textContent(".wr-invite")), await p.textContent(".wr-invite"));
        await p.waitForSelector("[data-wr-slot].wr-banner a", { timeout: 10000 });
        assert(await p.isVisible("#sidenav [data-wr-nav]"), "no Your year link in the menu");
        await p.click(".wr-invite [data-wr-open]");
        await p.waitForSelector(".wr[role=dialog] .wr-s-intro", { timeout: 5000 });
        assert((await p.textContent(".wr .wr-big")).trim() === String(ev.year), await p.textContent(".wr .wr-big"));
        const bg = await p.evaluate(() => getComputedStyle(document.querySelector(".wr")).getPropertyValue("--wr-accent").trim());
        assert(bg === "#FFC857", `theme accent: ${bg}`);
        // Pause, then step through with the arrow keys to the end.
        await p.click("[data-wr-pause]");
        const steps = await p.$$eval(".wr-progress span", (s) => s.length);
        assert(steps >= 4, `slides: ${steps}`);
        for (let i = 1; i < steps; i++) await p.keyboard.press("ArrowRight");
        await p.waitForSelector(".wr .wr-s-summary [data-wr-save]");
        const sum = await p.textContent(".wr .wr-s-summary");
        assert(/Events/.test(sum) && /Tickets/.test(sum), sum);
        await p.keyboard.press("ArrowLeft");
        assert(!(await p.$(".wr .wr-s-summary")), "left arrow did not go back");
        await p.keyboard.press("ArrowRight");
        const [dl] = await Promise.all([p.waitForEvent("download"), p.click(".wr [data-wr-save]")]);
        assert(dl.suggestedFilename() === `my-${ev.year}-on-ticketroom.png`, dl.suggestedFilename());
        const file = await dl.path();
        const buf = fs.readFileSync(file);
        assert(buf.slice(1, 4).toString() === "PNG" && buf.readUInt32BE(16) === 1080 && buf.readUInt32BE(20) === 1920, `picture ${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}`);
        await p.keyboard.press("Escape");
        assert(!(await p.$(".wr")), "Escape did not close");
        const after = await cust.call("GET", "/api/account/wrapped");
        assert(after.seen === true, "not marked as watched");
        // A new visit: no invitation, the page still plays it.
        const p2 = await ctx.newPage();
        p2.on("pageerror", (e) => errors.push(e.message));
        await p2.goto(`${BASE}/account#/wrapped`);
        await p2.waitForSelector(".wr[role=dialog]", { timeout: 15000 });
        await p2.keyboard.press("Escape");
        await p2.waitForSelector("[data-wr-play]");
        await p2.goto(`${BASE}/account#/tickets`); await p2.waitForSelector("[data-wr-slot].wr-banner a", { timeout: 10000 });
        await p2.waitForTimeout(800);
        assert(!(await p2.$(".wr-invite")), "invited again after watching");
        assert(/Watch again/.test(await p2.textContent("[data-wr-slot]")), await p2.textContent("[data-wr-slot]"));
        // On a phone: the story fills the screen.
        const ph = await br.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
        await ph.addCookies(Object.entries(cust.cookies).map(([name, value]) => ({ name, value, url: BASE })));
        const p3 = await ph.newPage(); p3.on("pageerror", (e) => errors.push(e.message));
        await p3.goto(`${BASE}/account#/wrapped`); await p3.waitForSelector(".wr .wr-card", { timeout: 15000 });
        const box = await p3.$eval(".wr .wr-card", (c) => { const r = c.getBoundingClientRect(); return { w: r.width, h: r.height, over: document.documentElement.scrollWidth > innerWidth }; });
        assert(box.w >= 380 && box.h >= 700 && !box.over, js(box));
        await p3.tap(".wr-tap.next"); await p3.waitForSelector(".wr .wr-s-events");
        await ph.close();
        await ctx.close();
        assert(!errors.length, errors.join(" | "));
      });

      await test("WR6 the admin page: counts, themes, preview story", async () => {
        const ctx = await br.newContext({ viewport: { width: 1366, height: 900 } });
        await ctx.addCookies(Object.entries(admin.cookies).map(([name, value]) => ({ name, value, url: BASE })));
        const p = await ctx.newPage();
        const errors = [];
        p.on("pageerror", (e) => errors.push(e.message)); p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
        await p.goto(`${BASE}/admin#/wrapped`);
        await p.waitForSelector("#wr-form", { timeout: 15000 });
        assert(await p.isVisible('#sidenav a[href="#/wrapped"]'), "no menu link");
        const t = await p.textContent("main");
        for (const s of ["Year in review", "Can be emailed", "Watched", "Golden Hour", "Neon Nights", "Midnight Gold", "Preview"]) assert(t.includes(s), `missing: ${s}`);
        assert(await p.isChecked('#wr-form [name="enabled"]'), "switch not shown as on");
        await p.click("[data-wr-preview]");
        await p.waitForSelector(".wr[role=dialog]", { timeout: 10000 });
        assert(/preview/.test(await p.textContent(".wr-brand")), "not marked as a preview");
        await p.click(".wr [data-wr-close]");
        // Change the theme from the form.
        await p.click('.wr-themes label:has(input[value="jacaranda"])');
        await p.click("#wr-form button.btn-primary");
        await p.waitForFunction(() => document.querySelector('.wr-themes input[value="jacaranda"]')?.checked, null, { timeout: 10000 });
        const v = await admin.call("GET", "/api/admin/wrapped");
        assert(v.settings.theme === "jacaranda" && v.theme === "jacaranda", v.settings.theme);
        await ctx.close();
        assert(!errors.length, errors.join(" | "));
      });
    } finally { await br.close(); }
    // Leave the seeded customer as it was: that event no longer counts anywhere.
    sql(DATA, "UPDATE events SET is_test = 1 WHERE id = ?", [ev.id]);
  } finally {
    await admin.call("PUT", "/api/admin/wrapped", { enabled: !!saved.enabled, emailOn: !!saved.emailOn, year: saved.year || undefined, theme: saved.theme || undefined }).catch(() => {});
    sql(DATA, "DELETE FROM notification_log WHERE key LIKE ?", ["wrappedseen:%"]);
  }

  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures) process.exit(1);
  console.log("All wrapped tests passed.");
})().catch((e) => { console.error(e); process.exit(1); });
