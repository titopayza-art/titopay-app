// A proposal from TicketRoom to one company (Admin portal, Proposals): the
// page the company opens from its email (/proposal?r=…&k=…) and the same
// layout in the admin preview. The page hands in its own core.js helpers
// (proposalKit(core)), so this file never imports core.js itself and both
// portals keep their own copy of it.
const PATHS = {
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5"/>',
  ticket: '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2M13 11v2M13 17v2"/>',
  layout: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18M9 21V9"/>',
  scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 12h10"/>',
  store: '<path d="M3 9 4.5 4h15L21 9"/><path d="M4 9v11h16V9"/><path d="M3 9h18v1a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0Z"/><path d="M10 20v-5h4v5"/>',
  wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  card: '<rect width="20" height="14" x="2" y="5" rx="2"/><path d="M2 10h20"/>',
  megaphone: '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8M12 17.5v-11"/>',
  chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9M13 17V5M8 17v-3"/>',
  pin: '<path d="M20 10c0 5-5.5 10.2-7.4 11.8a1 1 0 0 1-1.2 0C9.5 20.2 4 15 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  arrow: '<path d="M5 12h14M12 5l7 7-7 7"/>',
  mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
  phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
};
const NUMS = [["events", "Events listed"], ["tickets", "Tickets issued"], ["organisers", "Organisers"], ["cities", "Cities"], ["scans", "Tickets scanned at the door"]];
const rand = (c) => `R${(c / 100).toLocaleString("en-ZA", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const pct = (bps) => `${(bps / 100).toLocaleString("en-ZA", { maximumFractionDigits: 2 })}%`;

export function proposalKit(k) {
  const { html, raw, render, $, get, post, toast, fmtDate } = k;
  const ico = (n, s = 20) => raw(`<svg class="ico" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[n] || ""}</svg>`);
  const paras = (t) => String(t || "").split(/\n{2,}/).map((x) => x.trim()).filter(Boolean).map((x) => html`<p>${x}</p>`);
  const DONE = {
    interested: "Thank you. We will be in touch at the email address this proposal was sent to.",
    not_now: "Thanks for letting us know. This page stays here if you change your mind.",
    stop: "Done. We will not email you about TicketRoom proposals again.",
  };

  // The answer card, the same for every kind of proposal.
  function answerCard(p, { preview, optout, ask, placeholder }) {
    const answered = p.response && DONE[p.response];
    return html`<div class="card prop-answer" id="answer" data-answer>
          ${answered ? html`<h2 class="h3">${p.response === "interested" ? "You said you are interested" : p.response === "stop" ? "No more emails about this" : "You said not now"}</h2><p class="mb-0">${DONE[p.response]}</p>`
            : optout ? html`<h2 class="h3">Stop emails about this?</h2><p>We will not email you about TicketRoom proposals again. You can still open this page.</p>
              <div class="row"><button class="btn btn-primary" type="button" data-answer-btn="stop" ${raw(preview ? "disabled" : "")}>Yes, stop these emails</button><a class="btn btn-ghost" href="#answer" data-cancel-optout>Keep me on the list</a></div>`
            : html`<h2 class="h3">What next?</h2><p>${ask}</p>
              <div class="field"><label for="prop-note">Anything we should know? <span class="muted">(optional)</span></label><textarea id="prop-note" rows="3" maxlength="1000" placeholder="${placeholder}" ${raw(preview ? "disabled" : "")}></textarea></div>
              <div class="row"><button class="btn btn-primary" type="button" data-answer-btn="interested" ${raw(preview ? "disabled" : "")}>${ico("check", 16)}I'm interested</button><button class="btn btn-ghost" type="button" data-answer-btn="not_now" ${raw(preview ? "disabled" : "")}>Not now</button></div>
              <p class="small muted mb-0">Not the right person, or not interested? <button type="button" class="btn-link small" data-answer-btn="stop" ${raw(preview ? "disabled" : "")}>Stop emails about this</button></p>`}
          ${preview ? html`<p class="small muted mb-0 mt">Preview: these buttons work on the company's page.</p>` : ""}
        </div>`;
  }

  // A partner, funder or sponsor: about TicketRoom from Company documents, live numbers,
  // then what is offered and asked (for a funder, how TicketRoom makes money and the ask).
  function audienceBody(p, { preview = false, optout = false } = {}) {
    const a = p.audience, s = p.story || {}, c = s.contact || {};
    const first = String(p.contactName || "").trim().split(/\s+/)[0] || "there";
    const nums = NUMS.map(([k, l]) => [l, Number((s.numbers || {})[k] || 0)]).filter(([, v]) => v > 0);
    const f = s.fees;
    const money = f ? [`Buyers pay a booking fee of ${f.percentBps ? `${rand(f.online)} plus ${pct(f.percentBps)}` : rand(f.online)} per ticket online and ${rand(f.boxOffice)} at the box office, or the organiser covers it.`,
        `Organisers pay a commission of ${pct(f.commissionBps)}${f.commissionFixed ? ` plus ${rand(f.commissionFixed)}` : ""} on each paid ticket. Free events cost nothing.`]
      : ["Buyers pay a booking fee on each paid ticket, or the organiser covers it.", "Organisers pay a commission on paid tickets only. Free events cost nothing."];
    const team = (s.team || []).map((l) => { const i = l.indexOf(","); return i > 0 ? [l.slice(0, i).trim(), l.slice(i + 1).trim()] : [l, ""]; });
    const list = (items) => html`<ul class="prop-ticks">${items.map((x) => html`<li>${ico("check", 16)}<span>${x}</span></li>`)}</ul>`;
    const hasAsk = a.funder && (s.askAmount || (s.askUse || []).length);
    const site = String(c.website || "").replace(/^https?:\/\//, "").replace(/\/+$/, "");
    const subject = encodeURIComponent(`${a.title} for ${p.company} (${p.ref})`);
    return html`<section class="hero prop-hero"><div class="wrap"><span class="cat-label">${a.title} for ${p.company}</span>
        <h1>${p.company} and <b>TicketRoom</b></h1><p class="lead">${a.lead}</p>
        <p class="prop-meta small">Prepared by TicketRoom${s.companyLine ? html` (${s.companyLine})` : ""}${p.sentAt ? html` · ${fmtDate(p.sentAt)}` : ""} · Ref ${p.ref}</p></div></section>
      <section class="section"><div class="wrap stack-lg prop">
        ${p.message ? html`<div class="card prop-note"><h2 class="h3">Hi ${first}</h2>${paras(p.message)}<p class="mb-0 prop-sign">TicketRoom</p></div>` : ""}
        <div class="prop-about"><h2>About TicketRoom</h2>${paras(s.about)}<p>${a.why}</p>${s.mission ? html`<p class="prop-mission">${s.mission}</p>` : ""}</div>
        ${nums.length ? html`<div><div class="prop-nums">${nums.map(([l, v]) => html`<div class="card flat"><b>${v.toLocaleString("en-ZA")}</b><span>${l}</span></div>`)}</div>
          <p class="small muted mb-0 prop-src" data-nums-src>From TicketRoom's records${s.asOf ? html` on ${fmtDate(`${s.asOf}T12:00:00Z`)}` : ""}. Test events are not counted.</p></div>` : ""}
        <div><h2>What TicketRoom does</h2>
          <div class="prop-grid">${a.does.map((b) => html`<div class="card flat prop-benefit" data-benefit="${b.key}"><span class="prop-ico">${ico(b.icon, 22)}</span><h3>${b.title}</h3><p class="muted mb-0">${b.text}</p></div>`)}</div></div>
        ${a.funder ? html`<div class="${hasAsk ? "grid-2 prop-two" : ""}">
            <div class="card flat"><h2 class="h3">How TicketRoom makes money</h2>${list([...money, "Organisers can pay to promote their events, and businesses can advertise on TicketRoom."])}</div>
            ${hasAsk ? html`<div class="card flat prop-ask" data-ask><h2 class="h3">The ask</h2>${s.askAmount ? html`<p class="prop-ask-amount">${s.askAmount}</p>` : ""}
              ${(s.askUse || []).length ? html`<h3 class="prop-sub">What the funding is for</h3>${list(s.askUse)}` : ""}</div>` : ""}</div>`
          : html`<div class="grid-2 prop-two"><div class="card flat"><h2 class="h3">${a.offerH}</h2>${list(a.offer)}</div><div class="card flat"><h2 class="h3">${a.askH}</h2>${list(a.ask)}</div></div>`}
        ${p.terms ? html`<div class="card flat prop-terms"><strong>Agreed with ${p.company}</strong>${paras(p.terms)}</div>` : ""}
        ${team.length ? html`<div><h2>The people behind TicketRoom</h2><div class="prop-team">${team.map(([n, r]) => html`<div class="card flat"><span class="prop-init" aria-hidden="true">${n.split(/\s+/).map((w) => w.charAt(0)).slice(0, 2).join("").toUpperCase()}</span><span><strong>${n}</strong>${r ? html`<span class="small muted">${r}</span>` : ""}</span></div>`)}</div></div>` : ""}
        ${answerCard(p, { preview, optout, ask: `Tell us if this interests ${p.company}. If it does, we will set up a time to talk.`, placeholder: "For example the best person to speak to, or a good time to call" })}
        <div class="prop-cta card flat"><div><h2 class="h3 mb-0">Talk to us</h2><p class="muted mb-0">${[c.name, c.role].filter(Boolean).join(", ") || "The TicketRoom team"}${site ? html` · ${site}` : ""}</p></div>
          <div class="row">${c.email ? html`<a class="btn btn-primary" href="mailto:${c.email}?subject=${subject}">${ico("mail", 16)}Email us</a>` : ""}${c.phone ? html`<a class="btn btn-ghost" href="tel:${String(c.phone).replace(/[^\d+]/g, "")}">${ico("phone", 16)}${c.phone}</a>` : ""}</div></div>
      </div></section>`;
  }

  // The proposal itself. In the admin preview the answer buttons are shown but do nothing.
  function body(p, { preview = false, optout = false } = {}) {
    if (p.kind && p.kind !== "organiser" && p.audience) return audienceBody(p, { preview, optout });
    const first = String(p.contactName || "").trim().split(/\s+/)[0] || "there";
    return html`<section class="hero prop-hero"><div class="wrap"><span class="cat-label">Proposal for ${p.company}</span>
        <h1>${p.company} on <b>TicketRoom</b></h1><p class="lead">${p.intro}</p>
        <p class="prop-meta small">Prepared by TicketRoom${p.sentAt ? html` · ${fmtDate(p.sentAt)}` : ""} · Ref ${p.ref}</p></div></section>
      <section class="section"><div class="wrap stack-lg prop">
        ${p.message ? html`<div class="card prop-note"><h2 class="h3">Hi ${first}</h2>${paras(p.message)}<p class="mb-0 prop-sign">TicketRoom</p></div>` : ""}
        <div><h2>What TicketRoom does for ${p.segmentLabel.toLowerCase()}</h2>
          <div class="prop-grid">${p.benefits.map((b) => html`<div class="card flat prop-benefit" data-benefit="${b.key}"><span class="prop-ico">${ico(b.icon, 22)}</span><h3>${b.title}</h3><p class="muted mb-0">${b.text}</p></div>`)}</div></div>
        <div class="grid-2 prop-two">
          <div class="card flat"><h2 class="h3">How it works</h2><ol class="prop-steps">
            <li><strong>Create your organiser account.</strong> Sign up and add your organisation. We verify your details once, so payouts go to your verified bank account.</li>
            <li><strong>Set up your event.</strong> Add the poster, times, venue and tickets, then preview the page before it goes live.</li>
            <li><strong>Sell, scan and get paid.</strong> Share the link, scan people in on your own phones and get paid after the event.</li></ol></div>
          <div class="card flat"><h2 class="h3">How pricing works</h2><ul class="prop-ticks">
            <li>${ico("check", 16)}<span>Free events cost nothing.</span></li>
            <li>${ico("check", 16)}<span>For paid events, a fee per ticket sold. You choose, event by event, whether you or your buyers cover the service fee.</span></li>
            <li>${ico("check", 16)}<span>Your exact rate is shown before you publish. Payouts are released after your event, less approved refunds.</span></li></ul>
            ${p.terms ? html`<div class="prop-terms"><strong>Agreed with ${p.company}</strong>${paras(p.terms)}</div>` : ""}</div>
        </div>
        ${answerCard(p, { preview, optout, ask: `Tell us if TicketRoom suits ${p.company}. If it does, we will help you set up your first event.`, placeholder: "For example your next event, or the best time to call" })}
        <div class="prop-cta card flat"><div><h2 class="h3 mb-0">Ready when you are</h2><p class="muted mb-0">Create your organiser account and set up your first event. We are here if you need a hand.</p></div>
          <div class="row"><a class="btn btn-primary" href="/sell">Create an organiser account ${ico("arrow", 16)}</a><a class="btn btn-ghost" href="mailto:${p.contactEmail}?subject=${encodeURIComponent(`TicketRoom for ${p.company} (${p.ref})`)}">${ico("mail", 16)}Email us</a></div></div>
      </div></section>`;
  }

  // The company's page: loads the proposal and sends the answer.
  async function page(main) {
    const qs = new URLSearchParams(location.search);
    const ref = qs.get("r") || "", key = qs.get("k") || "";
    let optout = qs.get("optout") === "1";
    let p;
    try { p = (await get(`/api/public/proposals/${encodeURIComponent(ref)}?k=${encodeURIComponent(key)}`)).proposal; }
    catch (err) {
      render(main, html`<div class="wrap section"><div class="card pad-lg"><h1>This link has expired</h1><p>${err.message}</p><a class="btn btn-primary" href="/sell">See what TicketRoom does</a></div></div>`);
      return;
    }
    document.title = p.audience ? `${p.audience.title} for ${p.company}` : `${p.company} on TicketRoom`;
    const draw = () => {
      render(main, body(p, { optout }));
      $("[data-cancel-optout]", main)?.addEventListener("click", (e) => { e.preventDefault(); optout = false; draw(); });
      main.querySelectorAll("[data-answer-btn]").forEach((b) => b.addEventListener("click", async () => {
        const answer = b.dataset.answerBtn;
        if (answer === "stop" && !optout) { optout = true; draw(); $("#answer", main)?.scrollIntoView({ block: "center" }); return; }
        b.disabled = true;
        try {
          const r = await post(`/api/public/proposals/${encodeURIComponent(p.ref)}/respond`, { k: key, answer, note: $("#prop-note", main)?.value || "" });
          p = { ...p, response: r.answer, status: r.status }; optout = false; draw();
          $("#answer", main)?.scrollIntoView({ block: "center" });
        } catch (err) { b.disabled = false; toast(err.message, "bad"); }
      }));
    };
    draw();
    if (optout) $("#answer", main)?.scrollIntoView({ block: "center" });
  }

  return { body, page, ico };
}
