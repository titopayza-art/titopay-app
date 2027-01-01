// Admin portal, Calendar: South African public holidays, events by day, which
// months are busy, and customers' birthdays with birthday wishes
// (api/lib/calendar.php). One page, four cards: the month, coming up, busy
// months and birthday wishes.
import { html, raw, render, $, $$, get, put, toast, onSubmit, dialog, fmtDateTime, plural, spinner } from "/assets/core.js";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT = MONTHS.map((m) => m.slice(0, 3));
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const pad = (n) => String(n).padStart(2, "0");
const saToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" });
const dayLabel = (d) => `${Number(d.slice(8, 10))} ${SHORT[Number(d.slice(5, 7)) - 1]}`;
const longDate = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-ZA", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const shift = (month, by) => { const [y, m] = month.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1 + by, 1)); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}`; };

const STYLE = html`<style>
  .cal-layout { display: grid; gap: 16px; grid-template-columns: minmax(0, 1fr) 320px; align-items: start; }
  @media (max-width: 1279px) { .cal-layout { grid-template-columns: minmax(0, 1fr); } }
  .cal-bar { display: flex; align-items: center; gap: 8px; justify-content: space-between; margin-bottom: 12px; }
  .cal-bar .row { gap: 8px; flex-wrap: nowrap; }
  .cal-title { margin: 0; font-size: 1.15rem; text-align: center; flex: 1; min-width: 0; color: var(--t-navy-800); }
  .cal-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 1px; background: var(--line); border: 1px solid var(--line); border-radius: 12px; overflow: hidden; }
  .cal-dow { background: var(--card-2); padding: 8px 2px; text-align: center; font-size: .72rem; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; color: var(--muted); }
  .cal-cell { background: var(--card); min-height: 92px; padding: 6px 7px; border: 0; text-align: left; font: inherit; color: inherit; display: flex; flex-direction: column; gap: 4px; cursor: pointer; min-width: 0; }
  .cal-cell.wknd { background: var(--card-2); }
  .cal-cell.out { background: var(--surface); cursor: default; }
  .cal-cell:not(.out):hover, .cal-cell:focus-visible { outline: 2px solid var(--info); outline-offset: -2px; }
  .cal-n { font-weight: 650; font-size: .9rem; width: 26px; height: 26px; display: inline-grid; place-items: center; border-radius: 999px; }
  .cal-cell.today .cal-n { background: var(--navy-800); color: #fff; }
  html[data-theme="dark"] .cal-cell.today .cal-n { background: var(--navy-600); }
  .cal-tags { display: grid; gap: 3px; min-width: 0; }
  .cal-tag { font-size: .72rem; line-height: 1.3; border-radius: 6px; padding: 2px 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cal-tag.h { background: var(--good-bg); color: var(--good); white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .cal-tag.e { background: var(--info-bg); color: var(--info); }
  .cal-tag.b { color: var(--muted); padding-left: 0; }
  .cal-dots { display: none; gap: 3px; justify-content: center; }
  .cal-dot { width: 6px; height: 6px; border-radius: 50%; display: inline-block; }
  .cal-dot.h { background: var(--good); } .cal-dot.e { background: var(--info); } .cal-dot.b { background: var(--muted); }
  .cal-legend { display: flex; gap: 14px; flex-wrap: wrap; margin-top: 10px; font-size: .78rem; color: var(--muted); }
  .cal-legend span { display: inline-flex; align-items: center; gap: 5px; }
  @media (max-width: 640px) {
    .cal-cell { min-height: 52px; padding: 4px 2px; align-items: center; }
    .cal-tags { display: none; }
    .cal-dots { display: flex; }
    .cal-dow { font-size: .62rem; letter-spacing: 0; }
    .cal-bar .btn { padding-inline: 10px; }
    .cal-title { font-size: 1rem; }
  }
  .cal-coming { list-style: none; margin: 0; padding: 0; }
  .cal-coming li + li { border-top: 1px solid var(--line); }
  .cal-c { display: grid; grid-template-columns: 54px minmax(0, 1fr) auto; gap: 10px; align-items: center; width: 100%; padding: 10px 0; background: none; border: 0; font: inherit; color: inherit; text-align: left; cursor: pointer; min-height: 44px; }
  .cal-c strong { color: var(--t-navy-800); white-space: nowrap; }
  .cal-c .what { overflow-wrap: anywhere; }
  .cal-coming { container-type: inline-size; }
  @container (max-width: 300px) { .cal-c { grid-template-columns: minmax(0, 1fr); gap: 2px; } }
  .cal-months { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 8px; }
  .cal-mo { border: 1px solid var(--line); border-radius: 12px; padding: 10px 12px; text-align: left; font: inherit; color: inherit; background: var(--card); display: grid; gap: 1px; cursor: pointer; min-height: 44px; }
  .cal-mo .tiny { color: var(--muted); }
  .cal-mo[data-lvl="1"] { border-color: var(--info); }
  .cal-mo[data-lvl="2"] { background: var(--info-bg); }
  .cal-mo[data-lvl="3"] { background: var(--info-bg); border: 2px solid var(--info); }
  .cal-mo[data-lvl="4"] { background: var(--info-solid); border-color: var(--info-solid); color: #fff; }
  .cal-mo[data-lvl="4"] .tiny { color: #fff; }
  #f-wish { max-width: 640px; }
  .cal-list { list-style: none; padding: 0; margin: 0; display: grid; gap: 8px; }
</style>`;

export async function calendarPage(main, { head, canEdit }) {
  let month = sessionStorage.getItem("adm_cal") || saToday().slice(0, 7);
  let year = Number(month.slice(0, 4));
  render(main, html`${STYLE}${head("Calendar", "Public holidays, events and customers' birthdays in one place. South African rules: a holiday on a Sunday is also observed on the Monday.")}
    <div class="cal-layout"><section class="card" id="cal-month" aria-labelledby="cal-h">${spinner()}</section><aside class="card" id="cal-coming" aria-labelledby="cal-ch"></aside></div>
    <section class="card mt" id="cal-year" aria-labelledby="cal-yh"></section>
    <section class="card mt" id="cal-wish" aria-labelledby="cal-wh"></section>`);

  const openDay = async (date) => {
    const dlg = dialog(longDate(date), html`<div data-dd>${spinner()}</div>`);
    try {
      const x = await get(`/api/admin/calendar/day?date=${date}`);
      render($("[data-dd]", dlg), html`<div class="stack">
        ${x.holidays.length ? html`<p class="mb-0"><span class="badge good">Public holiday</span> ${x.holidays.join(", ")}</p>` : ""}
        <div><h3>Events</h3>${x.events.length ? html`<ul class="cal-list">${x.events.map((e) => html`<li><a href="#/events/${e.id}">${e.title}</a><div class="tiny muted">${e.organiser} · ${fmtDateTime(e.startsAt)} · ${plural(e.sold, "ticket")} sold</div></li>`)}</ul>` : html`<p class="small muted mb-0">No events.</p>`}</div>
        <div><h3>Birthdays</h3>${!x.birthdays ? html`<p class="small muted mb-0">No birthdays.</p>`
          : x.people ? html`<ul class="cal-list">${x.people.map((p) => html`<li>${p.name} ${p.wished ? html`<span class="badge good">Wished</span>` : ""}</li>`)}</ul>`
          : html`<p class="small mb-0">${plural(x.birthdays, "customer")}</p>`}</div></div>`);
      $$("a", dlg).forEach((a) => a.addEventListener("click", () => dlg.close()));
    } catch (err) { render($("[data-dd]", dlg), html`<p class="callout warn">${err.message}</p>`); }
  };

  const drawMonth = async () => {
    sessionStorage.setItem("adm_cal", month);
    const d = await get(`/api/admin/calendar?month=${month}`);
    const byDay = Object.fromEntries(d.days.map((x) => [x.date, x]));
    const [y, m] = month.split("-").map(Number);
    const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
    const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const today = saToday();
    const cells = [];
    for (let i = 0; i < lead; i++) cells.push(html`<div class="cal-cell out" aria-hidden="true"></div>`);
    for (let i = 1; i <= count; i++) {
      const key = `${month}-${pad(i)}`, x = byDay[key], dow = (lead + i - 1) % 7;
      const said = x ? [...x.holidays, x.events.length ? plural(x.events.length, "event") : "", x.birthdays ? plural(x.birthdays, "birthday") : ""].filter(Boolean).join(", ") : "";
      cells.push(html`<button type="button" class="cal-cell${key === today ? " today" : ""}${dow > 4 ? " wknd" : ""}" data-day="${key}" aria-label="${i} ${MONTHS[m - 1]}${said ? `: ${said}` : ""}">
        <span class="cal-n">${i}</span>
        ${x ? html`<span class="cal-tags">${x.holidays.map((h) => html`<span class="cal-tag h">${h}</span>`)}${x.events.length ? html`<span class="cal-tag e">${plural(x.events.length, "event")}</span>` : ""}${x.birthdays ? html`<span class="cal-tag b">${plural(x.birthdays, "birthday")}</span>` : ""}</span>
          <span class="cal-dots" aria-hidden="true">${x.holidays.length ? html`<i class="cal-dot h"></i>` : ""}${x.events.length ? html`<i class="cal-dot e"></i>` : ""}${x.birthdays ? html`<i class="cal-dot b"></i>` : ""}</span>` : ""}
      </button>`);
    }
    while (cells.length % 7) cells.push(html`<div class="cal-cell out" aria-hidden="true"></div>`);
    render($("#cal-month"), html`<div class="cal-bar"><button type="button" class="btn btn-ghost btn-sm" data-cal="-1">Previous</button><h2 class="cal-title" id="cal-h">${MONTHS[m - 1]} ${y}</h2>
        <div class="row"><button type="button" class="btn btn-ghost btn-sm" data-cal="0">Today</button><button type="button" class="btn btn-ghost btn-sm" data-cal="1">Next</button></div></div>
      <div class="cal-grid">${DOW.map((w) => html`<div class="cal-dow">${w}</div>`)}${cells}</div>
      <div class="cal-legend"><span><i class="cal-dot h"></i>Public holiday</span><span><i class="cal-dot e"></i>Events</span><span><i class="cal-dot b"></i>Birthdays</span></div>`);
    render($("#cal-coming"), html`<h2 id="cal-ch">Coming up</h2><p class="small muted">The next 45 days.</p>
      ${d.coming.length ? html`<ul class="cal-coming">${d.coming.map((c) => html`<li><button type="button" class="cal-c" data-day="${c.date}"><strong>${dayLabel(c.date)}</strong><span class="what">${c.text}</span>
        <span class="badge ${c.kind === "holiday" ? "good" : c.kind === "events" ? "info" : "plain"}">${c.kind === "holiday" ? "Holiday" : c.kind === "events" ? "Events" : "Birthdays"}</span></button></li>`)}</ul>`
        : html`<p class="small muted mb-0">Nothing in the next 45 days.</p>`}`);
    $$("[data-cal]").forEach((b) => b.addEventListener("click", () => { const by = Number(b.dataset.cal); month = by ? shift(month, by) : saToday().slice(0, 7); drawMonth(); }));
    $$("#cal-month [data-day], #cal-coming [data-day]").forEach((b) => b.addEventListener("click", () => openDay(b.dataset.day)));
    drawWishes(d.wishes);
  };

  const drawYear = async () => {
    const yd = await get(`/api/admin/calendar/year?year=${year}`);
    const top = Math.max(1, ...yd.months.map((x) => x.events));
    const lvl = (n) => (n ? Math.max(1, Math.ceil((n / top) * 4)) : 0);
    const busy = yd.busiest ? yd.months[yd.busiest - 1] : null;
    render($("#cal-year"), html`<div class="cal-bar"><button type="button" class="btn btn-ghost btn-sm" data-yr="-1">Previous</button><h2 class="cal-title" id="cal-yh">Busy months ${year}</h2><button type="button" class="btn btn-ghost btn-sm" data-yr="1">Next</button></div>
      <p class="small muted">Events on sale or done, by the month they start, with tickets sold so far. Darker is busier. Choose a month to see it above.</p>
      <div class="cal-months">${yd.months.map((x) => html`<button type="button" class="cal-mo" data-mo="${year}-${pad(x.month)}" data-lvl="${lvl(x.events)}" title="${MONTHS[x.month - 1]}: ${plural(x.holidays, "public holiday")}, ${plural(x.birthdays, "birthday")}">
        <strong>${SHORT[x.month - 1]}</strong>${x.events ? html`<span>${plural(x.events, "event")}</span><span class="tiny">${plural(x.tickets, "ticket")}</span>` : html`<span class="tiny">No events</span>`}</button>`)}</div>
      <p class="small mb-0 mt" data-busiest>${busy ? html`Busiest: <strong>${MONTHS[busy.month - 1]}</strong>, ${plural(busy.events, "event")} and ${plural(busy.tickets, "ticket")} sold.` : `No events in ${year} yet.`}</p>`);
    $$("[data-yr]").forEach((b) => b.addEventListener("click", () => { year += Number(b.dataset.yr); drawYear(); }));
    $$("[data-mo]").forEach((b) => b.addEventListener("click", () => { month = b.dataset.mo; drawMonth().then(() => $("#cal-month").scrollIntoView({ behavior: "smooth", block: "start" })); }));
  };

  let wishSettings = null;
  const drawWishes = async (w) => {
    if (canEdit && !wishSettings) { try { wishSettings = (await get("/api/admin/settings")).settings.wishes; } catch { wishSettings = null; } }
    const s = wishSettings;
    render($("#cal-wish"), html`<div class="card-title"><h2 id="cal-wh">Birthday wishes</h2><span class="badge ${w.on ? "good" : "plain"}" data-wish-state>${w.on ? "On" : "Off"}</span></div>
      <p class="small muted">${plural(w.withBirthday, "customer")} added a birthday to their account (day and month only). ${w.on ? "Each gets one email on the day, after 9am." : "When this is on, each gets one email on the day, after 9am."} Sent this year: ${w.sentThisYear}.</p>
      ${canEdit && s ? html`<form class="stack" id="f-wish">
        <label class="check"><input type="checkbox" name="birthday" ${raw(s.birthday ? "checked" : "")}><span>Send birthday wishes</span></label>
        <div class="field"><label for="w-subj">Subject</label><input id="w-subj" name="subject" required minlength="3" maxlength="120" value="${s.subject}"></div>
        <div class="field"><label for="w-msg">Message</label><textarea id="w-msg" name="message" rows="3" required minlength="10" maxlength="800">${s.message}</textarea>
          <span class="hint">The email opens with "Hi" and their first name, and ends with a link to what's on and how to stop these emails. Write {firstName} to use their first name again.</span></div>
        <div><button class="btn btn-dark">Save birthday wishes</button></div></form>` : ""}
      ${w.recent.length ? html`<h3 class="mt">Latest sent</h3><ul class="cal-list">${w.recent.map((r) => html`<li>${r.name || "A customer"} <span class="tiny muted">${fmtDateTime(r.at)}</span></li>`)}</ul>` : ""}`);
    const f = $("#f-wish");
    if (f) onSubmit(f, async (v) => {
      const r = await put("/api/admin/settings/wishes", { birthday: !!v.birthday, subject: v.subject, message: v.message });
      wishSettings = r.value || { birthday: !!v.birthday, subject: v.subject, message: v.message };
      toast(v.birthday ? "Birthday wishes are on." : "Birthday wishes are off.", "good");
      drawWishes({ ...w, on: !!v.birthday });
    });
  };

  try { await Promise.all([drawMonth(), drawYear()]); }
  catch (err) { render($("#cal-month"), html`<p class="callout warn">${err.message}</p>`); }
}
