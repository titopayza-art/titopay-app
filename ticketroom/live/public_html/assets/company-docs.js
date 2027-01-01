// Company documents (Admin portal, #/documents): TicketRoom's own business profile, a pitch
// deck, proposals for partners, funders, sponsors and venues, and a guide to how TicketRoom
// works. Each one prints on its own paper (A4, or 16:9 slides for the deck) and saves as a PDF
// from the print dialog. The wording staff write once is saved in Site settings (documents);
// the numbers, what TicketRoom does and the fees come from the live system
// (GET /api/admin/documents), so a document never claims more than the records show.
import { html, raw, render, $, $$, get, put, toast, spinner, svgIcon } from "/assets/core.js";

const KINDS = [
  ["profile", "Business profile", "Two A4 pages about TicketRoom for partners, sponsors and the press."],
  ["deck", "Pitch deck", "Slides for a meeting or a funder: the problem, what TicketRoom does, how it makes money and the ask."],
  ["proposal", "Proposals", "A two-page letter for a partner, funder, sponsor or venue, addressed to them."],
  ["how", "How TicketRoom works", "A plain guide to TicketRoom for buyers, organisers, staff and new partners."],
];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const paras = (t) => String(t || "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
const lines = (t) => String(t || "").split("\n").map((x) => x.trim()).filter(Boolean);
const rand = (c) => `R${(c / 100).toLocaleString("en-ZA", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const pct = (bps) => `${(bps / 100).toLocaleString("en-ZA", { maximumFractionDigits: 2 })}%`;
const fill = (t) => `<mark class="doc-fill">[${esc(t)}]</mark>`;
const MARK = `<svg class="cd-mark" viewBox="0 0 64 48" aria-hidden="true"><g transform="rotate(-24 32 24)"><path fill="#F2A93B" d="M10 10h30a3 3 0 0 1 3 3v6a4 4 0 0 0 0 8v6a3 3 0 0 1-3 3H10a3 3 0 0 1-3-3v-6a4 4 0 0 0 0-8v-6a3 3 0 0 1 3-3z" transform="translate(-4 -3)"/></g><g transform="rotate(-14 36 26)"><path fill="#FFFFFF" d="M20 12h32a3 3 0 0 1 3 3v6.5a4.5 4.5 0 0 0 0 9V37a3 3 0 0 1-3 3H20a3 3 0 0 1-3-3v-6.5a4.5 4.5 0 0 0 0-9V15a3 3 0 0 1 3-3z"/><path stroke="#0B1D3F" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="3.2 3.6" d="M44 16v20"/></g></svg>`;
const WORD = `<span class="cd-word">TICKET<b>ROOM</b></span>`;

// Who a proposal is for. Every offer describes something TicketRoom does or would agree with
// that party; nothing promises numbers the records cannot show.
const AUD = {
  partner: { label: "Partner", title: "Partnership proposal",
    lead: (o) => `We would like to explore a partnership between ${o} and TicketRoom.`,
    why: "Organisers use TicketRoom to sell tickets and run their door. Ticket buyers use it to find events and keep their tickets. A partnership reaches both through pages, emails and tools they already use.",
    offerH: "What we offer", offer: ["Access to the organisers and ticket buyers who use TicketRoom, through placements agreed with you.", "Joint marketing on TicketRoom's email, social channels and event pages, within the consent rules of POPIA.", "A technical integration built and tested with your team.", "Regular reporting on what the partnership brings in."],
    askH: "What we ask", ask: ["A pilot with agreed goals, dates and a way to measure it.", "A named contact on your side.", "A joint announcement when the pilot goes live."] },
  funder: { label: "Funder or investor", title: "Funding proposal",
    lead: () => "TicketRoom is looking for funding to grow. This proposal sets out what we do, how we make money and what the funding would be used for.",
    why: "Event organisers need ticketing, a door and payouts they can trust, at a price small events can afford. TicketRoom does all three in one system that runs on ordinary phones.",
    funder: true },
  sponsor: { label: "Sponsor", title: "Sponsorship proposal",
    lead: (o) => `We invite ${o} to work with TicketRoom as a sponsor.`,
    why: "People come to TicketRoom when they plan a night out, a race or a family day out. A sponsor reaches them while they plan, on the pages and emails they already use.",
    offerH: "What we offer", offer: ["Your brand in TicketRoom's advertising spaces on the website, on dates agreed with you.", "A feature in TicketRoom's emails to people who asked to hear about events, within the consent rules of POPIA.", "Presence at selected events run on TicketRoom, agreed with their organisers.", "A short report after the campaign."],
    askH: "What we ask", ask: ["A sponsorship amount or package, agreed together.", "Your logo and brand guidelines.", "A named contact for approvals."] },
  venue: { label: "Venue", title: "A proposal for your venue",
    lead: (o) => `We would like to invite ${o} to run its events on TicketRoom.`,
    why: "A venue runs many events a year. Each one needs tickets that cannot be copied, a quick door, a box office that balances, and a way to reach regulars again.",
    offerH: "What TicketRoom does for you", benefits: ["boxoffice", "door", "page", "team", "insight", "payouts"],
    askH: "Next steps", ask: ["Send us your upcoming events and we will set them up with you.", "Tell us who will scan tickets and run the box office, so they get their own sign-ins.", "A short call to agree how you would like to be paid."] },
};

export async function companyDocs(main, { head, kind = "profile" }) {
  if (!KINDS.some(([k]) => k === kind)) kind = "profile";
  render(main, html`${head("Company documents", "TicketRoom's business profile, pitch deck, proposals and a guide to how it works. Numbers come from live records. Print any of them, or save them as a PDF.")}<div id="cd-body">${spinner()}</div>`);
  let data;
  try { data = await get("/api/admin/documents"); } catch (err) { render($("#cd-body", main), html`<p class="callout bad">${err.message}</p>`); return; }
  const d = { ...data.documents };
  const co = data.company, f = data.fees;
  const brand = co.companyLine ? `TicketRoom (${co.companyLine})` : "TicketRoom";
  const host = String(co.website || "ticketroom.co.za").replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");
  const site = host.toLowerCase() === "ticketroom.co.za" ? "www.TicketRoom.co.za" : `www.${host}`;
  const asOf = new Date(`${data.asOf}T12:00:00Z`).toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const today = new Date().toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric" });
  const B = Object.fromEntries(data.benefits.map((b) => [b.key, b]));
  const NUMS = [["events", "Events listed"], ["tickets", "Tickets issued"], ["organisers", "Organisers"], ["cities", "Cities"], ["scans", "Tickets scanned at the door"]]
    .map(([k, l]) => [k, l, Number(data.numbers[k] || 0)]).filter(([, , v]) => v > 0);
  const P = { audience: "partner", org: "", person: "", note: "", date: today };

  // ---- shared wording ------------------------------------------------------------------
  const contact = () => [["Contact", [d.contactName, d.contactRole].filter((x) => String(x).trim()).join(", ")], ["Email", d.contactEmail || co.email], ["Phone", d.contactPhone || co.phone], ["Website", site]].filter(([, v]) => String(v || "").trim());
  const team = () => lines(d.team).slice(0, 6).map((l) => { const i = l.indexOf(","); return i > 0 ? [l.slice(0, i).trim(), l.slice(i + 1).trim()] : [l, ""]; });
  const feeText = () => {
    const booking = f.percentBps ? `${rand(f.online)} plus ${pct(f.percentBps)}` : rand(f.online);
    const commission = `${pct(f.commissionBps)}${f.commissionFixed ? ` plus ${rand(f.commissionFixed)}` : ""}`;
    return d.showFees
      ? { buyer: `Buyers pay a booking fee of ${booking} per ticket online and ${rand(f.boxOffice)} at the box office, or the organiser covers it.`, organiser: `Organisers pay a commission of ${commission} on each paid ticket.` }
      : { buyer: "Buyers pay a booking fee on each paid ticket, or the organiser covers it.", organiser: "Organisers pay a commission on paid tickets only." };
  };
  const foot = (label) => `<footer class="cd-foot"><span>${esc(co.entityName)}${co.showRegistration && co.registrationNumber ? `  ·  Reg. no. ${esc(co.registrationNumber)}` : ""}  ·  ${esc(site)}</span><span>${esc(label)}</span></footer>`;
  const run = (label) => `<div class="cd-run"><span class="cd-run-b">${MARK}${WORD}${co.companyLine ? `<i>${esc(co.companyLine)}</i>` : ""}</span><span>${esc(label)}</span></div>`;
  const nums = (cls = "cd-nums") => NUMS.length ? `<section class="${cls}" style="--n:${NUMS.length}">${NUMS.map(([, l, v]) => `<div><b>${v.toLocaleString("en-ZA")}</b><span>${esc(l)}</span></div>`).join("")}</section><p class="cd-src">From TicketRoom's records on ${esc(asOf)}. Test events are not counted.</p>` : "";
  const cover = (kicker, title, tag, small = false) => `<header class="cd-cover${small ? " small" : ""}"><div class="cd-cover-in"><div class="cd-brand">${MARK}${WORD}</div>${co.companyLine ? `<p class="cd-line">${esc(co.companyLine)}</p>` : ""}
    <p class="cd-kick">${esc(kicker)}</p><h1 class="cd-title">${esc(title)}</h1>${tag ? `<p class="cd-tag">${esc(tag)}</p>` : ""}</div></header>`;
  const items = (keys) => `<div class="cd-items">${keys.map((k) => B[k]).filter(Boolean).map((b) => `<div><strong>${esc(b.title)}</strong><p>${esc(b.text)}</p></div>`).join("")}</div>`;
  const people = () => team().length ? `<section><h2 class="cd-h">Team</h2><div class="cd-team">${team().map(([n, r]) => `<div><span class="cd-init">${esc(n.split(/\s+/).map((w) => w.charAt(0)).slice(0, 2).join("").toUpperCase())}</span><div><strong>${esc(n)}</strong>${r ? `<span>${esc(r)}</span>` : ""}</div></div>`).join("")}</div></section>` : "";
  const reach = () => `<dl class="cd-reach">${contact().map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>`;

  // ---- the documents -------------------------------------------------------------------
  const DOCS = {
    profile: () => {
      const fee = feeText();
      return `<article class="doc-sheet cd-sheet" data-sheet>${cover("Company profile", "TicketRoom", "Tickets, the door and payouts for South African events.")}
        <div class="cd-body"><section class="cd-fit"><h2 class="cd-h">About us</h2>${paras(d.about) || `<p>${fill("A few sentences about TicketRoom")}</p>`}${d.mission ? `<p class="cd-mission">${esc(d.mission)}</p>` : ""}</section>
          ${nums()}
          <section><h2 class="cd-h">What we do</h2>${items(["tickets", "door", "boxoffice", "payouts"])}</section></div>${foot("Page 1 of 2")}</article>
      <article class="doc-sheet cd-sheet" data-sheet><div class="cd-body">${run("Company profile")}
          <section><h2 class="cd-h">How it works</h2><div class="cd-cols">
            <div><strong>Ticket buyers</strong><p>Find an event, pay in a few taps and keep the tickets on their phones. Each ticket has its own QR code and gets in once.</p></div>
            <div><strong>Organisers</strong><p>Create the event and ticket types, sell online and at the box office, and scan at the door with their own phones, even offline.</p></div>
            <div><strong>Money</strong><p>${esc(fee.buyer)} ${esc(fee.organiser)} Free events cost nothing. Organisers are paid to their verified bank account after the event.</p></div></div></section>
          <section><h2 class="cd-h">Why TicketRoom</h2>${items(["safety", "refunds", "insight", "local"])}</section>
          ${people()}
          <section><h2 class="cd-h">Get in touch</h2>${reach()}</section></div>${foot("Page 2 of 2")}</article>`;
    },
    deck: () => {
      const fee = feeText();
      const slides = [];
      const slide = (body, cls = "") => slides.push([body, cls]);
      slide(`<div class="dk-cover">${MARK}<div><div class="dk-word">${WORD}</div>${co.companyLine ? `<p class="dk-line">${esc(co.companyLine)}</p>` : ""}<h1>Ticketing, the door and payouts for South African events</h1><p class="dk-date">${esc(today)}</p></div></div>`, "dk-dark");
      slide(`<p class="dk-kick">The problem</p><h2>What organisers deal with today</h2><ul class="dk-list">
        <li>Screenshots and paper tickets are easy to copy, so the wrong people get in.</li><li>Cash at the door and at the stalls is slow, risky and hard to balance.</li>
        <li>Organisers wait for their money and cannot see sales as they happen.</li><li>Small events need professional tools but cannot pay big-company prices.</li></ul>`);
      slide(`<p class="dk-kick">What TicketRoom does</p><h2>From the first ticket to the payout</h2><div class="dk-tiles">${["tickets", "page", "door", "boxoffice", "cashless", "payouts"].map((k) => B[k]).filter(Boolean).map((b) => `<div><strong>${esc(b.title)}</strong><p>${esc(b.text)}</p></div>`).join("")}</div>`);
      slide(`<p class="dk-kick">How it works</p><h2>For ticket buyers and organisers</h2><div class="dk-two">
        <div><h3>Ticket buyers</h3><ol><li>Find an event, or one near them</li><li>Pay by card in a few taps</li><li>Get the tickets by email and in My tickets</li><li>Show the QR code at the door</li></ol></div>
        <div><h3>Organisers</h3><ol><li>Sign up and complete verification</li><li>Create the event and ticket types</li><li>Sell online and at the box office</li><li>Scan with any phone, then get paid</li></ol></div></div>`);
      slide(`<p class="dk-kick">Business model</p><h2>How TicketRoom makes money</h2><div class="dk-tiles three">
        <div><strong>Booking fees</strong><p>${esc(fee.buyer)}</p></div><div><strong>Commission</strong><p>${esc(fee.organiser)} Free events cost nothing.</p></div>
        <div><strong>Promotion and advertising</strong><p>Organisers can pay to promote their events, and businesses can advertise on TicketRoom.</p></div></div>`);
      if (NUMS.length) slide(`<p class="dk-kick">Where we are</p><h2>On TicketRoom so far</h2>${nums("dk-nums")}`);
      slide(`<p class="dk-kick">Trust</p><h2>Safety and trust</h2><div class="dk-tiles">${["safety", "refunds", "door", "promote"].map((k) => B[k]).filter(Boolean).map((b) => `<div><strong>${esc(b.title)}</strong><p>${esc(b.text)}</p></div>`).join("")}
        <div><strong>Verified organisers</strong><p>Organisers complete verification, including a bank confirmation, before any payout.</p></div>${B.local ? `<div><strong>${esc(B.local.title)}</strong><p>${esc(B.local.text)}</p></div>` : ""}</div>`);
      if (team().length) slide(`<p class="dk-kick">Team</p><h2>The people behind TicketRoom</h2><div class="cd-team dk-team">${team().map(([n, r]) => `<div><span class="cd-init">${esc(n.split(/\s+/).map((w) => w.charAt(0)).slice(0, 2).join("").toUpperCase())}</span><div><strong>${esc(n)}</strong>${r ? `<span>${esc(r)}</span>` : ""}</div></div>`).join("")}</div>`);
      if (d.askAmount) slide(`<p class="dk-kick">The ask</p><div class="dk-ask"><div><span>We are raising</span><b>${esc(d.askAmount)}</b></div>${lines(d.askUse).length ? `<div><h3>What it is for</h3><ul class="dk-list">${lines(d.askUse).map((l) => `<li>${esc(l)}</li>`).join("")}</ul></div>` : ""}</div>`);
      slide(`<div class="dk-end">${MARK}<h2>Let's talk</h2>${reach()}</div>`, "dk-dark");
      return slides.map(([body, cls], i) => `<article class="doc-sheet dk-slide ${cls}" data-sheet><div class="dk-in">${body}</div><footer class="dk-foot"><span>${esc(brand)}</span><span>${i + 1} / ${slides.length}</span></footer></article>`).join("");
    },
    proposal: () => {
      const a = AUD[P.audience], org = P.org.trim() || "your organisation", fee = feeText();
      const to = [P.person.trim(), P.org.trim()].filter(Boolean);
      const sign = [d.contactName, d.contactRole].filter((x) => String(x).trim());
      const offer = a.funder ? (lines(d.askUse).length ? `<ul class="cd-list">${lines(d.askUse).map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : `<p>${fill("What the funding is for, one line each, under Company wording")}</p>`)
        : a.benefits ? items(a.benefits) : `<ul class="cd-list">${a.offer.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`;
      return `<article class="doc-sheet cd-sheet" data-sheet><div class="cd-body">
          <div class="cd-lh"><span class="cd-run-b">${MARK}${WORD}</span>${co.companyLine ? `<span class="cd-lh-line">${esc(co.companyLine)}</span>` : ""}</div>
          <div class="cd-meta"><div>${to.length ? to.map((x) => `<strong>${esc(x)}</strong>`).join("<br>") : fill("Who it is for")}</div><div>${esc(P.date)}</div></div>
          <h1 class="cd-ptitle">${esc(a.title)}</h1>
          <section class="cd-fit"><p class="cd-lead">${esc(a.lead(org))}</p><p>${esc(a.why)}</p>${P.note.trim() ? paras(P.note) : ""}</section>
          <section><h2 class="cd-h">About TicketRoom</h2>${paras(d.about)}</section>
          ${nums()}
          <section><h2 class="cd-h">${a.benefits ? "Built for trust" : "What TicketRoom does"}</h2>${items(a.benefits ? ["safety", "refunds", "cashless", "promote"] : ["tickets", "door", "boxoffice", "payouts"])}</section></div>${foot("Page 1 of 2")}</article>
      <article class="doc-sheet cd-sheet" data-sheet><div class="cd-body">${run(a.title)}
          ${a.funder ? `<section><h2 class="cd-h">How TicketRoom makes money</h2><ul class="cd-list"><li>${esc(fee.buyer)}</li><li>${esc(fee.organiser)} Free events cost nothing.</li><li>Organisers can pay to promote their events, and businesses can advertise on TicketRoom.</li></ul></section>
            <section><h2 class="cd-h">The ask</h2>${d.askAmount ? `<p class="cd-ask">${esc(d.askAmount)}</p>` : `<p>${fill("The amount, under Company wording")}</p>`}</section>
            <section><h2 class="cd-h">What the funding is for</h2>${offer}</section>`
            : `<section><h2 class="cd-h">${esc(a.offerH)}</h2>${offer}</section><section><h2 class="cd-h">${esc(a.askH)}</h2><ul class="cd-list">${a.ask.map((l) => `<li>${esc(l)}</li>`).join("")}</ul></section>`}
          ${a.funder ? people() : ""}
          <section><h2 class="cd-h">Next steps</h2><p>${a.funder ? "We would welcome a meeting to take you through the platform and answer your questions. We can share more detail under a confidentiality agreement." : "If this sounds useful, we would like to set up a short call. Reply to this letter or use the details below."}</p>${reach()}</section>
          <div class="cd-sign"><p>Kind regards</p><strong>${sign.length ? esc(sign[0]) : fill("Your name, under Company wording")}</strong>${sign[1] ? `<span>${esc(sign[1])}</span>` : ""}<span>${esc(brand)}</span></div></div>${foot("Page 2 of 2")}</article>`;
    },
    how: () => {
      const fee = feeText();
      const steps = (list) => `<ol class="cd-steps">${list.map(([t, x]) => `<li><strong>${esc(t)}</strong><p>${esc(x)}</p></li>`).join("")}</ol>`;
      return `<article class="doc-sheet cd-sheet" data-sheet>${cover("A guide", "How TicketRoom works", "For ticket buyers, organisers and the teams who run the door.", true)}
        <div class="cd-body"><section class="cd-fit">${paras(d.about)}</section>
          <section><h2 class="cd-h">For ticket buyers</h2>${steps([
            ["Find an event", "Browse by category and date, search, or see what is near you. Private events open only from their own link."],
            ["Book and pay", "Pick tickets and any extras the organiser offers, and pay by card. Free events need no payment."],
            ["Get the tickets", "Tickets arrive by email and stay in My tickets, each with its own QR code. They open even with a weak signal."],
            ["At the door", "Staff scan the QR code. Each ticket gets in once."],
            ["If plans change", "Transfer a ticket to a friend (the old QR code stops working), resell it at face value when an event sells out, or ask for a refund under the organiser's refund policy."]])}</section></div>${foot("Page 1 of 2")}</article>
      <article class="doc-sheet cd-sheet" data-sheet><div class="cd-body">${run("How TicketRoom works")}
          <section><h2 class="cd-h">For organisers</h2>${steps([
            ["Sign up and verify", "Create an organiser account and complete verification. Paid events and payouts need their verification steps done first."],
            ["Create the event", "Add the details, poster and ticket types: free or paid, early bird, tables, group combos, extras and promo codes."],
            ["Sell", "Share the event link and QR code. Sell at the door with the box office, by card or cash, with a cash-up after each shift."],
            ["Run the door", "Scanners use their own phones, even offline. Each ticket gets in once and the count updates live."],
            ["Get paid", "Watch sales live. After the event the money is paid to the organiser's verified bank account."]])}</section>
          <section><h2 class="cd-h">Money</h2><ul class="cd-list"><li>${esc(fee.buyer)}</li><li>${esc(fee.organiser)} Free events cost nothing.</li><li>Refunds need two approvals and leave a full audit trail.</li></ul></section>
          <section><h2 class="cd-h">Questions</h2>${reach()}</section></div>${foot("Page 2 of 2")}</article>`;
    },
  };

  // ---- the page --------------------------------------------------------------------------
  const meta = KINDS.find(([k]) => k === kind);
  render($("#cd-body", main), html`<div class="doc-print">
    <nav class="cd-tabs no-print" aria-label="Documents">${KINDS.map(([k, l]) => html`<a href="#/documents/${k}" aria-current="${k === kind ? "page" : "false"}">${l}</a>`)}</nav>
    <div class="row between no-print cd-bar"><p class="muted mb-0">${meta[2]}</p><button type="button" class="btn btn-primary" data-print>${svgIcon("download", 16)} Print or save as PDF</button></div>
    <div class="doc-grid">
      <div class="doc-form no-print">
        ${kind === "proposal" ? html`<form class="card stack" data-prop autocomplete="off"><h2 class="ps-h">Who it is for</h2>
          <div class="field"><label for="cd-au">Proposal for</label><select id="cd-au" name="audience">${Object.entries(AUD).map(([k, a]) => html`<option value="${k}" ${raw(k === P.audience ? "selected" : "")}>${a.label}</option>`)}</select></div>
          <div class="field"><label for="cd-org">Organisation</label><input id="cd-org" name="org" maxlength="100" placeholder="Their company or fund"></div>
          <div class="field"><label for="cd-per">Person <span class="muted">(optional)</span></label><input id="cd-per" name="person" maxlength="100" placeholder="Ms Naledi Mokoena, Head of Partnerships"></div>
          <div class="field"><label for="cd-nt">A personal note <span class="muted">(optional)</span></label><textarea id="cd-nt" name="note" rows="3" maxlength="600" placeholder="Why you are writing to them in particular."></textarea></div>
          <div class="field"><label for="cd-dt">Date</label><input id="cd-dt" name="date" maxlength="40" value="${P.date}"></div>
          <p class="small muted mb-0">These are not saved. Fill them in, then print or save as a PDF.</p></form>` : ""}
        <form class="card stack" data-words autocomplete="off"><h2 class="ps-h">Company wording</h2>
          <p class="small muted mb-0">Saved for every document. ${co.companyLine ? html`The company line <strong>${co.companyLine}</strong> comes from` : "A company line (for example A TitoPay Company) can be added in"} <a href="#/site">Site settings, Legal details</a>.</p>
          <div class="field"><label for="cd-ab">About TicketRoom</label><textarea id="cd-ab" name="about" rows="5" maxlength="900" required>${d.about}</textarea></div>
          ${kind === "profile" ? html`<div class="field"><label for="cd-mi">Mission <span class="muted">(optional)</span></label><textarea id="cd-mi" name="mission" rows="2" maxlength="300">${d.mission}</textarea></div>` : ""}
          ${kind !== "how" ? html`<div class="field"><label for="cd-tm">Team <span class="muted">(name, role: one per line)</span></label><textarea id="cd-tm" name="team" rows="3" maxlength="600" placeholder="Full name, Founder">${d.team}</textarea></div>` : ""}
          ${kind === "deck" || kind === "proposal" ? html`<div class="field"><label for="cd-am">The ask <span class="muted">(for funders, optional)</span></label><input id="cd-am" name="askAmount" maxlength="60" placeholder="R2.5 million" value="${d.askAmount}"></div>
            <div class="field"><label for="cd-us">What the funding is for <span class="muted">(one per line)</span></label><textarea id="cd-us" name="askUse" rows="3" maxlength="600">${d.askUse}</textarea></div>` : ""}
          <div class="grid-2"><div class="field"><label for="cd-cn">Contact name</label><input id="cd-cn" name="contactName" maxlength="80" value="${d.contactName}"></div>
            <div class="field"><label for="cd-cr">Role</label><input id="cd-cr" name="contactRole" maxlength="80" placeholder="Founder" value="${d.contactRole}"></div>
            <div class="field"><label for="cd-ce">Email</label><input id="cd-ce" name="contactEmail" type="email" maxlength="120" placeholder="${co.email}" value="${d.contactEmail}"></div>
            <div class="field"><label for="cd-cp">Phone</label><input id="cd-cp" name="contactPhone" maxlength="40" placeholder="${co.phone || ""}" value="${d.contactPhone}"></div></div>
          <label class="check"><input type="checkbox" name="showFees" ${raw(d.showFees ? "checked" : "")}><span>Show our fee amounts <span class="muted">(off: the documents say how fees work without the numbers)</span></span></label>
          <div class="row"><button class="btn btn-dark" data-save>Save wording</button></div></form>
      </div>
      <div class="doc-col"><p class="doc-hint callout warn small" data-fit hidden></p><div class="doc-paper${kind === "deck" ? " cd-deck" : ""}" data-paper aria-label="Document preview"></div></div>
    </div></div>`);

  const paper = $("[data-paper]", main), hint = $("[data-fit]", main);
  const paint = () => {
    paper.innerHTML = DOCS[kind]();
    const over = $$("[data-sheet]", paper).map((el, i) => (el.scrollHeight > el.clientHeight + 2 || $$(".cd-body, .dk-in", el).some((x) => x.scrollHeight > x.clientHeight + 2) ? i + 1 : 0)).filter(Boolean);
    hint.hidden = !over.length;
    hint.textContent = over.length ? `Some text does not fit on ${kind === "deck" ? "slide" : "page"} ${over.join(" and ")}. Shorten the wording.` : "";
  };
  paint();
  const words = $("[data-words]", main);
  words.addEventListener("input", (e) => { const t = e.target; if (!t.name) return; d[t.name] = t.type === "checkbox" ? t.checked : t.value; paint(); });
  words.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("[data-save]", words); btn.disabled = true;
    try { Object.assign(d, (await put("/api/admin/settings/documents", d)).value); toast("Wording saved.", "good"); }
    catch (err) { toast(err.message, "bad"); }
    finally { btn.disabled = false; }
  });
  $("[data-prop]", main)?.addEventListener("input", (e) => { const t = e.target; if (t.name in P) { P[t.name] = t.value; paint(); } });
  $("[data-print]", main).addEventListener("click", () => window.print());
}
