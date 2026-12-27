<?php
/* Studio: where contributors write and editors review. Each screen is a function; every change arrives as a POST with a token. */

class Refused extends RuntimeException {}

function studio(string $path): void {
    session_set_cookie_params(['httponly' => true, 'samesite' => 'Lax', 'path' => '/studio', 'secure' => ($_SERVER['HTTPS'] ?? '') === 'on' || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https']);
    session_name('samuseum');
    session_start();
    $_SESSION['csrf'] ??= bin2hex(random_bytes(16));

    if (!owner()) { door('Studio is switched off', '<p>Open config.php and fill in editor_email and a studio_password of at least 10 characters.</p>'); return; }

    $me = signed_in();
    $error = '';
    if ($_SERVER['REQUEST_METHOD'] === 'POST') {
        try {
            if (!hash_equals($_SESSION['csrf'], input('csrf'))) throw new Refused('This form had expired, or the upload was too large. Please try again.');
            $me ? handle($me, input('do')) : handle_guest(input('do'));
        } catch (Refused $e) { $error = $e->getMessage(); http_response_code(422); }
        catch (RuntimeException $e) { $error = $e->getMessage(); http_response_code(500); error_log('samuseum: ' . $error); }
    }

    if (in_array($path, ['/reset', '/confirm'], true)) { $path === '/reset' ? view_reset($error) : confirm_email(); return; }
    if (!$me) {
        match ($path) { '/join' => view_join($error), '/forgot' => view_forgot($error), default => view_sign_in($error) };
        return;
    }
    if ($me['status'] !== 'approved' && $path !== '/account') { view_waiting($me); return; }

    $editor = is_editor($me);
    $screen = match (true) {
        $path === '' => fn() => $editor ? view_review($me, $error) : view_work($me, $error),
        $path === '/work' => fn() => view_work($me, $error),
        $path === '/copilot' => fn() => view_copilot($me, $error),
        $path === '/edit' => fn() => view_edit($me, $error),
        $path === '/item' => fn() => view_item($me, $error),
        $path === '/account' => fn() => view_account($me, $error),
        $path === '/published' && $editor => fn() => view_published($me),
        $path === '/people' && $editor => fn() => view_people($me, $error),
        $path === '/donations' && $me['role'] === 'owner' => fn() => view_donations($me),
        default => function () use ($me) { http_response_code(404); frame($me, 'Not found', '', '<p>This page does not exist, or you do not have access to it. <a href="/studio">Go to the start</a></p>'); },
    };
    $screen();
}

/* ---------- Helpers ---------- */

function input(string $name, int $max = 200): string {
    $value = $_POST[$name] ?? '';
    return is_string($value) ? mb_substr(trim(str_replace("\r\n", "\n", mb_scrub($value))), 0, $max) : '';
}
function query(string $name): string { return is_string($_GET[$name] ?? null) ? $_GET[$name] : ''; }
function line(string $name, int $max = 200): string { return preg_replace('/\s+/u', ' ', input($name, $max)); }
function web_link(string $url): string { return preg_match('~^https?://[^\s<>"]+$~i', trim($url)) ? trim($url) : ''; }
function go(string $path, string $message = ''): never {
    if ($message !== '') $_SESSION['message'] = $message;
    header("Location: $path", true, 303);
    exit;
}
function session_stamp(array $person): string { return hash('sha256', $person['password']); }
function signed_in(): ?array {
    $person = person((string)($_SESSION['person'] ?? ''));
    if (!$person || in_array($person['status'], ['declined', 'suspended'], true)) return null;
    return hash_equals(session_stamp($person), (string)($_SESSION['stamp'] ?? '')) ? $person : null;
}
function start_session_for(array $person): void {
    session_regenerate_id(true);
    $_SESSION = ['csrf' => bin2hex(random_bytes(16)), 'person' => $person['id'], 'stamp' => session_stamp($person)];
}
function check_password(string $password): string {
    if (mb_strlen($password) < 10) throw new Refused('Use a password of at least 10 characters.');
    if (strlen($password) > 72) throw new Refused('Use a shorter password.');
    return password_hash($password, PASSWORD_BCRYPT);
}
/* The item named in the request, if this person may see it. */
function my_item(array $me, string $id): array {
    $item = item($id);
    if (!$item || (!is_editor($me) && $item['author_id'] !== $me['id'])) throw new Refused('That piece could not be found.');
    return $item;
}
function can_edit(array $me, array $item): bool {
    return is_editor($me) || ($item['author_id'] === $me['id'] && in_array($item['status'], ['draft', 'changes'], true));
}
function need_editor(array $me): void { if (!is_editor($me)) throw new Refused('Only an editor can do that.'); }
function need_owner(array $me): void { if ($me['role'] !== 'owner') throw new Refused('Only the main editor can do that.'); }

/* ---------- Actions before signing in ---------- */

function handle_guest(string $do): void {
    if ($do === 'sign-in') {
        $email = strtolower(line('email'));
        if (!allowed('sign-in ' . visitor(), 20, 15) || !allowed("sign-in $email", 50, 15)) throw new Refused('Too many attempts. Wait 15 minutes and try again.');
        $person = person_by_email($email);
        if (!password_ok($person, (string)($_POST['password'] ?? ''))) throw new Refused('That email address and password do not match.');
        if (in_array($person['status'], ['declined', 'suspended'], true)) throw new Refused('This account is closed. Contact the museum if you think this is a mistake.');
        start_session_for($person);
        tidy();
        go('/studio');
    }
    if ($do === 'join') {
        if (input('website') !== '') go('/studio/join?done=1');   /* Hidden field: only bots fill it in. */
        $name = line('name', 80);
        $email = strtolower(line('email'));
        $about = input('about', 1500);
        if (mb_strlen($name) < 2 || preg_match('~https?:|[<>@]~i', $name)) throw new Refused('Enter your name as you want it credited.');
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) throw new Refused('Enter a valid email address.');
        if (mb_strlen($about) < 30) throw new Refused('Tell us a little more about yourself, at least a sentence or two.');
        if (input('agree') !== '1') throw new Refused('Please agree to the terms for contributors.');
        $hash = check_password((string)($_POST['password'] ?? ''));
        if (!allowed('join ' . visitor(), 5, 60)) throw new Refused('Too many applications from this connection. Try again in an hour.');

        /* The screen looks the same either way, so it does not reveal who already has an account. */
        if (person_by_email($email)) {
            send_mail($email, 'You already have an account', "Someone, probably you, applied to contribute with this address. You already have an account.\n\nSign in or reset your password: " . site_link('/studio'));
            go('/studio/join?done=1');
        }
        $person = ['id' => new_id(), 'name' => $name, 'email' => $email, 'password' => $hash, 'about' => $about, 'role' => 'contributor', 'status' => 'pending', 'confirmed' => false, 'created' => date('c')];
        save_person($person);
        send_mail($email, 'Confirm your email address', "Hello $name\n\nThank you for applying to write for the museum. Please confirm this address:\n" . site_link('/studio/confirm?token=' . make_token($person['id'], 'confirm', 168)) . "\n\nAn editor will read your application and we will email you the answer.");
        send_mail(owner()['email'], 'New contributor application', "$name has applied to contribute.\n\nRead the application: " . site_link('/studio/people'));
        go('/studio/join?done=1');
    }
    if ($do === 'forgot') {
        $email = strtolower(line('email'));
        if (!allowed('forgot ' . visitor(), 5, 60)) throw new Refused('Too many requests. Try again in an hour.');
        $person = person_by_email($email);
        if ($person && $person['role'] !== 'owner' && in_array($person['status'], ['pending', 'approved'], true)) {
            send_mail($email, 'Reset your password', "Use this link within two hours to choose a new password:\n" . site_link('/studio/reset?token=' . make_token($person['id'], 'reset', 2)) . "\n\nIf you did not ask for this, ignore this email.");
        }
        go('/studio/forgot?done=1');
    }
    if ($do === 'reset') { reset_password(); }
    throw new Refused('Please sign in first.');
}
function reset_password(): never {
    $token = input('token');
    $person = check_token($token, 'reset');
    if (!$person || $person['role'] === 'owner') throw new Refused('This link has expired or was already used. Ask for a new one.');
    $person['password'] = check_password((string)($_POST['password'] ?? ''));
    $person['confirmed'] = true;
    save_person($person);
    end_token($token);
    $_SESSION = ['csrf' => bin2hex(random_bytes(16))];
    go('/studio', 'Your password has been changed. Sign in with the new one.');
}
function confirm_email(): void {
    $token = query('token');
    $person = check_token($token, 'confirm');
    if ($person) { save_person(['confirmed' => true] + $person); end_token($token); }
    door($person ? 'Email address confirmed' : 'This link has expired', $person ? '<p>Thank you. We will email you when an editor has read your application.</p>' : '<p>It may already have been used. You can still sign in.</p><p><a href="/studio">Sign in</a></p>');
}

/* ---------- Actions after signing in ---------- */

function handle(array $me, string $do): void {
    if ($do === 'sign-out') { $_SESSION = []; session_destroy(); go('/studio'); }
    if ($do === 'reset') reset_password();
    if ($do === 'password') {
        need_contributor_account($me);
        if (!allowed("password {$me['id']}", 10, 15)) throw new Refused('Too many attempts. Wait 15 minutes.');
        if (!password_ok($me, (string)($_POST['current'] ?? ''))) throw new Refused('Your current password is not right.');
        $me['password'] = check_password((string)($_POST['password'] ?? ''));
        save_person($me);
        start_session_for($me);
        go('/studio/account', 'Password changed.');
    }
    if ($do === 'close-account') {
        need_contributor_account($me);
        if (!password_ok($me, (string)($_POST['current'] ?? ''))) throw new Refused('Your password is not right, so the account was not closed.');
        foreach (items() as $item) if ($item['author_id'] === $me['id'] && !$item['live']) @unlink(ROOT . "/data/items/{$item['id']}.json");
        @unlink(ROOT . "/data/people/{$me['id']}.json");
        $_SESSION = ['csrf' => bin2hex(random_bytes(16))];
        go('/studio', 'Your account is closed.');
    }
    if ($me['status'] !== 'approved') throw new Refused('Your application has not been approved yet.');

    match ($do) {
        'save', 'submit' => action_save($me, $do === 'submit'),
        'withdraw' => action_withdraw($me),
        'delete' => action_delete($me),
        'import' => action_import($me),
        'publish', 'return', 'decline', 'unpublish' => action_decide($me, $do),
        'audit-auto', 'audit-paste' => action_audit($me, $do),
        'person' => action_person($me),
        default => throw new Refused('That action is not available.'),
    };
}
function need_contributor_account(array $me): void { if ($me['role'] === 'owner') throw new Refused('The main editor’s details are set in config.php.'); }

function kind_from(string $value): string { return in_array($value, ['day', 'article'], true) ? $value : 'story'; }
function read_fields(string $kind, array $before): array {
    if ($kind === 'day') {
        return ['day' => sprintf('%02d-%02d', (int)input('month'), (int)input('dom')), 'year' => (int)input('year') ?: '', 'title' => line('title', 120), 'text' => line('text', 700), 'source' => web_link(input('source', 500))];
    }
    $sources = [];
    foreach (array_slice(array_filter(array_map('trim', explode("\n", input('sources', 5000)))), 0, 20) as $row) {
        [$name, $url] = array_pad(array_map('trim', explode('|', $row, 2)), 2, '');
        if ($url === '' && web_link($name)) $url = $name;
        $sources[] = ['t' => $name, 'u' => web_link($url)];
    }
    $image = input('remove_photo') === '1' ? '' : $before['image'];
    $upload = $_FILES['photo'] ?? null;
    if ($upload && $upload['error'] !== UPLOAD_ERR_NO_FILE) $image = save_photo($upload);
    $fields = [
        'title' => line('title', 120), 'form' => in_array(input('form'), FORMS, true) ? input('form') : '', 'years' => line('years', 60), 'order' => line('order', 4), 'summary' => line('summary', 300),
        'figure' => line('figure', 200), 'disputed' => line('disputed', 800), 'body' => input('body', 20000), 'sources' => $sources,
        'art' => in_array(input('art'), drawings(), true) ? input('art') : 'default', 'image' => $image, 'credit' => line('credit', 200),
    ];
    return array_intersect_key($fields, blank_fields($kind));
}
function save_photo(array $upload): string {
    if ($upload['error'] !== UPLOAD_ERR_OK || $upload['size'] > 4 * 1024 * 1024 || !is_uploaded_file($upload['tmp_name'])) throw new Refused('The photograph must be under 4 MB. Please choose it again.');
    $type = @getimagesize($upload['tmp_name'])[2] ?? 0;
    $extension = [IMAGETYPE_JPEG => 'jpg', IMAGETYPE_PNG => 'png', IMAGETYPE_WEBP => 'webp'][$type] ?? throw new Refused('The photograph must be a JPG, PNG or WebP file. Please choose it again.');
    $name = bin2hex(random_bytes(8)) . ".$extension";
    if (!move_uploaded_file($upload['tmp_name'], ROOT . "/uploads/$name")) throw new RuntimeException('Could not save the photograph. Make the uploads folder writable (755) in cPanel.');
    return $name;
}
function drawings(): array {
    $names = array_map(fn($f) => basename($f, '.svg'), glob(ROOT . '/assets/art/*.svg'));
    return array_values(array_diff($names, ['icon', 'shweshwe', 'hero']));
}
function action_save(array $me, bool $submit): never {
    $id = input('id');
    $kind = kind_from(input('kind'));
    if ($id !== '') {
        $item = my_item($me, $id);
        if (!can_edit($me, $item)) throw new Refused('This piece is being reviewed. Take it back first if you want to change it.');
    } else {
        $item = new_item($kind, $me);
        $slug = input('replaces');
        if ($slug !== '') {
            need_editor($me);
            if ($kind === 'day' || !isset(pieces($kind)[$slug])) throw new Refused('That piece could not be found.');
            foreach (items() as $other) if ($other['slug'] === $slug) throw new Refused('Someone has already started editing this piece. Open it from Published.');
            $item['slug'] = $slug;
            $item['author_name'] = pieces($kind)[$slug]['by'];
        }
    }
    $item['fields'] = read_fields($item['kind'], $item['fields']);
    $item['used_ai'] = input('used_ai') === '1';
    if ($item['fields']['title'] === '') throw new Refused('Add a title before saving.');
    if (!$submit) {
        if ($item['status'] === 'published' || $item['status'] === 'declined') $item['status'] = 'draft';
        save_item($item);
        go("/studio/edit?id={$item['id']}", $item['live'] ? 'Saved. The published version has not changed.' : 'Draft saved.');
    }
    $errors = field_errors($item['kind'], $item['fields']);
    if (!$item['fields']['title'] || $errors) throw new Refused('Not sent yet. ' . implode(' ', $errors));
    $item['status'] = 'submitted';
    $item['submitted'] = date('c');
    save_item($item);
    if (copilot_on() && allowed("audit {$me['id']}", 30, 60)) run_copilot([$item]);
    if (!is_editor($me)) send_mail(owner()['email'], 'New piece to review', "{$me['name']} sent “{$item['fields']['title']}”.\n\nReview it: " . site_link("/studio/item?id={$item['id']}"));
    go(is_editor($me) ? "/studio/item?id={$item['id']}" : '/studio/work', is_editor($me) ? '' : 'Sent for review. We will email you when an editor has read it.');
}
function action_withdraw(array $me): never {
    $item = my_item($me, input('id'));
    if ($item['status'] !== 'submitted') throw new Refused('An editor has already dealt with this piece.');
    save_item(['status' => 'draft'] + $item);
    go("/studio/edit?id={$item['id']}", 'Back in your drafts.');
}
function action_delete(array $me): never {
    $item = my_item($me, input('id'));
    if ($item['live']) throw new Refused('Take it off the site first.');
    if (!can_edit($me, $item)) throw new Refused('This piece is being reviewed.');
    @unlink(ROOT . "/data/items/{$item['id']}.json");
    go('/studio/work', 'Draft deleted.');
}
function action_import(array $me): never {
    $answer = input('answer', 40000);
    $kind = kind_from(input('kind'));
    if ($kind !== 'day') {
        $s = parse_story($answer);
        if ($s['title'] === '' || $s['body'] === '') throw new Refused('This does not follow the layout in the prompt. It needs a “title:” line, a blank line, then the text.');
        $item = new_item($kind, $me);
        $item['fields'] = array_intersect_key($s, $item['fields']);
        $item['fields']['image'] = '';
        if ($kind === 'story') $item['fields']['order'] = $s['order'] === 9999 ? '' : (string)$s['order'];
        elseif (!in_array($s['form'], FORMS, true)) $item['fields']['form'] = '';
        $item['used_ai'] = true;
        save_item($item);
        go("/studio/edit?id={$item['id']}", 'Copilot’s draft is below. Open every source and correct it before you send it.');
    }
    $errors = [];
    $rows = parse_events($answer, $errors);
    if ($errors) throw new Refused('Nothing was imported. ' . implode(' ', array_slice($errors, 0, 5)));
    if (!$rows) throw new Refused('No entries found. Paste Copilot’s answer, one event on each line.');
    if (count($rows) > 40) throw new Refused('Import up to 40 entries at a time.');
    foreach ($rows as $row) {
        $item = new_item('day', $me);
        $item['fields'] = $row;
        $item['used_ai'] = true;
        save_item($item);
    }
    go('/studio/work', count($rows) . ' drafts added. Check each one against its source, then send it.');
}
function action_audit(array $me, string $do): never {
    need_editor($me);
    $items = array_filter(array_map('item', array_filter(explode(',', input('ids', 2000)), 'valid_id')), fn($i) => $i && $i['status'] === 'submitted');
    if (!$items) throw new Refused('There is nothing to check.');
    $back = input('back') === 'item' ? '/studio/item?id=' . reset($items)['id'] : '/studio';
    if ($do === 'audit-auto') {
        if (!copilot_on()) throw new Refused('The automatic check is not set up.');
        if ($error = run_copilot($items)) throw new Refused($error);
        go($back, 'Copilot’s check is done.');
    }
    $results = read_audit(input('answer', 20000), $items, "Copilot, answer pasted by {$me['name']}");
    if (!$results) throw new Refused('No result found. Paste Copilot’s whole answer, including the codes. If the text changed since you copied the check, copy it again.');
    save_audits($results);
    go($back, count($results) . ' of ' . count($items) . ' checked.');
}
function action_decide(array $me, string $do): never {
    need_editor($me);
    $item = my_item($me, input('id'));
    $title = $item['fields']['title'];
    if ($do === 'unpublish') {
        if (!$item['live']) throw new Refused('It is not on the site.');
        save_item(['live' => null, 'status' => 'draft'] + $item);
        go("/studio/item?id={$item['id']}", 'Taken off the site.');
    }
    if ($item['status'] !== 'submitted') throw new Refused('This piece is not waiting for review.');
    if (!hash_equals(fingerprint($item), input('fingerprint'))) throw new Refused('The text changed while you were reading it. Read it again before deciding.');

    $author = person($item['author_id']);
    $tell = $author && $author['id'] !== $me['id'] ? $author['email'] : '';
    if ($do === 'publish') {
        $audit = current_audit($item);
        if (!$audit) throw new Refused('Run the Copilot check first.');
        if ($audit['verdict'] === 'unsafe') throw new Refused('Copilot marked this unsafe, so it cannot be published. Edit the text and check it again, or decline it.');
        if ($audit['verdict'] === 'review' && input('accept') !== '1') throw new Refused('Confirm that you have dealt with Copilot’s concerns.');
        if (input('checked') !== '1') throw new Refused('Confirm that you opened the sources and checked the facts.');
        if ($errors = field_errors($item['kind'], $item['fields'])) throw new Refused(implode(' ', $errors));
        $item = publish_item($item, line('checked_by', 120));
        save_item($item);
        $path = $item['kind'] === 'day' ? "/today?d={$item['fields']['day']}" : piece_path($item['kind'], $item['slug']);
        send_mail($tell, 'Your piece is published', "“{$title}” is now in the museum, with your name on it:\n" . site_link($path) . "\n\nThank you.");
        go("/studio/item?id={$item['id']}", 'Published.');
    }
    $note = input('note', 2000);
    if ($note === '') throw new Refused('Write a note so that the contributor knows why.');
    save_item(['status' => $do === 'return' ? 'changes' : 'declined', 'note' => $note] + $item);
    send_mail($tell, $do === 'return' ? 'Your piece needs some changes' : 'Your piece was not accepted', "An editor has read “{$title}” and wrote:\n\n$note\n\n" . site_link('/studio/work'));
    go('/studio', $do === 'return' ? 'Sent back with your note.' : 'Declined.');
}
function action_person(array $me): never {
    need_editor($me);
    $person = person(input('id'));
    if (!$person || $person['role'] === 'owner' || $person['id'] === $me['id']) throw new Refused('That account cannot be changed here.');
    if ($person['role'] === 'editor') need_owner($me);
    $change = input('change');
    if ($change === 'approve' || $change === 'restore') {
        save_person(['status' => 'approved'] + $person);
        if ($change === 'approve') send_mail($person['email'], 'Welcome to the museum', "Hello {$person['name']}\n\nYour application has been approved. Sign in and start writing: " . site_link('/studio'));
        go('/studio/people', $person['name'] . ' can now contribute.');
    }
    if ($change === 'decline') {
        save_person(['status' => 'declined'] + $person);
        send_mail($person['email'], 'Your application', "Hello {$person['name']}\n\nThank you for offering to write for the museum. We are not able to accept your application at this time.");
        go('/studio/people', 'Application declined.');
    }
    if ($change === 'suspend') { save_person(['status' => 'suspended'] + $person); go('/studio/people', $person['name'] . ' can no longer sign in. Published work stays online.'); }
    need_owner($me);
    if ($change === 'editor' || $change === 'contributor') { save_person(['role' => $change] + $person); go('/studio/people', $person['name'] . ($change === 'editor' ? ' is now an editor.' : ' is now a contributor.')); }
    if ($change === 'reset-link') {
        $_SESSION['reset_link'] = ['name' => $person['name'], 'url' => site_link('/studio/reset?token=' . make_token($person['id'], 'reset', 48))];
        go('/studio/people');
    }
    throw new Refused('That action is not available.');
}
