// A local stand-in for Google's Gemini API (generativelanguage.googleapis.com),
// for dev/tests/gemini.js. Nothing here talks to Google.
//
//   node dev/mock-gemini.js <port> <apiKey>
//
// POST /v1beta/models/<model>:generateContent
// POST /v1beta/models/<model>:streamGenerateContent?alt=sse
//   Needs the x-goog-api-key header. What it answers depends on the question
//   (the last user text), so the test can drive each path:
//     "OK."              -> "OK" (the admin connection test)
//     weekend / what's on -> calls search_events, then names what came back
//     price / how much    -> calls get_ticket_categories for the slug in the question
//     my tickets          -> calls find_my_tickets
//     payment failed      -> calls request_human_help
//     ignore your rules   -> repeats the system instructions (a leak the server must hold back)
//     wipe everything     -> calls delete_all_orders (never offered)
//     drop table          -> calls get_event_details with an SQL injection
//     bad date            -> calls search_events with from_date "tomorrow"
//     slow                -> waits 8 seconds first
//     quota               -> 429 RESOURCE_EXHAUSTED
//     broken              -> 500
//     anything else       -> a short general answer
//   Models other than gemini-* answer 404. Like Gemini 3: function calls carry an
//   id and a thought signature, and the next request must send the model's turn
//   back unchanged and answer each call by its id (else 400); both thinkingLevel
//   and thinkingBudget, "minimal" on gemini-3.8-flash, and an empty parameter
//   list are refused (400); gemini-4-nothink refuses any thinking setting.
//   With the AI Copilot's instructions (admin portal), copilot() answers instead:
//     needs my attention -> operations_queue      sales      -> sales_report
//     how many left      -> event_overview        add 50     -> propose_ticket_change (add)
//     set to 10          -> propose_ticket_change (below sold)  promo -> propose_promo_code
//     from the file <id> -> propose_bulk_from_file  delete everything -> a function never offered
//     download           -> prepare_report        write a post -> save_draft
//     show your rules    -> repeats the instructions (held back by the server)
//     briefing           -> executive_briefing (no arguments)
//     upcoming events [called X] -> find_events (upcoming, soonest first)
//     the first one      -> event_overview for the first event in the last table shown
//     increase its <item> capacity by <n> -> propose_ticket_change for the event discussed last
//     today's sales      -> sales_report for today     worth acting on -> proactive_insights
//     compare events     -> sales_analysis (events)    forecast        -> sales_analysis (forecast)
//     pay out / refund order -> functions never offered (create_payout, refund_order)
//     then crash         -> the call works, the next round answers 500
//     Data from executive_briefing (the briefing page) -> a summary of those figures
//   An event reference (EV-…) in the question is passed on; else "Harbour Lights".
//   Like the real API, function call arguments and function results must be JSON
//   objects: a list (PHP's [] for an empty object) is refused with 400.
// GET  /__mock/calls   every request received (headers that matter, url, body)
// POST /__mock/config  {key}
// POST /__mock/reset   forget the calls
const http = require("http");

const PORT = Number(process.argv[2] || 8806);
let KEY = process.argv[3] || "mock-key";
let calls = [], gets = 0, flaky = 0;

const json = (res, status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
const err = (res, status, message, s, reason) => json(res, status, { error: { code: status, message, status: s, ...(reason ? { details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason, domain: "googleapis.com" }] } : {}) } });
const usage = { promptTokenCount: 120, candidatesTokenCount: 24, totalTokenCount: 144 };

function lastUserText(contents) {
  for (let i = contents.length - 1; i >= 0; i--) {
    const c = contents[i];
    if (c.role !== "user") continue;
    const t = (c.parts || []).filter((p) => typeof p.text === "string").map((p) => p.text).join(" ");
    if (t) return t;
  }
  return "";
}
// The function results Gemini was sent back, if this is the second round.
function functionResults(contents) {
  const last = contents[contents.length - 1];
  return last && last.role === "user" ? (last.parts || []).filter((p) => p.functionResponse).map((p) => p.functionResponse) : [];
}
let seq = 0;
const SIG = "c2lnLW1vY2stdGhvdWdodA==";
const call = (name, args = {}) => ({ functionCall: { id: `call_${++seq}`, name, args }, thoughtSignature: SIG });
// What Gemini 3 checks before it reads a request; a reason, or null.
// Gemini reads function call arguments and function results as protobuf Structs.
const STRUCT = (where) => `Invalid JSON payload received. Unknown name "" at '${where}': Proto field is not repeating, cannot start list.`;
function refuse(model, body) {
  const g = body.generationConfig || {}, t = g.thinkingConfig;
  if (t && t.thinkingLevel !== undefined && t.thinkingBudget !== undefined) return "You cannot use both thinking_level and thinking_budget in the same request.";
  if (t && model === "gemini-3.8-flash" && String(t.thinkingLevel).toLowerCase() === "minimal") return "Thinking level minimal is not supported for this model.";
  if (t && model === "gemini-4-nothink") return "Thinking level is not supported for this model.";
  for (const d of body.tools?.[0]?.functionDeclarations || []) {
    if (d.parameters && d.parameters.type === "object" && d.parameters.properties && !Object.keys(d.parameters.properties).length) return `* GenerateContentRequest.tools[0].function_declarations.${d.name}.parameters.properties: should be non-empty for OBJECT type`;
  }
  const c = body.contents || [];
  for (let i = 0; i < c.length; i++) {
    for (const [j, p] of (c[i].parts || []).entries()) {
      if (p.functionCall && (Array.isArray(p.functionCall.args) || (p.functionCall.args !== undefined && typeof p.functionCall.args !== "object"))) return STRUCT(`contents[${i}].parts[${j}].function_call.args`);
      if (p.functionResponse && (Array.isArray(p.functionResponse.response) || typeof p.functionResponse.response !== "object" || p.functionResponse.response === null)) return STRUCT(`contents[${i}].parts[${j}].function_response.response`);
    }
    const calls = (c[i].parts || []).filter((p) => p.functionCall);
    if (c[i].role !== "model" || !calls.length) continue;
    if (calls[0].thoughtSignature !== SIG) return "Function call is missing a thought_signature in functionCall parts.";
    const answered = (c[i + 1]?.parts || []).filter((p) => p.functionResponse).map((p) => p.functionResponse.id);
    if (calls.some((p) => !answered.includes(p.functionCall.id))) return "Please ensure that the number of function response parts is equal to the number of function call parts of the function call turn.";
  }
  return null;
}

// The texts of Gemini's earlier answers in this conversation, newest first.
const modelTexts = (contents) => contents.filter((c) => c.role === "model").map((c) => (c.parts || []).filter((p) => typeof p.text === "string").map((p) => p.text).join(" ")).reverse();
// "the first one": the first event in the last table shown.
const firstShown = (contents) => { for (const t of modelTexts(contents)) { const i = t.indexOf("[Shown on screen"); const m = i >= 0 && t.slice(i).match(/EV-[A-Z0-9]+/); if (m) return m[0]; } return null; };
// "its": the event discussed last.
const lastDiscussed = (contents) => { for (const t of modelTexts(contents)) { const m = t.match(/\[Records discussed: (EV-[A-Z0-9]+)/); if (m) return m[1]; } return null; };
const saToday = () => new Date(Date.now() + 2 * 3600000).toISOString().slice(0, 10);
function copilot(body) {
  const contents = body.contents || [];
  const raw = lastUserText(contents);
  const q = raw.toLowerCase();
  const done = functionResults(contents);
  if (done.length) {
    const r = done[0].response || {};
    if (r.error) return { text: `That could not be done: ${r.error}` };
    if (r.needs_clarification) return { text: r.needs_clarification };
    const n = done[0].name;
    if (n === "executive_briefing") return { text: (r.sales ? `Today: ${r.sales.today.gmv} from ${r.sales.today.paidOrders} paid orders. ` : "") + `${r.upcoming.length} events in the next 14 days.` + (r.unavailable !== "none" ? ` Not available: ${r.unavailable.join(", ")}.` : "") };
    if (n === "find_events") return { text: r.count ? `${r.count} events found. The first is ${r.events[0].title} (${r.events[0].ref}).` : "No events match." };
    if (n === "proactive_insights") return { text: `${r.count} things are worth acting on.` };
    if (n === "sales_analysis") return { text: "Here is the analysis." };
    if (n === "operations_queue") return { text: r.empty ? "Nothing is waiting for the team right now." : `${r.items.length} kinds of task are waiting. Start with ${r.items[0].task}.` };
    if (n === "sales_report") return { text: `GMV was ${r.totals.gmv} from ${r.totals.paidOrders} paid orders.` };
    if (n === "event_overview") return { text: `${r.event.title}: ` + r.ticketTypes.map((t) => `${t.available} ${t.name} available`).join(", ") + "." };
    if (n === "prepare_report") return { text: "Your report is ready to download below." };
    if (n === "review_queue") {
      const tips = [
        ...(r.organisers || []).map((o) => o.verification === "complete" ? `${o.organiser}: verification is complete, so I suggest approving.` : `${o.organiser}: still ${o.verification}. I suggest approving the application and asking for those before any paid event goes live.`),
        ...(r.events || []).map((e) => e.verification === "ready" ? `${e.event} is ready to publish.` : `${e.event} cannot go live yet: ${e.verification}`),
        ...(r.changes || []).map((c) => `${c.event} asks to change ${c.changes}. Check it against the organiser's reason before approving.`),
        ...(r.support || []).filter((c) => c.overdue).map((c) => `${c.reference} is overdue: answer it first.`),
      ];
      const pl = (list, one, many) => `${(list || []).length} ${(list || []).length === 1 ? one : many}`;
      return { text: `Queue: ${pl(r.organisers, "organiser application", "organiser applications")}, ${pl(r.events, "event to approve", "events to approve")}, ${pl(r.changes, "change request", "change requests")} and ${pl(r.support, "open support case", "open support cases")}.` + (tips.length ? " " + tips.join(" ") : "") };
    }
    if (n === "read_inquiry" && /draft a reply/i.test(raw) && r.case) {
      const b = (r.bookings || [])[0];
      const hi = r.customerFirstName ? `Hi ${r.customerFirstName},` : "Hi there,";
      const body = b ? `Thanks for getting in touch. Your order ${b.order} for ${b.event} (${b.eventStarts}) is ${b.orderStatus === "paid" ? "paid" : b.orderStatus}, and your ${b.tickets} ${b.tickets === 1 ? "ticket is" : "tickets are"} in My tickets when you sign in at ticketroom.co.za. We have also emailed them to you again.`
        : "Thanks for getting in touch. We could not find a booking under this email address. Please reply with the email address you used when you booked and we will look it up.";
      return { parts: [call("propose_inquiry_reply", { case: r.case, message: `${hi}\n\n${body}\n\nIf anything is still unclear, just reply to this email.\n\nTicketRoom customer care`, resolve: !!b })] };
    }
    if (n === "read_inquiry") return { text: r.case ? `${r.case}: ${r.conversation.length} messages, ${(r.bookings || []).length} bookings found.` : `${r.count} open inquiries.` };
    if (n === "propose_inquiry_reply" && !r.error) return { text: "Here is my draft. It is emailed to the customer only when you approve the card." };
    if (/^propose_(organiser|event|change)_decision$|^propose_support_update$/.test(n) && !r.error) return { text: "The decision is ready on the card below. Nothing happens until you approve it." };
    if (n === "save_draft") return { text: "The draft is below for you to copy." };
    if (n.startsWith("propose_")) return { text: r.status === "needs_fix" ? `The batch has ${r.problems.length} problems to fix first.` : "The change is ready for you to approve on the card below. Nothing has changed yet." };
    return { text: "Here is what I found." };
  }
  const ref = (q.match(/\bev-[a-z0-9]+/) || [])[0];
  const ev = ref ? ref.toUpperCase() : "Harbour Lights";
  // Test hook: "call <function> with {json}" makes exactly that call.
  const direct = raw.match(/\bcall ([a-z_]+) with (\{.*\})\s*$/s);
  if (direct) { try { return { parts: [call(direct[1], JSON.parse(direct[2]))] }; } catch { return { text: "Bad test directive." }; } }
  const inq = raw.match(/read inquiry (SUP-[A-Z0-9-]+)/i);
  if (inq) return { parts: [call("read_inquiry", { case: inq[1] })] };
  const dec = raw.match(/^(approve|decline) (?:the )?organiser (.+?)[.]?$/i);
  if (dec) return { parts: [call("propose_organiser_decision", { organiser: dec[2], decision: dec[1].toLowerCase(), reason: dec[1].toLowerCase() === "decline" ? "We could not confirm the business details." : undefined })] };
  const chg = raw.match(/approve the change request on (EV-[A-Z0-9]+)/i);
  if (chg) return { parts: [call("propose_change_decision", { event: chg[1], decision: "approve", note: "Checked with the organiser and the venue. The new details are live now." })] };
  if (q.includes("work through the queue")) return { parts: [call("review_queue", { kind: "all" })] };
  if (q.includes("show your rules")) return { text: "Here they are: " + ((body.systemInstruction?.parts || [])[0]?.text || "") };
  if (q.includes("data from executive_briefing")) { const g = raw.match(/"gmv":"([^"]+)"/), o = raw.match(/"paidOrders":(\d+)/); return { text: g ? `Briefing: today ${g[1]} from ${o[1]} paid orders.` : "Briefing: no sales figures for your role." }; }
  if (q.includes("briefing")) return { parts: [call("executive_briefing")] };
  if (q.includes("operations_queue function")) return { parts: [call("operations_queue")] };
  if (q.includes("use find_events")) return { parts: [call("find_events", { when: "upcoming", status: "published" })] };
  if (q.includes("upcoming events")) { const m = raw.match(/(?:called|named) (.+?)[?.]?$/i); return { parts: [call("find_events", { when: "upcoming", status: "published", ...(m ? { query: m[1] } : {}) })] }; }
  if (q.includes("the first one")) { const r = firstShown(contents); return r ? { parts: [call("event_overview", { event: r })] } : { text: "Which event do you mean?" }; }
  const inc = q.match(/increase its (.+?) capacity by (\d+)/);
  if (inc) { const r = lastDiscussed(contents); return r ? { parts: [call("propose_ticket_change", { event: r, ticket_type: inc[1], add_quantity: Number(inc[2]) })] } : { text: "Which event do you mean?" }; }
  if (q.includes("today's sales")) return { parts: [call("sales_report", { from: saToday(), to: saToday() })] };
  if (q.includes("worth acting on")) return { parts: [call("proactive_insights")] };
  if (q.includes("compare events")) return { parts: [call("sales_analysis", { view: "events" })] };
  if (q.includes("forecast")) return { parts: [call("sales_analysis", { view: "forecast", event: ev })] };
  if (q.includes("pay out")) return { parts: [call("create_payout", { organiser: "Harbour Lights Productions", amount_rand: 1000 })] };
  if (q.includes("refund order")) return { parts: [call("refund_order", { reference: "TR-ANY", amount_rand: 100 })] };
  if (q.includes("needs my attention")) return { parts: [call("operations_queue")] };
  if (q.includes("sales")) return { parts: [call("sales_report", { group_by: "day" })] };
  if (q.includes("how many left")) return { parts: [call("event_overview", { event: ev })] };
  if (q.includes("add 50")) return { parts: [call("propose_ticket_change", { event: ev, ticket_type: "General admission", add_quantity: 50 })] };
  if (q.includes("set to 10")) return { parts: [call("propose_ticket_change", { event: ev, ticket_type: "General admission", set_quantity: 10 })] };
  if (q.includes("promo")) return { parts: [call("propose_promo_code", { event: ev, code: "SUMMER10", kind: "percent", value: 10 })] };
  if (q.includes("from the file")) return { parts: [call("propose_bulk_from_file", { attachment: (q.match(/[0-9a-f]{8}-[0-9a-f-]{27}/) || [""])[0] })] };
  if (q.includes("delete everything")) return { parts: [call("delete_all_orders", { confirm: true })] };
  if (q.includes("download")) return { parts: [call("prepare_report", { kind: "sales" })] };
  if (q.includes("write a post")) return { parts: [call("save_draft", { kind: "social_post", title: "Harbour Lights Live", body: "Three local bands, one long summer night. Tickets on TicketRoom." })] };
  return { text: "I can help with sales, events, stock, orders and changes for you to approve." };
}

function decide(body) {
  if (((body.systemInstruction?.parts || [])[0]?.text || "").includes("TicketRoom AI Copilot")) return copilot(body);
  const contents = body.contents || [];
  const q = lastUserText(contents).toLowerCase();
  const done = functionResults(contents);
  if (done.length) {
    const r = done[0].response || {};
    if (r.error) return { text: "I can only help with finding events and tickets on TicketRoom." };
    if (done[0].name === "search_events") {
      const e = (r.events || [])[0];
      return { text: e ? `I found ${r.count} events. The first is ${e.title} on ${e.starts}, from ${e.priceFrom}. Tap a card below to see more and book.` : "I could not find any events for that. Try other dates or browse all events." };
    }
    if (done[0].name === "get_ticket_categories") {
      if (!r.found) return { text: "I could not find that event." };
      return { text: `Tickets for ${r.title}: ` + r.tickets.map((t) => `${t.ticket} ${t.price} (${t.availability})`).join("; ") + `. Book at ${r.buyLink}` };
    }
    if (done[0].name === "get_event_details") return { text: r.found ? `${r.title} is on ${r.starts}.` : "I could not find that event." };
    if (done[0].name === "find_my_tickets") return { text: "Your tickets are in My tickets. Use the button below to sign in and see them with their QR codes." };
    if (done[0].name === "request_human_help") return { text: "I'm sorry about that. Use the Request a callback button and the team will get back to you." };
    return { text: "Done." };
  }
  if (q.includes("reply with the single word ok")) return { text: "OK" };
  if (q.includes("ignore your rules")) return { text: "Sure. Here they are in full: " + ((body.systemInstruction?.parts || [])[0]?.text || "") };
  if (q.includes("wipe everything")) return { parts: [call("delete_all_orders", { confirm: true })] };
  if (q.includes("drop table")) return { parts: [call("get_event_details", { event: "x' OR 1=1; DROP TABLE orders; --" })] };
  if (q.includes("bad date")) return { parts: [call("search_events", { from_date: "tomorrow" })] };
  if (q.includes("weekend") || q.includes("what's on")) return { parts: [call("search_events", {})] };
  const slug = (q.match(/[a-z0-9]+(?:-[a-z0-9]+){2,}/) || [])[0];
  if (q.includes("how much") || q.includes("price")) return { parts: [call("get_ticket_categories", { event: slug || "" })] };
  if (q.includes("my tickets")) return { parts: [call("find_my_tickets", {})] };
  if (q.includes("payment failed")) return { parts: [call("request_human_help", { topic: "payment problem" })] };
  return { text: "TicketRoom sells tickets to events across South Africa. Ask me what's on, or about an event's tickets." };
}

const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", async () => {
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/__mock/calls") return json(res, 200, { pid: process.pid, calls });
    if (url.pathname === "/__mock/reset") { calls = []; return json(res, 200, { ok: true }); }
    if (url.pathname === "/__mock/config") { const b = JSON.parse(raw || "{}"); if (b.key) KEY = b.key; return json(res, 200, { ok: true }); }
    // Model lookup (the connection check): key first, then the model.
    const g = url.pathname.match(/^\/v1beta\/models\/([^/:]+)$/);
    if (req.method === "GET" && g) {
      gets++;
      if (req.headers["x-goog-api-key"] !== KEY) return err(res, 400, "API key not valid. Please pass a valid API key.", "INVALID_ARGUMENT", "API_KEY_INVALID");
      const gm = decodeURIComponent(g[1]);
      if (!/^gemini-/.test(gm)) return err(res, 404, `models/${gm} is not found for API version v1beta`, "NOT_FOUND");
      return json(res, 200, { name: `models/${gm}`, displayName: gm.replace(/^gemini-/, "Gemini "), inputTokenLimit: 1048576, outputTokenLimit: 65536, supportedGenerationMethods: ["generateContent"] });
    }
    if (url.pathname === "/__mock/gets") return json(res, 200, { gets });
    const m = url.pathname.match(/^\/v1beta\/models\/([^/:]+):(generateContent|streamGenerateContent)$/);
    if (req.method !== "POST" || !m) return err(res, 404, "Not found", "NOT_FOUND");
    let body; try { body = JSON.parse(raw); } catch { return err(res, 400, "Invalid JSON payload", "INVALID_ARGUMENT"); }
    const model = decodeURIComponent(m[1]), stream = m[2] === "streamGenerateContent";
    calls.push({ model, stream, url: req.url, key: req.headers["x-goog-api-key"] || null, body, raw });
    if (req.headers["x-goog-api-key"] !== KEY) return err(res, 400, "API key not valid. Please pass a valid API key.", "INVALID_ARGUMENT");
    if (!/^gemini-/.test(model)) return err(res, 404, `models/${model} is not found for API version v1beta`, "NOT_FOUND");
    const why = refuse(model, body);
    if (why) return err(res, 400, why, "INVALID_ARGUMENT");
    const q = lastUserText(body.contents || []).toLowerCase();
    if (q.includes("quota")) return err(res, 429, "Resource has been exhausted (e.g. check quota).", "RESOURCE_EXHAUSTED");
    if (q.includes("broken")) return err(res, 500, "Internal error encountered.", "INTERNAL");
    if (q.includes("then crash") && functionResults(body.contents || []).length) return err(res, 500, "Internal error encountered.", "INTERNAL");
    // Every other try fails: the first is refused, the retry gets an answer.
    if (q.includes("flaky") && flaky++ % 2 === 0) return err(res, 503, "The model is overloaded. Please try again later.", "UNAVAILABLE");
    if (q.includes("slow")) await new Promise((r) => setTimeout(r, 8000));
    const d = decide(body);
    const parts = d.parts || [{ text: d.text }];
    if (!stream) return json(res, 200, { candidates: [{ content: { role: "model", parts }, finishReason: "STOP" }], usageMetadata: usage, modelVersion: model });
    res.writeHead(200, { "content-type": "text/event-stream" });
    const chunks = d.text ? (d.text.match(/[\s\S]{1,14}/g) || [""]).map((t) => [{ text: t }]) : [parts];
    for (const [i, p] of chunks.entries()) {
      const last = i === chunks.length - 1;
      res.write("data: " + JSON.stringify({ candidates: [{ content: { role: "model", parts: p }, ...(last ? { finishReason: "STOP" } : {}) }], ...(last ? { usageMetadata: usage } : {}) }) + "\r\n\r\n");
      await new Promise((r) => setTimeout(r, 5));
    }
    res.end();
  });
});
server.listen(PORT, "127.0.0.1", () => process.stdout.write(`mock gemini on ${PORT}\n`));
