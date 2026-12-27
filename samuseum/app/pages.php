<?php
function page(string $title, string $body, array $o = []): void {
    $n = cfg('site_name'); $u = rtrim(cfg('site_url'), '/'); $path = strtok($_SERVER['REQUEST_URI'], '?');
    $desc = $o['desc'] ?? 'A free digital museum of South African history, with an entry for today, sourced exhibits and an honest record of what historians still dispute.';
    $nav = ''; foreach (['/exhibits' => 'Exhibits', '/articles' => 'Articles', '/today' => 'Today in history', '/search' => 'Search', '/about' => 'About'] as $l => $t) $nav .= '<a href="' . $l . '"' . (str_starts_with($path, $l) || ($l === '/exhibits' && str_starts_with($path, '/exhibit')) || ($l === '/articles' && str_starts_with($path, '/article')) ? ' aria-current="page"' : '') . ">$t</a>";
    if (!empty($o['private'])) { header('Cache-Control: no-store'); header('X-Robots-Tag: noindex'); }
    $mail = cfg('email') ? '<a href="mailto:' . h(cfg('email')) . '">Report an error</a>' : '';
    ?><!doctype html>
<html lang="en-ZA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title><?= h($title === '' ? "$n: a digital museum of South African history" : "$title | $n") ?></title>
<meta name="description" content="<?= h($desc) ?>"><link rel="canonical" href="<?= h($u . $path) ?>">
<meta property="og:title" content="<?= h($title ?: $n) ?>"><meta property="og:description" content="<?= h($desc) ?>"><meta property="og:image" content="<?= h($u) ?>/assets/share.png"><meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#22348c"><link rel="icon" href="<?= asset('art/icon.svg') ?>" type="image/svg+xml">
<link rel="preload" href="/assets/fonts/archivo.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="<?= asset('site.css') ?>"></head>
<body><a class="skip" href="#main">Skip to content</a>
<header class="top"><a class="brand" href="/"><img src="<?= asset('art/icon.svg') ?>" alt="" width="36" height="36"><?= h($n) ?></a><nav aria-label="Main"><?= $nav ?></nav><a class="btn" href="/donate">Donate</a></header>
<main id="main"><?= $body ?></main>
<footer class="band foot"><div><p class="big"><?= h($n) ?></p><p>A digital museum of South African history. Free to visit, wherever you are.</p></div>
<nav aria-label="Footer"><?= $nav ?><a href="/donate">Donate</a><a href="/contribute">Volunteer</a><a href="/contributors">Contributors</a><a href="/privacy">Privacy</a><?= $mail ?></nav>
<p>An independent online project. Not connected to Iziko South African Museum in Cape Town.</p></footer>
<script src="<?= asset('site.js') ?>" defer></script></body></html><?php
}
function poster(array $s): string {
    return '<a class="poster" href="/exhibit/' . h($s['slug']) . '"><img src="' . h(story_img($s)) . '" alt="" loading="lazy"><span><small>' . h($s['years']) . '</small><b>' . h($s['title']) . '</b></span></a>';
}
function event_list(array $ev, string $tag = 'h3'): string {
    $o = '<ol class="events">';
    foreach ($ev as $e) {
        $q = 'https://www.google.com/search?q=' . urlencode('site:sahistory.org.za ' . plain($e['title']) . " {$e['year']}");
        $o .= '<li><span class="yr">' . $e['year'] . "</span><div><$tag>" . inline($e['title']) . "</$tag><p>" . inline($e['text']) . '</p><a href="' . h($e['source'] ?: $q) . '" rel="noopener">' . ($e['source'] ? 'Read the source' : 'Check it in the SAHO archive') . '</a>' . (!empty($e['by']) ? '<span class="cred">Contributed by ' . h($e['by']) . '</span>' : '') . '</div></li>';
    }
    return $o . '</ol>';
}
function article_list(array $list, string $tag = 'h2'): string {
    $o = '<ul class="arts">';
    foreach ($list as $a) $o .= '<li><a href="/article/' . h($a['slug']) . '"><img src="' . h(story_img($a)) . '" alt="" loading="lazy"><span><small>' . h($a['years'] ?: $a['form']) . "</small><$tag>" . h($a['title']) . "</$tag><span>" . h($a['summary']) . '</span>' . ($a['by'] ? '<small>By ' . h($a['by']) . '</small>' : '') . '</span></a></li>';
    return $o . '</ul>';
}
function donate_band(): string {
    return '<section class="band give"><div><h2>Keep the museum free</h2><p>There is no ticket and no advertising. Donations pay for hosting, research and fact-checking. You can also <a href="/contribute">write for the museum</a> as a credited volunteer.</p></div><p><a class="btn" href="/donate">Make a donation</a></p></section>';
}
function route(string $p): void {
    if ($p === '/') { home(); return; }
    if ($p === '/exhibits') { exhibits(); return; }
    if (preg_match('~^/exhibit/([a-z0-9-]+)$~', $p, $m) && isset(stories()[$m[1]])) { page_story(stories()[$m[1]]); return; }
    if ($p === '/articles') { articles_page(); return; }
    if (preg_match('~^/article/([a-z0-9-]+)$~', $p, $m) && isset(articles()[$m[1]])) { page_story(articles()[$m[1]]); return; }
    if ($p === '/today') { today(); return; }
    if ($p === '/search') { search(); return; }
    if ($p === '/about') { about(); return; }
    if ($p === '/privacy') { privacy(); return; }
    if ($p === '/donate') { donate(); return; }
    if ($p === '/donate/thanks') { page('Thank you', '<section class="band indigo sheet"><h1>Thank you</h1><p class="lede">Payfast will email your receipt once the payment clears. You are helping keep this history free to read.</p><p><a class="btn" href="/exhibits">Back to the exhibits</a></p></section>', ['private' => 1]); return; }
    if ($p === '/donate/notify' && $_SERVER['REQUEST_METHOD'] === 'POST') { $r = pf_notify($_POST); if ($r !== 'ok') { error_log("samuseum donation: $r"); http_response_code(400); } header('Content-Type: text/plain'); echo $r; return; }
    if ($p === '/contribute') { contribute(); return; }
    if ($p === '/contributors') { contributors(); return; }
    if ($p === '/studio' || str_starts_with($p, '/studio/')) { require __DIR__ . '/audit.php'; require __DIR__ . '/studio_views.php'; require __DIR__ . '/studio.php'; studio(substr($p, 7)); return; }
    if ($p === '/robots.txt') { header('Content-Type: text/plain'); echo "User-agent: *\nDisallow: /studio\nDisallow: /donate/\nSitemap: " . rtrim(cfg('site_url'), '/') . "/sitemap.xml\n"; return; }
    if ($p === '/sitemap.xml') {
        header('Content-Type: application/xml'); $u = rtrim(cfg('site_url'), '/'); $l = ['/', '/exhibits', '/articles', '/today', '/about', '/contribute', '/contributors', '/donate', '/privacy'];
        foreach (stories() as $s) $l[] = '/exhibit/' . $s['slug']; foreach (articles() as $s) $l[] = '/article/' . $s['slug']; foreach (array_keys(events()) as $d) $l[] = "/today?d=$d";
        echo '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'; foreach ($l as $x) echo '<url><loc>' . h($u . $x) . '</loc></url>'; echo '</urlset>'; return;
    }
    http_response_code(404);
    page('Page not found', '<section class="band indigo sheet"><h1>This page is not in the collection</h1><p class="lede">The link may be old or mistyped.</p><p><a class="btn" href="/exhibits">See the exhibits</a></p></section>');
}
function home(): void {
    $now = date('m-d'); $d = nearest_day($now); $ev = events()[$d] ?? []; $st = stories();
    ob_start(); ?>
<section class="hero"><div class="say"><h1>South Africa’s history, including the parts that were left out</h1><p>A free digital museum of who lived here, what was taken, who resisted, and what is still unresolved.</p><p><a class="btn" href="/exhibits">Enter the museum</a></p></div>
<img src="<?= asset('art/hero.svg') ?>" alt="Illustration: women in headscarves, seen from behind, fill the terraces below the Union Buildings in Pretoria on 9 August 1956"></section>
<section class="band today"><div class="date"><p><?= $d === $now ? 'Today in history' : 'Next in the calendar' ?></p><h2><?= day_label($d) ?></h2><a href="/today?d=<?= $d ?>">Browse the whole year</a></div><?= event_list(array_slice($ev, -3)) ?></section>
<section class="wall"><div class="band wallhead"><h2>Walk through in order</h2><p><?= count($st) ?> exhibits, from the first people to the unfinished work of the present.</p></div><div class="posters"><?= implode('', array_map('poster', array_slice($st, 0, 12))) ?></div></section>
<section class="band count"><div><h2>When the record disagrees, we show you both numbers</h2><p>For sixty years the dead of Sharpeville were counted as 69. That was the apartheid police figure. In 2023 the historians Nancy Clark and William Worger, working from police and medical records, counted at least 91.</p><p><a href="/exhibit/sharpeville">Read the Sharpeville exhibit</a></p></div>
<div class="dots" role="img" aria-label="Ninety-one marks. Sixty-nine are solid, for the police figure. Twenty-two are outlined, for people the police figure left out."><?php for ($i = 0; $i < 91; $i++) echo $i < 69 ? '<i></i>' : '<i class="o"></i>'; ?><p><b>69</b> in the police figure</p><p><b>22 more</b> at least, in the 2023 count</p></div></section>
<?php if ($art = array_slice(articles(), 0, 3)) { ?><section class="band"><div class="arthead"><h2>Articles</h2><a href="/articles">All articles</a></div><?= article_list($art, 'h3') ?></section>
<?php } ?>
<?php echo donate_band(); page('', ob_get_clean());
}
function exhibits(): void {
    page('Exhibits', '<section class="band indigo"><h1>Exhibits</h1><p class="lede">In the order it happened. Every exhibit lists its sources and says where historians disagree.</p></section><div class="posters">' . implode('', array_map('poster', stories())) . '</div>' . donate_band());
}
function articles_page(): void {
    $people = profiles(); $rest = array_diff_key(articles(), ...array_values($people)); $jump = $o = '';
    if ($rest) $o .= '<section class="band">' . article_list($rest) . '</section>';
    foreach ($people as $k => $list) {
        $jump .= '<li><a href="#' . $k . '">' . h(PERIODS[$k][0]) . '</a></li>';
        $o .= '<section class="band period" id="' . $k . '"><h2>' . h(PERIODS[$k][0]) . '</h2>' . article_list($list, 'h3') . '</section>';
    }
    page('Articles', '<section class="band indigo"><h1>Articles</h1><p class="lede">People who shaped South Africa, for better and for worse, with explainers, heritage news and signed opinion. Every article lists its sources.</p>' . ($jump ? '<nav aria-label="Periods"><ul class="jump">' . $jump . '</ul></nav>' : '') . '</section>' . $o . donate_band(), ['desc' => 'Profiles of the people who shaped South Africa, with explainers and opinion on its history and heritage.']);
}
function page_story(array $s): void {
    $article = $s['kind'] === 'article'; $all = array_values($article ? articles() : stories()); $i = array_search($s['slug'], array_column($all, 'slug'));
    $top = $article ? $s['form'] . ($s['years'] ? ', ' . lcfirst($s['years']) : '') . (!$s['years'] && $s['date'] ? ', ' . date('j F Y', strtotime($s['date'])) : '') : $s['years']; ob_start(); ?>
<article><header class="shead"><div><p><?= h($top) ?></p><h1><?= h($s['title']) ?></h1><p class="lede"><?= h($s['summary']) ?></p></div><figure<?= $s['art'] === 'sharpeville' && !$s['image'] ? ' class="whole"' : '' ?>><img src="<?= h(story_img($s)) ?>" alt=""><?= $s['credit'] ? '<figcaption>' . h($s['credit']) . '</figcaption>' : '' ?></figure></header>
<div class="band read"><div class="prose"><?= $s['form'] === 'Opinion' ? '<p class="note">This is an opinion. The views are the writer’s own, not the museum’s.</p>' : '' ?><?= prose($s['body']) ?></div><aside>
<?php if ($s['figure']) { [$a, $b] = array_pad(array_map('trim', explode('|', $s['figure'], 2)), 2, ''); echo '<p class="fig"><b>' . h($a) . '</b> ' . h($b) . '</p>'; }
if ($s['disputed']) echo '<div class="dis"><h2>Where the record disagrees</h2><p>' . inline($s['disputed']) . '</p></div>';
if ($s['sources']) { echo '<h2>Sources</h2><ul>'; foreach ($s['sources'] as $x) echo '<li>' . ($x['u'] ? '<a href="' . h($x['u']) . '" rel="noopener">' . h($x['t']) . '</a>' : h($x['t'])) . '</li>'; echo '</ul>'; } ?>
<p class="by"><?= $s['by'] ? 'By <b>' . h($s['by']) . '</b>, volunteer contributor' . ($s['used_ai'] ? ', with AI assistance' : '') . '.' : 'Written with AI assistance.' ?> <?= $s['checked_by'] ? 'Checked by ' . h($s['checked_by']) . '.' : 'Not yet checked by a historian.' ?><?= $article && $s['years'] && $s['date'] ? ' Published ' . date('j F Y', strtotime($s['date'])) . '.' : '' ?> <a href="/about">How we work</a></p></aside></div></article>
<?php $nx = $all[$i + 1] ?? $all[0]; if ($nx['slug'] !== $s['slug']) echo '<a class="next" href="' . h(piece_path($nx['kind'], $nx['slug'])) . '"><img src="' . h(story_img($nx)) . '" alt="" loading="lazy"><span><small>' . ($article ? 'Next article' : 'Next exhibit') . '</small><b>' . h($nx['title']) . '</b></span></a>';
    echo donate_band(); page($s['title'], ob_get_clean(), ['desc' => excerpt($s['summary'], 158)]);
}
function today(): void {
    $now = date('m-d'); $d = $_GET['d'] ?? $now; if (!is_string($d) || !preg_match('/^(\d\d)-(\d\d)$/', $d, $m) || !checkdate((int)$m[1], (int)$m[2], 2000)) $d = $now;
    $e = events(); $mon = substr($d, 0, 2); $ev = $e[$d] ?? []; ob_start(); ?>
<section class="band today full"><div class="date"><p><?= $d === $now ? 'Today in history' : 'On this day' ?></p><h1><?= day_label($d) ?></h1><p class="pn"><a href="/today?d=<?= shift_day($d, -1) ?>" rel="prev">Previous day</a><a href="/today?d=<?= shift_day($d, 1) ?>" rel="next">Next day</a></p></div>
<?php if ($ev) echo event_list($ev, 'h2'); else { $n = nearest_day($d); echo '<div class="none"><p class="lede">We have not yet added a sourced entry for this day.</p><p>The next one is <a href="/today?d=' . $n . '">' . day_label($n) . '</a>: ' . inline($e[$n][0]['title'] ?? '') . '.</p></div>'; } ?></section>
<section class="band cal"><div class="months"><?php for ($i = 1; $i <= 12; $i++) { $k = sprintf('%02d', $i); $first = array_values(array_filter(array_keys($e), fn($x) => str_starts_with($x, $k)))[0] ?? "$k-01"; echo '<a href="/today?d=' . $first . '"' . ($k === $mon ? ' aria-current="true"' : '') . '>' . date('F', mktime(0, 0, 0, $i, 1, 2000)) . '</a>'; } ?></div>
<ul class="days"><?php for ($i = 1; $i <= (int)date('t', mktime(0, 0, 0, (int)$mon, 1, 2000)); $i++) { $k = sprintf('%s-%02d', $mon, $i); echo '<li><a href="/today?d=' . $k . '"' . ($k === $d ? ' aria-current="date"' : '') . (isset($e[$k]) ? '' : ' class="off"') . '><b>' . $i . '</b> ' . (isset($e[$k]) ? inline($e[$k][0]['title']) . ', ' . $e[$k][0]['year'] . (count($e[$k]) > 1 ? ' and ' . (count($e[$k]) - 1) . ' more' : '') : 'No entry yet') . '</a></li>'; } ?></ul>
<p><?= array_sum(array_map('count', $e)) ?> events across <?= count($e) ?> days<?= count($e) < 366 ? ' so far' : '' ?>. Entries are written with AI assistance; use the link under each one to check it.</p></section>
<?php page(day_label($d) . ' in South African history', ob_get_clean() . donate_band(), ['desc' => $ev ? excerpt("{$ev[0]['year']}: " . plain($ev[0]['text']), 158) : 'South African history, day by day.']);
}
function search(): void {
    $q = trim(is_string($_GET['q'] ?? '') ? ($_GET['q'] ?? '') : ''); $q = mb_substr($q, 0, 80); $out = '';
    if ($q !== '') {
        $w = preg_split('/\s+/', mb_strtolower($q)); $hit = function (string $t) use ($w) { $t = mb_strtolower($t); foreach ($w as $x) if (!str_contains($t, $x)) return false; return true; };
        $find = fn($list) => array_filter($list, fn($x) => $hit("{$x['title']} {$x['summary']} {$x['body']} {$x['years']}")); $groups = array_filter(['Exhibits' => $find(stories()), 'Articles' => $find(articles())]); $r = '';
        $n = 0; foreach (events() as $d => $l) foreach ($l as $x) if ($hit("{$x['title']} {$x['text']} {$x['year']} " . day_label($d))) { $n++; $r .= '<li><a href="/today?d=' . $d . '"><b>' . inline($x['title']) . '</b> ' . day_label($d) . ' ' . $x['year'] . '</a></li>'; }
        $c = array_sum(array_map('count', $groups)) + $n; $out = '<p class="lede">' . ($c ? $c . ($c === 1 ? ' result' : ' results') . ' for “' . h($q) . '”' : 'Nothing found for “' . h($q) . '”. Try a name, a place or a year.') . '</p>';
        foreach ($groups as $name => $s) { $out .= "<h2>$name</h2><ul class=\"res\">"; foreach ($s as $x) $out .= '<li><a href="' . piece_path($x['kind'], $x['slug']) . '"><b>' . h($x['title']) . '</b> ' . h($x['summary']) . '</a></li>'; $out .= '</ul>'; }
        if ($r) $out .= "<h2>Days</h2><ul class=\"res\">$r</ul>";
    }
    page('Search', '<section class="band indigo"><h1>Search the museum</h1><form class="find" role="search"><label for="q">Name, place or year</label><div><input id="q" name="q" type="search" value="' . h($q) . '" maxlength="80"><button class="btn">Search</button></div></form></section><section class="band sheet">' . ($out ?: '<p class="lede">Try <a href="/search?q=Biko">Biko</a>, <a href="/search?q=Durban">Durban</a> or <a href="/search?q=1960">1960</a>.</p>') . '</section>');
}
function about(): void {
    $mail = cfg('email') ? '<p>Found a mistake? Write to <a href="mailto:' . h(cfg('email')) . '">' . h(cfg('email')) . '</a> with a source and we will correct it.</p>' : '';
    page('About', '<section class="band indigo"><h1>About the museum</h1><p class="lede">This museum sets out what happened in South Africa, plainly and with its sources. It does not speak for any party, government, church or movement.</p></section><section class="band sheet prose"><h2>How the exhibits and articles are written</h2><p>Text is written with the help of AI tools and drawn from published history. AI can be wrong, so each piece lists sources you can open, and says whether a named person has checked it. Treat anything marked “not yet checked” as a starting point, not a citation.</p><h2>No propaganda</h2><p>We judge every side by the same standard. We report killings and abuses by governments, armies, police, parties and liberation movements alike, before and after 1994. We say who found what: a court, a commission, a historian or a witness. Where serious sources disagree, we say so on the page. We do not call people heroes or villains. Being fair does not mean pretending that well-proven facts are in doubt.</p><h2>Who writes here</h2><p>Volunteers may join and write for the museum under their own names. An editor approves each volunteer. Every piece they submit is screened with Microsoft Copilot for hate, private information, invented claims and other harm. An editor then reads it and decides. Copilot can stop a piece; it cannot publish one.</p><p><a href="/contributors">See who has contributed</a> or <a href="/contribute">volunteer</a>.</p><h2>Exhibits, articles and opinion</h2><p>Exhibits tell the main story in order. Articles stand on their own and can be about anything in our history or heritage. Opinion pieces are marked as opinion and signed. They have to get their facts right too.</p><h2>How we handle numbers</h2><p>Death tolls in South African history were often set by the people responsible. Where historians disagree, we give the figures and say who counted.</p><h2>Difficult material</h2><p>These pages describe killing, enslavement and racist law. Where a historical name or slogan is needed to understand an event, we use it in that context only.</p><h2>The pictures</h2><p>The illustrations are drawings made for this site. They are not photographs or evidence. Their dotted pattern comes from shweshwe, the printed indigo cloth worn across southern Africa.</p><h2>Teachers and learners</h2><p>You may read, print and share these pages in class. Follow the sources before quoting a figure in an assignment. South African History Online and the archives linked from each exhibit go much deeper.</p>' . $mail . '</section>' . donate_band());
}
function privacy(): void {
    page('Privacy', '<section class="band indigo"><h1>Privacy</h1><p class="lede">You can read everything here without giving us any information.</p></section><section class="band sheet prose"><h2>Visiting</h2><p>The public pages set no cookies and carry no advertising. Our web host keeps ordinary server logs, which can include IP addresses, for security.</p><h2>Donating</h2><p>Payments are handled by Payfast on its own site. We never see your card details. We store a reference number, the amount and the date. Payfast sends us your name and email address with the payment notice; this site does not store them, though they are visible in our Payfast account.</p><h2>Volunteering</h2><p>If you apply as a contributor we store your name, email address, what you tell us about yourself, and your password in scrambled form. Your name is published with your work; your email address is not. Signing in sets one cookie that ends when you close the browser. What you submit is sent to Microsoft Copilot for the safety check, without your name or email address. You can close your account at any time from the Account page. Published work stays online with its credit unless you ask us to remove the name.</p><h2>Your rights</h2><p>Under the Protection of Personal Information Act you may ask what we hold about you and have it corrected or deleted.' . (cfg('email') ? ' Write to <a href="mailto:' . h(cfg('email')) . '">' . h(cfg('email')) . '</a>.' : '') . '</p></section>');
}
function donate(): void {
    $err = ''; $on = pf_on(); $canMonthly = $on && trim(cfg('payfast')['passphrase']) !== '';
    if ($_SERVER['REQUEST_METHOD'] === 'POST' && $on) {
        $a = is_string($_POST['amount'] ?? '') ? $_POST['amount'] ?? '' : ''; if ($a === 'other') $a = is_string($_POST['other'] ?? '') ? $_POST['other'] ?? '' : '';
        $a = str_replace([' ', 'R', 'r', "\u{a0}"], '', $a); $a = preg_match('/,\d{1,2}$/', $a) ? str_replace(',', '.', $a) : str_replace(',', '', $a);
        $mon = $canMonthly && ($_POST['often'] ?? '') === 'monthly';
        if (!preg_match('/^\d+(\.\d{1,2})?$/', $a) || $a < 10 || $a > 100000) $err = 'Enter an amount between R10 and R100 000.';
        elseif (!$f = pf_form(number_format((float)$a, 2, '.', ''), $mon)) $err = 'We could not start the donation. Please try again later.';
        else {
            $i = ''; foreach ($f as $k => $v) $i .= '<input type="hidden" name="' . h($k) . '" value="' . h($v) . '">';
            page('Confirm your donation', '<section class="band indigo sheet"><h1>R' . number_format((float)$a, 2, '.', ' ') . ($mon ? ' every month' : ', once') . '</h1><p class="lede">You will pay on Payfast’s secure site.' . ($mon ? ' You can cancel at any time.' : '') . '</p><form action="' . pf_host() . '/eng/process" method="post">' . $i . '<button class="btn">Continue to Payfast</button> <a class="alt" href="/donate">Change the amount</a></form></section>', ['private' => 1]); return;
        }
    }
    ob_start(); ?>
<section class="shead donate"><div><h1>Help keep this history free</h1><p class="lede">Donations pay for hosting, research and having historians check the exhibits.</p>
<?php if (isset($_GET['cancelled'])) echo '<p class="note" role="status">Your donation was cancelled. Nothing was charged.</p>'; if ($err) echo '<p class="note" role="alert">' . h($err) . '</p>';
if ($on) { ?><form method="post" action="/donate"><fieldset><legend>Amount</legend><div class="amts"><?php foreach ([50, 100, 250, 500] as $a) echo '<label><input type="radio" name="amount" value="' . $a . '"' . ($a === 100 ? ' checked' : '') . '><span>R' . $a . '</span></label>'; ?><label><input type="radio" name="amount" value="other" id="amt-other"><span>Other</span></label></div><label class="oth" for="other">Other amount in rand<input id="other" name="other" inputmode="decimal" autocomplete="off"></label></fieldset>
<?php if ($canMonthly) { ?><fieldset><legend>How often</legend><div class="amts two"><label><input type="radio" name="often" value="once" checked><span>Once</span></label><label><input type="radio" name="often" value="monthly"><span>Every month</span></label></div></fieldset><?php } ?>
<button class="btn">Continue</button></form>
<?php } $b = cfg('bank'); if ($b['account']) { echo '<h2>Pay by bank transfer</h2><dl>'; foreach (['holder' => 'Account name', 'bank' => 'Bank', 'account' => 'Account number', 'branch' => 'Branch code', 'type' => 'Account type'] as $k => $t) if ($b[$k]) echo "<dt>$t</dt><dd>" . h($b[$k]) . '</dd>'; echo '<dt>Reference</dt><dd>Museum donation</dd></dl>'; }
if (!$on && !$b['account']) echo '<p class="note">Online donations are not open yet. Please check back soon.</p>';
echo cfg('pbo_number') ? '<p>Section 18A tax certificates are available. PBO number ' . h(cfg('pbo_number')) . '.</p>' : ($on || $b['account'] ? '<p>We cannot currently issue Section 18A tax certificates.</p>' : ''); ?></div><figure><img src="<?= asset('art/march.svg') ?>" alt=""></figure></section>
<?php page('Donate', ob_get_clean(), ['desc' => 'Support a free digital museum of South African history.']);
}

function contribute(): void {
    $open = cfg('editor_email') !== '' && mb_strlen((string)cfg('studio_password')) >= 10;
    ob_start(); ?>
<section class="shead"><div><h1>Write for the museum</h1><p class="lede">Teachers, students, researchers and people who were there: help us record what happened. Your name goes on everything you publish.</p>
<p class="acts2"><?= $open ? '<a class="btn" href="/studio/join">Apply to contribute</a><a href="/studio">Sign in</a>' : '<span class="note">Applications are not open yet.</span>' ?></p></div><figure><img src="<?= asset('art/soweto.svg') ?>" alt=""></figure></section>
<section class="band sheet prose"><h2>How it works</h2><ul><li><b>Apply.</b> Tell us who you are and what you know about. An editor reads every application.</li><li><b>Write.</b> Contribute an exhibit, an article such as a profile or a signed opinion, or a single event for Today in History.</li><li><b>Safety check.</b> Your text is screened with Microsoft Copilot for harmful or invented content.</li><li><b>Review.</b> An editor checks your sources, then publishes it or sends it back with notes.</li></ul>
<h2>What we ask</h2><ul><li>Use your own words and link to sources a reader can open.</li><li>No propaganda. Do not write to promote or attack a party, leader, group or cause. Include the facts that do not suit your view.</li><li>Say so if you used an AI tool. It is allowed, and it is shown.</li><li>Do not name private living people without their permission.</li><li>Only send photographs you have the right to publish.</li></ul>
<p>Contributors are volunteers and are not paid. You must be 18 or older. You keep the copyright in your work and allow the museum to publish and correct it.</p></section>
<?php page('Volunteer', ob_get_clean(), ['desc' => 'Apply to write for the museum as a credited volunteer contributor.']);
}
function contributors(): void {
    $people = [];
    foreach ([...stories(), ...articles()] as $s) if (!empty($s['by'])) $people[$s['by']][] = '<a href="' . h(piece_path($s['kind'], $s['slug'])) . '">' . h($s['title']) . '</a>';
    foreach (events() as $day => $list) foreach ($list as $e) if (!empty($e['by'])) $people[$e['by']][] = '<a href="/today?d=' . $day . '">' . inline($e['title']) . '</a>, ' . day_label($day);
    ksort($people, SORT_FLAG_CASE | SORT_STRING);
    $list = '';
    foreach ($people as $name => $work) $list .= '<li><h2>' . h($name) . '</h2><ul><li>' . implode('</li><li>', $work) . '</li></ul></li>';
    page('Contributors', '<section class="band indigo"><h1>Contributors</h1><p class="lede">The volunteers whose work is in the museum.</p></section><section class="band">' . ($list ? "<ul class=\"people\">$list</ul>" : '<p class="lede">No volunteer work has been published yet.</p>') . '<p><a href="/contribute">Write for the museum</a></p></section>');
}
