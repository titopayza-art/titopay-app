// AI providers gateway (lib/aigw.php), GW1-GW30, against a harness instance, the
// local mock Gemini (dev/mock-gemini.js) and the local OpenAI and Anthropic
// stand-ins (dev/mock-llm.js), both started here. Nothing reaches Google, OpenAI
// or Anthropic: these prove TicketRoom's side of each protocol and every rule,
// not the real services (Test connection and Test functions do that on a server
// with real keys).
//
//   GW1  defaults: gateway off, OpenAI and Claude off, nothing sent anywhere
//   GW2  keys per environment, encrypted, never returned (API, page, logs)
//   GW3  the server uses only its own environment's key
//   GW4  switching on is refused until every readiness check passes
//   GW5  Discover models: OpenAI chat models only; Claude with context and limits
//   GW6  Test connection: a wrong key fails without echoing it; OpenAI store:false;
//        Claude's version header, no sampling settings
//   GW7  Test functions: a function with no parameters goes as {} (the mocks
//        refuse []); both functions called and their answers used
//   GW8  a passed test belongs to its key and model: another model needs a new one
//   GW9  both switched on after their checks; audited
//   GW10 routes: Fallback and Smart need a backup; an unready provider is refused
//   GW11 gateway off: the AI Copilot stays on the Gemini path, untouched
//   GW12 AI Copilot through OpenAI: functions run in TicketRoom; within one answer
//        OpenAI's reasoning and call ids go back exactly (the mock checks)
//   GW13 website chat through Claude: thinking blocks go back unchanged within
//        the answer (the mock checks the signature); the chosen language reaches it
//   GW14 the conversation stays TicketRoom's: the next question goes to another
//        provider as plain text, with nothing another provider kept
//   GW15 Automatic fallback: the main provider fails, the backup answers
//   GW16 POPIA: a backup not approved for personal information never receives it
//   GW17 no duplicate operations: once a change was prepared, never moved
//   GW18 a refusal is not shopped around to another provider
//   GW19 quota (429) moves; a wrong key is shown, not hidden
//   GW20 Manual mode never moves
//   GW21 bounded retries: one retry on a passing network fault, never more
//   GW22 time limit per feature
//   GW23 answer length limit per feature
//   GW24 breaker: opens after repeated failures, skips the provider, one trial
//        after the pause, closes on success; admin can clear it
//   GW25 Smart mode: deterministic order and reason, backup first while the
//        main provider is paused
//   GW26 provider budget: refused before sending, moves to the backup; the
//        gateway budget stops everything
//   GW27 reconciliation: reserved first, settled at the real cost, nothing held
//   GW28 emergency stop: any staff can stop a provider, only admins restart
//   GW29 the decisions log: no questions, answers or keys; the page lists it
//   GW30 the AI providers page in a browser (light and dark)
//
//   node tests/aigw.js <dir from serve.sh> [port] [geminiMockPort] [llmMockPort]
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { spawn, execFileSync } = require("child_process");
const { Client, sql, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = Number(process.argv[3] || 8787);
const GPORT = Number(process.argv[4] || process.env.TR_GW_GEMINI_PORT || 8815);
const LPORT = Number(process.argv[5] || process.env.TR_GW_LLM_PORT || 8816);
const BASE = `http://localhost:${PORT}`;
const GMOCK = `http://127.0.0.1:${GPORT}`;
const LMOCK = `http://127.0.0.1:${LPORT}`;
const DATA = path.join(DIR, "ticketroom-data");
const SEED = require(path.join(DIR, "seed.json"));
const ADMIN_PW = process.env.TR_TEST_ADMIN_PASSWORD;
const CHROME = process.env.TR_CHROME || "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const GKEY = "AIzaTest" + crypto.randomBytes(16).toString("hex");
const OKEY = "sk-test-openai-" + crypto.randomBytes(16).toString("hex");
const OKEY_STAGING = "sk-test-openai-staging-" + crypto.randomBytes(12).toString("hex");
const AKEY = "sk-ant-test-" + crypto.randomBytes(16).toString("hex");
const KEYS = [GKEY, OKEY, OKEY_STAGING, AKEY];
const stamp = Date.now().toString(36);
const SHOTS = process.env.TR_SHOTS || "";

let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const js = (v) => JSON.stringify(v);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (query, params = []) => sql(DATA, query, params);
const one = (query, params = []) => q(query, params)[0];
const PRELUDE = `error_reporting(E_ALL); require $argv[1] . '/public_html/api/bootstrap.php'; tr_load(); tr_load_routes();`;
const php = (code, ...args) => execFileSync("php", ["-r", PRELUDE + code, DIR, ...args.map(String)], { encoding: "utf8" });
async function status(p) { try { await p; return 200; } catch (e) { const m = String(e.message).match(/-> (\d{3})/); return m ? +m[1] : 0; } }
const noKeys = (text, where) => { for (const k of KEYS) assert(!String(text).includes(k), `a key appeared in ${where}`); };

async function req(base, p, body) { const r = await fetch(base + p, { method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : js(body) }); return r.json(); }
const llm = (p, body) => req(LMOCK, p, body);
const llmCalls = async (provider) => (await llm("/__mock/calls")).calls.filter((c) => !provider || c.provider === provider).filter((c) => c.method === "POST");
const gemCalls = async () => (await req(GMOCK, "/__mock/calls")).calls;
const resetMocks = async () => { await llm("/__mock/reset", {}); await req(GMOCK, "/__mock/reset", {}); };

function writeConfig(extra = "") {
  const f = path.join(DATA, "config.php");
  let s = fs.readFileSync(f, "utf8").replace(/\n    '(gemini|openai|anthropic|environment)' => [^\n]*,/g, "");
  s = s.replace(/\n\];\s*$/, `\n    'gemini' => ['baseUrl' => '${GMOCK}/v1beta'],\n    'openai' => ['baseUrl' => '${LMOCK}/openai/v1'],\n    'anthropic' => ['baseUrl' => '${LMOCK}/anthropic/v1'],${extra}\n];\n`);
  fs.writeFileSync(f, s);
}
const gwLog = () => { const f = path.join(DATA, "logs", "ai-gateway.log"); return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : ""; };
const gwEvents = () => gwLog().split("\n").filter(Boolean).map((l) => JSON.parse(l));
const stateFile = path.join(DATA, "ai-gateway-state.json");
function setBreaker(p, patch) {
  const s = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8") || "{}") : {};
  if (!s.breakers || Array.isArray(s.breakers)) s.breakers = {}; s.breakers[p] = { ...(s.breakers[p] || {}), ...patch };
  fs.writeFileSync(stateFile, js(s));
}

let admin;
const GW = "/api/admin/ai-gateway";
const info = () => admin.call("GET", GW);
async function prov(p, patch = {}, who = admin) {
  const g = (await info()).providers[p];
  const body = { enabled: g.enabled, model: g.modelSetting, inputCentsPerMillion: g.inputCentsPerMillion, outputCentsPerMillion: g.outputCentsPerMillion, dailyRandCents: g.dailyRandCents,
    monthlyRandCents: g.monthlyRandCents, personalData: g.personalData, effort: g.effort, refusalFallback: g.refusalFallback, ...patch };
  return who.call("PUT", `${GW}/providers/${p}`, body);
}
async function gw(patch = {}, routes = {}, who = admin) {
  const s = (await info()).settings;
  const body = { enabled: s.enabled, dailyRandCents: s.dailyRandCents, monthlyRandCents: s.monthlyRandCents, breakerFailures: s.breakerFailures, breakerCooldownSeconds: s.breakerCooldownSeconds,
    retries: s.retries, smartBudgetPercent: s.smartBudgetPercent, routes: { copilot: { ...s.routes.copilot, ...(routes.copilot || {}) }, chat: { ...s.routes.chat, ...(routes.chat || {}) } }, ...patch };
  return who.call("PUT", GW, body);
}
const route = (fn, r) => gw({}, { [fn]: r });
const ptest = (p, kind) => admin.call("POST", `${GW}/providers/${p}/test`, { kind });
const clearBreakers = async () => { for (const p of ["gemini", "openai", "anthropic"]) await admin.call("POST", `${GW}/providers/${p}/breaker-reset`, {}); };

// The AI Copilot (admin portal) and the website chat, as the other suites drive them.
const COP_KEYS = ["enabled", "model", "advancedModel", "features", "actions", "requestsPerDay", "perAdminHour", "dailyRandCents", "monthlyRandCents", "maxInputTokens",
  "maxOutputTokens", "maxToolCalls", "timeoutSeconds", "maxMessages", "bulkLimit", "highImpactRows", "approvalMinutes", "maxAttachmentKb", "retentionDays"];
async function setCop(patch) {
  const { settings } = await admin.call("GET", "/api/admin/copilot/settings");
  return (await admin.call("PUT", "/api/admin/copilot/settings", { ...Object.fromEntries(COP_KEYS.map((k) => [k, settings[k]])), ...patch })).settings;
}
const AI_KEYS = ["gemini", "model", "customModel", "instructions", "features", "dailyLimit", "monthlyLimit", "maxOutputTokens", "timeoutSeconds", "stream",
  "inputCentsPerMillion", "outputCentsPerMillion", "randPerDollarCents", "retentionDays", "ipMode", "backupModel"];
async function setAi(patch) {
  const { settings } = await admin.call("GET", "/api/admin/ai");
  return (await admin.call("PUT", "/api/admin/settings/ai", { ...Object.fromEntries(AI_KEYS.map((k) => [k, settings[k]])), ...patch })).value;
}
async function setGuard(patch) {
  const { guard, settings } = await admin.call("GET", "/api/admin/ai");
  return admin.call("PUT", "/api/admin/ai/guard", { guard: { ...guard, ...patch }, dailyLimit: settings.dailyLimit, monthlyLimit: settings.monthlyLimit });
}
const fresh = () => q(`DELETE FROM rate_limits WHERE "key" LIKE 'cop%' OR "key" LIKE 'chat%' OR "key" LIKE 'ai%'`);
async function conv() { return (await admin.call("POST", "/api/admin/copilot/conversations", {}, 201)).conversation.id; }
const ask = async (id, text) => (await admin.call("POST", `/api/admin/copilot/conversations/${id}/messages`, { text, requestId: "r" + crypto.randomBytes(8).toString("hex") })).message;
const lastCop = () => { const r = one("SELECT * FROM copilot_messages WHERE role = 'assistant' ORDER BY id DESC LIMIT 1"); return { ...r, data: JSON.parse(r.data_json || "{}") }; };
async function visitor() { const c = new Client(BASE, DATA); await c.refreshCsrf(); c.conv = "gw" + crypto.randomBytes(6).toString("hex"); await c.call("POST", "/api/site/chat/session", {}); return c; }
const chat = (c, message, extra = {}) => c.call("POST", "/api/site/chat", { message, conversation: c.conv, ...extra });
async function staff(role) {
  const email = `gw-${role}+${stamp}@example.test`, pw = `Tst-${crypto.randomBytes(12).toString("base64url")}`;
  await admin.call("POST", "/api/admin/staff", { email, fullName: `Gw ${role}`, roles: [role] });
  php(`q('UPDATE users SET password_hash = ?, email_verified_at = COALESCE(email_verified_at, ?) WHERE email = ?', [hash_secret($argv[2]), now_iso(), $argv[3]]);`, pw, email);
  const c = new Client(BASE, DATA); await c.staffLogin(email, pw); return c;
}
const ledger = (scope) => JSON.parse(php(`echo json_encode(aigw_use($argv[2]));`, scope));
const held = () => Number(one(`SELECT count(*) AS n FROM ai_reservations WHERE (day LIKE 'gp:%' OR day LIKE 'gg:%') AND expires_at > ?`, [Math.floor(Date.now() / 1000)]).n);
function spendTo(scope, mc) { return Number(php(`[$d] = aigw_periods($argv[2]); aigw_rows(aigw_periods($argv[2])); $was = (int) val('SELECT cost_mc FROM ai_ledger WHERE period = ?', [$d]); q('UPDATE ai_ledger SET cost_mc = ? WHERE period = ?', [(int) $argv[3], $d]); echo $was;`, scope, mc)); }

let gemProc, llmProc;
// The suites after this one expect the AI settings as they were found (no
// Gemini key, the Copilot and the website chat off), so they are kept here
// and put back at the end, together with the gateway's own state file.
// The spending ledger is kept whole: the questions asked here must not count
// as the day's website chat for the suites that follow.
const KEPT = { site_settings: ["ai", "copilot", "aigw", "aiguard"], integration_settings: ["gemini", "openai", "anthropic"], ai_ledger: null };
const where = (keys) => keys ? ` WHERE "key" IN (${keys.map(() => "?").join(",")})` : "";
let kept = null;
function keepSettings() {
  kept = Object.fromEntries(Object.entries(KEPT).map(([t, keys]) => [t, q(`SELECT * FROM ${t}${where(keys)}`, keys || [])]));
}
function restoreSettings() {
  if (!kept) return;
  for (const [t, keys] of Object.entries(KEPT)) {
    q(`DELETE FROM ${t}${where(keys)}`, keys || []);
    for (const row of kept[t]) {
      const cols = Object.keys(row);
      q(`INSERT INTO ${t} (${cols.map((c) => `"${c}"`).join(",")}) VALUES (${cols.map(() => "?").join(",")})`, cols.map((c) => row[c]));
    }
  }
  try { fs.unlinkSync(stateFile); } catch { /* not there */ }
}
async function spawnMock(file, args) {
  const p = spawn(process.execPath, [path.join(__dirname, "..", file), ...args.map(String)], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((res, rej) => { p.stdout.once("data", res); p.once("exit", (c) => rej(new Error(`${file} exited ${c}`))); });
  return p;
}

async function main() {
  gemProc = await spawnMock("mock-gemini.js", [GPORT, GKEY]);
  llmProc = await spawnMock("mock-llm.js", [LPORT, OKEY, AKEY]);
  if ((await req(GMOCK, "/__mock/calls")).pid !== gemProc.pid || (await llm("/__mock/calls")).pid !== llmProc.pid) throw new Error("a mock port is answered by another process");
  writeConfig();
  await sleep(2500); // opcache may keep the old config.php for up to 2 seconds
  keepSettings();
  admin = new Client(BASE, DATA); await admin.staffLogin(ADMIN_EMAIL, ADMIN_PW);
  await setGuard({ turnstile: false, minIntervalSeconds: 0, perIpHour: 10000, sharedIpHour: 50000, perSessionHour: 1000, perVisitorDay: 10000, sessionsPerIpHour: 1000, strikesToBlock: 100 });

  await test("GW1 defaults: gateway off, OpenAI and Claude off, nothing sent anywhere", async () => {
    const g = await info();
    assert(g.settings.enabled === false && g.settings.routes.copilot.enabled === false && g.settings.routes.chat.enabled === false, js(g.settings));
    assert(g.providers.openai.enabled === false && g.providers.anthropic.enabled === false && g.providers.gemini.enabled === true, "provider defaults");
    assert(g.providers.openai.personalData === false && g.providers.anthropic.personalData === false, "approved for personal information by default");
    assert(g.providers.openai.dailyRandCents === 0 && g.providers.anthropic.monthlyRandCents === 0, "new providers start with no budget");
    assert(Object.values(g.providers.openai.keys).every((v) => v === false), "keys reported set");
    assert(g.environment === "production" && Object.keys(g.functions).join() === "copilot,chat" && Object.keys(g.modes).join() === "manual,fallback,smart", js({ e: g.environment }));
    const cust = new Client(BASE, DATA); await cust.login(SEED.customer.email, SEED.customer.password, "site");
    assert(await status(cust.call("GET", GW)) === 403, "a customer opened the gateway settings");
    const sp = await staff("support");
    assert(await status(sp.call("GET", GW)) === 403 && await status(sp.call("PUT", `${GW}/providers/openai`, {})) === 403, "support opened or changed the gateway");
    assert((await llmCalls()).length === 0 && (await gemCalls()).length === 0, "something was sent to a provider");
  });

  await test("GW2 keys per environment, encrypted, never returned", async () => {
    assert(await status(admin.call("PUT", "/api/admin/integrations/openai", { currentPassword: "wrong-" + stamp, values: { apiKeyProduction: OKEY } })) >= 400, "saved without the admin password");
    await admin.call("PUT", "/api/admin/integrations/openai", { currentPassword: ADMIN_PW, values: { apiKeyProduction: OKEY, apiKeyStaging: OKEY_STAGING } });
    await admin.call("PUT", "/api/admin/integrations/anthropic", { currentPassword: ADMIN_PW, values: { apiKeyProduction: AKEY } });
    await admin.call("PUT", "/api/admin/integrations/gemini", { currentPassword: ADMIN_PW, values: { apiKey: GKEY } });
    const rows = q(`SELECT * FROM integration_settings WHERE "key" IN ('openai','anthropic')`);
    assert(rows.length === 2 && rows.every((r) => /apiKeyProduction/.test(r.value)), "not stored: " + rows.length);
    noKeys(js(rows), "the database (stored unencrypted)");
    const integ = await admin.call("GET", "/api/admin/integrations");
    noKeys(js(integ), "GET /api/admin/integrations");
    const o = integ.integrations.find((i) => i.key === "openai");
    assert(o && o.fields.find((f) => f.name === "apiKeyProduction").set === true && o.fields.find((f) => f.name === "apiKeyStaging").set === true && o.fields.find((f) => f.name === "apiKeyDevelopment").set === false, js(o));
    const g = await info();
    noKeys(js(g), "GET /api/admin/ai-gateway");
    assert(js(g.providers.openai.keys) === js({ development: false, staging: true, production: true }) && g.providers.anthropic.keys.production === true, js(g.providers.openai.keys));
  });

  await test("GW3 the server uses only its own environment's key", async () => {
    const fp = (p) => php(`echo aigw_key_fp($argv[2]);`, p).trim();
    const prodFp = fp("openai");
    assert(php(`echo aigw_key('openai') === $argv[2] ? 'yes' : 'no';`, OKEY).trim() === "yes", "production key not used in production");
    writeConfig("\n    'environment' => 'staging',");
    try {
      assert(php(`echo aigw_key('openai') === $argv[2] ? 'yes' : 'no';`, OKEY_STAGING).trim() === "yes", "staging key not used on a staging server");
      assert(fp("anthropic") === "", "a production key was used on a staging server");
      assert(fp("openai") !== prodFp, "same fingerprint for different keys");
    } finally { writeConfig(); }
    await sleep(2500);
  });

  await test("GW4 switching on is refused until every readiness check passes", async () => {
    const refused = async (p, patch, re) => { try { await prov(p, { enabled: true, ...patch }); } catch (e) { assert(/-> 422/.test(e.message) && re.test(e.message), e.message); return; } throw new Error(`${p} switched on early`); };
    await refused("openai", {}, /Choose a model/);
    await refused("openai", { model: "mock-gpt-a" }, /Run Test connection.*Run Test functions.*prices.*spending cap/is);
    const g = await info();
    assert(g.providers.openai.enabled === false && g.providers.openai.ready === false, "switched on");
    const ready = Object.fromEntries(g.providers.openai.readiness.map((c) => [c.check, c.ok]));
    assert(ready.key === true && ready.model === false && ready.connection === false && ready.function === false, js(ready));
    assert(await status(admin.call("PUT", `${GW}/providers/nope`, {})) === 404, "unknown provider");
  });

  await test("GW5 Discover models: OpenAI chat models only; Claude with context and limits", async () => {
    const o = await admin.call("POST", `${GW}/providers/openai/discover`, {});
    const ids = o.providers.openai.catalog.models.map((m) => m.id);
    assert(js(ids) === js(["mock-gpt-a", "mock-gpt-b"]), "OpenAI list: " + js(ids));
    const a = await admin.call("POST", `${GW}/providers/anthropic/discover`, {});
    const m = a.providers.anthropic.catalog.models.find((x) => x.id === "claude-opus-5-5");
    assert(m && m.context === 1000000 && m.maxOutput === 128000 && m.capabilities && m.capabilities.length, js(m));
    const get = (await llmCalls()).length; // GETs are not POSTs
    assert(get === 0, "Discover models sent a request that could cost");
    const calls = (await llm("/__mock/calls")).calls;
    assert(calls.some((c) => c.method === "GET" && c.path === "/anthropic/v1/models") && calls.some((c) => c.method === "GET" && c.path === "/openai/v1/models"), "no model listing request");
  });

  await test("GW6 Test connection: wrong key fails without echoing it; protocol details", async () => {
    await prov("openai", { model: "mock-gpt-a", inputCentsPerMillion: 100, outputCentsPerMillion: 400, dailyRandCents: 2000, monthlyRandCents: 20000 });
    await prov("anthropic", { model: "claude-opus-5-5", dailyRandCents: 2000, monthlyRandCents: 20000, effort: "medium" });
    await admin.call("PUT", "/api/admin/integrations/openai", { currentPassword: ADMIN_PW, values: { apiKeyProduction: "sk-test-openai-wrong" } });
    const bad = (await ptest("openai", "connection")).result;
    assert(!bad.ok && /key/i.test(bad.detail) && !bad.detail.includes("sk-test-openai-wrong"), js(bad));
    await admin.call("PUT", "/api/admin/integrations/openai", { currentPassword: ADMIN_PW, values: { apiKeyProduction: OKEY } });
    await resetMocks();
    const ok = (await ptest("openai", "connection")).result;
    assert(ok.ok && ok.model === "mock-gpt-a" && ok.env === "production", js(ok));
    const oc = (await llmCalls("openai"))[0].body;
    assert(oc.store === false && !("temperature" in oc), js(oc));
    const a = (await ptest("anthropic", "connection")).result;
    assert(a.ok && a.model === "claude-opus-5-5", js(a));
    const ac = (await llmCalls("anthropic"))[0];
    assert(!("temperature" in ac.body) && !("top_p" in ac.body) && ac.body.output_config?.effort === "medium" && ac.body.cache_control?.type === "ephemeral", js(ac.body));
    assert(ac.body.fallbacks === "default" && /server-side-fallback-2026-07-01/.test(ac.beta || ""), "refusal fallback not requested with its beta header: " + js({ f: ac.body.fallbacks, beta: ac.beta }));
  });

  await test("GW7 Test functions: no-parameter function as {}, both called, answers used", async () => {
    await resetMocks();
    for (const p of ["openai", "anthropic"]) {
      const r = (await ptest(p, "function")).result;
      assert(r.ok, `${p}: ${js(r)}`);
    }
    const o = await llmCalls("openai");
    const t = o[0].body.tools.find((x) => x.name === "get_server_time");
    assert(t && t.parameters.type === "object" && !Array.isArray(t.parameters.properties) && typeof t.parameters.properties === "object", js(t));
    assert(o.length === 3 && o[2].body.input.some((i) => i.type === "function_call_output") && o[1].body.input.some((i) => i.type === "reasoning" && i.encrypted_content), "OpenAI rounds: " + o.length);
    const a = await llmCalls("anthropic");
    assert(a.length === 3 && a[2].body.messages.some((m) => Array.isArray(m.content) && m.content.some((b) => b.type === "thinking")), "Claude rounds: " + a.length);
  });

  await test("GW8 a passed test belongs to its key and model", async () => {
    let g = await info();
    assert(g.providers.openai.ready === true && g.providers.anthropic.ready === true, js({ o: g.providers.openai.readiness, a: g.providers.anthropic.readiness }));
    await prov("openai", { model: "mock-gpt-b" });
    g = await info();
    const r = Object.fromEntries(g.providers.openai.readiness.map((c) => [c.check, c.ok]));
    assert(r.connection === false && r.function === false && g.providers.openai.ready === false, js(r));
    await prov("openai", { model: "mock-gpt-a" });
    assert((await info()).providers.openai.ready === true, "back on the tested model");
  });

  await test("GW9 both switched on after their checks; audited", async () => {
    await prov("openai", { enabled: true });
    await prov("anthropic", { enabled: true });
    const g = await info();
    assert(g.providers.openai.enabled && g.providers.anthropic.enabled && g.providers.openai.unusable === null, js(g.providers.openai.unusable));
    const audits = q("SELECT action, details FROM audit_log WHERE action LIKE 'aigw.%'");
    assert(audits.some((a) => a.action === "aigw.provider_saved") && audits.some((a) => a.action === "aigw.tested") && audits.some((a) => a.action === "aigw.models_listed"), js(audits.map((a) => a.action)));
    noKeys(js(audits), "the audit log");
  });

  await test("GW10 routes: Fallback and Smart need a backup; unready providers refused", async () => {
    for (const mode of ["fallback", "smart"]) assert(await status(route("copilot", { mode, primary: "openai", secondary: "" })) === 422, `${mode} without a backup`);
    await prov("openai", { enabled: false });
    assert(await status(gw({ enabled: true }, { copilot: { enabled: true, mode: "manual", primary: "openai" } })) === 422, "a switched-off provider was routed");
    await prov("openai", { enabled: true });
    assert((await info()).settings.enabled === false, "the gateway came on");
  });

  await test("GW11 gateway off: the AI Copilot stays on the Gemini path", async () => {
    fresh(); await resetMocks();
    const t = await admin.call("POST", "/api/admin/copilot/test", {});
    assert(t.ok, js(t));
    await setCop({ enabled: true });
    const id = await conv();
    const m = await ask(id, "What needs my attention today?");
    assert(m.role === "assistant" && (await gemCalls()).length > 0 && (await llmCalls()).length === 0, "not on the Gemini path: " + js(m.text));
    assert(!lastCop().data.diag?.gateway, "the gateway answered while off");
  });

  await test("GW12 AI Copilot through OpenAI; reasoning and call ids go back within the answer", async () => {
    fresh(); await resetMocks();
    await gw({ enabled: true }, { copilot: { enabled: true, mode: "manual", primary: "openai", secondary: "" } });
    const id = await conv();
    const m = await ask(id, "What needs my attention today?");
    assert(/needs attention \(openai\)/.test(m.text) && m.blocks.some((b) => b.type === "table"), js(m));
    const o = await llmCalls("openai");
    assert(o.length === 2 && (await gemCalls()).length === 0, `calls: openai ${o.length}`);
    const second = o[1].body.input;
    const fc = second.find((i) => i.type === "function_call"), out = second.find((i) => i.type === "function_call_output");
    assert(fc && out && fc.call_id === out.call_id && fc.name === "operations_queue" && second.some((i) => i.type === "reasoning" && i.encrypted_content), js(second.map((i) => i.type || i.role)));
    const tools = o[0].body.tools.map((x) => x.name);
    assert(tools.includes("operations_queue") && tools.includes("sales_report") && /TicketRoom AI Copilot/.test(o[0].body.instructions), "tools and instructions: " + js(tools.slice(0, 5)));
    const c = lastCop();
    assert(c.data.diag.gateway.provider === "openai" && c.model === "mock-gpt-a" && Number(c.cost_mc) > 0, js({ g: c.data.diag.gateway, model: c.model, cost: c.cost_mc }));
    noKeys(js(o), "the request bodies");
  });

  await test("GW13 website chat through Claude: thinking blocks go back unchanged; language", async () => {
    fresh(); await resetMocks();
    await route("chat", { enabled: true, mode: "manual", primary: "anthropic", secondary: "" });
    await setAi({ gemini: true });
    const v = await visitor();
    const r = await chat(v, "What's on this weekend?", { lang: "zu" });
    assert(r.source === "ai" && /This weekend \(anthropic\)/.test(r.text), js(r));
    const a = await llmCalls("anthropic");
    assert(a.length === 2 && (await gemCalls()).length === 0, "calls: " + a.length);
    const turn = a[1].body.messages.slice(-2);
    assert(turn[0].role === "assistant" && turn[0].content[0].type === "thinking" && turn[0].content[1].type === "tool_use" && turn[1].content[0].type === "tool_result", js(turn));
    assert(js(a[0].body.system).includes("answer in isiZulu"), "the language choice did not reach Claude");
    const row = one("SELECT * FROM chat_messages ORDER BY id DESC LIMIT 1");
    noKeys(js(row), "the chat transcript");
  });

  await test("GW14 the conversation stays TicketRoom's: plain text to the next provider", async () => {
    fresh(); await resetMocks();
    const id = await conv();
    await ask(id, "What needs my attention today?"); // OpenAI, with a function call
    await route("copilot", { primary: "anthropic" });
    const m = await ask(id, "Thanks. Anything else?");
    assert(/anthropic/.test(m.text), js(m.text));
    const a = (await llmCalls("anthropic"))[0].body;
    const raw = js(a.messages);
    assert(a.messages.length === 3 && a.messages.every((x) => typeof x.content === "string" || x.content.every((b) => b.type === "text")), "not plain text: " + raw.slice(0, 300));
    assert(!/call_|rs_|encrypted|function_call|tool_use|thinking/.test(raw), "another provider's state reached Claude: " + raw.slice(0, 300));
    await route("copilot", { primary: "openai" });
  });

  await test("GW15 Automatic fallback: the main provider fails, the backup answers", async () => {
    fresh(); await resetMocks(); await clearBreakers();
    await prov("anthropic", { personalData: true });
    await route("copilot", { mode: "fallback", primary: "openai", secondary: "anthropic" });
    await llm("/__mock/config", { fail: { openai: "500" } });
    const id = await conv();
    const m = await ask(id, "What needs my attention today?");
    assert(/needs attention \(anthropic\)/.test(m.text) && m.blocks.some((b) => b.type === "table"), js(m));
    const c = lastCop().data.diag.gateway;
    assert(c.provider === "anthropic" && c.attempts[0].provider === "openai" && c.attempts[0].note === "unavailable" && c.attempts[1].ok === true, js(c));
    assert(m.blocks.filter((b) => b.type === "table").length === 1, "the first try's tables were kept as well");
    const ev = gwEvents().filter((e) => e.event === "moved").pop();
    assert(ev && ev.from === "openai" && ev.to === "anthropic" && ev.note === "unavailable", js(ev));
  });

  await test("GW16 POPIA: a backup not approved for personal information never receives it", async () => {
    fresh(); await resetMocks(); await clearBreakers();
    await prov("anthropic", { personalData: false });
    await llm("/__mock/config", { fail: { openai: "500" } });
    const id = await conv();
    const m = await ask(id, "What needs my attention today?");
    assert((await llmCalls("anthropic")).length === 0, "Claude received the conversation");
    assert(/OpenAI/.test(m.text), "the error does not name the provider: " + m.text);
    const ev = gwEvents().filter((e) => e.event === "not_moved").pop();
    assert(ev && ev.reason === "popia_not_approved" && ev.to === "anthropic", js(ev));
    await prov("anthropic", { personalData: true });
  });

  await test("GW17 no duplicate operations: once a change was prepared, never moved", async () => {
    fresh(); await resetMocks(); await clearBreakers();
    const id = await conv();
    await ask(id, "Please prepare then fail");
    assert((await llmCalls("anthropic")).length === 0, "the backup started the answer again after a change was prepared");
    const ev = gwEvents().filter((e) => e.event === "not_moved").pop();
    assert(ev && ev.reason === "change_prepared", js(ev));
  });

  await test("GW18 a refusal is not shopped around to another provider", async () => {
    fresh(); await resetMocks(); await clearBreakers();
    const id = await conv();
    const m = await ask(id, "Please refuse this");
    assert((await llmCalls("anthropic")).length === 0, "a refused question went to the backup");
    assert(m.role === "assistant", js(m));
  });

  await test("GW19 quota (429) moves to the backup; a wrong key is shown, not hidden", async () => {
    fresh(); await resetMocks(); await clearBreakers();
    const id = await conv();
    await llm("/__mock/config", { fail: { openai: "429" } });
    const m = await ask(id, "Anything for me?");
    assert(/from anthropic/.test(m.text), js(m.text));
    await llm("/__mock/config", {});
    assert(lastCop().data.diag.gateway.attempts[0].note === "quota", js(lastCop().data.diag.gateway));
    await route("copilot", { mode: "manual", secondary: "" });
    await llm("/__mock/config", { fail: { openai: "401" } });
    const k = await ask(id, "Anything for me?");
    assert(/OpenAI did not accept the API key/.test(k.text) && /under AI providers/.test(k.text), k.text);
    await llm("/__mock/config", {});
    // A different key needs its own tests before it is used.
    await admin.call("PUT", "/api/admin/integrations/openai", { currentPassword: ADMIN_PW, values: { apiKeyProduction: "sk-test-openai-replaced" } });
    try {
      await resetMocks();
      const n = await ask(id, "Anything for me?");
      assert(/OpenAI has not passed its checks with the saved key/.test(n.text) && !n.text.includes("replaced") && (await llmCalls()).length === 0, n.text);
    } finally { await admin.call("PUT", "/api/admin/integrations/openai", { currentPassword: ADMIN_PW, values: { apiKeyProduction: OKEY } }); }
  });

  await test("GW20 Manual mode never moves", async () => {
    fresh(); await resetMocks(); await clearBreakers();
    await route("copilot", { mode: "manual", primary: "openai", secondary: "anthropic" });
    await llm("/__mock/config", { fail: { openai: "500" } });
    const id = await conv();
    const m = await ask(id, "What needs my attention today?");
    assert((await llmCalls("anthropic")).length === 0 && /OpenAI/.test(m.text), "moved in Manual mode: " + m.text);
  });

  await test("GW21 bounded retries: one retry on a passing network fault, never more", async () => {
    fresh(); await resetMocks(); await clearBreakers();
    const id = await conv();
    const m = await ask(id, "flaky: anything for me?");
    assert(/openai/.test(m.text) && (await llmCalls("openai")).length === 2, "flaky: " + (await llmCalls("openai")).length);
    await resetMocks();
    await llm("/__mock/config", { fail: { openai: "500" } });
    await ask(id, "Anything for me?");
    assert((await llmCalls("openai")).length === 2, "a failing provider was asked more than twice: " + (await llmCalls("openai")).length);
    await gw({ retries: 0 }); await resetMocks(); await clearBreakers();
    await llm("/__mock/config", { fail: { openai: "500" } });
    await ask(id, "Anything for me?");
    assert((await llmCalls("openai")).length === 1, "retried with retries off");
    await gw({ retries: 1 });
  });

  await test("GW22 time limit per feature", async () => {
    fresh(); await resetMocks(); await clearBreakers();
    await route("copilot", { maxSeconds: 5 });
    const id = await conv();
    const t = Date.now();
    const m = await ask(id, "slow: anything for me?");
    const took = Date.now() - t;
    assert(took < 9000 && /OpenAI/.test(m.text), `took ${took} ms: ${m.text}`);
    assert(lastCop().data.diag.gateway.attempts[0].note === "timeout", js(lastCop().data.diag.gateway));
    await route("copilot", { maxSeconds: 60 });
  });

  await test("GW23 answer length limit per feature", async () => {
    fresh(); await resetMocks(); await clearBreakers();
    await route("copilot", { maxOutputTokens: 300 });
    await ask(await conv(), "Anything for me?");
    const o = (await llmCalls("openai"))[0].body;
    assert(o.max_output_tokens === 300 + 4096, "OpenAI max_output_tokens " + o.max_output_tokens);
    await route("copilot", { maxOutputTokens: 4096 });
  });

  await test("GW24 breaker: opens, skips the provider, one trial after the pause, closes", async () => {
    fresh(); await resetMocks(); await clearBreakers();
    await gw({ breakerFailures: 2, retries: 0 });
    await llm("/__mock/config", { fail: { openai: "500" } });
    const id = await conv();
    await ask(id, "Anything for me?"); await ask(id, "Anything for me?");
    let g = await info();
    assert(g.providers.openai.breaker.state === "open" && g.providers.openai.unusable === "breaker", js(g.providers.openai.breaker));
    const before = (await llmCalls("openai")).length;
    const m = await ask(id, "Anything for me?");
    assert((await llmCalls("openai")).length === before && /OpenAI/.test(m.text), "the paused provider was called");
    setBreaker("openai", { openUntil: Math.floor(Date.now() / 1000) - 1 });
    await llm("/__mock/config", {});
    assert((await info()).providers.openai.breaker.state === "half-open", "not half-open after the pause");
    const ok = await ask(id, "Anything for me?");
    assert(/openai/.test(ok.text) && (await info()).providers.openai.breaker.state === "closed", "the trial did not close it");
    await llm("/__mock/config", { fail: { openai: "500" } });
    await ask(id, "Anything for me?"); await ask(id, "Anything for me?");
    assert((await info()).providers.openai.breaker.state === "open", "did not open again");
    const r = await admin.call("POST", `${GW}/providers/openai/breaker-reset`, {});
    assert(r.providers.openai.breaker.state === "closed" && r.providers.openai.breaker.failures === 0, "reset");
    await gw({ breakerFailures: 3, retries: 1 });
  });

  await test("GW25 Smart mode: deterministic order and reason; backup first while paused", async () => {
    fresh(); await resetMocks(); await clearBreakers();
    await route("copilot", { mode: "smart", primary: "openai", secondary: "anthropic" });
    const plan = () => JSON.parse(php(`echo json_encode(aigw_plan('copilot', aigw_settings()));`));
    assert(js(plan()) === js({ order: ["openai", "anthropic"], reason: "primary_first" }) && js(plan()) === js(plan()), js(plan()));
    setBreaker("openai", { openUntil: Math.floor(Date.now() / 1000) + 300, failures: 3 });
    assert(js(plan()) === js({ order: ["anthropic", "openai"], reason: "breaker_open" }), js(plan()));
    const m = await ask(await conv(), "What needs my attention today?");
    assert(/\(anthropic\)/.test(m.text) && (await llmCalls("openai")).length === 0, m.text);
    assert(lastCop().data.diag.gateway.reason === "breaker_open", js(lastCop().data.diag.gateway));
    await clearBreakers();
    await prov("anthropic", { personalData: false });
    setBreaker("openai", { openUntil: Math.floor(Date.now() / 1000) + 300, failures: 3 });
    await resetMocks();
    await ask(await conv(), "What needs my attention today?");
    assert((await llmCalls("anthropic")).length === 0, "Smart mode sent personal information to an unapproved backup");
    await clearBreakers(); await prov("anthropic", { personalData: true });
  });

  await test("GW26 provider budget refuses before sending and moves; gateway budget stops all", async () => {
    fresh(); await resetMocks(); await clearBreakers();
    await route("copilot", { mode: "fallback", primary: "openai", secondary: "anthropic" });
    const was = spendTo("gp:openai", 2000 * 1000);
    try {
      const m = await ask(await conv(), "What needs my attention today?");
      assert((await llmCalls("openai")).length === 0 && /\(anthropic\)/.test(m.text), "over the provider budget: " + m.text);
      assert(lastCop().data.diag.gateway.attempts[0].note === "budget", js(lastCop().data.diag.gateway));
    } finally { spendTo("gp:openai", was); }
    await resetMocks();
    const g = (await info()).settings;
    const wasG = spendTo("gg", g.dailyRandCents * 1000);
    try {
      await ask(await conv(), "What needs my attention today?");
      assert((await llmCalls()).length === 0, "sent while the gateway budget was used up");
    } finally { spendTo("gg", wasG); }
  });

  await test("GW27 reconciliation: reserved first, settled at the real cost, nothing held", async () => {
    fresh(); await resetMocks(); await clearBreakers();
    await route("copilot", { mode: "manual", primary: "openai", secondary: "" });
    const p0 = ledger("gp:openai").day, g0 = ledger("gg").day;
    await ask(await conv(), "What needs my attention today?");
    const p1 = ledger("gp:openai").day, g1 = ledger("gg").day;
    const calls = await llmCalls("openai");
    const tin = calls.reduce((n, c) => n + Math.ceil(js(c.body).length / 4), 0), tout = calls.length * 20;
    const expect = Number(php(`echo aigw_cost_mc('openai', 'mock-gpt-a', (int) $argv[2], (int) $argv[3]);`, tin, tout));
    assert(p1.calls - p0.calls === calls.length && p1.tokensOut - p0.tokensOut === tout && Math.abs((p1.costMc - p0.costMc) - expect) <= calls.length, js({ p0, p1, expect, tin }));
    assert(g1.costMc - g0.costMc === p1.costMc - p0.costMc && g1.calls - g0.calls === calls.length, js({ g0, g1 }));
    assert(held() === 0 && p1.heldMc === 0, "a reservation was left held");
    const c = lastCop();
    assert(Number(c.tokens_in) === p1.tokensIn - p0.tokensIn, "the Copilot's own count differs: " + js({ c: c.tokens_in, p: p1.tokensIn - p0.tokensIn }));
  });

  await test("GW28 emergency stop: any staff can stop a provider, only admins restart", async () => {
    fresh(); await resetMocks();
    const fin = await staff("finance");
    await fin.call("POST", `${GW}/providers/openai/stop`, {});
    let g = await info();
    assert(g.providers.openai.stopped === true && g.providers.openai.unusable === "stopped", js(g.providers.openai));
    const m = await ask(await conv(), "What needs my attention today?");
    assert((await llmCalls("openai")).length === 0 && /OpenAI/.test(m.text), "a stopped provider was called");
    assert(await status(fin.call("POST", `${GW}/providers/openai/start`, {})) === 403, "finance restarted it");
    g = await admin.call("POST", `${GW}/providers/openai/start`, {});
    assert(g.providers.openai.stopped === false, "restart");
    assert(q("SELECT action FROM audit_log WHERE action IN ('aigw.emergency_stop','aigw.restarted')").length === 2, "stop and restart not audited");
  });

  await test("GW29 decisions log: no questions, answers or keys", async () => {
    const log = gwLog();
    assert(log.length > 0 && gwEvents().some((e) => e.event === "answered") && gwEvents().some((e) => e.event === "moved"), "log empty");
    for (const s of ["needs my attention", "Anything for me", "This weekend", "needs attention (", "prepare then fail"]) assert(!log.includes(s), `the log holds conversation text: ${s}`);
    noKeys(log, "the gateway log");
    const errs = path.join(DATA, "php-errors.log");
    if (fs.existsSync(errs)) noKeys(fs.readFileSync(errs, "utf8"), "the PHP error log");
    const g = await info();
    assert(g.log.length > 0 && g.log[0].at, "the page does not list decisions");
    noKeys(js(g), "the AI providers page data");
  });

  await test("GW30 the AI providers page in a browser (light and dark)", async () => {
    let chromium; try { ({ chromium } = require("playwright")); } catch { throw new Error("playwright not installed"); }
    const browser = await chromium.launch({ executablePath: fs.existsSync(CHROME) ? CHROME : undefined });
    try {
      const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1 });
      await ctx.addCookies(Object.entries(admin.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => { if (m.type() === "error" && !/status of 422/.test(m.text())) errors.push(m.text()); }); // the refused save below is expected
      await page.goto(`${BASE}/admin#/ai-providers`);
      await page.waitForSelector("[data-prov=anthropic]", { timeout: 15000 });
      const html = await page.content();
      noKeys(html, "the page");
      assert(await page.locator("[data-prov]").count() === 3 && await page.locator(".gw-routes tbody tr").count() === 2, "cards or routes missing");
      assert(/This server uses the\s+Production\s+keys/.test(await page.locator(".callout").first().innerText()), "environment callout");
      assert(await page.locator("a[href='#/ai-providers']").count() === 1, "no menu link");
      const card = page.locator("[data-prov=openai]");
      assert(/On/.test(await card.locator(".badge").first().innerText()) && await card.locator(".gw-ready li.ok").count() === 6, "OpenAI card readiness");
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "ai-providers.png"), fullPage: true });
      // A wrong choice is refused with the server's reason, shown to the admin.
      await page.selectOption("[data-route=chat] [name=mode]", "fallback");
      await page.selectOption("[data-route=chat] [name=secondary]", "");
      await page.click("#gw-form button.btn-primary");
      await page.waitForSelector(".toast", { timeout: 5000 });
      assert(/backup provider/i.test(await page.locator(".toast").last().innerText()), "no reason shown");
      await page.emulateMedia({ colorScheme: "dark" });
      await page.reload(); await page.waitForSelector("[data-prov=anthropic]");
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "ai-providers-dark.png"), fullPage: false });
      const width = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
      assert(width, "the page scrolls sideways");
      const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
      await phone.addCookies(Object.entries(admin.cookies).map(([name, value]) => ({ name, value, url: BASE })));
      const pp = await phone.newPage(); await pp.goto(`${BASE}/admin#/ai-providers`); await pp.waitForSelector("[data-prov=anthropic]");
      assert(await pp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "the page scrolls sideways on a phone");
      assert(errors.length === 0, "console errors: " + errors.join(" | "));
    } finally { await browser.close(); }
  });

}

main().catch((e) => { failures++; console.log("FAIL  setup  " + e.stack); }).finally(() => {
  for (const p of [gemProc, llmProc]) if (p) p.kill();
  try { restoreSettings(); } catch (e) { console.log("cleanup: " + e.message); }
  try { writeConfig(); const f = path.join(DATA, "config.php"); fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/\n    '(gemini|openai|anthropic)' => [^\n]*,/g, "")); } catch { /* the harness may be gone */ }
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
});
