// Real icons, never emojis, IC1-IC2 (reads the files; needs no server):
//   IC1 every link in every portal's side menu has its own line icon in tr.css
//   IC2 no emoji in any screen, page or email template
//
//   node tests/icons.js <dir from serve.sh> [port]   (both ignored)
const fs = require("fs");
const path = require("path");

const WEB = path.join(__dirname, "..", "..", "public_html");
let passes = 0, failures = 0;
function test(name, fn) { try { fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const read = (f) => fs.readFileSync(path.join(WEB, f), "utf8");

test("IC1 every side-menu link has its own icon", () => {
  const css = read("assets/tr.css");
  const exact = new Set([...css.matchAll(/\.sidenav a\[href="([^"]+)"\]\s*\{\s*--ico/g)].map((m) => m[1]));
  const prefix = [...css.matchAll(/\.sidenav a\[href\^="([^"]+)"\]\s*\{\s*--ico/g)].map((m) => m[1]);
  const missing = [];
  for (const f of ["admin.js", "organiser.js", "account.js", "retail.js"]) {
    // The side menus are the lines that list three or more links.
    for (const line of read(`assets/${f}`).split("\n")) {
      if ((line.match(/<a href="/g) || []).length < 3 || !/class="sect"|#\/"/.test(line)) continue;
      for (const [, h] of line.matchAll(/<a href="([#/][^"$]*)"/g)) {
        if (!exact.has(h) && !prefix.some((p) => h.startsWith(p))) missing.push(`${f} ${h}`);
      }
    }
  }
  if (missing.length) throw new Error(`no icon for: ${[...new Set(missing)].join(", ")}`);
});

test("IC2 no emoji in screens, pages or emails", () => {
  const emoji = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;
  const files = [
    ...fs.readdirSync(path.join(WEB, "assets")).filter((f) => f.endsWith(".js")).map((f) => `assets/${f}`),
    ...fs.readdirSync(WEB).filter((f) => f.endsWith(".html")),
    "api/lib/messaging.php",
  ];
  const hits = [];
  for (const f of files) {
    read(f).split("\n").forEach((line, i) => { if (emoji.test(line)) hits.push(`${f}:${i + 1}`); });
  }
  if (hits.length) throw new Error(`emoji found at ${hits.slice(0, 10).join(", ")}`);
});

console.log(`\n${passes} passed, ${failures} failed`);
if (failures) process.exit(1);
console.log("All icon checks passed.");
