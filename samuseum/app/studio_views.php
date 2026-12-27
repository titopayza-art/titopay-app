<?php
/* The screens of Studio. No decisions are made here; see studio.php. */

function studio_head(string $title): void {
    header('Cache-Control: no-store');
    header('X-Robots-Tag: noindex');
    ?><!doctype html>
<html lang="en-ZA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title><?= h($title) ?> | <?= h(cfg('site_name')) ?> Studio</title>
<link rel="icon" href="<?= asset('art/icon.svg') ?>" type="image/svg+xml">
<link rel="stylesheet" href="<?= asset('studio.css') ?>"></head><?php
}
function token(): string { return '<input type="hidden" name="csrf" value="' . h($_SESSION['csrf']) . '">'; }
function notice(string $error): string {
    $message = $_SESSION['message'] ?? '';
    unset($_SESSION['message']);
    if ($error !== '') return '<p class="notice error" role="alert">' . h($error) . '</p>';
    return $message !== '' ? '<p class="notice" role="status">' . h($message) . '</p>' : '';
}
function when(string $date): string { return $date === '' ? '' : date('j M Y', strtotime($date)); }

/* Pages for people who are not signed in. */
function door(string $title, string $body, string $error = ''): void {
    studio_head($title); ?>
<body class="door"><main><a class="brand" href="/"><img src="<?= asset('art/icon.svg') ?>" alt="" width="32" height="32"><?= h(cfg('site_name')) ?></a>
<h1><?= h($title) ?></h1><?= notice($error) . $body ?></main></body></html><?php
}
/* Pages for people who are. */
function frame(array $me, string $title, string $error, string $body, string $actions = ''): void {
    $editor = is_editor($me);
    $links = $editor ? ['/studio' => 'Review', '/studio/published' => 'Published', '/studio/work' => 'My work', '/studio/people' => 'Contributors'] : ['/studio' => 'My work'];
    if ($me['role'] === 'owner') $links['/studio/donations'] = 'Donations';
    $links['/studio/account'] = 'Account';
    if ($me['status'] !== 'approved') $links = ['/studio' => 'Application', '/studio/account' => 'Account'];
    $path = strtok($_SERVER['REQUEST_URI'], '?');
    $counts = [];
    if ($editor) $counts = ['/studio' => count(array_filter(items(), fn($i) => $i['status'] === 'submitted')), '/studio/people' => count(array_filter(people(), fn($p) => $p['status'] === 'pending'))];
    studio_head($title); ?>
<body><header><a class="brand" href="/studio"><img src="<?= asset('art/icon.svg') ?>" alt="" width="32" height="32">Studio</a>
<nav aria-label="Studio"><?php foreach ($links as $href => $label) echo '<a href="' . $href . '"' . ($href === $path ? ' aria-current="page"' : '') . ">$label" . (!empty($counts[$href]) ? ' <span>' . $counts[$href] . '</span>' : '') . '</a>'; ?></nav>
<div class="who"><p><?= h($me['name']) ?></p><a href="/">View site</a><form method="post" action="/studio"><?= token() ?><button class="link" name="do" value="sign-out">Sign out</button></form></div></header>
<main><div class="title"><h1><?= h($title) ?></h1><div><?= $actions ?></div></div><?= notice($error) . $body ?></main>
<script src="<?= asset('site.js') ?>" defer></script></body></html><?php
}
function new_buttons(): string {
    return '<a class="button" href="/studio/edit?kind=day">New day entry</a><a class="button" href="/studio/edit?kind=article">New article</a><a class="button primary" href="/studio/edit?kind=story">New exhibit</a>';
}
function text_input(string $name, string $label, string $value = '', string $hint = '', string $attributes = ''): string {
    $describe = $hint ? " aria-describedby=\"$name-hint\"" : '';
    return "<div class=\"field\"><label for=\"$name\">$label</label>" . ($hint ? "<p class=\"hint\" id=\"$name-hint\">$hint</p>" : '') . "<input id=\"$name\" name=\"$name\" value=\"" . h($value) . "\"$describe $attributes></div>";
}
function text_box(string $name, string $label, string $value, int $rows, string $hint = '', string $attributes = ''): string {
    $describe = $hint ? " aria-describedby=\"$name-hint\"" : '';
    return "<div class=\"field\"><label for=\"$name\">$label</label>" . ($hint ? "<p class=\"hint\" id=\"$name-hint\">$hint</p>" : '') . "<textarea id=\"$name\" name=\"$name\" rows=\"$rows\"$describe $attributes>" . h($value) . '</textarea></div>';
}
function tick(string $name, string $label, bool $on = false): string {
    return "<label class=\"tick\"><input type=\"checkbox\" name=\"$name\" value=\"1\"" . ($on ? ' checked' : '') . "><span>$label</span></label>";
}
function status_mark(string $status): string { return '<span class="status ' . $status . '">' . STATUS[$status] . '</span>'; }
function audit_mark(array $item): string {
    $audit = current_audit($item);
    return $audit ? '<span class="status ' . $audit['verdict'] . '">' . VERDICT[$audit['verdict']] . '</span>' : '<span class="status">Not checked</span>';
}
function item_title(array $item): string {
    $f = $item['fields'];
    $about = match ($item['kind']) { 'day' => day_label($f['day']) . " {$f['year']}", 'article' => trim("Article, {$f['form']}", ', '), default => trim("Exhibit, {$f['years']}", ', ') };
    return h($f['title'] ?: 'Untitled') . '<small>' . h($about) . '</small>';
}

/* ---------- Signing in ---------- */

function view_sign_in(string $error): void {
    door('Sign in', '<form method="post" action="/studio">' . token()
        . text_input('email', 'Email address', input('email'), '', 'type="email" autocomplete="username" required')
        . text_input('password', 'Password', '', '', 'type="password" autocomplete="current-password" required')
        . '<button class="button primary" name="do" value="sign-in">Sign in</button></form><p><a href="/studio/forgot">Forgot your password?</a></p><p>Not a contributor yet? <a href="/contribute">See how to apply</a></p>', $error);
}
function view_join(string $error): void {
    if (query('done')) { door('Application received', '<p>Check your email and open the link we sent to confirm your address. If it does not arrive, look in your spam folder.</p><p>An editor will read your application and email you the answer.</p><p><a href="/">Back to the museum</a></p>'); return; }
    door('Apply to contribute', '<form method="post" action="/studio/join">' . token()
        . text_input('name', 'Your name', input('name'), 'This is the name we will print with your work.', 'autocomplete="name" maxlength="80" required')
        . text_input('email', 'Email address', input('email'), 'Not shown to the public.', 'type="email" autocomplete="email" required')
        . text_input('password', 'Choose a password', '', 'At least 10 characters.', 'type="password" autocomplete="new-password" minlength="10" required')
        . text_box('about', 'About you', input('about', 1500), 5, 'What do you know about, and what would you like to write? Mention any teaching, research, community or family history.', 'maxlength="1500" required')
        . '<div class="trap" aria-hidden="true"><label for="website">Leave this empty</label><input id="website" name="website" tabindex="-1" autocomplete="off"></div>'
        . tick('agree', 'I am 18 or older. I will send only my own words and pictures I have the right to use. The museum may publish and correct my work with my name on it, and may screen it with Microsoft Copilot. I have read the <a href="/privacy" target="_blank">privacy page</a>.', input('agree') === '1')
        . '<button class="button primary" name="do" value="join">Send application</button></form><p>Already have an account? <a href="/studio">Sign in</a></p>', $error);
}
function view_forgot(string $error): void {
    if (query('done')) { door('Check your email', '<p>If that address has an account, we have sent a link to choose a new password. It works for two hours.</p><p>Nothing arrived? Ask the museum’s editor for a reset link.</p>'); return; }
    door('Reset your password', '<form method="post" action="/studio/forgot">' . token() . text_input('email', 'Email address', '', '', 'type="email" autocomplete="username" required') . '<button class="button primary" name="do" value="forgot">Send the link</button></form><p><a href="/studio">Back to sign in</a></p>', $error);
}
function view_reset(string $error): void {
    $token = query('token') ?: input('token');
    if (!check_token($token, 'reset')) { door('This link has expired', '<p>Reset links work once. <a href="/studio/forgot">Ask for a new one</a></p>'); return; }
    door('Choose a new password', '<form method="post" action="/studio/reset">' . token() . '<input type="hidden" name="token" value="' . h($token) . '">' . text_input('password', 'New password', '', 'At least 10 characters.', 'type="password" autocomplete="new-password" minlength="10" required') . '<button class="button primary" name="do" value="reset">Change password</button></form>', $error);
}
function view_waiting(array $me): void {
    frame($me, 'Your application', '', '<p>An editor has not read your application yet. We will email ' . h($me['email']) . ' with the answer.</p>' . ($me['confirmed'] ? '' : '<p>Please also open the link we emailed you to confirm that address.</p>'));
}

/* ---------- Writing ---------- */

function view_work(array $me, string $error): void {
    $mine = array_filter(items(), fn($i) => $i['author_id'] === $me['id']);
    $rows = '';
    foreach ($mine as $item) {
        $link = can_edit($me, $item) && $item['status'] !== 'submitted' && $item['status'] !== 'published' ? 'edit' : 'item';
        $rows .= "<tr><td data-label=\"Title\"><a href=\"/studio/$link?id={$item['id']}\">" . item_title($item) . '</a></td><td data-label="Status">' . status_mark($item['status']) . '</td><td data-label="Updated">' . when($item['updated']) . '</td></tr>';
    }
    frame($me, 'My work', $error, $rows ? "<table><thead><tr><th>Title</th><th>Status</th><th>Updated</th></tr></thead><tbody>$rows</tbody></table>" : '<p class="empty">You have not written anything yet. Start with a day entry; it only needs a date, two sentences and a source.</p>', '<a class="button" href="/studio/copilot">Draft with Copilot</a>' . new_buttons());
}
function view_edit(array $me, string $error): void {
    $kind = kind_from(query('kind') ?: input('kind'));
    $id = query('id') ?: input('id');
    $replaces = query('replaces') ?: input('replaces');
    $item = new_item($kind, $me);
    $item['id'] = '';
    if ($id !== '') {
        $item = item($id);
        if (!$item || !can_edit($me, $item)) { frame($me, 'Not available', $error, '<p>This piece does not exist, or it is being reviewed. <a href="/studio/work">See your work</a></p>'); return; }
        $kind = $item['kind'];
    } elseif ($replaces !== '' && is_editor($me) && $kind !== 'day' && isset(pieces($kind)[$replaces])) {
        $item['fields'] = array_intersect_key(pieces($kind)[$replaces], $item['fields']);
        $item['used_ai'] = pieces($kind)[$replaces]['used_ai'];
    }
    if ($error !== '' && input('do') !== 'delete') {   /* Keep what was typed. A chosen photograph has to be chosen again. */
        $_FILES = [];
        $item['fields'] = read_fields($kind, $item['fields']);
        $item['used_ai'] = input('used_ai') === '1';
    }
    $f = $item['fields'];
    $body = $item['note'] && $item['status'] === 'changes' ? '<div class="note"><h2>Note from the editor</h2><p>' . nl2br(h($item['note'])) . '</p></div>' : '';
    $body .= '<form class="edit" method="post" enctype="multipart/form-data" action="/studio/edit' . ($item['id'] ? "?id={$item['id']}" : "?kind=$kind") . '">' . token() . '<input type="hidden" name="id" value="' . $item['id'] . '"><input type="hidden" name="kind" value="' . $kind . '"><input type="hidden" name="replaces" value="' . h($item['id'] ? '' : $replaces) . '">';
    $body .= $kind === 'day' ? day_form($f) : story_form($kind, $f);
    $body .= tick('used_ai', 'I used an AI tool to help write this. It will be shown with your credit.', $item['used_ai']);
    $body .= '<div class="buttons"><button class="button primary" name="do" value="submit">Send for review</button><button class="button" name="do" value="save" formnovalidate>Save draft</button>';
    if ($item['id'] && !$item['live']) $body .= '<button class="link danger" name="do" value="delete" formnovalidate data-confirm="Delete this draft? This cannot be undone.">Delete</button>';
    frame($me, $f['title'] ?: ['day' => 'New day entry', 'article' => 'New article', 'story' => 'New exhibit'][$kind], $error, $body . '</div></form>');
}
function day_form(array $f): string {
    $month = (int)substr($f['day'] ?: date('m-d'), 0, 2);
    $options = '';
    for ($i = 1; $i <= 12; $i++) $options .= "<option value=\"$i\"" . ($i === $month ? ' selected' : '') . '>' . date('F', mktime(0, 0, 0, $i, 1, 2000)) . '</option>';
    return '<div class="row">' . text_input('dom', 'Day', (string)((int)substr($f['day'], 3) ?: ''), '', 'type="number" min="1" max="31" required')
        . "<div class=\"field\"><label for=\"month\">Month</label><select id=\"month\" name=\"month\">$options</select></div>"
        . text_input('year', 'Year', (string)$f['year'], '', 'type="number" min="100" max="' . date('Y') . '" required') . '</div>'
        . text_input('title', 'Title', $f['title'], 'Short and plain, such as “The Durban strikes begin”.', 'maxlength="120" required')
        . text_box('text', 'What happened', $f['text'], 4, 'One or two sentences, in your own words.', 'maxlength="700" required')
        . text_input('source', 'Link to a source', $f['source'], 'A page that gives this exact date.', 'type="url" placeholder="https://" required');
}
/* Exhibits and articles share this form. An exhibit has a place in time and a key figure; an article has a type. */
function story_form(string $kind, array $f): string {
    $sources = implode("\n", array_map(fn($s) => rtrim("{$s['t']} | {$s['u']}", ' |'), $f['sources']));
    $names = ['default' => 'Shweshwe pattern', 'bell' => 'Slave bell', 'bicycle' => 'Bicycle', 'burning-pass' => 'Burning pass', 'lone-house' => 'House on Robben Island', 'pen' => 'Pen and page', 'aloes' => 'Aloes above a river', 'suitcase' => 'Suitcase', 'open-gate' => 'Open prison gate', 'brandfort' => 'House at night', 'nurses-bag' => 'Nurse’s bag', 'cane-line' => 'Railway through cane fields', 'river-crossing' => 'River crossing', 'typewriter' => 'Typewriter', 'cathedral' => 'Cathedral', 'shore' => 'Shell on a beach', 'tall-ship' => 'Tall ship', 'war-horns' => 'Ox horns', 'great-shield' => 'Shield and spear', 'valley' => 'River valley', 'basotho-mountain' => 'Flat-topped mountain', 'still-pool' => 'Pool by moonlight', 'stone-fort' => 'Stone walls', 'forest' => 'Forest', 'top-hat' => 'Top hat', 'night-train' => 'Train at night', 'bookshelf' => 'Books and a newspaper', 'song-sheet' => 'Sheet music', 'globe' => 'Globe', 'dock-cranes' => 'Dock cranes', 'divided-bench' => 'Two benches', 'quarry' => 'Limestone quarry', 'scales' => 'Scales', 'one-seat' => 'One lit seat', 'pulpit' => 'Pulpit', 'cell-window' => 'Cell window', 'green-hills' => 'Hills and homesteads', 'microphone' => 'Microphone', 'paris-roofs' => 'Paris roofs', 'desk-lamp' => 'Desk lamp and files', 'roadblock' => 'Roadblock', 'blackboard' => 'Blackboard', 'fruit-tree' => 'Fruit tree', 'red-ribbon' => 'Red ribbon', 'far-horizon' => 'Open road', 'sewing-machine' => 'Sewing machine', 'camps' => 'Tents', 'first-people' => 'Mapungubwe hill', 'gold' => 'Mine headgear', 'isandlwana' => 'Isandlwana', 'land' => 'Divided land', 'march' => 'Women’s March', 'removals' => 'Missing houses', 'sharpeville' => 'Candles', 'soweto' => 'School pupils', 'trc' => 'Empty chair', 'vote' => 'Voting queue'];
    $options = '';
    foreach (drawings() as $art) $options .= '<option value="' . $art . '"' . ($art === $f['art'] ? ' selected' : '') . '>' . h($names[$art] ?? $art) . '</option>';
    $types = '<option value="">Choose</option>';
    foreach (FORMS as $form) $types .= "<option" . ($form === ($f['form'] ?? '') ? ' selected' : '') . ">$form</option>";
    $article = $kind === 'article';
    return text_input('title', 'Title', $f['title'], '', 'maxlength="120" required')
        . ($article ? "<div class=\"field\"><label for=\"form\">Type of article</label><p class=\"hint\" id=\"form-hint\">Choose Opinion if you argue for a view. Readers will be told that it is yours.</p><select id=\"form\" name=\"form\" aria-describedby=\"form-hint\" required>$types</select></div>" : '<div class="row">' . text_input('years', 'Years covered', $f['years'], '', 'placeholder="1899 to 1902" maxlength="60" required') . text_input('order', 'Year it began', (string)$f['order'], '', 'inputmode="numeric" maxlength="4" required') . '</div>')
        . text_box('summary', 'Summary', $f['summary'], 2, 'One sentence that says what the reader will learn.', 'maxlength="300" required')
        . text_box('body', 'Text', $f['body'], 18, 'Leave an empty line between paragraphs. Start a heading with ## and a quotation with &gt;.', 'required')
        . text_box('sources', 'Sources', $sources, 5, 'One on each line: name of the source | https://link', 'required')
        . text_box('disputed', 'Where the record disagrees (optional)', $f['disputed'], 3, 'If historians give different figures or accounts, say who says what.', 'maxlength="800"')
        . ($article ? '' : text_input('figure', 'Key figure (optional)', $f['figure'], 'The number, then what it counts: 849 | amnesty applications granted', 'maxlength="200"'))
        . "<div class=\"field\"><label for=\"art\">Drawing</label><p class=\"hint\" id=\"art-hint\">Used when there is no photograph.</p><select id=\"art\" name=\"art\" aria-describedby=\"art-hint\">$options</select></div>"
        . '<div class="row"><div class="field"><label for="photo">Photograph (optional)</label><p class="hint">JPG, PNG or WebP, up to 4 MB.</p><input id="photo" name="photo" type="file" accept="image/jpeg,image/png,image/webp">' . ($f['image'] ? '<img class="thumb" src="/uploads/' . h($f['image']) . '" alt="Current photograph">' . tick('remove_photo', 'Remove this photograph') : '') . '</div>'
        . text_input('credit', 'Photographer and permission', $f['credit'], 'Needed if you add a photograph.', 'maxlength="200"') . '</div>';
}
function view_copilot(array $me, string $error): void {
    $missing = [];
    for ($day = date('m-d'), $i = 0; $i < 366 && count($missing) < 10; $i++, $day = shift_day($day, 1)) if (!isset(events()[$day])) $missing[] = $day;
    $dates = $missing;
    if (!$dates) for ($day = date('m-d'), $i = 0; $i < 366 && count($dates) < 10; $i++, $day = shift_day($day, 1)) if (count(events()[$day]) === 1) $dates[] = $day;
    $known = $missing ? '' : ' We already have: ' . implode('; ', array_map(fn($d) => day_label($d) . ', ' . plain(events()[$d][0]['title']), $dates)) . '. Give a different event.';
    $rules = 'Use only facts you can support with a real, published source. Do not invent quotations, numbers, names or links. Write in your own words; do not copy sentences from the sources. No propaganda: judge every side by the same standard, include well-known facts that weigh against the subject, and do not call anyone a hero or a villain.';
    $story = "Write an exhibit for a South African history museum website about: [YOUR TOPIC]\n\n$rules If historians disagree on a figure, say so and say who counted. Plain English for a Grade 10 reader, 350 to 500 words. No opinions and no slogans.\n\nReply with plain text in exactly this layout, nothing before or after:\n\ntitle: short title\nyears: 1960, or 1899 to 1902\norder: the year it began, digits only\nsummary: one sentence\nfigure: one key number | what it counts\ndisputed: what historians disagree about, one or two sentences\nsource: name of source | https://full-link\nsource: name of source | https://full-link\n\nFirst paragraph.\n\n## A short heading\n\nMore paragraphs, with an empty line between each.";
    $article = "Write a short article for a South African history museum website about: [YOUR TOPIC]\n\n$rules If sources disagree, say so. Plain English for a Grade 10 reader, 250 to 450 words. No slogans.\n\nReply with plain text in exactly this layout, nothing before or after:\n\ntitle: short title\nform: Profile, Explainer or Heritage news\nsummary: one sentence\ndisputed: what sources disagree about, or leave empty\nsource: name of source | https://full-link\nsource: name of source | https://full-link\n\nFirst paragraph.\n\n## A short heading\n\nMore paragraphs, with an empty line between each.";
    $days = 'List real events in South African history for these dates (month-day): ' . implode(', ', $dates) . ".$known\n\n$rules Leave a date out if you are not certain of the exact day.\n\nReply with one event on each line, nothing else, in exactly this layout:\nMM-DD|year|short title|one or two sentences|https://source-link";
    $panel = fn(string $kind, string $title, string $intro, string $prompt) => "<section class=\"panel\"><h2>$title</h2><p>$intro</p>"
        . text_box("prompt-$kind", 'Copy this into Copilot', $prompt, 8, '', 'readonly') . '<div class="buttons"><button class="button" type="button" data-copy="prompt-' . $kind . '">Copy</button><a href="https://copilot.microsoft.com" target="_blank" rel="noopener">Open Copilot</a></div>'
        . '<form method="post" action="/studio/copilot">' . token() . '<input type="hidden" name="kind" value="' . $kind . '"><div class="field"><label for="answer-' . $kind . '">Paste its answer</label><textarea id="answer-' . $kind . '" name="answer" rows="7" required>' . h(input('kind') === $kind ? input('answer', 40000) : '') . '</textarea></div><button class="button primary" name="do" value="import">Make drafts</button></form></section>';
    frame($me, 'Draft with Copilot', $error, '<p class="lead">Copilot invents dates, quotations and links. What you import is a private draft. Check every fact before you send it.</p><div class="pair">'
        . $panel('day', 'Day entries', $missing ? 'Asks for the next ten days that have no entry.' : 'Every day has an entry. This asks for more events on the days with only one.', $days) . $panel('article', 'An article', 'Replace [YOUR TOPIC] first. Write opinion yourself; it has to be yours.', $article) . $panel('story', 'An exhibit', 'Replace [YOUR TOPIC] first.', $story) . '</div>');
}

/* ---------- Reviewing ---------- */

function view_review(array $me, string $error): void {
    $waiting = array_filter(items(), fn($i) => $i['status'] === 'submitted');
    uasort($waiting, fn($a, $b) => strcmp($a['submitted'], $b['submitted']));
    if (!$waiting) { frame($me, 'Review', $error, '<p class="empty">Nothing is waiting for review.</p>', new_buttons()); return; }
    $rows = '';
    foreach ($waiting as $i) $rows .= "<tr><td data-label=\"Title\"><a href=\"/studio/item?id={$i['id']}\">" . item_title($i) . '</a></td><td data-label="From">' . h($i['author_name'] ?: 'Museum') . '</td><td data-label="Sent">' . when($i['submitted']) . '</td><td data-label="Copilot">' . audit_mark($i) . '</td></tr>';
    $unchecked = array_slice(array_filter($waiting, fn($i) => !current_audit($i)), 0, 10, true);
    $body = "<table><thead><tr><th>Title</th><th>From</th><th>Sent</th><th>Copilot check</th></tr></thead><tbody>$rows</tbody></table>";
    if (count($unchecked) > 1) $body .= '<section class="panel narrow"><h2>Check ' . count($unchecked) . ' together</h2>' . audit_tools($unchecked, 'review') . '</section>';
    frame($me, 'Review', $error, $body, new_buttons());
}
function audit_tools(array $items, string $back): string {
    $hidden = token() . '<input type="hidden" name="ids" value="' . implode(',', array_column($items, 'id')) . '"><input type="hidden" name="back" value="' . $back . '">';
    $action = $back === 'item' ? '/studio/item?id=' . reset($items)['id'] : '/studio';
    $manual = text_box('audit-prompt', 'Copy this into Copilot', audit_prompt($items), 5, '', 'readonly')
        . '<div class="buttons"><button class="button" type="button" data-copy="audit-prompt">Copy</button><a href="https://copilot.microsoft.com" target="_blank" rel="noopener">Open Copilot</a></div>'
        . "<form method=\"post\" action=\"$action\">$hidden" . text_box('answer', 'Paste its answer', '', 3, '', 'required') . '<button class="button" name="do" value="audit-paste">Save the result</button></form>';
    if (!copilot_on()) return $manual;
    return "<form method=\"post\" action=\"$action\">$hidden<button class=\"button primary\" name=\"do\" value=\"audit-auto\">Run the Copilot check</button></form><details><summary>Do it by hand instead</summary>$manual</details>";
}
function view_item(array $me, string $error): void {
    try { $item = my_item($me, query('id') ?: input('id')); } catch (Refused $e) { http_response_code(404); frame($me, 'Not found', $e->getMessage(), ''); return; }
    $f = $item['fields'];
    $editor = is_editor($me);
    if ($item['kind'] === 'day') {
        $text = '<p class="meta">' . day_label($f['day']) . ' ' . h($f['year']) . '</p><p>' . inline($f['text']) . '</p>';
        $sources = [['t' => $f['source'], 'u' => $f['source']]];
    } else {
        $text = '<p class="meta">' . h($f['form'] ?? $f['years']) . '</p><p class="lead">' . h($f['summary']) . '</p>' . ($f['image'] ? '<figure><img src="/uploads/' . h($f['image']) . '" alt=""><figcaption>' . h($f['credit']) . '</figcaption></figure>' : '') . prose($f['body']);
        if (!empty($f['figure'])) $text .= '<h2>Key figure</h2><p>' . h(str_replace(' | ', ' ', $f['figure'])) . '</p>';
        if ($f['disputed']) $text .= '<h2>Where the record disagrees</h2><p>' . inline($f['disputed']) . '</p>';
        $sources = $f['sources'];
    }
    $text .= '<h2>Sources</h2><ul>';
    foreach ($sources as $s) $text .= '<li>' . ($s['u'] ? '<a href="' . h($s['u']) . '" target="_blank" rel="noopener nofollow">' . h($s['t']) . '</a>' : h($s['t']) . ' (no link)') . '</li>';
    $text .= '</ul>';

    $side = '<dl><dt>Status</dt><dd>' . status_mark($item['status']) . '</dd><dt>By</dt><dd>' . h($item['author_name'] ?: 'Museum') . '</dd><dt>AI used</dt><dd>' . ($item['used_ai'] ? 'Yes' : 'No') . '</dd>' . ($item['live'] ? '<dt>On the site</dt><dd><a href="' . ($item['kind'] === 'day' ? "/today?d={$item['live']['day']}" : piece_path($item['kind'], $item['slug'])) . '">View</a></dd>' : '') . '</dl>';
    if ($item['note']) $side .= '<h2>Editor’s note</h2><p>' . nl2br(h($item['note'])) . '</p>';
    if ($item['status'] === 'submitted' && $editor) $side .= review_panel($item);
    elseif ($item['status'] === 'submitted') $side .= '<form method="post" action="/studio/item?id=' . $item['id'] . '">' . token() . '<input type="hidden" name="id" value="' . $item['id'] . '"><button class="button" name="do" value="withdraw">Take back to edit</button></form>';
    if ($editor && $item['live']) $side .= '<form method="post" action="/studio/item?id=' . $item['id'] . '">' . token() . '<input type="hidden" name="id" value="' . $item['id'] . '"><button class="link danger" name="do" value="unpublish" data-confirm="Take this off the site?">Take off the site</button></form>';
    frame($me, $f['title'], $error, "<div class=\"split\"><article>$text</article><aside>$side</aside></div>", can_edit($me, $item) ? '<a class="button" href="/studio/edit?id=' . $item['id'] . '">Edit</a>' : '');
}
function review_panel(array $item): string {
    $audit = current_audit($item);
    $out = '<section><h2>Copilot safety check</h2>';
    if ($audit) $out .= '<p>' . audit_mark($item) . '</p><p>' . h($audit['reason']) . '</p><p class="hint">' . h($audit['by']) . ', ' . when($audit['at']) . '</p>';
    else $out .= ($item['audit'] ? '<p>The text has changed since the last check.</p>' : '') . audit_tools([$item], 'item');
    if (!empty($item['fields']['image'])) $out .= '<p>Copilot has not seen the photograph. Check it yourself.</p>';
    $out .= '</section><section><h2>Your decision</h2><form method="post" action="/studio/item?id=' . $item['id'] . '">' . token() . '<input type="hidden" name="id" value="' . $item['id'] . '"><input type="hidden" name="fingerprint" value="' . fingerprint($item) . '">';
    if (!$audit) $out .= '<p>You can publish once Copilot has checked it.</p>';
    elseif ($audit['verdict'] === 'unsafe') $out .= '<p>This cannot be published as it stands.</p>';
    else {
        $out .= tick('checked', 'I opened the sources and checked the names, dates and numbers') . ($audit['verdict'] === 'review' ? tick('accept', 'I have dealt with Copilot’s concerns') : '');
        if ($item['kind'] !== 'day') $out .= text_input('checked_by', 'Checked by (optional)', '', 'A historian or other expert, named publicly with their agreement.', 'maxlength="120"');
        $out .= '<button class="button primary" name="do" value="publish">Publish</button>';
    }
    return $out . '<hr>' . text_box('note', 'Note to the contributor', input('note', 2000), 4, 'Needed to send it back or decline it.') . '<div class="buttons"><button class="button" name="do" value="return">Send back</button><button class="link danger" name="do" value="decline">Decline</button></div></form></section>';
}
function view_published(array $me): void {
    $bySlug = [];
    foreach (items() as $i) if ($i['slug'] !== '') $bySlug[$i['slug']] = $i['id'];
    $rows = ['story' => '', 'article' => ''];
    foreach ([...stories(), ...articles()] as $s) $rows[$s['kind']] .= '<tr><td data-label="Title"><a href="' . (isset($bySlug[$s['slug']]) ? "/studio/item?id={$bySlug[$s['slug']]}" : "/studio/edit?kind={$s['kind']}&amp;replaces=" . h($s['slug'])) . '">' . h($s['title']) . '<small>' . h($s['years'] ?: $s['form']) . '</small></a></td><td data-label="By">' . h($s['by'] ?: 'Museum') . '</td><td data-label="Checked by">' . h($s['checked_by'] ?: 'Not checked') . '</td></tr>';
    $days = '';
    foreach (items() as $i) if ($i['kind'] === 'day' && $i['live']) $days .= '<tr><td data-label="Title"><a href="/studio/item?id=' . $i['id'] . '">' . h($i['live']['title']) . '<small>' . day_label($i['live']['day']) . ' ' . h($i['live']['year']) . '</small></a></td><td data-label="By">' . h($i['live']['by'] ?: 'Museum') . '</td><td data-label="Published">' . when($i['published']) . '</td></tr>';
    $table = fn(string $third, string $body) => "<table><thead><tr><th>Title</th><th>By</th><th>$third</th></tr></thead><tbody>$body</tbody></table>";
    frame($me, 'Published', '', '<h2>Exhibits</h2>' . $table('Checked by', $rows['story']) . '<h2>Articles</h2>' . $table('Checked by', $rows['article']) . '<h2>Day entries added here</h2>' . ($days ? $table('Published', $days) : '<p class="empty">None yet. The entries that came with the site are in content/events.txt.</p>'), new_buttons());
}

/* ---------- People, donations, account ---------- */

function view_people(array $me, string $error): void {
    $people = people();
    $button = fn(array $p, string $change, string $label, string $class = 'button', string $confirm = '') => '<form method="post" action="/studio/people">' . token() . '<input type="hidden" name="do" value="person"><input type="hidden" name="id" value="' . $p['id'] . '"><button class="' . $class . '" name="change" value="' . $change . '"' . ($confirm ? ' data-confirm="' . h($confirm) . '"' : '') . ">$label</button></form>";
    $body = '';
    if (isset($_SESSION['reset_link'])) {
        $link = $_SESSION['reset_link'];
        unset($_SESSION['reset_link']);
        $body .= '<div class="note">' . text_input('reset-link', 'Password reset link for ' . h($link['name']), $link['url'], 'Send it to them privately. It works once, within 48 hours.', 'readonly') . '<button class="button" type="button" data-copy="reset-link">Copy</button></div>';
    }
    $pending = array_filter($people, fn($p) => $p['status'] === 'pending');
    $body .= '<h2>Applications</h2>' . ($pending ? '' : '<p class="empty">No applications are waiting.</p>');
    foreach ($pending as $p) $body .= '<section class="applicant"><div><h3>' . h($p['name']) . '</h3><p class="hint">' . h($p['email']) . ', ' . ($p['confirmed'] ? 'confirmed' : 'not confirmed yet') . '. Applied ' . when($p['created']) . '.</p><p>' . nl2br(h($p['about'])) . '</p></div><div class="buttons">' . $button($p, 'approve', 'Approve', 'button primary') . $button($p, 'decline', 'Decline', 'link danger', "Decline {$p['name']}?") . '</div></section>';
    $published = [];
    foreach (items() as $i) if ($i['live']) $published[$i['author_id']] = ($published[$i['author_id']] ?? 0) + 1;
    $rows = '';
    foreach ($people as $p) {
        if ($p['status'] === 'pending') continue;
        $mayChange = $p['id'] !== $me['id'] && ($p['role'] !== 'editor' || $me['role'] === 'owner');
        $tools = '';
        if ($mayChange && $p['status'] === 'approved') {
            if ($me['role'] === 'owner') $tools .= ($p['role'] === 'editor' ? $button($p, 'contributor', 'Remove as editor', 'link') : $button($p, 'editor', 'Make editor', 'link', "{$p['name']} will be able to publish and approve people. Continue?")) . $button($p, 'reset-link', 'Reset link', 'link');
            $tools .= $button($p, 'suspend', 'Suspend', 'link danger', "Stop {$p['name']} from signing in?");
        } elseif ($mayChange) $tools = $button($p, 'restore', 'Allow again', 'link');
        $state = $p['status'] === 'approved' ? ($p['role'] === 'editor' ? 'Editor' : 'Contributor') : ucfirst($p['status']);
        $rows .= '<tr><td data-label="Name">' . h($p['name']) . '<small>' . h($p['email']) . "</small></td><td data-label=\"Role\">$state</td><td data-label=\"Published\">" . ($published[$p['id']] ?? 0) . "</td><td><div class=\"buttons\">$tools</div></td></tr>";
    }
    $body .= '<h2>Contributors</h2>' . ($rows ? "<table><thead><tr><th>Name</th><th>Role</th><th>Published</th><th></th></tr></thead><tbody>$rows</tbody></table>" : '<p class="empty">Nobody has been approved yet. Share <a href="/contribute">the volunteer page</a> to invite people.</p>');
    frame($me, 'Contributors', $error, $body);
}
function view_donations(array $me): void {
    $payments = [];
    foreach (glob(ROOT . '/data/donations/*.json') ?: [] as $file) {
        $donation = read_json('donations/' . basename($file));
        foreach ($donation['payments'] ?? [] as $id => $p) $payments[] = $p + ['ref' => $id, 'monthly' => $donation['monthly']];
    }
    usort($payments, fn($a, $b) => strcmp($b['at'], $a['at']));
    if (!$payments) { frame($me, 'Donations', '', '<p class="empty">' . (pf_on() ? 'No donations have been confirmed yet.' : 'Online donations are off. Add your Payfast details in config.php to open them.') . '</p>'); return; }
    $rows = '';
    foreach (array_slice($payments, 0, 200) as $p) $rows .= '<tr><td data-label="Date">' . when($p['at']) . '</td><td data-label="Amount">R' . number_format((float)$p['amount'], 2, '.', ' ') . '</td><td data-label="Type">' . ($p['monthly'] ? 'Monthly' : 'Once') . '</td><td data-label="Payfast reference">' . h($p['ref']) . '</td></tr>';
    frame($me, 'Donations', '', '<p class="lead">R' . number_format(array_sum(array_column($payments, 'amount')), 2, '.', ' ') . ' confirmed from ' . count($payments) . (count($payments) === 1 ? ' payment' : ' payments') . ', before Payfast fees.</p><table><thead><tr><th>Date</th><th>Amount</th><th>Type</th><th>Payfast reference</th></tr></thead><tbody>' . $rows . '</tbody></table>');
}
function view_account(array $me, string $error): void {
    $body = '<dl><dt>Name</dt><dd>' . h($me['name']) . '</dd><dt>Email</dt><dd>' . h($me['email']) . '</dd></dl>';
    if ($me['role'] === 'owner') $body .= '<p>You are the main editor. Your name, email address and password are set in config.php.</p>';
    else $body .= '<section class="panel narrow"><h2>Change password</h2><form method="post" action="/studio/account">' . token() . text_input('current', 'Current password', '', '', 'type="password" autocomplete="current-password" required') . text_input('password', 'New password', '', 'At least 10 characters.', 'type="password" autocomplete="new-password" minlength="10" required') . '<button class="button primary" name="do" value="password">Change password</button></form></section>'
        . '<section class="panel narrow"><h2>Close account</h2><p>This deletes your account and unpublished drafts. Published work stays online with your name.</p><form method="post" action="/studio/account">' . token() . '<div class="field"><label for="current2">Password</label><input id="current2" name="current" type="password" autocomplete="current-password" required></div><button class="button" name="do" value="close-account" data-confirm="Close your account? This cannot be undone.">Close account</button></form></section>';
    frame($me, 'Account', $error, $body);
}
