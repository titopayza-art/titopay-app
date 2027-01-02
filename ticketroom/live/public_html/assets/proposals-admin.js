// Proposals (Admin portal): write a short case for TicketRoom to one company,
// see it exactly as they will, send it and follow what happens. The server
// (routes/proposals.php) holds the wording of every benefit and checks every
// rule: who may send, the opt-out list, how often, and the private link.
import { html, raw, render, $, $$, get, post, put, del, fmtDate, fmtDateTime, toast, spinner, confirmDialog } from "/assets/core.js";
import { proposalKit } from "/assets/proposal.js";

const BASE = "/api/admin/proposals";
const STATUS = { draft: ["Draft", "plain"], sent: ["Sent", "info"], viewed: ["Opened", "info"], interested: ["Interested", "good"], declined: ["Not now", "warn"],
  opted_out: ["Asked not to be emailed", "bad"], won: ["Signed up", "good"], closed: ["Closed", "plain"] };
const FILTERS = [["", "All"], ["draft", "Drafts"], ["sent", "Sent"], ["viewed", "Opened"], ["interested", "Interested"], ["declined", "Not now"], ["won", "Signed up"], ["closed", "Closed"]];
const kit = proposalKit({ html, raw, render, $, get, post, toast, fmtDate });
const tag = (s) => { const [l, c] = STATUS[s] || [s, "plain"]; return html`<span class="badge ${c}">${l}</span>`; };

// The list's filter lives here, not in the address: the admin router matches
// whole paths, so "#/proposals?status=sent" would not find this page.
const filter = { status: "", q: "" };

export async function proposalsPage(main, { head, id = null }) {
  render(main, html`${head("Proposals", "Send a short case for TicketRoom to an event company, a partner, a funder or a sponsor. They read it on a private page and answer there.",
    html`<a class="btn btn-primary" href="#/proposals/new">New proposal</a>`)}<div id="pp-body">${spinner()}</div>`);
  const body = $("#pp-body", main);
  try {
    if (id) {
      const list = await get(BASE + "?status=none");
      await editor(body, list, id === "new" ? null : (await get(`${BASE}/${encodeURIComponent(id)}`)).proposal);
    } else await listView(body);
  } catch (err) { render(body, html`<p class="callout bad">${err.message}</p>`); }
}

async function listView(body) {
  const q = new URLSearchParams();
  if (filter.status) q.set("status", filter.status);
  if (filter.q) q.set("q", filter.q);
  const data = await get(BASE + (q.toString() ? `?${q}` : ""));
  const c = data.counts || {};
  const n = (k) => Number(c[k] || 0);
  const sent = Object.entries(c).filter(([k]) => k !== "draft").reduce((s, [, v]) => s + Number(v), 0);
  const opened = sent - n("sent");
  const kpi = (k, v, s = "") => html`<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div>${s ? html`<div class="s">${s}</div>` : ""}</div>`;
  const filtered = filter.status || filter.q;
  const forLabel = (k) => ([...data.segments, ...(data.audiences || [])].find((s) => s.key === k) || {}).label || k;
  render(body, html`
    <div class="kpis pp-kpis">${kpi("Sent", sent)}${kpi("Opened", opened, sent ? `${Math.round((opened / sent) * 100)}% of sent` : "")}${kpi("Interested", n("interested"))}${kpi("Signed up", n("won"))}</div>
    <div class="row between pp-tools"><div class="chips" role="group" aria-label="Show">${FILTERS.map(([v, l]) => html`<button type="button" class="chip" data-filter="${v}" aria-pressed="${filter.status === v ? "true" : "false"}">${l}</button>`)}</div>
      <form class="row" data-pp-search role="search"><input type="search" name="q" placeholder="Company, contact or ref" value="${filter.q}" aria-label="Search proposals"><button class="btn btn-ghost btn-sm">Search</button></form></div>
    ${data.proposals.length ? html`<div class="table-wrap"><table class="pp-table"><thead><tr><th>Company</th><th>For</th><th>Status</th><th>Sent</th><th>Opened</th></tr></thead><tbody>
      ${data.proposals.map((p) => html`<tr data-id="${p.id}"><td><a href="#/proposals/${p.id}"><strong>${p.company}</strong></a><div class="small muted">${p.contactName} · ${p.email}</div></td>
        <td class="small">${forLabel(p.segment)}</td><td>${tag(p.status)}${p.optedOut && p.status !== "opted_out" ? html` <span class="badge bad">Opted out</span>` : ""}</td>
        <td class="small">${p.sentAt ? html`${fmtDate(p.sentAt)}${p.sendCount > 1 ? html`<div class="muted">${p.sendCount} times</div>` : ""}` : html`<span class="muted">Not yet</span>`}</td>
        <td class="small">${p.viewCount ? html`${p.viewCount} ${p.viewCount === 1 ? "time" : "times"}<div class="muted">last ${fmtDateTime(p.lastViewedAt)}</div>` : html`<span class="muted">Not yet</span>`}</td></tr>`)}
      </tbody></table></div>` : html`<div class="card flat center pad-lg"><h2 class="h3">${filtered ? "No proposals match" : "No proposals yet"}</h2><p class="muted">${filtered ? "Try another filter or search." : "Write one for a company you would like to work with. You see it exactly as they will before it goes."}</p>${filtered ? "" : html`<a class="btn btn-primary" href="#/proposals/new">New proposal</a>`}</div>`}`);
  $$("[data-filter]", body).forEach((b) => b.addEventListener("click", () => { filter.status = b.dataset.filter; listView(body).catch((err) => toast(err.message, "bad")); }));
  $("[data-pp-search]", body).addEventListener("submit", (e) => {
    e.preventDefault();
    filter.q = String(new FormData(e.target).get("q") || "").trim();
    listView(body).catch((err) => toast(err.message, "bad"));
  });
}

async function editor(body, data, p) {
  const segs = Object.fromEntries(data.segments.map((s) => [s.key, s]));
  const bens = Object.fromEntries(data.benefits.map((b) => [b.key, b]));
  const auds = Object.fromEntries((data.audiences || []).map((a) => [a.key, a]));
  const story = data.story || {};
  const locked = p && ["opted_out", "closed"].includes(p.status);
  const st = { segment: p?.segment || "", picked: p ? [...p.benefits] : [], custom: !!p };
  const val = (n) => p?.[n] ?? "";
  render(body, html`<div class="pp-edit">
    <form class="card stack" id="pp-form" novalidate>
      ${p ? html`<div class="row between"><span class="small muted">Ref ${p.ref}</span>${tag(p.status)}</div>` : ""}
      ${locked ? html`<p class="callout">${p.status === "opted_out" ? "They asked not to be emailed about proposals, so this one stays as it is." : "This proposal is closed and its link no longer works."}</p>` : ""}
      <fieldset class="stack pp-fields" ${raw(locked ? "disabled" : "")}>
        <div class="grid-2"><div class="field"><label for="pp-company">Company</label><input id="pp-company" name="company" maxlength="120" required value="${val("company")}"></div>
          <div class="field"><label for="pp-segment">Who it is for</label><select id="pp-segment" name="segment" required><option value="">Choose</option>
            <optgroup label="Event companies">${data.segments.map((s) => html`<option value="${s.key}" ${raw(st.segment === s.key ? "selected" : "")}>${s.label}</option>`)}</optgroup>
            <optgroup label="Partners and funders">${(data.audiences || []).map((a) => html`<option value="${a.key}" ${raw(st.segment === a.key ? "selected" : "")}>${a.label}</option>`)}</optgroup></select></div></div>
        <div class="grid-2"><div class="field"><label for="pp-contact">Contact person</label><input id="pp-contact" name="contactName" maxlength="120" required value="${val("contactName")}"></div>
          <div class="field"><label for="pp-email">Their email</label><input id="pp-email" name="email" type="email" maxlength="254" required value="${val("email")}" ${raw(p && p.status !== "draft" ? "readonly" : "")}>
          ${p?.optedOut ? html`<span class="hint bad">This address asked not to be emailed about proposals.</span>` : ""}</div></div>
        <p class="callout small" data-aud-hint hidden>The page uses the wording, team and contact details saved in <a href="#/documents/proposal">Company documents</a>, and numbers from live records.<span data-aud-ask hidden> No amount is saved for the ask yet, so the page leaves it out.</span></p>
        <div class="field" data-bens-field><span class="label">What to show them</span><span class="hint">Choose what matters for their events. The kind of events ticks a good starting set.</span>
          <div class="pp-bens" data-bens>${data.benefits.map((b) => html`<label class="check pp-ben"><input type="checkbox" value="${b.key}" ${raw(st.picked.includes(b.key) ? "checked" : "")}><span><strong>${b.title}</strong><span class="small muted">${b.text}</span></span></label>`)}</div></div>
        <div class="field"><label for="pp-message">A note from you <span class="muted">(optional)</span></label><textarea id="pp-message" name="message" rows="5" maxlength="1500" placeholder="Why you are writing to them: an event of theirs you saw, someone who introduced you, what you can help with.">${val("message")}</textarea><span class="hint">Shown at the top of the page and in the email. Leave it blank for a short standard opening.</span></div>
        <div class="field"><label for="pp-terms">Terms agreed with them <span class="muted">(optional)</span></label><textarea id="pp-terms" name="terms" rows="2" maxlength="1000" placeholder="Only what you have agreed with this company, for example a rate for their season.">${val("terms")}</textarea></div>
      </fieldset>
      <div class="row pp-actions">
        ${!locked ? html`<button class="btn btn-ghost" type="submit">${p ? "Save changes" : "Save draft"}</button>` : ""}
        ${!locked && !["declined", "won"].includes(p?.status) ? html`<button class="btn btn-primary" type="button" data-send ${raw(p?.optedOut || (p?.sendCount || 0) >= 3 ? "disabled" : "")}>${p && p.sendCount ? "Send again" : "Send proposal"}</button>` : ""}
        ${p?.status === "draft" ? html`<button class="btn btn-link danger" type="button" data-delete>Delete draft</button>` : ""}
      </div>
      ${p && p.status !== "draft" ? html`<div class="pp-track"><h2 class="h3">What happened</h2><ul class="pp-timeline">
          <li><strong>Sent</strong> ${fmtDateTime(p.sentAt)}${p.sentBy ? html` by ${p.sentBy.full_name}` : ""}${p.sendCount > 1 ? html`, ${p.sendCount} times` : ""}</li>
          <li><strong>Opened</strong> ${p.viewCount ? html`${p.viewCount} ${p.viewCount === 1 ? "time" : "times"}, first ${fmtDateTime(p.firstViewedAt)}, last ${fmtDateTime(p.lastViewedAt)}` : "not yet"}</li>
          <li><strong>Answer</strong> ${p.response ? html`${{ interested: "Interested", not_now: "Not now", stop: "Asked not to be emailed" }[p.response]}, ${fmtDateTime(p.respondedAt)}` : "none yet"}${p.responseNote ? html`<blockquote class="pp-quote">${p.responseNote}</blockquote>` : ""}</li></ul>
        <div class="row">${!["won", "closed", "opted_out"].includes(p.status) ? html`<button class="btn btn-ghost btn-sm" type="button" data-status="won">Mark as signed up</button><button class="btn btn-ghost btn-sm" type="button" data-status="closed">Close the proposal</button>` : ""}
          <a class="btn btn-link btn-sm" href="#/proposals">Back to proposals</a></div></div>` : ""}
    </form>
    <section class="pp-preview-wrap" aria-label="Preview"><div class="row between"><h2 class="h3 mb-0">Preview</h2><span class="small muted">What ${raw("<span data-pp-who>they</span>")} will see</span></div><div class="pp-preview" data-preview></div></section>
  </div>`);

  const form = $("#pp-form", body);
  const F = form.elements;
  const picked = () => $$("[data-bens] input:checked", body).map((x) => x.value);
  // A partner, funder or sponsor gets the Company documents wording, not the benefits list.
  const kindShown = () => {
    const a = auds[F.segment.value];
    $("[data-bens-field]", body).hidden = !!a;
    $("[data-aud-hint]", body).hidden = !a;
    $("[data-aud-ask]", body).hidden = !(a && a.funder && !story.askAmount);
  };
  const preview = () => {
    const a = auds[F.segment.value];
    const seg = segs[F.segment.value] || segs.other;
    const company = F.company.value.trim() || "Their company";
    const v = { ref: p?.ref || "PR-NEW", company, contactName: F.contactName.value.trim(), segmentLabel: a ? a.label : seg.label, intro: a ? a.lead.replace("{org}", company) : seg.intro,
      message: F.message.value.trim(), terms: F.terms.value.trim(), benefits: a ? [] : picked().map((k) => ({ key: k, ...bens[k] })),
      sentAt: p?.sentAt || null, response: p?.response || null, contactEmail: data.contactEmail,
      ...(a ? { kind: a.key, audience: { ...a, lead: a.lead.replace("{org}", company) }, story } : { kind: "organiser" }) };
    render($("[data-preview]", body), kit.body(v, { preview: true }));
    $("[data-pp-who]", body).textContent = v.contactName ? v.contactName.split(/\s+/)[0] : "they";
  };
  let t = null;
  form.addEventListener("input", () => { clearTimeout(t); t = setTimeout(preview, 150); });
  F.segment.addEventListener("change", () => {
    kindShown();
    // Until staff pick benefits themselves, the kind of events chooses them.
    if (st.custom || !segs[F.segment.value]) return preview();
    $$("[data-bens] input", body).forEach((x) => { x.checked = segs[F.segment.value].benefits.includes(x.value); });
    preview();
  });
  $("[data-bens]", body).addEventListener("change", () => { st.custom = true; });
  kindShown();
  preview();

  const payload = () => ({ company: F.company.value, contactName: F.contactName.value, email: F.email.value, segment: F.segment.value, benefits: auds[F.segment.value] ? [] : picked(), message: F.message.value, terms: F.terms.value });
  const save = async () => {
    if (p) { const r = await put(`${BASE}/${p.id}`, payload()); return r.proposal; }
    const r = await post(BASE, payload());
    return r.proposal;
  };
  const errorOut = (err) => {
    const f = err.details && typeof err.details === "object" ? Object.entries(err.details)[0] : null;
    toast(f ? `${{ company: "Company", contactName: "Contact person", email: "Their email", segment: "Who it is for", benefits: "What to show them", message: "Note", terms: "Terms" }[f[0]] || f[0]}: ${f[1]}` : err.message, "bad");
  };
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    try { const saved = await save(); toast("Saved."); if (!p) location.hash = `#/proposals/${saved.id}`; else { p = saved; } }
    catch (err) { errorOut(err); }
  });
  $("[data-send]", body)?.addEventListener("click", async (e) => {
    const name = F.contactName.value.trim() || "them", email = F.email.value.trim();
    if (!(await confirmDialog(p?.sendCount ? "Send the proposal again?" : "Send the proposal?", `${name} at ${email} gets an email with a private link to this proposal.`, { confirm: p?.sendCount ? "Send again" : "Send" }))) return;
    e.target.disabled = true;
    try {
      const saved = await save();
      await post(`${BASE}/${saved.id}/send`, {});
      toast(`Sent to ${email}.`);
      if (location.hash === `#/proposals/${saved.id}`) await proposalsPageAgain(saved.id); else location.hash = `#/proposals/${saved.id}`;
    } catch (err) { e.target.disabled = false; errorOut(err); }
  });
  $("[data-delete]", body)?.addEventListener("click", async () => {
    if (!(await confirmDialog("Delete this draft?", "It has not been sent, so nobody else has seen it.", { confirm: "Delete", danger: true }))) return;
    try { await del(`${BASE}/${p.id}`); toast("Draft deleted."); location.hash = "#/proposals"; } catch (err) { toast(err.message, "bad"); }
  });
  $$("[data-status]", body).forEach((b) => b.addEventListener("click", async () => {
    const s = b.dataset.status;
    if (s === "closed" && !(await confirmDialog("Close this proposal?", "Its private link stops working. The record stays here.", { confirm: "Close it" }))) return;
    try { await post(`${BASE}/${p.id}/status`, { status: s }); toast(s === "won" ? "Marked as signed up." : "Proposal closed."); await proposalsPageAgain(p.id); } catch (err) { toast(err.message, "bad"); }
  }));
  async function proposalsPageAgain(id) {
    const fresh = (await get(`${BASE}/${encodeURIComponent(id)}`)).proposal;
    await editor(body, data, fresh);
  }
}
