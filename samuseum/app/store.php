<?php
/* Contributor accounts, submissions, one-time links, rate limits and email. Everything is a JSON file under /data. */

function read_json(string $path): ?array {
    $file = ROOT . "/data/$path";
    $data = is_file($file) ? json_decode((string)file_get_contents($file), true) : null;
    return is_array($data) ? $data : null;
}
function write_json(string $path, array $data): void {
    $json = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT | JSON_INVALID_UTF8_SUBSTITUTE);
    if (!save_file($path, $json)) throw new RuntimeException('Could not save. Make the data folder writable (755) in cPanel.');
}
function valid_id(string $id): bool { return (bool)preg_match('/^[a-f0-9]{12}$/', $id); }
function new_id(): string { return bin2hex(random_bytes(6)); }

/* ---------- People ---------- */

function owner(): ?array {
    $email = strtolower(trim((string)cfg('editor_email')));
    $password = (string)cfg('studio_password');
    if ($email === '' || mb_strlen($password) < 10) return null;
    return ['id' => 'owner', 'name' => cfg('editor_name') ?: 'The editor', 'email' => $email, 'role' => 'owner', 'status' => 'approved', 'confirmed' => true, 'about' => '', 'password' => $password];
}
function people(): array {
    $all = [];
    foreach (glob(ROOT . '/data/people/*.json') ?: [] as $file) {
        $person = read_json('people/' . basename($file));
        if ($person) $all[$person['id']] = $person;
    }
    uasort($all, fn($a, $b) => strcmp($b['created'], $a['created']));
    return $all;
}
function person(string $id): ?array {
    if ($id === 'owner') return owner();
    return valid_id($id) ? read_json("people/$id.json") : null;
}
function person_by_email(string $email): ?array {
    $email = strtolower(trim($email));
    $owner = owner();
    if ($owner && $owner['email'] === $email) return $owner;
    foreach (people() as $person) if ($person['email'] === $email) return $person;
    return null;
}
function save_person(array $person): void { write_json("people/{$person['id']}.json", $person); }
function password_ok(?array $person, string $password): bool {
    if ($person && $person['role'] === 'owner') return hash_equals(hash('sha256', $person['password']), hash('sha256', $password));
    /* Unknown addresses take as long as known ones, so the form does not reveal who has an account. */
    $hash = $person['password'] ?? '$2y$10$.SeDb8FV3xwnoYv9hmNR4eOsjnbk8/lJGoEAHz65vLOq4Smdkjru6';
    return password_verify($password, $hash) && $person !== null;
}
function is_editor(array $person): bool { return in_array($person['role'], ['owner', 'editor'], true) && $person['status'] === 'approved'; }

/* ---------- Submissions ---------- */

const STATUS = ['draft' => 'Draft', 'submitted' => 'In review', 'changes' => 'Changes requested', 'declined' => 'Declined', 'published' => 'Published'];

function items(): array {
    static $all;
    if ($all !== null) return $all;
    $all = [];
    foreach (glob(ROOT . '/data/items/*.json') ?: [] as $file) {
        $item = read_json('items/' . basename($file));
        if ($item) $all[$item['id']] = $item;
    }
    uasort($all, fn($a, $b) => strcmp($b['updated'], $a['updated']));
    return $all;
}
function item(string $id): ?array { return valid_id($id) ? read_json("items/$id.json") : null; }
function save_item(array $item): void { $item['updated'] = date('c'); write_json("items/{$item['id']}.json", $item); }
function new_item(string $kind, array $author): array {
    return [
        'id' => new_id(), 'kind' => $kind, 'status' => 'draft',
        'author_id' => $author['id'], 'author_name' => $author['role'] === 'owner' ? '' : $author['name'],
        'used_ai' => false, 'slug' => '', 'fields' => blank_fields($kind), 'live' => null, 'audit' => null,
        'note' => '', 'created' => date('c'), 'updated' => date('c'), 'submitted' => '', 'published' => '',
    ];
}
function blank_fields(string $kind): array {
    if ($kind === 'day') return ['day' => '', 'year' => '', 'title' => '', 'text' => '', 'source' => ''];
    if ($kind === 'article') return ['title' => '', 'form' => '', 'summary' => '', 'disputed' => '', 'body' => '', 'sources' => [], 'art' => 'default', 'image' => '', 'credit' => ''];
    return ['title' => '', 'years' => '', 'order' => '', 'summary' => '', 'figure' => '', 'disputed' => '', 'body' => '', 'sources' => [], 'art' => 'default', 'image' => '', 'credit' => ''];
}
/* Changes whenever the text changes, so an old safety check can never cover new words. */
function fingerprint(array $item): string { return hash('sha256', json_encode([$item['kind'], $item['fields']], JSON_INVALID_UTF8_SUBSTITUTE)); }

function field_errors(string $kind, array $f): array {
    $errors = [];
    if ($f['title'] === '') $errors[] = 'Add a title.';
    if ($kind === 'day') {
        if (!preg_match('/^(\d\d)-(\d\d)$/', $f['day'], $m) || !checkdate((int)$m[1], (int)$m[2], 2000)) $errors[] = 'Choose a real day and month.';
        if (!preg_match('/^\d{3,4}$/', (string)$f['year']) || (int)$f['year'] > (int)date('Y')) $errors[] = 'Enter the year it happened, such as 1976.';
        if ($f['text'] === '') $errors[] = 'Say what happened, in one or two sentences.';
        if ($f['source'] === '') $errors[] = 'Add a link to a source, starting with https://';
        return $errors;
    }
    if ($kind === 'article' && !in_array($f['form'], FORMS, true)) $errors[] = 'Say what kind of article it is.';
    if ($kind === 'story' && $f['years'] === '') $errors[] = 'Say which years it covers.';
    if ($kind === 'story' && !preg_match('/^\d{1,4}$/', (string)$f['order'])) $errors[] = 'Enter the year it began, in digits.';
    if ($f['summary'] === '') $errors[] = 'Add a one-sentence summary.';
    if (mb_strlen($f['body']) < 200) $errors[] = 'The text is too short to publish.';
    if (!$f['sources']) $errors[] = 'Add at least one source.';
    if ($f['image'] !== '' && $f['credit'] === '') $errors[] = 'Say who took the photograph.';
    return $errors;
}
function make_slug(string $title, string $id): string {
    $ascii = strtolower(iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $title) ?: '');
    $slug = trim(substr(trim(preg_replace('/[^a-z0-9]+/', '-', $ascii), '-'), 0, 60), '-') ?: 'piece';
    $taken = isset(stories()[$slug]) || isset(articles()[$slug]) || in_array($slug, array_column(items(), 'slug'), true);
    return $taken ? "$slug-" . substr($id, 0, 4) : $slug;
}
function publish_item(array $item, string $checkedBy): array {
    $live = $item['fields'] + ['by' => $item['author_name'], 'used_ai' => $item['used_ai'], 'checked_by' => $checkedBy];
    if ($item['kind'] === 'article') $live['date'] = pieces('article')[$item['slug']]['date'] ?? date('Y-m-d');   /* A corrected article keeps its first date. */
    if ($item['kind'] !== 'day' && $item['slug'] === '') $item['slug'] = make_slug($item['fields']['title'], $item['id']);
    return ['live' => $live, 'status' => 'published', 'note' => '', 'published' => date('c')] + $item;
}

/* ---------- One-time links ---------- */

function make_token(string $personId, string $purpose, int $hours): string {
    $token = bin2hex(random_bytes(24));
    write_json('tokens/' . hash('sha256', $token) . '.json', ['person' => $personId, 'purpose' => $purpose, 'expires' => time() + $hours * 3600]);
    return $token;
}
function check_token(string $token, string $purpose): ?array {
    $data = read_json('tokens/' . hash('sha256', $token) . '.json');
    return $data && $data['purpose'] === $purpose && $data['expires'] > time() ? person($data['person']) : null;
}
function end_token(string $token): void { @unlink(ROOT . '/data/tokens/' . hash('sha256', $token) . '.json'); }

/* ---------- Rate limits: true when the caller may go ahead ---------- */

function allowed(string $what, int $max, int $minutes): bool {
    $file = 'limits/' . hash('sha256', $what) . '.json';
    $recent = array_values(array_filter(read_json($file) ?? [], fn($t) => $t > time() - $minutes * 60));
    if (count($recent) >= $max) return false;
    write_json($file, [...$recent, time()]);
    return true;
}
/* Clears used-up links and old rate-limit records. */
function tidy(): void {
    foreach (['tokens', 'limits'] as $dir)
        foreach (glob(ROOT . "/data/$dir/*.json") ?: [] as $file) if (filemtime($file) < time() - 8 * 86400) @unlink($file);
}
function visitor(): string { return $_SERVER['REMOTE_ADDR'] ?? 'unknown'; }

/* ---------- Email ---------- */

function send_mail(string $to, string $subject, string $text): bool {
    if ($to === '' || preg_match('/[\r\n]/', $to . $subject)) return false;
    $host = preg_replace('/^www\./', '', (string)parse_url(cfg('site_url'), PHP_URL_HOST));
    $headers = ['From' => cfg('site_name') . " <no-reply@$host>", 'Content-Type' => 'text/plain; charset=utf-8'];
    if (cfg('email')) $headers['Reply-To'] = cfg('email');
    return @mail($to, '=?UTF-8?B?' . base64_encode($subject) . '?=', $text . "\n\n" . cfg('site_name') . "\n" . cfg('site_url'), $headers);
}
function site_link(string $path): string { return rtrim(cfg('site_url'), '/') . $path; }
