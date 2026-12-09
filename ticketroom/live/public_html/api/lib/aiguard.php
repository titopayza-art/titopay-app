<?php
// AI Chatbot protection (Admin portal, AI Chatbot, Security & abuse).
//
// A question can only reach Gemini (or the older Claude option) from a chat
// session, and a chat session is only issued after Cloudflare Turnstile says
// the visitor is a person (checked here on the server, every time, for the
// expected site and action, and never twice for the same token). Then come
// the per-person limits, the abuse checks and the daily and monthly budgets.
// Every request to an AI service first reserves room in the budget for what
// it could use, and is charged what it did use (retries, the backup model and
// function-call rounds included). Anything that does not pass gets the
// standard answers (knowledge base) or a short notice, never an AI answer.
//
// Privacy: no questions in the security log, network addresses only as a
// keyed fingerprint and a shortened form (41.13.x.x), browsers as a fingerprint.
declare(strict_types=1);

const AIG_COOKIE = 'tr_chat';
const AIG_VISITOR_COOKIE = 'tr_cv';
const AIG_PATH = '/api/site/chat';
const AIG_ACTION = 'chat';
const AIG_LIMIT_TEXT = "You\u{2019}ve reached the current AI conversation limit. You can still explore our Help Centre or contact our support team.";
const AIG_VERIFY_TEXT = 'Please complete a quick security check to continue.';
// A Turnstile token is good for 5 minutes (Cloudflare); older ones are refused here too.
const AIG_TOKEN_SECONDS = 300;
// Strikes on one chat session before it must pass the check again.
const AIG_SESSION_STRIKES = 3;
// The same question this many times in a row is answered from the knowledge base.
const AIG_REPEATS = 4;
// Security log lines per network an hour, so a flood cannot fill the log.
const AIG_LOG_PER_HOUR = 30;
// What the analytics count (ai_guard_stats.kind).
const AIG_SUSPECT_KINDS = ['bot_client', 'bad_origin', 'no_session', 'check_failed', 'check_reused', 'too_fast', 'busy', 'duplicate', 'repeat', 'too_long', 'excessive', 'sessions', 'browser_changed', 'limit_hammer'];

function aig_settings(): array { return setting('aiguard'); }
function aig_now_ms(): int { return (int) floor(microtime(true) * 1000); }
// A keyed fingerprint: the same input always gives the same value, which cannot be turned back.
function aig_hash(string $s): string { return substr(hash_hmac('sha256', 'aiguard|' . $s, hex2bin(key_hex('links'))), 0, 32); }
function aig_ip_hash(): string { return aig_hash('ip|' . client_ip()); }
function aig_ua_hash(): string { return substr(aig_hash('ua|' . substr((string) ($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 300)), 0, 16); }
// 41.13.x.x, or the first two parts of an IPv6 address: enough to recognise a network, not a person.
function aig_network(?string $ip = null): string
{
    $ip ??= client_ip();
    if (str_contains($ip, ':')) { $p = explode(':', $ip); return ($p[0] ?: '0') . ':' . ($p[1] ?? '0') . ':x::'; }
    $p = explode('.', $ip);
    return count($p) === 4 ? "{$p[0]}.{$p[1]}.x.x" : 'unknown';
}
function aig_periods(?int $t = null): array { $d = an_day($t); return ['d' . $d, 'm' . substr($d, 0, 7)]; }

// ---- counters ----------------------------------------------------------------
function aig_hit(string $key, int $window, int $by = 1): int { return rate_hit($key, $window, $by); }
function aig_give(string $key): void { q('UPDATE rate_limits SET count = count - 1 WHERE key = ? AND count > 0', [$key]); }
function aig_peek(string $key): int { return (int) (val('SELECT count FROM rate_limits WHERE key = ? AND reset_at >= ?', [$key, time()]) ?? 0); }
function aig_stat(string $kind, int $n = 1): void
{
    q('INSERT INTO ai_guard_stats (day, kind, n) VALUES (?, ?, ?) ON CONFLICT(day, kind) DO UPDATE SET n = n + excluded.n', [an_day(), $kind, $n]);
}
function aig_log(string $kind, string $detail = '', ?string $session = null): void
{
    if (aig_hit('aiglog:' . aig_ip_hash(), 3600) > AIG_LOG_PER_HOUR) return;
    insert('ai_guard_log', ['at' => now_iso(), 'kind' => $kind, 'network' => aig_network(), 'session' => $session ? substr($session, 0, 8) : null, 'detail' => mb_substr($detail, 0, 200)]);
}
// Something a person rarely does by accident. One strike never blocks anyone:
// a chat session with a few has to pass the check again, and a network with
// many in an hour is paused for a while (Security & abuse, temporary blocks).
function aig_strike(string $kind, string $detail, ?array $sess = null, int $weight = 1): void
{
    $g = aig_settings();
    aig_stat('suspect');
    aig_stat($kind);
    aig_log($kind, $detail, $sess['id'] ?? null);
    if ($sess) q('UPDATE ai_sessions SET strikes = strikes + ?, needs_check = CASE WHEN strikes + ? >= ? THEN 1 ELSE needs_check END WHERE id = ?', [$weight, $weight, AIG_SESSION_STRIKES, $sess['id']]);
    $iph = aig_ip_hash();
    if (aig_hit('aistrike:' . $iph, 3600, $weight) >= (int) $g['strikesToBlock']) {
        aig_block('ip', $iph, aig_network(), $kind);
        q('DELETE FROM rate_limits WHERE key = ?', ['aistrike:' . $iph]);
    }
}
function aig_block(string $kind, string $hash, string $label, string $reason, ?int $minutes = null, ?array $by = null): void
{
    if (aig_block_for($kind === 'ip' ? $hash : '', $kind === 'visitor' ? $hash : '')) return;
    $minutes ??= (int) aig_settings()['blockMinutes'];
    insert('ai_blocks', ['id' => uuid(), 'key_hash' => $hash, 'kind' => $kind, 'label' => $label, 'reason' => $reason, 'created_at' => now_iso(), 'expires_at' => iso_in($minutes * 60)]);
    aig_stat('blocks');
    aig_log('blocked', "$label paused for $minutes minutes ($reason)");
    if ($by) audit('ai.guard_blocked', ['actor' => $by, 'entityType' => 'site_setting', 'entityId' => 'aiguard', 'details' => ['network' => $label, 'minutes' => $minutes]]);
}
function aig_block_for(string $ipHash, string $visitor): ?array
{
    return row('SELECT * FROM ai_blocks WHERE key_hash IN (?, ?) AND lifted_at IS NULL AND expires_at > ? ORDER BY expires_at DESC LIMIT 1', [$ipHash ?: '-', $visitor ?: '-', now_iso()]);
}

// ---- who is asking -------------------------------------------------------------
// Tools and scripts, a request from another site, or one without the Origin
// every browser sends with a POST.
function aig_client_problem(): ?string
{
    $ua = (string) ($_SERVER['HTTP_USER_AGENT'] ?? '');
    if (trim($ua) === '' || preg_match('/\b(?:curl|wget|python-requests|python-urllib|python|aiohttp|httpx|go-http-client|java\/|okhttp|libwww|scrapy|apache-httpclient|postmanruntime|insomnia|axios|guzzlehttp|powershell|httpie|headlesschrome-bot)\b/i', $ua)) return 'bot_client';
    $fetchSite = (string) ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '');
    if ($fetchSite !== '' && !in_array($fetchSite, ['same-origin', 'none'], true)) return 'bad_origin';
    $origin = (string) ($_SERVER['HTTP_ORIGIN'] ?? '');
    if ($origin === '') return 'bot_client';
    $host = strtolower((string) parse_url($origin, PHP_URL_HOST));
    $own = [strtolower((string) parse_url(base_url(), PHP_URL_HOST)), strtolower(preg_replace('/:\d+$/', '', (string) ($_SERVER['HTTP_HOST'] ?? '')))];
    return in_array($host, $own, true) ? null : 'bad_origin';
}
// The person behind a chat: their account when signed in, else a random
// code in a long-lived cookie that only this path can read.
function aig_visitor_key(?string $cookie = null): string
{
    if ($u = user()) return 'u' . aig_hash('user|' . $u['id']);
    $v = $cookie ?? ($_COOKIE[AIG_VISITOR_COOKIE] ?? '');
    return is_string($v) && preg_match('/^[A-Za-z0-9_-]{20,64}$/', $v) ? 'v' . aig_hash('visitor|' . $v) : '';
}
function aig_cookie(string $name, string $value, int $seconds): string
{
    return implode('; ', ["$name=$value", 'Path=' . AIG_PATH, 'HttpOnly', 'Secure', 'SameSite=Strict', 'Max-Age=' . max(0, $seconds)]);
}
function aig_session(): ?array
{
    $t = $_COOKIE[AIG_COOKIE] ?? '';
    if (!is_string($t) || !preg_match('/^[A-Za-z0-9_-]{30,80}$/', $t)) return null;
    return row('SELECT * FROM ai_sessions WHERE id = ?', [sha256($t)]);
}
function aig_session_live(?array $s): bool { return $s !== null && $s['expires_at'] > now_iso(); }

// ---- human check (Cloudflare Turnstile) ------------------------------------------
// 'turnstile': a check is needed and its keys are saved. 'none': switched off
// for the chat (sessions without a check, every other limit still applies).
// 'unavailable': switched on but no keys, so no AI answers at all.
function aig_check_mode(?array $g = null): string
{
    $g ??= aig_settings();
    if (empty($g['turnstile'])) return 'none';
    return turnstile_ready() ? 'turnstile' : 'unavailable';
}
function aig_hosts(): array
{
    $h = strtolower((string) parse_url(base_url(), PHP_URL_HOST));
    return array_values(array_unique([$h, str_starts_with($h, 'www.') ? substr($h, 4) : "www.$h"]));
}
function aig_verify_url(): string { return (string) (cfg('turnstile.verifyUrl') ?: 'https://challenges.cloudflare.com/turnstile/v0/siteverify'); }
// Asks Cloudflare whether the token is good, for this site and the chat. Every
// token is used once: one seen before is refused without asking again.
function aig_turnstile_verify(string $token): array
{
    if ($token === '' || strlen($token) > 2048 || !preg_match('/^[\x21-\x7e]+$/', $token)) return ['ok' => false, 'why' => 'invalid'];
    $seen = 'tsused:' . substr(sha256($token), 0, 48);
    if (affected('INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?) ON CONFLICT(key) DO NOTHING', [$seen, time() + 3600]) !== 1) return ['ok' => false, 'why' => 'reused'];
    $t = microtime(true);
    try {
        $r = http_request('POST', aig_verify_url(), ['Content-Type' => 'application/x-www-form-urlencoded'],
            http_build_query(['secret' => (string) cfg('turnstile.secretKey'), 'response' => $token, 'remoteip' => client_ip()]), 8);
    } catch (Throwable $e) {
        return ['ok' => false, 'why' => 'unavailable', 'detail' => integration_scrub($e->getMessage())];
    }
    $j = is_array($r['json']) ? $r['json'] : null;
    if ($r['status'] >= 500 || $j === null) return ['ok' => false, 'why' => 'unavailable', 'detail' => 'Cloudflare answered HTTP ' . $r['status']];
    $codes = array_map('strval', (array) ($j['error-codes'] ?? []));
    if (empty($j['success'])) {
        if (array_intersect(['missing-input-secret', 'invalid-input-secret'], $codes)) return ['ok' => false, 'why' => 'unavailable', 'detail' => 'Cloudflare does not accept the secret key'];
        if (in_array('internal-error', $codes, true)) return ['ok' => false, 'why' => 'unavailable', 'detail' => 'Cloudflare internal error'];
        return ['ok' => false, 'why' => in_array('timeout-or-duplicate', $codes, true) ? 'expired' : 'invalid'];
    }
    if (!in_array(strtolower((string) ($j['hostname'] ?? '')), aig_hosts(), true)) return ['ok' => false, 'why' => 'hostname'];
    if ((string) ($j['action'] ?? '') !== AIG_ACTION) return ['ok' => false, 'why' => 'action'];
    $at = strtotime((string) ($j['challenge_ts'] ?? ''));
    if (!$at || $at < time() - AIG_TOKEN_SECONDS) return ['ok' => false, 'why' => 'expired'];
    return ['ok' => true, 'ms' => (int) round((microtime(true) - $t) * 1000)];
}
// Admin portal: can the server reach Cloudflare, and is the secret key right?
// A made-up token is sent: Cloudflare then says the token is wrong (all good)
// or the secret is (fix the key).
function aig_turnstile_test(): array
{
    if (!turnstile_ready()) return ['ok' => false, 'detail' => 'Save the Turnstile site key and secret key first.'];
    $t = microtime(true);
    try {
        $r = http_request('POST', aig_verify_url(), ['Content-Type' => 'application/x-www-form-urlencoded'],
            http_build_query(['secret' => (string) cfg('turnstile.secretKey'), 'response' => 'ticketroom-connection-test']), 10);
    } catch (Throwable $e) {
        return ['ok' => false, 'detail' => 'The server could not reach Cloudflare: ' . integration_scrub($e->getMessage(), 200)];
    }
    $ms = (int) round((microtime(true) - $t) * 1000);
    $codes = array_map('strval', (array) ($r['json']['error-codes'] ?? []));
    if (array_intersect(['missing-input-secret', 'invalid-input-secret'], $codes)) return ['ok' => false, 'detail' => "Cloudflare answered in $ms ms but does not accept the secret key. Copy it again from the Turnstile widget in Cloudflare."];
    if (!is_array($r['json']) || $r['status'] >= 500) return ['ok' => false, 'detail' => "Cloudflare did not answer properly (HTTP {$r['status']}). Try again in a few minutes."];
    return ['ok' => true, 'detail' => "Connected to Cloudflare in $ms ms. The secret key was accepted. Turnstile must list " . implode(' and ', aig_hosts()) . ' as hostnames.'];
}

// ---- chat sessions -------------------------------------------------------------
// The chat asks for a session when it opens: without a token, an existing
// session (or no check needed) is enough; otherwise it runs the check and
// sends the token. A session lasts Session verification minutes.
function aig_start_session(string $token): array
{
    $g = aig_settings();
    $mode = aig_check_mode($g);
    if (assistant_ai_engine() === null && $mode !== 'unavailable') return ['ok' => false, 'smart' => false];
    if ($p = aig_client_problem()) { aig_strike($p, 'chat session requested by ' . ($p === 'bad_origin' ? 'another site' : 'a script')); throw new AppError(403, 'refused', 'This request was refused.'); }
    $iph = aig_ip_hash();
    $old = aig_session();
    if (aig_block_for($iph, $old['visitor'] ?? aig_visitor_key())) { aig_stat('blocked'); throw new AppError(429, 'chat_limited', AIG_LIMIT_TEXT); }
    if ($mode === 'unavailable') { aig_stat('check_unavailable'); throw new AppError(503, 'check_unavailable', 'The security check is not available right now. The assistant can still answer common questions.'); }
    $live = aig_session_live($old) && !(int) $old['needs_check'] && $old['ua_hash'] === aig_ua_hash() && ((int) $old['verified'] === 1 || $mode === 'none');
    if ($token === '') {
        if ($live) return ['ok' => true, 'smart' => true, 'expiresAt' => $old['expires_at']];
        if ($mode === 'turnstile') return ['ok' => false, 'smart' => true, 'check' => 'turnstile'];
    }
    $verified = 0;
    if ($mode === 'turnstile') {
        $v = aig_turnstile_verify($token);
        if (!$v['ok']) {
            if ($v['why'] === 'unavailable') {
                aig_stat('check_unavailable');
                aig_log('check_unavailable', (string) ($v['detail'] ?? ''));
                throw new AppError(503, 'check_unavailable', 'The security check is not available right now. The assistant can still answer common questions.');
            }
            aig_stat('check_failed');
            aig_strike($v['why'] === 'reused' ? 'check_reused' : 'check_failed', 'security check ' . (['reused' => 'token used before', 'expired' => 'token expired or used before', 'hostname' => 'made for another site', 'action' => 'made for another form'][$v['why']] ?? 'token not valid'), $old);
            throw new AppError(400, 'check_failed', AIG_VERIFY_TEXT);
        }
        $verified = 1;
        aig_stat('verified');
    }
    // Many new sessions from one network in an hour.
    if (aig_hit('aisess:' . $iph, 3600) > (int) $g['sessionsPerIpHour']) {
        aig_strike('sessions', 'many new chat sessions from one network', $old);
        throw new AppError(429, 'chat_limited', AIG_LIMIT_TEXT);
    }
    $vcookie = $_COOKIE[AIG_VISITOR_COOKIE] ?? '';
    $newVisitor = !(is_string($vcookie) && preg_match('/^[A-Za-z0-9_-]{20,64}$/', $vcookie));
    if ($newVisitor) $vcookie = random_token(18);
    $visitor = aig_visitor_key($vcookie);
    // A renewed session keeps the hourly count of the one before it.
    $chain = $old && to_unix($old['created_at']) > time() - 86400 && $old['visitor'] === $visitor ? $old['chain'] : null;
    if ($old && aig_session_live($old)) q('UPDATE ai_sessions SET expires_at = ? WHERE id = ?', [now_iso(), $old['id']]);
    $t = random_token(32);
    $id = sha256($t);
    $minutes = (int) $g['verifyMinutes'];
    // On a busy shared network (an office, a campus, a mobile network), a
    // person who just passed the check gets the shared-network allowance.
    $ipPass = $verified && aig_peek('aiip:' . $iph) >= (int) $g['perIpHour'] ? 1 : (int) (($old['ip_pass'] ?? 0) && $chain);
    insert('ai_sessions', ['id' => $id, 'chain' => $chain ?? $id, 'visitor' => $visitor, 'ip_hash' => $iph, 'ua_hash' => aig_ua_hash(), 'verified' => $verified, 'ip_pass' => $ipPass,
        'needs_check' => 0, 'strikes' => 0, 'questions' => 0, 'last_ask_ms' => 0, 'busy_until_ms' => 0, 'repeats' => 0, 'created_at' => now_iso(), 'expires_at' => iso_in($minutes * 60)]);
    header('Set-Cookie: ' . aig_cookie(AIG_COOKIE, $t, $minutes * 60), false);
    if ($newVisitor) header('Set-Cookie: ' . aig_cookie(AIG_VISITOR_COOKIE, $vcookie, 365 * 86400), false);
    return ['ok' => true, 'smart' => true, 'verified' => (bool) $verified, 'expiresAt' => iso_in($minutes * 60)];
}

// ---- before a question reaches an AI service ----------------------------------
function aig_check_size(string $question): void
{
    $max = (int) aig_settings()['maxQuestionChars'];
    $len = mb_strlen($question);
    if ($len <= $max) return;
    aig_strike('too_long', "question of $len characters");
    throw new AppError(422, 'too_long', 'Please keep your question under ' . number_format($max, 0, '.', ',') . ' characters.');
}
// Asking for very long output (an essay, 500 words, repeat this 100 times).
function aig_excessive(string $q): bool
{
    return (bool) preg_match('/\b(?:\d{3,}|hundreds?|thousands?|millions?)\s+(?:words?|lines?|paragraphs?|pages?|times|characters|sentences|tokens)\b'
        . '|\brepeat\b.{0,60}\b(?:times|forever|endlessly|infinitely|non-?stop)\b'
        . '|\bas (?:long|much|many words) as (?:possible|you can)\b'
        . '|\b(?:write|generate|compose)\b.{0,24}\b(?:essays?|novels?|thesis|dissertations?|poems?|lyrics|stories)\b/iu', $q);
}
// The decision for one question: ['ai' => true, 'sid' => ...] when it may go
// to an AI service, else ['ai' => false, 'notice' => 'verify' | 'limit' | null]
// and the standard answers. Asking again too soon, while the last question is
// still being answered, or sending the same request twice gets no answer (429/409).
function aig_admit(string $question, array $b): array
{
    if (!empty($b['standard']) || assistant_ai_engine() === null || !assistant_wants_ai($question, (string) ($b['lang'] ?? 'auto'))) return ['ai' => false];
    $g = aig_settings();
    $iph = aig_ip_hash();
    if ($p = aig_client_problem()) {
        aig_strike($p, 'question sent by ' . ($p === 'bad_origin' ? 'another site' : 'a script'));
        return ['ai' => false, 'notice' => 'verify'];
    }
    $s = aig_session();
    if (aig_block_for($iph, $s['visitor'] ?? aig_visitor_key())) { aig_stat('blocked'); return ['ai' => false, 'notice' => 'limit']; }
    if (aig_excessive($question)) { aig_strike('excessive', 'asked for very long output', $s); return ['ai' => false]; }
    if (!aig_session_live($s)) {
        // The first question can come before the chat has its session: only many count.
        if (aig_hit('ainosess:' . $iph, 3600) > 5) aig_strike('no_session', 'questions without a chat session');
        return ['ai' => false, 'notice' => 'verify'];
    }
    if ($s['ua_hash'] !== aig_ua_hash()) { aig_strike('browser_changed', 'session used from another browser', $s); q('UPDATE ai_sessions SET needs_check = 1 WHERE id = ?', [$s['id']]); return ['ai' => false, 'notice' => 'verify']; }
    if ((int) $s['needs_check'] || ((int) $s['verified'] === 0 && aig_check_mode($g) === 'turnstile')) return ['ai' => false, 'notice' => 'verify'];
    $rid = isset($b['requestId']) ? (string) $b['requestId'] : null;
    if ($rid !== null && $rid !== '' && $rid === $s['last_request']) {
        aig_stat('duplicate');
        if (aig_hit('aidup:' . $s['id'], 600) >= 3) aig_strike('duplicate', 'the same request sent again', $s);
        throw new AppError(409, 'duplicate', 'That question was already sent.');
    }
    // One compare-and-set: the gap since the last question, and nothing still
    // being answered. Two requests at the same moment cannot both pass.
    $now = aig_now_ms();
    $hash = substr(sha256(mb_strtolower(preg_replace('/\s+/u', ' ', trim($question)))), 0, 32);
    $busyUntil = $now + ((int) setting('ai')['timeoutSeconds'] + 20) * 1000;
    $ok = affected('UPDATE ai_sessions SET last_ask_ms = ?, busy_until_ms = ?, last_request = ?, repeats = CASE WHEN last_hash = ? THEN repeats + 1 ELSE 0 END, last_hash = ?
                     WHERE id = ? AND busy_until_ms < ? AND last_ask_ms <= ?', [$now, $busyUntil, $rid, $hash, $hash, $s['id'], $now, $now - (int) $g['minIntervalSeconds'] * 1000]);
    if ($ok !== 1) {
        $busy = (int) val('SELECT busy_until_ms FROM ai_sessions WHERE id = ?', [$s['id']]) > $now;
        aig_stat($busy ? 'busy' : 'too_fast');
        if (aig_hit('aifast:' . $s['id'], 60) >= 3) aig_strike($busy ? 'busy' : 'too_fast', $busy ? 'questions sent while one was being answered' : 'questions sent faster than the minimum gap', $s);
        throw new AppError(429, $busy ? 'busy' : 'too_fast', $busy ? 'One question at a time, please. The assistant is still answering your last one.' : 'Please wait a moment before sending another question.');
    }
    $release = fn() => aig_done(['sid' => $s['id']]);
    if ($s['last_hash'] === $hash && (int) $s['repeats'] + 2 >= AIG_REPEATS) {
        $release();
        aig_strike('repeat', 'the same question ' . AIG_REPEATS . ' times in a row', $s);
        return ['ai' => false];
    }
    // Per-person limits, counted atomically; given back when a later step says no.
    $ipMax = (int) ((int) $s['ip_pass'] ? max((int) $g['sharedIpHour'], (int) $g['perIpHour']) : $g['perIpHour']);
    $taken = [];
    $over = null;
    foreach ([['aiip:' . $iph, $ipMax, 3600, 'network'], ['aises:' . $s['chain'], (int) $g['perSessionHour'], 3600, 'session'], ['aivis:' . ($s['visitor'] ?: $s['chain']), (int) $g['perVisitorDay'], 86400, 'visitor']] as [$k, $max, $win, $what]) {
        $taken[] = $k;
        if (aig_hit($k, $win) > $max) { $over = $what; break; }
    }
    $giveBack = function () use (&$taken, $release) { foreach ($taken as $k) aig_give($k); $taken = []; $release(); };
    if ($over !== null) {
        $giveBack();
        aig_stat('rate_limited');
        aig_log('rate_limited', "$over limit reached", $s['id']);
        if (aig_hit('ailimit:' . $s['chain'], 3600) > 10) aig_strike('limit_hammer', 'kept asking past the limit', $s);
        // A busy shared network: a fresh check lets this person carry on.
        if ($over === 'network' && !(int) $s['ip_pass'] && aig_check_mode($g) === 'turnstile') {
            q('UPDATE ai_sessions SET needs_check = 1 WHERE id = ?', [$s['id']]);
            return ['ai' => false, 'notice' => 'verify'];
        }
        return ['ai' => false, 'notice' => 'limit'];
    }
    // The site's own daily and monthly limits: the standard answers carry on quietly.
    if (!aig_take_question() || !aig_budget_open()) { $giveBack(); aig_stat('budget'); return ['ai' => false]; }
    q('UPDATE ai_sessions SET questions = questions + 1 WHERE id = ?', [$s['id']]);
    aig_stat('allowed');
    return ['ai' => true, 'sid' => $s['id']];
}
function aig_done(array $gate): void
{
    if (!empty($gate['sid'])) q('UPDATE ai_sessions SET busy_until_ms = 0 WHERE id = ?', [$gate['sid']]);
}

// ---- budgets -------------------------------------------------------------------
// One row per South African day (d2026-12-09) and month (m2026-12). A new row
// starts from what chat_messages already holds for that day or month, so the
// counts carry on across an upgrade.
function aig_ledger_rows(string $d, string $m): void
{
    foreach ([$d => ai_day_start(), $m => ai_month_start()] as $p => $from) {
        if (val('SELECT 1 FROM ai_ledger WHERE period = ?', [$p])) continue;
        $c = row('SELECT count(*) AS n, COALESCE(SUM(tokens_in),0) AS tin, COALESCE(SUM(tokens_out),0) AS tout FROM chat_messages WHERE ai_model IS NOT NULL AND created_at >= ?', [$from]);
        $cost = aig_cost_mc((int) $c['tin'], (int) $c['tout']);
        q('INSERT INTO ai_ledger (period, questions, calls, tokens_in, tokens_out, cost_mc, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(period) DO NOTHING',
            [$p, (int) $c['n'], (int) $c['n'], (int) $c['tin'], (int) $c['tout'], $cost, now_iso()]);
    }
}
// Thousandths of a rand cent: US cents per million tokens times rand per dollar.
function aig_cost_mc(int $in, int $out): int
{
    $s = ai_settings();
    return (int) ceil(($in * (int) $s['inputCentsPerMillion'] + $out * (int) $s['outputCentsPerMillion']) * (int) $s['randPerDollarCents'] / 100000);
}
function aig_take_question(): bool
{
    $ai = ai_settings();
    try {
        tx(function () use ($ai) {
            [$d, $m] = aig_periods();
            aig_ledger_rows($d, $m);
            if (affected('UPDATE ai_ledger SET questions = questions + 1, updated_at = ? WHERE period = ? AND questions < ?', [now_iso(), $d, (int) $ai['dailyLimit']]) !== 1) throw new AiError('daily_limit', 'daily');
            if (affected('UPDATE ai_ledger SET questions = questions + 1, updated_at = ? WHERE period = ? AND questions < ?', [now_iso(), $m, (int) $ai['monthlyLimit']]) !== 1) throw new AiError('monthly_limit', 'monthly');
        });
        return true;
    } catch (AiError) { return false; }
}
// Used plus held, today and this month.
function aig_budget_use(): array
{
    [$d, $m] = aig_periods();
    $out = [];
    foreach (['day' => [$d, 'day'], 'month' => [$m, 'month']] as $k => [$p, $col]) {
        $u = row('SELECT questions, calls, tokens_in, tokens_out, cost_mc FROM ai_ledger WHERE period = ?', [$p]) ?? ['questions' => 0, 'calls' => 0, 'tokens_in' => 0, 'tokens_out' => 0, 'cost_mc' => 0];
        $r = row("SELECT COALESCE(SUM(tokens),0) AS t, COALESCE(SUM(cost_mc),0) AS c FROM ai_reservations WHERE $col = ? AND expires_at > ?", [$p, time()]);
        $out[$k] = ['questions' => (int) $u['questions'], 'calls' => (int) $u['calls'], 'tokensIn' => (int) $u['tokens_in'], 'tokensOut' => (int) $u['tokens_out'],
            'tokens' => (int) $u['tokens_in'] + (int) $u['tokens_out'], 'costMc' => (int) $u['cost_mc'], 'heldTokens' => (int) $r['t'], 'heldMc' => (int) $r['c']];
    }
    return $out;
}
// Why the token or rand budget stops AI answers now, or null.
function aig_budget_state(?array $g = null): ?string
{
    $g ??= aig_settings();
    $u = aig_budget_use();
    $least = (int) $g['maxOutputTokens'];
    foreach (['day' => ['dailyTokens', 'dailyRandCents', 'daily_budget'], 'month' => ['monthlyTokens', 'monthlyRandCents', 'monthly_budget']] as $k => [$tk, $rk, $why]) {
        if ($u[$k]['tokens'] + $u[$k]['heldTokens'] + $least > (int) $g[$tk]) return $why;
        if ($u[$k]['costMc'] + $u[$k]['heldMc'] >= (int) $g[$rk] * 1000) return $why;
    }
    return null;
}
function aig_budget_open(): bool { return aig_budget_state() === null; }
// Before each request to an AI service: room for what it could use (the
// request as sent plus the longest answer), held until it says what it used.
// Null when there is no room. Admin connection checks are counted, never refused.
function aig_reserve(int $tokensIn, int $tokensOut, int $ttl, bool $force = false): ?string
{
    $g = aig_settings();
    $tokens = $tokensIn + $tokensOut;
    $cost = aig_cost_mc($tokensIn, $tokensOut);
    return tx(function () use ($g, $tokens, $cost, $ttl, $force) {
        [$d, $m] = aig_periods();
        aig_ledger_rows($d, $m);
        q('DELETE FROM ai_reservations WHERE expires_at < ?', [time() - 3600]);
        if (!$force) {
            foreach ([[$d, 'day', 'dailyTokens', 'dailyRandCents'], [$m, 'month', 'monthlyTokens', 'monthlyRandCents']] as [$p, $col, $tk, $rk]) {
                $u = row('SELECT tokens_in + tokens_out AS t, cost_mc FROM ai_ledger WHERE period = ?', [$p]);
                $r = row("SELECT COALESCE(SUM(tokens),0) AS t, COALESCE(SUM(cost_mc),0) AS c FROM ai_reservations WHERE $col = ? AND expires_at > ?", [$p, time()]);
                if ((int) $u['t'] + (int) $r['t'] + $tokens > (int) $g[$tk] || (int) $u['cost_mc'] + (int) $r['c'] + $cost > (int) $g[$rk] * 1000) return null;
            }
        }
        $id = uuid();
        insert('ai_reservations', ['id' => $id, 'day' => $d, 'month' => $m, 'tokens' => $tokens, 'cost_mc' => $cost, 'expires_at' => time() + $ttl + 30]);
        q('UPDATE ai_ledger SET calls = calls + 1, updated_at = ? WHERE period IN (?, ?)', [now_iso(), $d, $m]);
        return $id;
    });
}
function aig_settle(?string $reservation, int $in, int $out): void
{
    tx(function () use ($reservation, $in, $out) {
        $r = $reservation ? row('SELECT day, month FROM ai_reservations WHERE id = ?', [$reservation]) : null;
        [$d, $m] = $r ? [$r['day'], $r['month']] : aig_periods();
        if ($reservation) q('DELETE FROM ai_reservations WHERE id = ?', [$reservation]);
        aig_ledger_rows($d, $m);
        q('UPDATE ai_ledger SET tokens_in = tokens_in + ?, tokens_out = tokens_out + ?, cost_mc = cost_mc + ?, updated_at = ? WHERE period IN (?, ?)', [$in, $out, aig_cost_mc($in, $out), now_iso(), $d, $m]);
    });
}
// A request's size in tokens, on the safe side (about 3 bytes a token).
function aig_estimate(string $json): int { return (int) ceil(strlen($json) / 3); }
// The longest answer one request may ask for, thinking included.
function aig_output_cap(): int { return max(100, (int) aig_settings()['maxOutputTokens']); }

// ---- admin ---------------------------------------------------------------------
function aig_report(): array
{
    $g = aig_settings();
    $today = an_day();
    $from = an_day(time() - 29 * 86400);
    $sum = function (string $since) {
        $o = [];
        foreach (rows('SELECT kind, SUM(n) AS n FROM ai_guard_stats WHERE day >= ? GROUP BY kind', [$since]) as $r) $o[$r['kind']] = (int) $r['n'];
        return $o;
    };
    $pick = fn(array $s) => ['verified' => $s['verified'] ?? 0, 'blocked' => $s['blocked'] ?? 0, 'suspect' => $s['suspect'] ?? 0,
        'rateLimited' => ($s['rate_limited'] ?? 0) + ($s['too_fast'] ?? 0) + ($s['busy'] ?? 0), 'checkFailed' => $s['check_failed'] ?? 0, 'checkUnavailable' => $s['check_unavailable'] ?? 0,
        'allowed' => $s['allowed'] ?? 0, 'budget' => $s['budget'] ?? 0, 'blocks' => $s['blocks'] ?? 0, 'kinds' => array_intersect_key($s, array_flip(AIG_SUSPECT_KINDS))];
    $use = aig_budget_use();
    $rand = fn(int $mc) => (int) round($mc / 1000);
    $ts = integration_saved('turnstile');
    return [
        'mode' => aig_check_mode($g), 'hosts' => aig_hosts(),
        'turnstile' => ['siteKey' => turnstile_site_key(), 'secretSet' => (string) cfg('turnstile.secretKey', '') !== '', 'ready' => turnstile_ready(), 'saved' => ($ts['siteKey'] ?? '') !== ''],
        'today' => $pick($sum($today)), 'days30' => $pick($sum($from)),
        'budget' => ['day' => $use['day'] + ['costCents' => $rand($use['day']['costMc']), 'heldCents' => $rand($use['day']['heldMc'])], 'month' => $use['month'] + ['costCents' => $rand($use['month']['costMc']), 'heldCents' => $rand($use['month']['heldMc'])],
            'state' => aig_budget_state($g)],
        'blocks' => array_map(fn($b) => ['id' => $b['id'], 'kind' => $b['kind'], 'label' => $b['label'], 'reason' => $b['reason'], 'createdAt' => $b['created_at'], 'expiresAt' => $b['expires_at']],
            rows('SELECT * FROM ai_blocks WHERE lifted_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 100', [now_iso()])),
        'log' => rows('SELECT at, kind, network, session, detail FROM ai_guard_log ORDER BY id DESC LIMIT 60'),
        'sessions' => (int) val('SELECT count(*) FROM ai_sessions WHERE expires_at > ?', [now_iso()]),
    ];
}
function aig_lift(string $id, array $u): bool
{
    $n = affected('UPDATE ai_blocks SET lifted_at = ?, lifted_by = ? WHERE id = ? AND lifted_at IS NULL', [now_iso(), $u['id'], $id]);
    if ($n) audit('ai.guard_unblocked', ['actor' => $u, 'entityType' => 'site_setting', 'entityId' => 'aiguard', 'details' => ['block' => $id]]);
    return $n > 0;
}
// Housekeeping (the retention job): expired sessions after a day, the log after 30 days.
function aig_prune(): void
{
    q('DELETE FROM ai_sessions WHERE expires_at < ?', [iso_in(-86400)]);
    q('DELETE FROM ai_reservations WHERE expires_at < ?', [time() - 3600]);
    q('DELETE FROM ai_guard_log WHERE at < ?', [iso_in(-30 * 86400)]);
    q('DELETE FROM ai_blocks WHERE expires_at < ?', [iso_in(-30 * 86400)]);
    q('DELETE FROM ai_guard_stats WHERE day < ?', [an_day(time() - 400 * 86400)]);
}
