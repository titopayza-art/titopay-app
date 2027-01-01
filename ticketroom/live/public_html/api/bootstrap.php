<?php
// TicketRoom PHP edition: start-up. api/index.php (every /api/ request) and
// the scripts at the site root include this.
declare(strict_types=1);

define('TR_APP', __DIR__);            // public_html/api
define('TR_ROOT', dirname(__DIR__));  // public_html
define('TR_VERSION', '1.1.45-event-edits-footer-v6');
// Errors never reach a visitor's screen. They are written to php-errors.log in
// the private data folder (set in tr_load once that folder is known), never
// to an error_log file inside public_html.
ini_set('display_errors', '0');
ini_set('log_errors', '1');
require TR_APP . '/lib/core.php';
require TR_APP . '/lib/mysql.php';
require TR_APP . '/lib/site.php';
require TR_APP . '/lib/places.php';
require TR_APP . '/lib/messaging.php';
require TR_APP . '/lib/domain.php';
require TR_APP . '/lib/qr.php';
require TR_APP . '/lib/wallet.php';
require TR_APP . '/lib/integrations.php';
require TR_APP . '/lib/payments.php';
require TR_APP . '/lib/cashless.php';
require TR_APP . '/lib/balance.php';
require TR_APP . '/lib/giftcards.php';
require TR_APP . '/lib/cashdesk.php';
require TR_APP . '/lib/boxoffice.php';
require TR_APP . '/lib/verification.php';
require TR_APP . '/lib/verifynow.php';
require TR_APP . '/lib/promote.php';
require TR_APP . '/lib/exchange.php';
require TR_APP . '/lib/ops.php';
require TR_APP . '/lib/testevent.php';
require TR_APP . '/lib/team.php';
require TR_APP . '/lib/seo.php';
require TR_APP . '/lib/extras.php';
require TR_APP . '/lib/devices.php';
require TR_APP . '/lib/security.php';
require TR_APP . '/lib/reports.php';
require TR_APP . '/lib/analytics.php';
require TR_APP . '/lib/ticketpdf.php';
require TR_APP . '/lib/safetypdf.php';
require TR_APP . '/lib/ai.php';
require TR_APP . '/lib/languages.php';
require TR_APP . '/lib/aiguard.php';
require TR_APP . '/lib/copilot.php';
require TR_APP . '/lib/copilot_insights.php';
require TR_APP . '/lib/feedback.php';
require TR_APP . '/lib/aigw.php';
require TR_APP . '/lib/proposals.php';
require TR_APP . '/lib/maps.php';
require TR_APP . '/lib/prereg.php';
require TR_APP . '/lib/schedule.php';
require TR_APP . '/lib/wrapped.php';
require TR_APP . '/lib/autopilot.php';
require TR_APP . '/lib/calendar.php';

// The API's route files, loaded by name. A file left behind by an older
// upload (one no longer in this list) is never run. A new route file must be
// added here.
const TR_ROUTE_FILES = ['account', 'admin', 'aigw', 'auth', 'autopilot', 'balance', 'calendar', 'cashdesk', 'cashless', 'copilot', 'devices', 'exchange', 'extras', 'feedback', 'finance', 'giftcards', 'google', 'maps', 'move', 'ops', 'organiser', 'prereg', 'promote', 'proposals', 'public', 'retail', 'security', 'site', 'staff', 'support', 'team', 'testevent', 'verification', 'workplace', 'wrapped'];
function tr_load_routes(): void
{
    foreach (TR_ROUTE_FILES as $f) require_once TR_APP . "/routes/$f.php";
}

// The site stops rather than guess: its data folder or its signing keys are
// missing on a site that was already installed. Visitors see a short notice;
// the reason goes to the error log and to the cron job's output.
final class TrHalt extends RuntimeException {}
function tr_halt(string $why): never
{
    error_log('[ticketroom] STOPPED: ' . $why);
    throw new TrHalt($why);
}

// The data folder holds everything the site creates for itself: the
// database, uploaded posters, the signing keys and your own settings. New
// installs use a directory next to public_html, where the web server cannot
// reach it at all. Existing legacy installs are retained in place so an
// upgrade never silently moves or loses their data; migrate them explicitly.
//
// Once installed, public_html/data/.data-home records where the data lives.
// If that folder later cannot be found (moved, renamed, unreadable), the site
// stops instead of quietly starting a new, empty one.
function tr_home_marker(): string { return TR_ROOT . '/data/.data-home'; }
function tr_installed_in(string $d): bool
{
    clearstatcache();
    return is_file("$d/.installed") || (is_file("$d/ticketroom.sqlite") && (int) @filesize("$d/ticketroom.sqlite") > 0);
}
function tr_data_dir(): string
{
    static $dir = null;
    if ($dir) return $dir;
    $outside = dirname(TR_ROOT) . '/ticketroom-data';
    $inside = TR_ROOT . '/data';
    foreach ([$outside, TR_ROOT . '/tr-data', $inside] as $d) {
        if (is_file("$d/.installed") || (is_file("$d/config.php") && is_file("$d/ticketroom.sqlite"))) return $dir = $d;
    }
    if (is_file(tr_home_marker())) {
        tr_halt('TicketRoom is installed, but its data folder (' . trim((string) @file_get_contents(tr_home_marker())) . ') cannot be found or read. Put the folder back, or fix its permissions (750 or 755). Restore it from a backup if it is lost. Only if the site was deliberately moved, delete public_html/data/.data-home.');
    }
    if ((is_dir($outside) || @mkdir($outside, 0750, true)) && is_writable($outside)) return $dir = $outside;
    throw new RuntimeException('TicketRoom requires ticketroom-data next to public_html. Do not create a new install inside the web root.');
}

function tr_load(bool $install = true): void
{
    date_default_timezone_set('UTC');
    $dir = tr_data_dir();
    $GLOBALS['TR_DATA_DIR'] = $dir;
    if (!is_dir($dir) && !@mkdir($dir, 0750, true)) throw new RuntimeException("Cannot create the private data folder $dir. Set its parent to permission 755.");
    if (is_writable($dir)) ini_set('error_log', "$dir/php-errors.log");
    $installed = tr_installed_in($dir);
    tr_lock_folder($dir);
    $cfg = require TR_APP . '/config.php';
    if (!is_file("$dir/config.php")) tr_write_local_config($dir);
    $mine = require "$dir/config.php";
    if (is_array($mine)) $cfg = array_replace_recursive($cfg, $mine);
    if (empty($cfg['keys']['qr'])) $cfg['keys'] = tr_keys($dir, $installed);
    $GLOBALS['TR_CONFIG'] = $cfg;
    if ($install && !is_file("$dir/.installed")) tr_install($dir);
    if (is_file("$dir/.installed") && !is_file(tr_home_marker()) && is_dir(TR_ROOT . '/data') && is_writable(TR_ROOT . '/data')) @file_put_contents(tr_home_marker(), $dir . "\n");
    if ($install && is_file("$dir/.installed")) tr_upgrade();
}

// Belt and braces: the root .htaccess blocks /data/ too, but this lock is
// recreated even if an upload skipped the hidden files.
function tr_lock_folder(string $dir): void
{
    if (!is_file("$dir/.htaccess")) @file_put_contents("$dir/.htaccess", "# Private: database, keys and uploads. Never served.\nRequire all denied\n<IfModule !mod_authz_core.c>\n  Order allow,deny\n  Deny from all\n</IfModule>\n");
    if (!is_file("$dir/index.html")) @file_put_contents("$dir/index.html", '');
    if (!is_dir("$dir/uploads")) @mkdir("$dir/uploads", 0750);
}

// The keys that sign ticket QR codes and email links. Made once; losing them
// makes every ticket already issued unreadable at the gate. New keys are made
// only for a brand-new site: on an installed site a missing keys.php means a
// lost or half-restored data folder, so the site stops instead.
function tr_keys(string $dir, bool $installed = false): array
{
    $file = "$dir/keys.php";
    if (is_file($file)) return require $file;
    if ($installed) tr_halt('The signing keys file keys.php is missing from the data folder of an installed site. Restore keys.php from your backup of ticketroom-data. New keys were not made, because every ticket and link already issued depends on the old ones.');
    $keys = ['qr' => bin2hex(random_bytes(32)), 'links' => bin2hex(random_bytes(32)), 'data' => bin2hex(random_bytes(32))];
    $php = "<?php\n// TicketRoom signing keys, made when the site was first opened.\n// Never edit or delete: every ticket QR code depends on them. Back up the data folder.\nreturn " . var_export($keys, true) . ";\n";
    $tmp = "$file." . bin2hex(random_bytes(4));
    file_put_contents($tmp, $php, LOCK_EX);
    // Two first visits at the same moment: whoever renames first wins, and
    // the other uses that file.
    if (!is_file($file)) @rename($tmp, $file); else @unlink($tmp);
    @chmod($file, 0600);
    return require $file;
}

function tr_write_local_config(string $dir): void
{
    $php = <<<'PHP'
<?php
/**
 * Your TicketRoom settings. Uploading a new version of the site never
 * touches this file. Anything here overrides the defaults in api/config.php.
 *
 * The easy way: sign in to the admin portal → Integrations, and set up
 * email, card payments (Yoco or PayFast) and SMS there. What you save
 * there is stored encrypted and wins over this file.
 *
 * EMAIL (if you prefer this file): tickets, confirmations and password
 * resets go out from hello@ticketroom.co.za. Until a mailbox password is
 * set, the hosting server's built-in mail is used, which often lands in spam.
 *   1. cPanel → Email Accounts: make sure hello@ticketroom.co.za exists.
 *   2. Put its password between the quotes on the smtpPass line and save.
 * For big events (thousands of tickets) use an email relay such as Amazon
 * SES, Mailgun or Brevo instead: put its server, port, username and password
 * in the four smtp lines.
 */
return [
    'mail' => [
        'smtpHost' => 'mail.ticketroom.co.za',
        'smtpPort' => 465,
        'smtpUser' => 'hello@ticketroom.co.za',
        'smtpPass' => '',
    ],

    // Optional: an Anthropic API key lets the website assistant answer in
    // its own words. Without one it answers from the help articles.
    'anthropicApiKey' => '',
];
PHP;
    $file = "$dir/config.php";
    $tmp = "$file." . bin2hex(random_bytes(4));
    file_put_contents($tmp, $php . "\n", LOCK_EX);
    if (!is_file($file)) @rename($tmp, $file); else @unlink($tmp);
    @chmod($file, 0600);
}

// First visit: create the database and the administrator from api/config.php.
// A lock makes sure only one request does it.
function tr_install(string $dir): void
{
    $hash = (string) cfg('admin.passwordHash', '');
    if (!str_starts_with($hash, '$2y$') && !str_starts_with($hash, '$argon2')) {
        throw new RuntimeException('Initial setup is required. Create a 32+ character bootstrap secret in ticketroom-data/bootstrap-secret, then open /setup.php over HTTPS.');
    }
    tr_install_with_hash($dir, $hash, (string) cfg('admin.email', 'hello@ticketroom.co.za'), (string) cfg('admin.name', 'TicketRoom Admin'));
}

// The public setup page supplies a per-install hash only after proving control
// of a short-lived secret file in the private data directory.
function tr_install_with_hash(string $dir, string $hash, string $email, string $name): void
{
    $lock = fopen("$dir/.install-lock", 'c');
    flock($lock, LOCK_EX);
    try {
        clearstatcache();
        if (is_file("$dir/.installed")) return;
        // An earlier package's database: keep it as it is.
        if (db_is_mysql() ? mysql_has_table('meta') : val("SELECT 1 FROM sqlite_master WHERE name = 'meta'")) { file_put_contents("$dir/.installed", now_iso()); return; }
        // MySQL creates its tables outside the transaction (DDL commits by itself).
        if (db_is_mysql()) mysql_install_schema(db());
        tx(fn() => tr_install_db($hash, $email, $name));
        file_put_contents("$dir/.installed", now_iso());
    } finally {
        flock($lock, LOCK_UN);
        fclose($lock);
    }
}
function tr_install_db(string $hash, ?string $adminEmail = null, ?string $adminName = null): void
{
    if (!db_is_mysql()) db()->exec((string) file_get_contents(TR_APP . '/schema.sql'));
    q('INSERT INTO meta (key, value) VALUES (?, ?)', ['schema_version', (string) SCHEMA_VERSION]);
    q('INSERT INTO meta (key, value) VALUES (?, ?)', ['upgrades_done', implode(',', array_keys(UPGRADES))]);
    $email = strtolower($adminEmail ?? (string) cfg('admin.email', 'hello@ticketroom.co.za'));
    $uid = uuid();
    $now = now_iso();
    insert('users', ['id' => $uid, 'email' => $email, 'email_key' => email_key($email), 'full_name' => $adminName ?? (string) cfg('admin.name', 'TicketRoom Admin'), 'password_hash' => $hash, 'status' => 'active', 'account_type' => 'staff', 'email_verified_at' => $now, 'created_at' => $now, 'updated_at' => $now]);
    q("INSERT INTO meta (key, value) VALUES ('owner_user_id', ?)", [$uid]);
    foreach (['admin', 'finance', 'support'] as $role) insert('platform_roles', ['user_id' => $uid, 'role' => $role, 'granted_at' => $now]);
    kb_ensure_defaults();
    audit('system.installed', ['actor' => ['id' => $uid, 'primaryRole' => 'admin'], 'details' => ['version' => TR_VERSION]]);
}

// Scans stay append-only, except those of a test event (deleted with it).
const TEST_SCANS_TRIGGER = "CREATE TRIGGER IF NOT EXISTS admission_log_no_delete BEFORE DELETE ON admission_log
  WHEN COALESCE((SELECT is_test FROM events WHERE id = OLD.event_id), 0) <> 1
   AND COALESCE((SELECT e.is_test FROM tickets t JOIN events e ON e.id = t.event_id WHERE t.id = OLD.ticket_id), 0) <> 1
  BEGIN SELECT RAISE(ABORT, 'admission_log is append-only'); END";
const TEST_EVENTS_TRIGGER = "CREATE TRIGGER IF NOT EXISTS events_delete_only_test BEFORE DELETE ON events WHEN COALESCE(OLD.is_test, 0) <> 1
  BEGIN SELECT RAISE(ABORT, 'only test events can be deleted'); END";
// Wallet passes (upgrade 53). No foreign key on ticket_id: a test event's
// tickets are deleted with it, and its passes simply read as void.
const WALLET_PASSES_SQL = "CREATE TABLE IF NOT EXISTS wallet_passes (serial TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('apple','google')), ticket_id TEXT NOT NULL, qr_version INTEGER NOT NULL, snapshot TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','void')), fingerprint TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)";
const WALLET_DEVICES_SQL = 'CREATE TABLE IF NOT EXISTS wallet_devices (device_id TEXT NOT NULL, serial TEXT NOT NULL, push_token TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (device_id, serial))';
// Database upgrades for sites installed with an earlier zip. Each step runs
// once; new installs get everything from schema.sql and skip them all.
const SCHEMA_VERSION = 92;
// The last upgrade included in schema.mysql.sql.
const MYSQL_SCHEMA_BASE = 56;
const UPGRADES = [
    2 => [
        'CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items (order_id)',
        'CREATE INDEX IF NOT EXISTS orders_event_created_idx ON orders (event_id, created_at)',
        'CREATE INDEX IF NOT EXISTS admission_scanner_idx ON admission_log (event_id, scanned_by)',
        'CREATE INDEX IF NOT EXISTS support_cases_status_idx ON support_cases (status, due_at)',
        'CREATE INDEX IF NOT EXISTS message_outbox_user_idx ON message_outbox (user_id)',
        'CREATE INDEX IF NOT EXISTS ticket_transfers_to_idx ON ticket_transfers (to_email, status)',
        'CREATE INDEX IF NOT EXISTS tickets_event_updated_idx ON tickets (event_id, updated_at)',
    ],
    // The company registration number has no K prefix.
    3 => [
        "UPDATE site_settings SET value = replace(value, '\"K2026811077\"', '\"2026811077\"') WHERE key = 'legal'",
    ],
    // Subscribe to TicketRoom updates.
    4 => [
        'CREATE TABLE IF NOT EXISTS newsletter_subscribers ( id TEXT PRIMARY KEY, email TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN (\'pending\',\'subscribed\',\'unsubscribed\')), source TEXT NOT NULL DEFAULT \'web\', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, confirmed_at TEXT, unsubscribed_at TEXT )',
        'CREATE UNIQUE INDEX IF NOT EXISTS newsletter_email_uq ON newsletter_subscribers (lower(email))',
        'CREATE INDEX IF NOT EXISTS newsletter_status_idx ON newsletter_subscribers (status)',
        'CREATE TABLE IF NOT EXISTS newsletter_issues ( id TEXT PRIMARY KEY, subject TEXT NOT NULL, body TEXT NOT NULL, recipients INTEGER NOT NULL, sent_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL )',
    ],
    // Liked events.
    5 => [
        'CREATE TABLE IF NOT EXISTS event_likes ( user_id TEXT NOT NULL REFERENCES users(id), event_id TEXT NOT NULL REFERENCES events(id), created_at TEXT NOT NULL, PRIMARY KEY (user_id, event_id) )',
        'CREATE INDEX IF NOT EXISTS event_likes_event_idx ON event_likes (event_id)',
    ],
    // Event and organiser IDs, target age groups, ticket kinds, gate passes.
    6 => [
        'ALTER TABLE organisers ADD COLUMN ref TEXT',
        'ALTER TABLE events ADD COLUMN ref TEXT',
        'ALTER TABLE events ADD COLUMN age_groups TEXT',
        "ALTER TABLE ticket_types ADD COLUMN kind TEXT NOT NULL DEFAULT 'general'",
        'ALTER TABLE ticket_types ADD COLUMN admits INTEGER NOT NULL DEFAULT 1 CHECK (admits BETWEEN 1 AND 20)',
        'ALTER TABLE admission_log ADD COLUMN pass_id TEXT',
        'CREATE TABLE IF NOT EXISTS gate_passes ( id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES events(id), code TEXT NOT NULL UNIQUE, qr_version INTEGER NOT NULL DEFAULT 1, holder_name TEXT NOT NULL, email TEXT, role TEXT NOT NULL, access_note TEXT, reentry INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT \'active\' CHECK (status IN (\'active\',\'revoked\')), link_token_hash TEXT NOT NULL UNIQUE, scans INTEGER NOT NULL DEFAULT 0, first_scanned_at TEXT, last_scanned_at TEXT, created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL )',
        'CREATE INDEX IF NOT EXISTS gate_passes_event_idx ON gate_passes (event_id, updated_at)',
        '@refs',
        'CREATE UNIQUE INDEX IF NOT EXISTS organisers_ref_uq ON organisers (ref)',
        'CREATE UNIQUE INDEX IF NOT EXISTS events_ref_uq ON events (ref)',
    ],
    // Guest checkout, one account per person, payments, refunds, payouts,
    // self-service integrations and queries passed to organisers.
    7 => [
        'ALTER TABLE users ADD COLUMN email_key TEXT',
        'ALTER TABLE users ADD COLUMN guest INTEGER NOT NULL DEFAULT 0',
        'CREATE INDEX IF NOT EXISTS users_email_key_idx ON users (email_key)',
        'CREATE INDEX IF NOT EXISTS users_phone_idx ON users (phone)',
        '@emailkeys',
        'ALTER TABLE support_cases ADD COLUMN organiser_id TEXT REFERENCES organisers(id)',
        'ALTER TABLE support_cases ADD COLUMN event_id TEXT REFERENCES events(id)',
        "ALTER TABLE support_cases ADD COLUMN handled_by TEXT NOT NULL DEFAULT 'ticketroom'",
        'ALTER TABLE support_cases ADD COLUMN transferred_at TEXT',
        'CREATE TABLE IF NOT EXISTS payments ( id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), provider TEXT NOT NULL, environment TEXT NOT NULL, provider_reference TEXT, amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), status TEXT NOT NULL CHECK (status IN (\'initiated\',\'pending\',\'confirmed\',\'failed\',\'cancelled\',\'refunded\',\'partially_refunded\')), refunded_cents INTEGER NOT NULL DEFAULT 0, failure_reason TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, confirmed_at TEXT )',
        'CREATE UNIQUE INDEX IF NOT EXISTS payments_provider_ref_uq ON payments (provider, provider_reference)',
        'CREATE INDEX IF NOT EXISTS payments_order_idx ON payments (order_id)',
        'CREATE INDEX IF NOT EXISTS payments_status_idx ON payments (status, created_at)',
        'CREATE TABLE IF NOT EXISTS webhook_events ( id INTEGER PRIMARY KEY AUTOINCREMENT, provider TEXT NOT NULL, event_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT \'received\' CHECK (status IN (\'received\',\'processed\',\'ignored\',\'failed\',\'rejected\')), result TEXT, error TEXT, attempts INTEGER NOT NULL DEFAULT 1, received_at TEXT NOT NULL, processed_at TEXT, UNIQUE (provider, event_id) )',
        'CREATE TABLE IF NOT EXISTS refunds ( id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE, order_id TEXT NOT NULL REFERENCES orders(id), payment_id TEXT REFERENCES payments(id), amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0), fee_refund_cents INTEGER NOT NULL DEFAULT 0 CHECK (fee_refund_cents >= 0), kind TEXT NOT NULL CHECK (kind IN (\'customer\',\'event_cancelled\',\'unfulfilled\',\'goodwill\')), reason TEXT NOT NULL, ticket_ids TEXT, status TEXT NOT NULL CHECK (status IN (\'requested\',\'processing\',\'manual_pending\',\'completed\',\'rejected\',\'failed\')), provider_reference TEXT, failure_reason TEXT, note TEXT, requested_by TEXT REFERENCES users(id), decided_by TEXT REFERENCES users(id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT, CHECK (amount_cents + fee_refund_cents > 0) )',
        'CREATE INDEX IF NOT EXISTS refunds_status_idx ON refunds (status, created_at)',
        'CREATE INDEX IF NOT EXISTS refunds_order_idx ON refunds (order_id)',
        'CREATE TABLE IF NOT EXISTS payouts ( id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE, organiser_id TEXT NOT NULL REFERENCES organisers(id), amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), status TEXT NOT NULL CHECK (status IN (\'requested\',\'approved\',\'paid\',\'rejected\')), bank_name TEXT, bank_account_holder TEXT, bank_account_last4 TEXT, bank_branch_code TEXT, bank_reference TEXT, note TEXT, requested_by TEXT REFERENCES users(id), approved_by TEXT REFERENCES users(id), paid_by TEXT REFERENCES users(id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, paid_at TEXT )',
        'CREATE INDEX IF NOT EXISTS payouts_org_idx ON payouts (organiser_id, status)',
        'CREATE TABLE IF NOT EXISTS integration_settings ( key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_by TEXT REFERENCES users(id), updated_at TEXT NOT NULL )',
        'CREATE TABLE IF NOT EXISTS support_messages ( id INTEGER PRIMARY KEY AUTOINCREMENT, case_id TEXT NOT NULL REFERENCES support_cases(id), author_id TEXT REFERENCES users(id), author_kind TEXT NOT NULL CHECK (author_kind IN (\'customer\',\'ticketroom\',\'organiser\',\'system\')), body TEXT NOT NULL, emailed INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL )',
        'CREATE INDEX IF NOT EXISTS support_messages_case_idx ON support_messages (case_id, id)',
        'CREATE TABLE IF NOT EXISTS ledger_journals ( id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, reference TEXT NOT NULL, created_at TEXT NOT NULL )',
        'CREATE TABLE IF NOT EXISTS ledger_entries ( id INTEGER PRIMARY KEY AUTOINCREMENT, journal_id INTEGER NOT NULL REFERENCES ledger_journals(id), account TEXT NOT NULL, amount_cents INTEGER NOT NULL )',
        'CREATE INDEX IF NOT EXISTS ledger_entries_account_idx ON ledger_entries (account)',
        'CREATE INDEX IF NOT EXISTS ledger_entries_journal_idx ON ledger_entries (journal_id)',
        'CREATE TRIGGER IF NOT EXISTS ledger_journals_no_update BEFORE UPDATE ON ledger_journals BEGIN SELECT RAISE(ABORT, \'ledger is append-only\'); END',
        'CREATE TRIGGER IF NOT EXISTS ledger_journals_no_delete BEFORE DELETE ON ledger_journals BEGIN SELECT RAISE(ABORT, \'ledger is append-only\'); END',
        'CREATE TRIGGER IF NOT EXISTS ledger_entries_no_update BEFORE UPDATE ON ledger_entries BEGIN SELECT RAISE(ABORT, \'ledger is append-only\'); END',
        'CREATE TRIGGER IF NOT EXISTS ledger_entries_no_delete BEFORE DELETE ON ledger_entries BEGIN SELECT RAISE(ABORT, \'ledger is append-only\'); END',
        'CREATE TABLE IF NOT EXISTS recon_runs ( id TEXT PRIMARY KEY, provider TEXT NOT NULL, period_start TEXT NOT NULL, period_end TEXT NOT NULL, summary TEXT NOT NULL, created_by TEXT REFERENCES users(id), created_at TEXT NOT NULL )',
        'CREATE TABLE IF NOT EXISTS recon_items ( id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL REFERENCES recon_runs(id), provider_reference TEXT NOT NULL, outcome TEXT NOT NULL, provider_amount_cents INTEGER, internal_amount_cents INTEGER, provider_status TEXT, internal_status TEXT, resolved INTEGER NOT NULL DEFAULT 0, resolution_note TEXT, resolved_by TEXT REFERENCES users(id), resolved_at TEXT )',
        'CREATE INDEX IF NOT EXISTS recon_items_run_idx ON recon_items (run_id)',
    ],
    // One account, one portal: every account is a customer, an organiser or
    // TicketRoom staff. Existing accounts are sorted by what they already do.
    8 => [
        "ALTER TABLE users ADD COLUMN account_type TEXT NOT NULL DEFAULT 'customer'",
        "UPDATE users SET account_type = 'staff' WHERE id IN (SELECT user_id FROM platform_roles)",
        "UPDATE users SET account_type = 'organiser' WHERE account_type = 'customer' AND id IN (SELECT user_id FROM organiser_members)",
        'CREATE INDEX IF NOT EXISTS users_type_idx ON users (account_type, created_at)',
        '@owner',
    ],
    // Sandbox: orders paid in test mode are test orders. Their tickets never
    // open a gate and their money never reaches an organiser's balance.
    9 => [
        'ALTER TABLE orders ADD COLUMN test INTEGER NOT NULL DEFAULT 0',
        'ALTER TABLE tickets ADD COLUMN test INTEGER NOT NULL DEFAULT 0',
        "UPDATE orders SET test = 1 WHERE id IN (SELECT order_id FROM payments WHERE environment <> 'live')",
        'UPDATE tickets SET test = 1 WHERE order_id IN (SELECT id FROM orders WHERE test = 1)',
    ],
    // Line-up on the event page (and Trending Artists on the home page).
    10 => [
        'ALTER TABLE events ADD COLUMN lineup TEXT',
    ],
    // (11 belongs to another feature.)
    // Organiser verification (FICA / KYC). Only its own new tables, created
    // if missing, so it works whatever 11 did.
    12 => ['@verification'],
    // Cashless: wristbands and tags, event wallets topped up by card, vendors
    // and their POS tills, spending PINs. Touches only its own tables and
    // columns (see tr_upgrade_cashless), so it works whether or not other
    // upgrades ran before it.
    // (13 belongs to another feature.) Safe in any order: it only adds its
    // own columns when missing and creates its own tables IF NOT EXISTS.
    14 => [
        '@cashless',
    ],
    // Promote: the R1,600 once-off event promotion package, its payments and
    // campaign tracking links. Only its own tables and columns, each added if
    // missing (see tr_promote_tables), so it works whatever ran before it.
    // (13 is never used: some sites may already be past it.)
    15 => ['@promote'],
    // Phone numbers confirmed with a code sent by SMS.
    16 => [
        'ALTER TABLE users ADD COLUMN phone_verified_at TEXT',
        'CREATE TABLE IF NOT EXISTS phone_codes (user_id TEXT PRIMARY KEY REFERENCES users(id), phone TEXT NOT NULL, code_hash TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, expires_at TEXT NOT NULL, created_at TEXT NOT NULL)',
    ],
    // Cashless in person: top-up desk, cash-up, guest cash-outs (EFT or cash
    // at the venue). Only its own tables, created if missing.
    17 => ['@cashdesk'],
    // Waitlists for sold-out tickets, TicketRoom Exchange (fair resale) and
    // topping up a friend's wallet. Only its own tables and columns, each
    // added if missing (see tr_upgrade_exchange), so it works whatever ran before it.
    18 => ['@exchange'],
    // Reuse unfinished payment attempts. Keep the newest active attempt for
    // each order before enforcing the invariant on existing installations.
    19 => [
        'ALTER TABLE payments ADD COLUMN checkout_url TEXT',
        "UPDATE payments SET status = 'cancelled', updated_at = datetime('now') WHERE status IN ('initiated','pending') AND order_id IS NOT NULL AND EXISTS (SELECT 1 FROM payments newer WHERE newer.order_id = payments.order_id AND newer.status IN ('initiated','pending') AND (newer.created_at > payments.created_at OR (newer.created_at = payments.created_at AND newer.id > payments.id)))",
        "CREATE UNIQUE INDEX IF NOT EXISTS payments_one_active_order_uq ON payments(order_id) WHERE order_id IS NOT NULL AND status IN ('initiated','pending')",
    ],
    // One-use, short-lived email OTP challenges for staff sign-in.
    20 => [
        'CREATE TABLE IF NOT EXISTS staff_login_codes (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, challenge_hash TEXT NOT NULL, code_hash TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, expires_at TEXT NOT NULL, created_at TEXT NOT NULL)',
        'CREATE UNIQUE INDEX IF NOT EXISTS staff_login_challenge_uq ON staff_login_codes(challenge_hash)',
    ],
    // Existing sessions get no more than one 15-minute grace period when this
    // update first runs; subsequent authenticated activity refreshes the idle
    // deadline, while load_session keeps the original 14-day absolute cap.
    21 => [
        "UPDATE sessions SET expires_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','+15 minutes') WHERE revoked_at IS NULL AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now','+15 minutes')",
    ],
    // Optional email OTP for customer and organiser login, configured by the
    // account holder from Security settings. Existing accounts remain off.
    22 => [
        'ALTER TABLE users ADD COLUMN email_otp_enabled INTEGER NOT NULL DEFAULT 0 CHECK (email_otp_enabled IN (0,1))',
        "CREATE TABLE IF NOT EXISTS user_login_codes (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, challenge_hash TEXT NOT NULL, code_hash TEXT NOT NULL, portal TEXT NOT NULL CHECK (portal IN ('site','customer','organiser')), attempts INTEGER NOT NULL DEFAULT 0, expires_at TEXT NOT NULL, created_at TEXT NOT NULL)",
        'CREATE UNIQUE INDEX IF NOT EXISTS user_login_challenge_uq ON user_login_codes (challenge_hash)',
    ],
    // Correct the company registration number only where the old default is
    // still present; never replace a value configured by the site owner.
    23 => [
        "UPDATE site_settings SET value = replace(replace(value, '\"registrationNumber\":\"2026811077\"', '\"registrationNumber\":\"2026/811077/07\"'), '\"registrationNumber\": \"2026811077\"', '\"registrationNumber\": \"2026/811077/07\"') WHERE key = 'legal' AND instr(value, '2026811077') > 0",
    ],
    24 => [
        "CREATE TABLE IF NOT EXISTS job_posts ( id TEXT PRIMARY KEY, title TEXT NOT NULL, department TEXT NOT NULL, location TEXT NOT NULL, employment_type TEXT NOT NULL, summary TEXT NOT NULL, description TEXT NOT NULL, application_url TEXT, closes_at TEXT, status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')), created_by TEXT REFERENCES users(id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL )",
        'CREATE INDEX IF NOT EXISTS job_posts_public_idx ON job_posts (status, closes_at, created_at DESC)',
    ],
    25 => [
        "ALTER TABLE events ADD COLUMN service_fee_payer TEXT NOT NULL DEFAULT 'customer' CHECK (service_fee_payer IN ('customer','organiser'))",
        'ALTER TABLE orders ADD COLUMN organiser_service_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (organiser_service_fee_cents >= 0)',
        'ALTER TABLE order_items ADD COLUMN unit_organiser_service_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (unit_organiser_service_fee_cents >= 0)',
    ],
    26 => [
        'ALTER TABLE orders ADD COLUMN organiser_commission_fixed_cents INTEGER NOT NULL DEFAULT 0 CHECK (organiser_commission_fixed_cents >= 0)',
    ],
    // Replace only the previous standard fee set (5% + R2.50 and R10) with
    // the corrected standard rates. Leave any other admin-configured rates
    // untouched.
    27 => [
        "UPDATE site_settings SET value = json_set(value, '$.ticketFeeFixedCents', 600, '$.ticketFeeBps', 0, '$.organiserCommissionBps', 450, '$.organiserCommissionFixedCents', 250), updated_at = datetime('now') WHERE key = 'fees' AND json_valid(value) AND CAST(json_extract(value, '$.ticketFeeFixedCents') AS INTEGER) = 1000 AND CAST(json_extract(value, '$.ticketFeeBps') AS INTEGER) = 0 AND CAST(json_extract(value, '$.organiserCommissionBps') AS INTEGER) = 500 AND CAST(json_extract(value, '$.organiserCommissionFixedCents') AS INTEGER) = 250",
    ],
    // Add the Promote package to the admin-controlled fee set. Convert only
    // the previous R1,500 standard price; preserve any other chosen price.
    28 => [
        "UPDATE site_settings SET value = json_set(value, '$.promotionPriceCents', 160000), updated_at = datetime('now') WHERE key = 'fees' AND json_valid(value) AND (json_type(value, '$.promotionPriceCents') IS NULL OR CAST(json_extract(value, '$.promotionPriceCents') AS INTEGER) = 150000)",
    ],
    // Give advertising a safe default rate without overwriting a rate already
    // chosen by the administrator.
    29 => [
        "UPDATE site_settings SET value = json_set(value, '$.advertisingDailyPriceCents', 5000), updated_at = datetime('now') WHERE key = 'fees' AND json_valid(value) AND json_type(value, '$.advertisingDailyPriceCents') IS NULL",
    ],
    // Cashless vendor commissions are set by TicketRoom. New vendors inherit
    // this admin-controlled default; existing per-vendor agreements stay put.
    30 => [
        "UPDATE site_settings SET value = json_set(value, '$.cashlessVendorCommissionBps', 0), updated_at = datetime('now') WHERE key = 'fees' AND json_valid(value) AND json_type(value, '$.cashlessVendorCommissionBps') IS NULL",
    ],
    // Optional FIFO presale waiting room. Existing events remain disabled.
    31 => [
        'ALTER TABLE events ADD COLUMN presale_queue_enabled INTEGER NOT NULL DEFAULT 0',
        "CREATE TABLE IF NOT EXISTS presale_queue_entries (id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES events(id), email TEXT NOT NULL, email_key TEXT NOT NULL, full_name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','admitted','used','expired')), joined_at TEXT NOT NULL, admitted_until TEXT, order_id TEXT REFERENCES orders(id), UNIQUE(event_id, email_key))",
        'CREATE INDEX IF NOT EXISTS presale_queue_fifo_idx ON presale_queue_entries (event_id, status, joined_at, id)',
    ],
    // Event transport notes and customer-owned recently viewed history.
    32 => [
        'ALTER TABLE events ADD COLUMN park_ride_info TEXT',
        'CREATE TABLE IF NOT EXISTS recently_viewed_events (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE, viewed_at TEXT NOT NULL, PRIMARY KEY (user_id, event_id))',
        'CREATE INDEX IF NOT EXISTS recently_viewed_user_idx ON recently_viewed_events (user_id, viewed_at DESC)',
    ],
    33 => [
        'ALTER TABLE events ADD COLUMN park_ride_url TEXT',
    ],
    // Peach checkout identifiers and a separate payout-attempt ledger.
    // Existing payments and payout records remain unchanged.
    34 => [
        'ALTER TABLE payments ADD COLUMN provider_payment_id TEXT',
        'CREATE INDEX IF NOT EXISTS payments_provider_payment_id_idx ON payments (provider, provider_payment_id)',
        'ALTER TABLE promotion_payments ADD COLUMN provider_payment_id TEXT',
        'ALTER TABLE promotion_payments ADD COLUMN checkout_url TEXT',
        'CREATE TABLE IF NOT EXISTS peach_payout_submissions (id TEXT PRIMARY KEY, payout_id TEXT NOT NULL REFERENCES payouts(id), environment TEXT NOT NULL CHECK (environment IN (\'sandbox\',\'live\')), provider_payout_id TEXT NOT NULL UNIQUE, payout_request_id TEXT, status TEXT NOT NULL CHECK (status IN (\'submitting\',\'pending\',\'processing\',\'successful\',\'failed\')), failure_reason TEXT, created_by TEXT REFERENCES users(id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT)',
        'CREATE INDEX IF NOT EXISTS peach_payout_submission_payout_idx ON peach_payout_submissions (payout_id, created_at DESC)',
        "CREATE UNIQUE INDEX IF NOT EXISTS peach_payout_one_open_uq ON peach_payout_submissions (payout_id) WHERE status IN ('submitting','pending','processing')",
    ],
    // Cashier permission, shifts, and server-recorded door tenders. Existing
    // orders and financial history are left intact.
    35 => [
        'ALTER TABLE event_staff ADD COLUMN can_sell_tickets INTEGER NOT NULL DEFAULT 0',
        'CREATE TABLE IF NOT EXISTS door_shifts (id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES events(id), cashier_id TEXT NOT NULL REFERENCES users(id), opening_float_cents INTEGER NOT NULL DEFAULT 0 CHECK (opening_float_cents >= 0), counted_cash_cents INTEGER CHECK (counted_cash_cents >= 0), counted_card_cents INTEGER CHECK (counted_card_cents >= 0), cash_variance_cents INTEGER, card_variance_cents INTEGER, status TEXT NOT NULL CHECK (status IN (\'open\',\'closed\')), opened_at TEXT NOT NULL, closed_at TEXT, UNIQUE (id, event_id))',
        'CREATE UNIQUE INDEX IF NOT EXISTS door_shifts_one_open_cashier ON door_shifts (event_id, cashier_id) WHERE status = \'open\'',
        'CREATE INDEX IF NOT EXISTS door_shifts_event_idx ON door_shifts (event_id, opened_at)',
        'CREATE TABLE IF NOT EXISTS door_order_intents (order_id TEXT PRIMARY KEY REFERENCES orders(id), event_id TEXT NOT NULL REFERENCES events(id), shift_id TEXT NOT NULL REFERENCES door_shifts(id), cashier_id TEXT NOT NULL REFERENCES users(id), tender_method TEXT NOT NULL CHECK (tender_method IN (\'cash\',\'external_card\',\'yoco\',\'snapscan\',\'titopay\')), status TEXT NOT NULL CHECK (status IN (\'awaiting_tender\',\'confirmed\',\'cancelled\')), created_at TEXT NOT NULL, confirmed_at TEXT)',
        'CREATE TABLE IF NOT EXISTS door_tenders (id TEXT PRIMARY KEY, order_id TEXT NOT NULL UNIQUE REFERENCES orders(id), event_id TEXT NOT NULL REFERENCES events(id), shift_id TEXT NOT NULL REFERENCES door_shifts(id), cashier_id TEXT NOT NULL REFERENCES users(id), payment_id TEXT NOT NULL UNIQUE REFERENCES payments(id), method TEXT NOT NULL CHECK (method IN (\'cash\',\'external_card\',\'yoco\',\'snapscan\',\'titopay\')), amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), cash_received_cents INTEGER CHECK (cash_received_cents >= amount_cents), change_cents INTEGER NOT NULL DEFAULT 0 CHECK (change_cents >= 0), external_reference TEXT, receipt_reference TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, UNIQUE (shift_id, method, external_reference))',
        'CREATE INDEX IF NOT EXISTS door_tenders_shift_idx ON door_tenders (shift_id, created_at)',
    ],
    // Retail sellers are approved accounts and participate in the existing
    // order/tender ledger; existing orders and door shifts remain unchanged.
    36 => [
        'ALTER TABLE orders ADD COLUMN retail_partner_id TEXT REFERENCES retail_partners(id)',
        'ALTER TABLE orders ADD COLUMN retail_commission_share_cents INTEGER NOT NULL DEFAULT 0 CHECK (retail_commission_share_cents >= 0)',
        'ALTER TABLE orders ADD COLUMN retail_service_share_cents INTEGER NOT NULL DEFAULT 0 CHECK (retail_service_share_cents >= 0)',
        'ALTER TABLE door_shifts ADD COLUMN retail_partner_id TEXT REFERENCES retail_partners(id)',
        'ALTER TABLE door_order_intents ADD COLUMN retail_partner_id TEXT REFERENCES retail_partners(id)',
        'CREATE TABLE IF NOT EXISTS retail_partners (id TEXT PRIMARY KEY, ref TEXT NOT NULL UNIQUE, owner_user_id TEXT NOT NULL REFERENCES users(id), business_name TEXT NOT NULL, registration_number TEXT, contact_phone TEXT NOT NULL, store_address TEXT NOT NULL, sales_channels TEXT NOT NULL DEFAULT \'[]\', website_url TEXT, status TEXT NOT NULL DEFAULT \'pending\' CHECK (status IN (\'pending\',\'approved\',\'rejected\',\'suspended\')), review_note TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, approved_at TEXT, approved_by TEXT REFERENCES users(id))',
        'CREATE INDEX IF NOT EXISTS retail_partners_status_idx ON retail_partners (status, created_at)',
        'CREATE TABLE IF NOT EXISTS retail_partner_members (partner_id TEXT NOT NULL REFERENCES retail_partners(id), user_id TEXT NOT NULL REFERENCES users(id), role TEXT NOT NULL CHECK (role IN (\'owner\',\'seller\')), created_at TEXT NOT NULL, PRIMARY KEY (partner_id,user_id))',
        'CREATE TABLE IF NOT EXISTS retail_partner_payouts (id TEXT PRIMARY KEY, partner_id TEXT NOT NULL REFERENCES retail_partners(id), amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), bank_reference TEXT NOT NULL, paid_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL, UNIQUE (partner_id, bank_reference))',
    ],
    // Attribute retailer sales efficiently without changing existing orders.
    37 => [
        'CREATE INDEX IF NOT EXISTS orders_retail_partner_idx ON orders (retail_partner_id, created_at)',
    ],
    // Public shop finder pins: coordinates are optional and do not affect
    // retailer applications, sales, orders, or existing account data.
    38 => [
        'ALTER TABLE retail_partners ADD COLUMN location_lat_e6 INTEGER',
        'ALTER TABLE retail_partners ADD COLUMN location_lng_e6 INTEGER',
    ],
    // Customer-approved, expiring QR payments for vendor POS. The cashless
    // block is idempotent and owns this table on both upgrades and new installs.
    39 => ['@cashless'],
    // Preserve payout history while recording Peach's terminal reversals.
    40 => [
        'ALTER TABLE peach_payout_submissions ADD COLUMN provider_status TEXT',
        'ALTER TABLE peach_payout_submissions ADD COLUMN provider_updated_at TEXT',
        'CREATE TABLE IF NOT EXISTS peach_payout_reversals ( id TEXT PRIMARY KEY, submission_id TEXT NOT NULL UNIQUE REFERENCES peach_payout_submissions(id), payout_id TEXT NOT NULL REFERENCES payouts(id), provider_payout_id TEXT NOT NULL UNIQUE, provider_status TEXT NOT NULL CHECK (provider_status IN (\'cancelled\',\'reversed\')), provider_updated_at TEXT, ledger_reversed INTEGER NOT NULL DEFAULT 0 CHECK (ledger_reversed IN (0,1)), created_at TEXT NOT NULL )',
        'CREATE INDEX IF NOT EXISTS peach_payout_reversal_payout_idx ON peach_payout_reversals (payout_id, created_at DESC)',
    ],
    // Restore the latest owner-approved fee defaults after the earlier
    // standard-rate correction. Only replace the exact previous defaults;
    // custom admin rates, per-organiser agreements and existing orders stay
    // untouched.
    41 => [
        "UPDATE site_settings SET value = json_set(value, '$.ticketFeeFixedCents', 1000, '$.ticketFeeBps', 0, '$.organiserCommissionBps', 500, '$.organiserCommissionFixedCents', 250), updated_at = datetime('now') WHERE key = 'fees' AND json_valid(value) AND CAST(json_extract(value, '$.ticketFeeFixedCents') AS INTEGER) = 600 AND CAST(json_extract(value, '$.ticketFeeBps') AS INTEGER) = 0 AND CAST(json_extract(value, '$.organiserCommissionBps') AS INTEGER) = 450 AND CAST(json_extract(value, '$.organiserCommissionFixedCents') AS INTEGER) = 250",
        "UPDATE kb_articles SET answer = 'Listing a free event costs nothing. The standard commission is 5% of net ticket sales plus R2.50 per paid ticket, and the standard R10 service fee may be covered by the organiser or paid by customers, as shown on the event. Check the organiser portal for any approved rate specific to your account.' WHERE question = 'What does it cost organisers?' AND answer = 'Listing a free event costs nothing. For paid events, the standard organiser commission is 4.5% of net ticket sales plus R2.50 per paid ticket. The R6 service fee may be covered by the organiser or paid by customers, as shown on the event.'",
    ],
    // Promo codes and single-use vouchers share the same discount ledger.
    // Defaults preserve the meaning and behavior of all existing codes.
    42 => [
        "ALTER TABLE promo_codes ADD COLUMN code_type TEXT NOT NULL DEFAULT 'promo' CHECK (code_type IN ('promo','voucher'))",
        'ALTER TABLE promo_codes ADD COLUMN max_uses_per_email INTEGER CHECK (max_uses_per_email IS NULL OR max_uses_per_email > 0)',
        'ALTER TABLE promo_codes ADD COLUMN minimum_subtotal_cents INTEGER NOT NULL DEFAULT 0 CHECK (minimum_subtotal_cents >= 0)',
        'CREATE INDEX IF NOT EXISTS promo_codes_event_active_idx ON promo_codes (event_id, active, valid_from, valid_to)',
    ],
    // Published event changes are proposed by organisers and only applied
    // after an admin review. One open request is allowed per event.
    43 => [
        "CREATE TABLE IF NOT EXISTS event_change_requests (id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES events(id), organiser_id TEXT NOT NULL REFERENCES organisers(id), requested_by TEXT NOT NULL REFERENCES users(id), request_reason TEXT NOT NULL, changes_json TEXT NOT NULL, before_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','withdrawn')), review_note TEXT, review_checks_json TEXT, reviewed_by TEXT REFERENCES users(id), reviewed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
        "CREATE UNIQUE INDEX IF NOT EXISTS event_change_requests_pending_uq ON event_change_requests (event_id) WHERE status = 'pending'",
        'CREATE INDEX IF NOT EXISTS event_change_requests_status_idx ON event_change_requests (status, created_at)',
        'CREATE INDEX IF NOT EXISTS event_change_requests_organiser_idx ON event_change_requests (organiser_id, created_at)',
    ],
    // Event page details: prohibited items, and ticket groups (e.g. General, VIP, Tables)
    // with their own banner image. Existing events and tickets stay ungrouped.
    44 => [
        'ALTER TABLE events ADD COLUMN prohibited_items TEXT',
        'ALTER TABLE events ADD COLUMN ticket_groups TEXT',
        'ALTER TABLE ticket_types ADD COLUMN group_name TEXT',
    ],
    // Organiser logo, shown on their event pages.
    45 => [
        'ALTER TABLE organisers ADD COLUMN logo_upload_id TEXT',
    ],
    // Ticket phases: a ticket type can go on sale when an earlier one sells out.
    46 => [
        'ALTER TABLE ticket_types ADD COLUMN release_after TEXT',
    ],
    // Tickets and the gate: old codes of transferred or reissued tickets and
    // passes (they scan as replaced and are never handed out again), the days
    // a multi-day pass was used, whether an order's private link shows its
    // tickets (not when it was booked into someone else's account), and a
    // seller's request to take off a resale listing that is being paid for.
    48 => [
        "CREATE TABLE IF NOT EXISTS replaced_codes (code TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('ticket','pass')), ref_id TEXT NOT NULL, event_id TEXT NOT NULL REFERENCES events(id), reason TEXT NOT NULL, replaced_at TEXT NOT NULL)",
        'CREATE INDEX IF NOT EXISTS replaced_codes_event_idx ON replaced_codes (event_id, replaced_at)',
        'CREATE TABLE IF NOT EXISTS ticket_entry_days (ticket_id TEXT NOT NULL REFERENCES tickets(id), day TEXT NOT NULL, admitted_at TEXT NOT NULL, admitted_by TEXT REFERENCES users(id), PRIMARY KEY (ticket_id, day))',
        'ALTER TABLE orders ADD COLUMN link_shows_tickets INTEGER NOT NULL DEFAULT 1',
        'ALTER TABLE resale_listings ADD COLUMN withdraw_requested_at TEXT',
    ],
    // (47 is unused.) Email retries: a lease on each
    // message being sent and the time of its next try. Only its own columns,
    // each added if missing (see tr_upgrade_ops).
    49 => ['@ops'],
    // VerifyNow electronic checks: POPIA consent, one row per check, and the
    // extra details the checks need (registered name, surname, account type).
    50 => [
        'ALTER TABLE organiser_verification ADD COLUMN company_name TEXT',
        'ALTER TABLE organiser_verification ADD COLUMN surname TEXT',
        'ALTER TABLE organiser_verification ADD COLUMN bank_account_type TEXT',
        'CREATE TABLE IF NOT EXISTS kyc_consents (id TEXT PRIMARY KEY, organiser_id TEXT NOT NULL REFERENCES organisers(id), user_id TEXT NOT NULL REFERENCES users(id), text_version TEXT NOT NULL, text_sha256 TEXT NOT NULL, full_name TEXT, ip TEXT, created_at TEXT NOT NULL, withdrawn_at TEXT)',
        'CREATE INDEX IF NOT EXISTS kyc_consents_org_idx ON kyc_consents (organiser_id, text_version)',
        "CREATE TABLE IF NOT EXISTS kyc_checks (id TEXT PRIMARY KEY, organiser_id TEXT NOT NULL REFERENCES organisers(id), check_type TEXT NOT NULL CHECK (check_type IN ('said','aml_person','aml_company','cipc','bank','face')), status TEXT NOT NULL CHECK (status IN ('queued','running','waiting','passed','review','failed','error','superseded')), mode TEXT NOT NULL CHECK (mode IN ('sandbox','production')), subject_hash TEXT NOT NULL, idempotency_key TEXT NOT NULL UNIQUE, provider_ref TEXT, job_id TEXT, reasons TEXT, response_json TEXT, http_status INTEGER, attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at TEXT, last_error TEXT, override TEXT CHECK (override IS NULL OR override IN ('accepted','rejected')), decision_note TEXT, decided_by TEXT REFERENCES users(id), decided_at TEXT, consent_id TEXT REFERENCES kyc_consents(id), requested_by TEXT REFERENCES users(id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT)",
        'CREATE INDEX IF NOT EXISTS kyc_checks_org_idx ON kyc_checks (organiser_id, check_type, created_at)',
        'CREATE INDEX IF NOT EXISTS kyc_checks_due_idx ON kyc_checks (status, next_attempt_at)',
        'CREATE UNIQUE INDEX IF NOT EXISTS kyc_checks_job_uq ON kyc_checks (job_id) WHERE job_id IS NOT NULL',
    ],
    // Test events (Admin portal, Test event): the event and its built-in
    // organiser are marked is_test, emails about one carry its event_id, and
    // only a test event (with its scans) can ever be deleted.
    52 => [
        'ALTER TABLE events ADD COLUMN is_test INTEGER NOT NULL DEFAULT 0',
        'ALTER TABLE organisers ADD COLUMN is_test INTEGER NOT NULL DEFAULT 0',
        'ALTER TABLE message_outbox ADD COLUMN event_id TEXT',
        'CREATE INDEX IF NOT EXISTS events_test_idx ON events (is_test, ends_at)',
        'CREATE INDEX IF NOT EXISTS message_outbox_event_idx ON message_outbox (event_id) WHERE event_id IS NOT NULL',
        'DROP TRIGGER IF EXISTS admission_log_no_delete',
        TEST_SCANS_TRIGGER,
        TEST_EVENTS_TRIGGER,
    ],
    // Apple Wallet and Google Wallet: every pass handed out (so a transfer,
    // resale, reissue or refund can void it) and the Apple devices that hold
    // each one (for the push that makes them fetch the new version).
    53 => [
        WALLET_PASSES_SQL,
        'CREATE INDEX IF NOT EXISTS wallet_passes_state_idx ON wallet_passes (state, expires_at)',
        'CREATE INDEX IF NOT EXISTS wallet_passes_ticket_idx ON wallet_passes (ticket_id)',
        WALLET_DEVICES_SQL,
    ],
    // Event team accountability: the reason each scan was refused, offline
    // scans kept with their own scanner (and who synced them, when), and
    // indexes for the per-person Team activity view.
    54 => [
        'ALTER TABLE admission_log ADD COLUMN reason TEXT',
        'ALTER TABLE admission_log ADD COLUMN offline INTEGER NOT NULL DEFAULT 0',
        'ALTER TABLE admission_log ADD COLUMN synced_by TEXT REFERENCES users(id)',
        'ALTER TABLE admission_log ADD COLUMN synced_at TEXT',
        'CREATE INDEX IF NOT EXISTS door_tenders_event_idx ON door_tenders (event_id, cashier_id)',
        'CREATE INDEX IF NOT EXISTS wallet_cashouts_paid_idx ON wallet_cashouts (event_id, paid_by)',
    ],
    // Vendors & POS: what a vendor sells (a category next to the short
    // description) and the contact person the organiser added them with.
    55 => [
        'ALTER TABLE vendors ADD COLUMN category TEXT',
        'ALTER TABLE vendors ADD COLUMN contact_name TEXT',
        'ALTER TABLE vendors ADD COLUMN contact_email TEXT',
        'ALTER TABLE vendors ADD COLUMN contact_phone TEXT',
    ],
    // WhatsApp ticket delivery, add-ons and reserved seats.
    56 => [
        '@outbox56',
        'ALTER TABLE orders ADD COLUMN whatsapp_opt_in INTEGER NOT NULL DEFAULT 0',
        'ALTER TABLE orders ADD COLUMN addons_cents INTEGER NOT NULL DEFAULT 0 CHECK (addons_cents >= 0)',
        'ALTER TABLE tickets ADD COLUMN seat_id TEXT',
        'ALTER TABLE tickets ADD COLUMN seat_label TEXT',
        '@extras56',
    ],
    // Staff two-step sign-in with an authenticator app.
    59 => [
        'ALTER TABLE users ADD COLUMN totp_secret TEXT',
        'ALTER TABLE users ADD COLUMN totp_pending TEXT',
        'ALTER TABLE users ADD COLUMN totp_enabled_at TEXT',
        'ALTER TABLE users ADD COLUMN totp_last_step INTEGER',
        'mysql' => [
            'ALTER TABLE users ADD COLUMN totp_secret MEDIUMTEXT, ADD COLUMN totp_pending MEDIUMTEXT, ADD COLUMN totp_enabled_at VARCHAR(40), ADD COLUMN totp_last_step BIGINT',
        ],
    ],
    60 => [
        'ALTER TABLE promo_codes ADD COLUMN ticket_type_id TEXT REFERENCES ticket_types(id)',
        'ALTER TABLE promo_codes ADD COLUMN tickets_per_use INTEGER',
        'ALTER TABLE promo_codes ADD COLUMN batch_label TEXT',
        'mysql' => [
            'ALTER TABLE promo_codes ADD COLUMN ticket_type_id VARCHAR(64) NULL, ADD COLUMN tickets_per_use BIGINT NULL, ADD COLUMN batch_label VARCHAR(191) NULL',
        ],
    ],
    // Who each ticket in an order is for, and the organiser's "names required".
    61 => [
        'ALTER TABLE events ADD COLUMN attendee_names_required INTEGER NOT NULL DEFAULT 0',
        'ALTER TABLE orders ADD COLUMN attendees TEXT',
        'mysql' => [
            'ALTER TABLE events ADD COLUMN attendee_names_required BIGINT NOT NULL DEFAULT 0',
            'ALTER TABLE orders ADD COLUMN attendees MEDIUMTEXT NULL',
        ],
    ],
    // Sales updates every 5 days, and the organiser's switch for them.
    62 => [
        'ALTER TABLE organisers ADD COLUMN sales_update_emails INTEGER NOT NULL DEFAULT 1',
        'CREATE TABLE IF NOT EXISTS event_sales_updates (id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES events(id), slot INTEGER NOT NULL, sent_at TEXT NOT NULL, recipients INTEGER, sold INTEGER, remaining INTEGER)',
        'CREATE UNIQUE INDEX IF NOT EXISTS event_sales_updates_slot_uq ON event_sales_updates (event_id, slot)',
        'mysql' => [
            'ALTER TABLE organisers ADD COLUMN sales_update_emails BIGINT NOT NULL DEFAULT 1',
            'CREATE TABLE IF NOT EXISTS event_sales_updates (id VARCHAR(64) NOT NULL PRIMARY KEY, event_id VARCHAR(64) NOT NULL, slot BIGINT NOT NULL, sent_at VARCHAR(40) NOT NULL, recipients BIGINT NULL, sold BIGINT NULL, remaining BIGINT NULL, UNIQUE KEY event_sales_updates_slot_uq (event_id, slot)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci',
        ],
    ],
    // AI Chatbot (Gemini): what each answer used and cost, and when it was handed to the team.
    66 => [
        'ALTER TABLE chat_messages ADD COLUMN ai_model TEXT',
        'ALTER TABLE chat_messages ADD COLUMN tokens_in INTEGER',
        'ALTER TABLE chat_messages ADD COLUMN tokens_out INTEGER',
        'ALTER TABLE chat_messages ADD COLUMN ai_tools TEXT',
        'ALTER TABLE chat_messages ADD COLUMN escalated INTEGER NOT NULL DEFAULT 0',
        'ALTER TABLE chat_messages ADD COLUMN latency_ms INTEGER',
        'ALTER TABLE chat_messages ADD COLUMN ai_note TEXT',
        'mysql' => [
            'ALTER TABLE chat_messages ADD COLUMN ai_model VARCHAR(80) NULL',
            'ALTER TABLE chat_messages ADD COLUMN tokens_in BIGINT NULL',
            'ALTER TABLE chat_messages ADD COLUMN tokens_out BIGINT NULL',
            'ALTER TABLE chat_messages ADD COLUMN ai_tools TEXT NULL',
            'ALTER TABLE chat_messages ADD COLUMN escalated BIGINT NOT NULL DEFAULT 0',
            'ALTER TABLE chat_messages ADD COLUMN latency_ms BIGINT NULL',
            'ALTER TABLE chat_messages ADD COLUMN ai_note VARCHAR(40) NULL',
        ],
    ],
    // Indexes only, no data changes: reports and admin lists by date (paid,
    // booked, joined) and counts per ticket type stay quick with millions of
    // bookings and accounts. On MySQL paid_at becomes VARCHAR(40) so it can be
    // indexed (it holds a 24-character time; nothing is cut).
    // MOVE by TicketRoom: run club alerts (routes/move.php).
    // Notes the organiser writes for the event team, shown in each person's
    // My workplace (routes/workplace.php).
    88 => [
        'ALTER TABLE events ADD COLUMN team_notes TEXT',
        'mysql' => [
            'ALTER TABLE events ADD COLUMN team_notes MEDIUMTEXT NULL',
        ],
    ],
    // Customer search by the start of a name or surname stays quick with
    // millions of accounts (routes/admin.php GET /api/admin/users).
    90 => [
        "CREATE INDEX IF NOT EXISTS users_name_lc_idx ON users (lower(full_name))",
        "CREATE INDEX IF NOT EXISTS users_surname_lc_idx ON users (lower(substr(full_name, instr(full_name, ' ') + 1)))",
        'mysql' => [
            "ALTER TABLE users ADD COLUMN full_name_lc VARCHAR(191) GENERATED ALWAYS AS (lower(full_name)) STORED INVISIBLE",
            "ALTER TABLE users ADD COLUMN g_users_surname_lc_idx_0 VARCHAR(191) GENERATED ALWAYS AS (lower(substr(full_name, instr(full_name, ' ') + 1))) STORED INVISIBLE",
            'CREATE INDEX users_name_lc_idx ON users (full_name_lc)',
            'CREATE INDEX users_surname_lc_idx ON users (g_users_surname_lc_idx_0)',
        ],
    ],
    // The box office has its own service fee (lib/core.php ticket_fee()). The
    // organiser help article says so, only where it still has the original words.
    89 => [
        "UPDATE kb_articles SET answer = REPLACE(answer, 'and the standard R10.00 service fee may be covered', 'and the standard service fee (R10.00 per paid ticket online, R25.00 at the box office) may be covered') WHERE answer LIKE '%and the standard R10.00 service fee may be covered%'",
        'mysql' => [
            "UPDATE kb_articles SET answer = REPLACE(answer, 'and the standard R10.00 service fee may be covered', 'and the standard service fee (R10.00 per paid ticket online, R25.00 at the box office) may be covered') WHERE answer LIKE '%and the standard R10.00 service fee may be covered%'",
        ],
    ],
    // TicketRoom gift cards (lib/giftcards.php): a new table only. Nothing
    // existing changes, and selling stays off until an admin turns it on.
    92 => [
        'CREATE TABLE IF NOT EXISTS gift_cards ( id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE, code_hash TEXT NOT NULL UNIQUE, code_enc TEXT NOT NULL, code_last4 TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), buyer_user_id TEXT NOT NULL REFERENCES users(id), topup_id TEXT NOT NULL UNIQUE REFERENCES account_topups(id), recipient_name TEXT NOT NULL, recipient_email TEXT NOT NULL, from_name TEXT, message TEXT, send_on TEXT, sent_at TEXT, status TEXT NOT NULL DEFAULT \'pending\' CHECK (status IN (\'pending\',\'failed\',\'active\',\'redeemed\',\'cancelled\',\'expired\')), test INTEGER NOT NULL DEFAULT 0, redeemed_by TEXT REFERENCES users(id), redeemed_at TEXT, refund_id TEXT, expires_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL )',
        'CREATE INDEX IF NOT EXISTS gift_cards_buyer_idx ON gift_cards (buyer_user_id, created_at)',
        'CREATE INDEX IF NOT EXISTS gift_cards_status_idx ON gift_cards (status, send_on)',
        'mysql' => [
            'CREATE TABLE IF NOT EXISTS gift_cards ( id VARCHAR(191) NOT NULL, reference VARCHAR(191) NOT NULL, code_hash VARCHAR(191) NOT NULL, code_enc MEDIUMTEXT NOT NULL, code_last4 MEDIUMTEXT NOT NULL, amount_cents BIGINT NOT NULL, buyer_user_id VARCHAR(191) NOT NULL, topup_id VARCHAR(191) NOT NULL, recipient_name MEDIUMTEXT NOT NULL, recipient_email MEDIUMTEXT NOT NULL, from_name MEDIUMTEXT, message MEDIUMTEXT, send_on VARCHAR(191), sent_at MEDIUMTEXT, status VARCHAR(191) NOT NULL DEFAULT \'pending\', test BIGINT NOT NULL DEFAULT 0, redeemed_by VARCHAR(191), redeemed_at MEDIUMTEXT, refund_id MEDIUMTEXT, expires_at MEDIUMTEXT, created_at VARCHAR(40) NOT NULL, updated_at MEDIUMTEXT NOT NULL, PRIMARY KEY (id), UNIQUE KEY uq_gift_cards_23 (topup_id), UNIQUE KEY uq_gift_cards_24 (code_hash), UNIQUE KEY uq_gift_cards_25 (reference), FOREIGN KEY (redeemed_by) REFERENCES users (id), FOREIGN KEY (topup_id) REFERENCES account_topups (id), FOREIGN KEY (buyer_user_id) REFERENCES users (id), CHECK (amount_cents > 0), CHECK (status IN (\'pending\',\'failed\',\'active\',\'redeemed\',\'cancelled\',\'expired\')) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC',
            'CREATE INDEX gift_cards_buyer_idx ON gift_cards (buyer_user_id, created_at)',
            'CREATE INDEX gift_cards_status_idx ON gift_cards (status, send_on)',
        ],
    ],
    // The refund help article says how to ask (My tickets, Can't go?) instead of
    // asking for a call; only where it still has the original words.
    91 => [
        "UPDATE kb_articles SET answer = 'If an event is cancelled, you get a full refund automatically, service fee included, to the card or account you paid with. Otherwise refunds follow the organiser''s refund policy on the event page. To ask for one, open My tickets, tap Can''t go? on the ticket, then Ask for a refund. We check it against the policy and email you the answer. If the event was postponed or changed in a big way, say so in your request. The service fee is refunded only when an event is cancelled, when we made a mistake, or when the law requires it. If the event allows it, you can also sell your ticket on TicketRoom Exchange or pass it to a friend.', link_url = '/account#/tickets' WHERE question = 'Can I get a refund?' AND answer = 'If an event is cancelled, you get your money back automatically. Otherwise refunds follow the organiser''s refund policy on the event page, and the service fee is only refunded when an event is cancelled or the law requires it. If you think you''re owed a refund, ask us to call you.'",
        'mysql' => [
            "UPDATE kb_articles SET answer = 'If an event is cancelled, you get a full refund automatically, service fee included, to the card or account you paid with. Otherwise refunds follow the organiser''s refund policy on the event page. To ask for one, open My tickets, tap Can''t go? on the ticket, then Ask for a refund. We check it against the policy and email you the answer. If the event was postponed or changed in a big way, say so in your request. The service fee is refunded only when an event is cancelled, when we made a mistake, or when the law requires it. If the event allows it, you can also sell your ticket on TicketRoom Exchange or pass it to a friend.', link_url = '/account#/tickets' WHERE question = 'Can I get a refund?' AND answer = 'If an event is cancelled, you get your money back automatically. Otherwise refunds follow the organiser''s refund policy on the event page, and the service fee is only refunded when an event is cancelled or the law requires it. If you think you''re owed a refund, ask us to call you.'",
        ],
    ],
    // Questions and replies on a feedback report through a private reply link (routes/feedback.php).
    87 => [
        'ALTER TABLE feedback ADD COLUMN waiting INTEGER NOT NULL DEFAULT 0',
        "CREATE TABLE IF NOT EXISTS feedback_messages ( id TEXT PRIMARY KEY, feedback_id TEXT NOT NULL REFERENCES feedback(id), author TEXT NOT NULL CHECK (author IN ('staff','customer')), staff_id TEXT REFERENCES users(id), body TEXT NOT NULL, screenshot TEXT, created_at TEXT NOT NULL )",
        'CREATE INDEX IF NOT EXISTS feedback_messages_fb_idx ON feedback_messages (feedback_id, created_at)',
        'CREATE TABLE IF NOT EXISTS feedback_links ( token_hash TEXT PRIMARY KEY, feedback_id TEXT NOT NULL REFERENCES feedback(id), created_by TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL )',
        'CREATE INDEX IF NOT EXISTS feedback_links_fb_idx ON feedback_links (feedback_id)',
        'mysql' => [
            'ALTER TABLE feedback ADD COLUMN waiting BIGINT NOT NULL DEFAULT 0',
            'CREATE TABLE IF NOT EXISTS feedback_messages (id VARCHAR(36) NOT NULL PRIMARY KEY, feedback_id VARCHAR(36) NOT NULL, author VARCHAR(10) NOT NULL, staff_id VARCHAR(36) NULL, body MEDIUMTEXT NOT NULL, screenshot VARCHAR(40) NULL, created_at VARCHAR(40) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin',
            'CREATE INDEX feedback_messages_fb_idx ON feedback_messages (feedback_id, created_at)',
            'CREATE TABLE IF NOT EXISTS feedback_links (token_hash VARCHAR(64) NOT NULL PRIMARY KEY, feedback_id VARCHAR(36) NOT NULL, created_by VARCHAR(36) NULL, created_at VARCHAR(40) NOT NULL, expires_at VARCHAR(40) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin',
            'CREATE INDEX feedback_links_fb_idx ON feedback_links (feedback_id)',
        ],
    ],
    // Feedback and problem reports from the footer link (routes/feedback.php).
    86 => [
        "CREATE TABLE IF NOT EXISTS feedback ( id TEXT PRIMARY KEY, reference TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('problem','idea','other')), message TEXT NOT NULL, email TEXT, user_id TEXT REFERENCES users(id), page TEXT, device TEXT, screenshot TEXT, status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','done')), created_at TEXT NOT NULL, done_at TEXT, done_by TEXT )",
        'CREATE INDEX IF NOT EXISTS feedback_status_idx ON feedback (status, created_at)',
        'mysql' => [
            'CREATE TABLE IF NOT EXISTS feedback (id VARCHAR(36) NOT NULL PRIMARY KEY, reference VARCHAR(20) NOT NULL, kind VARCHAR(10) NOT NULL, message MEDIUMTEXT NOT NULL, email VARCHAR(254) NULL, user_id VARCHAR(36) NULL, page VARCHAR(320) NULL, device VARCHAR(220) NULL, screenshot VARCHAR(40) NULL, status VARCHAR(10) NOT NULL DEFAULT \'new\', created_at VARCHAR(40) NOT NULL, done_at VARCHAR(40) NULL, done_by VARCHAR(36) NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin',
            'CREATE INDEX feedback_status_idx ON feedback (status, created_at)',
        ],
    ],
    // Table and combo packages, and an event video (columns only, no data changes).
    85 => [
        'ALTER TABLE ticket_types ADD COLUMN includes TEXT',
        'ALTER TABLE ticket_types ADD COLUMN min_spend_cents INTEGER',
        'ALTER TABLE ticket_types ADD COLUMN own_tickets INTEGER NOT NULL DEFAULT 0',
        'ALTER TABLE events ADD COLUMN video_url TEXT',
        'mysql' => [
            'ALTER TABLE ticket_types ADD COLUMN includes MEDIUMTEXT NULL, ADD COLUMN min_spend_cents BIGINT NULL, ADD COLUMN own_tickets BIGINT NOT NULL DEFAULT 0',
            'ALTER TABLE events ADD COLUMN video_url MEDIUMTEXT NULL',
        ],
    ],
    84 => [
        'ALTER TABLE events ADD COLUMN ask_emergency INTEGER NOT NULL DEFAULT 0',
        'ALTER TABLE events ADD COLUMN ask_asa INTEGER NOT NULL DEFAULT 0',
        'ALTER TABLE orders ADD COLUMN entry_details TEXT',
        'mysql' => [
            'ALTER TABLE events ADD COLUMN ask_emergency BIGINT NOT NULL DEFAULT 0, ADD COLUMN ask_asa BIGINT NOT NULL DEFAULT 0',
            'ALTER TABLE orders ADD COLUMN entry_details MEDIUMTEXT NULL',
        ],
    ],
    83 => [
        'ALTER TABLE events ADD COLUMN race_next INTEGER',
        'ALTER TABLE tickets ADD COLUMN race_no INTEGER',
        'ALTER TABLE tickets ADD COLUMN medal_at TEXT',
        'ALTER TABLE tickets ADD COLUMN medal_by TEXT',
        'mysql' => [
            'ALTER TABLE events ADD COLUMN race_next BIGINT NULL',
            'ALTER TABLE tickets ADD COLUMN race_no BIGINT NULL, ADD COLUMN medal_at VARCHAR(40) NULL, ADD COLUMN medal_by VARCHAR(64) NULL',
        ],
    ],
    82 => [
        'CREATE TABLE IF NOT EXISTS move_subscribers (user_id TEXT PRIMARY KEY REFERENCES users(id), created_at TEXT NOT NULL)',
        'CREATE TABLE IF NOT EXISTS move_sent (event_id TEXT PRIMARY KEY REFERENCES events(id), sent_at TEXT NOT NULL)',
        '@addonkinds',
        'mysql' => [
            'CREATE TABLE IF NOT EXISTS move_subscribers (user_id VARCHAR(36) NOT NULL PRIMARY KEY, created_at VARCHAR(40) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin',
            'CREATE TABLE IF NOT EXISTS move_sent (event_id VARCHAR(36) NOT NULL PRIMARY KEY, sent_at VARCHAR(40) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin',
        ],
    ],
    81 => [
        'CREATE INDEX IF NOT EXISTS orders_paid_idx ON orders (paid_at)',
        'CREATE INDEX IF NOT EXISTS orders_status_paid_idx ON orders (status, paid_at)',
        'CREATE INDEX IF NOT EXISTS orders_created_idx ON orders (created_at)',
        'CREATE INDEX IF NOT EXISTS tickets_type_idx ON tickets (ticket_type_id, status)',
        'CREATE INDEX IF NOT EXISTS users_created_idx ON users (created_at)',
        'mysql' => [
            'ALTER TABLE orders MODIFY paid_at VARCHAR(40) NULL',
            'CREATE INDEX orders_paid_idx ON orders (paid_at)',
            'CREATE INDEX orders_status_paid_idx ON orders (status, paid_at)',
            'CREATE INDEX orders_created_idx ON orders (created_at)',
            'CREATE INDEX tickets_type_idx ON tickets (ticket_type_id, status)',
            'CREATE INDEX users_created_idx ON users (created_at)',
        ],
    ],
    // A customer's birthday (lib/calendar.php): day and month only, added by
    // the customer under Account, Settings. One added column, empty for everyone.
    80 => [
        'ALTER TABLE users ADD COLUMN birthday TEXT',
        'CREATE INDEX IF NOT EXISTS users_birthday_idx ON users (birthday)',
        'mysql' => [
            'ALTER TABLE users ADD COLUMN birthday VARCHAR(191) NULL',
            'CREATE INDEX users_birthday_idx ON users (birthday)',
        ],
    ],
    // A short staff file for each person on the admin team (admin Staff & roles):
    // one new table, empty until an admin fills a file in. Nothing existing changes.
    79 => [
        'CREATE TABLE IF NOT EXISTS staff_profiles ( user_id TEXT PRIMARY KEY REFERENCES users(id), job_title TEXT, started_on TEXT, phone TEXT, emergency_contact TEXT, notes TEXT, updated_by TEXT REFERENCES users(id), updated_at TEXT NOT NULL )',
        'mysql' => [
            'CREATE TABLE IF NOT EXISTS staff_profiles ( user_id VARCHAR(191) NOT NULL, job_title MEDIUMTEXT, started_on MEDIUMTEXT, phone MEDIUMTEXT, emergency_contact MEDIUMTEXT, notes MEDIUMTEXT, updated_by VARCHAR(191), updated_at MEDIUMTEXT NOT NULL, PRIMARY KEY (user_id), FOREIGN KEY (user_id) REFERENCES users (id), FOREIGN KEY (updated_by) REFERENCES users (id) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC',
        ],
    ],
    // Box office payment methods per seller (lib/team.php, lib/boxoffice.php):
    // one added column, empty for everyone already on a team, so they keep
    // every payment method they had. The TicketRoom wallet (lib/balance.php):
    // new tables and two empty payment columns; nothing existing changes.
    // Standard organiser commission becomes 5% + R5 per paid ticket. Only the
    // previous standard (5% + R2.50 with the R10 service fee) is changed:
    // custom admin rates, per-organiser rates and existing orders stay as they are.
    78 => [
        "UPDATE site_settings SET value = json_set(value, '$.organiserCommissionFixedCents', 500), updated_at = datetime('now') WHERE key = 'fees' AND json_valid(value) AND CAST(json_extract(value, '$.ticketFeeFixedCents') AS INTEGER) = 1000 AND CAST(json_extract(value, '$.ticketFeeBps') AS INTEGER) = 0 AND CAST(json_extract(value, '$.organiserCommissionBps') AS INTEGER) = 500 AND CAST(json_extract(value, '$.organiserCommissionFixedCents') AS INTEGER) = 250",
        "UPDATE kb_articles SET answer = REPLACE(answer, 'plus R2.50 per paid ticket', 'plus R5.00 per paid ticket') WHERE question = 'What does it cost organisers?' AND answer LIKE '%plus R2.50 per paid ticket%' AND (NOT EXISTS (SELECT 1 FROM site_settings WHERE key = 'fees') OR EXISTS (SELECT 1 FROM site_settings WHERE key = 'fees' AND json_valid(value) AND CAST(json_extract(value, '$.organiserCommissionFixedCents') AS INTEGER) = 500))",
        'mysql' => [
            "UPDATE site_settings SET value = JSON_SET(value, '$.organiserCommissionFixedCents', 500), updated_at = DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%d %H:%i:%s') WHERE `key` = 'fees' AND JSON_VALID(value) AND CAST(JSON_EXTRACT(value, '$.ticketFeeFixedCents') AS SIGNED) = 1000 AND CAST(JSON_EXTRACT(value, '$.ticketFeeBps') AS SIGNED) = 0 AND CAST(JSON_EXTRACT(value, '$.organiserCommissionBps') AS SIGNED) = 500 AND CAST(JSON_EXTRACT(value, '$.organiserCommissionFixedCents') AS SIGNED) = 250",
            "UPDATE kb_articles SET answer = REPLACE(answer, 'plus R2.50 per paid ticket', 'plus R5.00 per paid ticket') WHERE question = 'What does it cost organisers?' AND answer LIKE '%plus R2.50 per paid ticket%' AND (NOT EXISTS (SELECT 1 FROM site_settings WHERE `key` = 'fees') OR EXISTS (SELECT 1 FROM site_settings WHERE `key` = 'fees' AND JSON_VALID(value) AND CAST(JSON_EXTRACT(value, '$.organiserCommissionFixedCents') AS SIGNED) = 500))",
        ],
    ],
    // Stalls take the TicketRoom wallet (lib/cashless.php pos_charge, lib/balance.php
    // pay codes): one added column, empty for every existing sale (paid from the
    // event wallet as before), and one new table.
    77 => [
        'ALTER TABLE pos_sales ADD COLUMN paid_from TEXT',
        "CREATE TABLE IF NOT EXISTS account_pay_codes ( id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES users(id), status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','used','cancelled','expired')), sale_id TEXT, expires_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL )",
        'CREATE INDEX IF NOT EXISTS account_pay_codes_user_idx ON account_pay_codes (user_id, status)',
        'mysql' => [
            'ALTER TABLE pos_sales ADD COLUMN paid_from MEDIUMTEXT NULL',
            "CREATE TABLE IF NOT EXISTS account_pay_codes ( id VARCHAR(191) NOT NULL, token_hash VARCHAR(191) NOT NULL, user_id VARCHAR(191) NOT NULL, status VARCHAR(191) NOT NULL DEFAULT 'pending', sale_id MEDIUMTEXT, expires_at MEDIUMTEXT NOT NULL, created_at MEDIUMTEXT NOT NULL, updated_at MEDIUMTEXT NOT NULL, PRIMARY KEY (id), UNIQUE KEY uq_account_pay_codes_9 (token_hash), FOREIGN KEY (user_id) REFERENCES users (id), CHECK (status IN ('pending','used','cancelled','expired')) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC",
            'CREATE INDEX account_pay_codes_user_idx ON account_pay_codes (user_id, status)',
        ],
    ],
    76 => [
        'ALTER TABLE event_staff ADD COLUMN door_methods TEXT',
        'CREATE TABLE IF NOT EXISTS account_wallets ( user_id TEXT PRIMARY KEY REFERENCES users(id), balance_cents INTEGER NOT NULL DEFAULT 0 CHECK (balance_cents >= 0), test_balance_cents INTEGER NOT NULL DEFAULT 0 CHECK (test_balance_cents >= 0), created_at TEXT NOT NULL, updated_at TEXT NOT NULL )',
        "CREATE TABLE IF NOT EXISTS account_topups ( id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES users(id), amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','failed','cancelled')), idempotency_key TEXT NOT NULL, return_path TEXT, test INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, confirmed_at TEXT, UNIQUE (user_id, idempotency_key) )",
        'CREATE INDEX IF NOT EXISTS account_topups_user_idx ON account_topups (user_id, status)',
        'CREATE TABLE IF NOT EXISTS account_wallet_moves ( id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), kind TEXT NOT NULL, amount_cents INTEGER NOT NULL, reference TEXT, order_id TEXT, payment_id TEXT, refund_id TEXT, note TEXT, test INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL )',
        'CREATE INDEX IF NOT EXISTS account_wallet_moves_user_idx ON account_wallet_moves (user_id, created_at)',
        "CREATE TABLE IF NOT EXISTS door_wallet_requests ( id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, event_id TEXT NOT NULL REFERENCES events(id), order_id TEXT NOT NULL REFERENCES orders(id), cashier_id TEXT NOT NULL REFERENCES users(id), amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','cancelled','expired')), payer_id TEXT REFERENCES users(id), expires_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL )",
        'CREATE INDEX IF NOT EXISTS door_wallet_requests_order_idx ON door_wallet_requests (order_id)',
        'ALTER TABLE payments ADD COLUMN account_topup_id TEXT',
        'ALTER TABLE payments ADD COLUMN wallet_user_id TEXT',
        'mysql' => [
            'ALTER TABLE event_staff ADD COLUMN door_methods MEDIUMTEXT NULL',
            "CREATE TABLE IF NOT EXISTS account_wallets ( user_id VARCHAR(191) NOT NULL, balance_cents BIGINT NOT NULL DEFAULT 0, test_balance_cents BIGINT NOT NULL DEFAULT 0, created_at MEDIUMTEXT NOT NULL, updated_at MEDIUMTEXT NOT NULL, PRIMARY KEY (user_id), FOREIGN KEY (user_id) REFERENCES users (id), CHECK (balance_cents >= 0), CHECK (test_balance_cents >= 0) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC",
            "CREATE TABLE IF NOT EXISTS account_topups ( id VARCHAR(191) NOT NULL, reference VARCHAR(191) NOT NULL, user_id VARCHAR(191) NOT NULL, amount_cents BIGINT NOT NULL, status VARCHAR(191) NOT NULL DEFAULT 'pending', idempotency_key VARCHAR(191) NOT NULL, return_path MEDIUMTEXT, test BIGINT NOT NULL DEFAULT 0, created_at MEDIUMTEXT NOT NULL, confirmed_at MEDIUMTEXT, PRIMARY KEY (id), UNIQUE KEY uq_account_topups_11 (user_id, idempotency_key), UNIQUE KEY uq_account_topups_12 (reference), FOREIGN KEY (user_id) REFERENCES users (id), CHECK (amount_cents > 0), CHECK (status IN ('pending','confirmed','failed','cancelled')) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC",
            "CREATE INDEX account_topups_user_idx ON account_topups (user_id, status)",
            "CREATE TABLE IF NOT EXISTS account_wallet_moves ( id VARCHAR(191) NOT NULL, user_id VARCHAR(191) NOT NULL, kind MEDIUMTEXT NOT NULL, amount_cents BIGINT NOT NULL, reference MEDIUMTEXT, order_id MEDIUMTEXT, payment_id MEDIUMTEXT, refund_id MEDIUMTEXT, note MEDIUMTEXT, test BIGINT NOT NULL DEFAULT 0, created_at VARCHAR(40) NOT NULL, PRIMARY KEY (id), FOREIGN KEY (user_id) REFERENCES users (id) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC",
            "CREATE INDEX account_wallet_moves_user_idx ON account_wallet_moves (user_id, created_at)",
            "CREATE TABLE IF NOT EXISTS door_wallet_requests ( id VARCHAR(191) NOT NULL, token_hash VARCHAR(191) NOT NULL, event_id VARCHAR(191) NOT NULL, order_id VARCHAR(191) NOT NULL, cashier_id VARCHAR(191) NOT NULL, amount_cents BIGINT NOT NULL, status MEDIUMTEXT NOT NULL DEFAULT ('pending'), payer_id VARCHAR(191), expires_at MEDIUMTEXT NOT NULL, created_at MEDIUMTEXT NOT NULL, updated_at MEDIUMTEXT NOT NULL, PRIMARY KEY (id), UNIQUE KEY uq_door_wallet_requests_12 (token_hash), FOREIGN KEY (payer_id) REFERENCES users (id), FOREIGN KEY (cashier_id) REFERENCES users (id), FOREIGN KEY (order_id) REFERENCES orders (id), FOREIGN KEY (event_id) REFERENCES events (id), CHECK (amount_cents > 0), CHECK (status IN ('pending','paid','cancelled','expired')) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC",
            "CREATE INDEX door_wallet_requests_order_idx ON door_wallet_requests (order_id)",
            'ALTER TABLE payments ADD COLUMN account_topup_id MEDIUMTEXT NULL',
            'ALTER TABLE payments ADD COLUMN wallet_user_id MEDIUMTEXT NULL',
        ],
    ],
    // Private events (routes/organiser.php, event_private_slug): one added
    // column, 0 for every existing event, so every event stays public.
    75 => [
        'ALTER TABLE events ADD COLUMN is_private INTEGER NOT NULL DEFAULT 0',
        'mysql' => [
            'ALTER TABLE events ADD COLUMN is_private BIGINT NOT NULL DEFAULT 0',
        ],
    ],
    // AI Copilot in the admin portal: conversations, proposed changes and files (lib/copilot.php).
    // Ticket sales (specials) set by organisers (routes/organiser.php,
    // tt_end_sales in lib/domain.php): three added columns, all empty, so
    // every existing ticket keeps its price.
    74 => [
        'ALTER TABLE ticket_types ADD COLUMN regular_price_cents INTEGER',
        'ALTER TABLE ticket_types ADD COLUMN sale_label TEXT',
        'ALTER TABLE ticket_types ADD COLUMN sale_ends_at TEXT',
        'mysql' => [
            'ALTER TABLE ticket_types ADD COLUMN regular_price_cents BIGINT NULL',
            'ALTER TABLE ticket_types ADD COLUMN sale_label MEDIUMTEXT NULL',
            'ALTER TABLE ticket_types ADD COLUMN sale_ends_at MEDIUMTEXT NULL',
        ],
    ],
    // Run clubs and tours or attractions on a calendar (lib/schedule.php):
    // added columns and one new table; existing events stay one-off events.
    73 => [
        "ALTER TABLE events ADD COLUMN format TEXT NOT NULL DEFAULT 'event'",
        'ALTER TABLE events ADD COLUMN schedule_json TEXT',
        'ALTER TABLE orders ADD COLUMN visit_at TEXT',
        'ALTER TABLE tickets ADD COLUMN visit_at TEXT',
        'ALTER TABLE tickets ADD COLUMN visit_starts_at TEXT',
        'ALTER TABLE tickets ADD COLUMN visit_ends_at TEXT',
        'CREATE TABLE IF NOT EXISTS event_slots ( event_id TEXT NOT NULL REFERENCES events(id), slot TEXT NOT NULL, sold INTEGER NOT NULL DEFAULT 0, held INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (event_id, slot) )',
        'mysql' => [
            "ALTER TABLE events ADD COLUMN format VARCHAR(20) NOT NULL DEFAULT 'event'",
            'ALTER TABLE events ADD COLUMN schedule_json MEDIUMTEXT NULL',
            'ALTER TABLE orders ADD COLUMN visit_at VARCHAR(20) NULL',
            'ALTER TABLE tickets ADD COLUMN visit_at VARCHAR(20) NULL',
            'ALTER TABLE tickets ADD COLUMN visit_starts_at VARCHAR(40) NULL',
            'ALTER TABLE tickets ADD COLUMN visit_ends_at VARCHAR(40) NULL',
            'CREATE TABLE IF NOT EXISTS event_slots ( event_id VARCHAR(191) NOT NULL, slot VARCHAR(20) NOT NULL, sold BIGINT NOT NULL DEFAULT 0, held BIGINT NOT NULL DEFAULT 0, PRIMARY KEY (event_id, slot) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC',
        ],
    ],
    // Organiser details changed only after staff approve (routes/organiser.php,
    // routes/admin.php). One new table; nothing existing changes.
    72 => [
        'CREATE TABLE IF NOT EXISTS organiser_change_requests ( id TEXT PRIMARY KEY, organiser_id TEXT NOT NULL REFERENCES organisers(id), requested_by TEXT NOT NULL REFERENCES users(id), changes_json TEXT NOT NULL, before_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT \'pending\' CHECK (status IN (\'pending\',\'approved\',\'rejected\',\'withdrawn\')), pending_key TEXT, review_note TEXT, reviewed_by TEXT REFERENCES users(id), reviewed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL )',
        'CREATE UNIQUE INDEX IF NOT EXISTS organiser_change_requests_pending_uq ON organiser_change_requests (pending_key)',
        'CREATE INDEX IF NOT EXISTS organiser_change_requests_org_idx ON organiser_change_requests (organiser_id, created_at)',
        'CREATE INDEX IF NOT EXISTS organiser_change_requests_status_idx ON organiser_change_requests (status, created_at)',
        'mysql' => [
            'CREATE TABLE IF NOT EXISTS organiser_change_requests ( id VARCHAR(191) NOT NULL, organiser_id VARCHAR(191) NOT NULL, requested_by VARCHAR(191) NOT NULL, changes_json MEDIUMTEXT NOT NULL, before_json MEDIUMTEXT NOT NULL, status VARCHAR(191) NOT NULL DEFAULT \'pending\', pending_key VARCHAR(191) NULL, review_note MEDIUMTEXT NULL, reviewed_by VARCHAR(191) NULL, reviewed_at MEDIUMTEXT NULL, created_at VARCHAR(40) NOT NULL, updated_at MEDIUMTEXT NOT NULL, PRIMARY KEY (id), UNIQUE KEY organiser_change_requests_pending_uq (pending_key), KEY organiser_change_requests_org_idx (organiser_id, created_at), KEY organiser_change_requests_status_idx (status, created_at), CHECK (status IN (\'pending\',\'approved\',\'rejected\',\'withdrawn\')) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC',
        ],
    ],
    // Waitlist switch and pre-registration before sales open (lib/prereg.php).
    // Added columns and one new table; existing events keep their waitlist on.
    71 => [
        'ALTER TABLE events ADD COLUMN waitlist_enabled INTEGER NOT NULL DEFAULT 1',
        'ALTER TABLE events ADD COLUMN prereg_enabled INTEGER NOT NULL DEFAULT 0',
        'CREATE TABLE IF NOT EXISTS event_preregistrations ( id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES events(id), email TEXT NOT NULL, email_key TEXT NOT NULL, full_name TEXT NOT NULL, user_id TEXT, created_at TEXT NOT NULL, notified_at TEXT )',
        'CREATE UNIQUE INDEX IF NOT EXISTS event_prereg_one ON event_preregistrations (event_id, email_key)',
        'CREATE INDEX IF NOT EXISTS event_prereg_notify_idx ON event_preregistrations (event_id, notified_at)',
        'mysql' => [
            'ALTER TABLE events ADD COLUMN waitlist_enabled BIGINT NOT NULL DEFAULT 1',
            'ALTER TABLE events ADD COLUMN prereg_enabled BIGINT NOT NULL DEFAULT 0',
            'CREATE TABLE IF NOT EXISTS event_preregistrations ( id VARCHAR(191) NOT NULL, event_id VARCHAR(191) NOT NULL, email VARCHAR(191) NOT NULL, email_key VARCHAR(191) NOT NULL, full_name MEDIUMTEXT NOT NULL, user_id VARCHAR(191) NULL, created_at VARCHAR(40) NOT NULL, notified_at VARCHAR(40) NULL, PRIMARY KEY (id), UNIQUE KEY event_prereg_one (event_id, email_key), KEY event_prereg_notify_idx (event_id, notified_at) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin',
        ],
    ],
    // Google Maps (lib/maps.php, upgrade 70): where each event is, saved venues, and the
    // calls made to Google per day. Added columns only; nothing existing changes.
    70 => [
        "ALTER TABLE events ADD COLUMN location_mode TEXT NOT NULL DEFAULT 'venue'",
        'ALTER TABLE events ADD COLUMN lat REAL',
        'ALTER TABLE events ADD COLUMN lng REAL',
        'ALTER TABLE events ADD COLUMN place_id TEXT',
        'ALTER TABLE events ADD COLUMN location_info TEXT',
        'ALTER TABLE events ADD COLUMN secret_location TEXT',
        'ALTER TABLE events ADD COLUMN reveal_at TEXT',
        'CREATE INDEX IF NOT EXISTS events_location_idx ON events (location_mode, reveal_at)',
        'CREATE TABLE IF NOT EXISTS organiser_venues ( id TEXT PRIMARY KEY, organiser_id TEXT NOT NULL REFERENCES organisers(id), name TEXT NOT NULL, address TEXT, city TEXT NOT NULL, province TEXT, place_id TEXT, lat REAL, lng REAL, details_json TEXT, created_by TEXT REFERENCES users(id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL )',
        'CREATE INDEX IF NOT EXISTS organiser_venues_org_idx ON organiser_venues (organiser_id, name)',
        'CREATE TABLE IF NOT EXISTS maps_usage ( day TEXT NOT NULL, api TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0, cost_mc INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, api) )',
        'mysql' => [
            "ALTER TABLE events ADD COLUMN location_mode VARCHAR(16) NOT NULL DEFAULT 'venue'",
            'ALTER TABLE events ADD COLUMN lat DOUBLE NULL',
            'ALTER TABLE events ADD COLUMN lng DOUBLE NULL',
            'ALTER TABLE events ADD COLUMN place_id VARCHAR(300) NULL',
            'ALTER TABLE events ADD COLUMN location_info MEDIUMTEXT NULL',
            'ALTER TABLE events ADD COLUMN secret_location MEDIUMTEXT NULL',
            'ALTER TABLE events ADD COLUMN reveal_at VARCHAR(40) NULL',
            'CREATE INDEX events_location_idx ON events (location_mode, reveal_at)',
            'CREATE TABLE IF NOT EXISTS organiser_venues ( id VARCHAR(64) NOT NULL, organiser_id VARCHAR(64) NOT NULL, name VARCHAR(191) NOT NULL, address MEDIUMTEXT NULL, city VARCHAR(120) NOT NULL, province VARCHAR(40) NULL, place_id VARCHAR(300) NULL, lat DOUBLE NULL, lng DOUBLE NULL, details_json MEDIUMTEXT NULL, created_by VARCHAR(64) NULL, created_at VARCHAR(40) NOT NULL, updated_at VARCHAR(40) NOT NULL, PRIMARY KEY (id), KEY organiser_venues_org_idx (organiser_id, name) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC',
            'CREATE TABLE IF NOT EXISTS maps_usage ( day VARCHAR(10) NOT NULL, api VARCHAR(20) NOT NULL, calls BIGINT NOT NULL DEFAULT 0, errors BIGINT NOT NULL DEFAULT 0, cost_mc BIGINT NOT NULL DEFAULT 0, PRIMARY KEY (day, api) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC',
        ],
    ],
    // Proposals to companies (Admin portal, Proposals; lib/proposals.php).
    69 => [
        'CREATE TABLE IF NOT EXISTS proposals ( id TEXT PRIMARY KEY, ref TEXT NOT NULL UNIQUE, company TEXT NOT NULL, contact_name TEXT NOT NULL, email TEXT NOT NULL, segment TEXT NOT NULL, benefits_json TEXT NOT NULL, message TEXT, terms TEXT, status TEXT NOT NULL DEFAULT \'draft\' CHECK (status IN (\'draft\',\'sent\',\'viewed\',\'interested\',\'declined\',\'opted_out\',\'won\',\'closed\')), link_version INTEGER NOT NULL DEFAULT 1, send_count INTEGER NOT NULL DEFAULT 0, view_count INTEGER NOT NULL DEFAULT 0, response TEXT, response_note TEXT, responded_at TEXT, sent_by TEXT REFERENCES users(id), sent_at TEXT, first_viewed_at TEXT, last_viewed_at TEXT, created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL )',
        'CREATE INDEX IF NOT EXISTS proposals_status_idx ON proposals (status, updated_at)',
        'CREATE INDEX IF NOT EXISTS proposals_email_idx ON proposals (email)',
        'CREATE TABLE IF NOT EXISTS proposal_optouts ( email_hash TEXT PRIMARY KEY, proposal_id TEXT, created_at TEXT NOT NULL )',
        'mysql' => [
            'CREATE TABLE IF NOT EXISTS proposals ( id VARCHAR(191) NOT NULL, ref VARCHAR(191) NOT NULL, company MEDIUMTEXT NOT NULL, contact_name MEDIUMTEXT NOT NULL, email VARCHAR(191) NOT NULL, segment MEDIUMTEXT NOT NULL, benefits_json MEDIUMTEXT NOT NULL, message MEDIUMTEXT, terms MEDIUMTEXT, status VARCHAR(191) NOT NULL DEFAULT \'draft\', link_version BIGINT NOT NULL DEFAULT 1, send_count BIGINT NOT NULL DEFAULT 0, view_count BIGINT NOT NULL DEFAULT 0, response MEDIUMTEXT, response_note MEDIUMTEXT, responded_at MEDIUMTEXT, sent_by VARCHAR(191), sent_at MEDIUMTEXT, first_viewed_at MEDIUMTEXT, last_viewed_at MEDIUMTEXT, created_by VARCHAR(191) NOT NULL, created_at MEDIUMTEXT NOT NULL, updated_at VARCHAR(40) NOT NULL, PRIMARY KEY (id), UNIQUE KEY uq_proposals_24 (ref), KEY proposals_status_idx (status, updated_at), KEY proposals_email_idx (email), FOREIGN KEY (created_by) REFERENCES users (id), FOREIGN KEY (sent_by) REFERENCES users (id), CHECK (status IN (\'draft\',\'sent\',\'viewed\',\'interested\',\'declined\',\'opted_out\',\'won\',\'closed\')) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC',
            'CREATE TABLE IF NOT EXISTS proposal_optouts ( email_hash VARCHAR(191) NOT NULL, proposal_id MEDIUMTEXT, created_at MEDIUMTEXT NOT NULL, PRIMARY KEY (email_hash) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC',
        ],
    ],
    68 => [
        'CREATE TABLE IF NOT EXISTS copilot_conversations ( id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, context_json TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL )',
        'CREATE INDEX IF NOT EXISTS copilot_conversations_user_idx ON copilot_conversations (user_id, updated_at)',
        'CREATE TABLE IF NOT EXISTS copilot_messages ( id INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, data_json TEXT, request_id TEXT, model TEXT, tokens_in INTEGER NOT NULL DEFAULT 0, tokens_out INTEGER NOT NULL DEFAULT 0, cost_mc INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL )',
        'CREATE INDEX IF NOT EXISTS copilot_messages_conv_idx ON copilot_messages (conversation_id, id)',
        'CREATE TABLE IF NOT EXISTS copilot_actions ( id TEXT PRIMARY KEY, conversation_id TEXT, user_id TEXT NOT NULL, title TEXT NOT NULL, instruction TEXT, ops_json TEXT NOT NULL, fingerprints_json TEXT NOT NULL, preview_json TEXT NOT NULL, digest TEXT NOT NULL, high_impact INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, revert_of TEXT, reverted_by TEXT, result_json TEXT, error TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, decided_at TEXT, executed_at TEXT )',
        'CREATE INDEX IF NOT EXISTS copilot_actions_user_idx ON copilot_actions (user_id, created_at)',
        'CREATE INDEX IF NOT EXISTS copilot_actions_status_idx ON copilot_actions (status, expires_at)',
        'CREATE TABLE IF NOT EXISTS copilot_attachments ( id TEXT PRIMARY KEY, user_id TEXT NOT NULL, conversation_id TEXT, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, created_at TEXT NOT NULL )',
        'CREATE INDEX IF NOT EXISTS copilot_attachments_user_idx ON copilot_attachments (user_id, created_at)',
        'mysql' => [
            'CREATE TABLE IF NOT EXISTS copilot_conversations ( id VARCHAR(64) NOT NULL, user_id VARCHAR(64) NOT NULL, title MEDIUMTEXT NOT NULL, context_json MEDIUMTEXT NULL, created_at VARCHAR(40) NOT NULL, updated_at VARCHAR(40) NOT NULL, PRIMARY KEY (id), KEY copilot_conversations_user_idx (user_id, updated_at) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC',
            'CREATE TABLE IF NOT EXISTS copilot_messages ( id BIGINT NOT NULL AUTO_INCREMENT, conversation_id VARCHAR(64) NOT NULL, role VARCHAR(20) NOT NULL, text MEDIUMTEXT NOT NULL, data_json MEDIUMTEXT NULL, request_id VARCHAR(64) NULL, model VARCHAR(80) NULL, tokens_in BIGINT NOT NULL DEFAULT 0, tokens_out BIGINT NOT NULL DEFAULT 0, cost_mc BIGINT NOT NULL DEFAULT 0, created_at VARCHAR(40) NOT NULL, PRIMARY KEY (id), KEY copilot_messages_conv_idx (conversation_id, id) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC',
            'CREATE TABLE IF NOT EXISTS copilot_actions ( id VARCHAR(64) NOT NULL, conversation_id VARCHAR(64) NULL, user_id VARCHAR(64) NOT NULL, title MEDIUMTEXT NOT NULL, instruction MEDIUMTEXT NULL, ops_json MEDIUMTEXT NOT NULL, fingerprints_json MEDIUMTEXT NOT NULL, preview_json MEDIUMTEXT NOT NULL, digest VARCHAR(80) NOT NULL, high_impact BIGINT NOT NULL DEFAULT 0, status VARCHAR(20) NOT NULL, revert_of VARCHAR(64) NULL, reverted_by VARCHAR(64) NULL, result_json MEDIUMTEXT NULL, error MEDIUMTEXT NULL, created_at VARCHAR(40) NOT NULL, expires_at VARCHAR(40) NOT NULL, decided_at VARCHAR(40) NULL, executed_at VARCHAR(40) NULL, PRIMARY KEY (id), KEY copilot_actions_user_idx (user_id, created_at), KEY copilot_actions_status_idx (status, expires_at) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC',
            'CREATE TABLE IF NOT EXISTS copilot_attachments ( id VARCHAR(64) NOT NULL, user_id VARCHAR(64) NOT NULL, conversation_id VARCHAR(64) NULL, name MEDIUMTEXT NOT NULL, mime VARCHAR(120) NOT NULL, size BIGINT NOT NULL, created_at VARCHAR(40) NOT NULL, PRIMARY KEY (id), KEY copilot_attachments_user_idx (user_id, created_at) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC',
        ],
    ],
    // AI Chatbot protection: chat sessions, the AI budget, temporary blocks and the security log.
    67 => [
        'CREATE TABLE IF NOT EXISTS ai_sessions ( id TEXT PRIMARY KEY, chain TEXT NOT NULL, visitor TEXT NOT NULL, ip_hash TEXT NOT NULL, ua_hash TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 0, ip_pass INTEGER NOT NULL DEFAULT 0, needs_check INTEGER NOT NULL DEFAULT 0, strikes INTEGER NOT NULL DEFAULT 0, questions INTEGER NOT NULL DEFAULT 0, last_ask_ms INTEGER NOT NULL DEFAULT 0, busy_until_ms INTEGER NOT NULL DEFAULT 0, last_hash TEXT, repeats INTEGER NOT NULL DEFAULT 0, last_request TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL )',
        'CREATE INDEX IF NOT EXISTS ai_sessions_expires_idx ON ai_sessions (expires_at)',
        'CREATE TABLE IF NOT EXISTS ai_ledger ( period TEXT PRIMARY KEY, questions INTEGER NOT NULL DEFAULT 0, calls INTEGER NOT NULL DEFAULT 0, tokens_in INTEGER NOT NULL DEFAULT 0, tokens_out INTEGER NOT NULL DEFAULT 0, cost_mc INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL )',
        'CREATE TABLE IF NOT EXISTS ai_reservations ( id TEXT PRIMARY KEY, day TEXT NOT NULL, month TEXT NOT NULL, tokens INTEGER NOT NULL, cost_mc INTEGER NOT NULL, expires_at INTEGER NOT NULL )',
        'CREATE INDEX IF NOT EXISTS ai_reservations_day_idx ON ai_reservations (day, expires_at)',
        'CREATE INDEX IF NOT EXISTS ai_reservations_month_idx ON ai_reservations (month, expires_at)',
        'CREATE TABLE IF NOT EXISTS ai_blocks ( id TEXT PRIMARY KEY, key_hash TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN (\'ip\',\'visitor\')), label TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, lifted_at TEXT, lifted_by TEXT REFERENCES users(id) )',
        'CREATE INDEX IF NOT EXISTS ai_blocks_key_idx ON ai_blocks (key_hash, expires_at)',
        'CREATE TABLE IF NOT EXISTS ai_guard_stats ( day TEXT NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, kind) )',
        'CREATE TABLE IF NOT EXISTS ai_guard_log ( id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, network TEXT, session TEXT, detail TEXT )',
        'CREATE INDEX IF NOT EXISTS ai_guard_log_at_idx ON ai_guard_log (at)',
        'mysql' => [
            'CREATE TABLE IF NOT EXISTS ai_sessions ( id VARCHAR(191) NOT NULL, chain MEDIUMTEXT NOT NULL, visitor MEDIUMTEXT NOT NULL, ip_hash MEDIUMTEXT NOT NULL, ua_hash MEDIUMTEXT NOT NULL, verified BIGINT NOT NULL DEFAULT 0, ip_pass BIGINT NOT NULL DEFAULT 0, needs_check BIGINT NOT NULL DEFAULT 0, strikes BIGINT NOT NULL DEFAULT 0, questions BIGINT NOT NULL DEFAULT 0, last_ask_ms BIGINT NOT NULL DEFAULT 0, busy_until_ms BIGINT NOT NULL DEFAULT 0, last_hash MEDIUMTEXT, repeats BIGINT NOT NULL DEFAULT 0, last_request MEDIUMTEXT, created_at MEDIUMTEXT NOT NULL, expires_at VARCHAR(40) NOT NULL, PRIMARY KEY (id), KEY ai_sessions_expires_idx (expires_at) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC',
            'CREATE TABLE IF NOT EXISTS ai_ledger ( period VARCHAR(191) NOT NULL, questions BIGINT NOT NULL DEFAULT 0, calls BIGINT NOT NULL DEFAULT 0, tokens_in BIGINT NOT NULL DEFAULT 0, tokens_out BIGINT NOT NULL DEFAULT 0, cost_mc BIGINT NOT NULL DEFAULT 0, updated_at MEDIUMTEXT NOT NULL, PRIMARY KEY (period) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC',
            'CREATE TABLE IF NOT EXISTS ai_reservations ( id VARCHAR(191) NOT NULL, day VARCHAR(191) NOT NULL, month VARCHAR(191) NOT NULL, tokens BIGINT NOT NULL, cost_mc BIGINT NOT NULL, expires_at BIGINT NOT NULL, PRIMARY KEY (id), KEY ai_reservations_day_idx (day, expires_at), KEY ai_reservations_month_idx (month, expires_at) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC',
            'CREATE TABLE IF NOT EXISTS ai_blocks ( id VARCHAR(191) NOT NULL, key_hash VARCHAR(191) NOT NULL, kind MEDIUMTEXT NOT NULL, label MEDIUMTEXT NOT NULL, reason MEDIUMTEXT NOT NULL, created_at MEDIUMTEXT NOT NULL, expires_at VARCHAR(40) NOT NULL, lifted_at MEDIUMTEXT, lifted_by VARCHAR(191), PRIMARY KEY (id), FOREIGN KEY (lifted_by) REFERENCES users (id), CHECK (kind IN (\'ip\',\'visitor\')), KEY ai_blocks_key_idx (key_hash, expires_at) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC',
            'CREATE TABLE IF NOT EXISTS ai_guard_stats ( day VARCHAR(191) NOT NULL, kind VARCHAR(191) NOT NULL, n BIGINT NOT NULL DEFAULT 0, PRIMARY KEY (day, kind) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC',
            'CREATE TABLE IF NOT EXISTS ai_guard_log ( id BIGINT NOT NULL AUTO_INCREMENT, at VARCHAR(191) NOT NULL, kind MEDIUMTEXT NOT NULL, network MEDIUMTEXT, session MEDIUMTEXT, detail MEDIUMTEXT, PRIMARY KEY (id), KEY ai_guard_log_at_idx (at) ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC',
        ],
    ],
    // Order emails carry the tickets as a PDF, built when the email is sent.
    65 => [
        'ALTER TABLE message_outbox ADD COLUMN attach_order_id TEXT',
        'mysql' => ['ALTER TABLE message_outbox ADD COLUMN attach_order_id MEDIUMTEXT NULL'],
    ],
    // Poster changes on live events: straight away, listed for staff to check.
    64 => [
        "CREATE TABLE IF NOT EXISTS event_poster_changes (id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES events(id), organiser_id TEXT NOT NULL REFERENCES organisers(id), old_upload_id TEXT, new_upload_id TEXT NOT NULL, changed_by TEXT REFERENCES users(id), status TEXT NOT NULL DEFAULT 'new', reviewed_by TEXT REFERENCES users(id), reviewed_at TEXT, created_at TEXT NOT NULL)",
        'CREATE INDEX IF NOT EXISTS event_poster_changes_status_idx ON event_poster_changes (status, created_at)',
        'mysql' => [
            "CREATE TABLE IF NOT EXISTS event_poster_changes (id VARCHAR(64) NOT NULL PRIMARY KEY, event_id VARCHAR(64) NOT NULL, organiser_id VARCHAR(64) NOT NULL, old_upload_id VARCHAR(191) NULL, new_upload_id VARCHAR(191) NOT NULL, changed_by VARCHAR(64) NULL, status VARCHAR(16) NOT NULL DEFAULT 'new', reviewed_by VARCHAR(64) NULL, reviewed_at VARCHAR(40) NULL, created_at VARCHAR(40) NOT NULL, KEY event_poster_changes_status_idx (status, created_at), KEY event_poster_changes_event_idx (event_id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin",
        ],
    ],
    // Website visitors, counted on TicketRoom's own servers (lib/analytics.php).
    63 => [
        'CREATE TABLE IF NOT EXISTS page_views (id TEXT PRIMARY KEY, at TEXT NOT NULL, day TEXT NOT NULL, path TEXT NOT NULL, page TEXT NOT NULL, event_id TEXT REFERENCES events(id), visitor TEXT NOT NULL, source TEXT NOT NULL, campaign TEXT, device TEXT NOT NULL)',
        'CREATE INDEX IF NOT EXISTS page_views_day_idx ON page_views (day)',
        'CREATE INDEX IF NOT EXISTS page_views_event_idx ON page_views (event_id, day)',
        'CREATE INDEX IF NOT EXISTS page_views_at_idx ON page_views (at)',
        'mysql' => [
            'CREATE TABLE IF NOT EXISTS page_views (id VARCHAR(64) NOT NULL PRIMARY KEY, at VARCHAR(40) NOT NULL, day VARCHAR(10) NOT NULL, path VARCHAR(200) NOT NULL, page VARCHAR(16) NOT NULL, event_id VARCHAR(64) NULL, visitor VARCHAR(32) NOT NULL, source VARCHAR(80) NOT NULL, campaign VARCHAR(80) NULL, device VARCHAR(16) NOT NULL, KEY page_views_day_idx (day), KEY page_views_event_idx (event_id, day), KEY page_views_at_idx (at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin',
        ],
    ],
    // Linked devices: handhelds and phones at a gate or top-up desk.
    58 => [
        'ALTER TABLE users ADD COLUMN device_id TEXT',
        '@devices58',
        'mysql' => [
            'ALTER TABLE users ADD COLUMN device_id VARCHAR(191)',
            "CREATE TABLE IF NOT EXISTS event_devices (id VARCHAR(191) NOT NULL, event_id VARCHAR(191) NOT NULL, name MEDIUMTEXT NOT NULL, can_scan BIGINT NOT NULL DEFAULT 1, can_topup BIGINT NOT NULL DEFAULT 0, gate MEDIUMTEXT, reader_format VARCHAR(16) NOT NULL DEFAULT 'hex', reader_reverse BIGINT NOT NULL DEFAULT 0, user_id VARCHAR(191) NOT NULL, status VARCHAR(16) NOT NULL DEFAULT 'pending', pair_code_hash VARCHAR(191), pair_expires_at VARCHAR(40), paired_at VARCHAR(40), last_seen_at VARCHAR(40), user_agent MEDIUMTEXT, created_by VARCHAR(191), created_at VARCHAR(40) NOT NULL, updated_at VARCHAR(40) NOT NULL, PRIMARY KEY (id), KEY event_devices_event_idx (event_id, status), KEY event_devices_code_idx (pair_code_hash), FOREIGN KEY (event_id) REFERENCES events (id), FOREIGN KEY (user_id) REFERENCES users (id), FOREIGN KEY (created_by) REFERENCES users (id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC",
        ],
    ],
    // The venue map: blocks placed, turned and curved over a plan of the venue.
    57 => [
        '@venue57',
        'mysql' => [
            'CREATE TABLE IF NOT EXISTS seat_sections (id VARCHAR(191) NOT NULL, event_id VARCHAR(191) NOT NULL, name VARCHAR(191) NOT NULL, x DOUBLE, y DOUBLE, rotation DOUBLE NOT NULL DEFAULT 0, curve DOUBLE NOT NULL DEFAULT 0, updated_at VARCHAR(40) NOT NULL, PRIMARY KEY (id), UNIQUE KEY uq_seat_sections_event_name (event_id, name), FOREIGN KEY (event_id) REFERENCES events (id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC',
            'CREATE TABLE IF NOT EXISTS seat_layouts (event_id VARCHAR(191) NOT NULL, image_upload_id VARCHAR(191), image_width BIGINT NOT NULL DEFAULT 1000, image_height BIGINT NOT NULL DEFAULT 0, updated_at VARCHAR(40) NOT NULL, PRIMARY KEY (event_id), FOREIGN KEY (event_id) REFERENCES events (id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin ROW_FORMAT=DYNAMIC',
        ],
    ],
];
// Promote's tables and columns (version 13), each only if missing.
function tr_promote_tables(): void
{
    foreach (['tracking_links' => 'campaign_id', 'campaigns' => 'promotion_id'] as $t => $c) {
        if (!val("SELECT 1 FROM pragma_table_info('$t') WHERE name = ?", [$c])) db()->exec("ALTER TABLE $t ADD COLUMN $c TEXT");
    }
    foreach ([
        'CREATE TABLE IF NOT EXISTS event_promotions (id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE, event_id TEXT NOT NULL REFERENCES events(id), organiser_id TEXT NOT NULL REFERENCES organisers(id), status TEXT NOT NULL CHECK (status IN (\'pending_payment\',\'active\',\'ended\',\'refunded\',\'cancelled\')), price_cents INTEGER NOT NULL CHECK (price_cents > 0), paid_with TEXT CHECK (paid_with IN (\'card\',\'balance\')), test INTEGER NOT NULL DEFAULT 0, social_status TEXT CHECK (social_status IN (\'requested\',\'scheduled\',\'posted\')), social_request TEXT, social_notes TEXT, social_links TEXT, social_updated_at TEXT, refund_status TEXT CHECK (refund_status IN (\'processing\',\'manual_pending\',\'completed\',\'failed\')), refund_reference TEXT, refund_reason TEXT, refund_provider_reference TEXT, refund_failure TEXT, refunded_by TEXT REFERENCES users(id), refunded_at TEXT, created_by TEXT NOT NULL REFERENCES users(id), paid_at TEXT, ends_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)',
        'CREATE UNIQUE INDEX IF NOT EXISTS event_promotions_open_uq ON event_promotions (event_id) WHERE status IN (\'pending_payment\',\'active\')',
        'CREATE INDEX IF NOT EXISTS event_promotions_status_idx ON event_promotions (status, created_at)',
        'CREATE INDEX IF NOT EXISTS event_promotions_org_idx ON event_promotions (organiser_id, created_at)',
        'CREATE TABLE IF NOT EXISTS promotion_payments (id TEXT PRIMARY KEY, promotion_id TEXT NOT NULL REFERENCES event_promotions(id), provider TEXT NOT NULL, environment TEXT NOT NULL, provider_reference TEXT, amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), status TEXT NOT NULL CHECK (status IN (\'initiated\',\'pending\',\'confirmed\',\'failed\',\'cancelled\',\'refunded\')), refunded_cents INTEGER NOT NULL DEFAULT 0, failure_reason TEXT, created_by TEXT REFERENCES users(id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, confirmed_at TEXT)',
        'CREATE UNIQUE INDEX IF NOT EXISTS promotion_payments_ref_uq ON promotion_payments (provider, provider_reference)',
        'CREATE INDEX IF NOT EXISTS promotion_payments_promo_idx ON promotion_payments (promotion_id)',
        'CREATE INDEX IF NOT EXISTS campaigns_promotion_idx ON campaigns (promotion_id)',
        'CREATE INDEX IF NOT EXISTS tracking_links_campaign_idx ON tracking_links (campaign_id)',
    ] as $sql) db()->exec($sql);
}
// The verification tables, exactly as written at the end of schema.sql.
function tr_verification_tables(): void
{
    $sql = (string) file_get_contents(TR_APP . '/schema.sql');
    $at = strpos($sql, '-- Organiser verification (FICA / KYC).');
    if ($at === false) throw new RuntimeException('schema.sql has no verification tables');
    db()->exec(substr($sql, $at));
}
// A part of schema.sql between two marker lines, run as it is written there.
function tr_schema_section(string $from, string $to): void
{
    $sql = (string) file_get_contents(TR_APP . '/schema.sql');
    $a = strpos($sql, $from); $b = $a === false ? false : strpos($sql, $to, $a);
    if ($a === false || $b === false) throw new RuntimeException("schema.sql has no section $from");
    db()->exec(substr($sql, $a, $b - $a));
}
// SQLite cannot change a CHECK in place, so the message queue is rebuilt as
// schema.sql now has it (WhatsApp added to the channels), rows and indexes kept.
function tr_upgrade_outbox_channels(): void
{
    $sql = (string) file_get_contents(TR_APP . '/schema.sql');
    if (!preg_match('/CREATE TABLE message_outbox \(.*?\n\);/s', $sql, $m)) throw new RuntimeException('schema.sql has no message_outbox');
    $cols = array_column(rows("SELECT name FROM pragma_table_info('message_outbox')"), 'name');
    db()->exec(str_replace('CREATE TABLE message_outbox (', 'CREATE TABLE message_outbox_v56 (', $m[0]));
    $keep = array_values(array_intersect($cols, array_column(rows("SELECT name FROM pragma_table_info('message_outbox_v56')"), 'name')));
    $list = implode(', ', $keep);
    db()->exec("INSERT INTO message_outbox_v56 ($list) SELECT $list FROM message_outbox");
    db()->exec('DROP TABLE message_outbox');
    db()->exec('ALTER TABLE message_outbox_v56 RENAME TO message_outbox');
    preg_match_all('/^CREATE (?:UNIQUE )?INDEX [^;]* ON message_outbox \([^;]*;/m', $sql, $ix);
    foreach ($ix[0] as $stmt) db()->exec(preg_replace('/^CREATE (UNIQUE )?INDEX /', 'CREATE $1INDEX IF NOT EXISTS ', $stmt));
}
// The platform owner is the first administrator. Nobody else can change
// their roles, suspend them or reset their password.
function tr_mark_owner(): void
{
    if (val("SELECT value FROM meta WHERE key = 'owner_user_id'")) return;
    $id = val("SELECT u.id FROM users u JOIN platform_roles r ON r.user_id = u.id AND r.role = 'admin' ORDER BY u.created_at LIMIT 1");
    if ($id) q("INSERT INTO meta (key, value) VALUES ('owner_user_id', ?)", [$id]);
}
// Fills in the duplicate-check key for accounts made before it existed.
function tr_backfill_email_keys(): void
{
    foreach (rows('SELECT id, email FROM users WHERE email_key IS NULL') as $r) q('UPDATE users SET email_key = ? WHERE id = ?', [email_key($r['email']), $r['id']]);
}
// Gives every organiser and event without one its short ID.
function tr_backfill_refs(): void
{
    foreach (rows('SELECT id FROM organisers WHERE ref IS NULL') as $r) q('UPDATE organisers SET ref = ? WHERE id = ?', [new_ref('organisers'), $r['id']]);
    foreach (rows('SELECT id FROM events WHERE ref IS NULL') as $r) q('UPDATE events SET ref = ? WHERE id = ?', [new_ref('events'), $r['id']]);
}
// Upgrades are tracked one by one (meta "upgrades_done"), not just by the
// highest number, so an upgrade that arrives later with a lower number (work
// merged out of order) still runs exactly once. Adding a column that is
// already there is skipped, so every step is safe to repeat.
function tr_upgrade(): void
{
    $want = implode(',', array_keys(UPGRADES));
    $m = [];
    foreach (rows("SELECT key, value FROM meta WHERE key IN ('schema_version', 'upgrades_done')") as $r) $m[$r['key']] = (string) $r['value'];
    if (($m['upgrades_done'] ?? null) === $want) return;
    // One request upgrades while the others wait. A copy of the database is
    // made first (Admin portal, Backups), so a failed upgrade can be undone.
    $lock = fopen(data_dir() . '/.upgrade-lock', 'c');
    flock($lock, LOCK_EX);
    try {
        if ((string) val("SELECT value FROM meta WHERE key = 'upgrades_done'") === $want) return;
        // A copy before every upgrade. The mark only lives while an upgrade
        // keeps failing (every visit retries it), so then one copy an hour is
        // taken instead of one per visit; a finished upgrade removes it.
        $mark = data_dir() . '/.upgrade-backup';
        if (!is_file($mark) || filemtime($mark) < time() - 3600) {
            try { backup_take('before-upgrade'); @touch($mark); }
            catch (Throwable $e) { error_log('[ticketroom] backup before upgrade failed: ' . $e->getMessage()); }
        }
        // A failed upgrade leaves a plain note in the private data folder
        // (upgrade-error.txt), so the owner can see it in the hosting file
        // manager; the next successful upgrade removes it.
        $note = data_dir() . '/upgrade-error.txt';
        try { tr_upgrade_run($want); }
        catch (Throwable $e) {
            @file_put_contents($note, gmdate('Y-m-d H:i:s') . " UTC\nTicketRoom could not finish a database upgrade, so nothing was changed and the site answers with an error until it can.\n" . get_class($e) . ': ' . $e->getMessage() . "\n");
            throw $e;
        }
        if (is_file($note)) @unlink($note);
        if (is_file($mark)) @unlink($mark);
    } finally {
        flock($lock, LOCK_UN);
        fclose($lock);
    }
}
function tr_upgrade_run(string $want): void
{
    tx(function () use ($want) {
        $have = (int) (val("SELECT value FROM meta WHERE key = 'schema_version'") ?? 1);
        $doneRaw = val("SELECT value FROM meta WHERE key = 'upgrades_done'");
        // First run with this tracking: everything up to the stored version is done.
        $done = $doneRaw === null ? array_values(array_filter(array_keys(UPGRADES), fn($v) => $v <= $have)) : array_map('intval', array_filter(explode(',', (string) $doneRaw), 'strlen'));
        // Lowest number first, whatever order they are written in above: a
        // later upgrade can need an earlier one (87 adds a column to the
        // table 86 creates), and a site can be several upgrades behind.
        $all = UPGRADES;
        ksort($all, SORT_NUMERIC);
        foreach ($all as $v => $steps) {
            if (in_array($v, $done, true)) continue;
            // MySQL: schema.mysql.sql already holds every upgrade up to
            // MYSQL_SCHEMA_BASE. Later upgrades give their MySQL statements as
            // ['mysql' => [...]] next to the SQLite ones.
            if (db_is_mysql()) {
                if ($v > MYSQL_SCHEMA_BASE) foreach ((array) ($steps['mysql'] ?? []) as $sql) db()->exec($sql);
                $done[] = $v;
                $have = max($have, $v);
                continue;
            }
            foreach ($steps as $k => $sql) {
                if ($k === 'mysql') continue;
                try {
                    match ($sql) { '@addonkinds' => tr_addon_kinds(), '@refs' => tr_backfill_refs(), '@emailkeys' => tr_backfill_email_keys(), '@owner' => tr_mark_owner(), '@verification' => tr_verification_tables(), '@cashless' => tr_upgrade_cashless(), '@promote' => tr_promote_tables(), '@cashdesk' => tr_upgrade_cashdesk(), '@exchange' => tr_upgrade_exchange(), '@ops' => tr_upgrade_ops(), '@outbox56' => tr_upgrade_outbox_channels(), '@extras56' => tr_schema_section('-- Add-ons and reserved seats (upgrade 56).', '-- End of upgrade 56 tables.'), '@venue57' => tr_schema_section('-- The venue map (upgrade 57)', '-- End of upgrade 57 tables.'), '@devices58' => tr_schema_section('-- Linked devices (upgrade 58)', '-- End of upgrade 58 tables.'), default => db()->exec($sql) };
                } catch (PDOException $e) {
                    if (!str_contains($e->getMessage(), 'duplicate column name')) throw $e;
                }
            }
            $done[] = $v;
            $have = max($have, $v);
        }
        sort($done);
        q("INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [(string) max($have, SCHEMA_VERSION)]);
        q("INSERT INTO meta (key, value) VALUES ('upgrades_done', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [$want]);
    });
}

function tr_error_response(Throwable $e): Response
{
    if ($e instanceof TrHalt) return json_out(['error' => ['code' => 'site_stopped', 'message' => 'TicketRoom is paused while we check something on the server. Please try again a little later.']], 503);
    if ($e instanceof AppError) return json_out(['error' => ['code' => $e->errCode, 'message' => $e->getMessage(), 'details' => $e->details]], $e->status);
    if ($e instanceof PDOException) {
        $m = $e->getMessage();
        if (str_contains($m, 'UNIQUE')) return json_out(['error' => ['code' => 'duplicate', 'message' => 'That already exists.']], 409);
        if (str_contains($m, 'free event must cost R0')) return json_out(['error' => ['code' => 'free_event', 'message' => 'This is a free event, so every ticket type costs R0.']], 409);
        if (str_contains($m, 'CHECK') || str_contains($m, 'FOREIGN KEY') || str_contains($m, 'append-only')) return json_out(['error' => ['code' => 'constraint', 'message' => 'That change is not allowed in the current state.']], 409);
        if (str_contains($m, 'database is locked')) return json_out(['error' => ['code' => 'busy', 'message' => 'The server is busy. Please try again.']], 503);
    }
    $rid = bin2hex(random_bytes(6));
    error_log("[ticketroom] $rid " . get_class($e) . ': ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
    return json_out(['error' => ['code' => 'server_error', 'message' => 'Something went wrong on our side.', 'requestId' => $rid]], 500);
}

// While maintenance mode is on, visitors get the maintenance notice: pages
// through index.php (see maintenance_flag_sync) and API calls return 503 except
// site health/config, staff/admin, and the reference-tracked contact routes.
// Preserve the complete staff path so they can sign in with email OTP, inspect
// the admin portal, and turn maintenance off. Customer sign-in still rejects
// non-staff accounts in auth.php; these exemptions do not grant permissions.
// The gate keeps going too: an organiser's scanners, the top-up desk and the
// vendor tills keep working, so an update never stops an event that is on.
const MAINT_EXEMPT = '#^/api/(?:health|config|auth/(?:login|logout|me|password/reset|staff-code/verify)|admin(?:/.*)?|webhooks(?:/.*)?|site/(?:contact|callback)|staff/.+|cashdesk/.+|pos/.+)$#';

// ---------------------------------------------------------------- jobs
// Shared hosting has no always-on worker: due jobs run right after a response
// has been sent (and from cron.php if a cron job is set up). A row lock in
// job_runs makes sure each job runs once per interval across all workers.
function jobs(): array
{
    return [
        ['expire-orders', 60, fn() => expire_due_orders()],
        // Gift cards due to be emailed today, and cards past their end date.
        ['gift-cards', 600, fn() => gift_due()],
        // Ticket sales (specials) that have reached their end time go back to the usual price.
        ['end-ticket-sales', 60, fn() => tt_end_sales()],
        ['event-reminders', 600, fn() => send_reminders()], ['venue-reveals', 600, fn() => maps_send_reveals()], ['prereg-on-sale', 300, fn() => prereg_send_on_sale()], ['wrapped-email', 300, fn() => wrapped_send_batch()],
        ['scanner-guides', 3600, fn() => send_scanner_guides()],
        // Every 5 days while an event sells: tickets sold and left, and how to sell faster.
        ['sales-updates', 3600, fn() => send_sales_updates()],
        ['abandoned-checkouts', 900, fn() => send_abandoned()],
        ['complete-events', 900, fn() => q("UPDATE events SET status = 'completed', updated_at = ? WHERE status = 'published' AND ends_at < ?", [now_iso(), iso_in(-2 * 86400)])],
        // Unused cashless balances go up for refund a couple of days after the event.
        ['cashless-leftover-refunds', 3600, fn() => cashless_auto_refunds()],
        // One email after a cashless event to everyone with money left: cash it out in one tap.
        ['cashout-reminders', 1800, fn() => cashout_reminders()],
        // Waitlist offers that ran out go to the next person; resale listings close at the doors.
        ['exchange', 60, fn() => exchange_housekeeping()],
        ['expire-transfers', 900, fn() => q("UPDATE ticket_transfers SET status = 'expired' WHERE status = 'pending' AND expires_at < ?", [now_iso()])],
        ['retention', 21600, function () {
            q('DELETE FROM sessions WHERE expires_at < ? OR revoked_at < ?', [iso_in(-30 * 86400), iso_in(-30 * 86400)]);
            q('DELETE FROM password_resets WHERE created_at < ?', [iso_in(-7 * 86400)]);
            entry_details_prune();
            q('DELETE FROM rate_limits WHERE reset_at < ?', [time() - 3600]);
            // Chat questions and answers are kept as long as AI Chatbot says (90 days unless changed).
            q('DELETE FROM chat_messages WHERE created_at < ?', [iso_in(-max(7, (int) (setting('ai')['retentionDays'] ?? 90)) * 86400)]);
            outbox_redact();
            limit_light_prune();
            an_prune();
            aig_prune();
            cop_prune();
            tr_cache_prune();
        }],
        // A copy of the database every day, the newest 14 kept (Admin portal, Backups).
        ['backup', 86400, fn() => backup_take('daily')],
        // Birthday wishes to customers who added their birthday, while switched on (Admin portal, Calendar).
        ['birthday-wishes', 1800, fn() => cal_birthday_wishes()],
        // Big sites: the admin Overview's kept copy (routes/admin.php). Command line only.
        ['move-alerts', 300, fn() => function_exists('move_send_alerts') ? move_send_alerts() : 0],
        ['overview-copies', 300, fn() => function_exists('adm_overview_copies') ? adm_overview_copies() : 0, 'cli'],
        // Images that ended up on nothing (uploaded but never saved to an event).
        ['upload-cleanup', 21600, fn() => uploads_cleanup()],
        // One email to the owner when email or the background jobs get stuck.
        ['ops-alerts', 900, fn() => ops_alert_check()],
        // Autopilot (lib/autopilot.php): routine admin decisions by rule, no AI. Admin portal, Autopilot.
        ['autopilot', 600, fn() => autopilot_run()],
        // Organiser campaigns booked for later go out when their time comes.
        // Verification documents past their keeping time are deleted (POPIA).
        ['verification-retention', 21600, fn() => kyc_retention()],
        // VerifyNow checks on organisers: queued by requests, run here (retries, Retry-After, bank job polling).
        ['verification-checks', 5, fn() => kyc_vn_work()],
        // Promote packages end with their event; unpaid ones lapse after a day.
        ['end-promotions', 300, fn() => promo_expire()],
        // Test events (Admin portal, Test event) are deleted 7 days after they end.
        ['test-events', 3600, fn() => test_events_cleanup()],
        // Wallet passes of tickets that were transferred, resold, reissued or refunded are voided.
        ['wallet-updates', 60, fn() => wallet_sync()],
        ['scheduled-campaigns', 60, fn() => function_exists('org_due_scheduled_campaigns') ? org_due_scheduled_campaigns() : 0],
        ['deliver-outbox', 0, function () { $end = microtime(true) + 8; while (microtime(true) < $end && outbox_deliver(25) === 25); }],
    ];
}
function run_due_jobs(bool $force = false, bool $cron = false): array
{
    if ($cron) q("INSERT INTO meta (key, value) VALUES ('cron_last_run', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [(string) time()]);
    $ran = [];
    $last = [];
    foreach (rows('SELECT name, last_run FROM job_runs') as $r) $last[$r['name']] = (int) $r['last_run'];
    foreach (jobs() as $job) {
        [$name, $every, $fn] = $job;
        // Long jobs ('cli') run only from cron.php, never after a web request.
        if (($job[3] ?? '') === 'cli' && PHP_SAPI !== 'cli') continue;
        $now = time();
        // Email goes out within ~2 seconds of being queued, but only one worker
        // at a time sends it, so a booking rush is not slowed down by email.
        $every = $name === 'deliver-outbox' ? (empty($GLOBALS['TR_OUTBOX_DIRTY']) ? 30 : 2) : max($every, 5);
        if (!$force) {
            if (($last[$name] ?? 0) > $now - $every) continue;
            $claim = function () use ($name, $every, $now) {
                q('INSERT OR IGNORE INTO job_runs (name, last_run) VALUES (?, 0)', [$name]);
                return affected('UPDATE job_runs SET last_run = ? WHERE name = ? AND last_run <= ?', [$now, $name, $now - $every]);
            };
            // MySQL: the UPDATE alone is the claim (atomic), no write lock needed.
            $claimed = db_is_mysql() ? $claim() : tx($claim);
            if (!$claimed) continue;
        }
        try { $fn(); $ran[] = $name; } catch (Throwable $e) { error_log("[ticketroom] job $name: " . $e->getMessage()); }
    }
    return $ran;
}

// ---------------------------------------------------------------- main
function tr_handle(): void
{
    $requestUri = (string) ($_SERVER['REQUEST_URI'] ?? '/');
    if (str_contains($requestUri, "\r") || str_contains($requestUri, "\n")) { http_response_code(400); return; }
    $path = '/' . ltrim((string) parse_url($requestUri, PHP_URL_PATH), '/');
    $path = rawurldecode($path);
    $method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
    // api/index.php can be reached directly even when a host ignores the root
    // rewrite file, so enforce HTTPS here too. Use configured canonical URL,
    // never the request Host header.
    if (!is_https()) {
        $defaults = require TR_APP . '/config.php';
        if (($defaults['security']['enforceHttps'] ?? true) === true) {
            $base = rtrim((string) ($defaults['baseUrl'] ?? 'https://ticketroom.co.za'), '/');
            $rawPath = (string) (parse_url($requestUri, PHP_URL_PATH) ?: '/');
            $rawQuery = parse_url($requestUri, PHP_URL_QUERY);
            header('Location: ' . $base . $rawPath . ($rawQuery !== null ? '?' . $rawQuery : ''), true, 308);
            return;
        }
    }
    send_security_headers();

    try {
        tr_load();
        load_session();
    } catch (Throwable $e) {
        emit(tr_error_response($e));
        return;
    }

    // Uploaded images.
    if (preg_match('#^/media/([0-9a-f-]{36})$#', $path, $m)) {
        $up = row('SELECT mime_type FROM uploads WHERE id = ?', [$m[1]]);
        $file = data_dir() . '/uploads/' . $m[1];
        if (!$up || !is_file($file)) { http_response_code(404); return; }
        header('Content-Type: ' . $up['mime_type']);
        header('Cache-Control: public, max-age=86400');
        header("Content-Security-Policy: default-src 'none'");
        readfile($file);
        return;
    }
    if (!str_starts_with($path, '/api/')) { emit(json_out(['error' => ['code' => 'not_found', 'message' => 'Not found.']], 404)); return; }

    $s = settings_all();
    // Keep the web server's switch in step with the setting (after an upload, for example).
    if ($s['maintenance']['enabled'] !== is_file(maintenance_flag_file())) maintenance_flag_sync((bool) $s['maintenance']['enabled']);
    $siteRead = $method === 'GET' && $path === '/api/site';
    if ($s['maintenance']['enabled'] && !$siteRead && !preg_match(MAINT_EXEMPT, $path) && !(user() && user()['platformRoles'])) {
        emit(json_out(['error' => ['code' => 'maintenance', 'message' => $s['maintenance']['message']]], 503));
        return;
    }

    header('Cache-Control: no-store');
    try {
        $raw = '';
        // Image and document uploads are read by their own routes, not here.
        $isUpload = str_ends_with($path, '/uploads') || preg_match(KYC_UPLOAD_RE, $path) || $path === COP_UPLOAD_PATH;
        if (!$isUpload && in_array($method, ['POST', 'PUT', 'PATCH', 'DELETE'], true)) {
            $raw = (string) file_get_contents('php://input', false, null, 0, 102401);
            if (strlen($raw) > 102400) throw new AppError(413, 'too_large', 'That request is too large.');
        }
        // Payment providers post their notifications as JSON (Yoco) or a form
        // (PayFast), with no session: they are checked by signature instead.
        // Apple Wallet's pass web service is checked by each pass's own token.
        $isHook = str_starts_with($path, '/api/webhooks/') || str_starts_with($path, '/api/passkit/');
        if (!$isHook) csrf_check($method, $path);
        $body = [];
        if ($raw !== '' && !$isHook) {
            $body = json_decode($raw, true);
            if (!is_array($body)) throw new AppError(400, 'bad_json', 'Malformed JSON.');
        }
        $GLOBALS['TR_REQ'] = ['method' => $method, 'path' => $path, 'body' => $body, 'raw' => $raw];
        tr_load_routes();
        device_guard($method, $path);
        staff_two_step_guard($method, $path);
        // The customer portal's API is for customer accounts. Organisers and
        // staff have their own portals (liking an event is open to anyone signed in).
        if (str_starts_with($path, '/api/me/') && $path !== '/api/me/likes' && user() && account_type(user()) !== 'customer') {
            throw forbidden('This is for customer accounts. Sign in on your own portal.');
        }
        $res = dispatch($method, $path);
    } catch (Throwable $e) {
        $res = tr_error_response($e);
    }
    // Respond first, then do background work (sending email, expiring holds).
    // PHP-FPM and LiteSpeed can end the response early; elsewhere (mod_php,
    // CGI) the reply is sent whole with its length and the connection closed,
    // so the visitor never waits for email to go out.
    $early = function_exists('fastcgi_finish_request') || function_exists('litespeed_finish_request');
    if ($res->stream !== null) {
        // A streamed answer (the assistant): each piece goes out as it is made.
        // It runs to the end even if the visitor leaves, so every answer is
        // recorded and counted against the AI limits.
        ignore_user_abort(true);
        while (ob_get_level() > 0) ob_end_clean();
        if (function_exists('apache_setenv')) @apache_setenv('no-gzip', '1');
        @ini_set('zlib.output_compression', '0');
        http_response_code($res->status);
        foreach ($res->headers as $k => $v) header("$k: $v");
        try { ($res->stream)(); } catch (Throwable $e) { error_log('[ticketroom] stream: ' . $e->getMessage()); }
        flush();
        try { run_due_jobs(); } catch (Throwable $e) { error_log('[ticketroom] jobs: ' . $e->getMessage()); }
        return;
    }
    if ($res->file !== null) {
        // A download goes straight out, never through the memory buffer below.
        while (ob_get_level() > 0) ob_end_clean();
        emit($res);
        flush();
        try { run_due_jobs(); } catch (Throwable $e) { error_log('[ticketroom] jobs: ' . $e->getMessage()); }
        return;
    }
    if (!$early) {
        ignore_user_abort(true);
        while (ob_get_level() > 0) ob_end_clean();
        ob_start();
    }
    emit($res);
    if (function_exists('fastcgi_finish_request')) fastcgi_finish_request();
    elseif (function_exists('litespeed_finish_request')) litespeed_finish_request();
    elseif (!headers_sent()) {
        if (function_exists('apache_setenv')) @apache_setenv('no-gzip', '1');
        header('Content-Length: ' . ob_get_length());
        header('Connection: close');
        ob_end_flush();
        flush();
    } else {
        ob_end_flush();
        flush();
    }
    try { run_due_jobs(); } catch (Throwable $e) { error_log('[ticketroom] jobs: ' . $e->getMessage()); }
}
