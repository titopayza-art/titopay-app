// The database copy tool (api/migrate-db.php), MG1-MG3, on the test site's
// own data after the other suites have filled it:
//   MG1 SQLite to MySQL (or MySQL to SQLite on a MySQL test site): every
//       table, row and value matches, and back again matches too
//   MG2 it refuses a database that already has tables, a file that exists,
//       and a password on the command line
//   MG3 a changed value is caught (one event title)
// Needs the local MariaDB (root over the socket) for a scratch database.
//
//   node tests/migrate.js <dir from serve.sh> [port]
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { execFileSync, spawnSync } = require("child_process");
const { driver } = require("../lib");

const DIR = path.resolve(process.argv[2] || "");
if (!process.argv[2]) { console.error("usage: migrate.js <dir from serve.sh> [port]"); process.exit(2); }
const DATA = path.join(DIR, "ticketroom-data");
const TOOL = path.join(DIR, "public_html/api/migrate-db.php");
let passes = 0, failures = 0;
async function test(name, fn) { try { await fn(); passes++; console.log(`PASS  ${name}`); } catch (e) { failures++; console.log(`FAIL  ${name}  ${e.message}`); } }
const assert = (c, m) => { if (!c) throw new Error(m); };
const DB = `tr_mig_${process.pid}`, PASS = `mig-${crypto.randomBytes(9).toString("hex")}`;
const root = (sqlText) => execFileSync("mariadb", ["-uroot", "-e", sqlText], { encoding: "utf8" });
const run = (args, env = {}) => { const r = spawnSync("php", [TOOL, ...args, "--data", DATA], { encoding: "utf8", env: { ...process.env, ...env } }); return { code: r.status, out: (r.stdout || "") + (r.stderr || "") }; };
const my = ["--name", DB, "--user", DB, "--socket", "/run/mysqld/mysqld.sock"];
const scratch = fs.mkdtempSync(path.join(DIR, "mig-"));

(async () => {
  root(`CREATE DATABASE ${DB} CHARACTER SET utf8mb4 COLLATE utf8mb4_bin; CREATE USER '${DB}'@'localhost' IDENTIFIED BY '${PASS}'; GRANT ALL ON ${DB}.* TO '${DB}'@'localhost';`);
  const onMysql = driver(DATA) === "mysql";
  try {
    await test("MG1 a copy each way matches every table, row and value", async () => {
      if (!onMysql) {
        const a = run(["to-mysql", ...my], { TR_MYSQL_PASS: PASS });
        assert(a.code === 0 && /every row and value matches/.test(a.out), a.out.slice(-600));
        const rows = Number((a.out.match(/Checked \d+ tables and ([\d ]+) rows/) || [])[1]?.replace(/ /g, ""));
        assert(rows > 100, `only ${rows} rows copied`);
        // And back: MySQL to a new SQLite file, then that file against MySQL.
        const cfg = path.join(scratch, "config.php");
        fs.writeFileSync(cfg, `<?php return ['database' => ['driver' => 'mysql', 'socket' => '/run/mysqld/mysqld.sock', 'name' => '${DB}', 'user' => '${DB}', 'pass' => '${PASS}']];`);
        const b = spawnSync("php", [TOOL, "to-sqlite", "--data", scratch, "--out", path.join(scratch, "back.sqlite")], { encoding: "utf8" });
        assert(b.status === 0 && /every row and value matches/.test(b.stdout), (b.stdout + b.stderr).slice(-600));
        const c = run(["compare", ...my, "--sqlite", path.join(scratch, "back.sqlite")], { TR_MYSQL_PASS: PASS });
        assert(c.code === 0, c.out.slice(-400));
      } else {
        const b = run(["to-sqlite", "--out", path.join(scratch, "back.sqlite")]);
        assert(b.code === 0 && /every row and value matches/.test(b.out), b.out.slice(-600));
        fs.mkdirSync(path.join(scratch, "d"));
        fs.copyFileSync(path.join(scratch, "back.sqlite"), path.join(scratch, "d/ticketroom.sqlite"));
        const a = spawnSync("php", [TOOL, "to-mysql", "--data", path.join(scratch, "d"), ...my], { encoding: "utf8", env: { ...process.env, TR_MYSQL_PASS: PASS } });
        assert(a.status === 0 && /every row and value matches/.test(a.stdout), (a.stdout + a.stderr).slice(-600));
      }
    });

    await test("MG2 refuses a database with tables, an existing file and a password on the command line", async () => {
      const src = onMysql ? ["--sqlite", path.join(scratch, "back.sqlite")] : [];
      const again = spawnSync("php", [TOOL, "to-mysql", "--data", onMysql ? path.join(scratch, "d") : DATA, ...my], { encoding: "utf8", env: { ...process.env, TR_MYSQL_PASS: PASS } });
      assert(again.status === 1 && /already has \d+ tables/.test(again.stderr), again.stderr);
      const file = spawnSync("php", [TOOL, "to-sqlite", "--data", onMysql ? DATA : scratch, "--out", path.join(scratch, "back.sqlite")], { encoding: "utf8" });
      assert(file.status === 1 && /already exists/.test(file.stderr), file.stderr);
      const pw = run(["to-mysql", ...my, "--pass", "x"]);
      assert(pw.code === 1 && /TR_MYSQL_PASS/.test(pw.out), pw.out);
      void src;
    });

    await test("MG3 a changed value is caught", async () => {
      const bad = path.join(scratch, "bad.sqlite");
      fs.copyFileSync(path.join(scratch, "back.sqlite"), bad);
      execFileSync("php", ["-r", `$p = new PDO('sqlite:${bad}'); $p->exec("UPDATE events SET title = title || ' x' WHERE rowid = (SELECT min(rowid) FROM events)");`]);
      const c = run(["compare", ...my, "--sqlite", bad], { TR_MYSQL_PASS: PASS });
      assert(c.code === 1 && /DIFFERENT\s+events/.test(c.out), c.out.slice(-400));
    });
  } finally {
    root(`DROP DATABASE IF EXISTS ${DB}; DROP USER IF EXISTS '${DB}'@'localhost';`);
    fs.rmSync(scratch, { recursive: true, force: true });
  }

  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures) process.exit(1);
  console.log("All migration tests passed.");
})().catch((e) => { console.error(e); process.exit(1); });
