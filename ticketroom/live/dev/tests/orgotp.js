// Organisers always sign in with an emailed code, OT1-OT4:
//   OT1 the right password alone gives no session: an email code is asked for
//       and sent to the account email
//   OT2 a wrong code is refused; the right one signs in once, and not again
//   OT3 the setting cannot be turned off, and the profile shows it on
//   OT4 customers who did not turn it on still sign in with their password
//
//   node tests/orgotp.js <dir from serve.sh> [port]
const path = require("path");
const { Client, outbox } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: orgotp.js <dir from serve.sh> [port]"); process.exit(2); }
const BASE = `http://localhost:${process.argv[3] || 8787}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const refused = async (p) => { try { await p; return false; } catch { return true; } };

(async () => {
  const { email, password } = SEED.organiser;
  let c, first;

  await test("OT1 the password alone gives no organiser session; a code is emailed", async () => {
    c = new Client(BASE, DATA);
    const since = new Date(Date.now() - 2000).toISOString();
    first = await c.call("POST", "/api/auth/login", { email, password, portal: "organiser" });
    assert(first.mfaRequired && first.mfaType === "email" && first.challenge && !first.user, JSON.stringify(first));
    assert(await refused(c.call("GET", "/api/auth/me")) || !(await c.call("GET", "/api/auth/me")).user, "signed in before the code");
    first.code = outbox(DATA, email, /\b(\d{6})\b/, { after: since })[1];
    assert(/^\d{6}$/.test(first.code), "no code in the email");
  });

  await test("OT2 a wrong code is refused; the right one signs in once", async () => {
    const wrong = first.code === "000000" ? "111111" : "000000";
    assert(await refused(c.call("POST", "/api/auth/login-code/verify", { challenge: first.challenge, code: wrong })), "wrong code accepted");
    const v = await c.call("POST", "/api/auth/login-code/verify", { challenge: first.challenge, code: first.code });
    assert(v.user && v.user.email.toLowerCase() === email.toLowerCase(), JSON.stringify(v));
    await c.refreshCsrf();
    assert(await refused(new Client(BASE, DATA).call("POST", "/api/auth/login-code/verify", { challenge: first.challenge, code: first.code })), "the code worked twice");
  });

  await test("OT3 organisers cannot turn it off; the profile shows it on", async () => {
    const me = await c.call("GET", "/api/auth/me");
    assert(Number((me.user || me).email_otp_enabled) === 1, JSON.stringify(me).slice(0, 300));
    assert(await refused(c.call("PUT", "/api/auth/me/email-otp", { enabled: false, password })), "turned off");
    const again = new Client(BASE, DATA);
    const r = await again.call("POST", "/api/auth/login", { email, password, portal: "organiser" });
    assert(r.mfaRequired && r.mfaType === "email", "still asks for a code");
  });

  await test("OT4 customers without the setting sign in with their password", async () => {
    const cust = new Client(BASE, DATA);
    const r = await cust.call("POST", "/api/auth/login", { email: SEED.customer.email, password: SEED.customer.password, portal: "customer" });
    assert(!r.mfaRequired && r.user, JSON.stringify(r));
  });

  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures) process.exit(1);
  console.log("All organiser sign-in code tests passed.");
})().catch((e) => { console.error(e); process.exit(1); });
