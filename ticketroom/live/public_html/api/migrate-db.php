<?php
// Copies TicketRoom's database from SQLite to MySQL, or from MySQL back to
// SQLite, and proves the copy matches: every table's row count and a
// fingerprint of every value. It never changes the source and never writes
// into a database that already has tables, so nothing can be overwritten.
//
//   php api/migrate-db.php to-mysql  --name DB --user USER (--socket PATH | --host H [--port 3306])
//   php api/migrate-db.php to-sqlite --out /path/new.sqlite
//   php api/migrate-db.php compare   --name DB --user USER (--socket PATH | --host H) [--sqlite FILE]
//
// The MySQL password is read from the TR_MYSQL_PASS environment variable,
// never from the command line (it would show in the process list and shell
// history). to-sqlite reads the MySQL settings from ticketroom-data/config.php.
//
// Before you copy: take a backup, and stop sales for the few minutes it takes
// (maintenance page or a quiet hour). The tool reads one consistent snapshot;
// anything written after it starts is not in the copy. After a clean copy,
// switch config.php to the new database (see docs/HOSTING.md).
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require __DIR__ . '/bootstrap.php';

function mg_out(string $s): void { fwrite(STDOUT, $s . "\n"); }
function mg_fail(string $s): void { fwrite(STDERR, "Stopped: $s\n"); exit(1); }
function mg_args(array $argv): array
{
    $a = ['_' => []];
    for ($i = 1; $i < count($argv); $i++) {
        if (str_starts_with($argv[$i], '--')) { $k = substr($argv[$i], 2); $a[$k] = ($argv[$i + 1] ?? '') !== '' && !str_starts_with($argv[$i + 1], '--') ? $argv[++$i] : true; }
        else $a['_'][] = $argv[$i];
    }
    return $a;
}
function mg_sqlite(string $file, bool $create = false): PDO
{
    if (!$create && !is_file($file)) mg_fail("no SQLite database at $file");
    $pdo = new PDO('sqlite:' . $file, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC, PDO::ATTR_STRINGIFY_FETCHES => false, PDO::ATTR_TIMEOUT => 30]);
    $pdo->exec('PRAGMA busy_timeout = 30000');
    return $pdo;
}
function mg_mysql(array $c): PDO
{
    if (empty($c['name']) || empty($c['user'])) mg_fail('give --name and --user for the MySQL database');
    $dsn = !empty($c['socket']) ? "mysql:unix_socket={$c['socket']};dbname={$c['name']};charset=utf8mb4"
        : 'mysql:host=' . ($c['host'] ?? '127.0.0.1') . ';port=' . (int) ($c['port'] ?? 3306) . ";dbname={$c['name']};charset=utf8mb4";
    try {
        $pdo = new PDO($dsn, (string) $c['user'], (string) ($c['pass'] ?? ''), [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_STRINGIFY_FETCHES => false, PDO::ATTR_EMULATE_PREPARES => false, PDO::MYSQL_ATTR_USE_BUFFERED_QUERY => false,
            PDO::MYSQL_ATTR_INIT_COMMAND => "SET NAMES utf8mb4 COLLATE utf8mb4_bin, time_zone = '+00:00', SESSION sql_mode = 'PIPES_AS_CONCAT,ANSI_QUOTES,NO_BACKSLASH_ESCAPES,STRICT_ALL_TABLES,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'"]);
    } catch (PDOException $e) { mg_fail('cannot connect to MySQL: ' . preg_replace('/using password: \w+/', 'password hidden', $e->getMessage())); }
    return $pdo;
}
// The tables and columns, in creation order, from a fresh SQLite schema: the
// same list for both directions.
function mg_tables(): array
{
    $lite = mg_sqlite(':memory:', true);
    $lite->exec((string) file_get_contents(__DIR__ . '/schema.sql'));
    $out = [];
    foreach ($lite->query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid")->fetchAll() as $t) {
        $cols = []; $pk = [];
        foreach ($lite->query("PRAGMA table_info(\"{$t['name']}\")") as $c) { $cols[$c['name']] = strtoupper((string) $c['type']); if ($c['pk']) $pk[(int) $c['pk']] = $c['name']; }
        ksort($pk);
        $out[$t['name']] = ['cols' => $cols, 'pk' => array_values($pk)];
    }
    return $out;
}
function mg_val(PDO $pdo, string $sql) { $st = $pdo->query($sql); $v = $st->fetchColumn(); $st->closeCursor(); return $v; }
function mg_schema_version(PDO $pdo): int { return (int) mg_val($pdo, "SELECT value FROM meta WHERE \"key\" = 'schema_version'"); }
// A value written the same way whichever database it came from.
function mg_norm($v, string $type): string
{
    if ($v === null) return "\0N";
    if (str_contains($type, 'INT')) return (string) (int) $v;
    if (str_contains($type, 'REAL') || str_contains($type, 'FLOA') || str_contains($type, 'DOUB')) return sprintf('%.15g', (float) $v);
    return (string) $v;
}
// Row count and an order-independent fingerprint of every value in a table.
function mg_digest(PDO $pdo, string $table, array $cols): array
{
    $list = implode(', ', array_map(fn($c) => "\"$c\"", array_keys($cols)));
    $st = $pdo->query("SELECT $list FROM \"$table\"");
    $n = 0; $sum = 0; $xor = 0; $mask = (1 << 60) - 1;
    while ($r = $st->fetch(PDO::FETCH_NUM)) {
        $i = 0; $parts = [];
        foreach ($cols as $type) $parts[] = mg_norm($r[$i++], $type);
        $h = md5(implode("\x1f", $parts));
        $sum = ($sum + hexdec(substr($h, 0, 15))) & $mask;
        $xor ^= hexdec(substr($h, 15, 15));
        $n++;
    }
    $st->closeCursor();
    return ['rows' => $n, 'print' => sprintf('%015x%015x', $sum, $xor)];
}
function mg_compare(PDO $a, PDO $b, array $tables, string $an, string $bn): bool
{
    $ok = true; $total = 0;
    foreach ($tables as $t => $def) {
        $x = mg_digest($a, $t, $def['cols']); $y = mg_digest($b, $t, $def['cols']);
        $total += $x['rows'];
        if ($x !== $y) { $ok = false; mg_out(sprintf('  DIFFERENT  %-34s %s %d rows, %s %d rows', $t, $an, $x['rows'], $bn, $y['rows'])); }
    }
    mg_out($ok ? sprintf('Checked %d tables and %s rows: every row and value matches.', count($tables), number_format($total, 0, '.', ' ')) : 'The copies do not match.');
    return $ok;
}
// Copies every table in batches inside transactions.
function mg_copy(PDO $from, PDO $to, array $tables, bool $toMysql): void
{
    $q = $toMysql ? fn($c) => "`$c`" : fn($c) => "\"$c\"";
    foreach ($tables as $t => $def) {
        $cols = array_keys($def['cols']);
        $per = max(1, min(500, intdiv(30000, count($cols))));
        $head = 'INSERT INTO ' . $q($t) . ' (' . implode(', ', array_map($q, $cols)) . ') VALUES ';
        $row = '(' . implode(', ', array_fill(0, count($cols), '?')) . ')';
        $st = $from->query('SELECT ' . implode(', ', array_map(fn($c) => "\"$c\"", $cols)) . " FROM \"$t\"" . ($def['pk'] ? ' ORDER BY ' . implode(', ', array_map(fn($c) => "\"$c\"", $def['pk'])) : ''));
        $batch = []; $n = 0; $prepared = [];
        $flush = function () use (&$batch, &$prepared, $to, $head, $row) {
            if (!$batch) return;
            $k = count($batch);
            $prepared[$k] ??= $to->prepare($head . implode(', ', array_fill(0, $k, $row)));
            $prepared[$k]->execute(array_merge(...$batch));
            $batch = [];
        };
        $to->beginTransaction();
        while ($r = $st->fetch(PDO::FETCH_NUM)) {
            $batch[] = $r; $n++;
            if (count($batch) >= $per) $flush();
            if ($n % 20000 === 0) { $to->commit(); $to->beginTransaction(); }
        }
        $flush();
        $to->commit();
        $st->closeCursor();
        if ($n) mg_out(sprintf('  %-34s %s rows', $t, number_format($n, 0, '.', ' ')));
    }
}

$a = mg_args($argv);
$cmd = $a['_'][0] ?? '';
if (!in_array($cmd, ['to-mysql', 'to-sqlite', 'compare'], true)) { mg_out("Usage:\n  php api/migrate-db.php to-mysql  --name DB --user USER (--socket PATH | --host H [--port 3306])\n  php api/migrate-db.php to-sqlite --out /path/new.sqlite\n  php api/migrate-db.php compare   --name DB --user USER (--socket PATH | --host H) [--sqlite FILE]\nThe MySQL password comes from the TR_MYSQL_PASS environment variable."); exit($cmd === '' ? 0 : 2); }
if (isset($a['pass']) || isset($a['password'])) mg_fail('do not put the password on the command line; set TR_MYSQL_PASS instead');
$dataDir = isset($a['data']) ? rtrim((string) $a['data'], '/') : tr_data_dir();
$config = is_file("$dataDir/config.php") ? (array) (require "$dataDir/config.php") : [];
$tables = mg_tables();
$started = microtime(true);

if ($cmd === 'to-mysql' || $cmd === 'compare') {
    $lite = mg_sqlite(isset($a['sqlite']) ? (string) $a['sqlite'] : "$dataDir/ticketroom.sqlite");
    $my = mg_mysql(['name' => $a['name'] ?? '', 'user' => $a['user'] ?? '', 'socket' => $a['socket'] ?? '', 'host' => $a['host'] ?? '', 'port' => $a['port'] ?? 3306, 'pass' => getenv('TR_MYSQL_PASS') ?: '']);
    if ($cmd === 'compare') exit(mg_compare($lite, $my, $tables, 'SQLite', 'MySQL') ? 0 : 1);
    if (mg_schema_version($lite) !== SCHEMA_VERSION) mg_fail('the SQLite database is at schema version ' . mg_schema_version($lite) . ', this code expects ' . SCHEMA_VERSION . '. Open the site once on this version so it upgrades, then copy.');
    $have = (int) mg_val($my, 'SELECT count(*) FROM information_schema.tables WHERE table_schema = DATABASE()');
    if ($have) mg_fail("the MySQL database {$a['name']} already has $have tables. Use a new, empty database: this tool never writes over data.");
    mg_out("Creating the tables in MySQL database {$a['name']}...");
    $my->exec('SET FOREIGN_KEY_CHECKS = 0');
    foreach (preg_split('/^;;\s*$/m', (string) file_get_contents(__DIR__ . '/schema.mysql.sql')) as $stmt) if (trim(preg_replace('/^--.*$/m', '', $stmt)) !== '') $my->exec($stmt);
    // The fresh schema writes its own meta rows; the copied ones replace them.
    $my->exec('DELETE FROM meta');
    $lite->beginTransaction();               // one consistent snapshot of the source
    mg_out('Copying...');
    mg_copy($lite, $my, $tables, true);
    $my->exec('SET FOREIGN_KEY_CHECKS = 1');
    mg_out('Checking the copy...');
    $ok = mg_compare($lite, $my, $tables, 'SQLite', 'MySQL');
    $lite->commit();
    mg_out(sprintf('Took %.1f seconds.', microtime(true) - $started));
    if (!$ok) mg_fail('the copy does not match. Do not switch to it; drop the MySQL database and try again.');
    mg_out("Done. To use it, put the database block in ticketroom-data/config.php (see docs/HOSTING.md). The SQLite file is unchanged, so switching back is one edit.");
    exit(0);
}

// to-sqlite: from the MySQL database in config.php to a new SQLite file.
$out = (string) ($a['out'] ?? '');
if ($out === '' || $out === true) mg_fail('give --out with the path of the new SQLite file');
if (file_exists($out)) mg_fail("$out already exists. Give a new file name: this tool never writes over data.");
$c = (array) ($config['database'] ?? []);
if (($c['driver'] ?? '') !== 'mysql') mg_fail('config.php does not use MySQL, so there is nothing to copy from');
$my = mg_mysql($c);
if (mg_schema_version($my) !== SCHEMA_VERSION) mg_fail('the MySQL database is at schema version ' . mg_schema_version($my) . ', this code expects ' . SCHEMA_VERSION . '.');
$lite = mg_sqlite($out, true);
$lite->exec((string) file_get_contents(__DIR__ . '/schema.sql'));
$lite->exec('PRAGMA foreign_keys = OFF');
$lite->exec('DELETE FROM meta');
$my->exec('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
$my->exec('START TRANSACTION WITH CONSISTENT SNAPSHOT');
mg_out('Copying...');
mg_copy($my, $lite, $tables, false);
mg_out('Checking the copy...');
$ok = mg_compare($my, $lite, $tables, 'MySQL', 'SQLite');
$my->exec('COMMIT');
$lite->exec('PRAGMA foreign_keys = ON');
$bad = $lite->query('PRAGMA foreign_key_check')->fetchAll();
mg_out(sprintf('Took %.1f seconds.', microtime(true) - $started));
if (!$ok || $bad) mg_fail($bad ? count($bad) . ' rows point at missing rows.' : 'the copy does not match.');
mg_out("Done. $out is a complete copy. To use it, name it ticketroom.sqlite in ticketroom-data and remove the database block from config.php.");
