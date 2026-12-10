<?php
// /api/site/* — banner, hours, posters, callback requests, assistant, unsubscribe-by-email.
declare(strict_types=1);

route('GET', '/api/site', function () {
    $s = settings_all();
    $now = now_iso();
    // Keep the two public ad placements independently visible: a busy home
    // slot must not fill the response limit and hide every event-discovery ad.
    $posters = array_merge(
        rows("SELECT id, title, subtitle, image_upload_id, link_url, placement FROM ad_posters WHERE placement = 'home' AND active = 1 AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at > ?) ORDER BY sort_order, created_at DESC LIMIT 12", [$now, $now]),
        rows("SELECT id, title, subtitle, image_upload_id, link_url, placement FROM ad_posters WHERE placement = 'events' AND active = 1 AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at > ?) ORDER BY sort_order, created_at DESC LIMIT 12", [$now, $now]),
    );
    $today = gmdate('Y-m-d');
    $engine = $s['chatbot']['enabled'] ? assistant_ai_engine($s) : null;
    return [
        'banner' => $s['banner']['enabled'] ? ['text' => $s['banner']['text'], 'linkText' => $s['banner']['linkText'] ?? null, 'linkUrl' => $s['banner']['linkUrl'] ?? null] : null,
        'maintenance' => $s['maintenance']['enabled'] ? ['message' => $s['maintenance']['message']] : null,
        'retail' => ['enabled' => (bool) $s['retail']['enabled'], 'message' => $s['retail']['message']],
        'hours' => hours_status($s['hours']) + ['week' => $s['hours']['week'], 'note' => $s['hours']['note'],
            'upcomingHolidays' => array_slice(array_values(array_filter($s['hours']['holidays'], fn($h) => $h['date'] >= $today)), 0, 5)],
        // The operational inbox is intentionally not part of general site
        // settings. Keep its disclosure in the legal details only; visitors
        // should use the reference-tracked contact form.
        'support' => ['phone' => $s['support']['phone'], 'responseTime' => $s['support']['responseTime']],
        'legal' => array_merge($s['legal'], ['contactEmail' => $s['support']['email']]),
        'chatbot' => ['enabled' => $s['chatbot']['enabled'], 'greeting' => $s['chatbot']['greeting'], 'smart' => $engine === 'gemini',
            'languages' => sa_chat_languages(), 'maxChars' => (int) $s['aiguard']['maxQuestionChars'],
            // How the chat gets its session before AI answers (lib/aiguard.php); null when only standard answers run.
            'check' => $engine !== null ? ['mode' => aig_check_mode($s['aiguard']), 'siteKey' => aig_check_mode($s['aiguard']) === 'turnstile' ? turnstile_site_key() : null, 'action' => AIG_ACTION] : null],
        'posters' => $posters, 'cardPaymentsEnabled' => pay_ready(),
        // Google Maps parts that are on (lib/maps.php); the browser key only while a map is shown.
        'maps' => maps_public_config(),
    ];
});

route('GET', '/api/public/jobs', function () {
    $today = (new DateTimeImmutable('now', new DateTimeZone('Africa/Johannesburg')))->format('Y-m-d');
    return ['jobs' => rows("SELECT id, title, department, location, employment_type, summary, description, application_url, closes_at, created_at FROM job_posts WHERE status = 'published' AND (closes_at IS NULL OR closes_at >= ?) ORDER BY created_at DESC LIMIT 100", [$today])];
});

const CB_CATEGORIES = ['tickets', 'refund', 'tag', 'payment', 'account', 'organiser', 'advertising', 'callback', 'other'];
route('POST', '/api/site/callback', function () {
    limit('callback', 5, 3600);
    human_check();
    $b = check(body(), ['fullName' => R::str(['min' => 2, 'max' => 120]), 'phone' => R::contactPhone(), 'email' => R::email(),
        'topic' => R::oneOf(CB_CATEGORIES, ['optional' => true, 'fallback' => 'callback']), 'message' => R::text(['max' => 2000]),
        'preferredTime' => R::str(['optional' => true, 'max' => 60]), 'source' => R::oneOf(['web', 'chat'], ['optional' => true, 'fallback' => 'web'])]);
    if ($b['message'] === '') throw invalid(['message' => 'This field is required.']);
    $s = settings_all();
    $ref = reference('CB');
    tx(function () use ($b, $s, $ref) {
        $now = now_iso();
        insert('support_cases', ['id' => uuid(), 'reference' => $ref, 'user_id' => user()['id'] ?? null, 'email' => $b['email'], 'category' => $b['topic'],
            'subject' => "Callback request: {$b['topic']}", 'body' => $b['message'], 'status' => 'open', 'full_name' => $b['fullName'], 'phone' => $b['phone'],
            'preferred_time' => $b['preferredTime'] ?? null, 'source' => $b['source'], 'due_at' => iso_in(48 * 3600), 'created_at' => $now, 'updated_at' => $now]);
        outbox_enqueue(['to' => $s['support']['email'], 'subject' => "[TicketRoom] Callback $ref: {$b['topic']}",
            'body' => "New callback request $ref\n\nName: {$b['fullName']}\nPhone: {$b['phone']}\nEmail: {$b['email']}\nTopic: {$b['topic']}\nPreferred time: " . ($b['preferredTime'] ?? 'any') . "\nVia: {$b['source']}\n\n{$b['message']}\n\nRespond within {$s['support']['responseTime']}. Manage it in Admin portal → Support."]);
        outbox_enqueue(['to' => $b['email'], 'userId' => user()['id'] ?? null] + tpl('callbackReceived', ['name' => $b['fullName'], 'reference' => $ref,
            'responseTime' => $s['support']['responseTime'], 'email' => $s['support']['email'], 'hoursNote' => $s['hours']['note']]));
    });
    return json_out(['reference' => $ref, 'responseTime' => $s['support']['responseTime']], 201);
});

// The Contact page: customers and event organisers write in with the event,
// the kind of query and (for customers) an order reference or wristband code.
const CONTACT_TYPES = [
    'customer' => ['tickets' => ['tickets', 'My tickets'], 'order' => ['payment', 'Payment or order problem'], 'refund' => ['refund', 'Refund'], 'transfer' => ['tickets', 'Transfer a ticket'],
        'cashless' => ['tag', 'Cashless or wristband'], 'account' => ['account', 'My account'], 'event' => ['other', 'Question about an event'], 'other' => ['other', 'Something else']],
    'organiser' => ['partnership' => ['organiser', 'Partnership enquiry'], 'advertising' => ['organiser', 'Advertising enquiry'], 'selling' => ['organiser', 'Selling tickets'], 'setup' => ['organiser', 'Setting up an event'], 'payouts' => ['payment', 'Payouts'], 'verification' => ['organiser', 'Verification documents'],
        'promote' => ['organiser', 'Promoting my event'], 'cashless' => ['tag', 'Cashless and vendors'], 'account' => ['account', 'My organiser account'], 'other' => ['other', 'Something else']],
];
route('POST', '/api/site/contact', function () {
    limit('contact', 8, 3600);
    human_check();
    $b = check(body(), ['audience' => R::oneOf(['customer', 'organiser']), 'fullName' => R::str(['min' => 2, 'max' => 120]), 'email' => R::email(),
        'phone' => R::str(['optional' => true, 'max' => 30]), 'eventSlug' => R::str(['optional' => true, 'max' => 160]), 'eventName' => R::str(['optional' => true, 'max' => 160]),
        'companyName' => R::str(['optional' => true, 'max' => 160]), 'partnerType' => R::oneOf(['event-organiser', 'venue', 'artist-brand', 'corporate-institution', 'technology-commercial', 'other'], ['optional' => true]),
        'partnerTimeline' => R::oneOf(['within-1-month', '1-3-months', '3-6-months', 'exploring'], ['optional' => true]),
        'socialHandle' => R::str(['optional' => true, 'max' => 60, 'pattern' => '/^@?[A-Za-z0-9._-]{1,50}$/', 'message' => 'Enter a social handle such as @ticketroom_za.']),
        'website' => R::str(['optional' => true, 'max' => 300, 'pattern' => '/^https?:\/\/[^\s]+$/i', 'message' => 'Enter a full website or social-profile URL, including https://.']),
        'queryType' => R::str(['max' => 20]), 'reference' => R::str(['optional' => true, 'max' => 40]), 'message' => R::text(['max' => 4000])]);
    $types = CONTACT_TYPES[$b['audience']];
    if (!isset($types[$b['queryType']])) throw invalid(['queryType' => 'Choose a type of query.']);
    if (trim($b['message']) === '') throw invalid(['message' => 'This field is required.']);
    $isPartnership = $b['audience'] === 'organiser' && $b['queryType'] === 'partnership';
    $isAdvertising = $b['audience'] === 'organiser' && $b['queryType'] === 'advertising';
    if ($isPartnership && empty($b['companyName'])) throw invalid(['companyName' => 'Enter your organisation or business name.']);
    if ($isPartnership && empty($b['partnerType'])) throw invalid(['partnerType' => 'Choose the kind of partnership you are proposing.']);
    if ($isAdvertising && empty($b['companyName'])) throw invalid(['companyName' => 'Enter your business or organisation name.']);
    [$category, $topic] = $types[$b['queryType']];
    $ev = !empty($b['eventSlug']) ? row('SELECT id, title, organiser_id FROM events WHERE slug = ?', [$b['eventSlug']]) : null;
    $eventName = $ev['title'] ?? ($b['eventName'] ?? null);
    $s = settings_all();
    $ref = reference('CQ');
    $who = $isPartnership ? 'Partnership enquiry' : ($isAdvertising ? 'Advertising enquiry' : ($b['audience'] === 'organiser' ? 'Event organiser' : 'Customer'));
    $partnerTypes = ['event-organiser' => 'Event organiser or promoter', 'venue' => 'Venue or entertainment space', 'artist-brand' => 'Artist or entertainment brand',
        'corporate-institution' => 'Corporate or institution', 'technology-commercial' => 'Technology or commercial partner', 'other' => 'Other'];
    $partnerTimelines = ['within-1-month' => 'Within a month', '1-3-months' => 'In 1–3 months', '3-6-months' => 'In 3–6 months', 'exploring' => 'Just exploring'];
    $partnerDetails = $isPartnership ? "\nOrganisation: {$b['companyName']}\nPartnership type: " . $partnerTypes[$b['partnerType']] . (!empty($b['website']) ? "\nWebsite: {$b['website']}" : '')
        . (!empty($b['socialHandle']) ? "\nSocial handle: {$b['socialHandle']}" : '')
        . (!empty($b['partnerTimeline']) ? "\nExpected timeframe: " . $partnerTimelines[$b['partnerTimeline']] : '')
        : ($isAdvertising ? "\nBusiness or organisation: {$b['companyName']}" . (!empty($b['website']) ? "\nPoster destination: {$b['website']}" : '') : '');
    $details = "$who: {$b['fullName']} <{$b['email']}>" . (!empty($b['phone']) ? "\nPhone: {$b['phone']}" : '') . $partnerDetails . ($eventName ? "\nEvent or project: $eventName" : '')
        . (!empty($b['reference']) ? "\nOrder reference or wristband: " . strtoupper(trim($b['reference'])) : '') . "\nQuery: $topic\n\n{$b['message']}";
    tx(function () use ($b, $s, $ref, $category, $topic, $ev, $details, $who) {
        $now = now_iso();
        insert('support_cases', ['id' => uuid(), 'reference' => $ref, 'user_id' => user()['id'] ?? null, 'email' => $b['email'], 'category' => $category,
            'subject' => "$who: $topic", 'body' => $details, 'status' => 'open', 'full_name' => $b['fullName'], 'phone' => $b['phone'] ?? null,
            'source' => 'web', 'event_id' => $ev['id'] ?? null, 'due_at' => iso_in(48 * 3600), 'created_at' => $now, 'updated_at' => $now]);
        outbox_enqueue(['to' => $s['support']['email'], 'subject' => "[TicketRoom] $ref $who: $topic", 'body' => "New message $ref\n\n$details\n\nRespond within {$s['support']['responseTime']}. Manage it in Admin portal → Support."]);
        outbox_enqueue(['to' => $b['email'], 'userId' => user()['id'] ?? null] + tpl('contactReceived', ['name' => $b['fullName'], 'reference' => $ref, 'topic' => $topic,
            'responseTime' => $s['support']['responseTime'], 'email' => $s['support']['email'], 'hoursNote' => $s['hours']['note']]));
    });
    return json_out(['reference' => $ref, 'responseTime' => $s['support']['responseTime']], 201);
});

// A chat session for AI answers: after the Turnstile check (or straight away
// when the check is switched off for the chat). See lib/aiguard.php.
route('POST', '/api/site/chat/session', function () {
    limit('chatsession', 60, 3600);
    if (!setting('chatbot')['enabled']) throw new AppError(503, 'assistant_off', 'The assistant is offline. Please use the contact form at /contact or request a callback.');
    $b = check(body(), ['token' => R::str(['optional' => true, 'max' => 2048])]);
    return aig_start_session((string) ($b['token'] ?? ''));
});

route('POST', '/api/site/chat', function () {
    limit('chat', 20, 60);
    limit('chatday', 200, 86400);
    if (!setting('chatbot')['enabled']) throw new AppError(503, 'assistant_off', 'The assistant is offline. Please use the contact form at /contact or request a callback.');
    $b = check(body(), ['message' => R::str(['min' => 1, 'max' => 4000]), 'conversation' => R::str(['optional' => true, 'max' => 40, 'pattern' => '/^[A-Za-z0-9_-]+$/']),
        'history' => R::arr(R::obj(['role' => R::oneOf(['user', 'assistant']), 'text' => R::str(['max' => 2000])]), ['optional' => true, 'max' => 12]), 'stream' => R::bool(['optional' => true, 'fallback' => false]),
        'lang' => R::oneOf(array_merge(['auto'], array_keys(SA_LANGS)), ['optional' => true, 'fallback' => 'auto']),
        'requestId' => R::str(['optional' => true, 'max' => 40, 'pattern' => '/^[A-Za-z0-9_-]+$/']), 'standard' => R::bool(['optional' => true, 'fallback' => false])]);
    aig_check_size($b['message']);
    // Every control (session, human check, limits, abuse, budget) runs here,
    // before anything is sent to an AI service.
    $gate = aig_admit($b['message'], $b);
    if (($gate['notice'] ?? null) === 'verify') return ['verify' => true, 'text' => AIG_VERIFY_TEXT, 'source' => 'check', 'suggestions' => [], 'cards' => []];
    $conv = $b['conversation'] ?? random_token(9);
    if (!$b['stream'] || empty(setting('ai')['stream']) || ai_blocked() !== null) {
        try { return assistant_reply($b['message'], $b['history'] ?? [], $conv, null, $b['lang'], $gate); } finally { aig_done($gate); }
    }
    // Server-sent events: "delta" pieces of text as Gemini writes them, then "done" with the whole answer.
    return new Response(null, 200, ['Content-Type' => 'text/event-stream; charset=utf-8', 'Cache-Control' => 'no-cache, no-store', 'X-Accel-Buffering' => 'no'], false, null, function () use ($b, $conv, $gate) {
        $send = function (string $event, array $data) { echo "event: $event\ndata: " . json_encode_out($data) . "\n\n"; if (ob_get_level() > 0) @ob_flush(); flush(); };
        $send('start', ['ok' => true]);
        try { $send('done', assistant_reply($b['message'], $b['history'] ?? [], $conv, fn(string $t) => $send('delta', ['text' => $t]), $b['lang'], $gate)); }
        catch (Throwable $e) { error_log('[assistant] stream: ' . $e->getMessage()); $send('error', ['message' => 'The assistant could not answer just now.']); }
        finally { aig_done($gate); }
    });
});

route('POST', '/api/site/chat/:id/feedback', function ($a) {
    limit('chatfb', 30, 60);
    // Only the person who had the conversation can rate its answers, once.
    $b = check(body(), ['helpful' => R::bool(), 'conversation' => R::str(['max' => 40, 'pattern' => '/^[A-Za-z0-9_-]+$/'])]);
    q('UPDATE chat_messages SET helpful = ? WHERE id = ? AND conversation = ? AND helpful IS NULL', [$b['helpful'] ? 1 : 0, (int) $a['id'], $b['conversation']]);
    return ['ok' => true];
});

route('POST', '/api/site/posters/:id/click', function ($a) {
    limit('adclick', 60, 60);
    if (preg_match('/^[0-9a-f-]{36}$/', $a['id'])) q('UPDATE ad_posters SET clicks = clicks + 1 WHERE id = ?', [$a['id']]);
    return ['ok' => true];
});

// Always answers the same way; only sends a signed link to the address itself.
route('POST', '/api/site/unsubscribe-request', function () {
    limit('unsubreq', 5, 3600);
    $b = check(body(), ['email' => R::email()]);
    $u = row("SELECT id, full_name FROM users WHERE lower(email) = ? AND status = 'active'", [$b['email']]);
    $n = row("SELECT id FROM newsletter_subscribers WHERE lower(email) = ? AND status <> 'unsubscribed'", [$b['email']]);
    if ($u || $n) {
        $url = base_url() . '/unsubscribe?t=' . sign_link($u ? ['u' => $u['id'], 'all' => true] : ['n' => $n['id']], 7 * 86400);
        outbox_enqueue(['to' => $b['email'], 'userId' => $u['id'] ?? null] + tpl('unsubscribeLink', ['name' => $u['full_name'] ?? null, 'url' => $url]));
    }
    return ['ok' => true, 'message' => "If that email is on any TicketRoom list, we've sent it a link to unsubscribe from all marketing."];
});

// ---- TicketRoom updates (newsletter). Double opt-in: a subscription only
// counts once the person clicks the link in the confirmation email.
const NEWS_CONFIRM_TTL = 7 * 86400;
route('POST', '/api/site/subscribe', function () {
    limit('subscribe', 10, 3600);
    human_check();
    $b = check(body(), ['email' => R::email(), 'source' => R::str(['optional' => true, 'max' => 40])]);
    $email = $b['email'];
    $done = ['ok' => true, 'status' => 'pending', 'message' => "Thanks. If $email isn't on our list yet, we've sent it an email: click the link in it to confirm."];
    $row = row('SELECT * FROM newsletter_subscribers WHERE lower(email) = ?', [$email]);
    // Same answer whether or not the address is already on the list, so the
    // form never reveals who subscribes.
    if ($row && $row['status'] === 'subscribed') return $done;
    $now = now_iso();
    // A signed-in person whose email is already confirmed needs no second email.
    $u = user();
    $direct = $u && strtolower($u['email']) === $email && $u['emailVerified'];
    $id = $row['id'] ?? uuid();
    tx(function () use ($row, $id, $email, $now, $direct, $b) {
        if ($row) q('UPDATE newsletter_subscribers SET status = ?, source = ?, updated_at = ?, confirmed_at = ?, unsubscribed_at = NULL WHERE id = ?', [$direct ? 'subscribed' : 'pending', $b['source'] ?? 'web', $now, $direct ? $now : null, $id]);
        else insert('newsletter_subscribers', ['id' => $id, 'email' => $email, 'status' => $direct ? 'subscribed' : 'pending', 'source' => $b['source'] ?? 'web', 'created_at' => $now, 'updated_at' => $now, 'confirmed_at' => $direct ? $now : null]);
    });
    if ($direct) return ['ok' => true, 'status' => 'subscribed', 'message' => "You're subscribed. Updates go to $email."];
    // Only one confirmation email per address every 10 minutes.
    if (!$row || $row['status'] !== 'pending' || to_unix($row['updated_at']) < microtime(true) - 600) {
        outbox_enqueue(['to' => $email] + tpl('newsletterConfirm', ['url' => base_url() . '/subscribe?t=' . sign_link(['n' => $id, 'confirm' => true], NEWS_CONFIRM_TTL)]));
    }
    return $done;
});
route('POST', '/api/site/subscribe/confirm', function () {
    limit('subconfirm', 30, 3600);
    $b = check(body(), ['token' => R::str(['max' => 600])]);
    $d = verify_link($b['token']);
    $row = $d && !empty($d['n']) && !empty($d['confirm']) ? row('SELECT * FROM newsletter_subscribers WHERE id = ?', [$d['n']]) : null;
    if (!$row) throw bad('This confirmation link is invalid or has expired. Subscribe again and we will send a new one.');
    if ($row['status'] !== 'subscribed') q("UPDATE newsletter_subscribers SET status = 'subscribed', confirmed_at = ?, updated_at = ?, unsubscribed_at = NULL WHERE id = ?", [now_iso(), now_iso(), $row['id']]);
    return ['ok' => true, 'email' => $row['email']];
});
