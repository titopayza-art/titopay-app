// Changing the poster of a live event, PO1-PO7:
//   PO1 the organiser changes the poster of a live event and it shows at once;
//       the change is listed for staff and written to the audit log
//   PO2 refused: an image from another organiser, another organiser's event,
//       a cancelled event; the same image again changes nothing
//   PO3 a change request waiting for review that also changes the poster blocks it
//   PO4 staff see it on the overview and the list; "Looks fine" closes it once
//   PO5 "Put it back" restores the earlier poster and emails the organiser;
//       refused when the organiser has changed the poster again since
//   PO6 the earlier poster is not cleared away while staff may still put it back
//   PO7 on screen: the Poster card on a live event (no poster field in the
//       review form) and the admin list, with no errors
//
//   node tests/poster.js <dir from serve.sh> [port]
const path = require("path");
const { execFileSync } = require("child_process");
const { Client, sql, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: poster.js <dir from serve.sh> [port]"); process.exit(2); }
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
const one = (q, p = []) => sql(DATA, q, p)[0];

(async () => {
  const { chromium } = require("playwright");
  const b = await chromium.launch({ executablePath: CHROME });
  // Real, different PNG images: a coloured box photographed by the browser.
  const shotPage = await b.newPage({ viewport: { width: 192, height: 108 } });
  const png = async (colour) => { await shotPage.setContent(`<body style="margin:0;background:${colour}"></body>`); return shotPage.screenshot({ type: "png" }); };
  const O = `/api/organiser/${SEED.organiser.orgId}`;
  const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const upload = async (colour) => (await org.call("POST", `${O}/uploads`, await png(colour), undefined, { "content-type": "image/png" })).uploadId;
  const first = await upload("#123456");
  const ev = php(`$src = ${js(SEED.events.free.id)};
    $e = row('SELECT * FROM events WHERE id = ?', [$src]); $id = uuid();
    $e['id'] = $id; $e['slug'] = 'poster-night-' . strtolower(random_code(6)); $e['ref'] = new_ref('events'); $e['title'] = 'Poster Night';
    $e['status'] = 'published'; $e['starts_at'] = iso_in(30 * 86400); $e['ends_at'] = iso_in(30 * 86400 + 6 * 3600); $e['published_at'] = iso_in(-2 * 86400); $e['image_upload_id'] = ${js(first)};
    insert('events', $e); tm_out(['id' => $id, 'slug' => $e['slug']]);`);
  const P = `${O}/events/${ev.id}/poster`;
  const publicImage = async () => (await new Client(BASE, DATA).call("GET", `/api/public/events/${ev.slug}`)).event.image_upload_id;
  const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, process.env.TR_TEST_ADMIN_PASSWORD);
  let second, errors = [];

  try {
    await test("PO1 the poster of a live event changes at once; staff see the change; it is audited", async () => {
      second = await upload("#c0392b");
      const r = await org.call("PUT", P, { imageUploadId: second });
      assert(r.changed === true, js(r));
      assert((await publicImage()) === second, "the event page shows the new poster");
      const c = one("SELECT * FROM event_poster_changes WHERE event_id = ?", [ev.id]);
      assert(c && c.status === "new" && c.old_upload_id === first && c.new_upload_id === second, js(c));
      assert(one("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'event.poster_changed' AND entity_id = ?", [ev.id]).n >= 1, "audit entry");
    });

    await test("PO2 another organiser's image or event and a cancelled event are refused; the same image changes nothing", async () => {
      const foreign = php(`$u = row("SELECT id FROM users WHERE account_type = 'customer' LIMIT 1"); $id = uuid(); q("INSERT INTO uploads (id, owner_id, organiser_id, mime_type, size_bytes, created_at) VALUES (?,?,NULL,'image/png',10,?)", [$id, $u['id'], now_iso()]); tm_out($id);`);
      await org.call("PUT", P, { imageUploadId: foreign }, 400);
      const other = one("SELECT e.id, e.organiser_id FROM events e WHERE e.organiser_id <> ? LIMIT 1", [SEED.organiser.orgId]);
      if (other) { let refused = false; try { await org.call("PUT", `/api/organiser/${other.organiser_id}/events/${other.id}/poster`, { imageUploadId: second }); } catch { refused = true; } assert(refused, "another organiser's event"); }
      const r = await org.call("PUT", P, { imageUploadId: second });
      assert(r.changed === false, "same image");
      const cancelled = php(`$e = row('SELECT * FROM events WHERE id = ?', [${js(ev.id)}]); $e['id'] = uuid(); $e['slug'] = 'poster-gone-' . strtolower(random_code(6)); $e['ref'] = new_ref('events'); $e['status'] = 'cancelled'; insert('events', $e); tm_out($e['id']);`);
      await org.call("PUT", `${O}/events/${cancelled}/poster`, { imageUploadId: first }, 409);
    });

    await test("PO3 a change request waiting for review that changes the poster blocks a direct change", async () => {
      await org.call("POST", `${O}/events/${ev.id}/change-requests`, { reason: "New sponsor logos on the poster.", eventChanges: { imageUploadId: first } });
      await org.call("PUT", P, { imageUploadId: first }, 409);
      const pending = one("SELECT id FROM event_change_requests WHERE event_id = ? AND status = 'pending'", [ev.id]);
      await org.call("POST", `${O}/events/${ev.id}/change-requests/${pending.id}/withdraw`, {});
    });

    await test("PO4 staff see it on the overview and the list; Looks fine closes it once", async () => {
      const d = await admin.call("GET", "/api/admin/dashboard");
      assert((d.ops?.poster_changes || 0) >= 1, `overview count: ${d.ops?.poster_changes}`);
      const { changes } = await admin.call("GET", "/api/admin/poster-changes");
      const c = changes.find((x) => x.event_id === ev.id && x.status === "new");
      assert(c && c.title === "Poster Night" && c.organiser && c.changed_by, js(c));
      await admin.call("POST", `/api/admin/poster-changes/${c.id}/ok`, {});
      await admin.call("POST", `/api/admin/poster-changes/${c.id}/ok`, {}, 409);
      assert(one("SELECT status FROM event_poster_changes WHERE id = ?", [c.id]).status === "ok", "marked fine");
      await org.call("GET", "/api/admin/poster-changes", undefined, 403);
    });

    await test("PO5 Put it back restores the earlier poster and emails the organiser; refused after a newer change", async () => {
      const third = await upload("#27ae60");
      await org.call("PUT", P, { imageUploadId: third });
      const c = one("SELECT id FROM event_poster_changes WHERE event_id = ? AND new_upload_id = ?", [ev.id, third]);
      const since = new Date(Date.now() - 1000).toISOString();
      await admin.call("POST", `/api/admin/poster-changes/${c.id}/revert`, {});
      assert((await publicImage()) === second, "the earlier poster is back");
      const mail = one("SELECT subject, body FROM message_outbox WHERE to_address = ? AND subject LIKE 'We put back the earlier poster%' AND created_at >= ?", [SEED.organiser.email, since]);
      assert(mail && /Poster Night/.test(mail.subject) && /\/organisers#\/events\//.test(mail.body), js(mail));
      // A newer change since: putting back the older one is refused.
      const fourth = await upload("#8e44ad"), fifth = await upload("#f39c12");
      await org.call("PUT", P, { imageUploadId: fourth });
      const c4 = one("SELECT id FROM event_poster_changes WHERE event_id = ? AND new_upload_id = ?", [ev.id, fourth]);
      await org.call("PUT", P, { imageUploadId: fifth });
      await admin.call("POST", `/api/admin/poster-changes/${c4.id}/revert`, {}, 409);
      assert((await publicImage()) === fifth, "the newest poster stays");
    });

    await test("PO6 the earlier poster is kept while staff may still put it back", async () => {
      const c = one("SELECT old_upload_id FROM event_poster_changes WHERE event_id = ? AND status = 'new' ORDER BY created_at DESC LIMIT 1", [ev.id]);
      sql(DATA, "UPDATE uploads SET created_at = ? WHERE id = ?", [new Date(Date.now() - 60 * 86400000).toISOString(), c.old_upload_id]);
      php(`uploads_cleanup(); tm_out(1);`);
      assert(one("SELECT COUNT(*) AS n FROM uploads WHERE id = ?", [c.old_upload_id]).n == 1, "the earlier poster was cleared away");
    });

    await test("PO7 the Poster card on a live event and the admin list show without errors", async () => {
      const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
      await ctx.addCookies(Object.entries(org.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      const p = await ctx.newPage();
      p.on("pageerror", (e) => errors.push(e.message)); p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
      await p.goto(`${BASE}/organiser#/events/${ev.id}/details`);
      await p.waitForSelector(".poster-card [data-poster-file]", { state: "attached", timeout: 15000 });
      assert(!(await p.$("#evf #img")), "the review form has no poster field on a live event");
      const before = await publicImage();
      await p.setInputFiles(".poster-card [data-poster-file]", { name: "poster.png", mimeType: "image/png", buffer: await png("#16a085") });
      await p.waitForFunction(() => /Poster updated/.test(document.body.textContent), null, { timeout: 15000 });
      assert((await publicImage()) !== before, "changed from the screen");
      await ctx.clearCookies();
      await ctx.addCookies(Object.entries(admin.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      await p.goto(`${BASE}/admin#/posters-changed`);
      await p.waitForSelector("[data-pc] [data-ok]", { timeout: 15000 });
      assert(/Poster Night/.test(await p.textContent("main")), "listed");
      await ctx.close();
      assert(!errors.length, errors.join(" | "));
    });
  } finally { await b.close(); }
  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures) process.exit(1);
  console.log("All poster tests passed.");
})().catch((e) => { console.error(e); process.exit(1); });
