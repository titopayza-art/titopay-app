// Letters and a business profile for organisers (#/letters and #/business-profile).
// Both are filled in from the organiser's details and events, can be edited on the page,
// and print on A4 (or save as PDF from the print dialog). Nothing here is sent or saved on
// the server: a draft stays in this browser only. Helpers come in from organiser.js.

const INKS = [["#0E1A30", "Navy"], ["#1F5135", "Forest"], ["#9C3B22", "Brick"], ["#5B3A8C", "Plum"], ["#17607A", "Teal"], ["#1C1C1C", "Black"]];

// Words in [brackets] are left for the organiser to fill in; {tokens} come from the event.
const LETTERS = [
  { key: "sponsor", name: "Sponsorship request", note: "Ask a brand to back your event", subject: "Sponsorship proposal: {event}",
    body: `We are {org}, and we are hosting {event} at {venue} {when}. We expect {guests}, and we would like to invite {them} to come on board as a sponsor.

Sponsors receive:
- their logo on our posters, ticket page and social media posts
- a mention by name from the stage and in our emails to ticket holders
- space at the event for a stand, sampling or a branded activation
- complimentary tickets for their team and clients

We are open to cash, product or service sponsorship, and we will shape a package around what matters to your brand. After the event we will send you a short report with attendance and reach.

Could we set up a 20 minute call in the next two weeks? You can reach me on {phone} or {email}.` },
  { key: "venue", name: "Venue booking request", note: "Ask a venue for a date and a quote", subject: "Venue booking request: {event}",
    body: `We would like to book {venue} for {event} {when}.

About the event:
- Expected guests: {capacity}
- Type of event: {category}
- Access needed: from [set-up time] for set-up, until [time] for break-down

Please let us know whether the date is available, the hire fee and deposit, what is included (furniture, power, sound, security and cleaning), and any house rules we should plan for, such as noise limits or approved suppliers.

Tickets are sold online, so we can share expected numbers with you as sales come in.

We would appreciate a quote by [date]. You can reach me on {phone} or {email}.` },
  { key: "neighbours", name: "Notice to neighbours", note: "Let the people nearby know what to expect", dear: "Dear neighbour", subject: "Notice of an event in your area: {event}",
    body: `We would like to let you know that {org} is hosting {event} at {venue} {when}.

What to expect:
- Guests arriving from [time] and leaving by [time]
- Music until [time]
- More traffic and parking in the surrounding streets during these hours

We have arranged [marshals and security] to manage parking and keep driveways clear, and our team will clean the surrounding streets afterwards.

If you have any concerns before or on the day, please contact me directly on {phone} or {email}. Thank you for your patience.` },
  { key: "permission", name: "Permission request", note: "For a landowner, park, school or municipality", subject: "Request for permission to host {event}",
    body: `{org} would like to request permission to host {event} at {venue} {when}.

The event:
- Expected attendance: {capacity}
- Activities: [music, food stalls, a 5 km route]
- Set-up and break-down: [times]

We will provide security, first aid, toilets and waste removal in line with your requirements, and we can supply our safety plan, public liability insurance and any other documents you need.

Please let us know the application process, the fees and the documents required. We are happy to meet on site at a time that suits you.` },
  { key: "vendors", name: "Invitation to vendors", note: "Invite food, drink and craft traders", subject: "Invitation to trade at {event}",
    body: `We are inviting a small number of vendors to trade at {event} at {venue} {when}. We expect {guests} and are looking for [food, drinks and crafts] that suit the event.

What we offer:
- A trading space of [size] with [power, a table or a gazebo]
- Your business listed on our event page and social media posts
- Set-up from [time]

The stall fee is [amount]. Spaces are confirmed once the fee is paid.

If you would like to take part, please reply by [date] with your business name, what you sell, and your power and space needs.` },
  { key: "media", name: "Media invitation", note: "Invite a journalist, blogger or photographer", subject: "Media invitation: {event}",
    body: `We would like to invite you to cover {event}, taking place at {venue} {when}.

{summary}

We can offer:
- Media access for you and a photographer
- Interviews with [names] before or after the event
- Photos and press material on request

Please confirm your attendance by [date] so that we can arrange your access. Bring this letter or your media accreditation to the entrance.` },
  { key: "thanks", name: "Thank you to a sponsor", note: "After the event, for a sponsor or partner", subject: "Thank you for supporting {event}",
    body: `Thank you for supporting {event}. With your help we welcomed {sold} to {venue}.

[One or two highlights: a moment from the day, what guests said, photos you can share.]

We would welcome the chance to work with you again and will be in touch about our next events.` },
  { key: "blank", name: "Blank letter", note: "Your letterhead, your own words", subject: "", body: "" },
];

export function documentsKit(h) {
  const { html, raw, render, $, $$, get, toast, svgIcon, categoryLabel, whenOf, dailyOf, me } = h;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const load = (k) => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked: the page still works */ } };
  const today = () => new Date().toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric" });
  const hosted = (e) => ["published", "completed"].includes(e.status);
  // "on Saturday, 23 January 2027, from 17:00 to 23:00", "from 5 June to 7 June 2027, starting at 10:00"
  // or "every Tue and Thu until 10 February, with sessions at 05:30".
  function whenWords(e) {
    if (!e) return "on [date]";
    const w = whenOf(e), d = dailyOf(e);
    if (d) {
      const days = { "Every day": "every day", Weekdays: "on weekdays", Weekends: "on weekends" }[d.short] || `every ${d.short}`;
      const at = d.times.length ? `, with sessions at ${w.time.replace(/^Sessions at /, "")}` : d.hours ? `, open from ${d.hours}` : "";
      return w.date.replace(d.short, days) + at;
    }
    return w.time.startsWith("From ") ? `from ${w.date}, starting at ${w.time.slice(5)}` : `on ${w.date}, from ${w.time}`;
  }
  function tokens(e, list, org, to) {
    const row = e && list.find((x) => x.id === e.id);
    const sold = row?.sold || 0;
    // A run club or tour counts its places per session; a one-off event its capacity.
    let per = 0; try { per = e && dailyOf(e) ? Number(JSON.parse(e.schedule_json).places) || 0 : 0; } catch { per = 0; }
    const n = (x) => Number(x).toLocaleString("en-ZA");
    return {
      guests: per ? `up to ${n(per)} people a session` : e?.capacity ? `up to ${n(e.capacity)} guests` : "up to [number of] guests",
      event: e?.title || "[event name]", when: whenWords(e), venue: e?.venue_name || "[venue]", city: e?.city || "[town or city]",
      capacity: per ? `${n(per)} a session` : e?.capacity ? n(e.capacity) : "[number of]", sold: sold ? `${sold.toLocaleString("en-ZA")} guests` : "[number of] guests",
      category: (e && categoryLabel(e.category)) || "[type of event]", summary: e?.summary || "[One or two sentences about the event and why it is worth covering.]",
      org: org.name, phone: org.contactPhone || "[phone]", email: org.contactEmail || "[email]", them: to.toOrg || "your company",
      link: e?.slug ? `${location.host}/events/${e.slug}` : "",
    };
  }
  const fill = (text, t) => String(text || "").replace(/\{(\w+)\}/g, (m, k) => (k in t ? t[k] : m));
  // Paragraphs, "- " lists, and [fill-ins] marked on screen.
  function bodyHtml(text) {
    const mark = (s) => esc(s).replace(/\[([^\]\n]+)\]/g, '<mark class="doc-fill">[$1]</mark>');
    return String(text || "").trim().split(/\n\s*\n/).filter((b) => b.trim()).map((block) => {
      const ls = block.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim());
      if (ls.length && ls.every((l) => /^\s*[-•]\s+/.test(l))) return `<ul>${ls.map((l) => `<li>${mark(l.replace(/^\s*[-•]\s+/, ""))}</li>`).join("")}</ul>`;
      const intro = ls.length > 1 && ls.slice(1).every((l) => /^\s*[-•]\s+/.test(l));
      if (intro) return `<p>${mark(ls[0])}</p><ul>${ls.slice(1).map((l) => `<li>${mark(l.replace(/^\s*[-•]\s+/, ""))}</li>`).join("")}</ul>`;
      return `<p>${ls.map(mark).join("<br>")}</p>`;
    }).join("");
  }
  // The TicketRoom line at the foot of every letter and profile page.
  const TR_MARK = `<span class="doc-tr"><svg viewBox="7 10 36 26" aria-hidden="true"><path d="M10 10h30a3 3 0 0 1 3 3v6a4 4 0 0 0 0 8v6a3 3 0 0 1-3 3H10a3 3 0 0 1-3-3v-6a4 4 0 0 0 0-8v-6a3 3 0 0 1 3-3z"/></svg><span>Tickets available on <b>TicketRoom.co.za</b></span></span>`;
  const inkPicker = (name, cur) => html`<div class="doc-inks" role="radiogroup" aria-label="Colour">${INKS.map(([c, label]) => html`<button type="button" class="doc-ink" role="radio" aria-checked="${c === cur ? "true" : "false"}" data-${name}="${c}" style="--sw:${c}" title="${label}"><span class="sr-only">${label}</span></button>`)}</div>`;
  const logoHtml = (org, cls) => (org.logoUploadId ? `<img class="${cls}" src="/media/${esc(org.logoUploadId)}" alt="">` : `<span class="${cls} doc-mono" aria-hidden="true">${esc(org.name.trim().charAt(0).toUpperCase())}</span>`);
  async function eventList(base) { return (await get(`${base}/events`)).filter((e) => e.status !== "cancelled"); }
  const detailCache = new Map();
  async function detail(base, id) {
    if (!id) return null;
    if (!detailCache.has(id)) detailCache.set(id, get(`${base}/events/${id}`).then((d) => d.event).catch(() => null));
    return detailCache.get(id);
  }

  // ------------------------------------------------------------------ letters
  async function letters(main, { base, org, head }) {
    const [list, u] = await Promise.all([eventList(base), me().catch(() => null)]);
    const now = Date.now();
    const upcoming = list.filter((e) => new Date(e.ends_at || e.starts_at) > now).sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
    const key = `tr_letters_${org.id}`;
    const stored = load(key) || {};
    const s = {
      template: LETTERS.some((l) => l.key === stored.template) ? stored.template : "sponsor",
      eventId: list.some((e) => e.id === stored.eventId) ? stored.eventId : (upcoming[0] || list[0])?.id || "",
      toName: "", toOrg: "", toAddress: "", dear: "", ref: "", subject: "", body: "",
      signName: stored.signName ?? (u?.full_name || ""), signRole: stored.signRole ?? (org.role === "owner" ? "Founder" : "Events team"),
      close: stored.close || "Kind regards", ink: stored.ink || INKS[0][0], style: stored.style || "left", edited: false,
    };
    const drafts = stored.drafts || {};
    let ev = await detail(base, s.eventId);
    const tpl = () => LETTERS.find((l) => l.key === s.template);
    // A saved draft for this letter and event, else fresh wording (and the letter's own greeting,
    // unless keepDear: the event or recipient changed, so a greeting typed in stays).
    function words(force, keepDear = false) {
      const d = drafts[s.template];
      if (!force && d && d.eventId === s.eventId) { Object.assign(s, { toName: d.toName || "", toOrg: d.toOrg || "", toAddress: d.toAddress || "", dear: d.dear || "", ref: d.ref || "", subject: d.subject, body: d.body, edited: !!d.edited }); return; }
      const t = tokens(ev, list, org, s);
      s.subject = fill(tpl().subject, t); s.body = fill(tpl().body, t); s.edited = false;
      if (!keepDear) s.dear = tpl().dear || "";
    }
    function persist() {
      drafts[s.template] = { eventId: s.eventId, toName: s.toName, toOrg: s.toOrg, toAddress: s.toAddress, dear: s.dear, ref: s.ref, subject: s.subject, body: s.body, edited: s.edited };
      save(key, { template: s.template, eventId: s.eventId, signName: s.signName, signRole: s.signRole, close: s.close, ink: s.ink, style: s.style, drafts });
    }
    words(false);
    const salutation = () => s.dear.trim() || (s.toName.trim() ? `Dear ${s.toName.trim()}` : "Dear Sir or Madam");
    const contact = [org.contactEmail, org.contactPhone].filter(Boolean);
    function sheet() {
      const to = [s.toName, s.toOrg, ...s.toAddress.split("\n")].map((x) => x.trim()).filter(Boolean);
      return `<article class="doc-sheet lt-sheet lt-${s.style}" style="--doc-ink:${esc(s.ink)}" data-sheet>
        <header class="lt-head">${logoHtml(org, "lt-logo")}<div class="lt-org"><strong>${esc(org.name)}</strong><span>${contact.map(esc).join("<i></i>")}</span></div></header>
        <div class="lt-meta"><span>${esc(today())}</span>${s.ref.trim() ? `<span>Our ref: ${esc(s.ref.trim())}</span>` : ""}</div>
        ${to.length ? `<address class="lt-to">${to.map(esc).join("<br>")}</address>` : ""}
        <p class="lt-dear">${esc(salutation())},</p>
        ${s.subject.trim() ? `<p class="lt-subj">${esc(s.subject.trim())}</p>` : ""}
        <div class="lt-body">${bodyHtml(s.body) || '<p class="doc-fill-p"><mark class="doc-fill">[Your letter]</mark></p>'}</div>
        <p class="lt-close">${esc(s.close)},</p>
        <div class="lt-sign" aria-hidden="true"></div>
        <p class="lt-who"><strong>${esc(s.signName || "[Your name]")}</strong><br>${esc([s.signRole, org.name].filter(Boolean).join(", "))}</p>
        <footer class="lt-foot"><span>${esc([org.name, ...contact].join("  ·  "))}</span>${TR_MARK}</footer>
      </article>`;
    }
    const plain = () => [org.name, contact.join(" | "), "", today(), s.ref.trim() ? `Our ref: ${s.ref.trim()}` : "", "", s.toName, s.toOrg, s.toAddress, "", `${salutation()},`, "", s.subject, "", s.body.trim(), "", `${s.close},`, "", s.signName, [s.signRole, org.name].filter(Boolean).join(", ")]
      .filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n").replace(/\n{3,}/g, "\n\n").trim();
    const paint = () => {
      const paper = $("[data-paper]", main); paper.innerHTML = sheet();
      const el = $("[data-sheet]", paper), hint = $("[data-fit]", main);
      hint.hidden = el.offsetHeight <= el.offsetWidth * 1.415 + 2;
      hint.textContent = "This letter runs onto a second page. Shorten it to keep it on one page.";
    };

    render(main, html`<div class="doc-print">${head("Letter templates", "Ready-written letters on your own letterhead, filled in from your event. Edit the wording, then print or save as PDF.",
      html`<button type="button" class="btn btn-ghost no-print doc-jump" data-jump>${svgIcon("file", 16)} See the letter</button><button class="btn btn-ghost no-print" data-copy>${svgIcon("copy", 16)} Copy text</button><button class="btn btn-primary no-print" data-print>${svgIcon("download", 16)} Print or save as PDF</button>`)}
      <div class="doc-grid">
        <form class="doc-form no-print" data-form autocomplete="off">
          <section class="card"><h2 class="ps-h">Letter</h2>
            <div class="lt-picks" role="radiogroup" aria-label="Letter">${LETTERS.map((l) => html`<button type="button" class="lt-pick" role="radio" aria-checked="${l.key === s.template ? "true" : "false"}" data-tpl="${l.key}"><strong>${l.name}</strong><span>${l.note}</span></button>`)}</div>
            <div class="field mt"><label for="lt-ev">Event</label><select id="lt-ev" name="eventId"><option value="">No event</option>${list.map((e) => html`<option value="${e.id}" ${raw(e.id === s.eventId ? "selected" : "")}>${e.title}</option>`)}</select><span class="hint">Its name, date, venue and numbers are written in for you.</span></div>
          </section>
          <section class="card"><h2 class="ps-h">To</h2>
            <div class="grid-2"><div class="field"><label for="lt-tn">Name</label><input id="lt-tn" name="toName" maxlength="120" placeholder="Thandi Mokoena" value="${s.toName}"></div>
              <div class="field"><label for="lt-to">Company or office</label><input id="lt-to" name="toOrg" maxlength="140" placeholder="Marketing department" value="${s.toOrg}"></div></div>
            <div class="field"><label for="lt-ta">Address <span class="muted">(optional)</span></label><textarea id="lt-ta" name="toAddress" rows="2" maxlength="300">${s.toAddress}</textarea></div>
            <div class="grid-2"><div class="field"><label for="lt-dr">Greeting</label><input id="lt-dr" name="dear" maxlength="80" placeholder="${salutation()}" value="${s.dear}"></div>
              <div class="field"><label for="lt-rf">Our reference <span class="muted">(optional)</span></label><input id="lt-rf" name="ref" maxlength="40" value="${s.ref}"></div></div>
          </section>
          <section class="card"><div class="card-title"><h2 class="ps-h">Wording</h2><button type="button" class="btn btn-ghost btn-sm" data-reset>${svgIcon("refresh", 14)} Reset wording</button></div>
            <div class="field"><label for="lt-sb">Subject</label><input id="lt-sb" name="subject" maxlength="160" value="${s.subject}"></div>
            <div class="field"><label for="lt-bd">Letter</label><textarea id="lt-bd" name="body" rows="14">${s.body}</textarea><span class="hint">Words in [brackets] are for you to fill in. Start a line with "- " for a list.</span></div>
          </section>
          <section class="card"><h2 class="ps-h">Signed by</h2>
            <div class="grid-2"><div class="field"><label for="lt-sn">Name</label><input id="lt-sn" name="signName" maxlength="120" value="${s.signName}"></div>
              <div class="field"><label for="lt-sr">Role</label><input id="lt-sr" name="signRole" maxlength="80" value="${s.signRole}"></div></div>
            <div class="field"><label for="lt-cl">Sign-off</label><select id="lt-cl" name="close">${["Kind regards", "Yours sincerely", "Yours faithfully", "With thanks", "Warm regards"].map((c) => html`<option ${raw(c === s.close ? "selected" : "")}>${c}</option>`)}</select></div>
            <div class="field"><span class="label">Letterhead</span>${inkPicker("ink", s.ink)}
              <div class="doc-seg mt-s" role="radiogroup" aria-label="Letterhead layout">${[["left", "Name on the left"], ["centre", "Centred"], ["band", "Colour band"]].map(([k, l]) => html`<button type="button" role="radio" aria-checked="${k === s.style ? "true" : "false"}" data-style="${k}">${l}</button>`)}</div></div>
            <p class="small muted mb-0">Your logo, name and contact details come from <a href="#/settings">Settings</a>. Drafts are kept in this browser only.</p>
          </section>
        </form>
        <div class="doc-col"><p class="doc-hint callout warn small" data-fit hidden></p><div class="doc-paper" data-paper aria-label="Letter preview"></div></div>
      </div></div>`);
    paint();
    const form = $("[data-form]", main);
    form.addEventListener("input", (e) => {
      const n = e.target.name; if (!n || n === "eventId") return;
      s[n] = e.target.value;
      if (n === "subject" || n === "body") s.edited = true;
      if (n === "toOrg" && !s.edited) { words(true, true); $("#lt-sb").value = s.subject; $("#lt-bd").value = s.body; }
      if (n === "toName" || n === "dear") $("#lt-dr").placeholder = salutation();
      persist(); paint();
    });
    form.addEventListener("change", async (e) => {
      if (e.target.name === "close") { s.close = e.target.value; persist(); paint(); }
      if (e.target.name !== "eventId") return;
      s.eventId = e.target.value; ev = await detail(base, s.eventId);
      if (s.edited) toast("Your own wording was kept. Use Reset wording to write in this event.");
      else { words(true, true); $("#lt-sb").value = s.subject; $("#lt-bd").value = s.body; }
      persist(); paint();
    });
    const sync = () => { for (const n of ["toName", "toOrg", "toAddress", "dear", "ref", "subject", "body"]) form.elements[n].value = s[n]; $("#lt-dr").placeholder = salutation(); };
    $$("[data-tpl]", main).forEach((b) => b.addEventListener("click", () => {
      persist();
      s.template = b.dataset.tpl;
      $$("[data-tpl]", main).forEach((x) => x.setAttribute("aria-checked", x === b ? "true" : "false"));
      words(false);
      sync(); persist(); paint();
    }));
    $("[data-reset]", main).addEventListener("click", () => { words(true); sync(); persist(); paint(); });
    $$("[data-ink]", main).forEach((b) => b.addEventListener("click", () => { s.ink = b.dataset.ink; $$("[data-ink]", main).forEach((x) => x.setAttribute("aria-checked", x === b ? "true" : "false")); persist(); paint(); }));
    $$("[data-style]", main).forEach((b) => b.addEventListener("click", () => { s.style = b.dataset.style; $$("[data-style]", main).forEach((x) => x.setAttribute("aria-checked", x === b ? "true" : "false")); persist(); paint(); }));
    $("[data-print]", main).addEventListener("click", () => window.print());
    $("[data-jump]", main).addEventListener("click", () => $("[data-paper]", main).scrollIntoView({ behavior: "smooth", block: "start" }));
    $("[data-copy]", main).addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(plain()); toast("Letter copied. Paste it into an email or document."); }
      catch { toast("Your browser blocked copying. Select the letter text and copy it instead."); }
    });
  }

  // ------------------------------------------------------------------ business profile
  const OFFERS = { run_club: "Run clubs", attraction: "Tours and attractions" };
  async function profile(main, { base, org, head }) {
    const [list, u] = await Promise.all([eventList(base), me().catch(() => null)]);
    const done = list.filter(hosted).sort((a, b) => new Date(b.starts_at) - new Date(a.starts_at));
    const past = done.filter((e) => new Date(e.ends_at || e.starts_at) < Date.now());
    const details = (await Promise.all(done.slice(0, 30).map((e) => detail(base, e.id)))).filter(Boolean);
    const byId = new Map(details.map((e) => [e.id, e]));
    const cities = [...new Set(details.map((e) => (e.city || "").trim()).filter(Boolean))];
    const first = past.length ? new Date(past[past.length - 1].starts_at).getFullYear() : 0;
    const numbers = [
      ["events", past.length === 1 ? "Event hosted" : "Events hosted", past.length],
      ["upcoming", done.length - past.length === 1 ? "Upcoming event" : "Upcoming events", done.length - past.length],
      ["tickets", "Tickets issued", done.reduce((n, e) => n + (e.sold || 0), 0)],
      ["cities", cities.length === 1 ? "City" : "Cities", cities.length],
      ["since", "Hosting since", first],
    ].filter(([, , v]) => v > 0);
    const offerGuess = [...new Set(details.map((e) => OFFERS[e.format] || categoryLabel(e.category)).filter(Boolean))].slice(0, 6);
    const key = `tr_profile_${org.id}`;
    const stored = load(key) || {};
    const s = {
      tagline: stored.tagline ?? (cities.length ? `Events in ${cities.slice(0, 3).join(", ")}` : ""),
      about: stored.about ?? (org.description || ""),
      offer: stored.offer ?? offerGuess.join("\n"),
      show: stored.show || Object.fromEntries(numbers.map(([k]) => [k, true])),
      picks: (stored.picks || done.slice(0, 6).map((e) => e.id)).filter((id) => byId.has(id)).slice(0, 6),
      team: stored.team ?? (u?.full_name ? `${u.full_name}, ${org.role === "owner" ? "Founder" : "Events"}` : ""),
      email: stored.email ?? (org.contactEmail || ""), phone: stored.phone ?? (org.contactPhone || ""),
      website: stored.website || "", social: stored.social || "", area: stored.area ?? (cities[0] || ""),
      ink: stored.ink || INKS[0][0], cover: stored.cover || "photo",
    };
    const persist = () => save(key, s);
    const fmtNum = (k, v) => (k === "since" ? String(v) : Number(v).toLocaleString("en-ZA"));
    const evDate = (e) => (dailyOf(e) ? `${whenOf(e).date}` : new Date(e.starts_at).toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric" }));
    function sheets() {
      const picks = s.picks.map((id) => byId.get(id)).filter(Boolean);
      const coverImg = s.cover === "photo" && picks.find((e) => e.image_upload_id);
      const offer = s.offer.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 8);
      const team = s.team.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 6).map((l) => { const i = l.indexOf(","); return i > 0 ? [l.slice(0, i).trim(), l.slice(i + 1).trim()] : [l, ""]; });
      const nums = numbers.filter(([k]) => s.show[k]);
      const reach = [["Email", s.email], ["Phone", s.phone], ["Website", s.website], ["Social media", s.social], ["Based in", s.area]].filter(([, v]) => v.trim());
      const about = bodyHtml(s.about) || '<p><mark class="doc-fill">[A few sentences about who you are, the events you put on, and who comes to them.]</mark></p>';
      const p1 = `<article class="doc-sheet bp-sheet" style="--doc-ink:${esc(s.ink)}" data-sheet>
        <header class="bp-cover${coverImg ? " has-img" : ""}">${coverImg ? `<img class="bp-cover-img" src="/media/${esc(coverImg.image_upload_id)}" alt="">` : ""}
          <div class="bp-cover-in">${logoHtml(org, "bp-logo")}<p class="bp-kicker">Company profile</p><h1 class="bp-name">${esc(org.name)}</h1>${s.tagline.trim() ? `<p class="bp-tag">${esc(s.tagline.trim())}</p>` : ""}</div></header>
        <div class="bp-body">
          <section class="bp-about"><h2 class="bp-h">About us</h2>${about}</section>
          ${nums.length ? `<section class="bp-nums" style="--n:${nums.length}">${nums.map(([k, label, v]) => `<div><b>${esc(fmtNum(k, v))}</b><span>${esc(label)}</span></div>`).join("")}</section><p class="bp-src">Figures from our ticketing records on TicketRoom, ${esc(today())}.</p>` : ""}
          ${offer.length ? `<section><h2 class="bp-h">What we do</h2><ul class="bp-offer">${offer.map((o) => `<li>${esc(o)}</li>`).join("")}</ul></section>` : ""}
        </div>
      </article>`;
      const p2 = `<article class="doc-sheet bp-sheet" style="--doc-ink:${esc(s.ink)}" data-sheet>
        <div class="bp-body">
          <div class="bp-run"><strong>${esc(org.name)}</strong><span>Company profile</span></div>
          ${picks.length ? `<section><h2 class="bp-h">Recent and upcoming events</h2><div class="bp-events">${picks.map((e) => `<div class="bp-ev">${e.image_upload_id ? `<img src="/media/${esc(e.image_upload_id)}" alt="">` : `<span class="bp-ev-ph" aria-hidden="true"></span>`}
            <div><strong>${esc(e.title)}</strong><span>${esc(evDate(e))}</span><span>${esc([e.venue_name, e.city].filter(Boolean).join(", "))}</span></div></div>`).join("")}</div></section>` : ""}
          ${team.length ? `<section><h2 class="bp-h">Our team</h2><div class="bp-team">${team.map(([n, r]) => `<div><span class="bp-init" aria-hidden="true">${esc(n.split(/\s+/).map((w) => w.charAt(0)).slice(0, 2).join("").toUpperCase())}</span><div><strong>${esc(n)}</strong>${r ? `<span class="bp-role">${esc(r)}</span>` : ""}</div></div>`).join("")}</div></section>` : ""}
          <section class="bp-reach"><h2 class="bp-h">Work with us</h2><p>For sponsorship, partnerships, venue hire or bookings, get in touch.</p>
            <dl>${reach.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v.trim())}</dd></div>`).join("")}</dl></section>
        </div>
        <footer class="bp-foot"><span>${esc(org.name)}${org.ref ? `  ·  Organiser ID ${esc(org.ref)}` : ""}</span>${TR_MARK}</footer>
      </article>`;
      return p1 + p2;
    }
    const paint = () => {
      const paper = $("[data-paper]", main); paper.innerHTML = sheets();
      const over = $$("[data-sheet]", paper).map((el, i) => ($$("[data-sheet], .bp-about", el).concat(el).some((x) => x.scrollHeight > x.clientHeight + 2) ? i + 1 : 0)).filter(Boolean);
      const hint = $("[data-fit]", main);
      hint.hidden = !over.length;
      hint.textContent = over.length ? `Some text does not fit on page ${over.join(" and ")}. Shorten the about text, the lists, or pick fewer events.` : "";
    };
    render(main, html`<div class="doc-print">${head("Business profile", "A two-page company profile for sponsors, venues and partners, built from your details and your events on TicketRoom. Edit it, then print or save as PDF.",
      html`<button type="button" class="btn btn-ghost no-print doc-jump" data-jump>${svgIcon("file", 16)} See the profile</button><button class="btn btn-primary no-print" data-print>${svgIcon("download", 16)} Print or save as PDF</button>`)}
      <div class="doc-grid">
        <form class="doc-form no-print" data-form autocomplete="off">
          <section class="card"><h2 class="ps-h">Who you are</h2>
            <div class="field"><label for="bp-tg">One line about you</label><input id="bp-tg" name="tagline" maxlength="90" placeholder="Live music and food markets in Johannesburg" value="${s.tagline}"></div>
            <div class="field"><label for="bp-ab">About us</label><textarea id="bp-ab" name="about" rows="6" maxlength="1500" placeholder="Who you are, the events you put on, and who comes to them.">${s.about}</textarea></div>
            <div class="field"><label for="bp-of">What we do <span class="muted">(one per line)</span></label><textarea id="bp-of" name="offer" rows="4" maxlength="400" placeholder="Concerts\nFood markets\nCorporate year-end functions">${s.offer}</textarea></div>
          </section>
          <section class="card"><h2 class="ps-h">Your numbers</h2>
            ${numbers.length ? html`<p class="small muted">From your ticket sales on TicketRoom. Revenue is never shown.</p>${numbers.map(([k, label, v]) => html`<label class="check"><input type="checkbox" name="show" value="${k}" ${raw(s.show[k] ? "checked" : "")}><span>${label}: <strong>${fmtNum(k, v)}</strong></span></label>`)}`
              : html`<p class="small muted mb-0">Your numbers appear here once you have a published event.</p>`}
          </section>
          <section class="card"><h2 class="ps-h">Events to show <span class="muted small">(up to 6)</span></h2>
            ${details.length ? html`<div class="bp-picks">${details.map((e) => html`<label class="check"><input type="checkbox" name="pick" value="${e.id}" ${raw(s.picks.includes(e.id) ? "checked" : "")}><span>${e.title} <span class="muted small">${evDate(e)}</span></span></label>`)}</div>`
              : html`<p class="small muted mb-0">Published events will be listed here.</p>`}
          </section>
          <section class="card"><h2 class="ps-h">Team and contact</h2>
            <div class="field"><label for="bp-tm">Team <span class="muted">(name, role: one per line)</span></label><textarea id="bp-tm" name="team" rows="3" maxlength="400" placeholder="Lerato Dlamini, Founder">${s.team}</textarea></div>
            <div class="grid-2"><div class="field"><label for="bp-em">Email</label><input id="bp-em" name="email" maxlength="120" value="${s.email}"></div>
              <div class="field"><label for="bp-ph">Phone</label><input id="bp-ph" name="phone" maxlength="40" value="${s.phone}"></div>
              <div class="field"><label for="bp-wb">Website</label><input id="bp-wb" name="website" maxlength="120" placeholder="www.example.co.za" value="${s.website}"></div>
              <div class="field"><label for="bp-sc">Social media</label><input id="bp-sc" name="social" maxlength="120" placeholder="@yourname on Instagram" value="${s.social}"></div></div>
            <div class="field"><label for="bp-ar">Based in</label><input id="bp-ar" name="area" maxlength="120" value="${s.area}"></div>
          </section>
          <section class="card"><h2 class="ps-h">Look</h2>${inkPicker("ink", s.ink)}
            <div class="doc-seg mt-s" role="radiogroup" aria-label="Cover">${[["photo", "Event photo cover"], ["colour", "Colour cover"]].map(([k, l]) => html`<button type="button" role="radio" aria-checked="${k === s.cover ? "true" : "false"}" data-cover="${k}">${l}</button>`)}</div>
            <p class="small muted mb-0 mt-s">Your logo and name come from <a href="#/settings">Settings</a>. Drafts are kept in this browser only.</p>
          </section>
        </form>
        <div class="doc-col"><p class="doc-hint callout warn small" data-fit hidden></p><div class="doc-paper" data-paper aria-label="Profile preview"></div></div>
      </div></div>`);
    paint();
    const form = $("[data-form]", main);
    form.addEventListener("input", (e) => {
      const { name, value } = e.target;
      if (name === "show") s.show[value] = e.target.checked;
      else if (name === "pick") {
        const on = $$('input[name="pick"]:checked', form).map((x) => x.value);
        if (on.length > 6) { e.target.checked = false; toast("Up to 6 events fit on the profile."); return; }
        s.picks = on;
      } else if (name in s) s[name] = value;
      persist(); paint();
    });
    $$("[data-ink]", main).forEach((b) => b.addEventListener("click", () => { s.ink = b.dataset.ink; $$("[data-ink]", main).forEach((x) => x.setAttribute("aria-checked", x === b ? "true" : "false")); persist(); paint(); }));
    $$("[data-cover]", main).forEach((b) => b.addEventListener("click", () => { s.cover = b.dataset.cover; $$("[data-cover]", main).forEach((x) => x.setAttribute("aria-checked", x === b ? "true" : "false")); persist(); paint(); }));
    $("[data-print]", main).addEventListener("click", () => window.print());
    $("[data-jump]", main).addEventListener("click", () => $("[data-paper]", main).scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  return { letters, profile, LETTERS };
}
