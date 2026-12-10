<?php
// AI gateway (Admin portal, AI providers): one way from TicketRoom's AI features
// to Google Gemini, OpenAI or Anthropic Claude.
//
//   feature (AI Copilot, website chat) -> router -> provider adapter -> HTTPS
//
// Off by default. While it is off, or off for a feature, that feature works
// exactly as before (Gemini, lib/ai.php and lib/copilot.php). OpenAI and Claude
// start switched off, and cannot be switched on until their connection and
// function tests pass with the saved key and model, their prices are entered
// and their spending limits are set.
//
// Rules this file keeps:
// - API keys are stored encrypted under Integrations, one per environment
//   (development, staging, production), and only ever sent from this server to
//   the provider: never to a browser, a log or a conversation.
// - The conversation belongs to TicketRoom: each provider gets the same plain
//   history. A provider's own reasoning, thinking or function-call state stays
//   inside the one answer it was made for, and is never handed to another
//   provider: an answer moved to the backup starts again from TicketRoom's
//   history.
// - An answer moves to the backup only before any of its text was shown, only
//   when no function that changes something (propose_*) has run, so nothing is
//   done twice, and only to a provider approved for personal information
//   (POPIA): the conversation can carry it. A refusal never moves.
// - Every request reserves room in three budgets first (the feature's own, the
//   provider's and the gateway's), and is charged what the provider says it
//   used. Prices are the admin's, in US cents per million tokens.
// - Every decision is logged with its reason (logs/ai-gateway.log): times,
//   providers, models, notes and token counts, never questions, answers or keys.
declare(strict_types=1);

const AIGW_PROVIDERS = ['gemini' => 'Google Gemini', 'openai' => 'OpenAI', 'anthropic' => 'Anthropic Claude'];
const AIGW_FUNCTIONS = ['copilot' => 'AI Copilot (admin portal)', 'chat' => 'Website chat'];
const AIGW_MODES = ['manual' => 'Manual: only the main provider answers',
    'fallback' => 'Automatic fallback: the backup answers when the main provider fails',
    'smart' => 'Smart: the backup goes first while the main provider is failing or nearly out of budget'];
const AIGW_ENVS = ['development', 'staging', 'production'];
const AIGW_BASE = ['openai' => 'https://api.openai.com/v1', 'anthropic' => 'https://api.anthropic.com/v1'];
const AIGW_ANTHROPIC_VERSION = '2026-10-21';
// Anthropic's list prices, US cents per million tokens (input, output), from its
// price list (November 2026). Fill-ins only: the admin can change them, and any
// other model needs its prices typed in before it can be switched on.
const AIGW_KNOWN_PRICES = ['claude-opus-5-5' => [400, 2000], 'claude-sonnet-5-5' => [200, 1000], 'claude-haiku-5-5' => [10, 50], 'claude-fable-5-2' => [800, 4000]];
// Claude models that take Anthropic's own fallback model after a refusal (same provider, same request).
const AIGW_ANTHROPIC_FALLBACK = ['claude-fable-5-2', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5'];
// Failures after which an answer may move to the backup provider.
const AIGW_MOVE_NOTES = ['quota', 'unavailable', 'timeout', 'dns', 'connect', 'tls', 'network', 'ssl', 'model', 'key', 'no_key', 'error', 'empty', 'stopped', 'disabled', 'not_ready', 'breaker'];
// Failures that count towards opening a provider's circuit breaker.
const AIGW_BREAKER_NOTES = ['quota', 'unavailable', 'timeout', 'dns', 'connect', 'tls', 'network', 'ssl', 'key'];
const AIGW_TEST_DAYS = 30;
const AIGW_EFFORTS = ['', 'low', 'medium', 'high'];

function aigw_provider_defaults(string $p): array
{
    return ['enabled' => $p === 'gemini', 'stopped' => false, 'stoppedAt' => null, 'stoppedBy' => null,
        // Empty: Gemini uses the AI Chatbot's model; OpenAI has no default (choose one from Discover models).
        'model' => $p === 'anthropic' ? 'claude-opus-5-5' : '',
        'inputCentsPerMillion' => 0, 'outputCentsPerMillion' => 0,
        'dailyRandCents' => $p === 'gemini' ? 5000 : 0, 'monthlyRandCents' => $p === 'gemini' ? 50000 : 0,
        'personalData' => false, 'effort' => $p === 'anthropic' ? 'medium' : '', 'refusalFallback' => true,
        'tests' => ['connection' => null, 'function' => null], 'catalog' => null];
}
function aigw_defaults(): array
{
    $providers = [];
    foreach (AIGW_PROVIDERS as $p => $_) $providers[$p] = aigw_provider_defaults($p);
    return ['enabled' => false, 'dailyRandCents' => 5000, 'monthlyRandCents' => 50000, 'breakerFailures' => 3, 'breakerCooldownSeconds' => 120, 'retries' => 1, 'smartBudgetPercent' => 20,
        'providers' => $providers,
        'routes' => ['copilot' => ['enabled' => false, 'mode' => 'manual', 'primary' => 'gemini', 'secondary' => '', 'maxSeconds' => 60, 'maxOutputTokens' => 4096],
            'chat' => ['enabled' => false, 'mode' => 'manual', 'primary' => 'gemini', 'secondary' => '', 'maxSeconds' => 20, 'maxOutputTokens' => 1500]]];
}
function aigw_settings(): array
{
    $s = setting('aigw');
    $d = aigw_defaults();
    foreach (AIGW_PROVIDERS as $p => $_) $s['providers'][$p] = array_merge($d['providers'][$p], is_array($s['providers'][$p] ?? null) ? $s['providers'][$p] : []);
    foreach (AIGW_FUNCTIONS as $f => $_) $s['routes'][$f] = array_merge($d['routes'][$f], is_array($s['routes'][$f] ?? null) ? $s['routes'][$f] : []);
    return $s;
}
function aigw_save(array $next, ?string $by): array
{
    q('INSERT INTO site_settings (key, value, updated_by, updated_at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at',
        ['aigw', json_encode($next, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), $by, now_iso()]);
    settings_all(true);
    return aigw_settings();
}
function aigw_provider_save(string $p, array $patch, ?string $by): array
{
    $s = aigw_settings();
    $s['providers'][$p] = array_merge($s['providers'][$p], $patch);
    return aigw_save($s, $by);
}
// Is the gateway on for this feature? Off means the feature's own Gemini path.
function aigw_active(string $fn): bool
{
    try { $s = aigw_settings(); } catch (Throwable) { return false; }
    return !empty($s['enabled']) && !empty($s['routes'][$fn]['enabled']);
}
// The gateway answers this feature and its main provider has passed every check:
// enough to switch the feature on without the Gemini-only test.
function aigw_route_ready(string $fn): bool
{
    if (!aigw_active($fn)) return false;
    $s = aigw_settings();
    return aigw_unusable((string) $s['routes'][$fn]['primary'], $s) === null;
}

// ---- keys, models, prices -----------------------------------------------------
// This server's environment (config.php 'environment'), which picks the key.
function aigw_env(): string { $e = strtolower((string) cfg('environment', 'production')); return in_array($e, AIGW_ENVS, true) ? $e : 'production'; }
function aigw_key_field(?string $env = null): string { return 'apiKey' . ucfirst($env ?? aigw_env()); }
function aigw_key(string $p): string { return $p === 'gemini' ? ai_key() : trim((string) cfg("$p." . aigw_key_field(), '')); }
function aigw_key_fp(string $p): string { $k = aigw_key($p); return $k === '' ? '' : substr(hash('sha256', "tr-$p|" . $k), 0, 16); }
function aigw_base(string $p): string { return $p === 'gemini' ? ai_base() : rtrim((string) (cfg("$p.baseUrl") ?: AIGW_BASE[$p]), '/'); } // baseUrl: config.php only (tests)
function aigw_model(string $p, ?array $s = null): string
{
    $s ??= aigw_settings();
    $m = trim((string) ($s['providers'][$p]['model'] ?? ''));
    if ($p === 'gemini' && $m === '') return ai_model();
    return preg_match('/^[A-Za-z0-9][A-Za-z0-9._:-]{1,100}$/', $m) ? $m : '';
}
// US cents per million tokens [input, output]; [0, 0] when not known.
function aigw_price(string $p, string $model, ?array $s = null): array
{
    $s ??= aigw_settings();
    $c = $s['providers'][$p];
    if ((int) $c['inputCentsPerMillion'] > 0 && (int) $c['outputCentsPerMillion'] > 0) return [(int) $c['inputCentsPerMillion'], (int) $c['outputCentsPerMillion']];
    if ($p === 'gemini') { $ai = ai_settings(); $g = AI_MODEL_PRICES[$model] ?? null; return $g ? [$g['in'], $g['out']] : [(int) $ai['inputCentsPerMillion'], (int) $ai['outputCentsPerMillion']]; }
    return AIGW_KNOWN_PRICES[$model] ?? [0, 0];
}
// Thousandths of a rand cent, like the rest of the AI budgets.
function aigw_cost_mc(string $p, string $model, int $in, int $out, ?array $s = null): int
{
    [$pi, $po] = aigw_price($p, $model, $s);
    return (int) ceil(($in * $pi + $out * $po) * (int) ai_settings()['randPerDollarCents'] / 100000);
}
// For lib/copilot.php: what a non-Gemini model costs, so the Copilot's own budget is right.
function aigw_model_price(string $model): ?array
{
    try { $s = aigw_settings(); } catch (Throwable) { return null; }
    foreach (['openai', 'anthropic'] as $p) if (aigw_model($p, $s) === $model) { [$i, $o] = aigw_price($p, $model, $s); if ($i > 0) return ['in' => $i, 'out' => $o]; }
    return isset(AIGW_KNOWN_PRICES[$model]) ? ['in' => AIGW_KNOWN_PRICES[$model][0], 'out' => AIGW_KNOWN_PRICES[$model][1]] : null;
}
// Never a key, in any form.
function aigw_scrub(string $t, int $max = 400): string
{
    foreach (['openai', 'anthropic'] as $p) foreach (AIGW_ENVS as $e) { $k = trim((string) cfg("$p." . aigw_key_field($e), '')); if (strlen($k) >= 4) $t = str_replace($k, '••••', $t); }
    $t = (string) preg_replace(['/sk-ant-[A-Za-z0-9_\-]{8,}/', '/sk-[A-Za-z0-9_\-]{16,}/', '/(Bearer\s+)[^\s"]+/i'], ['••••', '••••', '$1••••'], $t);
    return ai_scrub($t, $max);
}

// ---- readiness ------------------------------------------------------------------
function aigw_test_ok(string $p, string $kind, ?array $s = null): bool
{
    $s ??= aigw_settings();
    $t = $s['providers'][$p]['tests'][$kind] ?? null;
    return is_array($t) && !empty($t['ok']) && ($t['keyFp'] ?? '') !== '' && ($t['keyFp'] ?? '') === aigw_key_fp($p) && ($t['model'] ?? '') === aigw_model($p, $s)
        && ($t['env'] ?? '') === aigw_env() && to_unix((string) ($t['at'] ?? '')) > time() - AIGW_TEST_DAYS * 86400;
}
// What must be true before a provider may answer. Gemini also counts the AI
// Chatbot's passed checks and the Copilot's passed test, which use the same key.
function aigw_readiness(string $p, ?array $s = null): array
{
    $s ??= aigw_settings();
    $c = $s['providers'][$p];
    $n = AIGW_PROVIDERS[$p];
    $model = aigw_model($p, $s);
    [$pi, $po] = $model !== '' ? aigw_price($p, $model, $s) : [0, 0];
    $chatbot = $p === 'gemini' && ai_check_passed();
    $copilot = $p === 'gemini' && $model === cop_model() && cop_test_passed();
    $conn = aigw_test_ok($p, 'connection', $s) || $chatbot || $copilot;
    $func = aigw_test_ok($p, 'function', $s) || $chatbot;
    return [
        ['check' => 'key', 'ok' => aigw_key($p) !== '', 'detail' => aigw_key($p) !== '' ? 'API key saved for this server (' . aigw_env() . ')' : "Save the $n API key for " . aigw_env() . ' under Integrations'],
        ['check' => 'model', 'ok' => $model !== '', 'detail' => $model !== '' ? "Model $model" : 'Choose a model (Discover models lists what the key can use)'],
        $conn ? ['check' => 'connection', 'ok' => true, 'detail' => 'Connection test passed with this key and model' . ($chatbot || $copilot ? ' (the ' . ($chatbot ? 'AI Chatbot' : 'AI Copilot') . "'s own Gemini test)" : ' within the last ' . AIGW_TEST_DAYS . ' days')]
            : ['check' => 'connection', 'ok' => false, 'detail' => 'Run Test connection with the saved key and this model'],
        $func ? ['check' => 'function', 'ok' => true, 'detail' => 'Function test passed: the model called TicketRoom functions and used their answers']
            : ['check' => 'function', 'ok' => false, 'detail' => 'Run Test functions: the model must call TicketRoom functions and use their answers'],
        ['check' => 'prices', 'ok' => $pi > 0 && $po > 0, 'detail' => $pi > 0 && $po > 0 ? 'Prices: ' . number_format($pi / 100, 2) . ' / ' . number_format($po / 100, 2) . ' US dollars per million tokens in / out' : 'Enter the model\'s prices (US dollars per million tokens)'],
        ['check' => 'budget', 'ok' => (int) $c['dailyRandCents'] > 0 && (int) $c['monthlyRandCents'] > 0, 'detail' => (int) $c['dailyRandCents'] > 0 && (int) $c['monthlyRandCents'] > 0 ? 'Daily and monthly spending caps set' : 'Set a daily and a monthly spending cap'],
    ];
}
function aigw_ready(string $p, ?array $s = null): bool { foreach (aigw_readiness($p, $s) as $c) if (!$c['ok']) return false; return true; }
// Why a provider cannot take a request now, or null.
function aigw_unusable(string $p, array $s): ?string
{
    $c = $s['providers'][$p] ?? null;
    if (!$c) return 'disabled';
    if (!empty($c['stopped'])) return 'stopped';
    if (empty($c['enabled'])) return 'disabled';
    if (!aigw_ready($p, $s)) return 'not_ready';
    if (aigw_breaker($p)['state'] === 'open') return 'breaker';
    return null;
}

// ---- circuit breakers (data folder, ai-gateway-state.json) -------------------------
function aigw_state(?callable $change = null): array
{
    $h = @fopen(data_dir() . '/ai-gateway-state.json', 'c+');
    if (!$h) return [];
    try {
        flock($h, $change ? LOCK_EX : LOCK_SH);
        $st = json_decode((string) stream_get_contents($h), true) ?: [];
        if ($change) { $st = $change($st); ftruncate($h, 0); rewind($h); fwrite($h, (string) json_encode($st)); fflush($h); }
        return $st;
    } finally { flock($h, LOCK_UN); fclose($h); }
}
// closed: in use. open: resting after repeated failures, skipped until the
// cooldown ends. half-open: the cooldown ended; the next request is the trial.
function aigw_breaker(string $p, ?array $st = null): array
{
    $st ??= aigw_state();
    $b = ($st['breakers'][$p] ?? []) + ['failures' => 0, 'openUntil' => 0, 'lastError' => null, 'lastErrorAt' => null, 'lastOkAt' => null, 'lastMs' => null, 'recent' => []];
    $b['state'] = $b['openUntil'] > time() ? 'open' : ($b['openUntil'] > 0 ? 'half-open' : 'closed');
    return $b;
}
function aigw_breaker_record(string $p, bool $ok, ?string $note, int $ms): void
{
    $g = aigw_settings();
    aigw_state(function (array $st) use ($p, $ok, $note, $ms, $g) {
        $b = ($st['breakers'][$p] ?? []) + ['failures' => 0, 'openUntil' => 0, 'recent' => []];
        if ($ok) { $b['failures'] = 0; $b['openUntil'] = 0; $b['lastOkAt'] = now_iso(); $b['lastMs'] = $ms; }
        else { $b['lastError'] = $note; $b['lastErrorAt'] = now_iso(); }
        if ($ok || in_array((string) $note, AIGW_BREAKER_NOTES, true)) $b['recent'] = array_slice(array_merge((array) $b['recent'], [$ok ? 1 : 0]), -20);
        if (!$ok && in_array((string) $note, AIGW_BREAKER_NOTES, true)) {
            $b['failures'] = (int) $b['failures'] + 1;
            $trial = (int) $b['openUntil'] > 0 && (int) $b['openUntil'] <= time();
            if ($trial || $b['failures'] >= max(1, (int) $g['breakerFailures'])) $b['openUntil'] = time() + max(10, (int) $g['breakerCooldownSeconds']);
        }
        $st['breakers'][$p] = $b;
        return $st;
    });
}
function aigw_breaker_reset(string $p): void { aigw_state(function (array $st) use ($p) { unset($st['breakers'][$p]); return $st; }); }

// ---- budgets: ai_ledger rows "gp:<provider>:d…" / ":m…" and "gg:d…" / ":m…" ---------
function aigw_periods(string $scope): array { $d = an_day(); return [$scope . ':d' . $d, $scope . ':m' . substr($d, 0, 7)]; }
function aigw_rows(array $periods): void
{
    foreach ($periods as $p) q('INSERT INTO ai_ledger (period, questions, calls, tokens_in, tokens_out, cost_mc, updated_at) VALUES (?, 0, 0, 0, 0, 0, ?) ON CONFLICT(period) DO NOTHING', [$p, now_iso()]);
}
function aigw_use(string $scope): array
{
    [$d, $m] = aigw_periods($scope);
    $out = [];
    foreach (['day' => [$d, 'day'], 'month' => [$m, 'month']] as $k => [$p, $col]) {
        $u = row('SELECT calls, tokens_in, tokens_out, cost_mc FROM ai_ledger WHERE period = ?', [$p]) ?? ['calls' => 0, 'tokens_in' => 0, 'tokens_out' => 0, 'cost_mc' => 0];
        $h = (int) val("SELECT COALESCE(SUM(cost_mc),0) FROM ai_reservations WHERE $col = ? AND expires_at > ?", [$p, time()]);
        $out[$k] = ['calls' => (int) $u['calls'], 'tokensIn' => (int) $u['tokens_in'], 'tokensOut' => (int) $u['tokens_out'], 'costMc' => (int) $u['cost_mc'], 'costCents' => (int) round($u['cost_mc'] / 1000), 'heldMc' => $h];
    }
    return $out;
}
// The meter each request goes through: the feature's own budget ($inner, e.g.
// the Copilot's), then the provider's and the gateway's, held together and
// released together. $force (admin tests): counted, never refused.
function aigw_meter(string $p, string $model, ?array $inner, bool $force = false): array
{
    $s = aigw_settings();
    $scopes = ['gp:' . $p => [(int) $s['providers'][$p]['dailyRandCents'], (int) $s['providers'][$p]['monthlyRandCents'], 'provider'], 'gg' => [(int) $s['dailyRandCents'], (int) $s['monthlyRandCents'], 'global']];
    return [
        'reserve' => function (int $in, int $out, int $ttl) use ($p, $model, $inner, $force, $s, $scopes): ?string {
            $GLOBALS['TR_AIGW_REFUSED'] = null;
            $innerHold = $inner ? $inner['reserve']($in, $out, $ttl) : '';
            if ($innerHold === null) { $GLOBALS['TR_AIGW_REFUSED'] = 'function'; return null; }
            $cost = aigw_cost_mc($p, $model, $in, $out, $s);
            try {
                $ids = tx(function () use ($scopes, $in, $out, $ttl, $cost, $force) {
                    $ids = [];
                    foreach ($scopes as $scope => [$dayCap, $monthCap, $label]) {
                        [$d, $m] = aigw_periods($scope);
                        aigw_rows([$d, $m]);
                        if (!$force) foreach ([[$d, 'day', $dayCap], [$m, 'month', $monthCap]] as [$per, $col, $cap]) {
                            $used = (int) val('SELECT cost_mc FROM ai_ledger WHERE period = ?', [$per]);
                            $held = (int) val("SELECT COALESCE(SUM(cost_mc),0) FROM ai_reservations WHERE $col = ? AND expires_at > ?", [$per, time()]);
                            if ($used + $held + $cost > $cap * 1000) throw new AiError('budget', 'over budget', ['scope' => $label]);
                        }
                        $id = uuid();
                        insert('ai_reservations', ['id' => $id, 'day' => $d, 'month' => $m, 'tokens' => $in + $out, 'cost_mc' => $cost, 'expires_at' => time() + $ttl + 30]);
                        q('UPDATE ai_ledger SET calls = calls + 1, updated_at = ? WHERE period IN (?, ?)', [now_iso(), $d, $m]);
                        $ids[] = $id;
                    }
                    return $ids;
                });
            } catch (AiError $e) {
                if ($inner) $inner['settle']($innerHold, 0, 0);
                $GLOBALS['TR_AIGW_REFUSED'] = $e->info['scope'] ?? 'provider';
                return null;
            }
            return implode('|', array_merge([(string) $innerHold], $ids));
        },
        'settle' => function (?string $hold, int $in, int $out) use ($p, $model, $inner, $s, $scopes): void {
            $parts = explode('|', (string) $hold);
            $innerHold = array_shift($parts);
            if ($inner) $inner['settle']($innerHold !== '' ? $innerHold : null, $in, $out);
            $cost = aigw_cost_mc($p, $model, $in, $out, $s);
            tx(function () use ($parts, $in, $out, $cost, $scopes) {
                foreach (array_keys($scopes) as $i => $scope) {
                    $id = $parts[$i] ?? null;
                    $r = $id ? row('SELECT day, month FROM ai_reservations WHERE id = ?', [$id]) : null;
                    [$d, $m] = $r ? [$r['day'], $r['month']] : aigw_periods($scope);
                    if ($id) q('DELETE FROM ai_reservations WHERE id = ?', [$id]);
                    aigw_rows([$d, $m]);
                    q('UPDATE ai_ledger SET tokens_in = tokens_in + ?, tokens_out = tokens_out + ?, cost_mc = cost_mc + ?, updated_at = ? WHERE period IN (?, ?)', [$in, $out, $cost, now_iso(), $d, $m]);
                }
            });
        },
    ];
}

// ---- decision log (data folder, logs/ai-gateway.log) ---------------------------------
function aigw_log_file(): string { return data_dir() . '/logs/ai-gateway.log'; }
function aigw_log(string $event, array $data): void
{
    try {
        $f = aigw_log_file();
        if (!is_dir(dirname($f))) @mkdir(dirname($f), 0700, true);
        if (is_file($f) && filesize($f) > 512 * 1024) @rename($f, $f . '.1');
        @file_put_contents($f, json_encode(['at' => now_iso(), 'event' => $event] + $data, JSON_UNESCAPED_SLASHES) . "\n", FILE_APPEND | LOCK_EX);
    } catch (Throwable) { /* logging never breaks an answer */ }
}
function aigw_log_tail(int $n = 40): array
{
    $f = aigw_log_file();
    if (!is_file($f)) return [];
    $lines = array_slice(file($f, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [], -$n);
    return array_values(array_filter(array_map(fn($l) => json_decode($l, true), array_reverse($lines))));
}

// ---- HTTPS ----------------------------------------------------------------------------
function aigw_curl_failure(string $p, int $errno, string $error, array $t, bool $https): AiError
{
    $n = AIGW_PROVIDERS[$p];
    [$note, $msg] = match (true) {
        $errno === 5 || $errno === 6 => ['dns', "The server could not look up $n's address (DNS)."],
        $errno === 7 => ['connect', "The server could not open a connection to $n."],
        $errno === 28 && !$t['connected'] => ['connect', "No connection to $n within " . AI_CONNECT_SECONDS . ' seconds.'],
        $errno === 28 && $https && !$t['secured'] => ['tls', "The secure (TLS) handshake with $n did not finish."],
        $errno === 28 => ['timeout', "$n did not answer in time."],
        in_array($errno, [35, 51, 53, 54, 58, 59, 60, 64, 66, 77, 80, 82, 83, 90, 91], true) => ['ssl', "The secure connection to $n failed its certificate check."],
        default => ['network', "The connection to $n failed."],
    };
    unset($t['connected'], $t['secured']);
    return new AiError($note, $msg, $t + ['errno' => $errno, 'curlError' => aigw_scrub($error), 'provider' => $p]);
}
function aigw_http_error(string $p, int $code, string $body, array $timing): AiError
{
    $j = json_decode($body, true);
    $err = is_array($j['error'] ?? null) ? $j['error'] : [];
    $msg = aigw_scrub(mb_substr((string) ($err['message'] ?? "HTTP $code"), 0, 300));
    $note = match (true) {
        $code === 429 => 'quota',
        $code === 401 || $code === 403 => 'key',
        $code === 404 => 'model',
        $code >= 500 => 'unavailable',
        default => 'error',
    };
    return new AiError($note, AIGW_PROVIDERS[$p] . ': ' . $msg, $timing + ['http' => $code, 'type' => (string) ($err['type'] ?? $err['code'] ?? $err['status'] ?? ''), 'provider' => $p]);
}
// One HTTPS request with the provider's key in its header. The certificate check always stays on.
function aigw_http(string $p, string $method, string $path, ?array $body, int $timeout, string $ip, array $headers = []): array
{
    $key = aigw_key($p);
    if ($key === '') throw new AiError('no_key', AIGW_PROVIDERS[$p] . ': no API key is saved for this server (' . aigw_env() . ').', ['provider' => $p]);
    $h = array_merge(['content-type: application/json', 'accept: application/json'], match ($p) {
        'openai' => ['authorization: Bearer ' . $key],
        'anthropic' => ['x-api-key: ' . $key, 'anthropic-version: ' . AIGW_ANTHROPIC_VERSION],
        default => ['x-goog-api-key: ' . $key],
    }, $headers);
    $url = aigw_base($p) . $path;
    $ch = curl_init($url);
    $opts = ai_curl_options($timeout, $ip) + [CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => $h, CURLOPT_CUSTOMREQUEST => $method];
    if ($body !== null) $opts[CURLOPT_POSTFIELDS] = json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    curl_setopt_array($ch, $opts);
    $res = curl_exec($ch);
    $errno = curl_errno($ch);
    $error = curl_error($ch);
    $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $timing = ai_curl_timing($ch);
    curl_close($ch);
    if ($res === false) throw aigw_curl_failure($p, $errno, $error, $timing, str_starts_with($url, 'https:'));
    unset($timing['connected'], $timing['secured']);
    if ($code < 200 || $code >= 300) throw aigw_http_error($p, $code, (string) $res, $timing);
    return ['body' => (string) $res, 'timing' => $timing];
}
// A metered request: room is held before each try and charged what the
// provider says it used. Dropped connections and outages are tried again
// (lib/ai.php ai_retry); a timeout or a quota answer is not.
function aigw_request(string $p, string $path, array $body, int $timeout, int $tries, int $outCap, array $headers = []): array
{
    $in = aig_estimate((string) json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    return ai_retry(function (int $left, string $ip) use ($p, $path, $body, $in, $outCap, $headers) {
        $meter = $GLOBALS['TR_AI_METER'] ?? null;
        $hold = $meter ? $meter['reserve']($in, $outCap, $left) : null;
        if ($meter && $hold === null) throw new AiError('budget', 'The AI spending limit is reached, so this was not sent.', ['scope' => $GLOBALS['TR_AIGW_REFUSED'] ?? 'function', 'provider' => $p]);
        try { $r = aigw_http($p, 'POST', $path, $body, $left, $ip, $headers); }
        catch (Throwable $e) {
            // A request that timed out may still have been read: charged as sent.
            if ($meter) $meter['settle']($hold, $e instanceof AiError && $e->note === 'timeout' ? $in : 0, 0);
            throw $e;
        }
        $j = json_decode($r['body'], true);
        if (!is_array($j)) { if ($meter) $meter['settle']($hold, $in, $outCap); throw new AiError('error', AIGW_PROVIDERS[$p] . ' sent an answer TicketRoom could not read.', ['provider' => $p]); }
        $u = is_array($j['usage'] ?? null) ? $j['usage'] : [];
        $ui = isset($u['input_tokens']) ? (int) $u['input_tokens'] + (int) ($u['cache_creation_input_tokens'] ?? 0) + (int) ($u['cache_read_input_tokens'] ?? 0) : $in;
        if ($meter) $meter['settle']($hold, $ui, (int) ($u['output_tokens'] ?? 0));
        return ['json' => $j, 'obj' => json_decode($r['body']), 'timing' => $r['timing'], 'usage' => ['in' => $ui, 'out' => (int) ($u['output_tokens'] ?? 0)]];
    }, $tries, $timeout, "$p request");
}

// ---- adapters ---------------------------------------------------------------------------
// The shared conversation: ['system' => text, 'messages' => [['role' => 'user'|
// 'assistant', 'text' => …, 'files' => [['mime', 'data' (base64), 'name']]]],
// 'turn' => this answer's own provider items, appended as they come].
// Tools: [['name', 'description', 'parameters' => JSON Schema object or null]].
// Each adapter returns text, calls ([id, name, args]), usage, stop, refused and
// the items to append for the next round.
function aigw_empty_schema(): array { return ['type' => 'object', 'properties' => new stdClass()]; }
function aigw_send(string $p, string $model, array $conv, array $tools, array $opt, int $timeout, ?callable $relay): array
{
    return match ($p) {
        'gemini' => aigw_gemini_send($model, $conv, $tools, $opt, $timeout, $relay),
        'openai' => aigw_openai_send($model, $conv, $tools, $opt, $timeout),
        'anthropic' => aigw_anthropic_send($model, $conv, $tools, $opt, $timeout),
    };
}
function aigw_results(string $p, array $results): array
{
    $json = fn($res) => (string) json_encode(is_array($res) && $res === [] ? new stdClass() : $res, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PARTIAL_OUTPUT_ON_ERROR);
    if ($p === 'gemini') return [['role' => 'user', 'parts' => array_map(function ($x) {
        $fr = ['name' => $x[0]['name'], 'response' => ai_fn_response($x[1])];
        if ($x[0]['id'] !== null) $fr = ['id' => $x[0]['id']] + $fr;
        return ['functionResponse' => $fr];
    }, $results)]];
    if ($p === 'openai') return array_map(fn($x) => ['type' => 'function_call_output', 'call_id' => $x[0]['id'], 'output' => $json($x[1])], $results);
    return [['role' => 'user', 'content' => array_map(fn($x) => ['type' => 'tool_result', 'tool_use_id' => $x[0]['id'], 'content' => $json($x[1])] + (is_array($x[1]) && isset($x[1]['error']) ? ['is_error' => true] : []), $results)]];
}
function aigw_gemini_send(string $model, array $conv, array $tools, array $opt, int $timeout, ?callable $relay): array
{
    $contents = [];
    foreach ($conv['messages'] as $m) {
        $parts = $m['text'] !== '' ? [['text' => $m['text']]] : [];
        foreach ($m['files'] ?? [] as $f) $parts[] = ['inlineData' => ['mimeType' => $f['mime'], 'data' => $f['data']]];
        if ($parts) $contents[] = ['role' => $m['role'] === 'assistant' ? 'model' : 'user', 'parts' => $parts];
    }
    $payload = ['systemInstruction' => ['parts' => [['text' => $conv['system']]]], 'contents' => array_merge($contents, $conv['turn']),
        'generationConfig' => $opt['gemini'] ?? ['maxOutputTokens' => $opt['maxTokens']]];
    if ($tools) $payload['tools'] = [['functionDeclarations' => array_map(fn($t) => ['name' => $t['name'], 'description' => $t['description']] + ($t['parameters'] ? ['parameters' => $t['parameters']] : []), $tools)]];
    try { $r = gemini_call($model, $payload, $relay, $timeout, $opt['tries']); }
    catch (AiError $e) { $e->info['provider'] = 'gemini'; if ($e->note === 'budget') $e->info['scope'] = $GLOBALS['TR_AIGW_REFUSED'] ?? 'function'; throw $e; }
    $text = ''; $calls = [];
    foreach ($r['parts'] as $part) {
        if (isset($part['functionCall']['name'])) $calls[] = ['id' => is_string($part['functionCall']['id'] ?? null) ? $part['functionCall']['id'] : null, 'name' => (string) $part['functionCall']['name'], 'args' => is_array($part['functionCall']['args'] ?? null) ? $part['functionCall']['args'] : []];
        elseif (isset($part['text']) && empty($part['thought'])) $text .= (string) $part['text'];
    }
    $u = $r['usage'];
    return ['text' => $text, 'calls' => $calls, 'usage' => ['in' => (int) ($u['promptTokenCount'] ?? 0), 'out' => (int) ($u['candidatesTokenCount'] ?? 0) + (int) ($u['thoughtsTokenCount'] ?? 0)],
        'stop' => (string) ($r['finish'] ?? ''), 'refused' => (bool) $r['blocked'], 'append' => [ai_model_turn($r)], 'streamed' => $relay !== null];
}
// OpenAI Responses API (POST /responses), stateless (store: false): the
// conversation is sent each time; reasoning comes back encrypted and goes back
// unchanged within the same answer only.
function aigw_openai_send(string $model, array $conv, array $tools, array $opt, int $timeout): array
{
    $input = [];
    foreach ($conv['messages'] as $m) {
        if ($m['role'] === 'assistant') { if ($m['text'] !== '') $input[] = ['role' => 'assistant', 'content' => $m['text']]; continue; }
        if (empty($m['files'])) { $input[] = ['role' => 'user', 'content' => $m['text']]; continue; }
        $c = $m['text'] !== '' ? [['type' => 'input_text', 'text' => $m['text']]] : [];
        foreach ($m['files'] as $f) $c[] = str_starts_with($f['mime'], 'image/') ? ['type' => 'input_image', 'image_url' => 'data:' . $f['mime'] . ';base64,' . $f['data']]
            : ['type' => 'input_file', 'filename' => $f['name'], 'file_data' => 'data:' . $f['mime'] . ';base64,' . $f['data']];
        $input[] = ['role' => 'user', 'content' => $c];
    }
    $body = ['model' => $model, 'instructions' => $conv['system'], 'input' => array_merge($input, $conv['turn']), 'max_output_tokens' => $opt['maxTokens'], 'store' => false, 'include' => ['reasoning.encrypted_content']];
    if ($tools) $body['tools'] = array_map(fn($t) => ['type' => 'function', 'name' => $t['name'], 'description' => $t['description'], 'parameters' => $t['parameters'] ?? aigw_empty_schema(), 'strict' => false], $tools);
    try { $r = aigw_request('openai', '/responses', $body, $timeout, $opt['tries'], $opt['maxTokens']); }
    catch (AiError $e) {
        // A model without reasoning may not take the include setting: asked again once without it.
        if ($e->note !== 'error' || !preg_match('/include|encrypted|reasoning/i', $e->getMessage())) throw $e;
        unset($body['include']);
        $r = aigw_request('openai', '/responses', $body, $timeout, $opt['tries'], $opt['maxTokens']);
    }
    $j = $r['json']; $o = $r['obj'];
    $text = ''; $calls = []; $items = []; $refused = false; $reasoning = false;
    foreach ($j['output'] ?? [] as $i => $item) {
        $type = (string) ($item['type'] ?? '');
        if ($type === 'message') {
            foreach ($item['content'] ?? [] as $c) { if (($c['type'] ?? '') === 'output_text') $text .= (string) ($c['text'] ?? ''); elseif (($c['type'] ?? '') === 'refusal') $refused = true; }
            $items[] = $o->output[$i];
        } elseif ($type === 'function_call') {
            $raw = trim((string) ($item['arguments'] ?? ''));
            $args = $raw === '' ? [] : json_decode($raw, true);
            $calls[] = ['id' => (string) ($item['call_id'] ?? ''), 'name' => (string) ($item['name'] ?? ''), 'args' => is_array($args) ? $args : ['__invalid' => true]];
            $items[] = $o->output[$i];
        } elseif ($type === 'reasoning' && !empty($item['encrypted_content'])) { $items[] = $o->output[$i]; $reasoning = true; }
    }
    // Without encrypted reasoning, the items go back without their ids (nothing is stored at OpenAI).
    if (!$reasoning) $items = array_map(function ($it) { $it = clone $it; unset($it->id); return $it; }, $items);
    $why = (string) ($j['incomplete_details']['reason'] ?? '');
    return ['text' => $text, 'calls' => $calls, 'usage' => $r['usage'], 'stop' => $why === 'max_output_tokens' ? 'MAX_TOKENS' : (string) ($j['status'] ?? ''),
        'refused' => $refused || $why === 'content_filter', 'append' => $items, 'streamed' => false];
}
// Anthropic Messages API (POST /messages). Claude's turn (thinking included)
// goes back exactly as it came, within the same answer only.
function aigw_anthropic_send(string $model, array $conv, array $tools, array $opt, int $timeout): array
{
    $messages = [];
    foreach ($conv['messages'] as $m) {
        if ($m['role'] === 'assistant') { if ($m['text'] !== '') $messages[] = ['role' => 'assistant', 'content' => $m['text']]; continue; }
        if (empty($m['files'])) { $messages[] = ['role' => 'user', 'content' => $m['text']]; continue; }
        $c = [];
        foreach ($m['files'] as $f) {
            if (str_starts_with($f['mime'], 'image/')) $c[] = ['type' => 'image', 'source' => ['type' => 'base64', 'media_type' => $f['mime'], 'data' => $f['data']]];
            elseif ($f['mime'] === 'application/pdf') $c[] = ['type' => 'document', 'source' => ['type' => 'base64', 'media_type' => 'application/pdf', 'data' => $f['data']]];
        }
        if ($m['text'] !== '') $c[] = ['type' => 'text', 'text' => $m['text']];
        $messages[] = ['role' => 'user', 'content' => $c];
    }
    $body = ['model' => $model, 'max_tokens' => $opt['maxTokens'], 'system' => $conv['system'], 'messages' => array_merge($messages, $conv['turn']), 'cache_control' => ['type' => 'ephemeral']];
    if ($tools) $body['tools'] = array_map(fn($t) => ['name' => $t['name'], 'description' => $t['description'], 'input_schema' => $t['parameters'] ?? aigw_empty_schema()], $tools);
    if (in_array($opt['effort'] ?? '', ['low', 'medium', 'high'], true)) $body['output_config'] = ['effort' => $opt['effort']];
    $headers = [];
    if (!empty($opt['refusalFallback']) && in_array($model, AIGW_ANTHROPIC_FALLBACK, true)) { $body['fallbacks'] = 'default'; $headers[] = 'anthropic-beta: server-side-fallback-2026-07-01'; }
    try { $r = aigw_request('anthropic', '/messages', $body, $timeout, $opt['tries'], $opt['maxTokens'], $headers); }
    catch (AiError $e) {
        if ($e->note !== 'error' || !isset($body['fallbacks']) || !preg_match('/fallback/i', $e->getMessage())) throw $e;
        unset($body['fallbacks']);
        $r = aigw_request('anthropic', '/messages', $body, $timeout, $opt['tries'], $opt['maxTokens']);
    }
    $j = $r['json'];
    $text = ''; $calls = [];
    foreach ($j['content'] ?? [] as $b) {
        if (($b['type'] ?? '') === 'text') $text .= (string) ($b['text'] ?? '');
        elseif (($b['type'] ?? '') === 'tool_use') $calls[] = ['id' => (string) ($b['id'] ?? ''), 'name' => (string) ($b['name'] ?? ''), 'args' => is_array($b['input'] ?? null) ? $b['input'] : []];
    }
    $stop = (string) ($j['stop_reason'] ?? '');
    return ['text' => $text, 'calls' => $calls, 'usage' => $r['usage'], 'stop' => $stop === 'max_tokens' ? 'MAX_TOKENS' : $stop, 'refused' => $stop === 'refusal',
        'append' => [['role' => 'assistant', 'content' => $r['obj']->content ?? []]], 'streamed' => false];
}

// ---- routing --------------------------------------------------------------------------
// Smart mode: why the main provider should go second right now, or null.
function aigw_unhealthy(string $p, array $s): ?string
{
    $b = aigw_breaker($p);
    if ($b['state'] !== 'closed') return 'breaker_' . str_replace('-', '_', $b['state']);
    $rec = (array) $b['recent'];
    if (count($rec) >= 10 && array_sum($rec) / count($rec) < 0.5) return 'error_rate';
    $c = $s['providers'][$p];
    $u = aigw_use('gp:' . $p);
    $room = 1 - max(1, min(90, (int) $s['smartBudgetPercent'])) / 100;
    if ((int) $c['dailyRandCents'] > 0 && $u['day']['costMc'] + $u['day']['heldMc'] >= (int) $c['dailyRandCents'] * 1000 * $room) return 'budget_low';
    return null;
}
// The providers to try, in order, and why. Deterministic: the same settings and
// health give the same order.
function aigw_plan(string $fn, array $s): array
{
    $r = $s['routes'][$fn];
    $order = [$r['primary']];
    if ($r['mode'] !== 'manual' && $r['secondary'] !== '' && $r['secondary'] !== $r['primary']) $order[] = $r['secondary'];
    $why = null;
    if ($r['mode'] === 'smart' && count($order) === 2 && ($why = aigw_unhealthy($r['primary'], $s)) !== null) $order = array_reverse($order);
    return ['order' => $order, 'reason' => $why ?? ($r['mode'] === 'manual' ? 'manual' : 'primary_first')];
}
// One answer through the gateway for a feature. $req: system, messages, tools,
// maxTokens, timeout (seconds), maxRounds, maxCalls, tries, personal (the
// conversation can carry personal information), effect (fn(name): bool, true
// for a function that changes something), meter (the feature's own budget),
// gemini (Gemini's generationConfig), onMove (called before another provider
// starts the answer again). $runTool(name, args) runs one function.
// Returns text, provider, model, tokens, rounds, calls, finish and route (the log).
function aigw_run(string $fn, array $req, callable $runTool, ?callable $onText = null): array
{
    $s = aigw_settings();
    $route = $s['routes'][$fn];
    $started = microtime(true);
    $deadline = $started + max(5, min((int) $req['timeout'], (int) $route['maxSeconds']));
    $req['maxTokens'] = max(256, min((int) $req['maxTokens'], (int) $route['maxOutputTokens']));
    $req += ['maxRounds' => 6, 'maxCalls' => 6, 'tries' => 1 + max(0, min(2, (int) $s['retries'])), 'personal' => true];
    $plan = aigw_plan($fn, $s);
    $log = ['function' => $fn, 'mode' => $route['mode'], 'order' => $plan['order'], 'reason' => $plan['reason'], 'attempts' => []];
    $shown = false; $effects = false; $last = null;
    $relay = $onText ? function (string $t) use (&$shown, $onText) { if ($t !== '') $shown = true; $onText($t); } : null;
    foreach ($plan['order'] as $i => $p) {
        if ($i > 0) {
            // Moving the answer: only when nothing was shown or done, the failure
            // can pass, and personal information may go to this provider.
            $why = match (true) {
                $shown => 'text_shown',
                $effects => 'change_prepared',
                !empty($req['personal']) && $p !== $route['primary'] && empty($s['providers'][$p]['personalData']) => 'popia_not_approved',
                !in_array($last->note, AIGW_MOVE_NOTES, true) && !($last->note === 'budget' && ($last->info['scope'] ?? '') === 'provider') => 'not_movable',
                microtime(true) > $deadline - 5 => 'no_time',
                default => null,
            };
            if ($why !== null) { $log['attempts'][] = ['provider' => $p, 'skipped' => $why]; aigw_log('not_moved', ['fn' => $fn, 'from' => $plan['order'][$i - 1], 'to' => $p, 'reason' => $why, 'note' => $last->note]); break; }
            if (isset($req['onMove'])) ($req['onMove'])();
            aigw_log('moved', ['fn' => $fn, 'from' => $plan['order'][$i - 1], 'to' => $p, 'note' => $last->note]);
        }
        // Any provider other than the one the admin chose as main is an automatic
        // transfer: only to one approved for personal information (POPIA). A move
        // is stopped above; this covers Smart mode trying the backup first.
        if (!empty($req['personal']) && $p !== $route['primary'] && empty($s['providers'][$p]['personalData'])) {
            $log['attempts'][] = ['provider' => $p, 'skipped' => 'popia_not_approved'];
            aigw_log('skipped', ['fn' => $fn, 'provider' => $p, 'reason' => 'popia_not_approved']);
            $last = new AiError('not_ready', AIGW_PROVIDERS[$p] . ' is not approved for personal information.', ['provider' => $p]);
            continue;
        }
        if (($why = aigw_unusable($p, $s)) !== null) {
            // A provider passed over for the first try counts as a transfer for POPIA too.
            $last = new AiError($why, AIGW_PROVIDERS[$p] . ' is not available (' . str_replace('_', ' ', $why) . ').', ['provider' => $p]);
            $log['attempts'][] = ['provider' => $p, 'skipped' => $why];
            aigw_log('skipped', ['fn' => $fn, 'provider' => $p, 'reason' => $why]);
            continue;
        }
        $t = microtime(true);
        try {
            $r = aigw_attempt($p, $req, $runTool, $relay, $deadline, $effects);
            $ms = (int) round((microtime(true) - $t) * 1000);
            aigw_breaker_record($p, true, null, $ms);
            $log['attempts'][] = ['provider' => $p, 'model' => $r['model'], 'ok' => true, 'ms' => $ms];
            aigw_log('answered', ['fn' => $fn, 'provider' => $p, 'model' => $r['model'], 'ms' => $ms, 'rounds' => $r['rounds'], 'calls' => $r['calls'], 'in' => $r['tokensIn'], 'out' => $r['tokensOut']]);
            return $r + ['route' => $log];
        } catch (AiError $e) {
            $ms = (int) round((microtime(true) - $t) * 1000);
            $e->info['provider'] = $p;
            if ($e->note !== 'budget' && $e->note !== 'blocked') aigw_breaker_record($p, false, $e->note, $ms);
            $log['attempts'][] = ['provider' => $p, 'model' => aigw_model($p, $s), 'ok' => false, 'note' => $e->note, 'ms' => $ms] + (isset($e->info['http']) ? ['http' => $e->info['http']] : []);
            aigw_log('failed', ['fn' => $fn, 'provider' => $p, 'model' => aigw_model($p, $s), 'note' => $e->note, 'ms' => $ms, 'http' => $e->info['http'] ?? null, 'message' => aigw_scrub($e->getMessage(), 200)]);
            $last = $e;
        }
    }
    $last ??= new AiError('not_ready', 'No AI provider is set up for this feature.');
    $last->info['route'] = $log;
    if ($shown) $last->info['streamed'] = true;
    throw $last;
}
// One provider's go at the answer: rounds of function calls, then the reply.
function aigw_attempt(string $p, array $req, callable $runTool, ?callable $relay, float $deadline, bool &$effects): array
{
    $s = aigw_settings();
    $model = aigw_model($p, $s);
    $c = $s['providers'][$p];
    $maxTokens = (int) $req['maxTokens'];
    // Claude and OpenAI reasoning models count their thinking in the output limit: room is added.
    if ($p !== 'gemini') $maxTokens += ($c['effort'] ?? '') === 'high' ? 8192 : 4096;
    $opt = ['maxTokens' => $maxTokens, 'tries' => (int) $req['tries'], 'effort' => (string) $c['effort'], 'refusalFallback' => !empty($c['refusalFallback']), 'gemini' => $req['gemini'] ?? null];
    $conv = ['system' => (string) $req['system'], 'messages' => $req['messages'], 'turn' => []];
    $text = ''; $in = 0; $out = 0; $rounds = 0; $calls = 0; $stop = '';
    // The feature's own budget, priced for the model that answers.
    $inner = $req['meter'] ?? null;
    if ($inner instanceof Closure) $inner = $inner($model);
    $GLOBALS['TR_AI_METER'] = aigw_meter($p, $model, $inner, !empty($req['force']));
    try {
        for ($round = 0; $round < (int) $req['maxRounds']; $round++) {
            $left = (int) floor($deadline - microtime(true));
            if ($left < 3) throw new AiError('timeout', AIGW_PROVIDERS[$p] . ' did not finish within the time limit.');
            $tools = $calls < (int) $req['maxCalls'] ? $req['tools'] : [];
            $r = aigw_send($p, $model, $conv, $tools, $opt, $left, $relay);
            $rounds++;
            $in += $r['usage']['in']; $out += $r['usage']['out']; $stop = $r['stop'];
            if ($r['refused']) throw new AiError('blocked', AIGW_PROVIDERS[$p] . ' declined to answer this.');
            if ($r['text'] !== '') { if ($relay && !$r['streamed']) $relay($r['text']); $text .= $r['text']; }
            if (!$r['calls'] || !$tools) break;
            $conv['turn'] = array_merge($conv['turn'], $r['append']);
            $results = [];
            foreach ($r['calls'] as $call) {
                $calls++;
                if ($calls > (int) $req['maxCalls']) $res = ['error' => 'The function-call limit for one message is reached. Answer with what you have.'];
                elseif (!empty($call['args']['__invalid'])) $res = ['error' => 'The arguments were not valid JSON. Call the function again with valid arguments.'];
                else {
                    if (isset($req['effect']) && ($req['effect'])($call['name'])) $effects = true;
                    $res = $runTool($call['name'], $call['args']);
                }
                $results[] = [$call, $res];
            }
            $conv['turn'] = array_merge($conv['turn'], aigw_results($p, $results));
        }
    } finally { unset($GLOBALS['TR_AI_METER']); }
    return ['text' => $text, 'provider' => $p, 'model' => $model, 'tokensIn' => $in, 'tokensOut' => $out, 'rounds' => $rounds, 'calls' => $calls, 'finish' => $stop];
}

// ---- model discovery and the capability registry -----------------------------------------
// What the key can use, from the provider's own model list. Saved with when it
// was read; a model's tools and files are marked verified only once the
// function test passed with it.
function aigw_discover(string $p): array
{
    $ip = ai_ip_mode();
    $list = [];
    if ($p === 'gemini') {
        $j = json_decode(aigw_http('gemini', 'GET', '/models?pageSize=200', null, 20, $ip)['body'], true);
        foreach ($j['models'] ?? [] as $m) {
            if (!is_array($m) || !in_array('generateContent', (array) ($m['supportedGenerationMethods'] ?? []), true)) continue;
            $list[] = ['id' => preg_replace('#^models/#', '', (string) ($m['name'] ?? '')), 'name' => (string) ($m['displayName'] ?? ''), 'context' => isset($m['inputTokenLimit']) ? (int) $m['inputTokenLimit'] : null,
                'maxOutput' => isset($m['outputTokenLimit']) ? (int) $m['outputTokenLimit'] : null, 'capabilities' => array_values(array_filter([!empty($m['thinking']) ? 'thinking' : null]))];
        }
    } else {
        $j = json_decode(aigw_http($p, 'GET', $p === 'anthropic' ? '/models?limit=100' : '/models', null, 20, $ip)['body'], true);
        foreach ($j['data'] ?? [] as $m) {
            if (!is_array($m) || !is_string($m['id'] ?? null)) continue;
            // OpenAI lists every kind of model; ones that cannot hold a conversation are left out.
            if ($p === 'openai' && preg_match('/embedding|tts|whisper|dall-e|image|audio|realtime|moderation|transcribe|davinci|babbage|sora/i', $m['id'])) continue;
            $caps = [];
            foreach ((array) ($m['capabilities'] ?? []) as $k => $v) if (is_array($v) && !empty($v['supported'])) $caps[] = (string) $k;
            $list[] = ['id' => $m['id'], 'name' => (string) ($m['display_name'] ?? $m['id']), 'context' => isset($m['max_input_tokens']) ? (int) $m['max_input_tokens'] : null,
                'maxOutput' => isset($m['max_tokens']) ? (int) $m['max_tokens'] : null, 'capabilities' => $caps];
        }
    }
    $list = array_values(array_filter($list, fn($m) => preg_match('/^[A-Za-z0-9][A-Za-z0-9._:-]{1,100}$/', $m['id'])));
    usort($list, fn($a, $b) => strcmp($a['id'], $b['id']));
    return array_slice($list, 0, 200);
}
function aigw_capabilities(string $p, ?array $s = null): array
{
    $s ??= aigw_settings();
    $model = aigw_model($p, $s);
    $found = null;
    foreach ($s['providers'][$p]['catalog']['models'] ?? [] as $m) if (($m['id'] ?? '') === $model) { $found = $m; break; }
    return ['model' => $model, 'listed' => $found !== null, 'context' => $found['context'] ?? null, 'maxOutput' => $found['maxOutput'] ?? null, 'capabilities' => $found['capabilities'] ?? [],
        'functionsVerified' => aigw_test_ok($p, 'function', $s), 'price' => $model !== '' ? aigw_price($p, $model, $s) : [0, 0]];
}

// ---- admin tests ----------------------------------------------------------------------------
// connection: a one-word reply. function: two functions, one with no
// arguments (an empty parameter list) and one with an argument; the model must
// call both and repeat what they returned. Counted in the budgets, never refused.
function aigw_test(string $p, string $kind): array
{
    $s = aigw_settings();
    $model = aigw_model($p, $s);
    $started = microtime(true);
    $result = ['ok' => false, 'at' => now_iso(), 'model' => $model, 'keyFp' => aigw_key_fp($p), 'env' => aigw_env(), 'ms' => 0, 'detail' => ''];
    if ($model === '') return ['detail' => 'Choose a model first.'] + $result;
    $nonce = (string) random_int(100000, 999999);
    $seen = [];
    $req = ['system' => 'You are an automated check of the connection between TicketRoom and this AI service. Follow the instruction exactly.',
        'messages' => [['role' => 'user', 'text' => $kind === 'connection' ? 'Reply with the single word OK.'
            : 'This is an automated function-calling check. First call get_server_time. Then call lookup_code with code TR-CHECK-7. Then reply with one line that repeats the time and the status exactly as the functions returned them.']],
        'tools' => $kind === 'connection' ? [] : [
            ['name' => 'get_server_time', 'description' => 'Returns the current server time. Takes no arguments.', 'parameters' => null],
            ['name' => 'lookup_code', 'description' => 'Looks up a booking code and returns its status.', 'parameters' => ['type' => 'object', 'properties' => ['code' => ['type' => 'string', 'description' => 'The booking code, for example TR-CHECK-7']], 'required' => ['code']]]],
        'maxTokens' => 1024, 'maxRounds' => 4, 'maxCalls' => 4, 'tries' => 2, 'force' => true, 'gemini' => ['maxOutputTokens' => 1024]];
    $run = function (string $name, array $args) use ($nonce, &$seen) {
        $seen[] = [$name, $args];
        return $name === 'get_server_time' ? ['time' => "14:37 ref $nonce"] : (($args['code'] ?? '') === 'TR-CHECK-7' ? ['status' => "CONFIRMED-$nonce"] : ['error' => 'Unknown code.']);
    };
    try {
        $unused = false;
        $r = aigw_attempt($p, $req, $run, null, microtime(true) + 60, $unused);
        $result['tokensIn'] = $r['tokensIn']; $result['tokensOut'] = $r['tokensOut'];
        if ($kind === 'connection') {
            $result['ok'] = (bool) preg_match('/\bok\b/i', $r['text']);
            $result['detail'] = $result['ok'] ? "Connected to $model." : "$model answered, but not with OK" . ($r['finish'] === 'MAX_TOKENS' ? ' (the answer was cut off by the length limit).' : '.');
        } else {
            $names = array_column($seen, 0);
            $codeOk = (bool) array_filter($seen, fn($x) => $x[0] === 'lookup_code' && ($x[1]['code'] ?? '') === 'TR-CHECK-7');
            $echo = str_contains($r['text'], $nonce);
            $result['ok'] = in_array('get_server_time', $names, true) && $codeOk && $echo;
            $result['detail'] = $result['ok'] ? "$model called both functions (one with no arguments) and used their answers."
                : ($names ? "$model called " . implode(', ', array_unique($names)) . ($codeOk ? '' : ' (lookup_code not with TR-CHECK-7)') . ($echo ? '' : ', but did not repeat what they returned') . '.' : "$model did not call the functions.");
        }
    } catch (AiError $e) {
        $result['detail'] = match ($e->note) {
            'key' => AIGW_PROVIDERS[$p] . ' did not accept the API key.',
            'model' => AIGW_PROVIDERS[$p] . " does not know the model $model.",
            'no_key' => 'Save the ' . AIGW_PROVIDERS[$p] . ' API key for ' . aigw_env() . ' under Integrations first.',
            'quota' => AIGW_PROVIDERS[$p] . ' says the key is out of quota or rate limited.',
            default => AIGW_PROVIDERS[$p] . ' could not be reached: ' . aigw_scrub($e->getMessage(), 160),
        };
        $result['note'] = $e->note;
    }
    $result['ms'] = (int) round((microtime(true) - $started) * 1000);
    $tests = aigw_settings()['providers'][$p]['tests'];
    $tests[$kind] = $result;
    aigw_provider_save($p, ['tests' => $tests], null);
    aigw_log('tested', ['provider' => $p, 'model' => $model, 'kind' => $kind, 'ok' => $result['ok'], 'ms' => $result['ms']]);
    return $result;
}

// ---- the website chat through the gateway (lib/ai.php ai_answer calls this) ---------------
// Why the website chat's smart answers cannot go through the gateway now, or null:
// the AI Chatbot's own switches and limits still apply; the Gemini key is only
// needed when Gemini is the provider.
function aigw_chat_blocked(?array $ai = null): ?string
{
    $ai ??= ai_settings();
    if (!empty($ai['stopped'])) return 'stopped';
    if (empty($ai['gemini'])) return 'off';
    $u = ai_usage();
    if ($u['today'] >= (int) $ai['dailyLimit']) return 'daily_limit';
    if ($u['month'] >= (int) $ai['monthlyLimit']) return 'monthly_limit';
    if ($b = aig_budget_state()) return $b;
    $s = aigw_settings();
    foreach (aigw_plan('chat', $s)['order'] as $p) if (aigw_unusable($p, $s) === null) return null;
    return 'no_key';
}
function aigw_chat_answer(string $question, array $history, array $cfg, array $hours, array $kb, ?callable $onText, string $lang): array
{
    $s = $cfg['ai'];
    $g = $cfg['aiguard'] ?? setting('aiguard');
    $keep = max(0, (int) $g['historyMessages']);
    $messages = [];
    foreach ($keep > 0 ? array_slice($history, -$keep) : [] as $m) {
        $role = ($m['role'] ?? '') === 'assistant' ? 'assistant' : 'user';
        $text = ai_redact(mb_substr((string) ($m['text'] ?? ''), 0, 600));
        if ($text === '' || ($messages && end($messages)['role'] === $role)) continue;
        $messages[] = ['role' => $role, 'text' => $text];
    }
    while ($messages && $messages[0]['role'] !== 'user') array_shift($messages);
    if ($messages && end($messages)['role'] === 'user') array_pop($messages);
    $messages[] = ['role' => 'user', 'text' => ai_redact($question)];
    while (count($messages) > 1 && aig_estimate((string) json_encode($messages, JSON_UNESCAPED_UNICODE)) > (int) $g['maxContextTokens']) {
        array_shift($messages);
        while (count($messages) > 1 && $messages[0]['role'] !== 'user') array_shift($messages);
    }
    $tools = array_map(fn($d) => ['name' => $d['name'], 'description' => $d['description'], 'parameters' => $d['parameters'] ?? null], ai_tool_declarations($s['features']));
    $ctx = ['cards' => [], 'tools' => [], 'ticketHelp' => false, 'escalated' => false];
    $text = ''; $sent = 0; $held = false;
    $relay = $onText && !empty($s['stream']) ? function (string $t) use (&$text, &$sent, &$held, $onText) {
        $text .= $t;
        if ($held) return;
        if (ai_leaks($text)) { $held = true; return; }
        $upto = mb_strlen($text) - 40;
        if ($upto > $sent) { $onText(mb_substr($text, $sent, $upto - $sent)); $sent = $upto; }
    } : null;
    $started = microtime(true);
    $r = aigw_run('chat', ['system' => ai_system_prompt($s, $cfg, $hours, $kb, $lang), 'messages' => $messages, 'tools' => $tools,
        'maxTokens' => (int) $s['maxOutputTokens'], 'timeout' => (int) $s['timeoutSeconds'], 'maxRounds' => max(2, min(AI_MAX_ROUNDS, (int) $g['maxRounds'])), 'maxCalls' => 8,
        'tries' => 1 + max(0, min(2, (int) $g['retries'])), 'personal' => true,
        'meter' => ['reserve' => fn(int $i, int $o, int $t) => aig_reserve($i, $o, $t), 'settle' => 'aig_settle'],
        'onMove' => function () use (&$ctx) { $ctx = ['cards' => [], 'tools' => [], 'ticketHelp' => false, 'escalated' => false]; }],
        function (string $name, array $args) use (&$ctx, $s) { return ai_run_tool($name, $args, $s['features'], $ctx); }, $relay);
    if (!$relay) $text = $r['text'];
    $clean = ai_clean_text($text);
    if ($clean === '' || ai_leaks($clean)) throw new AiError($clean === '' ? 'empty' : 'blocked', $clean === '' ? 'The AI service sent an empty answer.' : 'The answer was held back.', ['provider' => $r['provider']]);
    return ['model' => $r['model'], 'provider' => $r['provider'], 'tokensIn' => $r['tokensIn'], 'tokensOut' => $r['tokensOut'], 'tools' => array_values(array_unique($ctx['tools'])),
        'latencyMs' => (int) round((microtime(true) - $started) * 1000), 'source' => 'ai', 'text' => mb_substr($clean, 0, 2000), 'cards' => array_values($ctx['cards']),
        'ticketHelp' => $ctx['ticketHelp'], 'callback' => $ctx['escalated'], 'escalated' => $ctx['escalated']];
}

// ---- admin view ---------------------------------------------------------------------------
function aigw_public(): array
{
    $s = aigw_settings();
    $st = aigw_state();
    $providers = [];
    foreach (AIGW_PROVIDERS as $p => $label) {
        $c = $s['providers'][$p];
        $keys = [];
        foreach (AIGW_ENVS as $e) $keys[$e] = $p === 'gemini' ? ($e === aigw_env() && ai_key() !== '') : trim((string) cfg("$p." . aigw_key_field($e), '')) !== '';
        $model = aigw_model($p, $s);
        $providers[$p] = ['id' => $p, 'label' => $label, 'enabled' => (bool) $c['enabled'], 'stopped' => (bool) $c['stopped'], 'stoppedAt' => $c['stoppedAt'], 'stoppedBy' => $c['stoppedBy'],
            'model' => $model, 'modelSetting' => (string) $c['model'], 'inputCentsPerMillion' => (int) $c['inputCentsPerMillion'], 'outputCentsPerMillion' => (int) $c['outputCentsPerMillion'],
            'price' => $model !== '' ? aigw_price($p, $model, $s) : [0, 0], 'dailyRandCents' => (int) $c['dailyRandCents'], 'monthlyRandCents' => (int) $c['monthlyRandCents'],
            'personalData' => (bool) $c['personalData'], 'effort' => (string) $c['effort'], 'refusalFallback' => (bool) $c['refusalFallback'],
            'keys' => $keys, 'keySet' => aigw_key($p) !== '', 'readiness' => aigw_readiness($p, $s), 'ready' => aigw_ready($p, $s), 'unusable' => aigw_unusable($p, $s),
            'tests' => $c['tests'], 'catalog' => $c['catalog'], 'capabilities' => aigw_capabilities($p, $s), 'usage' => aigw_use('gp:' . $p), 'breaker' => aigw_breaker($p, $st)];
    }
    return ['settings' => array_diff_key($s, ['providers' => 1]), 'providers' => $providers, 'environment' => aigw_env(), 'usage' => aigw_use('gg'),
        'modes' => AIGW_MODES, 'functions' => AIGW_FUNCTIONS, 'log' => aigw_log_tail(40), 'testDays' => AIGW_TEST_DAYS];
}
