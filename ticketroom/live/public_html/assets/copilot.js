// The AI Copilot in the admin portal. Staff ask in plain words; answers come
// from TicketRoom's own records through fixed functions on the server. Changes
// are only proposed, as cards the person who asked approves. The server checks
// every role, limit and approval; this page only shows what it allows.
import { barChart, svgIcon, html, raw, render, esc, $, $$, get, post, put, api, moneyExact, fmtDateTime, fmtTime, toast, empty, spinner, confirmDialog, plural } from "/assets/core.js";

const BASE = "/api/admin/copilot";
const MIME = { csv: "text/csv", txt: "text/plain", pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
const STATUS = { proposed: ["Waiting for your approval", "warn"], needs_fix: ["Needs fixing first", "bad"], executing: ["Applying", ""], executed: ["Applied", "good"], rejected: ["Rejected", ""], expired: ["Expired", ""], stale: ["Changed since proposed", "bad"], failed: ["Not applied", "bad"] };
const TABS = [["chat", "Chat"], ["briefing", "Briefing"], ["activity", "Activity"], ["settings", "Settings"]];
const LIMITS = [
  ["requestsPerDay", "Questions a day, everyone", 1, 10000], ["perAdminHour", "Questions an hour, per person", 1, 1000],
  ["dailyRandCents", "Daily spending cap (rand)", 0, 100000, 100], ["monthlyRandCents", "Monthly spending cap (rand)", 0, 1000000, 100],
  ["maxInputTokens", "Most input tokens per question", 2000, 200000], ["maxOutputTokens", "Longest answer (tokens)", 256, 8192],
  ["maxToolCalls", "Lookups per question", 1, 12], ["timeoutSeconds", "Time limit (seconds)", 15, 120],
  ["maxMessages", "Messages per conversation", 10, 400], ["bulkLimit", "Most changes in one batch", 1, 500],
  ["highImpactRows", "Extra confirmation from (records)", 2, 500], ["approvalMinutes", "Proposals expire after (minutes)", 5, 1440],
  ["maxAttachmentKb", "Largest file (KB)", 50, 4096], ["retentionDays", "Keep conversations (days)", 7, 365],
];
const KEEP = "adm_cop";
const store = { get: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch { /* private mode */ } } };
const rid = () => "r" + Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => b.toString(16).padStart(2, "0")).join("");

let st = null;

// Other admin screens open the Copilot with a question ready (not sent, so
// nothing is spent until the admin presses Send).
let prefill = "";
export function askCopilot(text) { prefill = String(text || ""); location.hash = "#/copilot"; }
export async function copilotPage(main, { head }) {
  const info = await get(BASE);
  const tab = TABS.some(([k]) => k === store.get(KEEP + "_tab")) ? store.get(KEEP + "_tab") : "chat";
  st = { main, head, info, tab, convId: st?.convId ?? store.get(KEEP + "_conv"), messages: [], files: [], busy: false, cards: new Map(), drafts: [] };
  const s = info.settings;
  const action = s.stopped
    ? (info.isAdmin ? html`<button class="btn btn-primary" data-start>${svgIcon("power", 16)} Turn back on</button>` : "")
    : html`<button class="btn btn-ghost" data-stop>${svgIcon("power", 16)} Emergency stop</button>`;
  render(main, html`${head("AI Copilot", "Ask about sales, stock and what needs doing, or have it draft answers to customer inquiries and prepare the team's decisions. Every figure comes from TicketRoom's records. Nothing is sent or changed until you approve the card.", action)}
    ${info.blocked ? html`<p class="callout ${s.stopped ? "bad" : "warn"} cop-banner">${info.blockedText}</p>` : ""}
    <div class="tabs" role="tablist">${TABS.map(([k, l]) => html`<button type="button" role="tab" data-tab="${k}" aria-selected="${tab === k}">${l}</button>`)}</div>
    <div id="cop-body"></div>`);
  $$("[data-tab]", main).forEach((b) => b.addEventListener("click", () => { st.tab = b.dataset.tab; store.set(KEEP + "_tab", st.tab); $$("[data-tab]", main).forEach((x) => x.setAttribute("aria-selected", String(x === b))); paintTab(); }));
  $("[data-stop]", main)?.addEventListener("click", stop);
  $("[data-start]", main)?.addEventListener("click", start);
  paintTab();
}
const reload = () => copilotPage(st.main, { head: st.head });

function paintTab() {
  const body = $("#cop-body", st.main);
  render(body, spinner());
  const fn = { chat: chatTab, briefing: briefingTab, activity: activityTab, settings: settingsTab }[st.tab];
  fn(body).catch((err) => render(body, html`<p class="callout bad">${err.message}</p>`));
}

async function stop() {
  if (!await confirmDialog("Emergency stop", "The AI Copilot stops answering for everyone straight away, and proposals waiting for approval expire. Only an admin can turn it back on.", { confirm: "Stop it now", danger: true })) return;
  try { await post(`${BASE}/stop`, {}); toast("The AI Copilot is stopped.", "good"); reload(); } catch (err) { toast(err.message, "bad"); }
}
async function start() {
  try { await post(`${BASE}/start`, {}); toast("The AI Copilot is back on.", "good"); reload(); } catch (err) { toast(err.message, "bad"); }
}

// ---------------------------------------------------------------- chat
async function chatTab(body) {
  const s = st.info.settings;
  render(body, html`<div class="cop-chat">
    <aside class="cop-convs" aria-label="Conversations">
      <button type="button" class="btn btn-primary btn-sm" data-new>${svgIcon("plus", 16)} New conversation</button>
      <input type="search" class="cop-search" placeholder="Search conversations" aria-label="Search conversations" maxlength="80" data-search>
      <nav class="cop-list" data-list></nav>
    </aside>
    <section class="cop-thread">
      <div class="cop-thread-head"><button type="button" class="btn btn-ghost btn-sm cop-hist" data-hist>${svgIcon("list", 16)} Conversations</button><strong class="cop-title" data-title data-user-text>New conversation</strong></div>
      <div class="cop-msgs" data-msgs aria-live="polite"></div>
      <form class="cop-input" data-form>
        <div class="cop-files" data-files></div>
        <textarea rows="2" maxlength="${s.maxChars}" placeholder="Ask about sales, stock, orders, inquiries or the queue" aria-label="Your question" ${raw(st.info.blocked ? "disabled" : "")}></textarea>
        <div class="cop-input-row">
          ${s.attachments ? html`<label class="btn btn-ghost btn-sm cop-attach" title="Attach a CSV, Excel, PDF, text file or image">${svgIcon("clip", 16)}<span class="sr-only">Attach a file</span><input type="file" class="sr-only" accept=".csv,.xlsx,.pdf,.txt,.png,.jpg,.jpeg,.webp" multiple data-file ${raw(st.info.blocked ? "disabled" : "")}></label>` : ""}
          ${s.advanced ? html`<label class="check small cop-adv"><input type="checkbox" data-adv> Deeper analysis</label>` : ""}
          <span class="grow"></span>
          <button class="btn btn-primary btn-sm" data-send ${raw(st.info.blocked ? "disabled" : "")}>${svgIcon("send", 16)} Send</button>
        </div>
      </form>
    </section>
  </div>`);
  const list = st.info.conversations;
  paintList(list);
  const ta = $(".cop-input textarea", body);
  $("[data-new]", body).addEventListener("click", () => { openConv(null); $(".cop-convs", body).classList.remove("open"); ta.focus(); });
  $("[data-hist]", body).addEventListener("click", () => $(".cop-convs", body).classList.toggle("open"));
  let t;
  $("[data-search]", body).addEventListener("input", (e) => { clearTimeout(t); t = setTimeout(async () => { try { paintList((await get(`${BASE}/conversations?q=${encodeURIComponent(e.target.value.trim())}`)).conversations); } catch { /* keep the list */ } }, 250); });
  $("[data-form]", body).addEventListener("submit", (e) => { e.preventDefault(); send(ta.value); });
  ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(ta.value); } });
  $("[data-file]", body)?.addEventListener("change", (e) => { attach([...e.target.files]); e.target.value = ""; });
  $("[data-msgs]", body).addEventListener("click", onThreadClick);
  if (prefill) { await openConv(null); ta.value = prefill; prefill = ""; ta.focus(); return; }
  await openConv(st.convId && list.some((c) => c.id === st.convId) ? st.convId : null);
}

function paintList(list) {
  const el = $("[data-list]", st.main);
  if (!el) return;
  render(el, list.length ? html`${list.map((c) => html`<a href="#/copilot" data-conv="${c.id}" aria-current="${c.id === st.convId ? "page" : "false"}"><span data-user-text>${c.title}</span><small>${fmtDateTime(c.updated_at)}</small></a>`)}` : html`<p class="small muted">No conversations yet.</p>`);
  $$("[data-conv]", el).forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); $(".cop-convs", st.main).classList.remove("open"); openConv(a.dataset.conv); }));
}
async function refreshList() {
  try { st.info.conversations = (await get(`${BASE}/conversations`)).conversations; paintList(st.info.conversations); } catch { /* not important */ }
}

async function openConv(id) {
  st.convId = id; store.set(KEEP + "_conv", id);
  $$("[data-conv]", st.main).forEach((a) => a.setAttribute("aria-current", a.dataset.conv === id ? "page" : "false"));
  if (!id) { st.messages = []; $("[data-title]", st.main).textContent = "New conversation"; paintMsgs(); return; }
  render($("[data-msgs]", st.main), spinner());
  try {
    const r = await get(`${BASE}/conversations/${id}`);
    st.messages = r.messages; $("[data-title]", st.main).textContent = r.conversation.title;
  } catch (err) { st.messages = []; toast(err.message, "bad"); }
  paintMsgs();
}

function paintMsgs(waiting = false) {
  const el = $("[data-msgs]", st.main);
  if (!el) return;
  st.cards.clear(); st.drafts = [];
  if (!st.messages.length && !waiting) {
    render(el, html`<div class="cop-empty"><h3>What can I help with?</h3><p class="small muted">I look things up in TicketRoom's records and can prepare changes for you to approve. I never change anything on my own.</p>
      <div class="cop-sugg">${st.info.suggestions.map((q) => html`<button type="button" class="chip" data-sugg="${q}">${q}</button>`)}</div></div>`);
    $$("[data-sugg]", el).forEach((b) => b.addEventListener("click", () => { const ta = $(".cop-input textarea", st.main); ta.value = b.dataset.sugg; ta.focus(); }));
    return;
  }
  render(el, html`${st.messages.map(msgView)}${waiting ? html`<div class="cop-msg ai cop-wait"><span class="cop-dots" aria-hidden="true"><i></i><i></i><i></i></span> Checking the records</div>` : ""}`);
  el.scrollTop = el.scrollHeight;
}

function msgView(m) {
  if (m.role === "user") {
    return html`<div class="cop-msg me"><div class="cop-bubble">${m.text}${(m.files || []).length ? html`<div class="cop-msg-files">${m.files.map((f) => html`<span class="badge">${svgIcon("file", 14)} ${f.name}</span>`)}</div>` : ""}</div></div>`;
  }
  return html`<div class="cop-msg ai${m.error ? " err" : ""}"><div class="cop-text">${prose(m.text)}</div>${(m.blocks || []).map(blockView)}</div>`;
}

// Light formatting for answers: paragraphs, bullet and numbered lists, **bold**.
function prose(text) {
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  const out = []; let list = null, tag = "ul";
  const flush = () => { if (list) out.push(`<${tag}>${list.join("")}</${tag}>`); list = null; };
  for (const line of String(text || "").split("\n")) {
    const m = line.match(/^\s*([-*•]|\d+[.)])\s+(.*)$/);
    if (m) { const t = /\d/.test(m[1]) ? "ol" : "ul"; if (list && t !== tag) flush(); tag = t; (list ??= []).push(`<li>${inline(m[2])}</li>`); continue; }
    flush();
    if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  flush();
  return raw(out.join(""));
}

function blockView(b) {
  switch (b.type) {
    case "table": if (!(b.rows || []).length) return ""; return html`<div class="cop-block"><h4>${b.title}</h4><div class="table-wrap"><table><thead><tr>${b.columns.map((c) => html`<th>${c}</th>`)}</tr></thead><tbody>${(b.rows || []).map((r) => html`<tr>${r.map((v) => html`<td>${v}</td>`)}</tr>`)}</tbody></table></div></div>`;
    case "stats": return html`<div class="cop-block"><h4>${b.title}</h4><dl class="cop-stats">${b.items.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl></div>`;
    case "chart": {
      const data = b.labels.map((l, i) => ({ label: l, value: Number(b.values[i]) || 0 }));
      const fmt = (v) => (b.unit === "rand" ? "R" + Math.round(v).toLocaleString("en-ZA") : String(Math.round(v)));
      return html`<div class="cop-block"><h4>${b.title}</h4>${barChart(data, { title: b.title, fmt, tickEvery: Math.max(1, Math.ceil(data.length / 8)) })}</div>`;
    }
    case "download": return html`<div class="cop-block cop-dl">${svgIcon("file", 18)}<div class="grow"><strong>${b.title}</strong></div><a class="btn btn-ghost btn-sm" href="${b.url}" download>${svgIcon("download", 16)} ${b.label}</a></div>`;
    case "draft": { const i = st.drafts.push(b.body) - 1; return html`<div class="cop-block cop-draft"><div class="row between"><h4 class="mb-0">${b.title}</h4><button type="button" class="btn btn-ghost btn-sm" data-copy="${i}">${svgIcon("copy", 16)} Copy</button></div><div class="cop-draft-body">${b.body}</div><p class="tiny muted mb-0">A draft only. Nothing was sent or published.</p></div>`; }
    case "proposal": st.cards.set(b.action.id, b.action); return html`<div data-slot="${b.action.id}">${cardView(b.action)}</div>`;
    default: return "";
  }
}

function cardView(a) {
  const [label, tone] = STATUS[a.status] || [a.status, ""];
  const open = a.status === "proposed";
  const stock = (x) => x ? html`<p class="small cop-stock">Sold ${x.sold} · held in baskets ${x.held} · available to buy now ${x.availableNow}, after the change <strong>${x.availableAfter}</strong>${x.onSaleAfter ? "" : " (not on sale)"}</p>` : "";
  return html`<article class="cop-card" data-action="${a.id}">
    <div class="cop-card-head"><div><span class="tiny muted">${a.revertOf ? "Undo, for approval" : a.decision ? "Decision, for your approval" : "Proposed change"}${a.count > 1 ? ` · ${a.count} records, all or nothing` : ""}</span><h4 class="mb-0">${a.title}</h4></div><span class="badge ${tone}">${label}</span></div>
    ${a.ops.map((op) => html`<div class="cop-op">${a.ops.length > 1 ? html`<p class="small mb-0"><strong>${op.label}</strong></p>` : ""}
      <div class="table-wrap"><table><thead><tr><th>Field</th><th>Now</th><th>After</th><th class="num">Change</th></tr></thead><tbody>${op.lines.map((l) => html`<tr><td>${l.field}</td><td class="${l.now ? "" : "cop-none"}" data-l="Now">${l.now || "–"}</td><td><strong>${l.proposed}</strong></td><td class="num${l.diff ? "" : " cop-none"}" data-l="Change">${l.diff}</td></tr>`)}</tbody></table></div>${stock(op.stock)}
      ${open && st.info.canAct && op.checks ? html`<fieldset class="cop-checks"><legend class="small"><strong>Review checks</strong> (all needed to approve)</legend>${op.checks.map((c) => html`<label class="check small"><input type="checkbox" data-check="${c.key}"> ${c.label}</label>`)}</fieldset>` : ""}</div>`)}
    ${a.warnings.length ? html`<div class="callout warn small"><strong>Check before approving</strong><ul class="mb-0">${a.warnings.map((w) => html`<li>${w}</li>`)}</ul></div>` : ""}
    ${a.problems.length ? html`<div class="callout bad small"><strong>These rows must be fixed first. Nothing will be applied.</strong><ul class="mb-0">${a.problems.map((p) => html`<li>${p.row}: ${p.problem}</li>`)}</ul></div>` : ""}
    ${a.error ? html`<p class="callout bad small mb-0">${a.error}</p>` : ""}
    ${open && st.info.canAct ? html`${a.highImpact ? html`<label class="check small"><input type="checkbox" data-hi> I checked these figures. This change touches many records or a lot of stock.</label>` : ""}
      <div class="row end"><span class="tiny muted grow">Expires at ${fmtTime(a.expiresAt)}</span><button type="button" class="btn btn-ghost btn-sm" data-reject>Reject</button><button type="button" class="btn btn-good btn-sm" data-approve>${svgIcon("check", 16)} Approve and apply</button></div>` : ""}
    ${a.status === "needs_fix" ? html`<div class="row end"><button type="button" class="btn btn-ghost btn-sm" data-reject>Discard</button></div>` : ""}
    ${a.status === "executed" ? html`<div class="row end"><span class="tiny muted grow">${a.decision ? "Decided" : "Applied"} ${fmtDateTime(a.executedAt)}. Recorded in the Audit log.</span><a class="btn btn-ghost btn-sm" href="${BASE}/actions/${a.id}/report" download>${svgIcon("download", 16)} Report</a>${a.canRevert && st.info.isAdmin ? html`<button type="button" class="btn btn-ghost btn-sm" data-revert>${svgIcon("undo", 16)} Undo</button>` : ""}</div>` : ""}
  </article>`;
}

async function onThreadClick(e) {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.copy !== undefined) {
    const text = st.drafts[+b.dataset.copy] || "";
    try { await navigator.clipboard.writeText(text); toast("Copied.", "good"); } catch { toast("Copy did not work here. Select the text and copy it.", "bad"); }
    return;
  }
  const cardEl = b.closest(".cop-card");
  if (!cardEl) return;
  const a = st.cards.get(cardEl.dataset.action);
  if (!a) return;
  const slot = cardEl.parentElement;
  const swap = (next) => { st.cards.set(next.id, next); render(slot, cardView(next)); };
  b.disabled = true;
  try {
    if (b.hasAttribute("data-approve")) {
      const hi = $("[data-hi]", cardEl);
      if (hi && !hi.checked) { toast("Tick the box to confirm you checked the figures.", "bad"); b.disabled = false; return; }
      const boxes = [...cardEl.querySelectorAll("[data-check]")];
      if (boxes.some((x) => !x.checked)) { toast("Tick every review check before approving.", "bad"); b.disabled = false; return; }
      const checks = boxes.length ? Object.fromEntries(boxes.map((x) => [x.dataset.check, true])) : undefined;
      const { action } = await post(`${BASE}/actions/${a.id}/approve`, { digest: a.digest, confirmHighImpact: hi ? hi.checked : undefined, checks }, { timeoutMs: 60000 });
      swap(action); toast("Applied.", "good");
    } else if (b.hasAttribute("data-reject")) {
      const { action } = await post(`${BASE}/actions/${a.id}/reject`, {});
      swap(action);
    } else if (b.hasAttribute("data-revert")) {
      const r = await post(`${BASE}/actions/${a.id}/revert`, {});
      await refreshList();
      await openConv(r.conversationId);
      toast("The undo is ready. Check it and approve it to apply.", "good");
    }
  } catch (err) {
    toast(err.message, "bad");
    if (st.convId) openConv(st.convId); // show the card as it is now (stale, expired…)
  }
}

async function attach(files) {
  const s = st.info.settings;
  for (const f of files) {
    if (st.files.length >= 4) { toast("Up to 4 files per message.", "bad"); break; }
    const type = MIME[(f.name.split(".").pop() || "").toLowerCase()];
    if (!type) { toast(`${f.name}: attach a CSV, Excel (.xlsx), PDF, text file or image.`, "bad"); continue; }
    if (f.size > s.maxAttachmentKb * 1024) { toast(`${f.name} is larger than ${s.maxAttachmentKb} KB.`, "bad"); continue; }
    const pending = { name: f.name, pending: true };
    st.files.push(pending); paintFiles();
    try {
      const { attachment } = await api("POST", `${BASE}/attachments`, undefined, { raw: f, headers: { "content-type": type, "x-file-name": encodeURIComponent(f.name) }, timeoutMs: 60000 });
      Object.assign(pending, attachment, { pending: false });
    } catch (err) { st.files = st.files.filter((x) => x !== pending); toast(`${f.name}: ${err.message}`, "bad"); }
    paintFiles();
  }
}
function paintFiles() {
  const el = $("[data-files]", st.main);
  if (!el) return;
  render(el, html`${st.files.map((f, i) => html`<span class="cop-chip">${svgIcon("file", 14)} <span>${f.name}${f.rows ? ` · ${f.rows} rows` : ""}${f.pending ? " · uploading" : ""}</span><button type="button" aria-label="Remove ${f.name}" data-rm="${i}">${svgIcon("close", 14)}</button></span>`)}`);
  $$("[data-rm]", el).forEach((b) => b.addEventListener("click", () => { st.files.splice(+b.dataset.rm, 1); paintFiles(); }));
}

async function send(input) {
  const text = String(input || "").trim();
  if (!text || st.busy) return;
  if (st.files.some((f) => f.pending)) { toast("Wait for the file to finish uploading.", "bad"); return; }
  const ta = $(".cop-input textarea", st.main), btn = $("[data-send]", st.main);
  st.busy = true; btn.disabled = true; ta.value = "";
  const files = st.files.slice(); st.files = []; paintFiles();
  st.messages.push({ role: "user", text, files: files.map((f) => ({ name: f.name })) });
  paintMsgs(true);
  try {
    if (!st.convId) {
      const { conversation } = await post(`${BASE}/conversations`, {}, { timeoutMs: 20000 });
      st.convId = conversation.id; store.set(KEEP + "_conv", st.convId);
    }
    const adv = $("[data-adv]", st.main)?.checked;
    const { message } = await post(`${BASE}/conversations/${st.convId}/messages`, { text, requestId: rid(), attachments: files.length ? files.map((f) => f.id) : undefined, advanced: adv || undefined }, { timeoutMs: 140000 });
    st.messages.push(message);
    refreshList().then(() => { const c = st.info.conversations.find((x) => x.id === st.convId); if (c) $("[data-title]", st.main).textContent = c.title; });
  } catch (err) {
    st.messages.push({ role: "assistant", text: err.message, error: true, blocks: [] });
    if (!ta.value) ta.value = text;
  } finally {
    st.busy = false; btn.disabled = false;
    paintMsgs();
  }
}

// ---------------------------------------------------------------- briefing
async function briefingTab(body) {
  const b = await get(`${BASE}/briefing`);
  const sales = (k, t) => html`<div class="kpi"><div class="k">${k}</div><div class="v">${moneyExact(t.gmv)}</div><div class="s">${plural(t.orders, "order")} · ${plural(t.tickets, "ticket")}</div></div>`;
  const tableOf = (cols, rows, none) => rows.length ? html`<div class="table-wrap"><table><thead><tr>${cols.map((c) => html`<th>${c}</th>`)}</tr></thead><tbody>${rows}</tbody></table></div>` : html`<p class="small muted mb-0">${none}</p>`;
  render(body, html`<div class="stack-lg cop-brief">
    <div class="row between"><p class="small muted mb-0">Figures for ${b.day}, from the records as they are now. Test events are left out.</p>
      <button type="button" class="btn btn-primary btn-sm" data-write ${raw(st.info.blocked ? "disabled" : "")}>Write my briefing</button></div>
    ${b.unavailable && b.unavailable.length ? html`<p class="callout warn small mb-0">Not available just now: ${b.unavailable.join(", ")}. Everything else below is complete.</p>` : ""}
    ${b.money && b.sales ? html`<div class="kpis cop-kpis">${sales("Today", b.sales.today)}${sales("Yesterday", b.sales.yesterday)}${sales("Last 7 days", b.sales.week)}${sales("The 7 days before", b.sales.prevWeek)}</div>` : ""}
    ${b.money && b.revenue ? html`<section class="card"><h3>Revenue from the books</h3><p class="small muted">TicketRoom's own revenue is kept apart from what organisers earned. Neither is profit.</p>
      ${tableOf(["", "Booking fees", "Commission and service fees", "TicketRoom revenue", "Organisers' share"], [["Today", b.revenue.today], ["Last 7 days", b.revenue.week]].map(([k, v]) => html`<tr><td>${k}</td><td>${moneyExact(v.bookingFees)}</td><td>${moneyExact(v.commission + v.serviceFees)}</td><td><strong>${moneyExact(v.ticketRoom)}</strong></td><td>${moneyExact(v.organisers)}</td></tr>`), "")}</section>` : ""}
    <section class="card"><h3>Needs attention</h3>${b.queue.length ? html`<ul class="cop-queue">${b.queue.map((q) => html`<li><a href="${q.link}"><span class="grow">${q.task}</span><span class="badge warn">${q.count}</span></a></li>`)}</ul>` : html`<p class="small muted mb-0">Nothing is waiting for the team.</p>`}</section>
    <section class="card"><h3>Risks and what to do next</h3>${(b.insights || []).length ? html`<ul class="cop-queue">${b.insights.map((i) => html`<li><a href="${i.link || "#/copilot"}"><span class="badge ${i.level === "high" ? "bad" : i.level === "medium" ? "warn" : ""}">${i.level === "high" ? "High" : i.level === "medium" ? "Medium" : "Note"}</span><span class="grow">${i.text}</span></a></li>`)}</ul>` : b.recommendations.length ? html`<ul class="mb-0">${b.recommendations.map((r) => html`<li>${r}</li>`)}</ul>` : html`<p class="small muted mb-0">Nothing stands out right now.</p>`}</section>
    ${b.orders || (b.money && b.settlements) ? html`<section class="card"><h3>Orders and settlements</h3><dl class="dl">
      ${b.orders ? html`<dt>Paid without tickets</dt><dd>${b.orders.paidWithoutTickets}</dd><dt>Waiting for payment</dt><dd>${b.orders.awaitingPayment}</dd><dt>Failed checkouts today</dt><dd>${b.orders.failedToday}</dd>` : ""}
      ${b.money && b.settlements ? html`<dt>Payouts requested</dt><dd>${b.settlements.payoutsRequested.count} · ${moneyExact(b.settlements.payoutsRequested.cents)}</dd><dt>Approved, not paid</dt><dd>${b.settlements.payoutsApproved.count} · ${moneyExact(b.settlements.payoutsApproved.cents)}</dd>
        <dt>Reconciliation items open</dt><dd>${b.settlements.reconOpen ?? "Not available"}</dd><dt>Book checks failing</dt><dd>${b.settlements.bookExceptions ?? "Not available"}</dd>` : ""}</dl></section>` : ""}
    ${b.performance && (b.performance.best.length || b.performance.under.length) ? html`<section class="card"><h3>Best and slowest sellers</h3>
      ${tableOf(b.money ? ["Best sellers, last 30 days", "Orders", "Tickets", "GMV"] : ["Best sellers, last 30 days", "Orders", "Tickets"], b.performance.best.map((x) => html`<tr><td>${x.event}</td><td>${x.orders}</td><td>${x.tickets}</td>${b.money ? html`<td>${moneyExact(x.gmvCents)}</td>` : ""}</tr>`), "No paid sales in the last 30 days.")}
      ${b.performance.under.length ? html`<div class="mt">${tableOf(["Selling slowly, next 30 days", "Starts", "Sold"], b.performance.under.map((x) => html`<tr><td>${x.event}</td><td>${x.starts}</td><td>${x.sold} of ${x.total} (${x.soldPercent}%)</td></tr>`), "")}</div>` : ""}</section>` : ""}
    <section class="card"><h3>Events in the next 14 days</h3>${tableOf(["Event", "Starts", "Sold", "Available now"], b.upcoming.map((e) => html`<tr><td><strong>${e.title}</strong><div class="tiny muted mono">${e.ref}</div></td><td>${fmtDateTime(e.starts)}</td><td>${e.sold} of ${e.capacity}</td><td>${e.available ?? ""}</td></tr>`), "No published events in the next 14 days.")}</section>
    <section class="card"><h3>Running low</h3>${tableOf(["Item", "Event", "Left", "Sold"], b.lowStock.map((x) => html`<tr><td>${x.item}</td><td>${x.event}</td><td>${x.available}</td><td>${x.soldPercent}%</td></tr>`), "Nothing is running low.")}${b.soldOut ? html`<p class="small muted mb-0 mt">${b.soldOut} items sold out in the next 60 days.</p>` : ""}</section>
    <section class="card"><h3>Selling slowly</h3>${tableOf(["Item", "Event", "Starts", "Sold"], b.slow.map((x) => html`<tr><td>${x.item}</td><td>${x.event}</td><td>${x.starts}</td><td>${x.soldPercent}%</td></tr>`), "Nothing is selling slowly close to its date.")}</section>
    ${b.money ? html`<section class="card"><h3>Worth a second look</h3>${tableOf(["What", "Detail"], b.unusual.map((x) => html`<tr><td>${x.what}</td><td>${x.detail}</td></tr>`), "Nothing unusual in the last 7 days.")}</section>` : ""}
  </div>`);
  $("[data-write]", body).addEventListener("click", async (e) => {
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = "Writing…";
    try {
      const r = await post(`${BASE}/briefing/write`, {}, { timeoutMs: 140000 });
      st.convId = r.conversationId; store.set(KEEP + "_conv", st.convId);
      st.info.conversations = (await get(`${BASE}/conversations`)).conversations;
      $("[data-tab='chat']", st.main).click();
    } catch (err) { toast(err.message, "bad"); btn.disabled = false; btn.textContent = "Write my briefing"; }
  });
}

// ---------------------------------------------------------------- activity
async function activityTab(body) {
  const { actions } = await get(`${BASE}/actions${st.info.isAdmin ? "?all=1" : ""}`);
  const mine = new Set(st.info.conversations.map((c) => c.id));
  render(body, html`<div class="cop-activity">
    <p class="small muted">Every change the Copilot prepared${st.info.isAdmin ? ", for everyone" : " for you"}: who asked, what it touched and what happened. Each step is also in the Audit log.</p>
    ${actions.length ? html`<div class="table-wrap"><table><thead><tr><th>When</th><th>Change</th><th>Asked by</th><th>Status</th><th class="num">Records</th><th></th></tr></thead><tbody>
      ${actions.map((a) => { const [label, tone] = STATUS[a.status] || [a.status, ""]; return html`<tr><td class="nowrap">${fmtDateTime(a.createdAt)}</td><td>${a.title}${a.revertOf ? html` <span class="badge">Undo</span>` : ""}</td><td>${a.by}</td><td><span class="badge ${tone}">${label}</span></td><td class="num">${a.count}</td>
        <td><div class="row"><a class="btn btn-link btn-sm" href="${BASE}/actions/${a.id}/report" download>Report</a>${a.conversationId && mine.has(a.conversationId) ? html`<button type="button" class="btn btn-link btn-sm" data-open="${a.conversationId}">Open</button>` : ""}</div></td></tr>`; })}
    </tbody></table></div>` : empty("No changes proposed yet. Ask the Copilot to add tickets, change stock or create a promo code, and the proposal appears here.")}
  </div>`);
  $$("[data-open]", body).forEach((b) => b.addEventListener("click", () => { st.convId = b.dataset.open; store.set(KEEP + "_conv", st.convId); $("[data-tab='chat']", st.main).click(); }));
  if (!st.info.isAdmin) return;
  const dg = await get(`${BASE}/diagnostics`);
  const OUT = { answered: ["Answered", "good"], fallback: ["Figures only", "warn"], failed: ["Failed", "bad"], empty: ["Empty", "warn"] };
  const box = document.createElement("section");
  box.className = "card mt cop-diag";
  render(box, html`<h3>Diagnostics</h3><p class="small muted">The last 60 answers for everyone: model, outcome, the functions it called, time, tokens and Gemini's error if there was one. Questions and customer details are not shown here.</p>
    ${Object.keys(dg.outcomes).length ? html`<p class="small">${Object.entries(dg.outcomes).map(([k, n]) => `${(OUT[k] || [k])[0]}: ${n}`).join(" · ")}</p>` : ""}
    ${dg.recent.length ? html`<div class="table-wrap"><table><thead><tr><th>When</th><th>Model</th><th>Outcome</th><th>Functions</th><th class="num">Time</th><th class="num">Tokens</th><th>Problem</th></tr></thead><tbody>
      ${dg.recent.map((x) => { const [l, t] = OUT[x.outcome] || [x.outcome, ""]; return html`<tr><td class="nowrap">${fmtDateTime(x.at)}</td><td class="small">${x.model || ""}</td><td><span class="badge ${t}">${l}</span></td>
        <td class="small">${x.tools.map((f) => `${f.tool}${f.ok ? "" : ` (${f.problem || "failed"})`} ${f.ms} ms`).join(", ")}</td><td class="num">${x.latencyMs != null ? `${(x.latencyMs / 1000).toFixed(1)} s` : ""}</td><td class="num">${x.tokensIn + x.tokensOut}</td>
        <td class="small">${x.error ? [x.error.http ? `HTTP ${x.error.http}` : "", x.error.status || "", x.error.message || x.error.note || ""].filter(Boolean).join(" ") : x.finish && x.finish !== "STOP" ? `Finish: ${x.finish}` : ""}</td></tr>`; })}
    </tbody></table></div>` : html`<p class="small muted mb-0">No answers yet.</p>`}`);
  $(".cop-activity", body).append(box);
}

// ---------------------------------------------------------------- settings
async function settingsTab(body) {
  const r = await get(`${BASE}/settings`);
  const s = r.settings, can = r.isAdmin;
  const on = (v) => raw(v ? "checked" : "");
  const sel = (name, empty) => html`<select id="cop-${name}" name="${name}"><option value="">${empty}</option>${Object.entries(r.models).map(([k, l]) => html`<option value="${k}" ${raw(s[name] === k ? "selected" : "")}>${l}</option>`)}${s[name] && !r.models[s[name]] ? html`<option value="${s[name]}" selected>${s[name]}</option>` : ""}</select>`;
  const use = (k, u, cap) => html`<div class="kpi"><div class="k">${k}</div><div class="v">${moneyExact(u.costCents)}</div><div class="s">${u.requests} questions · ${u.calls} calls${cap ? ` · cap ${moneyExact(cap)}` : ""}</div></div>`;
  render(body, html`<div class="cop-set">
    <form id="cop-settings" class="card stack" novalidate>
      <fieldset class="cop-fs" ${raw(can ? "" : "disabled")}>
        ${!can ? html`<p class="callout small">Only admins change these settings. Anyone on the team can use the emergency stop.</p>` : ""}
        ${!r.keySet ? html`<p class="callout warn small">No Gemini API key yet. Save it under <a href="#/integrations">Integrations</a>, Gemini, then run Test connection.</p>` : ""}
        <p class="callout small ${s.lastTestOk ? "good" : "warn"}">${s.lastTestOk ? html`Test connection passed ${fmtDateTime(s.lastTestAt)}. ${s.lastTestDetail || ""}` : html`Test connection has not passed with the saved key and this model yet${s.lastTestDetail ? html`: ${s.lastTestDetail}` : "."} The Copilot can be switched on once it passes.`}</p>
        <label class="check"><input type="checkbox" name="enabled" ${on(s.enabled)}> <span><strong>Switch on the AI Copilot</strong><br><span class="small muted">For admin, finance and support staff. Each sees only what their role allows.</span></span></label>
        <div class="grid-2">
          <div class="field"><label for="cop-model">Model</label>${sel("model", `Same as the website chat (${r.chatbotModel})`)}</div>
          <div class="field"><label for="cop-advancedModel">Deeper analysis model</label>${sel("advancedModel", "None")}<span class="hint">Offered in the chat as Deeper analysis. Slower and costs more.</span></div>
        </div>
        <fieldset class="stack"><legend>What it helps with</legend><div class="check-grid">${Object.entries(r.features).map(([k, l]) => html`<label class="check small"><input type="checkbox" name="f_${k}" ${on(s.features[k])}> ${l}</label>`)}</div></fieldset>
        <fieldset class="stack"><legend>Changes it can prepare</legend><p class="tiny muted mb-0">Only admins can approve, one card at a time. Nothing changes without approval.</p><div class="check-grid">${Object.entries(r.actionGroups).map(([k, l]) => html`<label class="check small"><input type="checkbox" name="a_${k}" ${on(s.actions[k])}> ${l}</label>`)}</div></fieldset>
        <fieldset class="stack"><legend>Limits</legend><div class="cop-limits">${LIMITS.map(([k, l, min, max, scale]) => html`<div class="field"><label for="cop-${k}">${l}</label><input id="cop-${k}" name="${k}" type="number" inputmode="numeric" min="${min}" max="${max}" step="1" value="${scale ? Math.round(s[k] / scale) : s[k]}" ${raw(scale ? `data-scale="${scale}"` : "")} required></div>`)}</div></fieldset>
      </fieldset>
      ${can ? html`<div class="row end"><button type="button" class="btn btn-ghost" data-test>Test connection</button><button class="btn btn-primary">Save settings</button></div>` : ""}
    </form>
    <aside class="stack">
      <section class="card"><h3>Spending</h3><p class="small muted">Counted apart from the website chat.</p>
        <div class="kpis">${use("Today", r.usage.day, s.dailyRandCents)}${use("This month", r.usage.month, s.monthlyRandCents)}</div>
        ${r.byModel.length ? html`<div class="table-wrap mt"><table><thead><tr><th>Model</th><th class="num">Answers</th><th class="num">Cost</th></tr></thead><tbody>${r.byModel.map((m) => html`<tr><td class="small">${m.model}</td><td class="num">${m.answers}</td><td class="num">${moneyExact(m.costCents)}</td></tr>`)}</tbody></table></div>` : ""}
      </section>
      <section class="card"><h3>Changes this month</h3>${Object.keys(r.actions).length ? html`<dl class="dl">${Object.entries(r.actions).map(([k, n]) => html`<dt>${(STATUS[k] || [k])[0]}</dt><dd>${n}</dd>`)}</dl>` : html`<p class="small muted mb-0">None yet.</p>`}</section>
      ${can ? html`<section class="card"><h3>Live checks</h3><p class="small muted">Asks the real Gemini API, with the saved key and model, a question that calls a function, then a follow-up. Read-only; nothing is changed.</p>
        ${s.liveCheck ? html`<p class="small"><span class="badge ${s.liveCheck.ok ? "good" : "bad"}">${s.liveCheck.ok ? "Passed" : "Failed"}</span> ${fmtDateTime(s.liveCheck.at)}, ${s.liveCheck.model}</p>
          <ul class="small mb-0 cop-checks">${s.liveCheck.checks.map((c) => html`<li><strong>${c.ok ? "Passed" : "Failed"}:</strong> ${c.check} (${(c.ms / 1000).toFixed(1)} s). ${c.detail}</li>`)}</ul>` : html`<p class="small mb-0">Not run yet.</p>`}
        <button type="button" class="btn btn-ghost btn-sm mt" data-live>Run live checks</button></section>` : ""}
      <section class="card"><h3>Emergency stop</h3><p class="small muted">${s.stopped ? `Stopped${s.stoppedBy ? ` by ${s.stoppedBy}` : ""}${s.stoppedAt ? `, ${fmtDateTime(s.stoppedAt)}` : ""}.` : "Stops all answers at once and expires every open proposal."}</p>
        ${s.stopped ? (can ? html`<button type="button" class="btn btn-primary" data-start>${svgIcon("power", 16)} Turn back on</button>` : html`<p class="small mb-0">An admin can turn it back on.</p>`) : html`<button type="button" class="btn btn-danger" data-stop>${svgIcon("power", 16)} Emergency stop</button>`}</section>
    </aside>
  </div>`);
  $("[data-stop]", body)?.addEventListener("click", stop);
  $("[data-start]", body)?.addEventListener("click", start);
  if (!can) return;
  const form = $("#cop-settings", body);
  $("[data-test]", body).addEventListener("click", async (e) => {
    const b = e.currentTarget; b.disabled = true; b.textContent = "Testing…";
    try { const t = await post(`${BASE}/test`, {}, { timeoutMs: 45000 }); toast(t.detail, t.ok ? "good" : "bad"); paintTab(); } catch (err) { toast(err.message, "bad"); b.disabled = false; b.textContent = "Test connection"; }
  });
  $("[data-live]", body)?.addEventListener("click", async (e) => {
    const b = e.currentTarget; b.disabled = true; b.textContent = "Checking…";
    try { const t = await post(`${BASE}/live-checks`, {}, { timeoutMs: 250000 }); toast(t.ok ? "Live checks passed." : "A live check failed. See the details.", t.ok ? "good" : "bad"); paintTab(); } catch (err) { toast(err.message, "bad"); b.disabled = false; b.textContent = "Run live checks"; }
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const bad = $$("input[type=number]", form).find((i) => !i.checkValidity());
    if (bad) { bad.focus(); toast(`${$(`label[for='${bad.id}']`, form).textContent}: between ${bad.min} and ${bad.max}.`, "bad"); return; }
    const f = form.elements, out = { enabled: f.enabled.checked, model: f.model.value, advancedModel: f.advancedModel.value, features: {}, actions: {} };
    for (const k of Object.keys(r.features)) out.features[k] = f[`f_${k}`].checked;
    for (const k of Object.keys(r.actionGroups)) out.actions[k] = f[`a_${k}`].checked;
    for (const [k] of LIMITS) { const el = f[k]; out[k] = Math.round(Number(el.value) * Number(el.dataset.scale || 1)); }
    const btn = $("button:not([type])", form); btn.disabled = true;
    try { await put(`${BASE}/settings`, out); toast("Saved.", "good"); reload(); }
    catch (err) { toast(err.message, "bad"); btn.disabled = false; }
  });
}
