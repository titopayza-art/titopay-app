<?php
const ROOT = __DIR__ . '/..';
date_default_timezone_set('Africa/Johannesburg');

function cfg(string $k) { static $c; $c ??= require ROOT . '/config.php'; return $c[$k] ?? null; }
function h($s): string { return htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8'); }
function asset(string $p): string { return "/assets/$p?v=" . @filemtime(ROOT . "/assets/$p"); }
function excerpt(string $s, int $n): string { return mb_strlen($s) <= $n ? $s : rtrim(preg_replace('/\s+\S*$/u', '', mb_substr($s, 0, $n)), ' ,.;:') . '…'; }

/* ---------- Exhibits and articles: header lines, a blank line, then the text ---------- */
function parse_story(string $raw): array {
    $raw = trim(str_replace(["\r\n", "\r"], "\n", $raw));
    $raw = trim(preg_replace('/^```\w*\n|\n```$/', '', $raw));
    [$head, $body] = array_pad(preg_split('/\n\s*\n/', $raw, 2), 2, '');
    $s = ['title' => '', 'form' => '', 'date' => '', 'years' => '', 'order' => 9999, 'art' => '', 'image' => '', 'credit' => '', 'summary' => '', 'figure' => '', 'disputed' => '', 'checked_by' => '', 'status' => 'draft', 'sources' => [], 'body' => trim($body)];
    foreach (explode("\n", $head) as $l) {
        if (!preg_match('/^\**([a-z_ ]+?)\**\s*:\**\s*(.*)$/i', trim($l), $m)) continue;
        $k = str_replace(' ', '_', strtolower($m[1])); $v = trim($m[2]);
        if ($k === 'source') { [$t, $u] = array_pad(array_map('trim', explode('|', $v, 2)), 2, ''); $s['sources'][] = ['t' => $t, 'u' => preg_match('~^https?://~i', $u) ? $u : '']; }
        elseif ($k !== 'sources' && $k !== 'body' && isset($s[$k])) $s[$k] = $v;
    }
    $s['order'] = (int)(preg_match('/-?\d+/', (string)$s['order'], $m) ? $m[0] : 9999);
    if (!is_file(ROOT . '/assets/art/' . basename($s['art']) . '.svg')) $s['art'] = 'default';
    if ($s['image'] && !preg_match('/^[a-f0-9]{16}\.(jpg|png|webp)$/', $s['image'])) $s['image'] = '';
    return $s;
}
/* What ships with the site, plus everything published from Studio. A Studio version replaces a shipped one with the same slug. */
function pieces(string $kind): array {
    static $all = [];
    if (isset($all[$kind])) return $all[$kind];
    $list = [];
    foreach (glob(ROOT . '/content/' . ($kind === 'article' ? 'articles' : 'stories') . '/*.txt') ?: [] as $f) {
        $slug = basename($f, '.txt');
        $list[$slug] = parse_story(file_get_contents($f)) + ['slug' => $slug, 'kind' => $kind, 'by' => '', 'used_ai' => true];
    }
    foreach (items() as $it) if ($it['kind'] === $kind && $it['live']) $list[$it['slug']] = ($kind === 'article' ? ['years' => $list[$it['slug']]['years'] ?? ''] : []) + $it['live'] + ['slug' => $it['slug'], 'kind' => $kind, 'years' => '', 'figure' => '', 'form' => '', 'date' => ''];
    return $all[$kind] = $list;
}
/* Exhibits, in the order the history happened. */
function stories(): array {
    $all = pieces('story');
    uasort($all, fn($a, $b) => (int)$a['order'] <=> (int)$b['order'] ?: strcmp($a['title'], $b['title']));
    return $all;
}
/* Articles, newest first. */
function articles(): array {
    $all = pieces('article');
    uasort($all, fn($a, $b) => strcmp($b['date'], $a['date']) ?: strcmp($a['title'], $b['title']));
    return $all;
}
/* Profiles with life dates, grouped by year of birth and oldest first. */
const PERIODS = ['kingdoms' => ['Kingdoms and conquest', 1850], 'union' => ['Mines, Union and the first organisers', 1900], 'apartheid' => ['Apartheid and the people who fought it', 1930], 'later' => ['The last years of apartheid, and after', 9999]];
function born(array $s): int { return preg_match('/\d{4}/', $s['years'], $m) ? (int)$m[0] : 0; }
function profiles(): array {
    $all = array_filter(articles(), fn($a) => $a['form'] === 'Profile' && born($a));
    uasort($all, fn($a, $b) => born($a) <=> born($b) ?: strcmp($a['title'], $b['title']));
    $groups = array_fill_keys(array_keys(PERIODS), []);
    foreach ($all as $slug => $a) foreach (PERIODS as $k => [, $before]) if (born($a) < $before) { $groups[$k][$slug] = $a; break; }
    return array_filter($groups);
}
const FORMS = ['Profile', 'Explainer', 'Heritage news', 'Opinion'];
function piece_path(string $kind, string $slug): string { return ($kind === 'article' ? '/article/' : '/exhibit/') . $slug; }
function story_img(array $s): string { return $s['image'] ? "/uploads/{$s['image']}" : asset("art/{$s['art']}.svg"); }
function inline(string $t): string {
    $t = h($t);
    $t = preg_replace('/\*\*(.+?)\*\*/u', '<strong>$1</strong>', $t);
    $t = preg_replace('/(?<!\w)\*(\S.*?)\*(?!\w)/u', '<em>$1</em>', $t);
    $t = preg_replace('~\[([^\]]+)\]\((https?://[^)\s]+)\)~', '<a href="$2" rel="noopener">$1</a>', $t);
    return preg_replace('~\[([^\]]+)\]\((/[a-z][a-z0-9/-]*)\)~', '<a href="$2">$1</a>', $t);   /* Links to other pages of the museum. */
}
function plain(string $t): string { return preg_replace(['/\*+/', '~\[([^\]]+)\]\([^)]*\)~'], ['', '$1'], $t); }
function prose(string $b): string {
    $o = '';
    foreach (preg_split('/\n\s*\n/', trim($b)) as $p) {
        $p = trim($p); if ($p === '') continue;
        if (preg_match('/^#+\s*(.+)$/u', $p, $m)) $o .= '<h2>' . inline($m[1]) . '</h2>';
        elseif ($p[0] === '>') { $l = array_map(fn($x) => trim(ltrim($x, '> ')), explode("\n", $p)); $by = count($l) > 1 ? array_pop($l) : ''; $o .= '<blockquote><p>' . inline(implode(' ', $l)) . '</p>' . ($by ? '<cite>' . inline($by) . '</cite>' : '') . '</blockquote>'; }
        elseif (preg_match('/^[-*] /', $p)) $o .= '<ul>' . implode('', array_map(fn($x) => '<li>' . inline(preg_replace('/^[-*] /', '', trim($x))) . '</li>', explode("\n", $p))) . '</ul>';
        else $o .= '<p>' . inline(str_replace("\n", ' ', $p)) . '</p>';
    }
    return $o;
}

/* ---------- Today in History: MM-DD|year|title|text|source (source optional) ---------- */
function parse_events(string $raw, array &$errors = []): array {
    $o = [];
    foreach (preg_split('/\R/', $raw) as $n => $l) {
        $l = trim($l); if ($l === '' || $l[0] === '#' || str_starts_with($l, '```')) continue;
        $p = array_map('trim', explode('|', $l)); $line = 'Line ' . ($n + 1) . ': ';
        if (count($p) < 4) { $errors[] = $line . 'needs four parts separated by | characters.'; continue; }
        if (!preg_match('/^(\d\d)-(\d\d)$/', $p[0], $m) || !checkdate((int)$m[1], (int)$m[2], 2000)) { $errors[] = $line . 'the date must be month-day, such as 06-16.'; continue; }
        if (!preg_match('/^\d{3,4}$/', $p[1]) || (int)$p[1] > (int)date('Y')) { $errors[] = $line . 'the year must be a past year, such as 1976.'; continue; }
        if ($p[2] === '' || $p[3] === '') { $errors[] = $line . 'the title and text cannot be empty.'; continue; }
        $o[] = ['day' => $p[0], 'year' => (int)$p[1], 'title' => $p[2], 'text' => $p[3], 'source' => preg_match('~^https?://~i', $p[4] ?? '') ? $p[4] : ''];
    }
    return $o;
}
function events(): array {
    static $e; if ($e !== null) return $e;
    $e = [];
    foreach (parse_events(file_get_contents(ROOT . '/content/events.txt')) as $x) $e[$x['day']][] = $x + ['by' => ''];
    foreach (items() as $it) if ($it['kind'] === 'day' && $it['live']) $e[$it['live']['day']][] = $it['live'];
    ksort($e);
    foreach ($e as &$d) usort($d, fn($a, $b) => $a['year'] <=> $b['year']);
    return $e;
}
function day_label(string $md): string { return (int)substr($md, 3) . ' ' . date('F', mktime(0, 0, 0, (int)substr($md, 0, 2), 1, 2000)); }
function shift_day(string $md, int $n): string { return (new DateTime("2000-$md"))->modify("$n day")->format('m-d'); }
/* The day itself, or the next day that has an entry, so the page is never empty and never pretends. */
function nearest_day(string $md): string { $e = events(); for ($i = 0; $i < 366; $i++, $md = shift_day($md, 1)) if (isset($e[$md])) return $md; return $md; }

/* ---------- Files ---------- */
function save_file(string $path, string $data): bool {
    $f = ROOT . "/data/$path"; if (!is_dir(dirname($f)) && !@mkdir(dirname($f), 0755, true)) return false;
    $t = $f . '.' . bin2hex(random_bytes(4)) . '.tmp';
    if (@file_put_contents($t, $data) !== strlen($data)) { @unlink($t); return false; }
    return rename($t, $f);
}

/* ---------- Payfast ---------- */
function pf_on(): bool { $p = cfg('payfast'); return $p['merchant_id'] !== '' && $p['merchant_key'] !== ''; }
function pf_host(): string { return cfg('payfast')['sandbox'] ? 'https://sandbox.payfast.co.za' : 'https://www.payfast.co.za'; }
function pf_string(array $d, bool $skipEmpty): string {
    $o = [];
    foreach ($d as $k => $v) { if ($k === 'signature') continue; $v = $skipEmpty ? trim((string)$v) : (string)$v; if ($skipEmpty && $v === '') continue; $o[] = $k . '=' . urlencode($v); }
    return implode('&', $o);
}
function pf_sign(array $d, bool $skipEmpty): string {
    $s = pf_string($d, $skipEmpty); $pp = trim(cfg('payfast')['passphrase']);
    return md5($pp !== '' ? "$s&passphrase=" . urlencode($pp) : $s);
}
function pf_form(string $amount, bool $monthly): ?array {
    $id = 'SAM' . date('ymd') . bin2hex(random_bytes(6));
    if (!save_file("donations/$id.json", json_encode(['id' => $id, 'amount' => $amount, 'monthly' => $monthly, 'started' => date('c'), 'payments' => []]))) return null;
    $u = rtrim(cfg('site_url'), '/'); $p = cfg('payfast');
    $d = ['merchant_id' => $p['merchant_id'], 'merchant_key' => $p['merchant_key'], 'return_url' => "$u/donate/thanks", 'cancel_url' => "$u/donate?cancelled=1", 'notify_url' => "$u/donate/notify",
        'm_payment_id' => $id, 'amount' => $amount, 'item_name' => cfg('site_name') . ($monthly ? ' monthly donation' : ' donation')];
    if ($monthly) $d += ['subscription_type' => '1', 'billing_date' => date('Y-m-d'), 'recurring_amount' => $amount, 'frequency' => '3', 'cycles' => '0'];
    $d['signature'] = pf_sign($d, true);
    return $d;
}
/* Payfast calls this server-to-server. A donation is recorded only when all four checks pass. */
function pf_notify(array $post, ?callable $confirm = null): string {
    $post = array_map(fn($v) => is_string($v) ? $v : '', $post);
    if (!pf_on() || !hash_equals(pf_sign($post, false), $post['signature'] ?? '')) return 'bad signature';
    if (($post['merchant_id'] ?? '') !== (string)cfg('payfast')['merchant_id']) return 'wrong merchant';
    $id = $post['m_payment_id'] ?? '';
    if (!preg_match('/^SAM[a-f0-9]{18}$/', $id) || !is_file($f = ROOT . "/data/donations/$id.json")) return 'unknown donation';
    $d = json_decode(file_get_contents($f), true);
    if (!is_array($d) || abs((float)$d['amount'] - (float)($post['amount_gross'] ?? 0)) > 0.01) return 'wrong amount';
    $confirm ??= function (string $body): bool {
        $c = curl_init(pf_host() . '/eng/query/validate');
        curl_setopt_array($c, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $body, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 20]);
        $r = curl_exec($c); return is_string($r) && trim(strtok($r, "\n")) === 'VALID';
    };
    if (!$confirm(pf_string($post, false))) return 'not confirmed by Payfast';
    if (($post['payment_status'] ?? '') === 'COMPLETE') {
        $lock = fopen(ROOT . '/data/donations/.lock', 'c'); flock($lock, LOCK_EX);
        $d = json_decode(file_get_contents($f), true);
        $d['payments'][(string)$post['pf_payment_id']] = ['amount' => $post['amount_gross'], 'at' => date('c')];
        $ok = save_file("donations/$id.json", json_encode($d)); flock($lock, LOCK_UN);
        if (!$ok) return 'could not save';
    }
    return 'ok';
}
