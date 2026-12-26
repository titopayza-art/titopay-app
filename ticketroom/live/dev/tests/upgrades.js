// Upgrading a live site that is several versions behind, U1-U2:
//   U1 a site made by an older version (schema 58 and 83) gets this version's
//      files: the first request upgrades it, every page answers, the schema is
//      current, Sign in with Google stays on, and no table loses a row
//   U2 the upgrades run lowest number first, whatever order they are written in
//
// Each old version comes from git (a worktree), is built and seeded by its own
// dev/serve.sh on a spare port, then this version's build is copied over it,
// the way an upload of the zip replaces public_html.
//
//   node tests/upgrades.js <dir from serve.sh> [port]
const path = require("path");
const fs = require("fs");
const { execFileSync } = require("child_process");
const { Client, ADMIN_EMAIL } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
const PORT = Number(process.argv[3] || 8787);
const PW = process.env.TR_TEST_ADMIN_PASSWORD;
const HERE = path.resolve(__dirname, "..");
const REPO = execFileSync("git", ["-C", HERE, "rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const BUILD = path.join(HERE, "..", "..", "var", "live-build", "public_html");
const OLD = [["e2319c6", 58], ["25c6317", 83]];
let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const php = (code, ...args) => execFileSync("php", ["-r", code, ...args], { encoding: "utf8" });
const counts = (db) => JSON.parse(php('$p=new PDO("sqlite:".$argv[1]); $o=[]; foreach ($p->query("SELECT name FROM sqlite_master WHERE type=\'table\' AND name NOT LIKE \'sqlite_%\'")->fetchAll(PDO::FETCH_COLUMN) as $t) $o[$t]=(int)$p->query("SELECT count(*) FROM \\"$t\\"")->fetchColumn(); echo json_encode($o);', db));
const schema = (db) => Number(php('$p=new PDO("sqlite:".$argv[1]); echo $p->query("SELECT value FROM meta WHERE key=\'schema_version\'")->fetchColumn();', db));
// Rows that come and go on their own (visits, sign-in limits, sessions, job runs).
const MOVING = new Set(["rate_limits", "sessions", "job_runs", "meta", "analytics_hits", "page_views", "visits", "request_log"]);

(async () => {
  const want = Number((fs.readFileSync(path.join(BUILD, "api", "bootstrap.php"), "utf8").match(/const SCHEMA_VERSION = (\d+)/) || [])[1]);
  assert(want > 0, "no SCHEMA_VERSION in the build");
  for (const [i, [commit, from]] of OLD.entries()) {
    await test(`U1 schema ${from} (${commit}) upgrades to ${want}: every page answers, Google stays on, no rows lost`, async () => {
      const port = PORT + 60 + i, wt = path.join(DIR, `old-${commit}`), site = path.join(DIR, `site-${commit}`), db = path.join(site, "ticketroom-data", "ticketroom.sqlite");
      try {
        execFileSync("git", ["-C", REPO, "worktree", "add", "-q", "--detach", wt, commit], { stdio: "ignore" });
        execFileSync("bash", [path.join(wt, "ticketroom", "live", "dev", "serve.sh"), String(port), site], { env: { ...process.env, TR_DETACH: "1", TR_DB: "" }, stdio: "ignore" });
        assert(schema(db) === from, `old site is at ${schema(db)}, expected ${from}`);
        const base = `http://localhost:${port}`;
        const admin = new Client(base, path.join(site, "ticketroom-data")); await admin.staffLogin(ADMIN_EMAIL, PW);
        await admin.call("PUT", "/api/admin/integrations/google", { currentPassword: PW, values: { enabled: "on", clientId: "1234567890-test.apps.googleusercontent.com", clientSecret: "local-test-only" } });
        const before = counts(db);
        fs.cpSync(BUILD, path.join(site, "public_html"), { recursive: true });
        await sleep(3000); // PHP may keep the old compiled files for up to 2 seconds
        for (const p of ["/api/health", "/api/config", "/api/site", "/api/public/events?limit=5"]) {
          const r = await fetch(base + p); assert(r.status === 200, `${p} answered ${r.status}: ${(await r.text()).slice(0, 160)}`);
        }
        assert(schema(db) === want, `schema is ${schema(db)} after the upgrade, expected ${want}`);
        assert((await (await fetch(base + "/api/config")).json()).googleSignIn === true, "Sign in with Google is off after the upgrade");
        const after = counts(db);
        const lost = Object.keys(before).filter((t) => !MOVING.has(t) && (after[t] ?? -1) < before[t]).map((t) => `${t} ${before[t]} -> ${after[t]}`);
        assert(!lost.length, `rows lost: ${lost.join(", ")}`);
        assert(fs.readdirSync(path.join(site, "ticketroom-data", "backups")).some((f) => f.includes("before-upgrade")), "no copy of the database was made before the upgrade");
      } finally {
        try { const pid = fs.readFileSync(path.join(site, "php.pid"), "utf8").trim(); if (pid) process.kill(Number(pid)); } catch {}
        try { execFileSync("git", ["-C", REPO, "worktree", "remove", "--force", wt], { stdio: "ignore" }); } catch {}
        fs.rmSync(site, { recursive: true, force: true });
      }
    });
  }

  await test("U2 upgrades run lowest number first, whatever order they are written in", async () => {
    const src = fs.readFileSync(path.join(BUILD, "api", "bootstrap.php"), "utf8");
    assert(/\$all = UPGRADES;\s*ksort\(\$all, SORT_NUMERIC\);\s*foreach \(\$all as \$v => \$steps\)/.test(src), "tr_upgrade_run does not sort the upgrades by number");
  });

  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
