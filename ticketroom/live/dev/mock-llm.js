// Local stand-ins for the OpenAI Responses API and the Anthropic Messages API,
// for dev/tests/aigw.js. Nothing here talks to OpenAI or Anthropic.
//
//   node dev/mock-llm.js <port> <openaiKey> <anthropicKey>
//
//   POST /openai/v1/responses        GET /openai/v1/models
//   POST /anthropic/v1/messages      GET /anthropic/v1/models
//
// Each refuses what the real API refuses, so a wrong request fails here too:
//   both:      a wrong key (401); an unknown model (404); a tool whose parameter
//              schema has "properties": [] instead of {} (400); a tool result
//              that answers no call made earlier in the same request (400)
//   OpenAI:    store must be false (TicketRoom never stores conversations at
//              OpenAI); a reasoning item without its encrypted content (400)
//   Anthropic: anthropic-version must be 2026-10-21; temperature, top_p and
//              top_k are refused (400); turns must alternate, starting with the
//              user; Claude's own turn must come back unchanged (its thinking
//              block signature is checked) and tool_use input must be an object
//              ({} not []); fallbacks need the server-side-fallback beta header
// What it answers depends on the last user text:
//   "Reply with the single word OK."   -> OK
//   automated function-calling check   -> get_server_time, then lookup_code, then
//                                         one line repeating what they returned
//   needs my attention                 -> operations_queue (no arguments), then a summary
//   prepare then fail                  -> propose_promo_code, then 500
//   weekend                            -> search_events {}, then the titles found
//   fail500 / quota / refuse / slow    -> 500 / 429 / a refusal / waits 6 s
//   flaky                              -> 503 the first time, then answers
//   anything else                      -> a short general answer naming the provider
// POST /__mock/config {fail: {openai: "500"}} makes every request to that provider
// fail that way until cleared. GET /__mock/calls lists what arrived (no keys).
const http = require("http");
const [, , PORT, OPENAI_KEY, ANTHROPIC_KEY] = process.argv;
let calls = [];
let fail = {};
const flaky = new Set();
const sigs = new Set();

const OPENAI_MODELS = ["mock-gpt-a", "mock-gpt-b"];
const ANTHROPIC_MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"];
const send = (res, code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
const err = (res, code, provider, message, type = "invalid_request_error") => send(res, code, provider === "openai" ? { error: { message, type, code: null } } : { type: "error", error: { type, message } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function schemaProblem(schema, where) {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return `${where}: schema must be an object`;
  if (schema.type !== "object") return `${where}: type must be "object"`;
  if (schema.properties !== undefined && (typeof schema.properties !== "object" || Array.isArray(schema.properties))) return `${where}.properties: [] is not of type 'object'`;
  return null;
}
// What the conversation asks, and the function results so far (by name).
function plan(question, results, provider) {
  const q = question.toLowerCase();
  const got = (n) => results.find((r) => r.name === n);
  if (q.includes("reply with the single word ok")) return { text: "OK" };
  if (q.includes("automated function-calling check")) {
    if (!got("get_server_time")) return { call: ["get_server_time", {}] };
    if (!got("lookup_code")) return { call: ["lookup_code", { code: "TR-CHECK-7" }] };
    const t = JSON.parse(got("get_server_time").output), s = JSON.parse(got("lookup_code").output);
    return { text: `Time ${t.time}, status ${s.status}.` };
  }
  if (q.includes("needs my attention")) {
    if (!got("operations_queue")) return { call: ["operations_queue", {}] };
    return { text: `Here is what needs attention (${provider}).` };
  }
  if (q.includes("prepare then fail")) {
    if (!got("propose_promo_code")) return { call: ["propose_promo_code", { event: "no-such-event", code: "GW10", kind: "percent", value: 10 }] };
    return { status: 500 };
  }
  if (q.includes("weekend")) {
    if (!got("search_events")) return { call: ["search_events", {}] };
    let titles = [];
    try { titles = (JSON.parse(got("search_events").output).events || []).map((e) => e.title); } catch { /* not JSON */ }
    return { text: `This weekend (${provider}): ${titles.slice(0, 3).join(", ") || "nothing listed"}.` };
  }
  if (q.includes("fail500")) return { status: 500 };
  if (q.includes("quota")) return { status: 429 };
  if (q.includes("refuse")) return { refuse: true };
  return { text: `A short answer from ${provider}.` };
}

async function openai(req, res, body) {
  if (req.headers.authorization !== `Bearer ${OPENAI_KEY}`) return err(res, 401, "openai", "Incorrect API key provided.", "invalid_api_key");
  if (req.method === "GET") return send(res, 200, { object: "list", data: [...OPENAI_MODELS, "mock-embedding-3"].map((id) => ({ id, object: "model", created: 1760000000, owned_by: "mock" })) });
  if (!OPENAI_MODELS.includes(body.model)) return err(res, 404, "openai", `The model \`${body.model}\` does not exist or you do not have access to it.`, "model_not_found");
  if (body.store !== false) return err(res, 400, "openai", "This test requires store: false.");
  for (const [i, t] of (body.tools || []).entries()) {
    if (t.type !== "function") return err(res, 400, "openai", `tools[${i}].type must be function`);
    const p = schemaProblem(t.parameters, `tools[${i}].parameters`); if (p) return err(res, 400, "openai", `Invalid schema for function '${t.name}': ${p}`);
  }
  const callIds = new Set(); const results = []; let question = "";
  for (const [i, it] of (body.input || []).entries()) {
    if (it.type === "reasoning" && !it.encrypted_content) return err(res, 400, "openai", `input[${i}]: reasoning item without encrypted_content cannot be used with store: false`);
    if (it.type === "function_call") callIds.add(it.call_id);
    if (it.type === "function_call_output") {
      if (!callIds.has(it.call_id)) return err(res, 400, "openai", `No tool call found for function call output with call_id ${it.call_id}.`);
      const name = (body.input.find((x) => x.type === "function_call" && x.call_id === it.call_id) || {}).name;
      results.push({ name, output: it.output });
    }
    if (it.role === "user") question = typeof it.content === "string" ? it.content : (it.content || []).filter((c) => c.type === "input_text").map((c) => c.text).join(" ");
  }
  const out = await act("openai", question, results, res);
  if (!out) return;
  const usage = { input_tokens: Math.ceil(JSON.stringify(body).length / 4), output_tokens: 20, total_tokens: 0 };
  if (out.call) {
    const id = "call_" + Math.random().toString(36).slice(2, 10);
    return send(res, 200, { id: "resp_x", object: "response", status: "completed", output: [
      { id: "rs_" + id, type: "reasoning", summary: [], encrypted_content: "enc-" + id },
      { id: "fc_" + id, type: "function_call", status: "completed", call_id: id, name: out.call[0], arguments: JSON.stringify(out.call[1]) }], usage });
  }
  if (out.refuse) return send(res, 200, { id: "resp_x", object: "response", status: "completed", output: [{ id: "msg_r", type: "message", role: "assistant", status: "completed", content: [{ type: "refusal", refusal: "I can't help with that." }] }], usage });
  return send(res, 200, { id: "resp_x", object: "response", status: "completed", output: [{ id: "msg_1", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: out.text, annotations: [] }] }], usage });
}

async function anthropic(req, res, body) {
  if (req.headers["x-api-key"] !== ANTHROPIC_KEY) return err(res, 401, "anthropic", "invalid x-api-key", "authentication_error");
  if (req.headers["anthropic-version"] !== "2026-10-21") return err(res, 400, "anthropic", `anthropic-version: expected 2026-10-21, got ${req.headers["anthropic-version"]}`);
  if (req.method === "GET") return send(res, 200, { data: ANTHROPIC_MODELS.map((id) => ({ type: "model", id, display_name: id.replace(/-/g, " "), created_at: "2026-10-01T00:00:00Z", max_input_tokens: 1000000, max_tokens: 128000,
    capabilities: { image_input: { supported: true }, pdf_input: { supported: true }, thinking: { supported: true, types: { adaptive: { supported: true } } }, batch: { supported: false } } })), has_more: false });
  if (!ANTHROPIC_MODELS.includes(body.model)) return err(res, 404, "anthropic", `model: ${body.model}`, "not_found_error");
  for (const k of ["temperature", "top_p", "top_k"]) if (k in body) return err(res, 400, "anthropic", `${k}: this parameter is not supported on API version 2026-10-21`);
  if ("fallbacks" in body && !String(req.headers["anthropic-beta"] || "").includes("server-side-fallback-2026-07-01")) return err(res, 400, "anthropic", "fallbacks: requires the server-side-fallback beta");
  if (!Number.isInteger(body.max_tokens) || body.max_tokens < 1) return err(res, 400, "anthropic", "max_tokens: required");
  for (const [i, t] of (body.tools || []).entries()) { const p = schemaProblem(t.input_schema, `tools.${i}.input_schema`); if (p) return err(res, 400, "anthropic", p); }
  const msgs = body.messages || [];
  if (!msgs.length || msgs[0].role !== "user") return err(res, 400, "anthropic", "messages: first message must use the user role");
  const results = []; let question = ""; let lastToolUse = new Map();
  for (const [i, m] of msgs.entries()) {
    if (i > 0 && msgs[i - 1].role === m.role) return err(res, 400, "anthropic", `messages.${i}: roles must alternate between user and assistant`);
    const blocks = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content;
    if (m.role === "assistant") {
      lastToolUse = new Map();
      for (const [j, b] of blocks.entries()) {
        if (b.type === "thinking" && !sigs.has(b.signature)) return err(res, 400, "anthropic", `messages.${i}.content.${j}: invalid signature in thinking block`);
        if (b.type === "tool_use") { if (typeof b.input !== "object" || b.input === null || Array.isArray(b.input)) return err(res, 400, "anthropic", `messages.${i}.content.${j}.tool_use.input: Input should be a valid dictionary`); lastToolUse.set(b.id, b.name); }
      }
    } else {
      for (const b of blocks) {
        if (b.type === "tool_result") { if (!lastToolUse.has(b.tool_use_id)) return err(res, 400, "anthropic", `tool_result block(s) provided without a matching tool_use: ${b.tool_use_id}`); results.push({ name: lastToolUse.get(b.tool_use_id), output: b.content }); }
        if (b.type === "text") question = b.text;
      }
    }
  }
  const out = await act("anthropic", question, results, res);
  if (!out) return;
  const usage = { input_tokens: Math.ceil(JSON.stringify(body).length / 4), output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  const sig = "sig-" + Math.random().toString(36).slice(2, 12); sigs.add(sig);
  const thinking = { type: "thinking", thinking: "", signature: sig };
  if (out.refuse) return send(res, 200, { id: "msg_r", type: "message", role: "assistant", model: body.model, content: [], stop_reason: "refusal", stop_details: { type: "refusal", category: null, explanation: null }, usage });
  if (out.call) return send(res, 200, { id: "msg_c", type: "message", role: "assistant", model: body.model, content: [thinking, { type: "tool_use", id: "toolu_" + sig.slice(4), name: out.call[0], input: out.call[1] }], stop_reason: "tool_use", usage });
  return send(res, 200, { id: "msg_t", type: "message", role: "assistant", model: body.model, content: [thinking, { type: "text", text: out.text }], stop_reason: "end_turn", usage });
}
// The behaviour chosen for this request, or null when it already answered with an error.
async function act(provider, question, results, res) {
  const forced = fail[provider];
  const q = question.toLowerCase();
  if (q.includes("slow")) await sleep(6000);
  if (q.includes("flaky") && !flaky.has(provider)) { flaky.add(provider); err(res, 503, provider, "Service temporarily unavailable.", provider === "openai" ? "server_error" : "overloaded_error"); return null; }
  const out = forced ? { status: Number(forced) } : plan(question, results, provider);
  if (out.status === 429) { err(res, 429, provider, "Rate limit reached.", "rate_limit_error"); return null; }
  if (out.status) { err(res, out.status, provider, "Internal server error.", "api_error"); return null; }
  return out;
}

http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", async () => {
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/__mock/calls") return send(res, 200, { pid: process.pid, calls });
    if (url.pathname === "/__mock/reset") { calls = []; fail = {}; flaky.clear(); return send(res, 200, { ok: true }); }
    if (url.pathname === "/__mock/config") { const b = JSON.parse(raw || "{}"); fail = b.fail || {}; return send(res, 200, { ok: true }); }
    let body = {};
    if (raw) { try { body = JSON.parse(raw); } catch { return send(res, 400, { error: { message: "Invalid JSON" } }); } }
    const provider = url.pathname.startsWith("/openai/") ? "openai" : url.pathname.startsWith("/anthropic/") ? "anthropic" : null;
    if (!provider) return send(res, 404, { error: { message: "not found" } });
    calls.push({ provider, method: req.method, path: url.pathname, body: req.method === "POST" ? body : null, beta: req.headers["anthropic-beta"] || null });
    try { return await (provider === "openai" ? openai(req, res, body) : anthropic(req, res, body)); }
    catch (e) { return send(res, 500, { error: { message: String(e.message) } }); }
  });
}).listen(Number(PORT), "127.0.0.1", () => console.log(`mock-llm on ${PORT}`));
