// AI providers: Gemini, OpenAI and Anthropic behind one gateway. The Copilot and
// the website chat stay one assistant each; the gateway picks which provider
// answers. Keys are saved under Integrations and never come back here, only
// whether each is set. The server checks every switch, limit and readiness rule.
import { svgIcon, html, raw, render, $, $$, get, post, put, moneyExact, fmtDateTime, toast, spinner, confirmDialog } from "/assets/core.js";

const BASE = "/api/admin/ai-gateway";
const ENV_LABEL = { production: "Production", staging: "Staging", development: "Development" };
const WHY = {
  popia_not_approved: "not approved for personal information", text_shown: "part of the answer was already shown", change_prepared: "a change was already prepared",
  not_movable: "this failure is not passed to a backup", no_time: "not enough time left", stopped: "stopped", disabled: "switched off", not_ready: "checks not passed",
  breaker: "paused after repeated failures", quota: "quota or rate limit", unavailable: "provider unavailable", timeout: "timed out", key: "key refused", model: "model not found",
  budget: "spending limit reached", refused: "declined to answer", empty: "empty answer",
};
const EVENT = { answered: "Answered", failed: "Failed", moved: "Moved to backup", not_moved: "Kept on main", skipped: "Skipped", tested: "Test", emergency_stop: "Emergency stop", restarted: "Turned back on", breaker_reset: "Breaker reset" };
// The server's own reason for a refused change, not just "Some fields need attention."
const errText = (err) => (err?.details && typeof err.details === "object" ? Object.values(err.details).join(" ") : "") || err.message;
const why = (k) => WHY[k] || String(k || "").replaceAll("_", " ");
const on = (v) => raw(v ? "checked" : "");
const dollars = (c) => (c > 0 ? (c / 100).toFixed(2) : "");

let st = null;

export async function aiProvidersPage(main, { head }) {
  st = { main, head };
  render(main, html`${head("AI providers", "Gemini, OpenAI and Anthropic behind one gateway. The AI Copilot and the website chat each stay one assistant: the gateway only chooses which provider answers.")}<div id="gw-body">${spinner()}</div>`);
  try { paint(await get(BASE)); } catch (err) { render($("#gw-body", main), html`<p class="callout bad">${err.message}</p>`); }
}

function paint(info) {
  st.info = info;
  const s = info.settings, body = $("#gw-body", st.main);
  const provs = Object.values(info.providers);
  const opt = (v, sel) => html`<option value="${v}" ${raw(v === sel ? "selected" : "")}>${info.providers[v]?.label || "None"}</option>`;
  const use = (k, u, cap) => html`<div class="kpi"><div class="k">${k}</div><div class="v">${moneyExact(u.costCents)}</div><div class="s">${u.calls} calls${cap ? ` · cap ${moneyExact(cap)}` : ""}${u.heldMc ? ` · ${moneyExact(Math.round(u.heldMc / 1000))} held` : ""}</div></div>`;
  render(body, html`
    <p class="callout small">This server uses the <strong>${ENV_LABEL[info.environment] || info.environment}</strong> keys. Save each provider's key under <a href="#/integrations">Integrations</a>; keys are encrypted on the server and never shown here or sent to browsers. New providers stay off until their key, model, prices, limits and both tests pass.</p>
    <form id="gw-form" class="card stack" novalidate>
      <div class="row between"><h2 class="mb-0">Gateway</h2><span class="badge ${s.enabled ? "good" : "plain"}">${s.enabled ? "On" : "Off"}</span></div>
      <label class="check"><input type="checkbox" name="enabled" ${on(s.enabled)}> <span><strong>Use the gateway</strong><br><span class="small muted">Off: the AI Copilot and the website chat use Gemini exactly as before. On: each feature below that is switched on answers through the providers you choose for it.</span></span></label>
      <div class="table-wrap"><table class="gw-routes"><thead><tr><th>Feature</th><th>On</th><th>Mode</th><th>Main</th><th>Backup</th><th class="num">Max seconds</th><th class="num">Max answer tokens</th></tr></thead><tbody>
        ${Object.entries(info.functions).map(([fn, label]) => { const r = s.routes[fn]; return html`<tr data-route="${fn}">
          <td>${label}</td><td><input type="checkbox" name="on" aria-label="${label}: on" ${on(r.enabled)}></td>
          <td><select name="mode" aria-label="${label}: mode">${Object.keys(info.modes).map((m) => html`<option value="${m}" ${raw(m === r.mode ? "selected" : "")}>${info.modes[m].split(":")[0]}</option>`)}</select></td>
          <td><select name="primary" aria-label="${label}: main provider">${provs.map((p) => opt(p.id, r.primary))}</select></td>
          <td><select name="secondary" aria-label="${label}: backup provider">${opt("", r.secondary)}${provs.map((p) => opt(p.id, r.secondary))}</select></td>
          <td class="num"><input type="number" name="maxSeconds" min="5" max="120" step="1" value="${r.maxSeconds}" aria-label="${label}: max seconds" required></td>
          <td class="num"><input type="number" name="maxOutputTokens" min="256" max="32000" step="1" value="${r.maxOutputTokens}" aria-label="${label}: max answer tokens" required></td></tr>`; })}
      </tbody></table></div>
      <ul class="small muted mb-0">${Object.values(info.modes).map((m) => html`<li>${m}.</li>`)}<li>A conversation moves to the backup only before any of the answer was shown and before any change was prepared, and only to a provider approved for personal information. Each provider gets the conversation as plain messages: nothing a provider kept for itself is passed to another.</li><li>Max answer tokens is the length of the written answer. OpenAI and Claude also get 4,096 tokens (8,192 at High effort) to reason before answering; those count towards every spending cap.</li></ul>
      <fieldset class="stack"><legend>Gateway limits</legend><div class="cop-limits">
        <div class="field"><label for="gw-daily">Daily cap, all providers (rand)</label><input id="gw-daily" name="dailyRandCents" type="number" min="0" max="100000" step="1" value="${Math.round(s.dailyRandCents / 100)}" data-scale="100" required></div>
        <div class="field"><label for="gw-monthly">Monthly cap, all providers (rand)</label><input id="gw-monthly" name="monthlyRandCents" type="number" min="0" max="1000000" step="1" value="${Math.round(s.monthlyRandCents / 100)}" data-scale="100" required></div>
        <div class="field"><label for="gw-bf">Failures before a pause</label><input id="gw-bf" name="breakerFailures" type="number" min="1" max="20" step="1" value="${s.breakerFailures}" required></div>
        <div class="field"><label for="gw-cd">Pause length (seconds)</label><input id="gw-cd" name="breakerCooldownSeconds" type="number" min="10" max="3600" step="1" value="${s.breakerCooldownSeconds}" required></div>
        <div class="field"><label for="gw-rt">Retries on a network error</label><input id="gw-rt" name="retries" type="number" min="0" max="2" step="1" value="${s.retries}" required></div>
        <div class="field"><label for="gw-sp">Smart: budget left before switching (%)</label><input id="gw-sp" name="smartBudgetPercent" type="number" min="1" max="90" step="1" value="${s.smartBudgetPercent}" required></div>
      </div><p class="tiny muted mb-0">The AI Copilot's and the website chat's own caps still apply first. Every answer is held against the feature, the provider and the gateway before it is sent, then settled at the real cost.</p></fieldset>
      <div class="kpis">${use("Gateway today", info.usage.day, s.dailyRandCents)}${use("Gateway this month", info.usage.month, s.monthlyRandCents)}</div>
      <div class="row end"><button class="btn btn-primary">Save gateway</button></div>
    </form>
    <div class="gw-provs">${provs.map(providerCard)}</div>
    <section class="card stack"><h2 class="mb-0">Recent decisions</h2><p class="small muted mb-0">Which provider answered, what failed and why an answer moved or stayed. Questions, answers and keys are never logged.</p>
      ${info.log.length ? html`<div class="table-wrap"><table><thead><tr><th>When</th><th>What</th><th>Feature</th><th>Provider</th><th>Detail</th></tr></thead><tbody>${info.log.map((l) => html`<tr>
        <td class="small">${fmtDateTime(l.at)}</td><td>${EVENT[l.event] || l.event}</td><td class="small">${info.functions[l.fn] || ""}</td>
        <td class="small">${l.from ? `${info.providers[l.from]?.label || l.from} to ${info.providers[l.to]?.label || l.to}` : info.providers[l.provider]?.label || ""}</td>
        <td class="small">${logDetail(l)}</td></tr>`)}</tbody></table></div>` : html`<p class="small mb-0">Nothing yet.</p>`}
    </section>`);
  wire(body);
}

function logDetail(l) {
  if (l.event === "answered") return `${l.model}, ${(l.ms / 1000).toFixed(1)} s, ${l.in} in / ${l.out} out tokens${l.calls ? `, ${l.calls} lookups` : ""}`;
  if (l.event === "failed") return `${l.model}: ${why(l.note)}${l.http ? ` (HTTP ${l.http})` : ""}`;
  if (l.event === "moved") return `after: ${why(l.note)}`;
  if (l.event === "not_moved" || l.event === "skipped") return why(l.reason);
  if (l.event === "tested") return `${l.kind === "function" ? "Function" : "Connection"} test ${l.ok ? "passed" : "failed"}, ${l.model}`;
  return "";
}

function providerCard(p) {
  const status = p.stopped ? ["Stopped", "bad"] : !p.enabled ? ["Off", "plain"] : p.breaker.state === "open" ? ["Paused", "warn"] : !p.ready ? ["Checks needed", "warn"] : ["On", "good"];
  const cap = p.capabilities;
  const test = (k) => { const t = p.tests?.[k]; return t ? html`<li><span class="badge ${t.ok ? "good" : "bad"}">${t.ok ? "Passed" : "Failed"}</span> ${k === "function" ? "Function" : "Connection"} test, ${fmtDateTime(t.at)}, ${t.model}${t.env !== st.info.environment ? ` (${ENV_LABEL[t.env] || t.env} key)` : ""}. ${t.detail || ""}</li>` : html`<li>${k === "function" ? "Function" : "Connection"} test not run yet.</li>`; };
  const u = p.usage, b = p.breaker;
  const list = (p.catalog?.models || []);
  return html`<form class="card stack gw-prov" data-prov="${p.id}" novalidate>
    <div class="row between"><h2 class="mb-0">${p.label}</h2><span class="badge ${status[1]}">${status[0]}</span></div>
    ${p.id === "gemini" ? html`<p class="small mb-0">Uses the Gemini key under <a href="#/integrations">Integrations</a> (${p.keySet ? "saved" : "not saved"}). A passed AI Chatbot or AI Copilot test counts here too.</p>`
      : html`<div class="gw-keys small"><span class="muted">API keys</span>${Object.entries(p.keys).map(([e, set]) => html`<span class="${e === st.info.environment ? "this" : ""}">${ENV_LABEL[e]} ${set ? html`<span class="badge good">Saved</span>` : html`<span class="badge plain">Not set</span>`}</span>`)}</div>`}
    <div class="field"><label for="gw-${p.id}-model">Model</label>
      <div class="row nowrap"><input id="gw-${p.id}-model" name="model" list="gw-${p.id}-models" value="${p.modelSetting}" placeholder="${p.model || "Choose after Discover models"}" autocomplete="off" spellcheck="false"><button type="button" class="btn btn-ghost btn-sm" data-discover>Discover models</button></div>
      <datalist id="gw-${p.id}-models">${list.map((m) => html`<option value="${m.id}">${m.name || m.id}</option>`)}</datalist>
      <span class="hint">${p.catalog?.at ? `${list.length} models listed ${fmtDateTime(p.catalog.at)}. ` : "Discover models asks the provider which models this key can use. "}${cap.model ? (cap.listed ? `${cap.model}${cap.context ? `: ${cap.context.toLocaleString()} tokens of context` : ""}${cap.maxOutput ? `, answers up to ${cap.maxOutput.toLocaleString()} tokens` : ""}.` : `${cap.model} is not in the last list.`) : ""} Function calls ${cap.functionsVerified ? "verified by the function test" : "not verified yet"}.</span></div>
    <div class="grid-2">
      <div class="field"><label for="gw-${p.id}-pin">Input price (US$ per million tokens)</label><input id="gw-${p.id}-pin" name="inputCentsPerMillion" type="number" min="0" max="10000" step="0.01" value="${dollars(p.inputCentsPerMillion)}" placeholder="${dollars(p.price[0]) || "0.00"}"></div>
      <div class="field"><label for="gw-${p.id}-pout">Output price (US$ per million tokens)</label><input id="gw-${p.id}-pout" name="outputCentsPerMillion" type="number" min="0" max="10000" step="0.01" value="${dollars(p.outputCentsPerMillion)}" placeholder="${dollars(p.price[1]) || "0.00"}"></div>
      <div class="field"><label for="gw-${p.id}-d">Daily cap (rand)</label><input id="gw-${p.id}-d" name="dailyRandCents" type="number" min="0" max="100000" step="1" value="${Math.round(p.dailyRandCents / 100)}" required></div>
      <div class="field"><label for="gw-${p.id}-m">Monthly cap (rand)</label><input id="gw-${p.id}-m" name="monthlyRandCents" type="number" min="0" max="1000000" step="1" value="${Math.round(p.monthlyRandCents / 100)}" required></div>
    </div>
    <p class="tiny muted mb-0">Blank prices use the published list price where TicketRoom knows it (shown faintly). Check them against the provider's price page before switching on.</p>
    ${p.id === "anthropic" ? html`<div class="grid-2">
      <div class="field"><label for="gw-${p.id}-effort">Effort</label><select id="gw-${p.id}-effort" name="effort">${[["", "Model default"], ["low", "Low: quicker, cheaper"], ["medium", "Medium"], ["high", "High: more thorough, costs more"]].map(([v, l]) => html`<option value="${v}" ${raw(v === p.effort ? "selected" : "")}>${l}</option>`)}</select></div>
      <label class="check small"><input type="checkbox" name="refusalFallback" ${on(p.refusalFallback)}> <span>If the model declines a request, let Anthropic retry it with its default model (same key, billed as usual)</span></label></div>` : html`<input type="hidden" name="effort" value="">`}
    <label class="check small"><input type="checkbox" name="personalData" ${on(p.personalData)}> <span><strong>May take over conversations from another provider</strong><br><span class="muted">Tick only once an operator agreement covering personal information (POPIA) is in place with ${p.label}. Unticked, a conversation is never moved here automatically; it can still answer where it is the main provider.</span></span></label>
    <label class="check"><input type="checkbox" name="enabled" ${on(p.enabled)}> <span><strong>Switch on ${p.label}</strong></span></label>
    <ul class="gw-ready small mb-0" aria-label="Checks before ${p.label} can answer">${p.readiness.map((c) => html`<li class="${c.ok ? "ok" : "no"}">${svgIcon(c.ok ? "check" : "close", 14)} <span><span class="sr-only">${c.ok ? "Done" : "Not done"}: </span>${c.detail}</span></li>`)}</ul>
    <ul class="small mb-0 cop-checks">${test("connection")}${test("function")}</ul>
    <div class="row"><button type="button" class="btn btn-ghost btn-sm" data-test="connection">Test connection</button><button type="button" class="btn btn-ghost btn-sm" data-test="function">Test functions</button></div>
    <dl class="dl small mb-0">
      <dt>Today</dt><dd>${moneyExact(u.day.costCents)} · ${u.day.calls} calls · ${u.day.tokensIn.toLocaleString()} in / ${u.day.tokensOut.toLocaleString()} out tokens</dd>
      <dt>This month</dt><dd>${moneyExact(u.month.costCents)} · ${u.month.calls} calls</dd>
      <dt>Health</dt><dd>${b.state === "open" ? "Paused after repeated failures" : b.state === "half-open" ? "Trying again after a pause" : "Working"}${b.failures ? `, ${b.failures} failure${b.failures === 1 ? "" : "s"} in a row` : ""}${b.lastError ? `. Last error: ${why(b.lastError)}, ${fmtDateTime(b.lastErrorAt)}` : ""}${b.lastMs ? `. Last answer took ${(b.lastMs / 1000).toFixed(1)} s` : ""}</dd>
    </dl>
    ${p.stopped ? html`<p class="callout bad small mb-0">Stopped${p.stoppedBy ? ` by ${p.stoppedBy}` : ""}${p.stoppedAt ? `, ${fmtDateTime(p.stoppedAt)}` : ""}. No request goes to ${p.label} until an admin turns it back on.</p>` : ""}
    <div class="row between">
      <span class="row">${p.stopped ? html`<button type="button" class="btn btn-ghost btn-sm" data-start>${svgIcon("power", 16)} Turn back on</button>` : html`<button type="button" class="btn btn-danger btn-sm" data-stop>${svgIcon("power", 16)} Emergency stop</button>`}
        ${b.state !== "closed" || b.failures ? html`<button type="button" class="btn btn-ghost btn-sm" data-reset>Clear the pause</button>` : ""}</span>
      <button class="btn btn-primary">Save ${p.label}</button></div>
  </form>`;
}

async function act(fn, ok) {
  try { const r = await fn(); if (ok) toast(ok, "good"); paint(r); return r; } catch (err) { toast(errText(err), "bad"); return null; }
}

function wire(body) {
  const gw = $("#gw-form", body);
  gw.addEventListener("submit", async (e) => {
    e.preventDefault();
    const bad = $$("input[type=number]", gw).find((i) => !i.checkValidity());
    if (bad) { bad.focus(); toast(`Between ${bad.min} and ${bad.max}.`, "bad"); return; }
    const f = gw.elements, out = { enabled: f.enabled.checked, routes: {} };
    for (const k of ["dailyRandCents", "monthlyRandCents", "breakerFailures", "breakerCooldownSeconds", "retries", "smartBudgetPercent"]) out[k] = Math.round(Number(f[k].value) * Number(f[k].dataset.scale || 1));
    for (const tr of $$("[data-route]", gw)) {
      const v = (n) => $(`[name=${n}]`, tr);
      out.routes[tr.dataset.route] = { enabled: v("on").checked, mode: v("mode").value, primary: v("primary").value, secondary: v("secondary").value, maxSeconds: Number(v("maxSeconds").value), maxOutputTokens: Number(v("maxOutputTokens").value) };
    }
    const btn = $("button:not([type])", gw); btn.disabled = true;
    if (!await act(() => put(BASE, out), "Saved.")) btn.disabled = false;
  });
  for (const form of $$("[data-prov]", body)) {
    const id = form.dataset.prov, label = st.info.providers[id].label;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const bad = $$("input[type=number]", form).find((i) => !i.checkValidity());
      if (bad) { bad.focus(); toast(`Between ${bad.min} and ${bad.max}.`, "bad"); return; }
      const f = form.elements;
      const out = { enabled: f.enabled.checked, model: f.model.value.trim(), personalData: f.personalData.checked, effort: f.effort.value, refusalFallback: !!f.refusalFallback?.checked,
        inputCentsPerMillion: Math.round(Number(f.inputCentsPerMillion.value || 0) * 100), outputCentsPerMillion: Math.round(Number(f.outputCentsPerMillion.value || 0) * 100),
        dailyRandCents: Math.round(Number(f.dailyRandCents.value) * 100), monthlyRandCents: Math.round(Number(f.monthlyRandCents.value) * 100) };
      const btn = $("button:not([type])", form); btn.disabled = true;
      if (!await act(() => put(`${BASE}/providers/${id}`, out), `${label} saved.`)) btn.disabled = false;
    });
    $("[data-discover]", form).addEventListener("click", (e) => { e.currentTarget.disabled = true; act(() => post(`${BASE}/providers/${id}/discover`, {}, { timeoutMs: 45000 }), "Models listed.").then((r) => { if (!r) e.target.disabled = false; }); });
    for (const b of $$("[data-test]", form)) b.addEventListener("click", async () => {
      b.disabled = true; b.textContent = "Testing…";
      try { const r = await post(`${BASE}/providers/${id}/test`, { kind: b.dataset.test }, { timeoutMs: 130000 }); toast(r.result.detail || (r.result.ok ? "Passed." : "Failed."), r.result.ok ? "good" : "bad"); paint(r); }
      catch (err) { toast(errText(err), "bad"); b.disabled = false; b.textContent = b.dataset.test === "function" ? "Test functions" : "Test connection"; }
    });
    $("[data-stop]", form)?.addEventListener("click", async () => {
      if (!await confirmDialog(`Stop ${label}`, `No request goes to ${label} from now on, for any feature. Features with a backup provider move to it where they are allowed to; the rest stop answering until an admin turns ${label} back on.`, { confirm: "Stop it now", danger: true })) return;
      act(() => post(`${BASE}/providers/${id}/stop`, {}), `${label} is stopped.`);
    });
    $("[data-start]", form)?.addEventListener("click", () => act(() => post(`${BASE}/providers/${id}/start`, {}), `${label} is back on.`));
    $("[data-reset]", form)?.addEventListener("click", () => act(() => post(`${BASE}/providers/${id}/breaker-reset`, {}), "Pause cleared."));
  }
}

export const reloadAiProviders = () => st && aiProvidersPage(st.main, { head: st.head });
