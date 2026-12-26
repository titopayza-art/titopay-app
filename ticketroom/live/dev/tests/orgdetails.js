// Organiser details changes and admin approval, OD1-OD7:
//   OD1 an approved organiser's change waits for review; sending again
//       replaces it; sending the live details back or withdrawing ends it
//   OD2 only staff see and decide requests; customers and organisers cannot
//   OD3 decisions are guarded: a stale screen, a missing reason and a second
//       decision are refused; a rejection is emailed with the reason
//   OD4 approval applies the change and emails both the old and new address
//       when the contact email changes
//   OD5 approval is refused when the live details moved after the request
//   OD6 an organiser not yet reviewed still updates directly
//   OD7 in the browser: the organiser sees "Send for approval" and the
//       waiting change; staff approve it from the admin page
//
//   node tests/orgdetails.js <dir from serve.sh> [port]
const path = require("path");
const { Client, ADMIN_EMAIL, sql } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: orgdetails.js <dir from serve.sh> [port]"); process.exit(2); }
const BASE = `http://localhost:${process.argv[3] || 8787}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const js = (v) => JSON.stringify(v);
const refused = async (p, codes) => { try { await p; } catch (e) { if (codes.some((c) => e.message.includes(`-> ${c}`))) return; throw e; } throw new Error(`expected ${codes.join(" or ")}`); };
const mails = (to, after) => sql(DATA, "SELECT subject, body FROM message_outbox WHERE lower(to_address) = lower(?) AND created_at > ? ORDER BY created_at", [to, after]);

(async () => {
  const ORG = SEED.organiser.orgId, base = `/api/organiser/${ORG}`;
  const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, process.env.TR_TEST_ADMIN_PASSWORD);
  const org = new Client(BASE, DATA); await org.login(SEED.organiser.email, SEED.organiser.password, "organiser");
  const cust = new Client(BASE, DATA); await cust.login(SEED.customer.email, SEED.customer.password, "customer");
  const live0 = sql(DATA, "SELECT name, contact_email, contact_phone, description, status, logo_upload_id FROM organisers WHERE id = ?", [ORG])[0];
  const restore = () => {
    sql(DATA, "UPDATE organisers SET name = ?, contact_email = ?, contact_phone = ?, description = ?, status = ?, logo_upload_id = ? WHERE id = ?",
      [live0.name, live0.contact_email, live0.contact_phone, live0.description, live0.status, live0.logo_upload_id, ORG]);
    sql(DATA, "UPDATE organiser_change_requests SET status = 'withdrawn', pending_key = NULL WHERE organiser_id = ? AND status = 'pending'", [ORG]);
  };
  sql(DATA, "UPDATE organisers SET status = 'approved' WHERE id = ?", [ORG]);
  sql(DATA, "UPDATE organiser_change_requests SET status = 'withdrawn', pending_key = NULL WHERE organiser_id = ? AND status = 'pending'", [ORG]);
  const live = async () => (await org.call("GET", base)).organiser;
  const send = async (over) => { const o = await live(); return org.call("PATCH", base, { name: o.name, contactEmail: o.contactEmail, contactPhone: o.contactPhone || undefined, description: o.description || "", ...over }); };

  try {
    await test("OD1 a change waits; sending again replaces it; the live details back or withdrawing ends it", async () => {
      const before = await live();
      const r = await send({ description: "We run open-air shows in the Eastern Cape. First version." });
      assert(r.review === true && r.detailsChange?.status === "pending" && r.detailsChange.changes.description?.includes("First version"), js(r.detailsChange));
      assert((await live()).description === before.description, "live details changed before approval");
      const r2 = await send({ description: "We run open-air shows in the Eastern Cape. Second version." });
      assert(r2.detailsChange.id === r.detailsChange.id && r2.detailsChange.changes.description.includes("Second version"), js(r2.detailsChange));
      const n = sql(DATA, "SELECT count(*) AS n FROM organiser_change_requests WHERE organiser_id = ? AND status = 'pending'", [ORG])[0].n;
      assert(Number(n) === 1, `pending requests: ${n}`);
      const back = await send({});
      assert(back.review === false && back.detailsChange?.status !== "pending", js(back.detailsChange));
      await send({ description: "Third version, to withdraw." });
      const w = await org.call("DELETE", `${base}/details-change`);
      assert(w.detailsChange?.status !== "pending", js(w.detailsChange));
      await refused(org.call("DELETE", `${base}/details-change`), [404]);
      const same = await send({});
      assert(same.unchanged === true, js(same));
    });

    await test("OD2 only staff see and decide requests", async () => {
      await send({ description: "Permissions check." });
      await refused(cust.call("GET", "/api/admin/organiser-changes"), [403]);
      await refused(org.call("GET", "/api/admin/organiser-changes"), [403]);
      await refused(new Client(BASE, DATA).call("GET", "/api/admin/organiser-changes"), [401]);
      const { requests } = await admin.call("GET", "/api/admin/organiser-changes?status=pending");
      const r = requests.find((x) => x.organiser_id === ORG || x.organiserId === ORG);
      assert(r && r.organiser_name && r.changes.description === "Permissions check." && r.before && "description" in r.before, js(r));
      await refused(org.call("POST", `/api/admin/organiser-changes/${r.id}/review`, { decision: "approve", seen: r.updated_at }), [403]);
      await refused(cust.call("PATCH", base, { name: "Taken over", contactEmail: "x@example.test" }), [403, 404]);
    });

    await test("OD3 a stale screen, a missing reason and a second decision are refused; a rejection is emailed", async () => {
      const { requests } = await admin.call("GET", "/api/admin/organiser-changes?status=pending");
      const r = requests.find((x) => (x.organiser_id || x.organiserId) === ORG);
      await refused(admin.call("POST", `/api/admin/organiser-changes/${r.id}/review`, { decision: "approve", seen: "2000-01-01T00:00:00Z" }), [409]);
      await refused(admin.call("POST", `/api/admin/organiser-changes/${r.id}/review`, { decision: "reject", note: "no", seen: r.updated_at }), [400, 422]);
      const since = new Date(Date.now() - 1000).toISOString();
      const ok = await admin.call("POST", `/api/admin/organiser-changes/${r.id}/review`, { decision: "reject", note: "Please keep the about text in English.", seen: r.updated_at });
      assert(ok.status === "rejected", js(ok));
      await refused(admin.call("POST", `/api/admin/organiser-changes/${r.id}/review`, { decision: "approve", seen: r.updated_at }), [409]);
      const m = mails(live0.contact_email, since);
      assert(m.some((x) => x.subject === "Your organiser details were not changed" && x.body.includes("Please keep the about text in English.")), js(m.map((x) => x.subject)));
      const g = await org.call("GET", base);
      assert(g.detailsChange?.status === "rejected" && g.detailsChange.reviewNote === "Please keep the about text in English.", js(g.detailsChange));
      assert(g.organiser.description === live0.description, "rejected change was applied");
      const audit = sql(DATA, "SELECT count(*) AS n FROM audit_log WHERE action = 'organiser.details_change_rejected' AND entity_id = ?", [ORG])[0].n;
      assert(Number(audit) >= 1, "no audit entry");
    });

    await test("OD4 approval applies the change and emails the old and new address", async () => {
      const newEmail = `org-new-${Date.now()}@example.test`;
      const before = await live();
      await send({ name: `${before.name} Live`, contactEmail: newEmail });
      const { requests } = await admin.call("GET", "/api/admin/organiser-changes?status=pending");
      const r = requests.find((x) => (x.organiser_id || x.organiserId) === ORG);
      assert(r.changes.contactEmail === newEmail && r.changes.name === `${before.name} Live`, js(r.changes));
      const since = new Date(Date.now() - 1000).toISOString();
      const ok = await admin.call("POST", `/api/admin/organiser-changes/${r.id}/review`, { decision: "approve", seen: r.updated_at });
      assert(ok.status === "approved", js(ok));
      const now = await live();
      assert(now.name === `${before.name} Live` && now.contactEmail === newEmail, js({ name: now.name, email: now.contactEmail }));
      for (const to of [newEmail, before.contactEmail]) assert(mails(to, since).some((x) => x.subject === "Your organiser details are updated"), `no approval email to ${to}`);
      const { requests: done } = await admin.call("GET", "/api/admin/organiser-changes?status=reviewed");
      assert(done.some((x) => x.id === r.id && x.status === "approved"), "not listed as decided");
      restore();
    });

    await test("OD5 approval is refused when the live details moved after the request", async () => {
      await send({ description: "Moved underneath." });
      const { requests } = await admin.call("GET", "/api/admin/organiser-changes?status=pending");
      const r = requests.find((x) => (x.organiser_id || x.organiserId) === ORG);
      sql(DATA, "UPDATE organisers SET description = ? WHERE id = ?", ["Changed by someone else", ORG]);
      await refused(admin.call("POST", `/api/admin/organiser-changes/${r.id}/review`, { decision: "approve", seen: r.updated_at }), [409]);
      assert((await live()).description === "Changed by someone else", "overwrote the newer details");
      restore();
    });

    await test("OD6 an organiser not yet reviewed still updates directly", async () => {
      sql(DATA, "UPDATE organisers SET status = 'pending' WHERE id = ?", [ORG]);
      const r = await send({ description: "Direct while waiting for approval." });
      assert(r.review === false && r.organiser.description === "Direct while waiting for approval.", js({ review: r.review, d: r.organiser.description }));
      const n = sql(DATA, "SELECT count(*) AS n FROM organiser_change_requests WHERE organiser_id = ? AND status = 'pending'", [ORG])[0].n;
      assert(Number(n) === 0, "a request was made for an unreviewed organiser");
      restore();
    });

    const { chromium } = require("playwright");
    const br = await chromium.launch({ executablePath: CHROME });
    try {
      await test("OD7 the organiser sends for approval; staff approve it from the admin page", async () => {
        const errors = [];
        const ctx = await br.newContext({ viewport: { width: 1280, height: 900 } });
        await ctx.addCookies(Object.entries(org.cookies).map(([name, value]) => ({ name, value, url: BASE })));
        const p = await ctx.newPage();
        p.on("pageerror", (e) => errors.push(e.message));
        await p.goto(`${BASE}/organisers#/settings`);
        await p.waitForSelector('button:has-text("Send for approval")', { timeout: 15000 });
        await p.fill('textarea[name="description"]', "Sent from the browser for approval.");
        await p.click('button:has-text("Send for approval")');
        await p.waitForSelector('[data-details-change="pending"]', { timeout: 10000 });
        const actx = await br.newContext({ viewport: { width: 1366, height: 900 } });
        await actx.addCookies(Object.entries(admin.cookies).map(([name, value]) => ({ name, value, url: BASE })));
        const a = await actx.newPage();
        a.on("pageerror", (e) => errors.push(e.message));
        await a.goto(`${BASE}/admin#/organiser-changes`);
        const card = a.locator(".oc-item", { hasText: "Sent from the browser for approval." });
        await card.waitFor({ timeout: 15000 });
        await card.locator("[data-approve]").click();
        await a.locator(".oc-item", { hasText: "Sent from the browser for approval." }).waitFor({ state: "detached", timeout: 10000 }).catch(() => {});
        const now = await live();
        assert(now.description === "Sent from the browser for approval.", now.description);
        await ctx.close(); await actx.close();
        assert(!errors.length, errors.join(" | "));
      });
    } finally { await br.close(); }
  } finally { restore(); }

  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures) process.exit(1);
  console.log("All organiser details tests passed.");
})().catch((e) => { console.error(e); process.exit(1); });
