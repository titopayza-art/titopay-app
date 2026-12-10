// Tests only: turns the capacity result files into one Markdown report.
//
//   node dev/capacity/report.js <results folder> > CAPACITY-RESULTS.md
//
// Reads, for each run label (sqlite-10000, mysql-1000000, ...):
//   capacity-<label>.json   page timings and the door test (measure.js)
//   <label>.loadtest.json   crowds: browsing, booking rush, oversell (loadtest.js)
//   <label>.gen.json        the data made (gen.php)
//   <label>.extra*.json     optional further crowd runs (same format as loadtest)
//   driver*.log             optional: "=== <label>" then "database file: 45M" or
//                           "database size: 45M" (the size on disk after loading)
// Only what is in the files is reported: nothing is estimated here.
const fs = require("fs");
const path = require("path");
const os = require("os");

const DIR = path.resolve(process.argv[2] || ".");
const read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8")); } catch { return null; } };
const labels = [...new Set(fs.readdirSync(DIR).map((f) => (f.match(/^capacity-(.+)\.json$/) || f.match(/^(.+)\.loadtest\.json$/) || [])[1]).filter(Boolean))]
  .sort((a, b) => a.split("-")[0].localeCompare(b.split("-")[0]) || Number(a.split("-")[1]) - Number(b.split("-")[1]));
const n = (v) => { if (v === undefined || v === null || v === "") return ""; const [i, d] = String(Number(v)).split("."); return i.replace(/\B(?=(\d{3})+(?!\d))/g, " ") + (d ? `.${d}` : ""); };
const ms = (v) => (v === undefined || v === null ? "" : `${n(Math.round(v))} ms`);
const size = (l) => `${n(Number(l.split("-")[1]))} bookings`;
const out = [];
const line = (s = "") => out.push(s);
const table = (head, rows) => { line(`| ${head.join(" | ")} |`); line(`|${head.map((h, i) => (i ? " ---: " : " --- ")).join("|")}|`); rows.forEach((r) => line(`| ${r.join(" | ")} |`)); line(); };

const cpu = os.cpus();
// Size on disk per run, from the driver's log (when there is one).
const disk = {};
let cur = null;
for (const l of fs.readdirSync(DIR).filter((f) => /^driver.*\.log$/.test(f)).map((f) => fs.readFileSync(path.join(DIR, f), "utf8")).join("\n").split("\n")) {
  const m = l.match(/^=== (\S+)/); if (m) cur = m[1];
  const d = l.match(/^database (?:file|size): (\S+)/); if (d && cur) disk[cur] = d[1].replace(/([0-9.])([KMGT])$/, "$1 $2B");
}
line("# Capacity test results");
line();
line(`Measured on ${new Date().toISOString().slice(0, 10)} in a test container: ${cpu.length} CPU cores (${cpu[0]?.model.trim()}), ${Math.round(os.totalmem() / 2 ** 30)} GB memory, Linux. Web server nginx with PHP-FPM 8.3 (24 workers), the production layout. The load generator ran on the same machine and shares its 4 cores. All data is synthetic (dev/capacity/gen.php); no live site, payment or person was involved.`);
line();
line("The test data has customers, organisers, events, ticket types, bookings (paid, 1 in 20 refunded) and tickets. Bookings are spread over the 60 days before each event; half the events are past and half ahead. It has no payment records, ledger entries, payouts or past gate scans, so the pages that read those were timed on near-empty tables.");
line();

for (const db of ["sqlite", "mysql"]) {
  const mine = labels.filter((l) => l.startsWith(db + "-"));
  if (!mine.length) continue;
  line(`## ${db === "sqlite" ? "SQLite (the default)" : "MySQL / MariaDB"}`);
  line();
  line("### Data");
  table(["Run", "Bookings", "Tickets", "Customers", "Organisers", "Events", "Made in", "On disk"], mine.map((l) => {
    const g = read(`${l}.gen.json`) || read(`capacity-${l}.json`)?.size || {};
    return [l, n(g.bookings), n(g.tickets), n(g.customers), n(g.organisers), n(g.events), g.loadSeconds !== undefined ? `${n(Math.round(g.loadSeconds))} s` : "", disk[l] || ""];
  }));
  const caps = mine.map((l) => [l, read(`capacity-${l}.json`)]).filter(([, c]) => c);
  if (caps.length) {
    line("### Page timings, one person at a time (P95 / P99)");
    line("100 requests each, one after another (or as many as fit in 60 seconds), with the per-address limiter off so only the server is timed.");
    line();
    const names = [...new Set(caps.flatMap(([, c]) => (c.latency || []).map((x) => x.name)))];
    table(["Page", ...caps.map(([l]) => size(l))], names.map((name) => [name, ...caps.map(([, c]) => { const x = (c.latency || []).find((y) => y.name === name); return x ? `${ms(x.p95)} / ${ms(x.p99)}${x.samples < 100 ? ` (${x.samples} tries)` : ""}${Object.keys(x.codes || {}).some((k) => k !== "200") ? " (errors)" : ""}` : ""; })]));
    line("### Gate: 200 scanners at once");
    table(["Run", "Scans", "Scans a second", "P95", "P99", "Admitted", "Second scan refused", "Exactly once"], caps.map(([l, c]) => {
      const d = c.door || {};
      const ok = d.outcomes && d.outcomes.admitted === d.ticketsNowIn && (d.rescans?.already_used || 0) === d.scanners;
      return [l, n(d.scans), n(d.scansPerSecond), ms(d.p95), ms(d.p99), n(d.outcomes?.admitted), n(d.rescans?.already_used), ok ? "yes" : "no"];
    }));
  }
  const extras = (l) => fs.readdirSync(DIR).filter((f) => f.startsWith(`${l}.extra`) && f.endsWith(".json")).sort().flatMap((f) => read(f) || []);
  const crowds = mine.flatMap((l) => [...(read(`${l}.loadtest.json`) || []), ...extras(l)].map((r) => [l, r]));
  if (crowds.length) {
    line("### Crowds (each visitor has its own address; production limits on)");
    line("Without pauses each visitor asks again the moment it has an answer, far harder than real people. Rows with pauses are closer to real browsing.");
    line();
    table(["Run", "Test", "At once", "Requests a second", "P95", "P99", "Answers", "Result"], crowds.map(([l, r]) => {
      const bad = Object.entries(r.codes || {}).filter(([k]) => !/^2/.test(k) && k !== "409").reduce((s, [, v]) => s + v, 0);
      const total = Object.values(r.codes || {}).reduce((s, v) => s + v, 0);
      const result = r.ticketsIssued !== undefined && r.placesLeft !== undefined ? `${n(r.ticketsIssued)} tickets for 300 on sale, ${r.placesLeft} left` : r.ordersPerSecond !== undefined ? `${n(r.ordersPerSecond)} bookings a second` : "";
      return [l, r.name.replace(/ x\d+/, ""), n(r.concurrency), n(r.perSecond), ms(r.p95), ms(r.p99), bad ? `${n(total - bad)} ok, ${n(bad)} failed (${Object.entries(r.codes).filter(([k]) => !/^2/.test(k) && k !== "409").map(([k, v]) => `${k}: ${n(v)}`).join(", ")})` : `${n(total)} ok`, result];
    }));
  }
}
process.stdout.write(out.join("\n") + "\n");
