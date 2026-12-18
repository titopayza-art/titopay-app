// New organiser sign-up alerts, OA1-OA3:
//   OA1 a new organiser sign-up emails the alerts address with their details
//   OA2 staff change the address under Settings; a bad address is refused
//   OA3 blank turns the alerts off; an email that already has an account sends none
//
//   node tests/orgalert.js <dir from serve.sh> [port]
const path = require("path");
const { Client, sql, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: orgalert.js <dir from serve.sh> [port]"); process.exit(2); }
const BASE = `http://localhost:${process.argv[3] || 8787}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const stamp = Date.now();
const mails = (to, since) => sql(DATA, "SELECT subject, body FROM message_outbox WHERE lower(to_address) = lower(?) AND subject LIKE 'New organiser sign-up%' AND created_at >= ?", [to, since]);
const signup = (email, organisation) => new Client(BASE, DATA).call("POST", "/api/organiser/signup", { fullName: "Alert Tester", email, password: "Alert-test-pass-2026", organisation, acceptTerms: true }, 201);

(async () => {
  const admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, process.env.TR_TEST_ADMIN_PASSWORD);
  const support = (await admin.call("GET", "/api/admin/settings")).settings.support;
  const put = (signupAlerts) => admin.call("PUT", "/api/admin/settings/support", { email: support.email, responseTime: support.responseTime, signupAlerts });

  await test("OA1 a new organiser sign-up emails the alerts address", async () => {
    assert(support.signupAlerts === "ticketroom.rsa@gmail.com", support.signupAlerts);
    const since = new Date(Date.now() - 2000).toISOString();
    await signup(`alert-a-${stamp}@example.test`, `Alert Productions ${stamp}`);
    const m = mails("ticketroom.rsa@gmail.com", since).filter((x) => x.subject.includes(String(stamp)));
    assert(m.length === 1 && m[0].subject.includes(`Alert Productions ${stamp}`) && m[0].body.includes(`alert-a-${stamp}@example.test`), JSON.stringify(m));
  });

  await test("OA2 staff change the address; a bad one is refused", async () => {
    let refused = false; try { await put("not-an-email"); } catch { refused = true; }
    assert(refused, "bad address saved");
    await put("alerts-" + stamp + "@example.test");
    const since = new Date(Date.now() - 2000).toISOString();
    await signup(`alert-b-${stamp}@example.test`, `Second Alert ${stamp}`);
    assert(mails(`alerts-${stamp}@example.test`, since).length === 1, "not sent to the new address");
  });

  await test("OA3 blank turns alerts off; an existing email sends none", async () => {
    await put("");
    const since = new Date(Date.now() - 2000).toISOString();
    await signup(`alert-c-${stamp}@example.test`, `Third Alert ${stamp}`);
    assert(!sql(DATA, "SELECT id FROM message_outbox WHERE subject = ? AND created_at >= ?", [`New organiser sign-up: Third Alert ${stamp}`, since]).length, "sent while off");
    await put("ticketroom.rsa@gmail.com");
    await signup(SEED.organiser.email, "Already Here");
    assert(!mails("ticketroom.rsa@gmail.com", since).some((x) => x.subject.includes("Already Here")), "sent for an existing account");
  });

  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures) process.exit(1);
  console.log("All organiser sign-up alert tests passed.");
})().catch((e) => { console.error(e); process.exit(1); });
