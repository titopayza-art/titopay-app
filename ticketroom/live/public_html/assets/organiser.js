// Organiser portal: events, tickets, promo/tracking, analytics, attendees,
// staff, vendors & terminals, refunds, finance & payouts, marketing.
import { refreshButtons, rankList, funnel, svgIcon, html, raw, render, $, $$, get, post, patch, put, del, api, money, moneyExact, plural, categoryLabel, fmtDate, fmtTime, fmtDateTime, toLocalInput, fromLocalInput, header, requireUser, toast, onSubmit, badge, empty, spinner, dialog, confirmDialog, parseRand, router, barChart, paintMeters, me, features, gate, emailLinkPage, wrongAccountPage, accountType, isStaff, qrPanel, ticketPng, authDialog, organiserSignupDialog, TICKET_KINDS, ADDON_KINDS, seatMapHtml, venueSvg, venuePlaced, AGE_GROUPS, ageGroupList, ageGroupText, phoneVerifyDialog, accountDeletionDialog, signOut, siteInfo } from "/assets/core.js?build=2026-10-22-phases";
import { mapsKit } from "/assets/maps.js?build=2026-10-22-phases";
import { posterKit, whenOf, dailyOf } from "/assets/posters.js?build=2026-10-22-phases";
import { documentsKit } from "/assets/documents.js?build=2026-10-22-phases";
import { deskApp } from "/assets/cashdesk.js";
import { boxOfficeApp } from "/assets/boxoffice.js?build=2026-10-22-phases";
import { teamSection, teamActivity } from "/assets/team.js";
import { companyDocs } from "/assets/company-docs.js";
import { safetySteps } from "/assets/safety-steps.js";
// Google Maps venue picker (off until an admin turns it on): see assets/maps.js.
const MAPS = mapsKit({ html, raw, render, $, $$, get, post, put, del, toast, fmtDateTime, toLocalInput, fromLocalInput, siteInfo });

const main = $("#main");
let ORG = null;
let FEATURES = { cashless: true, sms: true };           // current organiser
let ORGS = [];
let QUERIES = 0;                                          // open customer queries passed on by TicketRoom
let VERIF = null;                                         // verification summary (overall status, gates)

const head = (title, sub = "", actions = "", crumbs = "") => html`${crumbs ? html`<div class="crumbs">${crumbs}</div>` : ""}<div class="page-head"><div><h1>${title}</h1>${sub ? html`<p class="muted">${sub}</p>` : ""}</div><div class="row">${actions}</div></div>`;
const can = (...roles) => ORG && (roles.includes(ORG.role) || ORG.role === "admin");
const base = () => `/api/organiser/${ORG.id}`;

function nav() {
  render($("#sidenav"), html`
    ${ORGS.length > 1 ? html`<div class="org-switch"><label class="sr-only" for="orgsel">Organisation</label><select id="orgsel">${ORGS.map((o) => html`<option value="${o.id}" ${raw(o.id === ORG?.id ? "selected" : "")}>${o.name}</option>`)}</select></div>` : ORG ? html`<div class="sect">${ORG.name}</div>` : ""}
    ${ORG?.ref ? html`<div class="org-id">Organiser ID <span class="mono">${ORG.ref}</span></div>` : ""}
    <a href="#/">Dashboard</a><a href="#/events">My events</a><a href="#/verification">Verification${verifTodo() ? html`<span class="count">${verifTodo()}</span>` : ""}</a>${can("owner", "manager") ? html`<a href="#/queries">Customer queries${QUERIES ? html`<span class="count">${QUERIES}</span>` : ""}</a>` : ""}<a href="#/marketing">Marketing</a><a href="#/promote" data-feature="promote">Promote</a><a href="#/posters">Poster templates</a><a href="#/letters">Letter templates</a><a href="#/business-profile">Business profile</a><a href="#/refunds" data-feature="finance">Refunds</a><a href="#/finance" data-feature="finance">Finance & payouts</a><a href="#/team">Team</a><a href="#/settings">Settings</a><a href="#/guide">Organiser guide</a><a href="#/how">How TicketRoom works</a><a href="#/safety">Event safety tips</a>
    <div class="sect">Tools</div><a href="/scan">Gate scanner</a><a href="/pos" data-feature="pos">Vendor POS</a>`);
  $("#orgsel")?.addEventListener("change", (e) => { localStorage.setItem("tr_org", e.target.value); location.hash = "#/"; location.reload(); });
}

function pendingBanner() {
  if (ORG.status === "approved") return "";
  return html`<p class="callout ${ORG.status === "pending" ? "warn" : "bad"}"><strong>${ORG.status === "pending" ? "Your organiser account is being reviewed." : `Your organiser account is ${ORG.status}.`}</strong> ${ORG.status === "pending" ? "You can build events now; you can submit them for publishing and send marketing once TicketRoom approves your account (usually within 1 business day)." : html`Use our <a href="/contact?as=organiser">contact form</a> and include your organiser details.`}</p>`;
}

// ---------------- apply ----------------
async function apply() {
  const u = await me();
  // A TicketRoom staff account opening the organiser portal: explain instead of
  // offering the sign-up form (which would make the company email an organiser).
  if (isStaff(u)) {
    return render(main, html`${head("This is the organiser portal")}
      <div class="card stack"><p class="mb-0">You're signed in as <strong>${u.email}</strong>, a TicketRoom staff account. Staff work in the admin portal; they don't sign up as organisers.</p>
        <p class="mb-0">To review organisers, open <strong>Organiser accounts</strong> in the admin portal. To try the organiser portal yourself, sign out and create a separate account with a different email.</p>
        <div class="row"><a class="btn btn-primary" href="/admin#/organisers">Go to Organiser accounts</a><button class="btn btn-ghost" data-out>Sign out</button></div></div>`), $("[data-out]").addEventListener("click", async () => { await signOut(); location.href = "/signin"; });
  }
  render(main, html`${head("Create your organiser account", "Tell us who you are. TicketRoom reviews every organiser before their events go live.")}
    <div class="card"><form class="stack" id="ap">
      <div class="field"><label for="n">Organisation or trading name</label><input id="n" name="name" required maxlength="120"></div>
      <div class="grid-2"><div class="field"><label for="ce">Contact email</label><input id="ce" name="contactEmail" type="email" required><span class="hint">Where TicketRoom and your ticket buyers reach you. We've filled in your sign-in email; change it if you use another.</span></div>
      <div class="field"><label for="cp">Contact number</label><input id="cp" name="contactPhone" type="tel" placeholder="082 123 4567"></div></div>
      <div class="field"><label for="d">About your events</label><textarea id="d" name="description" maxlength="2000" placeholder="What kind of events do you run, and where?"></textarea></div>
      <button class="btn btn-primary">Submit for review</button></form></div>`);
  $("#ce").value = u.email;
  if (u.phone) $("#cp").value = u.phone;
  onSubmit($("#ap"), async (v) => { const r = await post("/api/organiser/apply", v); localStorage.setItem("tr_org", r.organiser.id); toast("Organiser account created.", "good"); location.hash = "#/"; location.reload(); });
}

// ---------------- setup checklist ----------------
// The road from sign-up to a live event, ticked off as it happens. It goes
// away by itself once the first event is on sale.
function setupChecklist(events) {
  const first = events.find((e) => e.status !== "cancelled");
  const steps = [
    ["Confirm your email", true, ""],
    ["TicketRoom approves your organisation", ORG.status === "approved", ORG.status === "approved" ? "" : "Usually within one working day. Build your event meanwhile."],
    ["Verify your organisation (ID and signed terms)", !!VERIF && VERIF.overall !== "action_needed", "#/verification"],
    ["Create your first event", !!first, "#/events/new"],
    ["Add ticket types", events.some((e) => e.ticket_types > 0), first ? `#/events/${first.id}/tickets` : ""],
    ["Add bank details to get paid", !!ORG.bank?.last4 || (events.length > 0 && events.every((e) => e.is_free)), "#/settings"],
    ["Submit it for approval", events.some((e) => ["pending_approval", "published", "completed"].includes(e.status)), first ? `#/events/${first.id}` : ""],
    ["Share your event", events.some((e) => e.status === "published"), first ? `#/events/${first.id}` : ""],
  ];
  const done = steps.filter((x) => x[1]).length;
  if (done === steps.length || !can("owner", "manager")) return "";
  return html`<section class="card checklist mb"><div class="card-title"><h2 class="mb-0">Get your first event live</h2><span class="small muted">${done} of ${steps.length} done</span></div>
    <div class="meter amber mt"><i data-pct="${(done / steps.length) * 100}"></i></div>
    <ol class="steps-list">${steps.map(([label, ok, href]) => html`<li class="${ok ? "done" : ""}"><span class="tick" aria-hidden="true">${ok ? svgIcon("check", 14) : ""}</span>
      ${!ok && href.startsWith("#") ? html`<a href="${href}">${label}</a>` : html`<span>${label}</span>`}${!ok && href && !href.startsWith("#") ? html`<span class="small muted"> · ${href}</span>` : ""}<span class="sr-only">${ok ? " (done)" : " (to do)"}</span></li>`)}</ol><p class="small mb-0 mt"><a href="#/guide">Read the organiser guide</a></p></section>`;
}

// ---------------- organiser guide ----------------
// The same steps as the welcome email (api/lib/messaging.php, organiserGuide),
// with a link to each place in the portal. The browser prints it or saves it
// as a PDF. A step tied to a feature that is off in this edition is left out.
const GUIDE = [
  ["Before you sell", [
    ["user", "Confirm your email", "Open the link we emailed you. Your organiser portal opens straight after."],
    ["check", "TicketRoom reviews your organisation", "Usually within one working day. You can build events while you wait; they go live once you are approved."],
    ["file", "Verify your organisation", "Add your ID and accept the organiser terms. Paid events also need verified bank details before payouts.", "#/verification", "Open Verification"],
  ]],
  ["Build and publish", [
    ["plus", "Create your event", "Add the name, poster, category, venue and dates. Choose how it runs: a one-off event, a run club, or a tour or attraction.", "#/events/new", "New event"],
    ["ticket", "Add ticket types", "Free or paid, how many, a limit per order, and when sales open and close.", "#/events", "My events"],
    ["send", "Submit it for approval", "TicketRoom checks every event before it goes live. After that, changes to the name, dates or venue come to us first, so ticket holders are never caught out."],
  ]],
  ["Sell", [
    ["share", "Share your event link", "Every event has its own page. Share it on social media, WhatsApp and email."],
    ["image", "Make a poster", "Once your event is published, free poster templates and a 12 second story video fill in its details for you.", "#/posters", "Poster templates"],
    ["file", "Write to sponsors and venues", "Ready-written letters on your own letterhead, and a two-page business profile built from your events.", "#/letters", "Letter templates"],
    ["send", "Email your followers", "People who follow you or asked to hear from you get your news.", "#/marketing", "Marketing"],
    ["tag", "Sell extras", "Parking, park and ride, bus or shuttle seats, merchandise and more, on the event's Extras tab, bought with the tickets and handed over at the gate."],
    ["bell", "Collect interest early", "Turn on pre-registration before sales open, or a waitlist for when tickets sell out. We email people who pre-register when sales open."],
    ["user", "Answer buyers' questions", "Questions from ticket buyers arrive under Customer queries, where you can reply.", "#/queries", "Customer queries", "", "manage"],
  ]],
  ["Event day", [
    ["user", "Add your gate staff", "On the event's Gate staff tab, add people by email and choose what each person can do: scan tickets, run the wristband desk, or sell at the door."],
    ["scan", "Scan at the gate", "Staff sign in on their phones at ticketroom.co.za/scan. Scanning keeps working without signal and catches tickets used twice."],
    ["list", "Watch it live", "Your event page shows how many people are scanned in. Team activity shows who did what, and when."],
  ]],
  ["MOVE: run clubs, races and sport", [
    ["globe", "Get listed on MOVE", "Choose the Sport category or the run club format, and your event appears on MOVE by TicketRoom, where active people look for their next event. People with MOVE alerts get an email when it is published.", "/move", "See MOVE"],
    ["ticket", "Give every entry a race number", "On the event's Race day tab, turn on race numbers and choose the first number. Entries already sold are numbered in booking order, and the number shows on the ticket and the scanner."],
    ["user", "Ask for entry details", "Also on the Race day tab: ask each booking for an emergency contact (next of kin) and an ASA licence number. Runners without a licence choose a temporary licence; sell its fee as an extra. The details are kept encrypted and deleted 30 days after the event."],
    ["scan", "Medals at the finish", "In the scanner, choose Medals and scan each finisher's ticket. Each entry gets one medal, and a second scan shows when it was given."],
    ["download", "Download your participants", "Race numbers, contact details, check-in and medal times, ASA licences and emergency contacts, as a spreadsheet for results, timing and medics."],
  ]],
  ["Money", [
    ["card", "Add your bank details", "Needed to be paid for paid tickets. Free events are listed at no cost.", "#/settings", "Settings"],
    ["file", "Finance and payouts", "See your sales, fees and payouts, and handle refund requests.", "#/finance", "Finance & payouts", "finance"],
  ]],
];

async function guidePage() {
  nav();
  const f = await features();
  const steps = GUIDE.map(([phase, list]) => [phase, list.filter(([, , , , , feature, who]) => (!feature || f[feature]) && (who !== "manage" || can("owner", "manager")))]);
  let n = 0;
  render(main, html`${head("Organiser guide", "From sign-up to a sold-out event, step by step. New organisers also get a short version by email.", html`<button class="btn btn-ghost no-print" data-print>${svgIcon("download", 16)} Print or save as PDF</button>`)}
    <div class="og">
      ${steps.map(([phase, list]) => html`<section class="card og-phase"><h2>${phase}</h2>
        <ol class="og-steps">${list.map(([icon, title, text, href, label]) => html`<li><span class="og-n">${++n}</span><span class="og-ic" aria-hidden="true">${svgIcon(icon, 18)}</span>
          <div><strong>${title}</strong><p>${text}</p>${href ? html`<a class="og-go no-print" href="${href}">${label} ${svgIcon("arrow", 14)}</a>` : ""}</div></li>`)}</ol></section>`)}
      <section class="card og-note"><h2>Run clubs, tours and attractions</h2>
        <p>Choose <strong>Run club</strong> or <strong>Tour or attraction</strong> when you create the event, then set a daily calendar: the dates, days of the week, session times or opening hours, places per session and any closed days. Buyers pick a date and time. Each ticket works at the gate on its booked day only.</p></section>
      <section class="card og-note"><h2>Need a hand?</h2>
        <p class="mb-0">Ask us to call you and we'll help set up your first event: <a href="/contact">ticketroom.co.za/contact</a>.</p></section>
    </div>`);
  $("[data-print]").addEventListener("click", () => window.print());
}

// How TicketRoom works: the guide from Company documents (assets/company-docs.js), read only.
async function howPage() {
  nav();
  render(main, html`${head("How TicketRoom works", "A plain guide to TicketRoom for ticket buyers, organisers and the teams who run the door. Share it with your team, or print it.", html`<button type="button" class="btn btn-ghost no-print" data-print>${svgIcon("download", 16)} Print or save as PDF</button>`)}<div data-how></div>`);
  $("[data-print]", main).addEventListener("click", () => window.print());
  await companyDocs($("[data-how]", main), { source: `${base()}/how-it-works` });
}

// Event safety tips for guests: the PDF (the same as the download on /safety) and a link to
// share, with the six steps from page 1 of the PDF (assets/safety-steps.js).
async function safetyTipsPage() {
  nav();
  const link = `${location.origin}/safety`;
  render(main, html`${head("Event safety tips", "Share these with your guests. Print the PDF for the venue, or send it or the link to your ticket holders.", html`<a class="btn btn-primary" href="/api/public/safety-tips.pdf" download="TicketRoom-event-safety-tips.pdf" data-safety-pdf>${svgIcon("download", 16)} Download PDF</a><button type="button" class="btn btn-ghost" data-copy-safety>${svgIcon("copy", 16)} Copy link</button>`)}
    <section class="card sf-card" data-sf>${spinner()}</section>
    <p class="small muted">The PDF has these six steps on page 1 and all the tips on pages 2 and 3, the same as the public <a href="/safety" target="_blank" rel="noopener">Event safety page</a>.</p>`);
  $("[data-copy-safety]", main).addEventListener("click", async () => { try { await navigator.clipboard.writeText(link); toast("Link copied.", "good"); } catch { toast(link); } });
  try { safetySteps($("[data-sf]", main), await get("/api/public/safety-steps")); }
  catch (err) { render($("[data-sf]", main), html`<p class="callout bad mb-0">${err.message}</p>`); }
}

// ---------------- dashboard ----------------
async function dashboard() {
  const [d, u] = await Promise.all([get(`${base()}/dashboard`), me()]);
  const t = d.totals;
  const firstName = String(u?.full_name || "").trim().split(/\s+/)[0];
  // A run club or attraction stays upcoming until its last session.
  const daily = (e) => e.format && e.format !== "event";
  const upcoming = d.events.filter((e) => new Date(daily(e) ? e.ends_at : e.starts_at) > new Date()).sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
  render(main, html`${head(firstName ? `Hi, ${firstName}` : "Dashboard", html`Here's how ${ORG.name} is selling.${ORG.ref ? html` <span class="small">Organiser ID <span class="mono">${ORG.ref}</span></span>` : ""}`, can("owner", "manager") ? html`<a class="btn btn-primary side-dup" href="#/events/new">Create event</a>` : "")}
    ${pendingBanner()}${verifBanner()}${setupChecklist(d.events)}
    <div class="kpis"><div class="kpi"><div class="k">Ticket revenue</div><div class="v">${moneyExact(t.revenueCents)}</div><div class="s">after discounts, before fees</div></div>
      <div class="kpi"><div class="k">Tickets sold</div><div class="v">${t.ticketsSold.toLocaleString("en-ZA")}</div><div class="s">across ${t.events} event${t.events === 1 ? "" : "s"}</div></div>
      <div class="kpi"><div class="k">Last 7 days</div><div class="v">${moneyExact(t.last7RevenueCents)}</div><div class="s">${t.last7Orders} order${t.last7Orders === 1 ? "" : "s"}</div></div>
      <div class="kpi"><div class="k">Live events</div><div class="v">${t.live}</div><div class="s">published & upcoming</div></div></div>
    <section class="card mt"><div class="card-title"><h2>Upcoming events</h2><a href="#/events">All events</a></div>
      ${upcoming.length ? html`<div class="table-wrap"><table><thead><tr><th>Event</th><th>Date</th><th>Status</th><th>Sold</th><th class="num">Revenue</th></tr></thead><tbody>
        ${upcoming.map((e) => html`<tr><td><a href="#/events/${e.id}">${e.title}</a></td><td>${daily(e) ? `Daily, until ${fmtDate(e.ends_at)}` : fmtDate(e.starts_at)}</td><td>${badge(e.status)}</td>
          <td><div class="small">${e.sold} / ${e.capacity}</div><div class="meter"><i data-pct="${(e.sold / e.capacity) * 100}"></i></div></td><td class="num">${moneyExact(e.revenue_cents)}</td></tr>`)}
      </tbody></table></div>` : empty("No upcoming events.", can("owner", "manager") ? html`<a class="btn btn-primary" href="#/events/new">Create your first event</a>` : "")}</section>`);
  paintMeters(main);
}

// ---------------- events list & editor ----------------
// Poster templates (assets/posters.js): free designs filled in from an event. Posters are
// for events published on TicketRoom only, and every one carries the TicketRoom footer.
const POSTER_OK = (e) => e.status === "published";
async function posterEvents() {
  const list = (await get(`${base()}/events`)).filter((e) => !["cancelled"].includes(e.status));
  const ok = list.filter(POSTER_OK), later = list.filter((e) => !POSTER_OK(e) && e.status !== "completed");
  const row = (e, open) => html`<span class="ps-event-img">${e.image_upload_id ? html`<img src="/media/${e.image_upload_id}" alt="" loading="lazy">` : svgIcon("image", 28)}</span>
      <span><strong>${e.title}</strong><span class="small muted">${fmtDateTime(e.starts_at)} · ${badge(e.status)}</span>${open ? "" : html`<span class="small muted">Posters open once it is published.</span>`}</span>${open ? svgIcon("arrow", 16) : ""}`;
  render(main, html`${head("Poster templates", "Free poster designs and a story video for print, social media and your event page, for events published on TicketRoom. Pick an event: its name, date, venue, price and QR code are filled in for you.")}
    ${ok.length ? html`<div class="ps-events">${ok.map((e) => html`<a class="card flat ps-event" href="#/posters/${e.id}">${row(e, true)}</a>`)}</div>`
      : empty(list.length ? "Posters are made for published events. Submit an event for approval, and once it is live its posters are here." : "Create an event first. Once it is published on TicketRoom, its posters are here.", can("owner", "manager") ? html`<a class="btn btn-primary" href="#/events${list.length ? "" : "/new"}">${list.length ? "My events" : "Create event"}</a>` : "")}
    ${later.length ? html`<h2 class="ps-h mt">Not published yet</h2><div class="ps-events">${later.map((e) => html`<div class="card flat ps-event is-off" aria-disabled="true">${row(e, false)}</div>`)}</div>` : ""}`);
}
// Letter templates and a business profile (assets/documents.js), printed from the browser.
const DOCS = documentsKit({ html, raw, render, $, $$, get, toast, svgIcon, categoryLabel, whenOf, dailyOf, me });
const letterPage = () => DOCS.letters(main, { base: base(), org: ORG, head });
const profilePage = () => DOCS.profile(main, { base: base(), org: ORG, head });
async function posterPage({ id }) {
  const d = await get(`${base()}/events/${id}`);
  if (!POSTER_OK(d.event)) {
    return render(main, html`${head("Poster templates", "", html`<a class="btn btn-ghost" href="#/posters">All events</a>`)}
      <section class="card" data-poster-locked>${empty(html`Posters are only for events published on TicketRoom. <strong>${d.event.title}</strong> is ${String(d.event.status).replace(/_/g, " ")}, so its posters open once it is published.`, html`<a class="btn btn-primary" href="#/events/${d.event.id}">Open the event</a>`)}</section>`);
  }
  return posterKit({ html, raw, render, $, $$, api, put, patch, toast, svgIcon, confirmDialog, categoryLabel })(main, { base: base(), event: d.event, ticketTypes: d.ticketTypes || [], canEdit: can("owner", "manager"), head, organiser: ORG?.name || "" });
}

async function events() {
  const list = await get(`${base()}/events`);
  render(main, html`${head("My events", "", can("owner", "manager") ? html`<a class="btn btn-primary" href="#/events/new">Create event</a>` : "")}${pendingBanner()}
    ${list.length ? html`<div class="table-wrap"><table><thead><tr><th>Event</th><th>Event ID</th><th>Date</th><th>Status</th><th>Sold</th><th class="num">Revenue</th></tr></thead><tbody>
      ${list.map((e) => html`<tr><td><a href="#/events/${e.id}"><strong>${e.title}</strong></a>${Number(e.is_private) ? html` <span class="badge plain vis-tag">${svgIcon("lock", 12)}Private</span>` : ""}</td><td class="mono small">${e.ref || ""}</td><td>${fmtDateTime(e.starts_at)}</td><td>${badge(e.status)}</td><td>${e.sold} / ${e.capacity}</td><td class="num">${moneyExact(e.revenue_cents)}</td></tr>`)}
    </tbody></table></div>` : empty("No events yet.")}`);
}

const CATS = ["music", "festival", "comedy", "sport", "arts", "food", "business", "family", "nightlife", "other"];
const PROVINCES = ["Eastern Cape", "Free State", "Gauteng", "KwaZulu-Natal", "Limpopo", "Mpumalanga", "North West", "Northern Cape", "Western Cape"];

function eventForm(e = {}, submitLabel = "") {
  const sel = (v, cur) => raw(v === cur ? "selected" : "");
  return html`<form class="stack" id="evf">
    <label class="check card flat"><input type="checkbox" name="isFree" ${raw(e.is_free ? "checked" : "")}><span><strong>This is a free event</strong><br><span class="small muted">No ticket price, service fee or commission. Attendees register for free tickets with a QR code. We'll create a "Free admission" ticket type for you.</span></span></label>
    <div class="field"><label for="serviceFeePayer">Who pays the service fee?</label><select id="serviceFeePayer" name="serviceFeePayer"><option value="customer" ${sel("customer", e.service_fee_payer || "customer")}>Customer pays at checkout</option><option value="organiser" ${sel("organiser", e.service_fee_payer || "customer")}>I cover it from my proceeds</option></select><span class="hint">The current service fee is set by TicketRoom. This setting applies to your event's ticket sales; resale fees are shown separately. Free tickets are not charged a service fee.</span></div>
    <div class="field"><label for="title">Event name</label><input id="title" name="title" required maxlength="140" value="${e.title || ""}"></div>
    <div class="field"><label for="summary">One-line summary</label><input id="summary" name="summary" maxlength="240" value="${e.summary || ""}" placeholder="Shown on event cards"></div>
    ${formatFields(e)}
    <div class="grid-2"><div class="field"><label for="category">Category</label><select id="category" name="category">${CATS.map((c) => html`<option value="${c}" ${sel(c, e.category)}>${categoryLabel(c)}</option>`)}</select></div>
      <div class="field" data-oneoff><label for="capacity">Total capacity</label><input id="capacity" name="capacity" type="number" min="1" required value="${e.capacity || ""}"></div></div>
    <div class="grid-2" data-oneoff><div class="field"><label for="startsAt">Starts</label><input id="startsAt" name="startsAt" type="datetime-local" required value="${toLocalInput(e.starts_at)}"></div>
      <div class="field"><label for="endsAt">Ends</label><input id="endsAt" name="endsAt" type="datetime-local" required value="${toLocalInput(e.ends_at)}"></div></div>
    <section class="card pad-lg stack" aria-labelledby="event-location-heading"><div><span class="cat-label">Event location</span><h2 id="event-location-heading">Where guests should go</h2>
      <p class="small muted mb-0">Use the venue’s public name and its full street address, including the suburb where possible. Guests can copy the address or open directions in their preferred map app.</p></div>
      <div class="grid-2"><div class="field"><label for="venueName">Venue or online platform</label><input id="venueName" name="venueName" required maxlength="180" autocomplete="organization" value="${e.venue_name || ""}" placeholder="e.g. The Forum" /></div>
        <div class="field"><label for="address">Street address <span class="muted">(if applicable)</span></label><input id="address" name="address" maxlength="300" autocomplete="street-address" value="${e.address || ""}" placeholder="Street number, road and suburb" /></div></div>
      <div class="grid-2"><div class="field"><label for="city">City or town</label><input id="city" name="city" required maxlength="120" autocomplete="address-level2" value="${e.city || ""}" placeholder="e.g. Johannesburg" /></div>
        <div class="field"><label for="province">Province <span class="muted">(optional)</span></label><select id="province" name="province" autocomplete="address-level1"><option value="">Choose province</option>${PROVINCES.map((p) => html`<option ${sel(p, e.province)}>${p}</option>`)}</select></div></div>
      <div class="stack" data-maps-venue></div>
    </section>
    <div class="field"><label for="description">Description</label><textarea id="description" name="description" maxlength="8000">${e.description || ""}</textarea></div>
    <div class="field"><label for="lineup">Line up <span class="muted">(optional)</span></label><textarea id="lineup" name="lineup" maxlength="4000" rows="4" placeholder="${"20:00 Headline act\n21:30 Support act\nResident DJ"}">${lineupText(e.lineup)}</textarea>
      <span class="hint">One act per line, headliner first. Start a line with a time to show set times. Shown in the Line up tab and in Trending artists.</span></div>
    <div class="field"><label for="img">Poster image</label><input id="img" type="file" accept="image/png,image/jpeg,image/webp"><input type="hidden" name="imageUploadId" value="${e.image_upload_id || ""}"><span class="hint">Best at <strong>1920 × 1080 pixels</strong> (16:9, landscape), JPEG or WebP, under 2 MB. Keep the name, date and venue in the middle, away from the edges, so phones never cut them off. A portrait flyer shows small, so make a landscape version.</span>${e.id ? html`<a class="small" href="#/posters/${e.id}">${svgIcon("image", 14)} No poster yet? Make one from a free template</a>` : ""}</div>
    <div class="grid-2"><div class="field"><label for="salesStartAt">Sales open <span class="muted">(optional)</span></label><input id="salesStartAt" name="salesStartAt" type="datetime-local" value="${toLocalInput(e.sales_start_at)}"></div>
      <div class="field"><label for="salesEndAt">Online sales close <span class="muted">(default: event end)</span></label><input id="salesEndAt" name="salesEndAt" type="datetime-local" value="${toLocalInput(e.sales_end_at)}"></div></div>
    <label class="check"><input type="checkbox" name="presaleQueueEnabled" ${raw(e.presale_queue_enabled ? "checked" : "")}><span>Use TicketRoom’s presale queue <span class="muted">(opens 15 minutes before sales and runs through the first hour; admitted buyers get 10 minutes to check out)</span></span></label>
    <label class="check"><input type="checkbox" name="preregEnabled" ${raw(e.prereg_enabled ? "checked" : "")}><span>Pre-registration before sales open <span class="muted">(people leave their name and email on the event page; we email them once when tickets go on sale. Needs a sales opening time.)</span></span></label>
    <label class="check"><input type="checkbox" name="waitlistEnabled" ${raw(e.waitlist_enabled === 0 || e.waitlist_enabled === false ? "" : "checked")}><span>Waitlist when a ticket sells out <span class="muted">(people join a queue; returned or released tickets are offered to them in order)</span></span></label>
    <div class="field"><label for="refundPolicy">Refund policy</label><textarea id="refundPolicy" name="refundPolicy" maxlength="2000">${e.refund_policy || "Tickets are non-refundable unless the event is cancelled or materially changed."}</textarea></div>
    <div class="field"><label for="accessibilityInfo">Accessibility information</label><textarea id="accessibilityInfo" name="accessibilityInfo" maxlength="2000" placeholder="Step-free access, accessible toilets, companion tickets…">${e.accessibility_info || ""}</textarea></div>
    <div class="field"><label for="prohibitedItems">Prohibited items <span class="muted">(optional)</span></label><textarea id="prohibitedItems" name="prohibitedItems" maxlength="1200" rows="2" placeholder="e.g. No weapons, cooler boxes, camp chairs or illegal substances.">${e.prohibited_items || ""}</textarea><span class="hint">Shown under Information on your event page.</span></div>
    <section class="card flat stack ticket-groups-ed" aria-labelledby="tg-h"><div><h3 id="tg-h" class="mb-0">Ticket groups <span class="muted small">(optional)</span></h3>
      <p class="small muted mb-0">Group your tickets on the ticket page, e.g. <strong>General</strong>, <strong>VIP</strong>, <strong>Tables</strong>. Each group can have its own banner image (wide, about 1200 × 375) and a short note. Then pick the group on each ticket type.</p></div>
      <div class="stack" data-tg-rows></div><button type="button" class="btn btn-ghost btn-sm" data-tg-add>Add a group</button>
      <input type="hidden" name="ticketGroups" value="${ticketGroupsJson(e.ticket_groups)}"></section>
    <div class="field"><label for="parkRideInfo">Park &amp; ride details <span class="muted">(optional)</span></label><textarea id="parkRideInfo" name="parkRideInfo" maxlength="1200" rows="3" placeholder="Shuttle pickup point, operating times, parking address and prices">${e.park_ride_info || ""}</textarea><span class="hint">Shown to ticket buyers in the Venue tab.</span></div>
    <div class="field"><label for="parkRideUrl">Park &amp; ride booking link <span class="muted">(optional)</span></label><input id="parkRideUrl" name="parkRideUrl" type="url" maxlength="500" value="${e.park_ride_url || ""}" placeholder="https://…"><span class="hint">Secure https:// links only. Leave blank to remove the link.</span></div>
    <div class="field"><label for="videoUrl">Event video <span class="muted">(optional)</span></label><input id="videoUrl" name="videoUrl" inputmode="url" maxlength="500" value="${e.video_url || ""}" placeholder="A YouTube or Vimeo link"><span class="hint">For example last year's aftermovie or a trailer. It plays on your event page. Leave blank to remove it.</span></div>
    <fieldset class="field age-groups"><legend class="label">Who is this event for? <span class="muted">(pick any)</span></legend>
      <div class="check-grid">${Object.entries(AGE_GROUPS).map(([k, l]) => html`<label class="check"><input type="checkbox" name="ag_${k}" ${raw(ageGroupList(e.age_groups).includes(k) ? "checked" : "")}><span>${l}</span></label>`)}</div>
      <span class="hint">Shown on your event page, and people can filter events by age group.</span></fieldset>
    <div class="field"><label for="ageRestriction">Age restriction <span class="muted">(entry rule)</span></label><input id="ageRestriction" name="ageRestriction" maxlength="60" value="${e.age_restriction || ""}" placeholder="e.g. 18+"><span class="hint">Leave empty if anyone may enter.</span></div>
    ${e.id ? "" : html`<fieldset class="field vis-pick"><legend class="label">Who can see it</legend>
      <label class="check"><input type="radio" name="visibility" value="public" checked><span><strong>Everyone</strong><br><span class="small muted">Listed on TicketRoom, in search and on Google.</span></span></label>
      <label class="check"><input type="radio" name="visibility" value="private"><span><strong>Only people with the link</strong><br><span class="small muted">A private event: not listed anywhere. You share the link or QR code with the people you invite. You can change this later.</span></span></label></fieldset>`}
    <label class="check"><input type="checkbox" name="transfersEnabled" ${raw(e.transfers_enabled === false ? "" : "checked")}><span>Allow ticket holders to transfer tickets</span></label>
    <label class="check"><input type="checkbox" name="attendeeNamesRequired" ${raw(e.attendee_names_required ? "checked" : "")}><span>Buyers must name everyone coming <span class="muted">(each ticket in an order needs a guest name at checkout)</span></span></label>
    <label class="check"><input type="checkbox" name="resaleEnabled" ${raw(e.resale_enabled === false ? "" : "checked")}><span>Allow fan resale on TicketRoom Exchange <span class="muted">(never above face value; your waitlist gets first offer; turning it off takes listings down)</span></span></label>
    <label class="check" data-feature="cashless"><input type="checkbox" name="cashlessEnabled" ${raw(e.cashless_enabled ? "checked" : "")}><span>Cashless event (wristbands / tags and vendor POS)</span></label>
    <button class="btn btn-primary" type="submit">${submitLabel || (e.id ? "Save changes" : "Create draft")}</button></form>`;
}

function ticketGroupList(g) {
  let list = g;
  if (typeof g === "string") { try { list = JSON.parse(g || "[]"); } catch { list = []; } }
  return Array.isArray(list) ? list.filter((x) => x && x.name) : [];
}
function ticketGroupsJson(g) { const l = ticketGroupList(g); return l.length ? JSON.stringify(l) : ""; }

// Ticket groups editor: name, note and banner image per group, kept in the hidden "ticketGroups" field.
function wireTicketGroups(form) {
  const box = $("[data-tg-rows]", form), hidden = form.elements.ticketGroups;
  if (!box || !hidden) return;
  let groups = ticketGroupList(hidden.value);
  const save = () => { const l = groups.filter((g) => g.name.trim()); hidden.value = l.length ? JSON.stringify(l.map((g) => ({ name: g.name.trim(), note: (g.note || "").trim(), imageUploadId: g.imageUploadId || null }))) : ""; };
  const draw = () => {
    render(box, groups.length ? html`${groups.map((g, i) => html`<div class="tg-row card flat" data-i="${i}">
      <div class="tg-thumb">${g.imageUploadId ? html`<img src="/media/${g.imageUploadId}" alt="">` : html`<span class="small muted">No image</span>`}</div>
      <div class="stack grow"><div class="grid-2"><div class="field"><label for="tg-n-${i}">Group name</label><input id="tg-n-${i}" data-k="name" maxlength="60" value="${g.name}" placeholder="e.g. VIP"></div>
        <div class="field"><label for="tg-o-${i}">Note <span class="muted">(optional)</span></label><input id="tg-o-${i}" data-k="note" maxlength="240" value="${g.note || ""}" placeholder="e.g. VIP standing has no designated seating"></div></div>
        <div class="row"><label class="btn btn-ghost btn-sm tg-file">${g.imageUploadId ? "Change image" : "Add banner image"}<input type="file" accept="image/png,image/jpeg,image/webp" data-file class="sr-only"></label>
          ${g.imageUploadId ? html`<button type="button" class="btn btn-link btn-sm" data-noimg>Remove image</button>` : ""}<button type="button" class="btn btn-link btn-sm" data-del>Remove group</button></div></div></div>`)}` : html`<p class="small muted mb-0">No groups. All tickets show in one list.</p>`);
    $$(".tg-row", box).forEach((row) => {
      const g = groups[Number(row.dataset.i)];
      $$("[data-k]", row).forEach((inp) => inp.addEventListener("input", () => { g[inp.dataset.k] = inp.value; save(); }));
      $("[data-del]", row).addEventListener("click", () => { groups = groups.filter((x) => x !== g); save(); draw(); });
      $("[data-noimg]", row)?.addEventListener("click", () => { g.imageUploadId = null; save(); draw(); });
      $("[data-file]", row).addEventListener("change", async (ev) => {
        const file = ev.target.files[0]; if (!file) return;
        if (file.size > 2 * 1024 * 1024) { toast("That image is larger than 2 MB.", "bad"); ev.target.value = ""; return; }
        try { const r = await api("POST", `${base()}/uploads`, undefined, { raw: file, headers: { "content-type": file.type } }); g.imageUploadId = r.uploadId; save(); draw(); toast("Image uploaded.", "good"); }
        catch (err) { toast(err.message, "bad"); ev.target.value = ""; }
      });
    });
  };
  $("[data-tg-add]", form).addEventListener("click", () => { if (groups.length >= 12) { toast("Up to 12 groups.", "bad"); return; } groups.push({ name: "", note: "", imageUploadId: null }); draw(); $(`#tg-n-${groups.length - 1}`)?.focus(); });
  draw();
}

// Run clubs and tours or attractions: they run on set days, and guests pick a
// date (and a start time when there are start times). See api/lib/schedule.php.
const SC_DAYS = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [7, "Sun"]];
const FORMATS = [["event", "One event", "A set date and time."], ["run_club", "Run club", "Runs on set days every week. Runners book a date and start time."],
  ["attraction", "Tour or attraction", "Open on set days. Visitors book the day (and time slot) they want."]];
function scheduleOf(e) { try { return e && e.schedule_json && e.format && e.format !== "event" ? JSON.parse(e.schedule_json) : null; } catch { return null; } }
function formatFields(e) {
  const fmt = e.format || "event";
  const s = scheduleOf(e) || {};
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg" }).format(new Date());
  return html`<fieldset class="card flat stack format-pick"><legend>How it runs</legend>
      <div class="format-opts">${FORMATS.map(([v, t, d]) => html`<label class="check format-opt"><input type="radio" name="format" value="${v}" ${raw(v === fmt ? "checked" : "")}><span><strong>${t}</strong><br><span class="small muted">${d}</span></span></label>`)}</div></fieldset>
    <section class="card pad-lg stack" data-sched aria-labelledby="sched-h" ${raw(fmt === "event" ? "hidden" : "")}>
      <div><span class="cat-label">Daily calendar</span><h2 id="sched-h">When guests can book</h2>
        <p class="small muted mb-0">Guests choose a date, and a start time if you set start times. Each ticket lets its holder in on that day only.</p></div>
      <input type="hidden" name="schedule" value="${s.from ? JSON.stringify(s) : ""}">
      <div class="grid-2"><div class="field"><label for="sc-from">First date</label><input id="sc-from" type="date" data-sc="from" min="${s.from && s.from < today ? s.from : today}" value="${s.from || ""}"></div>
        <div class="field"><label for="sc-until">Last date</label><input id="sc-until" type="date" data-sc="until" value="${s.until || ""}"><span class="hint">Up to 12 months after the first date.</span></div></div>
      <fieldset class="field"><legend>Days open</legend><div class="row wrap sc-days">${SC_DAYS.map(([n, l]) => html`<label class="check"><input type="checkbox" data-sc-day="${n}" ${raw(!s.days || s.days.includes(n) ? "checked" : "")}> ${l}</label>`)}</div></fieldset>
      <div class="field"><label for="sc-times">Start times <span class="muted">(optional)</span></label><input id="sc-times" data-sc="times" placeholder="e.g. 05:30, 17:30" value="${(s.times || []).join(", ")}">
        <span class="hint">Use 24-hour times. Leave it empty when guests can arrive any time during opening hours.</span></div>
      <div class="grid-2" data-sc-timed><div class="field"><label for="sc-min">Each session lasts (minutes)</label><input id="sc-min" type="number" min="10" max="720" data-sc="minutes" value="${s.minutes || 60}"></div></div>
      <div class="grid-2" data-sc-allday><div class="field"><label for="sc-opens">Opens</label><input id="sc-opens" type="time" data-sc="opens" value="${s.opens || "09:00"}"></div>
        <div class="field"><label for="sc-closes">Closes</label><input id="sc-closes" type="time" data-sc="closes" value="${s.closes || "17:00"}"></div></div>
      <div class="field"><label for="sc-places">Places per session</label><input id="sc-places" type="number" min="1" max="20000" data-sc="places" value="${s.places || ""}">
        <span class="hint">For each start time, or for each day when there are no start times.</span></div>
      <div class="field"><label for="sc-closed">Closed on <span class="muted">(optional)</span></label><textarea id="sc-closed" rows="2" data-sc="closed" placeholder="2026-12-25, 2027-01-01">${(s.closed || []).join(", ")}</textarea>
        <span class="hint">Public holidays or days off, as YYYY-MM-DD.</span></div>
      <p class="small mb-0" data-sc-sum role="status"></p></section>`;
}
function wireSchedule(form) {
  const sec = $("[data-sched]", form);
  if (!sec) return;
  const box = form.elements.schedule;
  const val = (k) => $(`[data-sc="${k}"]`, sec).value.trim();
  const list = (k) => val(k).split(/[\s,;]+/).filter(Boolean);
  const read = () => ({ from: val("from"), until: val("until"), days: $$("[data-sc-day]", sec).filter((x) => x.checked).map((x) => Number(x.dataset.scDay)),
    times: list("times"), minutes: Number(val("minutes")) || 60, opens: val("opens"), closes: val("closes"), places: Number(val("places")) || 0, closed: list("closed") });
  const update = () => {
    const daily = (form.elements.format.value || "event") !== "event";
    sec.hidden = !daily;
    $$("[data-oneoff]", form).forEach((el) => {
      el.hidden = daily;
      $$("input", el).forEach((i) => { if (i.dataset.req === undefined) i.dataset.req = i.required ? "1" : ""; i.required = !daily && i.dataset.req === "1"; });
    });
    ["from", "until", "places"].forEach((k) => { $(`[data-sc="${k}"]`, sec).required = daily; });
    const s = read();
    const timed = s.times.length > 0;
    $("[data-sc-timed]", sec).hidden = !timed;
    $("[data-sc-allday]", sec).hidden = timed;
    box.value = daily ? JSON.stringify(s) : "";
    // A rough count for the organiser: sessions and places over the whole calendar.
    let days = 0;
    if (daily && /^\d{4}-\d{2}-\d{2}$/.test(s.from) && /^\d{4}-\d{2}-\d{2}$/.test(s.until) && s.until >= s.from) {
      for (let d = new Date(`${s.from}T12:00:00Z`), end = new Date(`${s.until}T12:00:00Z`), i = 0; d <= end && i < 400; d.setUTCDate(d.getUTCDate() + 1), i++) {
        if (s.days.includes(d.getUTCDay() || 7) && !s.closed.includes(d.toISOString().slice(0, 10))) days++;
      }
    }
    const sessions = days * (timed ? s.times.length : 1);
    $("[data-sc-sum]", sec).textContent = daily && sessions ? `${plural(days, "day")} open, ${plural(sessions, "session")}${s.places ? `, ${(sessions * s.places).toLocaleString("en-ZA")} places in all` : ""}.` : "";
  };
  const on = (ev) => { if (ev.target.closest("[data-sched]") || ev.target.name === "format") update(); };
  form.addEventListener("input", on);
  form.addEventListener("change", on);
  update();
}

function lineupText(l) {
  let list = l;
  if (typeof l === "string") { try { list = JSON.parse(l || "[]"); } catch { list = []; } }
  return (Array.isArray(list) ? list : []).map((a) => (a.time ? `${a.time} ` : "") + a.name).join("\n");
}
// Date boxes are South African time, whatever zone this computer is in.
const toIso = fromLocalInput;
function eventPayload(v) {
  const ageGroups = Object.keys(AGE_GROUPS).filter((k) => v[`ag_${k}`]);
  for (const k of Object.keys(AGE_GROUPS)) delete v[`ag_${k}`];
  // A calendar listing: its dates and capacity come from the calendar (worked out by the server).
  const daily = v.format && v.format !== "event";
  if (daily) { v.startsAt = ""; v.endsAt = ""; v.doorsOpenAt = ""; v.capacity = 1; }
  return { ...v, format: v.format || "event", schedule: v.schedule || "", ageGroups, capacity: Number(v.capacity), startsAt: toIso(v.startsAt), endsAt: toIso(v.endsAt), salesStartAt: toIso(v.salesStartAt), salesEndAt: toIso(v.salesEndAt),
    imageUploadId: v.imageUploadId || undefined, province: v.province || "", transfersEnabled: !!v.transfersEnabled, attendeeNamesRequired: !!v.attendeeNamesRequired, resaleEnabled: !!v.resaleEnabled, cashlessEnabled: !!v.cashlessEnabled, presaleQueueEnabled: !!v.presaleQueueEnabled, preregEnabled: !!v.preregEnabled, waitlistEnabled: !!v.waitlistEnabled, parkRideInfo: v.parkRideInfo, parkRideUrl: v.parkRideUrl, videoUrl: (v.videoUrl || "").trim(), isFree: !!v.isFree };
}

// "All ages" and the specific groups exclude each other.
function wireAgeGroups(form) {
  const all = form.elements.ag_all;
  const rest = Object.keys(AGE_GROUPS).filter((k) => k !== "all").map((k) => form.elements[`ag_${k}`]);
  all.addEventListener("change", () => { if (all.checked) rest.forEach((x) => { x.checked = false; }); });
  rest.forEach((x) => x.addEventListener("change", () => { if (x.checked) all.checked = false; }));
}

function wireUpload(form) {
  $("#img", form).addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { toast("That image is larger than 2 MB.", "bad"); e.target.value = ""; return; }
    try { const r = await api("POST", `${base()}/uploads`, undefined, { raw: file, headers: { "content-type": file.type } }); form.elements.imageUploadId.value = r.uploadId; toast("Image uploaded.", "good"); }
    catch (err) { toast(err.message, "bad"); e.target.value = ""; }
  });
}

function newEvent() {
  render(main, html`${head("Create event", "Start with the basics. You'll add ticket types next.", "", html`<a href="#/events">My events</a>`)}<div class="card">${eventForm()}</div>`);
  const f = $("#evf"); wireUpload(f); wireAgeGroups(f); wireTicketGroups(f); wireSchedule(f); MAPS.wireVenuePicker(f, {}, base());
  onSubmit(f, async (v) => {
    const { visibility, ...rest } = v;
    const r = await post(`${base()}/events`, { ...eventPayload(rest), isPrivate: visibility === "private" });
    const next = () => { location.hash = `#/events/${r.event.id}/tickets`; };
    // The event's QR code, ready to download the moment the event exists.
    try {
      const q = await get(`${base()}/events/${r.event.id}/qr`);
      const d = dialog("Your event is created", html`<div class="stack"><p class="mb-0">Here is the QR code for <strong>${q.title}</strong>. It opens your event page, so put it on posters, flyers and socials. It starts working once TicketRoom has approved the event.</p>
        ${Number(r.event.is_private) ? html`<p class="small mb-0">${svgIcon("lock", 14)} This event is private: only people with its link or this QR code can open it.</p>` : ""}
        <div data-qr></div><button class="btn btn-primary" data-next>Next: add ticket types</button>
        <p class="tiny muted mb-0">You can download it again any time from the event's Overview tab.</p></div>`, { onClose: next });
      $("[data-qr]", d).append(qrPanel(q.svg, { name: `${q.title} QR code`, caption: q.title }));
      $("[data-next]", d).addEventListener("click", () => d.close());
    } catch { toast("Draft created. Now add ticket types.", "good"); next(); }
  });
}

// ---------------- event workspace ----------------
const TABS = [["", "Overview"], ["tickets", "Tickets & pricing"], ["extras", "Extras"], ["seating", "Seat map"], ["box-office", "Box office"], ["promos", "Promos & links"], ["promote", "Promote"], ["orders", "Orders"], ["attendees", "Attendees"], ["race-day", "Race day"], ["reports", "Reports"], ["staff", "Gate staff"], ["devices", "Devices"], ["team", "Team activity"], ["passes", "Gate passes"], ["vendors", "Vendors & POS"], ["wristbands", "Wristbands & desk"], ["checks", "Permits & checks"], ["details", "Details"]];

async function eventWorkspace({ id, tab = "", vendor, section }) {
  const d = await get(`${base()}/events/${id}`);
  const e = d.event;
  const actions = [];
  if (e.status === "published") actions.push(html`<a class="btn btn-ghost" href="/events/${e.slug}" target="_blank">${svgIcon("external", 14)}</a>`);
  else if (!["cancelled", "completed"].includes(e.status)) actions.push(html`<button class="btn btn-ghost" data-preview>Preview</button>`);
  if (can("owner", "manager") && !["cancelled", "completed"].includes(e.status)) actions.push(html`<button class="btn btn-ghost" data-duplicate>Use as template</button>`);
  if (e.status === "draft" && can("owner", "manager")) actions.push(html`<button class="btn btn-primary" data-submit>Publish</button>`);
  if (can("owner") && !["cancelled", "completed"].includes(e.status)) actions.push(html`<button class="btn btn-ghost" data-cancel>${e.cancellation_requested_at ? "Cancellation requested" : "Cancel event"}</button>`);
  render(main, html`${head(e.title, html`${badge(e.status)}${Number(e.is_private) ? html` <span class="badge plain vis-tag">${svgIcon("lock", 12)}Private</span>` : ""} · ${fmtDateTime(e.starts_at)} · ${e.venue_name}, ${e.city}${e.ref ? html` · Event ID <span class="mono">${e.ref}</span>` : ""}${e.age_groups ? html`<br><span class="small">For: ${ageGroupText(e.age_groups)}</span>` : ""}`, html`${actions}`, html`<a href="#/events">My events</a>`)}
    ${e.status === "pending_approval" ? html`<p class="callout">Waiting to be published. TicketRoom checks new events, usually within one business day, and emails you when it is live. <button class="btn-link" data-preview>Preview it</button></p>` : ""}
    ${e.status === "draft" && e.status_reason ? html`<p class="callout warn"><strong>Changes requested:</strong> ${e.status_reason}</p>` : ""}
    ${e.cancellation_requested_at && e.status !== "cancelled" ? html`<p class="callout warn">Cancellation requested: ${e.cancellation_reason}. TicketRoom will cancel the event and refund buyers.</p>` : ""}
    <div class="tabs" role="tablist">${TABS.filter(([k]) => (k !== "vendors" || FEATURES.cashless) && (k !== "wristbands" || (FEATURES.cashless && (FEATURES.tagRegistry || FEATURES.cashDesk))) && (k !== "promote" || FEATURES.promote) && (k !== "box-office" || can("owner", "manager")) && (k !== "team" || can("owner", "manager", "finance")) && (k !== "race-day" || e.format === "run_club" || e.category === "sport")).map(([k, l]) => html`<a href="#/events/${id}${k ? "/" + k : ""}" role="tab" aria-selected="${tab === k}">${l}</a>`)}</div>
    <div id="tab"></div>`);
  $(`[data-duplicate]`)?.addEventListener("click", () => {
    const d = dialog("Use this event as a template", html`<form class="stack" data-template-form>
      <p class="muted">We'll copy the event details and ticket types into a new draft. Sales, payments, staff, promo codes and check-in history are never copied. Review the draft and submit it for approval before it goes live.</p>
      <div class="field"><label for="template-title">New event name</label><input id="template-title" name="title" required minlength="3" maxlength="140" value="${`Copy of ${e.title}`}"></div>
      <div class="grid-2"><div class="field"><label for="template-start">Starts</label><input id="template-start" name="startsAt" type="datetime-local" required value="${toLocalInput(e.starts_at)}"></div>
        <div class="field"><label for="template-end">Ends</label><input id="template-end" name="endsAt" type="datetime-local" required value="${toLocalInput(e.ends_at)}"></div></div>
      <div class="field"><label for="template-capacity">Capacity</label><input id="template-capacity" name="capacity" type="number" min="1" max="200000" required value="${e.capacity}"></div>
      <p class="small muted mb-0">Venue, event description, image and ticket setup will carry over. Dates and capacity can be changed before publishing.</p>
      <div class="row end"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary">Create draft</button></div>
    </form>`, { wide: true });
    $(`[data-template-form]`, d).addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const submit = $("button[type=submit]", form) || $("button:not([type])", form);
      submit.disabled = true;
      try {
        const data = new FormData(form);
        const result = await post(`${base()}/events/${id}/duplicate`, {
          title: String(data.get("title")).trim(),
          startsAt: toIso(data.get("startsAt")), endsAt: toIso(data.get("endsAt")),
          capacity: Number(data.get("capacity")),
        });
        d.close();
        toast("Draft created from your event setup.", "good");
        location.hash = `#/events/${result.event.id}/tickets`;
      } catch (err) { toast(err.message, "bad"); submit.disabled = false; }
    });
  });
  // Preview opens the event page as buyers will see it, through a private link.
  $$("[data-preview]").forEach((b) => b.addEventListener("click", async () => {
    const w = window.open("", "_blank");
    try { const r = await get(`${base()}/events/${id}/preview-link`); if (w) w.location = r.url; else location.href = r.url; }
    catch (err) { w?.close(); toast(err.message, "bad"); }
  }));
  $("[data-submit]")?.addEventListener("click", async () => {
    const ok = await confirmDialog("Publish this event?", "TicketRoom checks every new event before it goes live, usually within one business day. You'll get an email the moment it is published. Preview it first if you haven't yet.", { confirm: "Publish" });
    if (!ok) return;
    const send = () => post(`${base()}/events/${id}/submit`);
    try {
      try { await send(); }
      catch (err) {
        if (err.code !== "consent_required" || !err.details?.canConsent) throw err;
        if (!(await vnConsentDialog(err.details.consent))) return;
        await send();
      }
      toast("Sent for publishing. We'll email you when it's live.", "good"); eventWorkspace({ id, tab });
    } catch (err) { toast(err.message, "bad"); }
  });
  $("[data-cancel]")?.addEventListener("click", async () => {
    if (e.cancellation_requested_at) return;
    const reason = await confirmDialog("Cancel this event?", "If tickets have been sold, TicketRoom cancels the event and refunds every buyer in full, including fees. This cannot be undone.", { confirm: "Request cancellation", danger: true, input: { label: "Reason (shown to buyers)", required: true } });
    if (!reason) return;
    const r = await post(`${base()}/events/${id}/request-cancellation`, { reason }); toast(r.status === "cancelled" ? "Event cancelled." : "Cancellation requested.", "good"); eventWorkspace({ id, tab });
  });
  const el = $("#tab");
  const fns = { "": overviewTab, tickets: ticketsTab, extras: extrasTab, seating: seatingTab, "box-office": boxOfficeTab, promos: promosTab, reports: reportsTab, "race-day": raceDayTab, promote: promoteTab, orders: ordersTab, attendees: attendeesTab, staff: staffTab, devices: devicesTab, team: teamTab, passes: passesTab, vendors: vendorsTab, wristbands: wristbandsTab, checks: checksTab, details: detailsTab };
  render(el, spinner());
  await fns[tab](el, d, () => eventWorkspace({ id, tab, vendor, section }), { vendor, section });
}

// "Share your event": the public link and a QR code to download for posters,
// flyers and socials. Shown on every event; the QR works once it is published.
async function shareCard(el, event) {
  const card = document.createElement("section");
  card.className = "card mt";
  card.setAttribute("aria-labelledby", "share-h");
  el.append(card);
  render(card, html`<div class="card-title"><h3 id="share-h">Share your event</h3></div>${spinner()}`);
  try {
    const q = await get(`${base()}/events/${event.id}/qr`);
    const priv = Number(event.is_private) === 1;
    const canVis = can("owner", "manager") && !["cancelled", "completed"].includes(event.status);
    render(card, html`<div class="card-title"><h3 id="share-h">Share your event</h3></div>
      <div class="grid-2"><div class="stack">
        <div class="vis-now" data-vis="${priv ? "private" : "public"}">${priv
          ? html`<p class="mb-0"><strong>${svgIcon("lock", 14)} Private event.</strong> Only people with this link can open it. It is not listed on TicketRoom, in search or on Google.</p>`
          : html`<p class="mb-0"><strong>Public event.</strong> ${event.status === "published" ? "Listed on TicketRoom, in search and on Google." : "Listed on TicketRoom once it is published."}</p>`}</div>
        <p class="mb-0">${priv ? "Your private link:" : "Your event page:"}</p><p class="mb-0"><a class="mono small vis-url" href="${q.url}" target="_blank" rel="noopener">${q.url}</a></p>
        <div class="row wrap"><button class="btn btn-ghost btn-sm" data-copy>Copy link</button>
          ${canVis ? (priv ? html`<button class="btn btn-ghost btn-sm" data-new-link>New link</button><button class="btn btn-ghost btn-sm" data-make="public">Make public</button>`
            : html`<button class="btn btn-ghost btn-sm" data-make="private">${svgIcon("lock", 14)} Make private</button>`) : ""}</div>
        ${q.status === "published" ? html`<p class="small muted mb-0">${priv ? "Send the link or the QR code to the people you invite. Anyone who has it can open the page and get tickets." : "Put the QR code on posters, flyers and slides. Scanning it opens your event page, where people get tickets."}</p>`
          : html`<p class="callout warn small mb-0">The QR code opens your event page once the event is published. You can download it now and use it after approval.</p>`}</div>
        <div data-qr></div></div>`);
    $("[data-qr]", card).append(qrPanel(q.svg, { name: `${q.title} QR code`, caption: q.title }));
    $("[data-copy]", card).addEventListener("click", async () => { try { await navigator.clipboard.writeText(q.url); toast("Link copied.", "good"); } catch { toast(q.url); } });
    // Who can see it: a private event gets a new address that nobody can guess.
    const reopen = () => eventWorkspace({ id: event.id });
    $("[data-make]", card)?.addEventListener("click", async (ev) => {
      const toPrivate = ev.currentTarget.dataset.make === "private";
      const ok = await confirmDialog(toPrivate ? "Make this event private?" : "Make this event public?", toPrivate
        ? "It is taken off TicketRoom's lists, search and Google, and gets a new link that only you can share. The current link stops working, so send people the new one. Tickets already bought are not affected."
        : (event.status === "published" ? "It is listed on TicketRoom and can be found in search and on Google." : "It is listed on TicketRoom once it is published.") + " The current link keeps working.",
        { confirm: toPrivate ? "Make private" : "Make public" });
      if (!ok) return;
      try { await put(`${base()}/events/${event.id}/visibility`, { private: toPrivate }); toast(toPrivate ? "The event is private. Copy the new link below." : "The event is public.", "good"); reopen(); }
      catch (err) { toast(err.message, "bad"); }
    });
    $("[data-new-link]", card)?.addEventListener("click", async () => {
      const ok = await confirmDialog("Make a new private link?", "The current link and QR code stop working straight away. Use this if the link was shared with people it was not meant for. Tickets already bought are not affected.", { confirm: "Make a new link" });
      if (!ok) return;
      try { await post(`${base()}/events/${event.id}/private-link`, {}); toast("New link made. The old one no longer works.", "good"); reopen(); }
      catch (err) { toast(err.message, "bad"); }
    });
  } catch (err) { render(card, html`<p class="muted mb-0">The QR code could not be made right now: ${err.message}</p>`); }
}

// Who visited the event page, where they came from, and how many bought.
const DEVICE_NAMES = { mobile: "Phone", tablet: "Tablet", desktop: "Computer" };
function visitorsCard(v) {
  const n = (x) => Number(x).toLocaleString("en-ZA");
  if (!v.visitors) return html`<section class="card mt"><h3>Visitors</h3><p class="muted mb-0">No visits counted yet. Once the event is on the site, you'll see here how many people open your event page, where they come from and how many buy.</p></section>`;
  return html`<section class="card mt"><div class="card-title"><h3>Visitors</h3><span class="small muted">since ${fmtDate(v.since)}</span></div>
    ${funnel([{ label: "Opened your event page", n: v.visitors }, { label: "Went to tickets", n: v.ticketPage }, { label: "Bought (orders)", n: v.orders }])}
    <p class="small mt">${v.conversion}% of visitors bought. ${v.conversion < 2 && v.visitors >= 100 ? "Plenty of people look but few buy: check the poster, the price and that the description answers what buyers ask (line-up, times, parking)." : v.visitors < 100 ? "More people need to see the event: share your link with a tracking link for each place you post it." : "That's a healthy share. Bring more people to the page and sales follow."}</p>
    <div class="grid-2 mt">
      <div><h4 class="small">Visitors per day, last 30 days</h4><div class="chart-wrap">${barChart(v.daily, { label: (x) => x.day.slice(8), value: (x) => x.visitors, title: "Event page visitors per day", tickEvery: 5, height: 150 })}</div></div>
      <div><h4 class="small">Where they came from</h4>${rankList(v.sources, { label: (x) => x.source.charAt(0).toUpperCase() + x.source.slice(1), value: (x) => x.visitors })}
        <p class="tiny muted mt mb-0">Direct includes WhatsApp chats and apps that don't say where a visitor came from. Tracking links show each place you share by name. Devices: ${v.devices.map((x) => `${DEVICE_NAMES[x.device] || x.device} ${n(x.visitors)}`).join(", ")}.</p></div>
    </div></section>`;
}

async function overviewTab(el, d) {
  const [a, vis] = await Promise.all([get(`${base()}/events/${d.event.id}/analytics`), get(`${base()}/events/${d.event.id}/visitors`).catch(() => null)]);
  const t = a.totals;
  const ops = a.operations || {};
  const checkPct = a.checkins.issued ? Math.round((a.checkins.admitted / a.checkins.issued) * 100) : 0;
  // Run clubs and attractions: who is booked for each session coming up.
  const drawDays = async () => {
    const box = $("[data-days]", el);
    if (!box) return;
    try {
      const r = await get(`/api/public/events/${encodeURIComponent(d.event.slug)}/sessions?days=14`);
      const list = r.sessions.filter((x) => x.open || x.left < r.places);
      render(box, html`<div class="card-title"><h2 id="days-h">Bookings by day</h2><span class="small muted">next 14 days</span></div>
        ${list.length ? html`<div class="table-wrap"><table><thead><tr><th>Day</th><th>${r.timed ? "Starts" : "Open"}</th><th class="num">Booked</th><th class="num">Places left</th></tr></thead><tbody>
          ${list.map((x) => html`<tr><td>${fmtDate(`${x.date}T12:00:00+02:00`, { weekday: "short", day: "numeric", month: "short" })}</td><td>${x.time || `${r.opens} to ${r.closes}`}</td><td class="num">${r.places - x.left}</td><td class="num">${x.left}</td></tr>`)}
        </tbody></table></div>` : html`<p class="small muted mb-0">No open sessions in the next 14 days.</p>`}`);
    } catch (err) { render(box, html`<p class="small muted mb-0">${err.message}</p>`); }
  };
  render(el, html`<div class="kpis">
      <div class="kpi"><div class="k">Tickets sold</div><div class="v">${t.ticketsSold}</div><div class="s">of ${t.capacity} capacity</div><div class="meter amber mt"><i data-pct="${(t.ticketsSold / t.capacity) * 100}"></i></div></div>
      <div class="kpi"><div class="k">Ticket revenue</div><div class="v">${moneyExact(t.ticket_revenue_cents)}</div><div class="s">${t.orders} order${t.orders === 1 ? "" : "s"}${t.refunded_cents ? ` · refunds ${moneyExact(t.refunded_cents)}` : ""}</div></div>
      <div class="kpi"><div class="k">Checked in</div><div class="v">${a.checkins.admitted}</div><div class="s">${checkPct}% of ${a.checkins.issued} issued</div></div>
      <div class="kpi"><div class="k">Owed to you</div><div class="v">${moneyExact(t.payableCents)}</div><div class="s">for this event, before payouts</div></div></div>
    ${moneySplit(a.split)}
    ${scheduleOf(d.event) ? html`<section class="card mt" data-days aria-labelledby="days-h"><div class="card-title"><h2 id="days-h">Bookings by day</h2><span class="small muted">next 14 days</span></div><p class="small muted mb-0">Loading.</p></section>` : ""}
    <details class="card mt"><summary><strong>Event operations</strong><span class="small muted"> · staff, tills, inventory and open issues</span></summary>
      <div class="grid-2 mt">
        <div class="stack"><h3 class="mb-0">People and equipment</h3>
          <p class="mb-0">Gate staff assigned: <strong>${ops.gateStaff ?? 0}</strong></p>
          <p class="mb-0">Active vendors: <strong>${ops.vendors ?? 0}</strong>${ops.vendorsWithoutProducts ? html` · <a href="#/events/${d.event.id}/vendors">${ops.vendorsWithoutProducts} still need products</a>` : ""}</p>
          <p class="mb-0">Vendor tills online in the last 5 minutes: <strong>${ops.activeTerminals ?? 0}</strong>${ops.staleTerminals ? ` · ${ops.staleTerminals} not recently seen` : ""}</p>
          <p class="small muted mb-0">Tills report in when opened and connected. Before event day, no recent activity is expected.</p>
        </div>
        <div class="stack"><h3 class="mb-0">Sales and follow-up</h3>
          <p class="mb-0">Capacity remaining: <strong>${Number(ops.ticketsRemaining ?? 0).toLocaleString("en-ZA")}</strong> people</p>
          <p class="mb-0">Payments awaiting confirmation: <strong>${ops.pendingOrders ?? 0}</strong></p>
          <p class="mb-0">Refunds needing a decision: <strong>${ops.openRefunds ?? 0}</strong></p>
          <div class="row"><a class="btn btn-ghost btn-sm" href="#/events/${d.event.id}/staff">Gate team</a><a class="btn btn-ghost btn-sm" href="#/events/${d.event.id}/vendors">Vendors & tills</a><a class="btn btn-ghost btn-sm" href="#/events/${d.event.id}/orders">Orders</a></div>
        </div>
      </div>
    </details>
    <section class="card mt"><div class="card-title"><h3>Tickets sold per day, last 30 days</h3><button class="btn-link" data-tbl>Show as table</button></div>
      <div class="chart-wrap">${barChart(a.daily, { label: (x) => x.day.slice(8), value: (x) => x.tickets, title: "Tickets sold per day", tickEvery: 3 })}</div>
      <div class="table-wrap hidden mt" id="dtbl"><table><thead><tr><th>Day</th><th class="num">Tickets</th><th class="num">Revenue</th></tr></thead><tbody>${a.daily.filter((x) => x.tickets).map((x) => html`<tr><td>${x.day}</td><td class="num">${x.tickets}</td><td class="num">${moneyExact(x.revenue_cents)}</td></tr>`)}</tbody></table></div></section>
    ${vis ? visitorsCard(vis) : ""}
    <div class="grid-2 mt">
      <section class="card"><h3>By ticket type</h3><div class="table-wrap"><table><thead><tr><th>Type</th><th class="num">Price</th><th>Sold</th><th class="num">Waitlist</th><th class="num">In</th></tr></thead><tbody>
        ${a.byType.map((x) => html`<tr><td>${x.name}</td><td class="num">${moneyExact(x.price_cents)}</td><td><div class="small">${x.quantity_sold}/${x.quantity_total}${x.quantity_held ? ` (+${x.quantity_held} reserved)` : ""}</div><div class="meter"><i data-pct="${x.quantity_total ? (x.quantity_sold / x.quantity_total) * 100 : 0}"></i></div>${x.on_resale || x.resold ? html`<div class="tiny muted">${x.on_resale} on resale · ${x.resold} resold</div>` : ""}</td><td class="num">${x.waiting}</td><td class="num">${x.checked_in}</td></tr>`)}</tbody></table></div></section>
      <section class="card"><h3>Sales by channel</h3>${a.trackingLinks.length ? html`<div class="table-wrap"><table><thead><tr><th>Link</th><th class="num">Clicks</th><th class="num">Orders</th><th class="num">Revenue</th></tr></thead><tbody>
        ${a.trackingLinks.map((l) => html`<tr><td>${l.label}<div class="tiny muted mono">${l.code}</div></td><td class="num">${l.clicks}</td><td class="num">${l.orders}</td><td class="num">${moneyExact(l.revenue_cents)}</td></tr>`)}</tbody></table></div>` : html`<p class="muted">Create tracking links under Promos & links to see which channels sell.</p>`}</section>
      <section class="card"><h3>Check-ins by hour</h3>${a.checkinsByHour.length ? barChart(a.checkinsByHour, { label: (x) => x.hour.slice(0, 2), value: (x) => x.n, title: "Check-ins by hour", height: 150 }) : html`<p class="muted">No scans yet. Gate staff use the Scanner on their phones.</p>`}</section>
      <section class="card"><h3>Promo codes</h3>${a.promoCodes.length ? html`<div class="table-wrap"><table><thead><tr><th>Code</th><th class="num">Used</th><th class="num">Discount given</th></tr></thead><tbody>${a.promoCodes.map((p) => html`<tr><td class="mono">${p.code}</td><td class="num">${p.used_count}${p.max_uses ? `/${p.max_uses}` : ""}</td><td class="num">${moneyExact(p.discount_given_cents)}</td></tr>`)}</tbody></table></div>` : html`<p class="muted">No promo codes.</p>`}</section>
      ${d.event.cashless_enabled ? html`<section class="card"><h3>Cashless</h3><p>${moneyExact(a.cashless.topups_cents)} topped up by ${a.cashless.wallets} attendees.</p>${a.vendors.length ? html`<div class="table-wrap"><table><thead><tr><th>Vendor</th><th class="num">Sales</th><th class="num">Gross</th></tr></thead><tbody>${a.vendors.map((v) => html`<tr><td>${v.name}</td><td class="num">${v.sales}</td><td class="num">${moneyExact(v.gross_cents)}</td></tr>`)}</tbody></table></div>` : ""}</section>` : ""}
    </div>`);
  paintMeters(el);
  drawDays();
  $("[data-tbl]", el).addEventListener("click", (ev) => { const t2 = $("#dtbl"); t2.classList.toggle("hidden"); ev.target.textContent = t2.classList.contains("hidden") ? "Show as table" : "Hide table"; });
  shareCard(el, d.event);
}

async function ticketsTab(el, d, reload) {
  if (d.event.prereg_enabled) setTimeout(() => preregCard(el, d).catch(() => {}), 0);
  const editable = can("owner", "manager") && !["cancelled", "completed"].includes(d.event.status);
  const reviewRequired = ["published", "suspended"].includes(d.event.status);
  const pendingChangeRequest = d.eventChangeRequests?.find((r) => r.status === "pending");
  const canEditTicket = editable && (!reviewRequired || !pendingChangeRequest);
  // Sales (specials) apply straight away, also on a live event: they only ever lower the price.
  const canSale = can("owner", "manager", "marketing") && !["cancelled", "completed", "suspended"].includes(d.event.status) && !d.event.is_free;
  const onSale = (t) => t.regular_price_cents !== null && t.regular_price_cents !== undefined && Number(t.regular_price_cents) > Number(t.price_cents);
  render(el, html`<section class="card"><div class="card-title"><h3>Ticket types</h3>${canEditTicket ? html`<button class="btn btn-primary btn-sm" data-add>Add ticket type</button>` : ""}</div>
    ${reviewRequired ? html`<p class="callout small">This event is live or suspended. New ticket types and changes to names, prices, quantities, admissions and sale status must be reviewed by TicketRoom before they apply. Existing prices and available tickets stay unchanged while a request is pending.</p>` : ""}
    ${pendingChangeRequest ? html`<p class="callout warn">An event change request is already awaiting review. See it under <a href="#/events/${d.event.id}/details">Details</a>. Withdraw it there before requesting another change.</p>` : ""}
    ${d.ticketTypes.length ? html`<div class="table-wrap"><table><thead><tr><th>Name</th><th>Kind</th><th class="num">Price</th><th>Quantity</th><th>Per order</th><th>Status</th><th></th></tr></thead><tbody>
      ${d.ticketTypes.map((t) => html`<tr><td><strong>${t.name}</strong>${t.group_name ? html`<div class="small"><span class="badge plain">${t.group_name}</span></div>` : ""}${t.description ? html`<div class="small muted">${t.description}</div>` : ""}
        ${t.release_after ? html`<div class="small tt-phase">Opens when ${d.ticketTypes.find((x) => x.id === t.release_after)?.name || "the previous phase"} sells out</div>` : ""}
        ${t.sales_start_at ? html`<div class="small tt-phase">Opens ${fmtDateTime(t.sales_start_at)}</div>` : ""}${t.sales_end_at ? html`<div class="small muted">Stops ${fmtDateTime(t.sales_end_at)}</div>` : ""}</td>
        <td>${TICKET_KINDS[t.kind]?.label || t.kind}${t.admits > 1 ? html`<div class="small muted">${Number(t.own_tickets) === 1 ? `${t.admits} tickets each` : `Admits ${t.admits}`}</div>` : ""}</td><td class="num">${onSale(t) ? html`<span class="tt-sale">${t.sale_label || "Special"}</span><div><s class="tt-was">${moneyExact(t.regular_price_cents)}</s> <strong>${moneyExact(t.price_cents)}</strong></div>${t.sale_ends_at ? html`<div class="small muted">until ${fmtDateTime(t.sale_ends_at)}</div>` : ""}` : t.price_cents ? moneyExact(t.price_cents) : "Free"}</td>
        <td>${t.quantity_sold} sold${t.quantity_held ? `, ${t.quantity_held} reserved` : ""} / ${t.quantity_total}${t.waiting ? html`<div class="small wl-count">${t.waiting} on the waitlist</div>` : ""}</td><td>${t.per_order_limit}</td><td>${badge(t.status)}</td>
        <td><div class="row nowrap">${canEditTicket ? html`<button class="btn btn-ghost btn-sm" data-edit="${t.id}">Edit</button><button class="btn btn-ghost btn-sm" data-next-phase="${t.id}" title="A new ticket that goes on sale when this one sells out">Add next phase</button>` : ""}
          ${canSale && Number(t.regular_price_cents ?? t.price_cents) > 0 ? html`<button class="btn btn-ghost btn-sm" data-sale="${t.id}">${onSale(t) ? "Change sale" : "Put on sale"}</button>${onSale(t) ? html`<button class="btn btn-ghost btn-sm" data-sale-end="${t.id}">End sale</button>` : ""}` : ""}</div></td></tr>`)}</tbody></table></div>`
      : empty("No ticket types yet. Add at least one before submitting.")}
    <p class="small muted mt mb-0">Sell any kind of ticket: general, early bird, VIP, golden circle, student, child, pensioner, couple, group or table, day and season passes, backstage and hospitality. A couple, group or table ticket lets several people in on one QR code; the gate scanner shows how many. Buyers pay a service fee per paid ticket on top of your price. Once a ticket type has sales its price is locked. To change the price, add a new release such as "Second release". To run a special, use Put on sale: buyers see the usual price crossed out, and it goes back by itself when the sale ends.</p>
    <p class="small muted mb-0">Crew, artists, media and guests don't need tickets: give them a <a href="#/events/${d.event.id}/passes">gate pass</a>.</p></section>`);
  const form = (t = {}) => {
    const dlg = dialog(t.id ? (reviewRequired ? "Request a ticket change" : "Edit ticket type") : (reviewRequired ? "Request a new ticket type" : "Add ticket type"), html`<form class="stack">
      ${reviewRequired ? html`<div class="field"><label for="tcr">Why is this change needed?</label><textarea id="tcr" name="requestReason" required minlength="10" maxlength="1000" rows="3" placeholder="Explain what is changing and why. Include any supporting details for the review."></textarea></div>` : ""}
      <div class="grid-2"><div class="field"><label for="tk">Kind of ticket</label><select id="tk" name="kind">${Object.entries(TICKET_KINDS).map(([k, x]) => html`<option value="${k}" ${raw(k === (t.kind || "general") ? "selected" : "")}>${x.label}</option>`)}</select></div>
        <div class="field"><label for="ta">People per ticket</label><input id="ta" name="admits" type="number" min="1" max="20" required value="${t.admits || 1}" ${raw(t.quantity_sold ? "disabled" : "")}><span class="hint">2 for a couple, 8 for a table of eight.</span></div></div>
      <div class="field" data-own><label class="check"><input type="checkbox" name="ownTickets" ${raw(Number(t.own_tickets) === 1 ? "checked" : "")} ${raw(t.quantity_sold ? "disabled" : "")}><span>Each person gets their own ticket</span></label>
        <span class="hint">On: one purchase gives everyone their own ticket and QR code, so guests can arrive separately. Use it for tables and combos such as buy 2 get 1 free (3 people, priced as 2). Off: one QR code lets the whole group in.</span></div>
      <div class="field"><label for="tn">Name</label><input id="tn" name="name" required maxlength="80" value="${t.name || ""}" placeholder="e.g. Early Bird"><span class="hint">What buyers see, e.g. "VIP Early Bird" or "Table of 8".</span></div>
      <div class="field"><label for="td">Description</label><input id="td" name="description" maxlength="240" value="${t.description || ""}"></div>
      <div class="field"><label for="tinc">What's included <span class="muted">(optional)</span></label><textarea id="tinc" name="includes" rows="4" maxlength="1200" placeholder="One per line, for example:&#10;10 VIP tickets&#10;A bottle of your choice&#10;Your own waiter">${t.includes || ""}</textarea><span class="hint">Shown as a list on the ticket. Up to 12 lines.</span></div>
      <div class="field"><label for="tms">Minimum spend at the event (R) <span class="muted">(optional)</span></label><input id="tms" name="minSpend" inputmode="decimal" value="${Number(t.min_spend_cents) > 0 ? Number(t.min_spend_cents) / 100 : ""}" placeholder="e.g. 15000"><span class="hint">For tables and booths: a bar spend paid at the event, not part of the ticket price. Shown on the ticket.</span></div>
      <div class="field"><label for="tgp">Group <span class="muted">(optional)</span></label><input id="tgp" name="group" maxlength="60" list="tgp-list" value="${t.group_name || ""}" placeholder="e.g. VIP">
        <datalist id="tgp-list">${[...new Set([...ticketGroupList(d.event.ticket_groups).map((g) => g.name), ...d.ticketTypes.map((x) => x.group_name).filter(Boolean)])].map((n) => html`<option value="${n}"></option>`)}</datalist>
        <span class="hint">Tickets with the same group are shown together on the ticket page. Set banner images under Details → Ticket groups.</span></div>
      <fieldset class="field phase-ed"><legend class="label">Goes on sale</legend>
        <select name="releaseMode" aria-label="When this ticket goes on sale"><option value="now">Straight away</option><option value="after" ${raw(t.release_after ? "selected" : "")} ${raw(d.ticketTypes.some((x) => x.id !== t.id) ? "" : "disabled")}>When another ticket sells out (phases)</option><option value="date" ${raw(!t.release_after && t.sales_start_at ? "selected" : "")}>At a date and time</option></select>
        <div class="field" data-mode="after"><label for="tra">Opens when this sells out</label><select id="tra" name="releaseAfter">${d.ticketTypes.filter((x) => x.id !== t.id).map((x) => html`<option value="${x.id}" ${raw(x.id === t.release_after ? "selected" : "")}>${x.name}${x.group_name ? ` (${x.group_name})` : ""}</option>`)}</select>
          <span class="hint">Phase 2 opens by itself the moment phase 1 sells out, or when you pause it. Buyers see the next phase as "Next release".</span></div>
        <div class="field" data-mode="date"><label for="tss">Opens at</label><input id="tss" name="salesStartAt" type="datetime-local" value="${toLocalInput(t.sales_start_at)}"></div>
        <div class="field"><label for="tse">Stop selling at <span class="muted">(optional)</span></label><input id="tse" name="salesEndAt" type="datetime-local" value="${toLocalInput(t.sales_end_at)}"><span class="hint">E.g. end early bird on a date even if it hasn't sold out. The next phase then opens.</span></div></fieldset>
      <div class="grid-2"><div class="field"><label for="tp">Price (R)</label><input id="tp" name="price" inputmode="decimal" required value="${t.price_cents !== undefined ? Number(t.regular_price_cents ?? t.price_cents) / 100 : ""}" ${raw(t.quantity_sold || onSale(t) ? "disabled" : "")}><span class="hint">${onSale(t) ? "On sale now. End the sale to change the usual price." : "0 for free"}</span></div>
        <div class="field"><label for="tq">Quantity${scheduleOf(d.event) ? " over all dates" : ""}</label><input id="tq" name="quantityTotal" type="number" min="0" required value="${t.quantity_total ?? (scheduleOf(d.event) ? d.event.capacity : "")}">${scheduleOf(d.event) ? html`<span class="hint">Places per session are set in the event's calendar.</span>` : ""}</div></div>
      <div class="grid-2"><div class="field"><label for="tl">Max per order</label><input id="tl" name="perOrderLimit" type="number" min="1" max="50" value="${t.per_order_limit || 10}"></div>
        <div class="field"><label for="ts">Status</label><select id="ts" name="status">${["on_sale", "paused", "hidden"].map((s) => html`<option value="${s}" ${raw(s === (t.status || "on_sale") ? "selected" : "")}>${s.replace("_", " ")}</option>`)}</select></div></div>
      <button class="btn btn-primary">Save</button></form>`);
    // Show only the fields for the chosen "goes on sale" option.
    const modeSel = $("[name=releaseMode]", dlg);
    const showMode = () => $$("[data-mode]", dlg).forEach((x) => { x.hidden = x.dataset.mode !== modeSel.value; });
    modeSel.addEventListener("change", showMode); showMode();
    // Picking a kind fills in a sensible name and head count until the organiser types their own.
    const kindSel = $("#tk", dlg), nameIn = $("#tn", dlg), admitsIn = $("#ta", dlg);
    let named = !!t.name, counted = !!t.id;
    nameIn.addEventListener("input", () => { named = true; });
    admitsIn.addEventListener("input", () => { counted = true; });
    const ownBox = $("[data-own]", dlg), ownIn = $("[name=ownTickets]", dlg);
    const syncOwn = () => { ownBox.hidden = Number(admitsIn.value) < 2; };
    admitsIn.addEventListener("input", syncOwn); syncOwn();
    kindSel.addEventListener("change", () => {
      const k = TICKET_KINDS[kindSel.value];
      if (!named) nameIn.value = k.label;
      if (!counted && !admitsIn.disabled) admitsIn.value = k.admits || 1;
      syncOwn();
    });
    onSubmit($("form", dlg), async (v) => {
      const body = { name: v.name, kind: v.kind, description: v.description, group: (v.group || "").trim(), quantityTotal: Number(v.quantityTotal), perOrderLimit: Number(v.perOrderLimit), status: v.status };
      if (!body.group && !t.group_name) delete body.group;
      // Phases and sales window: only send what is set or being cleared.
      const mode = v.releaseMode || "now";
      if (mode === "after") body.releaseAfter = v.releaseAfter; else if (t.release_after) body.releaseAfter = "";
      if (mode === "date") { if (!v.salesStartAt) throw Object.assign(new Error("Choose when it opens."), { details: { salesStartAt: "Pick a date and time." } }); body.salesStartAt = toIso(v.salesStartAt); }
      else if (t.sales_start_at) body.salesStartAt = null;
      if (v.salesEndAt) body.salesEndAt = toIso(v.salesEndAt); else if (t.sales_end_at) body.salesEndAt = null;
      if (v.admits !== undefined) body.admits = Number(v.admits);
      if (!ownIn.disabled) body.ownTickets = ownIn.checked && Number(v.admits ?? t.admits) > 1;
      if ((v.includes || "").trim() || t.includes) body.includes = v.includes || "";
      const ms = String(v.minSpend || "").trim();
      if (ms) { const c = parseRand(ms); if (c === null) throw Object.assign(new Error("Check the minimum spend."), { details: { minSpend: "Enter an amount like 15000." } }); body.minSpendCents = c; }
      else if (Number(t.min_spend_cents) > 0) body.minSpendCents = 0;
      if (v.price !== undefined) { const c = parseRand(v.price); if (c === null) throw Object.assign(new Error("Check the price."), { details: { price: "Enter an amount like 150 or 0." } }); body.priceCents = c; }
      if (reviewRequired) {
        await post(`${base()}/events/${d.event.id}/change-requests`, { reason: v.requestReason, ticketType: { id: t.id || undefined, changes: body } });
        dlg.close(); toast("Sent for admin review. The live ticket setup is unchanged until approval.", "good"); reload();
      } else {
        if (t.id) await patch(`${base()}/events/${d.event.id}/ticket-types/${t.id}`, body); else await post(`${base()}/events/${d.event.id}/ticket-types`, body);
        dlg.close(); toast("Saved.", "good"); reload();
      }
    });
  };
  $("[data-add]", el)?.addEventListener("click", () => form());
  // "Add next phase": a copy of this ticket that goes on sale when it sells out (Phase 1 → Phase 2 …).
  const nextName = (n) => { const m = n.match(/^(.*?)(\d+)\s*$/); return m ? `${m[1]}${Number(m[2]) + 1}` : `${n} · Phase 2`; };
  $$("[data-next-phase]", el).forEach((b) => b.addEventListener("click", () => {
    const t = d.ticketTypes.find((x) => x.id === b.dataset.nextPhase);
    form({ name: nextName(t.name), kind: t.kind, admits: t.admits, description: t.description, group_name: t.group_name, per_order_limit: t.per_order_limit, release_after: t.id });
  }));
  $$("[data-edit]", el).forEach((b) => b.addEventListener("click", () => form(d.ticketTypes.find((t) => t.id === b.dataset.edit))));
  // Put on sale / change sale: a lower price for a while, with a short label.
  $$("[data-sale]", el).forEach((b) => b.addEventListener("click", () => {
    const t = d.ticketTypes.find((x) => x.id === b.dataset.sale);
    const usual = Number(t.regular_price_cents ?? t.price_cents);
    const dlg = dialog(onSale(t) ? `Change the sale: ${t.name}` : `Put on sale: ${t.name}`, html`<form class="stack">
      <p class="small muted mb-0">Usual price ${moneyExact(usual)}. Buyers see it crossed out next to the sale price, on the event page and at checkout. Tickets already sold keep the price that was paid.</p>
      <div class="grid-2"><div class="field"><label for="sp">Sale price (R)</label><input id="sp" name="price" inputmode="decimal" required value="${onSale(t) ? Number(t.price_cents) / 100 : ""}" placeholder="${Math.max(10, Math.round(usual * 0.8 / 100))}"><span class="hint">Lower than ${moneyExact(usual)}, at least R10.</span></div>
        <div class="field"><label for="sl">Label</label><input id="sl" name="label" maxlength="30" value="${t.sale_label || "Special"}" placeholder="Special"><span class="hint">e.g. Special, Weekend deal, Flash sale.</span></div></div>
      <div class="field"><label for="se">Sale ends <span class="muted">(optional)</span></label><input id="se" name="endsAt" type="datetime-local" value="${toLocalInput(t.sale_ends_at)}"><span class="hint">The usual price comes back by itself at this time. Leave empty to end it by hand.</span></div>
      <button class="btn btn-primary">${onSale(t) ? "Save the sale" : "Start the sale"}</button></form>`);
    onSubmit($("form", dlg), async (v) => {
      const c = parseRand(v.price);
      if (c === null || c <= 0) throw Object.assign(new Error("Check the sale price."), { details: { price: "Enter an amount like 120." } });
      if (c >= usual) throw Object.assign(new Error(`The sale price must be lower than ${moneyExact(usual)}.`), { details: { price: `Lower than ${moneyExact(usual)}.` } });
      await put(`${base()}/events/${d.event.id}/ticket-types/${t.id}/sale`, { salePriceCents: c, label: (v.label || "").trim() || "Special", ...(v.endsAt ? { endsAt: toIso(v.endsAt) } : {}) });
      dlg.close(); toast(`${t.name} is on sale at ${moneyExact(c)}.`, "good"); reload();
    });
  }));
  $$("[data-sale-end]", el).forEach((b) => b.addEventListener("click", async () => {
    const t = d.ticketTypes.find((x) => x.id === b.dataset.saleEnd);
    if (!await confirmDialog(`End the sale on ${t.name}?`, `The price goes back to ${moneyExact(t.regular_price_cents)} straight away.`, { confirm: "End sale" })) return;
    try { await del(`${base()}/events/${d.event.id}/ticket-types/${t.id}/sale`); toast("Sale ended. The usual price is back.", "good"); reload(); }
    catch (err) { toast(err.message, "bad"); }
  }));
}

// ---------------- extras (add-ons) ----------------
// Parking, merchandise, VIP upgrades and the like, bought with tickets and
// handed over at the gate when any ticket of the order is scanned.
async function extrasTab(el, d) {
  const editable = can("owner", "manager") && !["cancelled", "completed"].includes(d.event.status);
  const url = `${base()}/events/${d.event.id}/addons`;
  const draw = async () => {
    const { addons } = await get(url);
    render(el, html`<section class="card"><div class="card-title"><h3>Extras</h3>${editable ? html`<button class="btn btn-primary btn-sm" data-add>Add an extra</button>` : ""}</div>
      <p class="small muted">Sell parking, park and ride, bus or shuttle seats, merchandise, VIP upgrades or food with your tickets. Buyers add them at checkout. At the event, your gate team sees them when they scan any ticket from the order and marks them as handed over.</p>
      ${addons.length ? html`<div class="table-wrap"><table><thead><tr><th>Extra</th><th>Kind</th><th class="num">Price</th><th>Sold</th><th>Handed over</th><th>Status</th><th></th></tr></thead><tbody>
        ${addons.map((x) => html`<tr><td><strong>${x.name}</strong>${x.description ? html`<div class="small muted">${x.description}</div>` : ""}</td><td>${ADDON_KINDS[x.kind] || x.kind}</td>
          <td class="num">${x.price_cents ? moneyExact(x.price_cents) : "Free"}</td><td>${x.quantity_sold}${x.quantity_held ? `, ${x.quantity_held} reserved` : ""} / ${x.quantity_total}</td>
          <td>${x.collected}</td><td>${badge(x.status)}</td><td>${editable ? html`<button class="btn btn-ghost btn-sm" data-edit="${x.id}">Edit</button>` : ""}</td></tr>`)}</tbody></table></div>`
      : empty("No extras yet. Parking and event merchandise are the most asked for.")}</section>`);
    $("[data-add]", el)?.addEventListener("click", () => form());
    $$("[data-edit]", el).forEach((b) => b.addEventListener("click", () => form(addons.find((x) => x.id === b.dataset.edit))));
  };
  const form = (x = {}) => {
    const sold = Number(x.quantity_sold || 0) + Number(x.quantity_held || 0);
    const dlg = dialog(x.id ? "Edit extra" : "Add an extra", html`<form class="stack">
      <div class="grid-2"><div class="field"><label for="xk">Kind</label><select id="xk" name="kind">${Object.entries(ADDON_KINDS).map(([k, l]) => html`<option value="${k}" ${raw(k === (x.kind || "parking") ? "selected" : "")}>${l}</option>`)}</select></div>
        <div class="field"><label for="xn">Name</label><input id="xn" name="name" required minlength="2" maxlength="80" value="${x.name || ""}" placeholder="e.g. Parking, Tour T-shirt, VIP lounge upgrade"></div></div>
      <div class="field"><label for="xd">Description <span class="muted">(optional)</span></label><input id="xd" name="description" maxlength="240" value="${x.description || ""}" placeholder="e.g. Secure parking at the venue, one car"></div>
      <div class="grid-2"><div class="field"><label for="xp">Price (R)</label><input id="xp" name="price" inputmode="decimal" required value="${x.price_cents !== undefined ? x.price_cents / 100 : ""}" ${raw(sold ? "disabled" : "")}>
          <span class="hint">${d.event.is_free ? "Free event: extras are free too." : sold ? "Some are sold, so the price stays." : "R0 for free, otherwise at least R5. No booking fee is added."}</span></div>
        <div class="field"><label for="xq">How many to sell</label><input id="xq" name="quantityTotal" type="number" min="${sold}" max="200000" required value="${x.quantity_total ?? ""}"></div></div>
      <div class="grid-2"><div class="field"><label for="xl">Max per order</label><input id="xl" name="perOrderLimit" type="number" min="1" max="20" value="${x.per_order_limit || 4}"></div>
        <div class="field"><label for="xs">Status</label><select id="xs" name="status">${[["on_sale", "On sale"], ["paused", "Paused"], ["hidden", "Hidden"]].map(([k, l]) => html`<option value="${k}" ${raw(k === (x.status || "on_sale") ? "selected" : "")}>${l}</option>`)}</select></div></div>
      <div class="row between"><button class="btn btn-primary">Save</button>${x.id && !sold ? html`<button type="button" class="btn btn-ghost" data-del>Delete</button>` : ""}</div></form>`);
    onSubmit($("form", dlg), async (v) => {
      const body = { name: v.name, kind: v.kind, description: v.description || undefined, quantityTotal: Number(v.quantityTotal), perOrderLimit: Number(v.perOrderLimit), status: v.status };
      if (v.price !== undefined) { const c = parseRand(v.price); if (c === null) throw Object.assign(new Error("Check the price."), { details: { price: "Enter an amount like 50 or 0." } }); body.priceCents = c; }
      if (x.id) await patch(`${url}/${x.id}`, body); else await post(url, body);
      dlg.close(); toast("Saved.", "good"); draw();
    });
    $("[data-del]", dlg)?.addEventListener("click", async () => { try { await del(`${url}/${x.id}`); dlg.close(); toast("Deleted.", "good"); draw(); } catch (err) { toast(err.message, "bad"); } });
  };
  await draw();
}

// ---------------- seat map ----------------
// Reserved seating on a map of the venue. Blocks of seats (rows of the same
// or different lengths), each sold as one ticket type, are dragged into
// place around the stage, turned and curved, over a picture of the venue's
// plan. Once built, the map is copied to every other show at the venue.
async function seatingTab(el, d, reload) {
  const editable = can("owner", "manager") && !["cancelled", "completed"].includes(d.event.status);
  const url = `${base()}/events/${d.event.id}/seats`;
  let data = await get(url);
  let blocking = false, selected = null, dirty = false;
  const chosen = new Set();
  let place = {};
  const sync = () => { place = Object.fromEntries(venuePlaced(data.sections).map((s) => [s.name, { x: s.x, y: s.y, rotation: s.rotation || 0, curve: s.curve || 0 }])); };
  sync();
  const shown = () => data.sections.map((s) => ({ ...s, ...place[s.name] }));
  const layoutBody = (extra = {}) => ({ sections: Object.entries(place).map(([name, p]) => ({ name, x: p.x, y: p.y, rotation: p.rotation, curve: p.curve })), imageWidth: data.layout.imageWidth, imageHeight: data.layout.imageHeight, ...extra });
  const draw = () => {
    const sum = data.summary, sel = selected && place[selected];
    render(el, html`<section class="card stack"><div class="card-title"><h3>Seat map</h3>${editable ? html`<div class="row wrap">
        ${!data.sections.length ? html`<button class="btn btn-ghost btn-sm" data-copy>Copy from another event</button>` : ""}
        ${data.sections.length ? html`<button class="btn btn-ghost btn-sm" data-plan>${data.layout.imageUrl ? "Change venue plan" : "Add venue plan"}</button>${data.layout.imageUrl ? html`<button class="btn btn-ghost btn-sm" data-noplan>Remove plan</button>` : ""}
          <button class="btn btn-ghost btn-sm" data-blockmode>${blocking ? "Done" : "Keep seats off sale"}</button>` : ""}
        <button class="btn btn-primary btn-sm" data-add>Add a block</button><input type="file" accept="image/png,image/jpeg,image/webp" data-planfile hidden></div>` : ""}</div>
      <p class="small muted mb-0">For theatres, arenas and stadiums. Each block of seats is sold as one ticket type, so its price is that ticket's price. Drag the blocks into place around the stage, turn and curve them, and add a picture of the venue's plan to trace over. Buyers see this map, tap a block and choose their seats, or take the best seats available.</p>
      ${data.sections.length ? html`<div class="venue-editor"><div class="venue-wrap" data-canvas>${venueSvg(shown(), data.layout, { editing: true, selected })}</div>
        <div class="ve-panel">${sel ? html`<strong>${selected}</strong>
            <div class="field"><label for="ve-rot">Turn <output data-rot-o>${sel.rotation}°</output></label><input id="ve-rot" type="range" min="-180" max="180" step="1" value="${sel.rotation}" data-rot ${raw(editable ? "" : "disabled")}></div>
            <div class="field"><label for="ve-curve">Curve <output data-curve-o>${sel.curve}°</output></label><input id="ve-curve" type="range" min="0" max="120" step="1" value="${sel.curve}" data-curve ${raw(editable ? "" : "disabled")}></div>
            <p class="tiny muted mb-0">Drag the block to move it. Curve bends its rows into arcs facing the stage.</p>`
          : html`<p class="small mb-0">${editable ? "Drag a block to move it. Tap a block to turn or curve it." : "Only owners and managers can change the map."}</p>`}
          ${data.layout.imageUrl ? html`<div class="field"><label for="ve-plan">Plan size</label><input id="ve-plan" type="range" min="300" max="4000" step="10" value="${data.layout.imageWidth}" data-plan-size ${raw(editable ? "" : "disabled")}><span class="hint">Make the picture's seats line up with the blocks.</span></div>` : ""}
          ${editable ? html`<button class="btn btn-primary" data-save ${raw(dirty ? "" : "disabled")}>${dirty ? "Save layout" : "Layout saved"}</button>` : ""}</div></div>` : ""}
      ${sum.length ? html`<div class="table-wrap"><table><thead><tr><th>Block</th><th>Ticket type</th><th class="num">Seats</th><th class="num">Sold</th><th class="num">Being paid for</th><th class="num">Off sale</th><th></th></tr></thead><tbody>
        ${sum.map((r) => html`<tr><td><strong>${r.section}</strong></td><td>${r.ticket_type}</td><td class="num">${r.seats}</td><td class="num">${r.sold}</td><td class="num">${r.held}</td><td class="num">${r.blocked}</td>
          <td>${editable && !Number(r.sold) && !Number(r.held) ? html`<button class="btn btn-ghost btn-sm" data-remove="${r.section}">Remove</button>` : ""}</td></tr>`)}</tbody></table></div>`
        : empty("No seats yet. Add a block, for example Block A with rows A to J and 20 seats in each row, or copy the map from another show at the same venue.")}
      ${blocking ? html`<p class="callout small mb-0">Tap seats to choose them, then keep them off sale (a sound desk, a pillar, house seats) or put them back on sale. Sold seats cannot be changed.</p>
        <div class="row"><span class="small">${chosen.size} chosen</span><button class="btn btn-ghost btn-sm" data-apply="block" ${raw(chosen.size ? "" : "disabled")}>Keep off sale</button><button class="btn btn-ghost btn-sm" data-apply="free" ${raw(chosen.size ? "" : "disabled")}>Put on sale</button></div>
        <div class="seatmap org-map">${seatMapHtml(data.sections, { picked: chosen, showBlocked: true, canPick: (sec, st) => st.s === "open" || st.s === "blocked" })}</div>` : ""}
      ${data.sections.length ? html`<div class="seat-legend tiny"><span><i class="seat"></i>On sale</span><span><i class="seat taken"></i>Sold or being paid for</span><span><i class="seat blocked"></i>Off sale</span><span><i class="seat step"></i>Step-free</span></div>` : ""}</section>`);
    bind();
  };
  const bind = () => {
    $("[data-add]", el)?.addEventListener("click", addSection);
    $("[data-copy]", el)?.addEventListener("click", copyFrom);
    $("[data-blockmode]", el)?.addEventListener("click", () => { blocking = !blocking; chosen.clear(); draw(); });
    $$(".org-map [data-seat]", el).forEach((b) => b.addEventListener("click", () => { const id = b.dataset.seat; if (chosen.has(id)) chosen.delete(id); else chosen.add(id); draw(); $(`.org-map [data-seat="${id}"]`, el)?.focus(); }));
    $$("[data-apply]", el).forEach((b) => b.addEventListener("click", async () => {
      try { const r = await post(`${url}/block`, { seatIds: [...chosen], blocked: b.dataset.apply === "block" }); data = { ...data, ...r }; toast(`${r.changed} ${r.changed === 1 ? "seat" : "seats"} changed.`, "good"); chosen.clear(); draw(); }
      catch (err) { toast(err.message, "bad"); }
    }));
    $$("[data-remove]", el).forEach((b) => b.addEventListener("click", async () => {
      if (!(await confirmDialog(`Remove ${b.dataset.remove}?`, "Its seats come off the map. The ticket type stays, as general admission.", { confirm: "Remove block" }))) return;
      try { data = await post(`${url}/sections/remove`, { section: b.dataset.remove }); if (selected === b.dataset.remove) selected = null; sync(); draw(); } catch (err) { toast(err.message, "bad"); }
    }));
    $("[data-save]", el)?.addEventListener("click", save);
    // The venue plan: uploaded, then sized so its seats line up with the blocks.
    $("[data-plan]", el)?.addEventListener("click", () => $("[data-planfile]", el).click());
    $("[data-planfile]", el)?.addEventListener("change", async (ev) => {
      const file = ev.target.files[0];
      if (!file) return;
      try {
        const dim = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res([im.naturalWidth, im.naturalHeight]); im.onerror = () => rej(new Error("That picture could not be read. Use a PNG or JPEG.")); im.src = URL.createObjectURL(file); });
        const up = await api("POST", `${base()}/uploads`, undefined, { raw: file, headers: { "content-type": file.type } });
        const w = data.layout.imageWidth || 1000;
        data = await put(`${url}/layout`, layoutBody({ imageUploadId: up.uploadId, imageWidth: w, imageHeight: Math.round((w * dim[1]) / dim[0]) }));
        sync(); dirty = false; draw(); toast("Venue plan added. Drag the blocks over it.", "good");
      } catch (err) { toast(err.message, "bad"); }
    });
    $("[data-noplan]", el)?.addEventListener("click", async () => { try { data = await put(`${url}/layout`, layoutBody({ imageUploadId: "" })); sync(); dirty = false; draw(); } catch (err) { toast(err.message, "bad"); } });
    $("[data-plan-size]", el)?.addEventListener("change", (ev) => {
      const w = Number(ev.target.value), old = data.layout.imageWidth || 1000;
      data.layout = { ...data.layout, imageWidth: w, imageHeight: Math.round(((data.layout.imageHeight || old * 0.75) * w) / old) };
      dirty = true; draw();
    });
    const g = selected && $(`[data-block="${CSS.escape(selected)}"]`, el);
    const turnTo = () => g?.setAttribute("transform", `translate(${place[selected].x} ${place[selected].y}) rotate(${place[selected].rotation})`);
    $("[data-rot]", el)?.addEventListener("input", (ev) => { place[selected].rotation = Number(ev.target.value); $("[data-rot-o]", el).textContent = `${ev.target.value}°`; turnTo(); });
    $("[data-rot]", el)?.addEventListener("change", () => { dirty = true; draw(); });
    $("[data-curve]", el)?.addEventListener("input", (ev) => { $("[data-curve-o]", el).textContent = `${ev.target.value}°`; });
    $("[data-curve]", el)?.addEventListener("change", (ev) => { place[selected].curve = Number(ev.target.value); dirty = true; draw(); });
    // Drag a block: map units follow the pointer, whatever the zoom.
    const svg = $("[data-canvas] svg", el);
    if (!svg) return;
    $$("[data-block]", svg).forEach((blk) => {
      blk.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); selected = blk.dataset.block; draw(); } });
      blk.addEventListener("pointerdown", (ev) => {
        const name = blk.dataset.block, p0 = place[name];
        const toMap = (e) => new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
        const start = toMap(ev), from = { x: p0.x, y: p0.y };
        let moved = false;
        const move = (e) => {
          if (!editable) return;
          const now = toMap(e), dx = now.x - start.x, dy = now.y - start.y;
          if (!moved && Math.hypot(dx, dy) < 3) return;
          moved = true;
          p0.x = Math.round(from.x + dx); p0.y = Math.round(from.y + dy);
          blk.setAttribute("transform", `translate(${p0.x} ${p0.y}) rotate(${p0.rotation})`);
        };
        const up = () => { svg.removeEventListener("pointermove", move); svg.removeEventListener("pointerup", up); svg.removeEventListener("pointercancel", up); if (moved) dirty = true; selected = name; draw(); };
        svg.setPointerCapture?.(ev.pointerId);
        svg.addEventListener("pointermove", move); svg.addEventListener("pointerup", up); svg.addEventListener("pointercancel", up);
        ev.preventDefault();
      });
    });
  };
  const save = async () => {
    try { data = await put(`${url}/layout`, layoutBody()); sync(); dirty = false; draw(); toast("Seat map saved. Buyers see it now.", "good"); }
    catch (err) { toast(err.message, "bad"); }
  };
  const copyFrom = async () => {
    const { events: list } = await get(`${url}/sources`);
    if (!list.length) { toast("None of your other events has a seat map yet.", "bad"); return; }
    const dlg = dialog("Copy a seat map", html`<form class="stack">
      <p class="small muted mb-0">For another show at the same venue. Every block, seat, seat kept off sale, position and the venue plan are copied. Each block goes to the ticket type with the same name here; any that are missing are made for you at the same price.</p>
      <div class="field"><label for="cp-from">Copy from</label><select id="cp-from" name="fromEventId">${list.map((x) => html`<option value="${x.id}">${x.title}, ${fmtDate(x.starts_at)} (${x.seats} seats)</option>`)}</select></div>
      <button class="btn btn-primary">Copy seat map</button></form>`);
    onSubmit($("form", dlg), async (v) => {
      const r = await post(`${url}/copy`, { fromEventId: v.fromEventId });
      dlg.close();
      toast(`Copied ${plural(r.seats, "seat")}.${r.ticketTypesMade.length ? ` New ticket types: ${r.ticketTypesMade.join(", ")}.` : ""}`, "good");
      reload();
    });
  };
  const addSection = () => {
    const types = d.ticketTypes.filter((t) => t.status !== "hidden");
    if (!types.length) { toast("Add a ticket type first (Tickets & pricing), for example Block A or Balcony.", "bad"); return; }
    const dlg = dialog("Add a block", html`<form class="stack">
      <div class="grid-2"><div class="field"><label for="sn">Block name</label><input id="sn" name="section" required maxlength="40" placeholder="e.g. Block A Front, Balcony"></div>
        <div class="field"><label for="stt">Sold as</label><select id="stt" name="ticketTypeId">${types.map((t) => html`<option value="${t.id}">${t.name} (${t.price_cents ? moneyExact(t.price_cents) : "Free"})</option>`)}</select><span class="hint">The ticket type's price is the seat price.</span></div></div>
      <div class="field"><label for="sm">Rows</label><select id="sm" name="mode"><option value="same">Every row has the same number of seats</option><option value="each">Rows have different numbers of seats</option></select></div>
      <div class="grid-2" data-mode="same"><div class="field"><label for="sr">Rows</label><input id="sr" name="rows" maxlength="400" placeholder="A-J"><span class="hint">A range like A-J or 1-20, or a list like AA,BB,CC.</span></div>
        <div class="field"><label for="sp">Seats in each row</label><input id="sp" name="seatsPerRow" type="number" min="1" max="120" value="20"></div></div>
      <div class="field" data-mode="each" hidden><label for="rs">Each row and its seats</label><textarea id="rs" name="rowSeats" rows="3" maxlength="1000" placeholder="A:10, B:12, C:14, D-H:16"></textarea><span class="hint">Front row first. Shorter rows are centred, so a block can narrow towards the stage.</span></div>
      <div class="grid-2"><div class="field"><label for="ss">First seat number</label><input id="ss" name="startNumber" type="number" min="1" max="9999" value="1"></div>
        <div class="field"><label for="sa">Step-free rows <span class="muted">(optional)</span></label><input id="sa" name="accessibleRows" maxlength="100" placeholder="e.g. A"><span class="hint">Shown to buyers who need seats without steps.</span></div></div>
      <p class="tiny muted mb-0">Seats are numbered left to right as the audience faces the stage. The new block appears under the others: drag it into place on the map.</p>
      <button class="btn btn-primary">Add block</button></form>`);
    const mode = $("[name=mode]", dlg);
    const show = () => $$("[data-mode]", dlg).forEach((x) => { x.hidden = x.dataset.mode !== mode.value; });
    mode.addEventListener("change", show);
    onSubmit($("form", dlg), async (v) => {
      const body = { section: v.section, ticketTypeId: v.ticketTypeId, startNumber: Number(v.startNumber || 1), accessibleRows: v.accessibleRows || undefined };
      if (v.mode === "each") body.rowSeats = v.rowSeats; else { body.rows = v.rows; body.seatsPerRow = Number(v.seatsPerRow); }
      const r = await post(`${url}/sections`, body);
      data = { ...data, ...r };
      const keep = place; sync(); for (const [k, p] of Object.entries(keep)) if (place[k]) place[k] = p;
      selected = v.section.trim().replace(/\s+/g, " ");
      dlg.close(); toast("Block added. Drag it into place, then save.", "good"); dirty = true; draw();
    });
  };
  draw();
}

// ---------------- linked devices ----------------
// Handheld scanners and phones set up for this event: at a gate (scan
// tickets), at a top-up desk, or both. Each links once with a pairing code
// and then signs in as itself, for this event only.
async function devicesTab(el, d) {
  const editable = can("owner", "manager") && !["cancelled", "completed"].includes(d.event.status);
  const url = `${base()}/events/${d.event.id}/devices`;
  const cashless = !!d.event.cashless_enabled && FEATURES.cashless;
  const seen = (iso) => { if (!iso) return "Not linked yet"; const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 2 ? "Online now" : m < 60 ? `Seen ${m} min ago` : `Seen ${fmtDateTime(iso)}`; };
  const draw = async () => {
    const { devices } = await get(url);
    render(el, html`<section class="card stack"><div class="card-title"><h3>Devices</h3>${editable ? html`<button class="btn btn-primary btn-sm" data-add>Link a device</button>` : ""}</div>
      <p class="small muted mb-0">Rugged handheld scanners, tablets and phones for the gates and the top-up desk. Each is linked once with a code, signs in as itself for this event only, and can do nothing else. Built-in barcode, NFC and RFID readers work, and so do USB and Bluetooth readers.</p>
      ${devices.length ? html`<div class="table-wrap"><table><thead><tr><th>Device</th><th>For</th><th>Status</th><th class="num">Scans</th>${cashless ? html`<th class="num">Top-ups</th>` : ""}<th></th></tr></thead><tbody>
        ${devices.map((x) => html`<tr><td><strong>${x.name}</strong>${x.gate ? html`<div class="small muted">Gate: ${x.gate}</div>` : ""}</td>
          <td>${[x.canScan ? "Gate" : "", x.canTopup ? "Top-ups" : ""].filter(Boolean).join(" and ")}</td>
          <td>${x.status === "active" ? html`<span class="badge good">Linked</span><div class="small muted">${seen(x.lastSeenAt)}</div>` : html`<span class="badge plain">Waiting for code</span>`}</td>
          <td class="num">${x.scans}</td>${cashless ? html`<td class="num">${x.topups}</td>` : ""}
          <td>${editable ? html`<div class="row nowrap"><button class="btn btn-ghost btn-sm" data-code="${x.id}">${x.status === "active" ? "New code" : "Show code"}</button><button class="btn btn-ghost btn-sm" data-edit="${x.id}">Edit</button><button class="btn btn-ghost btn-sm" data-revoke="${x.id}">Unlink</button></div>` : ""}</td></tr>`)}</tbody></table></div>`
        : empty("No devices yet. Link a handheld or a phone for each gate and top-up desk.")}
      <details class="small"><summary>How to link a device</summary><ol class="mb-0">
        <li>Press Link a device, name it (for example Gate 1 handheld) and choose what it is for.</li>
        <li>On the device, open ${location.host}/scan and choose Link a device, or scan the QR code with its camera or reader.</li>
        <li>Type the code if you did not scan it. The code works once, for 15 minutes.</li>
        <li>Hardware readers type what they read: tickets, wristbands and cards are picked up without touching the screen. If wristbands do not match, set the reader's number format under Edit.</li></ol></details></section>`);
    $("[data-add]", el)?.addEventListener("click", () => form());
    $$("[data-edit]", el).forEach((b) => b.addEventListener("click", () => form(devices.find((x) => x.id === b.dataset.edit))));
    $$("[data-code]", el).forEach((b) => b.addEventListener("click", async () => {
      const x = devices.find((y) => y.id === b.dataset.code);
      if (x.status === "active" && !(await confirmDialog(`New code for ${x.name}?`, "The device is signed out now and needs the new code to scan again.", { confirm: "Make new code" }))) return;
      try { showCode(x.name, await post(`${url}/${x.id}/code`, {})); draw(); } catch (err) { toast(err.message, "bad"); }
    }));
    $$("[data-revoke]", el).forEach((b) => b.addEventListener("click", async () => {
      const x = devices.find((y) => y.id === b.dataset.revoke);
      if (!(await confirmDialog(`Unlink ${x.name}?`, "It stops working straight away. Its scans and top-ups stay on record.", { confirm: "Unlink", danger: true }))) return;
      try { await post(`${url}/${x.id}/revoke`, {}); toast("Unlinked.", "good"); draw(); } catch (err) { toast(err.message, "bad"); }
    }));
  };
  const showCode = (name, r) => {
    const dlg = dialog(`Link ${name}`, html`<div class="stack pair-show"><p class="mb-0">On the device, scan this code, or open <strong>${location.host}/scan</strong>, choose Link a device and type:</p>
      <p class="pair-big mono" aria-label="Pairing code">${r.code}</p><div data-qr></div>
      <p class="tiny muted mb-0">Works once, until ${fmtTime(r.expiresAt)}.</p><button class="btn btn-primary" data-close>Done</button></div>`);
    $("[data-qr]", dlg).append(qrPanel(r.qrSvg, { name: `${name} pairing code`, caption: name }));
  };
  const form = (x = null) => {
    const dlg = dialog(x ? `Edit ${x.name}` : "Link a device", html`<form class="stack">
      <div class="field"><label for="dn">Name</label><input id="dn" name="name" required minlength="2" maxlength="60" value="${x?.name || ""}" placeholder="e.g. Gate 1 handheld"></div>
      <fieldset class="field"><legend class="label">What it is for</legend>
        <label class="check"><input type="checkbox" name="canScan" ${raw(!x || x.canScan ? "checked" : "")}><span>Gate: scan tickets and wristbands</span></label>
        ${cashless ? html`<label class="check"><input type="checkbox" name="canTopup" ${raw(x?.canTopup ? "checked" : "")}><span>Top-up desk and wristband desk</span></label>` : html`<p class="tiny muted mb-0">Top-ups need cashless switched on for this event.</p>`}</fieldset>
      <div class="field"><label for="dg">Gate name <span class="muted">(optional)</span></label><input id="dg" name="gate" maxlength="40" value="${x?.gate || ""}" placeholder="e.g. North gate"><span class="hint">Shown with each scan in Team activity.</span></div>
      <details ${raw(x && (x.readerFormat !== "hex" || x.readerReverse) ? "open" : "")}><summary class="small">Reader settings</summary><div class="stack mt">
        <div class="field"><label for="df">Chip numbers arrive as</label><select id="df" name="readerFormat"><option value="hex" ${raw(x?.readerFormat !== "decimal" ? "selected" : "")}>Hex, like 04A1B2C3 (most NFC readers and phones)</option><option value="decimal" ${raw(x?.readerFormat === "decimal" ? "selected" : "")}>A decimal number, like 0012345678 (many RFID readers)</option></select></div>
        <label class="check"><input type="checkbox" name="readerReverse" ${raw(x?.readerReverse ? "checked" : "")}><span>The reader sends the chip number in reverse byte order</span></label>
        <p class="tiny muted mb-0">Only change these if a wristband registered on one device is not recognised on this one.</p></div></details>
      <button class="btn btn-primary">${x ? "Save" : "Make pairing code"}</button></form>`);
    onSubmit($("form", dlg), async (v) => {
      const body = { name: v.name, canScan: !!v.canScan, canTopup: !!v.canTopup, gate: v.gate || undefined, readerFormat: v.readerFormat || "hex", readerReverse: !!v.readerReverse };
      if (x) { await patch(`${url}/${x.id}`, body); dlg.close(); toast("Saved.", "good"); }
      else { const r = await post(url, body); dlg.close(); showCode(v.name, r); }
      draw();
    });
  };
  await draw();
}

// Owner/manager event tab and cashier scanner both use the same online-only
// Box Office, permission checks, tender recording, and cash-up screens.
async function boxOfficeTab(el, d) {
  return boxOfficeApp(el, d.event.id);
}

// Guest codes: a private single-use code per guest, for one ticket type. Make
// the VIP or guest list ticket type Hidden and only people with a code see it.
function guestCodesCard(d) {
  const types = d.ticketTypes;
  const hidden = types.filter((t) => t.status === "hidden");
  const issued = d.promoCodes.filter((p) => p.ticket_type_id);
  const used = issued.filter((p) => Number(p.used_count) > 0).length;
  return html`<section class="card mt" aria-labelledby="gc-h"><div class="card-title"><h3 id="gc-h">VIP and guest codes</h3>${issued.length ? html`<button type="button" class="btn btn-ghost btn-sm" data-gc-export>Download all codes</button>` : ""}</div>
    <p class="small muted">Make a private code for each guest. Each code works once, for one email address, and only for the ticket you choose. The ticket is free with the code. Set that ticket type to <strong>Hidden</strong> on Tickets & pricing so nobody can take it without a code. If a code is shared, only the first person can use it, and you can disable any code below.</p>
    ${issued.length ? html`<p class="small">${issued.length} ${issued.length === 1 ? "code" : "codes"} made · ${used} used · ${issued.length - used} not used yet</p>` : ""}
    ${!types.length ? html`<p class="muted mb-0">Add a ticket type first.</p>` : html`<form class="stack" id="gcf">
      ${!hidden.length ? html`<p class="callout warn mb-0">None of your ticket types is Hidden. Codes still work, but anyone can also buy the ticket from the event page.</p>` : ""}
      <div class="grid-2"><div class="field"><label for="gc-tt">Ticket</label><select id="gc-tt" name="ticketTypeId" required>${[...hidden, ...types.filter((t) => t.status !== "hidden")].map((t) => html`<option value="${t.id}">${t.name}${t.status === "hidden" ? " (hidden)" : ""}</option>`)}</select></div>
        <div class="field"><label for="gc-n">How many codes</label><input id="gc-n" name="count" type="number" min="1" max="500" value="10" required><span class="hint">Up to 500 at a time.</span></div></div>
      <div class="grid-2"><div class="field"><label for="gc-per">Tickets per code</label><input id="gc-per" name="ticketsPerCode" type="number" min="1" max="10" value="1" required><span class="hint">2 lets a guest bring a plus-one.</span></div>
        <div class="field"><label for="gc-l">Batch name <span class="muted">(optional)</span></label><input id="gc-l" name="label" maxlength="80" placeholder="e.g. Sponsors"></div></div>
      <div class="field"><label for="gc-to">Codes expire <span class="muted">(optional)</span></label><input id="gc-to" name="validTo" type="datetime-local"></div>
      <button class="btn btn-dark">Make codes and download</button></form>`}</section>`;
}
function downloadCsv(name, rows) {
  const cell = (v) => { const t = String(v ?? ""); return /^[=+\-@]/.test(t) ? `"'${t.replace(/"/g, '""')}"` : /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([rows.map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv" }));
  a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function downloadGuestCodes(d, r) {
  downloadCsv(`${d.event.slug || "event"}-${(r.label || "guest").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-codes.csv`,
    [["Code", "Ticket", "Batch", "Tickets per code"], ...r.codes.map((c) => [c, r.ticketType, r.label, r.ticketsPerCode])]);
}
// Reports to download as spreadsheets (CSV, opens in Excel or Google Sheets).
const REPORTS = [
  ["sales", "Sales by ticket type", "Capacity, tickets issued, remaining, free tickets, sales and check-ins for each ticket type."],
  ["daily", "Daily sales", "Orders, tickets and sales for every day since the first sale, with a running total."],
  ["orders", "Orders", "Every order with the buyer, tickets, discount, fees, refunds, promo code and tracking link."],
  ["checkins", "Check-ins", "Every ticket with its holder and when it was scanned at the gate."],
  ["marketing", "Promo codes and tracking links", "Clicks, orders and sales per tracking link, and use of every code."],
];
// Shown for cashless events only.
const CASHLESS_REPORT = ["cashless", "Cashless transactions", "Every item sold at every stall and till, with the time, price and how it was paid, plus declined and reversed sales and top-ups. Each guest is a code unique to this event, never a name, so you can see buying patterns without seeing who bought what."];
// Race day (run clubs, races and sport): race numbers, medals at the finish, the participant list.
async function raceDayTab(el, d) {
  const r = await get(`${base()}/events/${d.event.id}/race-numbers`);
  const manage = can("owner", "manager");
  render(el, html`<div class="race-day">
    <section class="card"><div class="card-title"><h3>Race numbers</h3><span class="badge ${r.on ? "good" : ""}">${r.on ? "On" : "Off"}</span></div>
      <p class="small muted">Give every entry its own number. It shows on the ticket, on the scanner and in the participant list. Entries already sold are numbered in the order they were booked.</p>
      ${r.on ? html`<p><strong>${r.numbered}</strong> ${r.numbered === 1 ? "entry" : "entries"} numbered. The next entry gets number <strong>${r.next}</strong>.</p>` : ""}
      ${manage ? html`<form class="race-form" data-race><label>${r.on ? "Next number" : "First number"}<input type="number" name="start" min="1" max="999999" inputmode="numeric" value="${r.next || 1}"></label>
        <button class="btn btn-dark btn-sm">${r.on ? "Save" : "Turn on race numbers"}</button>${r.on ? html`<button type="button" class="btn btn-ghost btn-sm" data-race-off>Turn off</button>` : ""}</form>` : ""}
    </section>
    <section class="card"><div class="card-title"><h3>Entry details at checkout</h3></div>
      <p class="small muted">Ask each booking for details you need on race day. They are kept encrypted, shown only to you in the participant list, and deleted 30 days after the event.</p>
      <form class="stack race-ask" data-race-ask>
        <label class="check"><input type="checkbox" name="askEmergency" ${raw(r.askEmergency ? "checked" : "")} ${raw(manage ? "" : "disabled")}><span>Emergency contact (next of kin): <span class="muted">name, phone and relationship. Only owners and managers see these.</span></span></label>
        <label class="check"><input type="checkbox" name="askAsa" ${raw(r.askAsa ? "checked" : "")} ${raw(manage ? "" : "disabled")}><span>ASA licence number: <span class="muted">runners without one choose a temporary licence. Sell the temporary licence fee as an extra.</span></span></label>
        ${manage ? html`<div><button class="btn btn-dark btn-sm">Save</button></div>` : ""}</form>
      ${r.askEmergency || r.askAsa ? html`<p class="small mt mb-0"><strong>${r.detailsGiven}</strong> ${r.detailsGiven === 1 ? "booking has" : "bookings have"} given entry details.</p>` : ""}</section>
    <section class="card"><div class="card-title"><h3>Medals at the finish</h3></div>
      <p class="small muted">Open the scanner on any phone, choose Medals and scan each finisher's ticket. Each entry gets one medal, so nobody collects twice.</p>
      <p><strong>${r.medals}</strong> of <strong>${r.entries}</strong> ${r.entries === 1 ? "entry has" : "entries have"} a medal.</p>
      <a class="btn btn-ghost btn-sm" href="/scan">Open the scanner</a></section>
    <section class="card"><div class="card-title"><h3>Participant list</h3></div>
      <p class="small muted">Race numbers, names, email and phone, ticket type, check-in and medal times, ASA licences and emergency contacts when you ask for them, as a spreadsheet for results, timing and medics.</p>
      <a class="btn btn-ghost btn-sm" href="${base()}/events/${d.event.id}/reports/participants.csv" download>Download participants</a></section>
  </div>`);
  const save = async (body, msg) => { try { await put(`${base()}/events/${d.event.id}/race-numbers`, body); toast(msg, "good"); raceDayTab(el, d); } catch (err) { toast(err.message, "bad"); } };
  el.querySelector("[data-race]")?.addEventListener("submit", (ev) => { ev.preventDefault(); save({ on: true, start: Number(ev.target.start.value) || 1 }, "Race numbers are on."); });
  el.querySelector("[data-race-off]")?.addEventListener("click", () => save({ on: false }, "Race numbers are off. Numbers already given are kept."));
  el.querySelector("[data-race-ask]")?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    try { await put(`${base()}/events/${d.event.id}/race-entry`, { askEmergency: f.askEmergency.checked, askAsa: f.askAsa.checked }); toast("Entry details saved. New bookings are asked for them.", "good"); raceDayTab(el, d); } catch (err) { toast(err.message, "bad"); }
  });
}
async function reportsTab(el, d) {
  const { organiser: o } = await get(`${base()}`);
  const url = (k) => `${base()}/events/${d.event.id}/reports/${k}.csv`;
  render(el, html`<section class="card"><div class="card-title"><h3>Reports</h3></div>
    <p class="small muted">Download your numbers as spreadsheets that open in Excel or Google Sheets. Test orders are left out. Times are South African time.</p>
    <ul class="report-list">${(d.event.cashless_enabled ? [...REPORTS, CASHLESS_REPORT] : REPORTS).map(([k, name, note]) => html`<li class="report-item"><div><strong>${name}</strong><p class="small muted mb-0">${note}</p></div><a class="btn btn-ghost btn-sm" href="${url(k)}" download>Download</a></li>`)}
      ${can("owner", "manager", "viewer") ? html`<li class="report-item"><div><strong>Attendee list</strong><p class="small muted mb-0">Every ticket with the holder's name, for the guest list at the door.</p></div><a class="btn btn-ghost btn-sm" href="${base()}/events/${d.event.id}/attendees?format=csv" download>Download</a></li>` : ""}</ul></section>
    <section class="card mt"><h3>Sales update by email</h3><p class="small mb-0">Every 5 days while this event is selling, we email the owner, managers and marketing team the tickets sold and left, and advice on selling faster. ${o.salesUpdates === false ? html`It is <strong>off</strong> for your organisation.` : html`It is <strong>on</strong>.`} Change it in <a href="#/settings">Settings</a>.</p></section>`);
}
async function promosTab(el, d, reload) {
  const editable = can("owner", "manager", "marketing");
  render(el, html`<div class="grid-2">
    <section class="card"><div class="card-title"><h3>Promo codes & vouchers</h3></div>
      <p class="small muted">Codes are checked by the server at checkout. Vouchers default to one redemption total and one use per email. Date windows, minimum spend and use limits are enforced on every order.</p>
      ${d.promoCodes.length ? html`<div class="table-wrap"><table><thead><tr><th>Code</th><th>Discount</th><th>Usage rules</th><th>Valid dates</th><th></th></tr></thead><tbody>
        ${d.promoCodes.map((p) => html`<tr><td class="mono">${p.code}<div class="tiny muted">${p.ticket_type_id ? `Guest code · ${p.ticket_type_name || "ticket"}${p.tickets_per_use ? ` · ${p.tickets_per_use} per code` : ""}` : p.code_type === "voucher" ? "Voucher" : "Promo code"}</div>${p.used_by ? html`<div class="tiny">Used by ${p.used_by}${p.used_at ? ` · ${fmtDateTime(p.used_at)}` : ""}</div>` : ""}</td><td>${p.kind === "percent" ? `${p.value}%` : moneyExact(p.value)}${Number(p.minimum_subtotal_cents) ? html`<div class="tiny muted">Min. spend ${moneyExact(p.minimum_subtotal_cents)}</div>` : ""}</td><td>${p.used_count}${p.max_uses ? `/${p.max_uses}` : " · unlimited"}<div class="tiny muted">${p.max_uses_per_email ? `${p.max_uses_per_email} per email` : "No per-email limit"}</div></td><td class="small">${p.valid_from ? fmtDateTime(p.valid_from) : "Now"}<br>${p.valid_to ? `until ${fmtDateTime(p.valid_to)}` : "No expiry"}</td>
          <td>${editable ? html`<button class="btn btn-ghost btn-sm" data-toggle="${p.id}" data-active="${p.active}">${p.active ? "Disable" : "Enable"}</button>` : badge(p.active ? "active" : "disabled")}</td></tr>`)}</tbody></table></div>` : html`<p class="muted">No promo codes yet.</p>`}
      ${editable ? html`<form class="stack mt" id="pf"><div class="grid-2"><div class="field"><label for="pct">Code type</label><select id="pct" name="codeType"><option value="promo">Promo code</option><option value="voucher">Voucher</option></select></div><div class="field"><label for="pc">Code</label><div class="row"><input id="pc" name="code" required minlength="3" maxlength="30" class="mono grow" placeholder="EARLY10" autocomplete="off"><button type="button" class="btn btn-ghost btn-sm" data-gen-voucher>Generate</button></div><span class="hint">Voucher codes need at least 14 characters. Generate makes a private random code.</span></div></div>
        <div class="grid-2"><div class="field"><label for="pk">Discount type</label><select id="pk" name="kind"><option value="percent">Percentage off</option><option value="fixed">Rand amount off</option></select></div><div class="field"><label for="pv">Value</label><input id="pv" name="value" inputmode="decimal" required placeholder="10"></div></div>
        <div class="grid-2"><div class="field"><label for="pm">Total uses</label><input id="pm" name="maxUses" type="number" min="1" max="100000" placeholder="Unlimited"><span class="hint">Vouchers default to one use.</span></div><div class="field"><label for="pme">Uses per email</label><input id="pme" name="maxUsesPerEmail" type="number" min="1" max="100000" placeholder="Unlimited"></div></div>
        <div class="grid-2"><div class="field"><label for="pmin">Minimum ticket subtotal (R)</label><input id="pmin" name="minimumSubtotal" inputmode="decimal" placeholder="No minimum"></div><div class="field"><label for="pfrom">Starts <span class="muted">(optional)</span></label><input id="pfrom" name="validFrom" type="datetime-local"></div></div>
        <div class="field"><label for="pto">Expires <span class="muted">(optional)</span></label><input id="pto" name="validTo" type="datetime-local"></div>
        <button class="btn btn-dark">Create code</button></form>` : ""}</section>
    <section class="card"><div class="card-title"><h3>Tracking links</h3></div><p class="small muted">Share a different link per channel (Instagram, WhatsApp, radio) to see which one sells.</p>
      ${d.trackingLinks.length ? html`<div class="stack">${d.trackingLinks.map((l) => html`<div class="card flat"><div class="row between"><strong>${l.label}</strong><span class="small muted">${l.clicks} clicks</span></div><div class="row"><input readonly value="${l.url}" class="mono small grow" aria-label="Link for ${l.label}"><button class="btn btn-ghost btn-sm" data-copy="${l.url}">Copy</button></div></div>`)}</div>` : ""}
      ${editable ? html`<form class="row mt" id="lf"><label class="sr-only" for="ll">Label</label><input id="ll" name="label" required placeholder="e.g. Instagram story" class="grow"><button class="btn btn-dark">Create link</button></form>` : ""}</section></div>
    ${editable ? guestCodesCard(d) : ""}`);
  if ($("#gcf")) onSubmit($("#gcf"), async (v) => {
    const r = await post(`${base()}/events/${d.event.id}/promo-codes/guest`, { ticketTypeId: v.ticketTypeId, count: Number(v.count), ticketsPerCode: Number(v.ticketsPerCode) || 1,
      label: v.label || undefined, validTo: toIso(v.validTo) });
    downloadGuestCodes(d, r);
    toast(`${r.codes.length} guest ${r.codes.length === 1 ? "code" : "codes"} made and downloaded.`, "good"); reload();
  });
  $("[data-gc-export]", el)?.addEventListener("click", () => {
    const rows = d.promoCodes.filter((p) => p.ticket_type_id);
    downloadCsv(`${d.event.slug || "event"}-guest-codes.csv`, [["Code", "Ticket", "Batch", "Tickets per code", "Status", "Used by", "Used at"],
      ...rows.map((p) => [p.code, p.ticket_type_name || "", p.batch_label || "", p.tickets_per_use || 1, !p.active ? "Disabled" : Number(p.used_count) >= Number(p.max_uses || Infinity) ? "Used" : "Not used", p.used_by || "", p.used_at || ""])]);
  });
  if ($("#pf")) onSubmit($("#pf"), async (v) => {
    const value = v.kind === "percent" ? Number(v.value) : parseRand(v.value);
    const minimumSubtotalCents = v.minimumSubtotal ? parseRand(v.minimumSubtotal) : undefined;
    if (value === null || (v.minimumSubtotal && minimumSubtotalCents === null)) throw Object.assign(new Error("Check the discount and minimum spend."), { details: { value: "Enter a valid amount.", minimumSubtotal: "Enter a valid amount or leave blank." } });
    await post(`${base()}/events/${d.event.id}/promo-codes`, { code: v.code, codeType: v.codeType, kind: v.kind, value,
      maxUses: v.maxUses ? Number(v.maxUses) : undefined, maxUsesPerEmail: v.maxUsesPerEmail ? Number(v.maxUsesPerEmail) : undefined,
      minimumSubtotalCents, validFrom: toIso(v.validFrom), validTo: toIso(v.validTo) });
    toast(`${v.codeType === "voucher" ? "Voucher" : "Promo code"} created.`, "good"); reload();
  });
  $("#pct")?.addEventListener("change", (e) => { const voucher = e.target.value === "voucher"; $("#pc").minLength = voucher ? 14 : 3; $("#pc").placeholder = voucher ? "Generate a secure code" : "EARLY10"; if (voucher) { if (!$("#pm").value) $("#pm").value = "1"; if (!$("#pme").value) $("#pme").value = "1"; } });
  $(`[data-gen-voucher]`, el)?.addEventListener("click", () => {
    if (!globalThis.crypto?.getRandomValues) return toast("Secure code generation is unavailable in this browser. Use a secure browser connection.", "bad");
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", bytes = crypto.getRandomValues(new Uint8Array(14));
    $("#pc").value = Array.from(bytes, (b) => alphabet[b & 31]).join("");
    $("#pct").value = "voucher"; $("#pc").minLength = 14; $("#pm").value ||= "1"; $("#pme").value ||= "1";
  });
  if ($("#lf")) onSubmit($("#lf"), async (v) => { await post(`${base()}/events/${d.event.id}/tracking-links`, v); toast("Link created.", "good"); reload(); });
  $$("[data-toggle]", el).forEach((b) => b.addEventListener("click", async () => { await patch(`${base()}/events/${d.event.id}/promo-codes/${b.dataset.toggle}`, { active: b.dataset.active !== "1" }); reload(); }));
  $$("[data-copy]", el).forEach((b) => b.addEventListener("click", async () => { await navigator.clipboard?.writeText(b.dataset.copy); toast("Copied."); }));
}

// How an order was paid, in words: a box office method or the online payment provider.
const PAID_BY = { online: "Online checkout", cash: "Cash", yoco: "Yoco", snapscan: "SnapScan", titopay: "TitoPay", external_card: "Card machine",
  wallet: "TicketRoom wallet", balance: "TicketRoom wallet", peach: "Card online", payfast: "Card online", sandbox: "Test payment", manual: "Recorded by TicketRoom" };
const paidBy = (m) => PAID_BY[m] || String(m).replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
async function ordersTab(el, d) {
  const draw = async (q = "") => {
    const { orders } = await get(`${base()}/events/${d.event.id}/orders?q=${encodeURIComponent(q)}`);
    render($("#olist", el), orders.length ? html`<div class="table-wrap"><table><thead><tr><th>Order</th><th>Buyer</th><th>Tickets</th><th class="num">Total</th><th>Payment / receipt</th><th>Status</th><th>Date</th><th></th></tr></thead><tbody>
      ${orders.map((o) => html`<tr><td class="mono">${o.reference}</td><td>${o.buyer_name}<div class="small muted">${o.buyer_email}</div></td><td>${o.tickets}</td><td class="num">${moneyExact(o.total_cents)}${o.refunded_cents ? html`<div class="tiny muted">−${moneyExact(o.refunded_cents)}</div>` : ""}</td>
        <td>${o.payment_method ? paidBy(o.payment_method) : "Not recorded"}${o.door_receipt ? html`<div class="tiny muted">Receipt ${o.door_receipt}</div>` : ""}${o.terminal_reference ? html`<div class="tiny muted">Ref ${o.terminal_reference}</div>` : ""}</td>
        <td>${badge(o.status)}${o.refund_status ? html`<div class="tiny">refund ${o.refund_status}</div>` : ""}</td><td>${fmtDate(o.created_at)}</td>
        <td>${can("owner", "finance") && ["paid", "partially_refunded"].includes(o.status) && o.total_cents > 0 ? html`<button class="btn btn-ghost btn-sm" data-refund="${o.id}" data-ref="${o.reference}">Refund</button>` : ""}</td></tr>`)}</tbody></table></div>` : empty("No orders yet."));
    $$("[data-refund]", el).forEach((b) => b.addEventListener("click", () => {
      const dlg = dialog(`Refund ${b.dataset.ref}`, html`<form class="stack"><p class="muted">Refunds all valid tickets on this order. TicketRoom finance approves every refund before money moves; the tickets stop working once it completes.</p>
        <div class="field"><label for="rr">Reason</label><input id="rr" name="reason" required minlength="3" maxlength="400"></div>
        <label class="check"><input type="checkbox" name="includeFees"><span>Also refund the buyer's service fees</span></label><button class="btn btn-danger">Request refund</button></form>`);
      onSubmit($("form", dlg), async (v) => { const r = await post(`${base()}/events/${d.event.id}/orders/${b.dataset.refund}/refund`, v); dlg.close(); toast(`Refund ${r.refund.reference} requested (${moneyExact(r.refund.amountCents)}).`, "good"); draw(q); });
    }));
  };
  render(el, html`<form class="row" id="os"><label class="sr-only" for="oq">Search orders</label><input id="oq" class="grow" placeholder="Search by reference, name or email"><button class="btn btn-ghost">Search</button></form><div id="olist" class="mt">${spinner()}</div>`);
  $("#os").addEventListener("submit", (e) => { e.preventDefault(); draw($("#oq").value); });
  draw();
}

async function attendeesTab(el, d) {
  const url = `${base()}/events/${d.event.id}/attendees`;
  let q = "", page = 1;
  render(el, html`<div class="row between"><p class="muted mb-0" id="att-sum">${spinner()}</p>
    <a class="btn btn-ghost btn-sm" href="${url}?format=csv" download>Export CSV</a></div>
    <p class="tiny muted">Attendee details are personal information. Use them only to run this event (POPIA). Exports are logged.</p>
    <form class="row" id="att-s" role="search"><label class="sr-only" for="att-q">Search attendees</label><input id="att-q" type="search" placeholder="Name, ticket code, order or email"><button class="btn btn-ghost">Search</button></form>
    <div id="att-list" class="mt"></div>`);
  async function draw() {
    const r = await get(`${url}?page=${page}${q ? `&q=${encodeURIComponent(q)}` : ""}`);
    const list = r.attendees;
    const total = r.total ?? list.length;
    const checkedIn = r.checkedIn ?? list.filter((a) => a.status === "used").length;
    $("#att-sum").textContent = `${total.toLocaleString("en-ZA")} ticket${total === 1 ? "" : "s"} · ${checkedIn.toLocaleString("en-ZA")} checked in`;
    render($("#att-list"), html`${list.length ? html`<div class="table-wrap"><table><thead><tr><th>Holder</th><th>Ticket</th><th>Code</th><th>Order</th><th>Status</th><th>Checked in</th></tr></thead><tbody>
      ${list.map((a) => html`<tr><td>${a.holder_name || "–"}</td><td>${a.ticket_type}${a.seat_label ? html`<div class="small muted">${a.seat_label}</div>` : ""}</td><td class="mono">${a.code}</td><td class="mono">${a.reference}</td><td>${badge(a.status)}</td><td>${a.admitted_at ? fmtTime(a.admitted_at) : ""}</td></tr>`)}</tbody></table></div>` : empty(q ? "No tickets match that search." : "No attendees yet.")}
      ${page > 1 || r.more ? html`<div class="row between mt"><button class="btn btn-ghost btn-sm" data-pg="-1" ${raw(page > 1 ? "" : "disabled")}>Previous</button><span class="small muted">Page ${page}</span><button class="btn btn-ghost btn-sm" data-pg="1" ${raw(r.more ? "" : "disabled")}>Next</button></div>` : ""}`);
    $("#att-list").querySelectorAll("[data-pg]").forEach((b) => b.addEventListener("click", () => { page += Number(b.dataset.pg); draw(); }));
  }
  $("#att-s").addEventListener("submit", (e) => { e.preventDefault(); q = $("#att-q").value.trim(); page = 1; draw(); });
  await draw();
}

async function staffTab(el, d) {
  render(el, html`<section class="card" aria-labelledby="live-h"><div class="card-title"><h3 id="live-h">Live check-ins</h3><span class="badge good" data-live>Live</span></div><div id="live">${spinner()}</div></section>
    <section class="card mt" aria-labelledby="team-h" data-team></section>`);
  // The same Event team card as the admin portal: people TicketRoom added are marked.
  await teamSection($("[data-team]", el), { base: `${base()}/events/${d.event.id}`, canEdit: can("owner", "manager"), viewer: "organiser" });
  teamNotesCard(el, d);

  const live = $("#live", el);
  const tick = async () => {
    if (!live.isConnected) return;
    try {
      const x = await get(`${base()}/events/${d.event.id}/checkins/live`);
      const pct = x.issued ? Math.round((x.admitted / x.issued) * 100) : 0;
      render(live, html`<div class="grid-3"><div class="kpi"><div class="k">Admitted</div><div class="v">${x.admitted}</div><div class="s">of ${plural(x.issued, "ticket")} (${pct}%)</div></div>
        <div class="kpi"><div class="k">Still to arrive</div><div class="v">${Math.max(0, x.issued - x.admitted)}</div><div class="s">valid tickets not yet scanned</div></div>
        <div class="kpi"><div class="k">Last 15 minutes</div><div class="v">${x.last15min}</div><div class="s">people admitted</div></div></div>
        <div class="meter mt" aria-hidden="true"><i data-pct="${pct}"></i></div>
        ${x.scanners.length ? html`<h4 class="mt">By scanner</h4><div class="table-wrap"><table><thead><tr><th>Scanner</th><th class="num">Admitted</th><th class="num">Refused</th><th>Last scan</th></tr></thead><tbody>${x.scanners.map((s) => html`<tr><td>${s.full_name}</td><td class="num">${s.admitted}</td><td class="num">${s.refused}</td><td>${fmtTime(s.last_scan)}</td></tr>`)}</tbody></table></div>` : html`<p class="small muted mt mb-0">No scans yet. Counts update every 5 seconds.</p>`}
        ${x.recent.length ? html`<h4 class="mt">Latest scans</h4><ul class="small">${x.recent.slice(0, 8).map((a) => html`<li>${fmtTime(a.occurred_at)} · ${badge(a.outcome)} ${a.holder_name || ""} <span class="muted">by ${a.scanner}${a.gate ? `, ${a.gate}` : ""}</span></li>`)}</ul>` : ""}
        <p class="tiny muted mb-0">Updated ${fmtTime(x.at)}</p>`);
      paintMeters(live);
      $("[data-live]", el)?.classList.replace("warn", "good");
    } catch { $("[data-live]", el)?.classList.replace("good", "warn"); }
    setTimeout(tick, document.hidden ? 15000 : 5000);
  };
  tick();
}

// Notes for the event team: shown to each person in their workplace.
async function teamNotesCard(el, d) {
  const edit = can("owner", "manager");
  const { teamNotes } = await get(`${base()}/events/${d.event.id}/staff`);
  const card = document.createElement("section");
  card.className = "card mt";
  card.setAttribute("data-team-notes", "");
  el.append(card);
  render(card, html`<div class="card-title"><h3>Notes for your team</h3></div>
    <p class="small muted">Where to meet, what to wear, who to call, anything about this event. Only people on this event's team see it, in My workplace on their account.</p>
    <form id="tn" class="stack"><textarea name="notes" rows="4" maxlength="2000" aria-label="Notes for your team" placeholder="Meet at gate B at 16:00. Wear black. Call Lerato on 082 000 0000 if the scanner stops." ${edit ? "" : "disabled"}>${teamNotes || ""}</textarea>
      ${edit ? html`<div><button class="btn btn-primary btn-sm">Save notes</button></div>` : ""}</form>`);
  if (edit) onSubmit($("#tn", card), async (v) => { await put(`${base()}/events/${d.event.id}/team-notes`, { notes: v.notes }); toast("Saved. Your team sees it in My workplace.", "good"); });
}

// What each person on the event team did: scans, wristbands, top-ups,
// cash-outs and box office sales, with each person's full timeline.
async function teamTab(el, d) {
  render(el, html`<section class="card" data-activity></section>`);
  await teamActivity($("[data-activity]", el), { base: `${base()}/events/${d.event.id}` });
}

// Gate passes: crew, artists, media, vendors and guests get in without a
// ticket. Each pass has its own QR code and private link; re-entry passes
// scan in as often as needed, one-entry passes once.
async function passesTab(el, d, reload) {
  const ev = d.event;
  const { passes, roles } = await get(`${base()}/events/${ev.id}/passes`);
  const edit = can("owner", "manager");
  const active = passes.filter((g) => g.status === "active");
  const onSite = active.filter((g) => g.scans > 0).length;
  const when = `${fmtDate(ev.starts_at, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}, ${fmtTime(ev.starts_at)}`;
  const place = [ev.venue_name, ev.city].filter(Boolean).join(", ");
  const rowsFor = (g) => [["Pass", g.roleLabel], ["Name", g.holderName], ...(g.accessNote ? [["Access", g.accessNote]] : []), ["Entry", g.reentry ? "In and out" : "One entry"]];
  const savePass = async (g) => {
    const r = await get(`${base()}/events/${ev.id}/passes/${g.id}`);
    if (!r.svg) return toast("This pass was cancelled.", "bad");
    const png = await ticketPng(r.svg, { label: "GATE PASS", title: ev.title, when, place, rows: rowsFor(r.pass), code: r.pass.code, codeLabel: "PASS CODE", note: "Show this pass at the gate. Keep it private." });
    const a = document.createElement("a"); a.href = URL.createObjectURL(png); a.download = `gate-pass-${r.pass.holderName.replace(/[^\w]+/g, "-").toLowerCase()}.png`; document.body.append(a); a.click(); a.remove();
  };
  const showLinks = (title, issued) => {
    const dlg = dialog(title, html`<div class="stack"><p class="mb-0">${issued.length === 1 ? "Send this private link to the pass holder, or download the pass and print it." : "Each person has their own private link. Those with an email address have been sent theirs."}</p>
      <div class="table-wrap"><table><thead><tr><th>Name</th><th>Link</th><th></th></tr></thead><tbody>${issued.map((x, i) => html`<tr><td>${x.pass.holderName}${x.pass.email ? html`<div class="tiny muted">Emailed to ${x.pass.email}</div>` : ""}</td>
        <td><input readonly class="mono tiny" value="${x.url}" aria-label="Pass link for ${x.pass.holderName}"></td><td class="row"><button class="btn btn-ghost btn-sm" data-copy="${i}">Copy</button><button class="btn btn-ghost btn-sm" data-img="${i}">Pass image</button></td></tr>`)}</tbody></table></div>
      <p class="tiny muted mb-0">Links are shown only now. If one is lost, use "New link" on the pass: the old link and QR code stop working.</p></div>`, { onClose: reload });
    $$("[data-copy]", dlg).forEach((b) => b.addEventListener("click", async () => { try { await navigator.clipboard.writeText(issued[b.dataset.copy].url); toast("Link copied.", "good"); } catch { toast("Select the link and copy it."); } }));
    $$("[data-img]", dlg).forEach((b) => b.addEventListener("click", () => savePass(issued[b.dataset.img].pass).catch((err) => toast(err.message, "bad"))));
  };
  const roleOptions = (cur = "crew") => Object.entries(roles).map(([k, l]) => html`<option value="${k}" ${raw(k === cur ? "selected" : "")}>${l}</option>`);
  render(el, html`<div class="kpis"><div class="kpi"><div class="k">Active passes</div><div class="v">${active.length}</div><div class="s">${passes.length - active.length} cancelled</div></div>
      <div class="kpi"><div class="k">Scanned in</div><div class="v">${onSite}</div><div class="s">passes used at least once</div></div>
      <div class="kpi"><div class="k">By role</div><div class="s">${Object.entries(roles).map(([k, l]) => [l, active.filter((g) => g.role === k).length]).filter(([, n]) => n).map(([l, n]) => `${l} ${n}`).join(" · ") || "None yet"}</div></div></div>
    ${edit ? html`<section class="card mt"><div class="card-title"><h3>Issue gate passes</h3></div>
      <p class="small muted">For crew, artists, media, vendors, security, sponsors and your guest list. Passes don't use ticket stock. Each person gets a QR code that your gate staff scan like a ticket, from two days before the event (for setup) until a day after.</p>
      <form class="stack" id="pf"><div class="grid-2"><div class="field"><label for="pr">Pass type</label><select id="pr" name="role">${roleOptions()}</select></div>
          <div class="field"><label for="pa">Access <span class="muted">(optional)</span></label><input id="pa" name="accessNote" maxlength="60" placeholder="e.g. Backstage, VIP deck"></div></div>
        <label class="check"><input type="checkbox" name="reentry" checked><span>Allow re-entry (in and out all day). Untick for one entry only, like a guest-list spot.</span></label>
        <div class="tabs" role="tablist"><button type="button" role="tab" aria-selected="true" data-mode="one">One person</button><button type="button" role="tab" aria-selected="false" data-mode="many">Many people</button></div>
        <div data-one class="grid-2"><div class="field"><label for="ph">Name</label><input id="ph" name="holderName" maxlength="120" autocomplete="off"></div>
          <div class="field"><label for="pe">Email <span class="muted">(optional, we send the pass)</span></label><input id="pe" name="email" type="email" autocomplete="off"></div></div>
        <div data-many class="field hidden"><label for="pl">One person per line: name, then a comma and their email (optional)</label><textarea id="pl" name="people" rows="6" placeholder="Thandi Mokoena, thandi@example.co.za&#10;Sound crew 1&#10;Pieter van Wyk, pieter@example.co.za"></textarea><span class="hint">Up to 200 at a time.</span></div>
        <button class="btn btn-dark">Issue pass</button></form></section>` : ""}
    <section class="card mt"><div class="card-title"><h3>Passes</h3><span class="small muted">${passes.length} issued</span></div>
      ${passes.length ? html`<div class="table-wrap"><table><thead><tr><th>Name</th><th>Pass</th><th>Entry</th><th>Status</th><th>Scans</th><th></th></tr></thead><tbody>
        ${passes.map((g) => html`<tr><td>${g.holderName}${g.email ? html`<div class="tiny muted">${g.email}</div>` : ""}<div class="tiny muted mono">${g.code}</div></td>
          <td>${g.roleLabel}${g.accessNote ? html`<div class="tiny muted">${g.accessNote}</div>` : ""}</td><td>${g.reentry ? "In and out" : "One entry"}</td><td>${badge(g.status === "active" ? "active" : "cancelled")}</td>
          <td>${g.scans}${g.lastScannedAt ? html`<div class="tiny muted">last ${fmtDateTime(g.lastScannedAt)}</div>` : ""}</td>
          <td>${edit && g.status === "active" ? html`<div class="row"><button class="btn btn-ghost btn-sm" data-pimg="${g.id}">Pass image</button><button class="btn btn-ghost btn-sm" data-pnew="${g.id}">New link</button><button class="btn btn-ghost btn-sm" data-pcancel="${g.id}">Cancel</button></div>` : ""}</td></tr>`)}</tbody></table></div>`
        : html`<p class="muted mb-0">No gate passes yet.</p>`}</section>`);

  const form = $("#pf", el);
  if (form) {
    let mode = "one";
    $$("[data-mode]", form).forEach((b) => b.addEventListener("click", () => {
      mode = b.dataset.mode;
      $$("[data-mode]", form).forEach((x) => x.setAttribute("aria-selected", String(x === b)));
      $("[data-one]", form).classList.toggle("hidden", mode !== "one");
      $("[data-many]", form).classList.toggle("hidden", mode !== "many");
      $(".btn-dark", form).textContent = mode === "one" ? "Issue pass" : "Issue passes";
    }));
    onSubmit(form, async (v) => {
      const opts = { role: v.role, accessNote: v.accessNote, reentry: !!v.reentry };
      if (mode === "one") {
        if (!v.holderName) throw Object.assign(new Error("Enter the pass holder's name."), { details: { holderName: "Required." } });
        const r = await post(`${base()}/events/${ev.id}/passes`, { ...opts, holderName: v.holderName, email: v.email || undefined });
        return showLinks("Pass issued", [r]);
      }
      const people = String(v.people || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
        const [name, email] = l.split(",").map((x) => x.trim());
        return { holderName: name, ...(email ? { email } : {}) };
      });
      if (!people.length) throw Object.assign(new Error("Add at least one person, one per line."), { details: { people: "One person per line." } });
      const r = await post(`${base()}/events/${ev.id}/passes/bulk`, { ...opts, people });
      showLinks(`${r.passes.length} passes issued`, r.passes);
    });
  }
  const byId = (id) => passes.find((g) => g.id === id);
  $$("[data-pimg]", el).forEach((b) => b.addEventListener("click", () => savePass(byId(b.dataset.pimg)).catch((err) => toast(err.message, "bad"))));
  $$("[data-pnew]", el).forEach((b) => b.addEventListener("click", async () => {
    const g = byId(b.dataset.pnew);
    if (!(await confirmDialog("Make a new link?", `${g.holderName}'s current link and QR code stop working straight away.${g.email ? " We email the new link to " + g.email + "." : ""}`, { confirm: "Make new link" }))) return;
    try { const r = await post(`${base()}/events/${ev.id}/passes/${g.id}/reissue`); showLinks("New link made", [r]); } catch (err) { toast(err.message, "bad"); }
  }));
  $$("[data-pcancel]", el).forEach((b) => b.addEventListener("click", async () => {
    const g = byId(b.dataset.pcancel);
    if (!(await confirmDialog("Cancel this pass?", `${g.holderName}'s pass stops working at the gate straight away. This cannot be undone; issue a new pass if needed.`, { confirm: "Cancel pass", danger: true }))) return;
    try { await post(`${base()}/events/${ev.id}/passes/${g.id}/revoke`); toast("Pass cancelled.", "good"); reload(); } catch (err) { toast(err.message, "bad"); }
  }));
}

// ---------------- Vendors & POS ----------------
// Food, drink and merchandise stalls take payment from guests' wristbands at
// their own tills. The tab lists them; each vendor has its own page (Staff,
// Tills, Menu, Sales, Settlement) at #/events/<id>/vendors/<vendor>/<section>.
const VENDOR_CATEGORIES = { food: "Food", drinks: "Soft drinks", bar: "Bar (alcohol)", coffee: "Coffee and tea", sweets: "Sweets and desserts", merch: "Merchandise", services: "Services", other: "Something else" };
const VENDOR_SECTIONS = [["staff", "Staff"], ["tills", "Tills"], ["menu", "Menu"], ["sales", "Sales"], ["settlement", "Settlement"]];
const commissionText = (bps) => (Number(bps) ? `${Number((bps / 100).toFixed(2))}%` : "No commission");
const vendorSells = (v) => [VENDOR_CATEGORIES[v.category], v.description].filter(Boolean).join(" · ");
const liveTills = (v) => v.terminals.filter((t) => t.status === "active").length;

// Cashless off: say what happens and offer the one step that switches it on.
// Drafts change straight away; live events go to TicketRoom as a change request.
function cashlessOff(d) {
  const e = d.event;
  if (e.cashless_enabled) return "";
  const live = ["published", "suspended"].includes(e.status);
  const pending = (d.eventChangeRequests || []).find((r) => r.status === "pending");
  const asked = pending && pending.changes?.event?.cashlessEnabled === true;
  let action = "";
  if (["cancelled", "completed"].includes(e.status)) action = "";
  else if (asked) action = html`<p class="small mb-0">You asked TicketRoom to switch it on ${fmtDateTime(pending.created_at)}. We review changes to live events, usually within one business day, and email you when it is done.</p>`;
  else if (!can("owner", "manager")) action = html`<p class="small mb-0">Ask an owner or manager in your team to switch it on.</p>`;
  else if (live && pending) action = html`<p class="small mb-0">You already have a change request waiting for review. Once it is decided you can ask for cashless to be switched on here, or withdraw it under <a href="#/events/${e.id}/details">Details</a>.</p>`;
  else if (live) action = html`<p class="small mb-0">Your event is live, so TicketRoom reviews this change first, usually within one business day. The event stays as it is until then.</p><div><button class="btn btn-dark btn-sm" data-cashless-on>Ask TicketRoom to switch on cashless</button></div>`;
  else action = html`<div><button class="btn btn-dark btn-sm" data-cashless-on>Switch on cashless</button></div>`;
  return html`<section class="callout warn stack mb-0" data-cashless-off><p class="mb-0"><strong>Cashless is off for this event.</strong> You can set up vendors now, but tills and wristbands only take payments once it is on.</p>${action}</section>`;
}
function wireCashlessOff(el, d, reload) {
  $("[data-cashless-on]", el)?.addEventListener("click", async () => {
    const e = d.event;
    if (!["published", "suspended"].includes(e.status)) {
      try { await patch(`${base()}/events/${e.id}`, { cashlessEnabled: true }); toast("Cashless is on for this event.", "good"); reload(); } catch (err) { toast(err.message, "bad"); }
      return;
    }
    const dlg = dialog("Switch on cashless", html`<form class="stack" data-cashless-form>
      <p class="mb-0">We'll send this to TicketRoom as a change request for <strong>${e.title}</strong>. Once it is approved, cashless is switched on: guests can top up wristbands and your vendors' tills can take payments. You'll get an email when it is decided, and you can follow it under Details.</p>
      <div class="field"><label for="cl-reason">Note for TicketRoom</label><textarea id="cl-reason" name="reason" rows="3" required minlength="10" maxlength="1000">We want to use cashless payments with vendors at this event.</textarea></div>
      <div class="row end"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary">Send for review</button></div></form>`, { sheet: true });
    onSubmit($("form", dlg), async (v) => {
      await post(`${base()}/events/${e.id}/change-requests`, { reason: v.reason, eventChanges: { cashlessEnabled: true } });
      dlg.close(); toast("Sent to TicketRoom for review.", "good"); reload();
    });
  });
}

async function vendorsTab(el, d, reload, opts = {}) {
  if (opts.vendor) return vendorPage(el, d, opts);
  const { vendors } = await get(`${base()}/events/${d.event.id}/vendors`);
  const edit = can("owner", "manager");
  const sum = (k) => vendors.reduce((n, v) => n + Number(v[k] || 0), 0);
  const tills = vendors.reduce((n, v) => n + liveTills(v), 0);
  const addBtn = edit ? html`<button class="btn btn-primary" data-add-vendor>Add vendor</button>` : "";
  const link = (v) => `#/events/${d.event.id}/vendors/${v.id}`;
  render(el, html`<div class="stack">${cashlessOff(d)}
    <div class="row between vend-intro"><p class="muted mb-0 grow">Stalls at your event take payment from guests' wristbands at their own tills. Add each vendor, invite their staff and register their tills here.</p>${vendors.length ? addBtn : ""}</div>
    ${vendors.length ? html`<div class="kpis kpis-5" data-vendor-kpis>
        <div class="kpi"><div class="k">Vendors</div><div class="v">${vendors.length}</div><div class="s">${vendors.filter((v) => v.status === "active").length} active</div></div>
        <div class="kpi"><div class="k">Tills active</div><div class="v">${tills}</div><div class="s">ready to take payments</div></div>
        <div class="kpi"><div class="k">Sales so far</div><div class="v">${moneyExact(sum("gross_cents"))}</div><div class="s">${plural(sum("sales"), "sale")}</div></div>
        <div class="kpi"><div class="k">Commission so far</div><div class="v">${moneyExact(sum("commission_cents"))}</div><div class="s">kept by TicketRoom</div></div>
        <div class="kpi"><div class="k">Owed to vendors</div><div class="v">${moneyExact(sum("owed_cents"))}</div><div class="s">not yet requested</div></div></div>
      <ul class="vendor-list" data-vendor-list>${vendors.map((v) => html`<li class="card vendor-row" data-vendor="${v.id}">
        <div class="vr-main"><h3><a href="${link(v)}">${v.name}</a></h3>${vendorSells(v) ? html`<p class="small muted mb-0">${vendorSells(v)}</p>` : ""}
          <div class="row vr-badges">${badge(v.status)}${v.products_count ? "" : html`<span class="badge warn">No menu yet</span>`}${v.terminals.length ? "" : html`<span class="badge warn">No till yet</span>`}</div></div>
        <dl class="vr-stats"><div><dt>Staff</dt><dd data-stat="staff">${v.members.length}</dd></div><div><dt>Tills</dt><dd data-stat="tills">${v.terminals.filter((t) => t.status !== "retired").length}</dd></div><div><dt>Menu items</dt><dd data-stat="menu">${v.products_count}</dd></div><div><dt>Sales</dt><dd data-stat="sales">${moneyExact(v.gross_cents)}</dd></div><div><dt>Commission</dt><dd data-stat="commission">${commissionText(v.commission_bps)}</dd></div></dl>
        <div class="vr-act"><a class="btn btn-ghost btn-sm" href="${link(v)}" data-manage="${v.id}">Manage</a></div></li>`)}</ul>`
    : html`<section class="card stack" data-vendor-guide><h3 class="mb-0">Get your vendors trading in three steps</h3>
        <ol class="steps-list vendor-steps"><li><span class="tick">1</span><div><strong>Add a vendor</strong><div class="small muted">Their name, what they sell and a contact person, who becomes the vendor manager.</div></div></li>
          <li><span class="tick">2</span><div><strong>Invite their staff</strong><div class="small muted">We email each person an invite. Managers look after the menu; cashiers take payments.</div></div></li>
          <li><span class="tick">3</span><div><strong>Register a till</strong><div class="small muted">You get a one-time key to enter on their phone or tablet at ticketroom.co.za/pos.</div></div></li></ol>
        ${edit ? html`<div>${addBtn}</div>` : html`<p class="small muted mb-0">Ask an owner or manager in your team to add vendors.</p>`}</section>`}</div>`);
  wireCashlessOff(el, d, reload);
  $$("[data-add-vendor]", el).forEach((b) => b.addEventListener("click", () => addVendorDialog(d, reload)));
}

function addVendorDialog(d, reload) {
  const dlg = dialog("Add vendor", html`<form class="stack" data-vendor-form>
    <div class="field"><label for="av-name">Vendor name</label><input id="av-name" name="name" required minlength="2" maxlength="100" autocomplete="organization" placeholder="e.g. Kasi Kitchen"></div>
    <div class="grid-2"><div class="field"><label for="av-cat">What they sell</label><select id="av-cat" name="category" required><option value="">Choose one</option>${Object.entries(VENDOR_CATEGORIES).map(([k, l]) => html`<option value="${k}">${l}</option>`)}</select></div>
      <div class="field"><label for="av-desc">Short description (optional)</label><input id="av-desc" name="description" maxlength="240" placeholder="e.g. Bunny chow and vetkoek"></div></div>
    <fieldset class="stack"><legend>Contact person</legend><p class="small muted mb-0">They become the vendor manager: we email them an invite to set up the menu and run their tills.</p>
      <div class="field"><label for="av-cname">Full name</label><input id="av-cname" name="contactName" required minlength="2" maxlength="120" autocomplete="off"></div>
      <div class="grid-2"><div class="field"><label for="av-cemail">Email</label><input id="av-cemail" name="contactEmail" type="email" required autocomplete="off"></div>
        <div class="field"><label for="av-cphone">Mobile</label><input id="av-cphone" name="contactPhone" type="tel" inputmode="tel" required autocomplete="off" placeholder="082 123 4567"></div></div></fieldset>
    <div class="field"><label for="av-till">First till name (optional)</label><input id="av-till" name="firstTill" maxlength="60" placeholder="e.g. Till 1"><span class="hint">Leave it empty to register tills later. The till key is shown once, straight after you add the vendor.</span></div>
    <p class="small muted mb-0">TicketRoom's standard vendor commission applies unless TicketRoom has agreed another rate with you. It shows on the vendor and on every settlement.</p>
    <div class="row end"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary">Add vendor</button></div></form>`, { sheet: true, wide: true });
  const f = $("form", dlg);
  onSubmit(f, async (v) => {
    const r = await post(`${base()}/events/${d.event.id}/vendors`, v);
    dlg.close();
    const who = v.contactName || v.contactEmail;
    toast(r.manager?.invited ? `${r.vendor.name} added. We emailed ${who} an invite.` : `${r.vendor.name} added. ${who} can sign in with their existing account.`, "good");
    const go = () => { location.hash = `#/events/${d.event.id}/vendors/${r.vendor.id}/${r.terminal ? "tills" : "staff"}`; };
    if (r.terminal) tillKeyDialog(r.terminal, go); else go();
  });
}

// The till key is shown once. It goes into the till at ticketroom.co.za/pos.
function tillKeyDialog(t, onClose) {
  const dlg = dialog("Till registered", html`<div class="stack" data-till-key>
    <p class="mb-0"><strong>${t.label}</strong> is ready. Copy the key now: <strong>it is shown only once.</strong></p>
    <div class="row"><input readonly class="mono small grow" value="${t.terminalKey}" aria-label="Till key" data-key><button type="button" class="btn btn-dark btn-sm" data-copy>Copy key</button></div>
    <ol class="small mb-0"><li>On the phone or tablet at the stall, open <strong>ticketroom.co.za/pos</strong>.</li><li>Sign in with a vendor staff account.</li><li>Paste or type the key under Terminal key and tap Activate. The till remembers it.</li></ol>
    <p class="small muted mb-0">If the key is lost or the device is stolen, suspend the till and register a new one.</p>
    <div class="row end"><button type="button" class="btn btn-primary" data-close>Done</button></div></div>`, { sheet: true, onClose });
  $("[data-copy]", dlg).addEventListener("click", async () => {
    const input = $("[data-key]", dlg);
    try { await navigator.clipboard.writeText(input.value); }
    catch { input.select(); document.execCommand?.("copy"); }
    toast("Till key copied.", "good");
  });
}

async function vendorPage(el, d, { vendor: vendorId, section = "staff" }) {
  const ev = d.event;
  const url = `${base()}/events/${ev.id}/vendors/${vendorId}`;
  const x = await get(url);
  const v = x.vendor;
  const edit = can("owner", "manager");
  const sec = VENDOR_SECTIONS.some(([k]) => k === section) ? section : "staff";
  const reload = () => eventWorkspace({ id: ev.id, tab: "vendors", vendor: vendorId, section: sec });
  const owed = v.owed_cents;
  const canSettle = can("owner", "finance") && owed > 0 && x.eventEnded;
  render(el, html`<div class="stack" data-vendor-page="${v.id}">
    <p class="mb-0"><a href="#/events/${ev.id}/vendors" data-back>Back to all vendors</a></p>
    ${cashlessOff(d)}
    <section class="card vendor-head"><div class="vh-main"><div class="row"><h2 class="mb-0">${v.name}</h2>${badge(v.status)}</div>
        ${vendorSells(v) ? html`<p class="small muted mb-0">${vendorSells(v)}</p>` : ""}
        <p class="small mb-0">${v.contact_name ? html`Contact: ${v.contact_name}${v.contact_phone ? html` · <a href="tel:${v.contact_phone}">${v.contact_phone}</a>` : ""}${v.contact_email ? html` · ${v.contact_email}` : ""} · ` : ""}${v.commission_bps ? `Commission: ${commissionText(v.commission_bps)}` : "No commission"}</p></div>
      <div class="vh-act row" data-vendor-actions>${edit ? html`<button class="btn btn-ghost btn-sm" data-vstatus="${v.status === "active" ? "suspended" : "active"}">${v.status === "active" ? "Suspend vendor" : "Reactivate vendor"}</button>` : ""}
        ${canSettle ? html`<button class="btn btn-primary btn-sm" data-vpay>Request settlement of ${moneyExact(owed)}</button>` : ""}</div>
      ${owed > 0 && !x.eventEnded && can("owner", "finance") ? html`<p class="small muted mb-0 vh-note">${moneyExact(owed)} owed so far. You can request settlement once the event ends.</p>` : ""}</section>
    <nav class="chips" aria-label="Vendor sections">${VENDOR_SECTIONS.map(([k, l]) => html`<a class="chip" href="#/events/${ev.id}/vendors/${v.id}/${k}" ${raw(k === sec ? 'aria-current="page"' : "")} data-vsec="${k}">${l}</a>`)}</nav>
    <div data-vsection="${sec}"></div></div>`);
  const box = $("[data-vsection]", el);
  $("[data-vstatus]", el)?.addEventListener("click", async (e) => {
    const s = e.currentTarget.dataset.vstatus;
    if (s === "suspended" && !(await confirmDialog("Suspend this vendor?", `${v.name}'s tills stop taking payments straight away. You can reactivate the vendor at any time.`, { confirm: "Suspend vendor", danger: true }))) return;
    try { await patch(url, { status: s }); toast(s === "active" ? "Vendor reactivated." : "Vendor suspended.", "good"); reload(); } catch (err) { toast(err.message, "bad"); }
  });
  $("[data-vpay]", el)?.addEventListener("click", async () => {
    if (!(await confirmDialog("Request settlement?", `We'll pay ${moneyExact(owed)} for ${v.name} into your bank account. You then settle with the vendor.`, { confirm: "Request settlement" }))) return;
    try { const r = await post(`${url}/payout`); toast(`Settlement ${r.payout.reference} requested for ${moneyExact(r.payout.amount_cents)}.`, "good"); reload(); } catch (err) { toast(err.message, "bad"); }
  });
  wireCashlessOff(el, d, reload);
  await ({ staff: vendorStaff, tills: vendorTills, menu: vendorMenu, sales: vendorSales, settlement: vendorSettlement })[sec](box, { ev, v, x, url, edit, reload });
}

function vendorStaff(box, { v, url, edit, reload }) {
  const roleText = { manager: "Manager", cashier: "Cashier" };
  render(box, html`<section class="card"><div class="card-title"><h3>Staff</h3>${edit ? html`<button class="btn btn-dark btn-sm" data-add-staff>Add staff</button>` : ""}</div>
    <p class="small muted">Managers look after the menu and can void sales; cashiers take payments. Everyone signs in at ticketroom.co.za/pos with their own account.</p>
    ${v.members.length ? html`<ul class="item-list">${v.members.map((m) => html`<li><div class="grow"><strong>${m.name}</strong><div class="small muted">${m.email}</div></div><span class="badge plain">${roleText[m.role] || m.role}</span>
      ${edit ? html`<button class="btn btn-ghost btn-sm" data-remove="${m.userId}" data-name="${m.name}">Remove</button>` : ""}</li>`)}</ul>` : empty("No staff yet. Add the people who will run the tills.")}</section>`);
  $("[data-add-staff]", box)?.addEventListener("click", () => {
    const dlg = dialog("Add staff", html`<form class="stack">
      <div class="field"><label for="vs-name">Full name (optional)</label><input id="vs-name" name="fullName" minlength="2" maxlength="120" autocomplete="off"></div>
      <div class="field"><label for="vs-email">Email</label><input id="vs-email" name="email" type="email" required autocomplete="off"><span class="hint">New people get an email to set a password.</span></div>
      <div class="field"><label for="vs-role">Role</label><select id="vs-role" name="role"><option value="cashier">Cashier: takes payments</option><option value="manager">Manager: also runs the menu and voids sales</option></select></div>
      <div class="row end"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary">Add staff</button></div></form>`, { sheet: true });
    onSubmit($("form", dlg), async (val) => {
      const r = await post(`${url}/members`, val);
      dlg.close(); toast(r.invited ? "Staff added. We emailed them an invite." : "Staff added.", "good"); reload();
    });
  });
  $$("[data-remove]", box).forEach((b) => b.addEventListener("click", async () => {
    if (!(await confirmDialog("Remove from this vendor?", `${b.dataset.name} can no longer use ${v.name}'s tills.`, { confirm: "Remove", danger: true }))) return;
    try { await del(`${url}/members/${b.dataset.remove}`); toast("Removed.", "good"); reload(); } catch (err) { toast(err.message, "bad"); }
  }));
}

function vendorTills(box, { ev, v, url, edit, reload }) {
  const list = v.terminals.filter((t) => t.status !== "retired");
  render(box, html`<section class="card"><div class="card-title"><h3>Tills</h3>${edit && v.status === "active" ? html`<button class="btn btn-dark btn-sm" data-add-till>Register till</button>` : ""}</div>
    <p class="small muted">Each phone or tablet that takes payments is a till. Register it here, then enter its key once at ticketroom.co.za/pos.</p>
    ${v.status !== "active" ? html`<p class="callout warn">This vendor is suspended, so its tills cannot take payments. Reactivate the vendor to register tills.</p>` : ""}
    ${list.length ? html`<ul class="item-list">${list.map((t) => html`<li data-till="${t.id}"><div class="grow"><strong>${t.label}</strong><div class="small muted">${t.lastSeenAt ? `Last seen ${fmtDateTime(t.lastSeenAt)}` : "Not used yet"}</div></div>${badge(t.status)}
      ${edit ? html`<button class="btn btn-ghost btn-sm" data-tstatus="${t.id}" data-s="${t.status === "active" ? "suspended" : "active"}">${t.status === "active" ? "Suspend" : "Reactivate"}</button>` : ""}</li>`)}</ul>` : empty("No tills yet.")}</section>`);
  $("[data-add-till]", box)?.addEventListener("click", () => {
    const dlg = dialog("Register till", html`<form class="stack">
      <div class="field"><label for="vt-label">Till name</label><input id="vt-label" name="label" required maxlength="60" placeholder="e.g. Till 2" value="${`Till ${list.length + 1}`}"><span class="hint">A name the stall's staff will recognise.</span></div>
      <div class="row end"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary">Register till</button></div></form>`, { sheet: true });
    onSubmit($("form", dlg), async (val) => {
      const r = await post(`${url}/terminals`, val);
      dlg.close(); tillKeyDialog(r.terminal, reload);
    });
  });
  $$("[data-tstatus]", box).forEach((b) => b.addEventListener("click", async () => {
    try { await patch(`${base()}/events/${ev.id}/terminals/${b.dataset.tstatus}`, { status: b.dataset.s }); toast(b.dataset.s === "active" ? "Till reactivated." : "Till suspended.", "good"); reload(); } catch (err) { toast(err.message, "bad"); }
  }));
}

async function vendorMenu(box, { v, url, edit, reload }) {
  if (!can("owner", "manager", "finance")) return render(box, html`<section class="card"><h3>Menu</h3><p class="muted mb-0">${plural(v.products_count, "item")} on sale. Owners, managers and finance in your team can see the menu.</p></section>`);
  const { products } = await get(`${url}/products`);
  render(box, html`<section class="card"><div class="card-title"><h3>Menu</h3>${edit ? html`<button class="btn btn-dark btn-sm" data-add-item>Add item</button>` : ""}</div>
    <p class="small muted">What the tills can sell, at these prices. The vendor manager can change it from the till too.${edit ? "" : " You can view the menu; owners and managers change it."}</p>
    ${products.length ? html`<ul class="item-list" data-menu>${products.map((p) => html`<li data-product="${p.id}"><div class="grow"><strong>${p.name}</strong><div class="small muted">${moneyExact(p.price_cents)}</div></div>${p.active ? "" : html`<span class="badge plain">Hidden</span>`}
      ${edit ? html`<button class="btn btn-ghost btn-sm" data-price="${p.id}">Edit price</button><button class="btn btn-ghost btn-sm" data-show="${p.id}" data-on="${p.active ? "" : "1"}">${p.active ? "Hide" : "Show"}</button>` : ""}</li>`)}</ul>` : empty("No menu items yet. The tills need at least one item to take payments.")}</section>`);
  const byId = (id) => products.find((p) => p.id === id);
  const priceForm = (p) => {
    const dlg = dialog(p ? `Edit price · ${p.name}` : "Add item", html`<form class="stack">
      ${p ? "" : html`<div class="field"><label for="mi-name">Item</label><input id="mi-name" name="name" required maxlength="60" placeholder="e.g. Bunny chow"></div>`}
      <div class="field"><label for="mi-price">Price (R)</label><input id="mi-price" name="price" required inputmode="decimal" placeholder="e.g. 85.00" value="${p ? (p.price_cents / 100).toFixed(2) : ""}"><span class="hint">From R1.00. New prices apply to the next sale.</span></div>
      <div class="row end"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary">${p ? "Save price" : "Add item"}</button></div></form>`, { sheet: true });
    onSubmit($("form", dlg), async (val) => {
      const cents = parseRand(val.price);
      if (cents === null || cents < 100) throw Object.assign(new Error("Enter a price of at least R1.00."), { details: { price: "Enter a price like 85.00." } });
      if (p) await patch(`${url}/products/${p.id}`, { priceCents: cents });
      else await post(`${url}/products`, { name: val.name, priceCents: cents });
      dlg.close(); toast(p ? "Price saved." : "Item added.", "good"); reload();
    });
  };
  $("[data-add-item]", box)?.addEventListener("click", () => priceForm(null));
  $$("[data-price]", box).forEach((b) => b.addEventListener("click", () => priceForm(byId(b.dataset.price))));
  $$("[data-show]", box).forEach((b) => b.addEventListener("click", async () => {
    try { await patch(`${url}/products/${b.dataset.show}`, { active: !!b.dataset.on }); toast(b.dataset.on ? "Item back on the menu." : "Item hidden from the tills.", "good"); reload(); } catch (err) { toast(err.message, "bad"); }
  }));
}

function vendorSales(box, { x }) {
  const s = x.summary;
  render(box, html`<section class="card stack"><h3 class="mb-0">Sales</h3>
    <div class="kpis"><div class="kpi"><div class="k">Today</div><div class="v">${moneyExact(x.today.grossCents)}</div><div class="s">${plural(x.today.sales, "sale")}</div></div>
      <div class="kpi"><div class="k">Overall</div><div class="v">${moneyExact(s.gross_cents)}</div><div class="s">${plural(s.confirmed_count, "sale")}</div></div>
      <div class="kpi"><div class="k">Commission</div><div class="v">${moneyExact(s.commission_cents)}</div><div class="s">${commissionText(x.vendor.commission_bps)}</div></div>
      <div class="kpi"><div class="k">Refunds and voids</div><div class="v">${moneyExact(s.reversed_cents)}</div><div class="s">${plural(x.refunds.length, "request")}</div></div></div>
    ${s.test_count ? html`<p class="small muted mb-0">${plural(s.test_count, "test sale")} (${moneyExact(s.test_gross_cents)}) are not counted.</p>` : ""}
    <div><h4>Recent sales</h4>${x.sales.length ? html`<div class="table-wrap"><table><thead><tr><th>Time</th><th>Sale</th><th>Till</th><th class="num">Amount</th><th>Status</th></tr></thead><tbody>${x.sales.map((r) => html`<tr><td>${fmtDateTime(r.created_at)}</td><td class="mono small">${r.reference}</td><td>${r.terminal}</td><td class="num">${moneyExact(r.total_cents)}</td><td>${badge(r.status)}${Number(r.test) ? html` <span class="badge plain">Test</span>` : ""}</td></tr>`)}</tbody></table></div>` : html`<p class="small muted mb-0">No sales yet.</p>`}</div>
    <div><h4>Refunds and voids</h4>${x.refunds.length ? html`<div class="table-wrap"><table><thead><tr><th>Requested</th><th>Sale</th><th>Reason</th><th class="num">Amount</th><th>Status</th></tr></thead><tbody>${x.refunds.map((r) => html`<tr><td>${fmtDateTime(r.created_at)}</td><td class="mono small">${r.sale_reference}</td><td>${r.reason}</td><td class="num">${moneyExact(r.amount_cents)}</td><td>${badge(r.status)}</td></tr>`)}</tbody></table></div>` : html`<p class="small muted mb-0">No refunds or voids.</p>`}</div></section>`);
}

function vendorSettlement(box, { x }) {
  const v = x.vendor;
  render(box, html`<section class="card stack"><h3 class="mb-0">Settlement</h3>
    <p class="small muted mb-0">After the event, TicketRoom pays the vendor's takings, less commission, into your bank account. You then settle with the vendor.</p>
    <div class="kpis"><div class="kpi"><div class="k">Owed now</div><div class="v">${moneyExact(v.owed_cents)}</div><div class="s">${v.owed_cents > 0 ? (x.eventEnded ? "ready to request" : "after the event ends") : "nothing to request"}</div></div>
      <div class="kpi"><div class="k">Being paid</div><div class="v">${moneyExact(v.in_flight_cents)}</div><div class="s">requested</div></div>
      <div class="kpi"><div class="k">Paid out</div><div class="v">${moneyExact(v.paid_cents)}</div><div class="s">to your bank account</div></div></div>
    <div><h4>History</h4>${x.payouts.length ? html`<div class="table-wrap"><table><thead><tr><th>Reference</th><th>Requested</th><th class="num">Amount</th><th>Status</th><th>Paid</th></tr></thead><tbody>${x.payouts.map((p) => html`<tr><td class="mono small">${p.reference}</td><td>${fmtDateTime(p.created_at)}</td><td class="num">${moneyExact(p.amount_cents)}</td><td>${badge(p.status)}</td><td>${p.paid_at ? fmtDate(p.paid_at) : ""}</td></tr>`)}</tbody></table></div>` : html`<p class="small muted mb-0">No settlements yet.</p>`}</div></section>`);
}

// Wristbands and the top-up and cash-out desk have their own tab.
async function wristbandsTab(el, d, reload) {
  render(el, html`<div class="stack">${cashlessOff(d)}<div id="bands"></div><div id="cdesk"></div></div>`);
  wireCashlessOff(el, d, reload);
  const jobs = [];
  if (FEATURES.tagRegistry) jobs.push(wristbands($("#bands", el), d, can("owner", "manager")));
  if (FEATURES.cashDesk && d.event.cashless_enabled && can("owner", "manager", "finance")) jobs.push(cashDeskCard($("#cdesk", el), el, d, reload));
  await Promise.all(jobs);
}

// Wristbands for this event: register the chip numbers of a box of bands in
// one go. The download is the only copy of each band's printed code and
// activation code. Shown only where the server offers it (features.tagRegistry).
async function wristbands(el, d, edit) {
  const { tags: list, counts } = await get(`${base()}/events/${d.event.id}/tags`);
  const n = (k) => counts[k] || 0;
  render(el, html`<section class="card mt"><h3>Wristbands</h3>
    <p class="small muted">${list.length ? `${list.length} registered: ${n("active")} linked to a ticket, ${n("assigned")} not linked yet, ${n("lost") + n("blocked")} blocked.` : "No wristbands registered yet."} Attendees link a band in their account with the code printed on it, or at your registration desk (Gate scanner, Tag desk).</p>
    ${edit ? html`<form class="stack" id="bf"><div class="field"><label for="bu">Chip numbers (UIDs), one per line</label><textarea id="bu" name="uids" rows="4" class="mono" placeholder="04A1B2C3D4E5F6"></textarea><span class="hint">Read them with the supplier's list or a phone's NFC reader. Up to 2000 at a time.</span></div>
      <button class="btn btn-dark">Register wristbands</button></form>` : ""}</section>`);
  if ($("#bf", el)) onSubmit($("#bf", el), async (v) => {
    const r = await post(`${base()}/events/${d.event.id}/tags`, { uids: String(v.uids || "").split(/\s+/).filter(Boolean) });
    const csv = ["chip_uid,band_code,activation_code", ...r.tags.map((t) => [t.payload.replace(/^UID:/, ""), t.displayCode, t.activationCode].join(","))].join("\n");
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: `wristbands-${r.batchId.slice(0, 8)}.csv` });
    a.click();
    toast(`${r.tags.length} wristbands registered. Keep the downloaded list safe: it is the only copy of the activation codes.`, "good");
    wristbands(el, d, edit);
  });
}

// Top-ups in person and the cash-out desk. Money taken at your desks is
// yours already, so it comes off what TicketRoom pays you for this event.
async function cashDeskCard(box, tab, d, reload) {
  const ctx = await get(`/api/cashdesk/events/${d.event.id}`);
  const s = ctx.settings;
  const edit = can("owner", "manager");
  render(box, html`<section class="card mt stack"><h3 class="mb-0">Top-up desk and cash-out</h3>
    <p class="small muted mb-0">Guests can top up their wristband at your desk with cash or on your card machine, and get what is left back in cash at the end. Your gate staff who manage wristbands can run the desk from the gate scanner (Top-up desk). Money taken at your desks comes off what TicketRoom pays you for this event.</p>
    <div class="row"><button class="btn btn-primary" data-desk>Open the top-up desk</button>
      ${edit ? html`<button class="btn ${s.cashoutDeskOpen ? "btn-danger" : "btn-dark"}" data-co="${s.cashoutDeskOpen ? "" : "1"}">${s.cashoutDeskOpen ? "Close the cash-out desk" : "Open the cash-out desk"}</button>` : ""}</div>
    <p class="small mb-0">Cash-out desk: <strong>${s.cashoutDeskOpen ? "open" : "closed"}</strong>. While it is open, guests can ask for their balance in cash and show a code at the desk.</p>
    ${edit ? html`<form class="row" id="capf"><label class="grow small" for="cap">Most one desk person can take in a day (R)</label><input id="cap" name="cap" inputmode="decimal" value="${s.deskDailyCapCents / 100}" style="max-width:9rem"><button class="btn btn-ghost btn-sm">Save</button></form>` : ""}</section>`);
  $("[data-desk]", box).addEventListener("click", () => deskApp(tab, d.event.id, { onBack: reload, backLabel: "Back to Wristbands & desk" }));
  $("[data-co]", box)?.addEventListener("click", async (e) => {
    try { await put(`${base()}/events/${d.event.id}/cashdesk`, { cashoutDeskOpen: !!e.target.dataset.co }); toast(e.target.dataset.co ? "Cash-out desk open." : "Cash-out desk closed.", "good"); cashDeskCard(box, tab, d, reload); } catch (err) { toast(err.message, "bad"); }
  });
  if ($("#capf", box)) onSubmit($("#capf", box), async (v) => { await put(`${base()}/events/${d.event.id}/cashdesk`, { deskDailyCapCents: parseRand(v.cap) }); toast("Desk limit saved.", "good"); });
}

// The poster of a live event: changes at once, no review. TicketRoom staff see
// each change and can put the earlier poster back.
const POSTER_HINT = html`Best at <strong>1920 × 1080 pixels</strong> (16:9, landscape), JPEG or WebP, under 2 MB. Keep the name, date and venue in the middle so phones never cut them off.`;
function posterCard(e) {
  return html`<section class="card poster-card mb">
    <div class="poster-now">${e.image_upload_id ? html`<img src="/media/${e.image_upload_id}" alt="Current poster" loading="lazy">` : html`<span class="small muted">No poster yet</span>`}</div>
    <div class="stack">
      <h3 class="mb-0">Poster</h3>
      <p class="small mb-0">A new poster shows on your event page straight away. No review needed.</p>
      <div class="row"><label class="btn btn-primary btn-sm">${e.image_upload_id ? "Change poster" : "Add poster"}<input type="file" accept="image/png,image/jpeg,image/webp" class="sr-only" data-poster-file></label><span class="small muted" data-poster-status role="status"></span></div>
      <p class="tiny muted mb-0">${POSTER_HINT}</p>
      <a class="small" href="#/posters/${e.id}">${svgIcon("image", 14)} Make one from a free template</a>
    </div></section>`;
}
function wirePosterCard(el, e, reload) {
  const input = $("[data-poster-file]", el), status = $("[data-poster-status]", el);
  input?.addEventListener("change", async () => {
    const file = input.files[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { toast("That image is larger than 2 MB. Save it as a JPEG or WebP and try again.", "bad"); input.value = ""; return; }
    input.disabled = true; status.textContent = "Uploading…";
    try {
      const up = await api("POST", `${base()}/uploads`, undefined, { raw: file, headers: { "content-type": file.type } });
      await put(`${base()}/events/${e.id}/poster`, { imageUploadId: up.uploadId });
      toast("Poster updated. It's on your event page now.", "good");
      reload();
    } catch (err) { toast(err.message, "bad"); status.textContent = ""; input.disabled = false; input.value = ""; }
  });
}

async function detailsTab(el, d, reload) {
  if (!can("owner", "manager")) return render(el, html`<p class="muted">You have view-only access.</p>`);
  const reviewRequired = ["published", "suspended"].includes(d.event.status);
  const pending = d.eventChangeRequests?.find((r) => r.status === "pending");
  const history = (d.eventChangeRequests || []).filter((r) => r.status !== "pending").slice(0, 5);
  const fields = { preregEnabled: "Pre-registration", waitlistEnabled: "Waitlist", title: "Event name", summary: "Summary", description: "Description", videoUrl: "Event video", category: "Category", venueName: "Venue", address: "Street address", city: "City", province: "Province", format: "How it runs", schedule: "Daily calendar", startsAt: "Starts", endsAt: "Ends", capacity: "Capacity", salesStartAt: "Sales open", salesEndAt: "Sales close", doorsOpenAt: "Doors open", parkRideInfo: "Park and ride details", parkRideUrl: "Park and ride link", prohibitedItems: "Prohibited items", ticketGroups: "Ticket groups", refundPolicy: "Refund policy", accessibilityInfo: "Accessibility", ageRestriction: "Age restriction", transfersEnabled: "Ticket transfers", attendeeNamesRequired: "Guest names required", resaleEnabled: "Fan resale", cashlessEnabled: "Cashless", isFree: "Free event", serviceFeePayer: "Service fee payer", ageGroups: "Audience", lineup: "Line-up", presaleQueueEnabled: "Presale queue", imageUploadId: "Poster image", locationMode: "Type of location", lat: "Map pin", lng: "Map pin", placeId: "Google place", locationInfo: "Arrival details", secretLocation: "Secret venue", revealAt: "Venue told on" };
  const changeValue = (v) => typeof v === "string" ? v : JSON.stringify(v);
  const changesList = (r) => html`<ul class="small">${Object.entries(r.changes?.event || {}).map(([k, v]) => html`<li><strong>${fields[k] || k}:</strong> ${changeValue(r.before?.event?.[k]) || "none"} to ${changeValue(v) || "none"}</li>`)}${r.changes?.ticketType ? html`<li><strong>${r.changes.ticketType.id ? "Ticket type" : "New ticket type"}:</strong> ${Object.entries(r.changes.ticketType.changes || {}).map(([k, v]) => `${k}: ${changeValue(r.before?.ticketType?.fields?.[k]) || "none"} to ${changeValue(v)}`).join(" · ")}</li>` : ""}</ul>`;
  render(el, html`${reviewRequired ? posterCard(d.event) : ""}${reviewRequired && pending ? html`<section class="card stack"><div class="row between"><h3 class="mb-0">Change request awaiting review</h3>${badge("pending")}</div><p class="mb-0">${pending.request_reason}</p>${changesList(pending)}<p class="small muted mb-0">The live event remains unchanged until an admin completes the review.</p><button class="btn btn-ghost btn-sm" data-withdraw>Withdraw request</button></section>` : ""}
    ${reviewRequired && !pending ? html`<div class="card stack"><p class="callout mb-0">Changes to this live event are reviewed by TicketRoom before they appear publicly. We check the event details, ticket inventory, buyer impact and compliance. If a date or venue changes after tickets have been issued, holders are emailed after approval.</p><div class="field"><label for="event-change-reason">Why do these changes need to be made?</label><textarea id="event-change-reason" required minlength="10" maxlength="1000" rows="3" placeholder="Explain the change and give relevant supporting details for the admin review."></textarea></div>${eventForm(d.event, "Submit changes for admin review")}</div>` : ""}
    ${!reviewRequired ? html`<div class="card">${eventForm(d.event, "Save changes")}</div>` : ""}
    ${history.length ? html`<section class="card mt"><h3>Earlier change requests</h3>${history.map((r) => html`<details class="card flat"><summary>${badge(r.status)} · ${fmtDateTime(r.created_at)}</summary><p class="small mt">${r.request_reason}</p>${changesList(r)}${r.review_note ? html`<p class="small mb-0"><strong>Admin note:</strong> ${r.review_note}</p>` : ""}</details>`)}</section>` : ""}`);
  const f = $("#evf");
  if (reviewRequired) wirePosterCard(el, d.event, reload);
  if (f) {
    wireUpload(f); wireAgeGroups(f); wireTicketGroups(f); wireSchedule(f); MAPS.wireVenuePicker(f, d.event, base());
    // On a live event the poster changes with the button above, straight away, not through review.
    if (reviewRequired) { const pf = $("#img", f)?.closest(".field"); pf?.parentNode.removeChild(pf); }
    onSubmit(f, async (v) => {
      const changes = eventPayload(v);
      if (reviewRequired) {
        const reasonText = $("#event-change-reason", el).value.trim();
        if (reasonText.length < 10) throw Object.assign(new Error("Please explain why the changes are needed."), { details: { reason: "Use at least 10 characters." } });
        await post(`${base()}/events/${d.event.id}/change-requests`, { reason: reasonText, eventChanges: changes });
        toast("Sent for admin review. The live event is unchanged until approval.", "good");
      } else {
        await patch(`${base()}/events/${d.event.id}`, changes); toast("Saved.", "good");
      }
      reload();
    });
  }
  $("[data-withdraw]", el)?.addEventListener("click", async () => {
    if (!(await confirmDialog("Withdraw this request?", "The live event will stay as it is. You can then submit a corrected request.", { confirm: "Withdraw" }))) return;
    await post(`${base()}/events/${d.event.id}/change-requests/${pending.id}/withdraw`, {}); toast("Request withdrawn.", "good"); reload();
  });
}

// ---------------- marketing ----------------
async function marketing() {
  const [{ campaigns }, aud, evs] = await Promise.all([get(`${base()}/campaigns`), get(`${base()}/marketing/audience`), get(`${base()}/events`)]);
  const cfg = await get("/api/config");
  render(main, html`${head("Marketing", "Email the people who booked with you. Only those who ticked the box to hear from you are included. That is what POPIA requires, and it keeps people happy to read your mail.", can("owner", "manager", "marketing") ? html`<button class="btn btn-primary" data-new>New campaign</button>` : "")}
    ${pendingBanner()}
    <div class="kpis"><div class="kpi"><div class="k">Ticket holders</div><div class="v">${aud.ticketHolders}</div><div class="s">all your events</div></div>
      <div class="kpi"><div class="k">Email audience</div><div class="v">${aud.emailOptIns}</div><div class="s">opted in to your email</div></div>
      <div class="kpi" data-feature="sms"><div class="k">SMS audience</div><div class="v">${aud.smsOptIns}</div><div class="s">opted in, with a mobile number</div></div>
      <div class="kpi"><div class="k">Campaigns sent</div><div class="v">${campaigns.filter((c) => c.status === "sent").length}</div><div class="s">limit 10 per day${FEATURES.promote ? ", none for promoted events" : ""}</div></div></div>
    ${cfg.messaging.email === "log" || cfg.messaging.sms === "log" ? html`<p class="callout warn mt"><strong>Delivery is simulated in this environment.</strong> Messages are queued and recorded but not sent until an email/SMS gateway is connected.</p>` : ""}
    <section class="card mt"><h2>Campaigns</h2>${campaigns.length ? html`<div class="table-wrap"><table><thead><tr><th>Name</th><th>Channel</th><th>Status</th><th class="num">Recipients</th><th class="num">Delivered</th><th>Date</th><th></th></tr></thead><tbody>
      ${campaigns.map((c) => html`<tr><td><strong>${c.name}</strong>${c.subject ? html`<div class="small muted">${c.subject}</div>` : ""}</td><td>${c.channel.toUpperCase()}</td><td>${badge(c.status)}</td><td class="num">${c.recipients_count}</td><td class="num">${c.delivered_count}</td>
        <td>${c.sent_at ? fmtDateTime(c.sent_at) : c.scheduled_at ? `Scheduled ${fmtDateTime(c.scheduled_at)}` : fmtDate(c.created_at)}</td><td>${["draft", "scheduled"].includes(c.status) ? html`<button class="btn btn-ghost btn-sm" data-open="${c.id}">Open</button>` : ""}</td></tr>`)}</tbody></table></div>` : empty("No campaigns yet.")}</section>`);
  const open = (c = null) => campaignDialog(c, evs, marketing);
  $("[data-new]")?.addEventListener("click", () => open());
  $$("[data-open]").forEach((b) => b.addEventListener("click", () => open(campaigns.find((c) => c.id === b.dataset.open))));
}

// opts.eventId: a campaign for one event (the Promote tab), its audience fixed.
// opts.channel picks email or SMS; opts.promoted adds the event link to the message.
function campaignDialog(c, evs, done, opts = {}) {
  const fixed = opts.eventId ? evs.find((e) => e.id === opts.eventId) : null;
  const channel = c?.channel || opts.channel || "email";
  const starter = opts.promoted && !c ? (channel === "sms" ? `Hi {{first_name}}, ${fixed?.title || "our event"} is coming up. Get your tickets: {{event_link}}` : `Hi {{first_name}},\n\n${fixed?.title || "Our event"} is coming up and we'd love to see you there.\n\nGet your tickets: {{event_link}}`) : "";
  const hintEmail = `Use {{first_name}} to personalise${opts.promoted ? " and {{event_link}} for your tracked ticket link (added at the end if you leave it out)" : ""}. An unsubscribe link and your organisation name are added automatically.`;
  const dlg = dialog(c ? c.name : opts.promoted ? `New ${channel === "sms" ? "SMS" : "email"} campaign` : "New campaign", html`<form class="stack" id="cf">
    <div class="grid-2"><div class="field"><label for="cn">Campaign name (internal)</label><input id="cn" name="name" required value="${c?.name || ""}"></div>
      <div class="field"><label for="cc">Channel</label><select id="cc" name="channel" ${raw(c || opts.channel ? "disabled" : "")}><option value="email" ${raw(channel === "email" ? "selected" : "")}>Email</option>${FEATURES.sms ? html`<option value="sms" ${raw(channel === "sms" ? "selected" : "")}>SMS</option>` : ""}</select></div></div>
    <div class="field" id="subj"><label for="cs">Email subject</label><input id="cs" name="subject" maxlength="150" value="${c?.subject || ""}"></div>
    <div class="field"><label for="cb">Message</label><textarea id="cb" name="body" required maxlength="5000" rows="6">${c?.body || starter}</textarea><span class="hint" id="cbh"></span></div>
    ${fixed ? html`<p class="small muted mb-0">Audience: people who booked for <strong>${fixed.title}</strong> and opted in to hear from you.</p>`
      : html`<fieldset class="field"><legend class="label">Audience: people who bought tickets to…</legend>
      <div class="stack">${evs.map((e) => html`<label class="check"><input type="checkbox" name="ev_${e.id}" ${raw(c?.audience?.eventIds?.includes(e.id) ? "checked" : "")}><span>${e.title} <span class="muted small">${fmtDate(e.starts_at)}</span></span></label>`)}</div><span class="hint">Leave all unticked to include every event.${FEATURES.promote ? " Pick only a promoted event for no daily limit and SMS." : ""}</span></fieldset>`}
    <div class="row"><button class="btn btn-dark" type="submit">Save draft</button></div></form>
    <div id="pv" class="mt"></div>`, { wide: true, onClose: done });
  const form = $("#cf", dlg);
  const chan = () => (form.elements.channel.disabled ? channel : form.elements.channel.value);
  const sync = () => { const sms = chan() === "sms"; $("#subj", dlg).classList.toggle("hidden", sms); $("#cbh", dlg).textContent = sms ? `${form.elements.body.value.length}/300 characters. Your name and an opt-out link are added automatically.` : hintEmail; };
  form.elements.channel.addEventListener("change", sync); form.elements.body.addEventListener("input", sync); sync();
  let current = c;
  const payload = (v) => ({ name: v.name, channel: current?.channel || chan(), subject: v.subject, body: v.body, eventIds: fixed ? [fixed.id] : evs.filter((e) => v[`ev_${e.id}`]).map((e) => e.id) });
  const preview = async () => {
    const p = await get(`${base()}/campaigns/${current.id}/preview`);
    const smsCost = p.segments ? (p.estimatedCostCents != null ? ` · est. ${moneyExact(p.estimatedCostCents)}` : " · SMS cost not set on this site") : "";
    render($("#pv", dlg), html`<div class="card flat"><div class="card-title"><h3>Preview</h3><span class="small muted">${p.recipients} recipient${p.recipients === 1 ? "" : "s"}${p.segments ? ` · ${p.segments} SMS segment${p.segments === 1 ? "" : "s"} each` : ""}${smsCost}</span></div>
      ${p.promotion ? html`<p class="small callout good">Promoted event${p.promotion.test ? " (TEST)" : ""}: no daily limit, and a tracking link is made when it goes out so you can see what it sells.</p>` : ""}
      ${p.preview.subject ? html`<p><strong>${p.preview.subject}</strong></p>` : ""}<div class="prose small">${p.preview.body}</div>
      <div class="row mt"><button class="btn btn-ghost btn-sm" data-test>Send test to me</button><label class="sr-only" for="sat">Schedule for</label><input type="datetime-local" id="sat" class="grow"><button class="btn btn-ghost btn-sm" data-sched>Schedule</button><button class="btn btn-primary btn-sm" data-send>Send now</button></div></div>`);
    $("[data-test]", dlg).addEventListener("click", async () => { try { const r = await post(`${base()}/campaigns/${current.id}/test`); toast(`Test queued to ${r.sentTo}.`, "good"); } catch (err) { toast(err.message, "bad"); } });
    $("[data-send]", dlg).addEventListener("click", async () => {
      if (!(await confirmDialog("Send campaign?", `This sends to ${plural(p.recipients, "person", "people")} now. It can't be recalled.`, { confirm: "Send now" }))) return;
      try { const r = await post(`${base()}/campaigns/${current.id}/send`, {}); toast(`Sent to ${plural(r.campaign.recipients_count, "recipient")}.`, "good"); dlg.close(); } catch (err) { toast(err.message, "bad"); }
    });
    $("[data-sched]", dlg).addEventListener("click", async () => {
      const at = $("#sat", dlg).value; if (!at) return toast("Pick a date and time.", "bad");
      try { await post(`${base()}/campaigns/${current.id}/send`, { scheduledAt: toIso(at) }); toast("Scheduled.", "good"); dlg.close(); } catch (err) { toast(err.message, "bad"); }
    });
  };
  onSubmit(form, async (v) => {
    const body = payload(v);
    const r = current ? await patch(`${base()}/campaigns/${current.id}`, body) : await post(`${base()}/campaigns`, body);
    current = r.campaign; toast("Draft saved.", "good"); await preview();
  });
  if (c) preview();
}

// ---------------- Promote ----------------
// One payment promotes one event until it ends: unlimited email campaigns,
// SMS when it is switched on, a post on TicketRoom's socials, and results for
// every campaign. Bought by card (or from the available balance) right here.
const PROMOTE_INCLUDES = (sms) => [
  ["Unlimited email campaigns", "Email everyone who booked with you and asked to hear from you, as often as you like, until the event ends. No daily limit."],
  ["SMS campaigns", sms ? "Text the same opted-in crowd. Each SMS holds up to 160 characters and carries an opt-out link." : "Text your opted-in crowd as soon as TicketRoom switches SMS on. Email works from day one."],
  ["Your event on our socials", "Send us a caption, the dates you want and your links. We post it on TicketRoom's social media and tell you when it is live."],
  ["Results you can trust", "Messages sent, clicks, tickets and revenue for every campaign, day by day. We only show what we can measure."],
  ["Quick cash-out", "Pay by card, or straight from your available ticket balance. No invoice, no waiting."],
];
const PROMOTE_FAQ = (r) => [
  ["Who gets my messages?", "Only people who bought tickets from you and ticked the box to hear from you. Every message has an unsubscribe or opt-out link, as POPIA requires."],
  ["Is there really no limit?", `No limit on how many campaigns you send while Promote runs. To protect your crowd from floods, at most ${r.hourlyLimit || 6} campaigns go out per hour.`],
  ["When does it end?", "When your event ends. It is a once-off payment: nothing renews and nothing is charged again."],
  ["What if my event is cancelled?", "TicketRoom refunds the package to the card or balance you paid from."],
];

async function promoteTab(el, d, reload) {
  const r = await get(`${base()}/events/${d.event.id}/promotion`);
  const p = r.promotion;
  const paid = p && p.paid_at;
  if (!paid) return promoteOffer(el, d, r, reload);
  render(el, html`${promoteStatus(r)}<div id="pm-tools"></div><div id="pm-social"></div><div id="pm-stats"></div>`);
  if (p.status === "active") promoteTools($("#pm-tools", el), d, r, reload);
  promoteSocial($("#pm-social", el), d, r, reload);
  promoteStats($("#pm-stats", el), d, r);
}

function promoteOffer(el, d, r, reload) {
  const p = r.promotion, price = moneyExact(r.priceCents);
  const bal = r.methods.balance;
  const balOk = bal && bal.availableCents >= r.priceCents;
  const waiting = p?.status === "pending_payment" && r.payment?.status === "pending";
  const declined = p?.status === "pending_payment" && ["failed", "cancelled"].includes(r.payment?.status);
  render(el, html`<section class="promote-offer" aria-labelledby="pm-h">
      <div class="promote-pitch"><span class="tk-label">Promote</span><h2 id="pm-h">Email and SMS for your event</h2>
        <p class="lead mb-0">Send campaigns to customers who opted in and request a post on TicketRoom’s social accounts. Track messages, clicks, ticket sales and revenue for <strong>${d.event.title}</strong>.</p>
        <p class="small mb-0">${r.audience.emailOptIns} ${r.audience.emailOptIns === 1 ? "person has" : "people have"} opted in to your email${r.sms.ready ? html` and ${r.audience.smsOptIns} to SMS` : ""} for this event so far. Everyone who books from now on can opt in too.</p></div>
      <div class="promote-price"><div class="promote-amount">${price}</div><div class="small">once off, until ${fmtDate(d.event.ends_at)}</div>
        ${r.methods.cardTest ? html`<p class="promote-test small mb-0"><strong>Test mode.</strong> A practice payment: no real money moves and the package is marked TEST.</p>` : ""}
        <div class="stack" data-buy>
          ${r.canBuy && r.methods.card ? html`<button class="btn btn-primary btn-block" data-pay="card">Pay ${price} by card</button>` : ""}
          ${r.canBuy && bal ? html`<button class="btn ${r.methods.card ? "btn-outline-light" : "btn-primary"} btn-block" data-pay="balance" ${raw(balOk ? "" : "disabled")}>Pay from my balance</button>
            <span class="tiny">${balOk ? `${moneyExact(bal.availableCents)} available to pay out. ${price} comes off it straight away.` : `Your available balance is ${moneyExact(bal.availableCents)}. Money from an event becomes available after it ends.`}</span>` : ""}
        </div></div>
    </section>
    ${waiting ? html`<p class="callout mt" role="status">We're waiting for the payment provider to confirm your payment. This page updates by itself.</p>` : ""}
    ${declined ? html`<p class="callout warn mt" role="status">Your last payment didn't go through, so nothing was charged. You can try again.</p>` : ""}
    ${r.blocked ? html`<p class="callout warn mt">${r.blocked.message}</p>` : !r.canBuy ? html`<p class="callout mt">Ask your organisation's owner, a manager or a marketing team member to buy Promote.</p>`
      : !r.methods.card && !bal ? html`<p class="callout warn mt">Card payments aren't switched on yet. Ask TicketRoom, or the owner can pay from the balance.</p>` : ""}
    <section class="card mt"><h3>What's included</h3><ul class="promote-includes">${PROMOTE_INCLUDES(r.sms.ready).map(([t, s]) => html`<li><strong>${t}</strong><span>${s}</span></li>`)}</ul></section>
    <section class="card mt"><h3>Good to know</h3><dl class="promote-faq">${PROMOTE_FAQ(r).map(([q, a]) => html`<dt>${q}</dt><dd>${a}</dd>`)}</dl>
      <p class="small muted mb-0">Without Promote you can still send up to 10 email campaigns a day from Marketing, free.</p></section>`);
  $$("[data-pay]", el).forEach((b) => b.addEventListener("click", async () => {
    const method = b.dataset.pay;
    if (method === "balance" && !(await confirmDialog("Pay from your balance?", `${price} comes off your available balance now and Promote starts straight away.`, { confirm: `Pay ${price}` }))) return;
    $$("[data-pay]", el).forEach((x) => { x.disabled = true; });
    b.setAttribute("aria-busy", "true");
    try {
      const res = await post(`${base()}/events/${d.event.id}/promotion/checkout`, { method });
      if (res.payment?.redirectUrl) { location.href = res.payment.redirectUrl; return; }
      toast("Promote is on. Your receipt is on its way by email.", "good"); reload();
    } catch (err) { toast(err.message, "bad"); $$("[data-pay]", el).forEach((x) => { x.disabled = false; }); b.removeAttribute("aria-busy"); }
  }));
  // Back from the payment page before the provider's confirmation: look again shortly.
  if (waiting) setTimeout(() => { if (location.hash.endsWith(`/events/${d.event.id}/promote`)) reload(); }, 3000);
}

function promoteStatus(r) {
  const p = r.promotion;
  const how = p.paid_with === "balance" ? "from your balance" : "by card";
  const state = p.status === "active" ? html`Promoted until <strong>${fmtDateTime(p.ends_at)}</strong>` : p.status === "refunded" ? html`Refunded${p.refunded_at ? ` on ${fmtDate(p.refunded_at)}` : ""}` : html`Ended ${fmtDate(p.ends_at)}`;
  return html`<section class="card promote-status" aria-label="Promote status"><div class="row between"><div class="row">${badge(p.status)}${p.test ? html`<span class="badge amber" title="Paid in test mode: no real money moved">TEST</span>` : ""}<span>${state}</span></div>
      <span class="small muted">Ref <span class="mono">${p.reference}</span> · ${moneyExact(p.price_cents)} paid ${how} on ${fmtDate(p.paid_at)}</span></div>
    ${p.test ? html`<p class="small muted mb-0 mt">This package was bought with a practice payment. Everything works, but no real money moved and it is not counted as revenue.</p>` : ""}
    ${p.refund_status && p.refund_status !== "completed" ? html`<p class="callout mt mb-0">A refund of this package is in progress.</p>` : ""}</section>`;
}

function promoteTools(el, d, r, reload) {
  const editable = can("owner", "manager", "marketing");
  const smsOk = r.sms.ready;
  render(el, html`<section class="card mt"><div class="card-title"><h3>Campaigns for this event</h3><a href="#/marketing" class="small">All campaigns</a></div>
    <p class="small muted">Goes to the ${r.audience.emailOptIns} ${r.audience.emailOptIns === 1 ? "person" : "people"} who opted in to your email${smsOk ? ` and ${r.audience.smsOptIns} to SMS` : ""} for ${d.event.title}. No daily limit while Promote runs. Each campaign gets its own tracking link, so you can see what it sold.</p>
    ${editable ? html`<div class="row"><button class="btn btn-primary" data-new="email">New email campaign</button>${smsOk ? html`<button class="btn btn-dark" data-new="sms">New SMS campaign</button>` : ""}</div>` : html`<p class="muted mb-0">Your role can view results but not send campaigns.</p>`}
    ${smsOk ? html`<p class="tiny muted mt mb-0">${r.sms.costPerSegmentCents ? `Each SMS segment (160 characters) costs about ${moneyExact(r.sms.costPerSegmentCents)}. You see the estimate before you send.` : "SMS sending is on. The cost per SMS isn't set on this site yet, so no cost estimate is shown. Check with TicketRoom before a big send."}</p>`
      : html`<p class="tiny muted mt mb-0">SMS campaigns open up here as soon as TicketRoom switches SMS on.</p>`}</section>`);
  $$("[data-new]", el).forEach((b) => b.addEventListener("click", () => campaignDialog(null, [d.event], reload, { eventId: d.event.id, channel: b.dataset.new, promoted: true })));
}

function promoteSocial(el, d, r, reload) {
  const p = r.promotion, req = p.social_request;
  const steps = [["requested", "Request sent"], ["scheduled", "Scheduled"], ["posted", "Live"]];
  const at = steps.findIndex(([k]) => k === p.social_status);
  const canAsk = p.status === "active" && p.social_status !== "posted" && can("owner", "manager", "marketing");
  render(el, html`<section class="card mt" aria-labelledby="soc-h"><div class="card-title"><h3 id="soc-h">TicketRoom socials</h3>${p.social_status ? badge(p.social_status) : ""}</div>
    ${p.social_status ? html`<ol class="promote-steps">${steps.map(([k, l], i) => html`<li class="${i <= at ? "done" : ""}">${l}</li>`)}</ol>` : html`<p class="small muted">Tell us what to post and when. We use your event poster unless you add other pictures.</p>`}
    ${p.social_notes ? html`<p class="small"><strong>From TicketRoom:</strong> ${p.social_notes}</p>` : ""}
    ${p.social_links?.length ? html`<p class="small mb-0">Your post: ${p.social_links.map((u) => html`<a href="${u}" target="_blank" rel="noopener">${u}</a> `)}</p>` : ""}
    ${canAsk ? html`<form class="stack mt" id="socf">
      <div class="field"><label for="sc">Caption</label><textarea id="sc" name="caption" required maxlength="2200" rows="4" placeholder="What should the post say? Keep it short and lively.">${req?.caption || ""}</textarea></div>
      <div class="grid-2"><div class="field"><label for="sd">Preferred dates <span class="muted">(optional)</span></label><input id="sd" name="preferredDates" maxlength="200" value="${req?.preferredDates || ""}" placeholder="e.g. Friday 7 Nov, and again the day before"></div>
        <div class="field"><label for="sl">Links <span class="muted">(optional, one per line)</span></label><textarea id="sl" name="links" rows="2" placeholder="https://instagram.com/yourpage">${(req?.links || []).join("\n")}</textarea></div></div>
      <div class="row">${r.poster ? html`<img class="promote-thumb" src="${r.poster}" alt="Your event poster">` : ""}
        <label class="check"><input type="checkbox" name="usePoster" ${raw(r.poster ? "checked" : "disabled")}><span>${r.poster ? "Use my event poster" : "No poster on this event yet. Add one under Details, or add pictures here."}</span></label></div>
      <div class="field"><label for="si">More pictures <span class="muted">(optional, up to 3)</span></label><input id="si" type="file" accept="image/png,image/jpeg,image/webp" multiple><span class="hint">PNG, JPEG or WebP, up to 2 MB each.</span></div>
      <button class="btn btn-dark">${p.social_status ? "Update my request" : "Send my request"}</button></form>` : ""}</section>`);
  const f = $("#socf", el);
  if (!f) return;
  onSubmit(f, async (v) => {
    const ids = [];
    for (const file of [...$("#si", f).files].slice(0, 3)) {
      if (file.size > 2 * 1024 * 1024) throw Object.assign(new Error(`${file.name} is larger than 2 MB.`), { details: {} });
      ids.push((await api("POST", `${base()}/uploads`, undefined, { raw: file, headers: { "content-type": file.type } })).uploadId);
    }
    const links = String(v.links || "").split(/\s+/).map((x) => x.trim()).filter(Boolean);
    await post(`${base()}/events/${d.event.id}/promotion/social`, { caption: v.caption, preferredDates: v.preferredDates || undefined, links, usePoster: !!v.usePoster, imageUploadIds: ids });
    toast("Request sent. We'll let you know when it is scheduled.", "good"); reload();
  });
}

function promoteStats(el, d, r) {
  const a = r.analytics, t = a.totals;
  render(el, html`<section class="card mt" aria-labelledby="pst-h"><div class="card-title"><h3 id="pst-h">Results</h3><span class="small muted">From the campaigns sent with Promote</span></div>
    <div class="kpis"><div class="kpi"><div class="k">Messages sent</div><div class="v">${(t.emailsSent + t.smsSent).toLocaleString("en-ZA")}</div><div class="s">${t.campaignsSent} campaign${t.campaignsSent === 1 ? "" : "s"} · ${t.emailsSent} email${r.sms.ready ? `, ${t.smsSent} SMS` : ""}</div></div>
      <div class="kpi"><div class="k">Clicks</div><div class="v">${t.clicks.toLocaleString("en-ZA")}</div><div class="s">on campaign links</div></div>
      <div class="kpi"><div class="k">Tickets</div><div class="v">${t.tickets.toLocaleString("en-ZA")}</div><div class="s">${t.orders} order${t.orders === 1 ? "" : "s"} through campaign links</div></div>
      <div class="kpi"><div class="k">Revenue</div><div class="v">${moneyExact(t.revenueCents)}</div><div class="s">ticket sales through campaign links</div></div></div>
    <p class="tiny muted mt mb-0">Opens are not tracked: TicketRoom doesn't hide tracking pixels in emails. Clicks count each time someone opens a campaign link.${t.testOrders ? ` ${t.testOrders} test order${t.testOrders === 1 ? "" : "s"} came through campaign links and ${t.testOrders === 1 ? "is" : "are"} left out of these figures.` : ""}${t.notDelivered ? ` ${t.notDelivered} message${t.notDelivered === 1 ? " was" : "s were"} not delivered (unsubscribed or bounced).` : ""}</p>
    <div class="grid-2 mt"><div><h4 class="small">Messages sent per day</h4><div class="chart-wrap">${barChart(a.daily, { label: (x) => x.day.slice(8), value: (x) => x.messages, title: "Messages sent per day, last 30 days", tickEvery: 5, height: 150 })}</div></div>
      <div><h4 class="small">Tickets per day</h4><div class="chart-wrap">${barChart(a.daily, { label: (x) => x.day.slice(8), value: (x) => x.allTickets, title: "Tickets sold per day for this event, last 30 days", tickEvery: 5, height: 150 })}</div><p class="tiny muted mb-0">All sales for the event. ${a.daily.reduce((s, x) => s + x.campaignTickets, 0)} of them in this period came through campaign links.</p></div></div>
    <h4 class="mt">Campaigns</h4>
    ${a.campaigns.length ? html`<div class="table-wrap"><table><thead><tr><th>Campaign</th><th>Status</th><th class="num">Sent to</th><th class="num">Delivered</th><th class="num">Clicks</th><th class="num">Tickets</th><th class="num">Revenue</th></tr></thead><tbody>
      ${a.campaigns.map((c) => html`<tr><td><strong>${c.name}</strong><div class="tiny muted">${c.channel.toUpperCase()}${c.sent_at ? ` · ${fmtDateTime(c.sent_at)}` : c.scheduled_at ? ` · scheduled ${fmtDateTime(c.scheduled_at)}` : ""}${c.code ? html` · <span class="mono">${c.code}</span>` : ""}</div></td>
        <td>${badge(c.status)}</td><td class="num">${c.recipients_count}</td><td class="num">${c.delivered}</td><td class="num">${c.clicks}</td><td class="num">${c.tickets}</td><td class="num">${moneyExact(c.revenue_cents)}</td></tr>`)}</tbody></table></div>`
      : html`<p class="muted mb-0">No campaigns yet. Send your first one above: results show up here as people click and book.</p>`}</section>`);
}

// Every event that can be promoted, with its status: the "Promote" page in the menu.
async function promoteHome() {
  const [list, { promotions, priceCents }] = await Promise.all([get(`${base()}/events`), get(`${base()}/promotions`)]);
  const now = Date.now();
  const byEvent = Object.fromEntries(promotions.filter((p) => p.status === "active").map((p) => [p.event_id, p]));
  const open = list.filter((e) => ["published", "pending_approval"].includes(e.status) && new Date(e.ends_at || e.starts_at).getTime() > now);
  render(main, html`${head("Promote", "Email and SMS campaigns for your event, a post on TicketRoom's social accounts, and reports on messages, clicks, ticket sales and revenue.")}
    ${pendingBanner()}
    <section class="promote-offer mb"><div class="promote-pitch"><span class="tk-label">One event, one price</span><h2>Everything included until your event ends</h2>
      <ul class="promote-ticks">${PROMOTE_INCLUDES(FEATURES.sms).map(([t]) => html`<li>${t}</li>`)}</ul></div>
      <div class="promote-price"><div class="promote-amount">${moneyExact(priceCents)}</div><div class="small">once off per event</div><p class="tiny mb-0">Pick an event below to see what's included and buy.</p></div></section>
    <section class="card"><h2>Your events</h2>${open.length ? html`<div class="table-wrap"><table><thead><tr><th>Event</th><th>Date</th><th>Promote</th><th></th></tr></thead><tbody>
      ${open.map((e) => { const p = byEvent[e.id]; return html`<tr><td><a href="#/events/${e.id}/promote"><strong>${e.title}</strong></a></td><td>${fmtDate(e.starts_at)}</td>
        <td>${p ? html`${badge("active")}${p.test ? html` <span class="badge amber">TEST</span>` : ""}<div class="tiny muted">until ${fmtDate(p.ends_at)}</div>` : html`<span class="badge plain">Not promoted</span>`}</td>
        <td><a class="btn ${p ? "btn-ghost" : "btn-primary"} btn-sm" href="#/events/${e.id}/promote">${p ? "Campaigns & results" : "Promote this event"}</a></td></tr>`; })}</tbody></table></div>`
      : empty("No events to promote yet. An event can be promoted once it is published or waiting to be published.", can("owner", "manager") ? html`<a class="btn btn-primary" href="#/events/new">Create event</a>` : "")}</section>`);
}

// ---------------- refunds ----------------
async function refunds() {
  const { refunds: list } = await get(`${base()}/refunds`);
  render(main, html`${head("Refunds", "Ticket refunds are approved by TicketRoom finance. You can approve vendor (POS) refunds for your own events, but not ones you asked for yourself.")}
    ${list.length ? html`<div class="table-wrap"><table><thead><tr><th>Reference</th><th>Event</th><th>Type</th><th>Reason</th><th class="num">Amount</th><th>Status</th><th></th></tr></thead><tbody>
      ${list.map((r) => html`<tr><td class="mono">${r.reference}</td><td>${r.event_title}${r.vendor_name ? html`<div class="small muted">${r.vendor_name}</div>` : ""}</td><td>${r.kind.replace("_", " ")}</td><td class="small">${r.reason}<div class="tiny muted">by ${r.requested_by_name || "system"}</div></td><td class="num">${moneyExact(r.amount_cents + r.fee_refund_cents)}</td><td>${badge(r.status)}</td>
        <td>${r.kind === "pos_sale" && r.status === "requested" && !r.mine && can("owner", "manager") ? html`<div class="row"><button class="btn btn-good btn-sm" data-dec="${r.id}" data-ok="1">Approve</button><button class="btn btn-ghost btn-sm" data-dec="${r.id}" data-ok="">Reject</button></div>` : ""}</td></tr>`)}</tbody></table></div>` : empty("No refunds.")}`);
  $$("[data-dec]").forEach((b) => b.addEventListener("click", async () => { try { await post(`${base()}/refunds/${b.dataset.dec}/decide`, { approve: !!b.dataset.ok }); toast("Done.", "good"); refunds(); } catch (err) { toast(err.message, "bad"); } }));
}

// Where an event's money goes: what buyers paid, TicketRoom's fees and
// commission, refunds, and what is owed to the organiser. The lines add up
// to "Owed to you" (the same figure as Finance and payouts).
function moneySplit(s) {
  if (!s || (!s.buyersPaidCents && !s.owedCents && !s.refundsCents)) return "";
  const r = s.rate || {};
  const rate = [r.commissionBps ? `${Number((r.commissionBps / 100).toFixed(2))}% of your sales` : "", r.commissionFixedCents ? `${moneyExact(r.commissionFixedCents)} per paid ticket` : ""].filter(Boolean).join(" plus ");
  const fee = [r.serviceFeeCents ? `${moneyExact(r.serviceFeeCents)}` : "", r.serviceFeeBps ? `${Number((r.serviceFeeBps / 100).toFixed(2))}%` : ""].filter(Boolean).join(" plus ");
  const line = (label, cents, note, cls = "") => html`<tr class="${cls}"><td>${label}${note ? html`<div class="tiny muted">${note}</div>` : ""}</td><td class="num">${moneyExact(cents)}</td></tr>`;
  return html`<section class="card mt money-split" aria-labelledby="split-h"><h2 id="split-h" class="mb-0">Where the money goes</h2>
    <p class="small muted">Real sales only. Test sales are not counted.</p>
    <div class="table-wrap"><table><tbody>
      ${line("Buyers paid", s.buyersPaidCents, "Tickets and extras, after discounts, plus the service fee")}
      ${s.serviceFeesCents ? line("Less: service fee (to TicketRoom)", -s.serviceFeesCents, `Added at checkout and paid by buyers${fee ? `: ${fee} per paid ticket${r.boxOfficeFeeCents && r.boxOfficeFeeCents !== r.serviceFeeCents ? ` online, ${moneyExact(r.boxOfficeFeeCents)}${r.serviceFeeBps ? ` plus ${Number((r.serviceFeeBps / 100).toFixed(2))}%` : ""} at the box office` : ""}` : ""}. Not part of your sales.`) : ""}
      ${line("Your sales", s.salesCents, "Tickets and extras, after discounts", "strong-row")}
      ${s.commissionCents ? line("Less: TicketRoom commission", -s.commissionCents, rate) : ""}
      ${s.serviceFeesCoveredCents ? line("Less: service fee you cover", -s.serviceFeesCoveredCents, `You chose to cover it, so buyers did not pay it${fee ? ` (${fee} per paid ticket)` : ""}.`) : ""}
      ${line("Your share of sales", s.earnedCents, "", "strong-row")}
      ${s.refundsCents ? line("Less: refunds", -s.refundsCents, "Ticket money returned to buyers. The commission on refunded tickets comes back to you.") : ""}
      ${s.otherCents ? line("Door, desk and other", s.otherCents, "Door and desk money you already hold, and any other adjustments") : ""}
      ${line("Owed to you for this event", s.owedCents, "Before payouts. Payouts are made under Finance and payouts.", "total-row")}
    </tbody></table></div>
    <p class="small muted mb-0">TicketRoom keeps ${moneyExact(s.ticketRoomCents)} from this event: the service fee and its commission${s.refundedToBuyersCents ? ", after refunds" : ""}.${s.refundedToBuyersCents ? ` Buyers were refunded ${moneyExact(s.refundedToBuyersCents)} in total.` : ""}</p>
    ${s.vat ? html`<p class="small muted mb-0 mt" data-vat-note>VAT: TicketRoom's commission${s.serviceFeesCoveredCents ? " and the service fee you cover" : ""} on sales from ${fmtDate(s.vat.from)} came to ${moneyExact(s.vat.chargedCents)} before refunds, including VAT of ${moneyExact(s.vat.vatCents)} at ${Number((s.vat.rateBps / 100).toFixed(2))}%. ${s.vat.name}, VAT number ${s.vat.number}.</p>` : ""}</section>`;
}

// ---------------- finance ----------------
async function finance() {
  if (!can("owner", "finance", "manager")) return render(main, html`${head("Finance")}<p class="muted">Your role can't view finance.</p>`);
  const f = await get(`${base()}/finance`);
  render(main, html`${head("Finance & payouts", `Revenue becomes available ${ORG.payoutHoldDays} day${ORG.payoutHoldDays === 1 ? "" : "s"} after each event ends, less refunds in progress.`)}
    <div class="kpis"><div class="kpi"><div class="k">Total owed to you</div><div class="v">${moneyExact(f.totalCents)}</div><div class="s">your sales less TicketRoom's commission, refunds & payouts${f.promoteFromBalanceCents ? ` and ${moneyExact(f.promoteFromBalanceCents)} for Promote` : ""}</div></div>
      <div class="kpi"><div class="k">Available now</div><div class="v">${moneyExact(f.availableCents)}</div><div class="s">can be paid out</div></div>
      <div class="kpi"><div class="k">Payouts in progress</div><div class="v">${moneyExact(f.inFlightCents)}</div><div class="s">awaiting approval / transfer</div></div>
      <div class="kpi"><div class="k">Refunds pending</div><div class="v">${moneyExact(f.pendingRefundsCents)}</div><div class="s">held back from payouts</div></div></div>
    <div class="grid-2 mt"><section class="card"><h2>Request a payout</h2>
      ${!ORG.bank?.last4 ? html`<p class="callout warn">Add your bank details in Settings first.</p>` : html`<p class="small muted">Paid by EFT to ${ORG.bank.bankName} ••••${ORG.bank.last4} after TicketRoom finance approves it.</p>`}
      ${VERIF && !VERIF.gates.payouts.ok ? html`<p class="callout warn small">Payouts are blocked until your bank account is verified. Still needed: ${VERIF.gates.payouts.missing.join(", ")}. <a href="#/verification">Go to Verification</a></p>` : ""}
      ${can("owner", "finance") ? html`<form class="stack" id="po"><div class="field"><label for="pa">Amount (R)</label><input id="pa" name="amount" inputmode="decimal" required value="${f.availableCents ? (f.availableCents / 100).toFixed(2) : ""}"><span class="hint">Minimum R100.00.</span></div><button class="btn btn-primary" ${raw(!f.availableCents || !ORG.bank?.last4 ? "disabled" : "")}>Request payout</button></form>` : html`<p class="muted">Only owners and finance members can request payouts.</p>`}</section>
      <section class="card"><h2>By event</h2><div class="table-wrap"><table><thead><tr><th>Event</th><th>Ends</th><th class="num">Balance</th><th>Status</th></tr></thead><tbody>
        ${f.events.map((e) => html`<tr><td>${e.title}${e.desk_cash_cents || e.desk_card_cents ? html`<div class="tiny muted">Wristband top-ups collected at your desks: ${moneyExact(e.desk_cash_cents)} cash, ${moneyExact(e.desk_card_cents)} card.</div>` : ""}${e.door_cash_cents || e.door_card_cents ? html`<div class="tiny muted">Door ticket takings already collected: ${moneyExact(e.door_cash_cents)} cash, ${moneyExact(e.door_card_cents)} card / QR. These reduce TicketRoom's settlement. ${e.door_fees_due_cents ? `${moneyExact(e.door_fees_due_cents)} is due to TicketRoom and will be offset against future settlements.` : "No extra amount is currently due."}</div>` : ""}</td><td>${fmtDate(e.ends_at)}</td><td class="num">${moneyExact(e.balance_cents)}</td><td>${e.releasable ? badge("available") : e.status === "cancelled" ? badge("cancelled") : html`<span class="badge plain">On hold</span>`}</td></tr>`)}</tbody></table></div></section></div>
    <section class="card mt"><h2>Payout history</h2>${f.payouts.length ? html`<div class="table-wrap"><table><thead><tr><th>Reference</th><th>For</th><th class="num">Amount</th><th>Status</th><th>Requested</th><th>Bank ref</th></tr></thead><tbody>
      ${f.payouts.map((p) => html`<tr><td class="mono">${p.reference}</td><td>${p.vendor_name ? `Vendor: ${p.vendor_name}` : "You"}</td><td class="num">${moneyExact(p.amount_cents)}</td><td>${badge(p.status)}</td><td>${fmtDate(p.created_at)}</td><td class="mono">${p.bank_reference || ""}</td></tr>`)}</tbody></table></div>` : html`<p class="muted mb-0">No payouts yet.</p>`}</section>`);
  if ($("#po")) onSubmit($("#po"), async (v) => { const c = parseRand(v.amount); const r = await post(`${base()}/payouts`, { amountCents: c }); toast(`Payout ${r.payout.reference} requested.`, "good"); finance(); });
}

// ---------------- verification (FICA) ----------------
// What TicketRoom needs to know about this organiser, worked out from the
// kind of organiser, whether they sell paid tickets and how risky each event
// is. Each item says why. Documents are private: only owners and TicketRoom
// staff can open them, and every view is logged here.
const KYC_TYPES = { "application/pdf": "PDF", "image/jpeg": "JPG", "image/png": "PNG" };
const verifTodo = () => (VERIF ? VERIF.requirements.filter((i) => i.required && ["missing", "rejected", "not_started"].includes(i.status)).length : 0);
const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
function verifBanner() {
  if (!VERIF || VERIF.overall === "complete") return "";
  const n = verifTodo();
  return html`<p class="callout ${n ? "warn" : ""}"><strong>${n ? `Verification: ${n} item${n === 1 ? "" : "s"} to do.` : "Verification: waiting for TicketRoom to check your documents."}</strong> ${n ? "Your events can't go live until your ID and signed terms are approved." : "We'll email you when it's done."} <a href="#/verification">Open Verification</a></p>`;
}
const OVERALL_TEXT = { complete: "Everything we need has been checked and approved.", in_review: "Everything is uploaded. TicketRoom is checking it, usually within one working day.", action_needed: "Some items still need something from you." };
function kycProvider(doc) {
  const p = doc?.provider;
  if (!p || p.name === "manual") return "";
  return html`<div class="tiny ${p.simulated ? "callout warn" : "muted"}">${p.simulated ? html`<strong>Sandbox (simulated):</strong> ` : html`${p.label}: `}${badge(p.outcome)} ${p.message || ""}</div>`;
}
// One checklist row. eventId set for an event's permits.
function kycItem(it, own, eventId = "") {
  const d = it.document;
  const act = own && it.kind === "document"
    ? html`<label class="btn btn-ghost btn-sm kyc-up">${d && !d.deleted ? "Replace" : "Upload"}<input type="file" class="sr-only" accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" data-up="${it.key}" data-ev="${eventId}" aria-label="${d ? "Replace" : "Upload"} ${it.label}"></label>`
    : own && it.kind === "terms" && it.status !== "approved" ? html`<button class="btn btn-primary btn-sm" data-terms>Read and sign</button>`
    : own && it.key === "phone" && it.status === "missing" ? html`<button class="btn btn-primary btn-sm" data-phone>Confirm by SMS</button>` : "";
  return html`<li class="kyc-item" data-req="${it.key}"><div class="grow kyc-body">
      <div class="row"><strong>${it.label}</strong>${badge(it.recommended ? "recommended" : it.status)}${!it.required && !it.recommended && it.key !== "phone" ? html`<span class="badge plain">Optional</span>` : ""}</div>
      <div class="small muted">${it.reason}</div>
      ${it.status === "rejected" ? (it.kind === "echeck" ? html`<div class="callout bad small mb-0">Not confirmed: ${it.rejectReason || "no reason given"} Fix the details above and the check runs again.</div>` : html`<div class="callout bad small mb-0">Not accepted: ${it.rejectReason || "no reason given"}. Please upload a new copy.</div>`) : ""}
      ${it.kind === "echeck" && it.detail && it.status !== "rejected" ? html`<div class="small">${it.detail}${it.check?.test ? html` <span class="badge warn">TEST</span>` : ""}</div>` : ""}
      ${it.signed ? html`<div class="tiny muted">Signed by ${it.signed.name} on ${fmtDateTime(it.signed.at)}.</div>` : ""}
      ${d && !d.deleted ? html`<div class="tiny muted">${KYC_TYPES[d.mimeType] || "File"}, ${kb(d.sizeBytes)}, uploaded ${fmtDateTime(d.uploadedAt)}${d.reviewedAt && d.status !== "submitted" ? ` · checked ${fmtDate(d.reviewedAt)}` : ""}${own ? html` · <a href="/api/verification/documents/${d.id}/file" target="_blank" rel="noopener">View</a>` : ""}</div>` : ""}
      ${kycProvider(d)}</div>${act ? html`<div>${act}</div>` : ""}</li>`;
}
async function kycUpload(input, done) {
  const file = input.files[0];
  if (!file) return;
  const type = file.type || ({ pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" })[file.name.split(".").pop().toLowerCase()] || "";
  const max = VERIF?.limits?.maxBytes || 10485760;
  if (!KYC_TYPES[type]) { toast("Upload a PDF, JPG or PNG file.", "bad"); input.value = ""; return; }
  if (file.size > max) { toast(`That file is larger than ${kb(max)}.`, "bad"); input.value = ""; return; }
  const ev = input.dataset.ev;
  const lbl = input.closest("label");
  lbl?.setAttribute("aria-busy", "true");
  try {
    const r = await api("POST", `${base()}/verification/documents?requirement=${encodeURIComponent(input.dataset.up)}${ev ? `&eventId=${encodeURIComponent(ev)}` : ""}`, undefined,
      { raw: file, headers: { "content-type": type, "x-file-name": encodeURIComponent(file.name.slice(0, 120)) }, timeoutMs: 120000 });
    const p = r.document.provider;
    toast(r.document.status === "approved" ? "Uploaded and approved by the identity check." : r.document.status === "rejected" ? "Uploaded, but the identity check did not accept it." : p && p.simulated ? "Uploaded. The sandbox check sent it to staff review." : "Uploaded. TicketRoom will check it.", r.document.status === "rejected" ? "bad" : "good");
    await done();
  } catch (err) { toast(err.message, "bad"); input.value = ""; } finally { lbl?.removeAttribute("aria-busy"); }
}
function kycTermsDialog(done) {
  const d = dialog("Organiser terms", html`<form class="stack" id="kt">
    <p class="mb-0">By signing, you agree to the <a href="/legal/terms" target="_blank" rel="noopener">TicketRoom Terms and Conditions</a> (the organiser sections) for this organisation. In short, you will:</p>
    <ul class="small"><li>describe every event honestly and run it as described, or refund buyers;</li><li>hold the permits, licences and insurance your events need;</li><li>honour every valid ticket and treat buyers' personal information lawfully (POPIA);</li><li>tell TicketRoom straight away if anything material changes.</li></ul>
    <div class="field"><label for="kt-n">Your full name</label><input id="kt-n" name="fullName" required minlength="2" maxlength="120" autocomplete="name"><span class="hint">Typing your name is your signature. We record it with the date and time.</span></div>
    <label class="check"><input type="checkbox" name="accept" required><span>I have read the terms and I am allowed to sign them for this organisation.</span></label>
    <div class="row end"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary">Sign the terms</button></div></form>`);
  onSubmit($("#kt", d), async (v) => { await post(`${base()}/verification/terms`, { fullName: v.fullName, accept: !!v.accept }); d.close(); toast("Terms signed.", "good"); await done(); });
}
// POPIA consent for the electronic checks (VerifyNow). Asked once; the exact
// wording and its version are stored with the time.
function vnConsentDialog(consent) {
  return new Promise((resolve) => {
    let given = false;
    const d = dialog("Permission to check your details", html`<form class="stack" id="vnc">
      <div class="small">${consent.text.split("\n").map((l) => (l.startsWith("- ") ? html`<div class="bullet">${l.slice(2)}</div>` : html`<p class="mb-0">${l}</p>`))}</div>
      <label class="check"><input type="checkbox" name="accept" required><span>I agree that TicketRoom may check these details with VerifyNow, for myself and for the organisation I act for.</span></label>
      <div class="row end"><button type="button" class="btn btn-ghost" data-close>Not now</button><button class="btn btn-primary">Give permission</button></div></form>`, { onClose: () => resolve(given) });
    onSubmit($("#vnc", d), async (v) => { await post(`${base()}/verification/consent`, { accept: !!v.accept, version: consent.version }); given = true; d.close(); toast("Thank you. We'll check your details in the background.", "good"); });
  });
}
function kycWire(root, done) {
  $$("[data-up]", root).forEach((i) => i.addEventListener("change", () => kycUpload(i, done)));
  $("[data-terms]", root)?.addEventListener("click", () => kycTermsDialog(done));
  $("[data-phone]", root)?.addEventListener("click", async () => phoneVerifyDialog((await me())?.phone, done));
  $("[data-vn-run]", root)?.addEventListener("click", async () => {
    try {
      if (!VERIF.electronic.consent.given && !(await vnConsentDialog(VERIF.electronic.consent))) return;
      const r = await post(`${base()}/verification/checks/run`);
      toast(r.queued ? "Checking your details. This usually takes a minute." : "Nothing to check right now.", "good"); await done();
    } catch (err) { toast(err.message, "bad"); }
  });
}
function gateRow(ok, title, text) {
  return html`<li class="${ok ? "ok" : "no"}"><span class="tick" aria-hidden="true">${svgIcon(ok ? "check" : "close", 14)}</span><span><strong>${title}</strong><br><span class="small muted">${text}</span></span><span class="sr-only">${ok ? " (allowed)" : " (blocked)"}</span></li>`;
}
async function verification() {
  await loadVerif();
  nav();
  const v = VERIF;
  if (!v) return render(main, html`${head("Verification")}<p class="muted">Verification could not be loaded right now.</p>`);
  const own = v.canManage;
  const p = v.profile;
  const g = v.gates;
  const need = (m) => (m.length ? `Still needed: ${m.join(", ")}.` : "");
  const evItems = v.events.filter((e) => e.requirements.length);
  render(main, html`${head("Verification", "FICA requires us to know who sells tickets on TicketRoom. We only ask for what applies to you, and we say why.")}
    <p class="callout ${v.overall === "complete" ? "good" : v.overall === "in_review" ? "" : "warn"}"><strong>${badge(v.overall)}</strong> ${OVERALL_TEXT[v.overall]}</p>
    ${v.provider.simulated ? html`<p class="callout warn small"><strong>Test mode:</strong> identity checks are simulated by the TicketRoom sandbox. ${v.provider.rule}</p>` : ""}
    <section class="card"><h2>What each step opens up</h2><ol class="steps-list gates">
      ${gateRow(g.freeSubmit.ok && g.paidSubmit.ok, "Submit events for review", g.freeSubmit.ok ? "Your ID and signed terms are in." : `Upload your ID and sign the terms first. ${need(g.freeSubmit.missing)}`)}
      ${gateRow(g.freePublish.ok && g.paidPublish.ok, "Events go live and on sale", g.paidPublish.ok ? "Approved. Free and paid events can go live once we approve each event." : `Free events go live, and paid events go on sale, only after your ID and signed terms are approved. ${need(g.paidPublish.missing)}`)}
      ${gateRow(g.payouts.ok, "Payouts", g.payouts.ok ? "Your bank account is verified." : v.sellsPaid ? `Blocked until your bank account is verified. ${need(g.payouts.missing)}` : "Only for paid events. Tick \"We will sell paid tickets\" below to see what payouts need.")}
      ${(() => { const ph = v.requirements.find((r) => r.key === "phone"); return ph?.status === "approved" ? gateRow(true, "Mobile number", "Confirmed by SMS.")
        : ph?.status === "missing" ? gateRow(false, "Mobile number", "Confirm your mobile number with a code we SMS you. Events go live once it is confirmed.")
        : gateRow(true, "Mobile number", "Phone confirmation switches on when TicketRoom's SMS is set up. It does not hold anything up."); })()}
    </ol></section>
    ${v.electronic.on ? html`<section class="card mt"><div class="card-title"><h2>Electronic checks</h2>${v.electronic.test ? html`<span class="badge warn">TEST</span>` : ""}</div>
      <p class="small">We check your details with VerifyNow, a South African verification service, so most organisers are verified within minutes instead of waiting for a person. ${v.electronic.test ? html`<strong>TicketRoom is testing this:</strong> results are made up and nothing real is checked.` : ""}</p>
      <p class="small mb-0">${v.electronic.consent.given ? `You gave permission on ${fmtDateTime(v.electronic.consent.at)}.` : "We ask your permission first (POPIA). We ask once, when you submit your first event or press the button below."}</p>
      ${own && (v.electronic.due || !v.electronic.consent.given) ? html`<div class="row mt"><button class="btn btn-primary btn-sm" data-vn-run>Run checks now</button></div>` : ""}</section>` : ""}
    ${own ? html`<section class="card mt"><h2>About you</h2><form class="stack" id="kp">
      <fieldset class="field"><legend class="label">Who is selling tickets?</legend><div class="row">${Object.entries(v.entityNames).map(([k, l]) => html`<label class="check"><input type="radio" name="entityType" value="${k}" ${raw(p.entityType === k ? "checked" : "")}><span>${l}</span></label>`)}</div></fieldset>
      <div class="grid-2"><div class="field"><label for="kp-nat" data-who>Identity document</label><select id="kp-nat" name="nationality"><option value="sa" ${raw(p.nationality === "sa" ? "selected" : "")}>South African ID or Smart ID (citizen or permanent resident)</option><option value="foreign" ${raw(p.nationality === "foreign" ? "selected" : "")}>Passport (foreign national)</option></select></div>
        <div class="field"><label for="kp-name">Full name as on the ID</label><input id="kp-name" name="legalName" required maxlength="120" value="${p.legalName || ""}" autocomplete="off"></div></div>
      <div class="grid-2"><div class="field"><label for="kp-id">ID or passport number</label><input id="kp-id" name="idNumber" inputmode="text" maxlength="20" autocomplete="off" placeholder="${p.hasIdNumber ? `Saved (${p.idNumberMasked}). Leave blank to keep it.` : ""}"><span class="hint">Checked on this page (date of birth, citizenship and check digit) and stored encrypted.</span></div>
        <div class="field" data-org><label for="kp-reg">Registration number</label><input id="kp-reg" name="registrationNumber" maxlength="20" value="${p.registrationNumber || ""}" placeholder="2019/123456/07 or 123-456 NPO"></div></div>
      ${v.electronic.on ? html`<div class="grid-2"><div class="field"><label for="kp-sur">Surname as on the ID</label><input id="kp-sur" name="surname" maxlength="80" value="${p.surname || ""}" autocomplete="off"><span class="hint">So the identity and bank checks compare the right part of your name.</span></div>
        <div class="field" data-org><label for="kp-co">Registered name</label><input id="kp-co" name="companyName" maxlength="160" value="${p.companyName || ""}" placeholder="As registered with CIPC or the NPO directorate"></div></div>
        <div class="field"><label for="kp-acct">Payout account type</label><select id="kp-acct" name="bankAccountType"><option value="">Choose</option>${Object.entries(v.electronic.bankTypes).map(([k, l]) => html`<option value="${k}" ${raw(p.bankAccountType === k ? "selected" : "")}>${l}</option>`)}</select><span class="hint">For the bank account check before payouts. Bank details are under <a href="#/settings">Settings</a>.</span></div>` : ""}
      <label class="check" data-company><input type="checkbox" name="repIsDirector" ${raw(p.repIsDirector ? "checked" : "")}><span>I am a director of the company</span></label>
      <label class="check"><input type="checkbox" name="plansPaid" ${raw(p.plansPaid || v.sellsPaid ? "checked" : "")} ${raw(v.sellsPaid && !p.plansPaid ? "disabled" : "")}><span>We will sell paid tickets<br><span class="small muted">Paid sellers also need a bank confirmation letter${p.entityType !== "npo" ? " and proof of address" : ""} before the first payout.</span></span></label>
      <div><button class="btn btn-dark">Save</button></div></form></section>` : html`<p class="callout small mt">Only the organisation's owners can upload documents and sign the terms. You can see what is still needed.</p>`}
    <section class="card mt"><div class="card-title"><h2>Your checklist</h2><span class="small muted">PDF, JPG or PNG, up to ${kb(v.limits.maxBytes)} each</span></div>
      <ul class="kyc-list">${v.requirements.map((it) => kycItem(it, own))}</ul>
      ${v.sellsPaid && !v.bank.last4 ? html`<p class="small mb-0">Bank details are entered under <a href="#/settings">Settings</a>; then upload the letter for that account here.</p>` : ""}</section>
    <section class="card mt"><h2>Event documents</h2>
      <p class="small muted">Asked for only when an event needs them: alcohol on sale, 2 000 or more people, a public space, someone else's show, or a high-risk event (very large, high value, festivals, or a new organiser selling a lot).</p>
      ${evItems.length ? evItems.map((e) => html`<div class="kyc-event"><div class="row between"><span><a href="#/events/${e.id}/checks"><strong>${e.title}</strong></a> <span class="small muted">${fmtDate(e.startsAt)}</span></span>
          <span>${e.risk.level === "high" ? html`<span class="badge bad">High risk</span>` : ""} ${badge(e.status_overall)}</span></div>
          <ul class="small mb-0">${e.requirements.map((r) => html`<li>${r.label}: ${r.recommended ? "recommended" : r.status.replace(/_/g, " ")}</li>`)}</ul></div>`)
        : html`<p class="mb-0">None of your current events needs extra documents.</p>`}</section>
    ${own ? html`<section class="card mt"><h2>What we hold about you</h2>
      <p class="small">We keep verification records for ${v.retention.years} years after your organiser account closes, as FICA requires, then delete them. Replaced or rejected copies are deleted after ${plural(v.retention.discardRejectedDays, "day")}. Documents are stored encrypted, outside the website, and only your organisation's owners and TicketRoom staff can open them.</p>
      ${p.hasIdNumber ? html`<p class="small">ID or passport number: ${p.idNumberMasked}${p.dateOfBirth ? `, born ${p.dateOfBirth}` : ""}.</p>` : ""}
      ${v.held.length ? html`<div class="table-wrap"><table><thead><tr><th>Document</th><th>Status</th><th>Uploaded</th><th class="num">Size</th></tr></thead><tbody>
        ${v.held.map((h) => html`<tr><td>${h.label}${h.event ? html`<div class="tiny muted">${h.event}</div>` : ""}</td><td>${h.deletedAt ? html`<span class="badge plain">Deleted</span>` : badge(h.status)}</td><td class="small">${fmtDate(h.uploadedAt)}</td><td class="num small">${kb(h.sizeBytes)}</td></tr>`)}</tbody></table></div>` : html`<p class="muted small">No documents yet.</p>`}
      <h3 class="mt">Who opened your documents</h3>
      ${v.accessLog.length ? html`<ul class="small">${v.accessLog.map((x) => html`<li>${fmtDateTime(x.at)}: ${x.who}, ${x.action.toLowerCase()}</li>`)}</ul>` : html`<p class="muted small mb-0">Nobody yet.</p>`}</section>` : ""}`);
  const f = $("#kp");
  if (f) {
    const sync = () => {
      const t = f.querySelector("input[name=entityType]:checked")?.value || "individual";
      $("[data-org]", f).classList.toggle("hidden", t === "individual");
      $("[data-company]", f).classList.toggle("hidden", t !== "company");
      $("[data-who]", f).textContent = t === "individual" ? "Identity document" : "The representative's identity document";
      $("#kp-name").previousElementSibling.textContent = t === "individual" ? "Full name as on the ID" : "Representative's full name as on the ID";
    };
    $$("input[name=entityType]", f).forEach((r) => r.addEventListener("change", sync)); sync();
    onSubmit(f, async (x) => {
      const t = x.entityType || "individual";
      await put(`${base()}/verification/profile`, { entityType: t, nationality: x.nationality, legalName: x.legalName, idNumber: x.idNumber || undefined,
        registrationNumber: t === "individual" ? undefined : x.registrationNumber, repIsDirector: t === "company" ? !!x.repIsDirector : true, plansPaid: !!x.plansPaid,
        surname: x.surname || undefined, companyName: t === "individual" ? undefined : x.companyName || undefined, bankAccountType: x.bankAccountType || undefined });
      toast("Saved.", "good"); verification();
    });
  }
  kycWire(main, verification);
}

// An event's permits and checks: what the organiser declares about it, its
// risk level and the documents those call for.
async function checksTab(el, d, reload) {
  await loadVerif();
  const e = VERIF?.events.find((x) => x.id === d.event.id);
  if (!e) return render(el, html`<section class="card"><p class="mb-0 muted">${["cancelled", "completed"].includes(d.event.status) ? "This event is over, so no documents are needed." : "Checks could not be loaded."}</p></section>`);
  const own = VERIF.canManage;
  const edit = can("owner", "manager") && ["draft", "pending_approval", "published"].includes(d.event.status);
  const dc = e.risk.declared;
  render(el, html`<section class="card"><h3>About this event</h3>
      <p class="small muted">Your answers decide which permits we ask for. Nothing else is needed for a small event without alcohol.</p>
      <form class="stack" id="rk">
        <label class="check"><input type="checkbox" name="sellsAlcohol" ${raw(dc.sellsAlcohol ? "checked" : "")} ${raw(edit ? "" : "disabled")}><span>Alcohol will be sold</span></label>
        <label class="check"><input type="checkbox" name="publicSpace" ${raw(dc.publicSpace ? "checked" : "")} ${raw(edit ? "" : "disabled")}><span>It is in a public space (a park, street or beach)</span></label>
        <label class="check"><input type="checkbox" name="thirdParty" ${raw(dc.thirdParty ? "checked" : "")} ${raw(edit ? "" : "disabled")}><span>It is someone else's show (I am promoting an artist or another owner's event)</span></label>
        ${edit ? html`<div><button class="btn btn-dark btn-sm">Save answers</button></div>` : ""}</form></section>
    <section class="card mt"><div class="card-title"><h3>Documents for this event</h3><span>${e.risk.level === "high" ? html`<span class="badge bad">High risk</span>` : html`<span class="badge good">Standard</span>`}</span></div>
      ${e.risk.reasons.length ? html`<p class="small">Why: ${e.risk.reasons.join("; ")}.</p>` : ""}
      ${e.requirements.length ? html`<ul class="kyc-list">${e.requirements.map((it) => kycItem(it, own, e.id))}</ul>
        <p class="small muted mb-0">Required documents must be uploaded before you submit the event, and approved before it goes live. Recommended ones never hold anything up.</p>` : html`<p class="mb-0">No extra documents are needed for this event.</p>`}
      ${!own && e.requirements.some((r) => r.kind === "document") ? html`<p class="small mb-0">Only the organisation's owners can upload documents.</p>` : ""}</section>`);
  const f = $("#rk", el);
  if (edit) onSubmit(f, async (v) => { await put(`${base()}/events/${d.event.id}/risk`, { sellsAlcohol: !!v.sellsAlcohol, publicSpace: !!v.publicSpace, thirdParty: !!v.thirdParty }); toast("Saved.", "good"); reload(); });
  kycWire(el, reload);
}

// ---------------- customer queries ----------------
// Questions TicketRoom customer care has passed on. Replies are emailed to
// the customer from TicketRoom, with your name and organisation.
async function queries() {
  const { queries: list, open } = await get(`${base()}/queries`);
  QUERIES = open; nav();
  render(main, html`${head("Customer queries", "Questions from your ticket buyers that TicketRoom customer care has passed to you, and questions from your event team. Please reply within two working days, or sooner on the day.")}
    ${list.length ? html`<div class="table-wrap"><table><thead><tr><th>Reference</th><th>Customer</th><th>Question</th><th>Event</th><th>Status</th><th></th></tr></thead><tbody>
      ${list.map((q) => html`<tr><td class="mono">${q.reference}</td><td>${q.full_name || ""}${q.source === "staff" ? html` <span class="badge plain" data-from-team>Your team</span>` : ""}<div class="tiny muted">${q.email}</div></td><td><strong>${q.subject}</strong></td><td class="small">${q.event_title || "–"}</td>
        <td>${q.handled_by === "organiser" ? badge(q.status) : html`<span class="badge plain">Back with TicketRoom</span>`}</td><td><a class="btn btn-ghost btn-sm" href="#/queries/${q.id}">Open</a></td></tr>`)}</tbody></table></div>`
      : empty("No customer queries. When TicketRoom passes you a question from a ticket buyer, it appears here and we email you.")}`);
}
async function query({ id }) {
  const { query: q, messages } = await get(`${base()}/queries/${id}`);
  const mine = q.handled_by === "organiser";
  const who = { customer: q.source === "staff" ? "Your team" : "Customer", ticketroom: "TicketRoom", organiser: "You", system: "TicketRoom" };
  render(main, html`${head(q.subject, html`${q.reference}${q.event_title ? ` · ${q.event_title}` : ""}`, "", html`<a href="#/queries">Customer queries</a>`)}
    <div class="grid-2"><section class="card stack"><h3>Conversation</h3>
      <div class="thread"><div class="msg-row customer"><div class="tiny muted">${q.full_name || q.email} · ${fmtDateTime(q.created_at)}</div><p class="prose mb-0">${q.body}</p></div>
        ${messages.map((m) => html`<div class="msg-row ${m.author_kind}"><div class="tiny muted">${who[m.author_kind]}${m.author_name && m.author_kind !== "system" ? ` · ${m.author_name}` : ""} · ${fmtDateTime(m.created_at)}</div><p class="prose mb-0">${m.body}</p></div>`)}</div></section>
      <div class="stack">${mine ? html`<section class="card"><form class="stack" id="qr"><div class="field"><label for="qm">Reply to ${q.full_name || "the customer"}</label><textarea id="qm" name="message" required minlength="2" rows="6" placeholder="Answer their question. We email it to ${q.email} from TicketRoom, signed with your name and organisation."></textarea></div>
          <label class="check"><input type="checkbox" name="resolve" checked><span>This answers it: mark resolved</span></label><button class="btn btn-primary">Send reply</button></form></section>
        <section class="card"><form class="stack" id="qb"><div class="field"><label for="qn">Not yours to answer?</label><textarea id="qn" name="note" required minlength="3" placeholder="Tell TicketRoom why, e.g. it's about a payment."></textarea></div><button class="btn btn-ghost">Send back to TicketRoom</button></form></section>`
        : html`<p class="callout">This query is back with TicketRoom customer care.</p>`}
        <section class="card"><h3>Customer</h3><dl class="dl"><dt>Name</dt><dd>${q.full_name || "–"}</dd><dt>Email</dt><dd>${q.email}</dd>${q.phone ? html`<dt>Phone</dt><dd>${q.phone}</dd>` : ""}</dl>
          <p class="tiny muted mb-0">Use these details only to answer this question (POPIA).</p></section></div></div>`);
  if ($("#qr")) onSubmit($("#qr"), async (v) => { await post(`${base()}/queries/${id}/reply`, { message: v.message, resolve: !!v.resolve }); toast("Reply emailed to the customer.", "good"); query({ id }); });
  if ($("#qb")) onSubmit($("#qb"), async (v) => { await post(`${base()}/queries/${id}/return`, { note: v.note }); toast("Sent back to TicketRoom.", "good"); location.hash = "#/queries"; });
}

// ---------------- team & settings ----------------
async function team() {
  const { members } = await get(`${base()}/members`);
  render(main, html`${head("Team", "Give colleagues their own login with only the access they need.")}
    <div class="table-wrap"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th></th></tr></thead><tbody>${members.map((m) => html`<tr><td>${m.full_name}</td><td>${m.email}</td><td>${m.role}</td><td>${can("owner") && m.role !== "owner" ? html`<button class="btn btn-ghost btn-sm" data-rm="${m.id}">Remove</button>` : ""}</td></tr>`)}</tbody></table></div>
    ${can("owner") ? html`<section class="card mt"><h3>Add a team member</h3><form class="stack" id="tm"><div class="grid-2"><div class="field"><label for="me">Their work email</label><input id="me" name="email" type="email" required><span class="hint">Someone new gets an organiser login and an email to set their password. Customer accounts can't be added: team members use a separate work email.</span></div>
      <div class="field"><label for="mr">Role</label><select id="mr" name="role"><option value="manager">Manager: events, staff, vendors</option><option value="marketing">Marketing: campaigns, promos</option><option value="finance">Finance: payouts, refunds</option><option value="viewer">Viewer: read only</option></select></div></div><button class="btn btn-dark">Add</button></form></section>` : ""}`);
  if ($("#tm")) onSubmit($("#tm"), async (v) => { const r = await post(`${base()}/members`, v); toast(r.invited ? `Added. ${v.email} will get an email to set a password.` : "Added. They'll see your organisation when they next sign in.", "good"); team(); });
  $$("[data-rm]").forEach((b) => b.addEventListener("click", async () => { await del(`${base()}/members/${b.dataset.rm}`); team(); }));
}

// An approved organiser's details change only once TicketRoom approves them:
// what is waiting (with the way to withdraw it) or the last decision.
const DETAIL_LABELS = { name: "Name", contactEmail: "Contact email", contactPhone: "Contact number", description: "About", logoUploadId: "Logo" };
function detailsChangeCard(c) {
  if (!c) return "";
  const show = (k, v) => (k === "logoUploadId" ? (v ? html`<img class="org-logo-mini" src="/media/${v}" alt="New logo">` : html`<span class="muted">No logo</span>`) : v ? String(v) : html`<span class="muted">Empty</span>`);
  const list = html`<dl class="kv small">${Object.entries(c.changes).map(([k, v]) => html`<dt>${DETAIL_LABELS[k] || k}</dt><dd>${show(k, v)}</dd>`)}</dl>`;
  if (c.status === "pending") return html`<div class="callout warn stack" data-details-change="pending"><p class="mb-0"><strong>Waiting for TicketRoom to approve</strong> (sent ${fmtDateTime(c.updatedAt)}${c.requestedBy ? ` by ${c.requestedBy}` : ""}). Your current details stay on your event pages until then.</p>${list}
    <div class="row"><button type="button" class="btn btn-ghost btn-sm" data-withdraw-details>Withdraw this change</button></div></div>`;
  if (c.status === "rejected") return html`<div class="callout bad stack" data-details-change="rejected"><p class="mb-0"><strong>Your last change was not approved</strong> (${fmtDateTime(c.reviewedAt)}). Your details stayed as they were.</p>${c.reviewNote ? html`<p class="mb-0">From the TicketRoom team: ${c.reviewNote}</p>` : ""}</div>`;
  if (c.status === "approved") return html`<p class="callout good mb-0 small" data-details-change="approved">Your last change was approved on ${fmtDateTime(c.reviewedAt)}.</p>`;
  return "";
}
async function settings() {
  const { organiser: o, detailsChange: dc } = await get(`${base()}`);
  const currentUser = await me(true);
  const reviewed = ["approved", "suspended"].includes(o.status);
  // While a change waits, the form shows it, so it can be adjusted and sent again.
  const shown = { ...o, ...(dc?.status === "pending" ? dc.changes : {}) };
  render(main, html`${head("Settings")}<div class="grid-2">
    <section class="card"><h2>Reports and updates</h2>
      <p class="small">Every 5 days while an event is selling, we email the owner, managers and marketing team the tickets sold and left, and advice on selling faster.</p>
      <label class="check"><input type="checkbox" id="su-on" ${raw(o.salesUpdates === false ? "" : "checked")} ${raw(can("owner", "manager") ? "" : "disabled")}><span>Email me a sales update every 5 days</span></label>
      <p class="small mt">All your events in one spreadsheet: tickets, sales, refunds and check-ins.</p>
      <a class="btn btn-ghost btn-sm" href="${base()}/reports/events" download>Download events report</a></section>
    <section class="card"><h2>Organisation</h2>${o.ref ? html`<p class="small">Organiser ID <strong class="mono">${o.ref}</strong>. Quote it when you contact TicketRoom.</p>` : ""}${reviewed ? detailsChangeCard(dc) : ""}<form class="stack" id="of">
      <div class="field"><label for="on">Name</label><input id="on" name="name" required value="${shown.name}"></div>
      <div class="field"><label for="oe">Contact email</label><input id="oe" name="contactEmail" type="email" required value="${shown.contactEmail}"></div>
      <div class="field"><label for="op">Contact number</label><input id="op" name="contactPhone" value="${shown.contactPhone || ""}"></div>
      <div class="field"><label for="od">About</label><textarea id="od" name="description">${shown.description || ""}</textarea><span class="hint">Shown with your logo on your event pages.</span></div>
      <div class="field"><span class="label">Logo</span><div class="org-logo-ed"><span class="org-logo-prev" data-logo-prev>${shown.logoUploadId ? html`<img src="/media/${shown.logoUploadId}" alt="">` : html`<span class="small muted">No logo</span>`}</span>
        <div class="stack"><label class="btn btn-ghost btn-sm tg-file">${shown.logoUploadId ? "Change logo" : "Upload logo"}<input type="file" accept="image/png,image/jpeg,image/webp" class="sr-only" data-logo-file ${raw(can("owner", "manager") ? "" : "disabled")}></label>
          <button type="button" class="btn btn-link btn-sm" data-logo-remove ${raw(shown.logoUploadId ? "" : "hidden")}>Remove logo</button></div></div>
        <input type="hidden" name="logoUploadId" value="${shown.logoUploadId || ""}"><span class="hint">Square works best (at least 400 × 400), PNG with a clear or white background, up to 2 MB. Shown on your event pages. Press ${reviewed ? "Send for approval" : "Save"} after uploading.</span></div>
      ${reviewed ? html`<p class="small muted mb-0" data-details-hint>TicketRoom checks changes to these details before they show. Your current details stay on your event pages until a change is approved${dc?.status === "pending" ? ". Sending again replaces the change that is waiting" : ""}.</p>` : ""}
      <button class="btn btn-dark" ${raw(can("owner", "manager") ? "" : "disabled")}>${reviewed ? "Send for approval" : "Save"}</button></form></section>
    <section class="card" id="login-otp-settings"><h2>Security</h2>
      <p class="mb-0"><span class="badge good">On</span> <strong>Email code at every sign-in</strong></p>
      <p class="small muted mb-0">After your password or Google sign-in, we email a one-use code to ${currentUser?.email || "your account email"}. Codes expire in 10 minutes. This is always on for organiser accounts, because they hold payouts and buyer details.</p></section>
    <section class="card"><h2>Bank details for payouts</h2>${o.bank ? html`
      ${o.bank.last4 ? html`<p class="small">Current: ${o.bank.bankName} · ${o.bank.accountHolder} · ••••${o.bank.last4} · branch ${o.bank.branchCode}</p>` : ""}
      <form class="stack" id="bf"><div class="field"><label for="bn">Bank</label><select id="bn" name="bankName">${["ABSA", "African Bank", "Capitec", "Discovery Bank", "FNB", "Investec", "Nedbank", "Standard Bank", "TymeBank", "Other"].map((b) => html`<option ${raw(b === o.bank.bankName ? "selected" : "")}>${b}</option>`)}</select></div>
        <div class="field"><label for="bh">Account holder</label><input id="bh" name="accountHolder" required value="${o.bank.accountHolder || ""}"></div>
        <div class="grid-2"><div class="field"><label for="ba">Account number</label><input id="ba" name="accountNumber" inputmode="numeric" required autocomplete="off"></div><div class="field"><label for="bb">Branch code</label><input id="bb" name="branchCode" inputmode="numeric" required value="${o.bank.branchCode || ""}"></div></div>
        <button class="btn btn-dark">Save bank details</button><p class="tiny muted mb-0">Stored encrypted. Changes are logged. A new account needs a new bank confirmation letter under <a href="#/verification">Verification</a> before the next payout.</p></form>` : html`<p class="muted">Only owners and finance members can see bank details.</p>`}</section></div>
    <section class="card mt"><h2>Account privacy</h2><p class="muted">You can ask us to review deletion of your personal TicketRoom account. This does not immediately close your organisation or remove events, tickets, balances or financial records. We’ll review ownership and any records we’re required to keep before taking action.</p>
      <button class="btn btn-danger" id="org-delete-request">Request account deletion</button></section>`);
  const of = $("#of"), logoIn = of.elements.logoUploadId;
  const showLogo = (id) => { logoIn.value = id || ""; render($("[data-logo-prev]", of), id ? html`<img src="/media/${id}" alt="">` : html`<span class="small muted">No logo</span>`); $("[data-logo-remove]", of).hidden = !id; };
  $("[data-logo-file]", of).addEventListener("change", async (ev) => {
    const file = ev.target.files[0]; if (!file) return;
    if (file.size > 2 * 1024 * 1024) { toast("That image is larger than 2 MB.", "bad"); ev.target.value = ""; return; }
    try { const r = await api("POST", `${base()}/uploads`, undefined, { raw: file, headers: { "content-type": file.type } }); showLogo(r.uploadId); toast("Logo uploaded. Press Save to use it.", "good"); }
    catch (err) { toast(err.message, "bad"); ev.target.value = ""; }
  });
  $("[data-logo-remove]", of).addEventListener("click", () => showLogo(""));
  onSubmit(of, async (v) => {
    const r = await patch(`${base()}`, v);
    if (r.review) toast("Sent for approval. Your current details stay until TicketRoom approves the change.", "good");
    else toast(r.unchanged ? "Nothing changed." : reviewed ? "Your waiting change was withdrawn: these are your current details." : "Saved.", "good");
    if (reviewed) settings();
  });
  $("[data-withdraw-details]")?.addEventListener("click", async (ev) => {
    if (!(await confirmDialog("Withdraw this change?", "Your current details stay as they are. You can send a new change any time.", { confirm: "Withdraw" }))) return;
    ev.currentTarget.disabled = true;
    try { await del(`${base()}/details-change`); toast("Change withdrawn.", "good"); } catch (err) { toast(err.message, "bad"); }
    settings();
  });
  $("#su-on")?.addEventListener("change", async (ev) => {
    try { await put(`${base()}/sales-updates`, { on: ev.target.checked }); toast(ev.target.checked ? "Sales updates are on." : "Sales updates are off.", "good"); }
    catch (err) { ev.target.checked = !ev.target.checked; toast(err.message, "bad"); }
  });
  $("#org-delete-request").addEventListener("click", () => accountDeletionDialog({ email: currentUser?.email }));
  if ($("#bf")) onSubmit($("#bf"), async (v, f) => { await put(`${base()}/bank`, v); toast("Bank details saved.", "good"); f.elements.accountNumber.value = ""; await loadOrg(); settings(); });
}

async function loadOrg() {
  ORGS = (await get("/api/organiser/orgs")).organisers;
  const want = localStorage.getItem("tr_org");
  const pick = ORGS.find((o) => o.id === want) || ORGS[0];
  ORG = pick ? (await get(`/api/organiser/${pick.id}`)).organiser : null;
  if (ORG && can("owner", "manager")) try { QUERIES = (await get(`/api/organiser/${ORG.id}/queries`)).open; } catch { QUERIES = 0; }
  await loadVerif();
}
async function loadVerif() {
  if (!ORG) { VERIF = null; return; }
  try { VERIF = (await get(`/api/organiser/${ORG.id}/verification`)).verification; } catch { VERIF = null; }
}

(async () => {
  await header($("#header"), { portal: "organiser" });
  // Links from emails work signed out: choose a new password, confirm an email.
  if (emailLinkPage("organiser")) return;
  // Signed out: a welcome, not a bare sign-in box.
  const u = await me();
  // One account, one portal: customer and staff accounts never get in here.
  if (u && accountType(u) !== "organiser") return wrongAccountPage(u, "organiser");
  if (!u) {
    render($("#sidenav"), "");
    render(main, html`<section class="welcome card"><span class="tk-label">Organiser portal</span><h1>Sell tickets, scan people in, get paid</h1>
      <p class="lead">Sign in to manage your events. New to TicketRoom? Create your organiser account in one step: listing free events costs nothing.</p>
      <div class="row"><button class="btn btn-primary" data-in>Sign in</button><button class="btn btn-ghost" data-start>Start selling</button></div>
      <p class="small muted mb-0">Buying tickets instead? <a href="/">Browse events</a></p></section>`);
    $("[data-in]").addEventListener("click", () => authDialog("signin", { onDone: () => location.reload(), portal: "organiser" }));
    $("[data-start]").addEventListener("click", () => organiserSignupDialog());
    return;
  }
  await header($("#header"), { portal: "organiser" });
  FEATURES = await features();
  await loadOrg();
  nav();
  if (!ORG) { render($("#sidenav"), ""); return apply(); }
  refreshButtons(router([
    ["/", dashboard], ["/apply", apply], ["/events", events], ["/events/new", newEvent], ["/events/:id", (p) => eventWorkspace(p)], ["/events/:id/:tab", (p) => eventWorkspace(p)], ["/events/:id/vendors/:vendor", (p) => eventWorkspace({ id: p.id, tab: "vendors", vendor: p.vendor })], ["/events/:id/vendors/:vendor/:section", (p) => eventWorkspace({ id: p.id, tab: "vendors", vendor: p.vendor, section: p.section })],
    ["/verification", verification], ["/queries", queries], ["/queries/:id", (p) => query(p)], ["/marketing", marketing], ["/promote", promoteHome], ["/posters", posterEvents], ["/posters/:id", (p) => posterPage(p)], ["/letters", letterPage], ["/business-profile", profilePage], ["/refunds", gate("finance", refunds)], ["/finance", gate("finance", finance)], ["/team", team], ["/settings", settings], ["/guide", guidePage], ["/how", howPage], ["/safety", safetyTipsPage],
  ], () => { location.hash = "#/"; }));
})();

// Pre-registration (lib/prereg.php): how many signed up before sales open, the
// latest names, and the full list as a spreadsheet.
async function preregCard(el, d) {
  const url = `${base()}/events/${d.event.id}/preregistrations`;
  const r = await get(url);
  if (!el.isConnected) return;
  const card = document.createElement("section");
  card.className = "card prereg-card";
  render(card, html`<div class="card-title"><h3>Pre-registration</h3>${r.count ? html`<a class="btn btn-ghost btn-sm" href="${url}?format=csv" download>Download the list</a>` : ""}</div>
    <p class="mb-0"><strong class="prereg-n">${r.count}</strong> ${r.count === 1 ? "person has" : "people have"} pre-registered.
      ${r.open ? html`We email them once when sales open${d.event.sales_start_at ? html`, ${fmtDateTime(d.event.sales_start_at)}` : ""}.` : r.notified ? html`${r.notified} emailed when sales opened.` : ""}</p>
    ${r.list.length ? html`<ul class="small muted prereg-list">${r.list.slice(0, 5).map((x) => html`<li>${x.full_name} · ${fmtDateTime(x.created_at)}</li>`)}</ul>` : ""}`);
  el.prepend(card);
}
