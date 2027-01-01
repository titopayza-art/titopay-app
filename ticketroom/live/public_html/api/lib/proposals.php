<?php
// Proposals (Admin portal, Proposals): a short, personal case for TicketRoom
// sent to one company. Staff pick the kind of events the company runs (or a
// partner, funder or sponsor), the benefits that matter to them and add a note;
// the company gets an email with
// a private link to the proposal page (/proposal), where they can say they are
// interested, not now, or ask never to be emailed about it again.
//
// Every benefit describes something TicketRoom does today, in the words of the
// sell page. No exact rates: the page says how pricing works, and staff may add
// terms agreed with that company.
declare(strict_types=1);

const PROPOSAL_BENEFITS = [
    'free' => ['icon' => 'gift', 'title' => 'Free events cost nothing', 'text' => 'List and run free events without paying TicketRoom anything. Guests book in a few taps and keep their tickets on their phones.'],
    'tickets' => ['icon' => 'ticket', 'title' => 'Tickets your way', 'text' => 'Free or paid tickets, early-bird releases, promo codes, and a limit on how many each person can book.'],
    'page' => ['icon' => 'layout', 'title' => 'Your event page', 'text' => 'Poster, line-up, venue and times on one page you can share on WhatsApp and socials. Preview it before it goes live.'],
    'door' => ['icon' => 'scan', 'title' => 'A quick door', 'text' => 'Your team scans tickets on their own phones, even offline. Each ticket gets in once, and you watch the count go up live.'],
    'boxoffice' => ['icon' => 'store', 'title' => 'Box office', 'text' => 'Sell at the door for cash or card, with a cash-up at the end of each shift.'],
    'payouts' => ['icon' => 'wallet', 'title' => 'Get paid', 'text' => 'Live sales and analytics, then your money paid to your verified bank account after the event.'],
    'cashless' => ['icon' => 'card', 'title' => 'Cashless wristbands', 'text' => 'Guests top up from their phones and pay at vendor stalls with a wristband. Vendor sales, commission and settlement are worked out for you.'],
    'promote' => ['icon' => 'megaphone', 'title' => 'Email and SMS campaigns', 'text' => 'Campaigns to people who asked to hear from you, with unsubscribe built in (POPIA), plus a post on TicketRoom\'s socials.'],
    'team' => ['icon' => 'users', 'title' => 'Team access', 'text' => 'Scanners and box office staff get access event by event, each with their own sign-in.'],
    'safety' => ['icon' => 'shield', 'title' => 'One ticket, one person', 'text' => 'Ticket transfers cancel the old QR code, so one ticket can never get two people in. Waitlists and fair resale at face value when you sell out.'],
    'refunds' => ['icon' => 'receipt', 'title' => 'Refunds with controls', 'text' => 'Refunds need two approvals and leave a full audit trail.'],
    'insight' => ['icon' => 'chart', 'title' => 'Know what works', 'text' => 'A live dashboard of bookings and sales, and tracking links that show whether Instagram or WhatsApp brought people in.'],
    'move' => ['icon' => 'megaphone', 'title' => 'Listed on MOVE', 'text' => 'Run clubs, races and rides appear on MOVE by TicketRoom, where active people look for their next event and can ask to be emailed when a new one is listed.'],
    'racenos' => ['icon' => 'ticket', 'title' => 'Race numbers', 'text' => 'Every entry gets its own race number, shown on the ticket and at the gate. Entries already sold are numbered in the order they were booked.'],
    'medals' => ['icon' => 'scan', 'title' => 'Medals and your data', 'text' => 'Scan each finisher\'s ticket to give one medal per entry, then download every participant with race number, contact details, check-in and medal times.'],
    'local' => ['icon' => 'pin', 'title' => 'Built in South Africa', 'text' => 'A South African ticketing company, 100% Black-owned and youth-owned, built for South African events.'],
];
// The kinds of events a company runs: a first line for the proposal and the
// benefits ticked by default (staff can change them).
const PROPOSAL_SEGMENTS = [
    'festival' => ['label' => 'Festivals and concerts', 'intro' => 'Big nights need a fast gate, tickets that cannot be copied, and money that moves without cash at every stall.', 'benefits' => ['tickets', 'door', 'cashless', 'safety', 'promote', 'payouts']],
    'venue' => ['label' => 'Clubs, bars and venues', 'intro' => 'Regular nights need a box office that balances, a quick door and regulars who hear about the next one.', 'benefits' => ['boxoffice', 'door', 'page', 'promote', 'team', 'insight']],
    'business' => ['label' => 'Conferences and business events', 'intro' => 'Delegates expect a simple booking, a named ticket and a quick check-in, and you need a clear list of who came.', 'benefits' => ['tickets', 'page', 'door', 'team', 'insight', 'refunds']],
    'education' => ['label' => 'Schools and universities', 'intro' => 'School and campus events need booking that parents and students find easy, and a clear record of who came.', 'benefits' => ['free', 'tickets', 'door', 'team', 'refunds', 'local']],
    'community' => ['label' => 'Churches and community groups', 'intro' => 'Community events run on volunteers, so the tools have to be simple, and free events have to stay free.', 'benefits' => ['free', 'page', 'door', 'team', 'promote', 'local']],
    'sport' => ['label' => 'Sport clubs and tournaments', 'intro' => 'Match days need gates that move, a box office for walk-ups and safe payment at the food stalls.', 'benefits' => ['tickets', 'door', 'boxoffice', 'cashless', 'safety', 'payouts']],
    'active' => ['label' => 'Run clubs, races and active events', 'intro' => 'Race day needs entries that are easy to book, a race number for every runner, a medal for every finisher and a clean list of who took part.', 'benefits' => ['move', 'racenos', 'medals', 'tickets', 'door', 'payouts']],
    'arts' => ['label' => 'Theatre, comedy and the arts', 'intro' => 'A good run needs a page worth sharing, steady sales and a door that starts the show on time.', 'benefits' => ['page', 'tickets', 'promote', 'door', 'insight', 'safety']],
    'other' => ['label' => 'Other events', 'intro' => 'Whatever the event, you need people to find it, book it and get in without a queue.', 'benefits' => ['tickets', 'page', 'door', 'payouts', 'promote', 'safety']],
];
// Proposals to a partner, a funder or a sponsor rather than an event company. They are
// stored in the segment column like the kinds of events. Their page tells them about
// TicketRoom from the wording saved in Company documents (Site settings, documents) and
// the live records, then what is offered and asked. The same wording prints as the
// Company documents proposals. {org} is the company's name.
const PROPOSAL_AUDIENCES = [
    'partner' => ['label' => 'Partner', 'title' => 'Partnership proposal',
        'lead' => 'We would like to explore a partnership between {org} and TicketRoom.',
        'why' => 'Organisers use TicketRoom to sell tickets and run their door. Ticket buyers use it to find events and keep their tickets. A partnership reaches both through pages, emails and tools they already use.',
        'offerH' => 'What we offer', 'offer' => ['Access to the organisers and ticket buyers who use TicketRoom, through placements agreed with you.', 'Joint marketing on TicketRoom\'s email, social channels and event pages, within the consent rules of POPIA.', 'A technical integration built and tested with your team.', 'Regular reporting on what the partnership brings in.'],
        'askH' => 'What we ask', 'ask' => ['A pilot with agreed goals, dates and a way to measure it.', 'A named contact on your side.', 'A joint announcement when the pilot goes live.'],
        'does' => ['tickets', 'door', 'boxoffice', 'payouts'],
        'opening' => 'We would like to explore a partnership with {org}.', 'covers' => 'what TicketRoom does and what a partnership could look like'],
    'funder' => ['label' => 'Funder or investor', 'title' => 'Funding proposal', 'funder' => true,
        'lead' => 'TicketRoom is looking for funding to grow. This proposal sets out what we do, how we make money and what the funding would be used for.',
        'why' => 'Event organisers need ticketing, a door and payouts they can trust, at a price small events can afford. TicketRoom does all three in one system that runs on ordinary phones.',
        'offerH' => '', 'offer' => [], 'askH' => '', 'ask' => [],
        'does' => ['tickets', 'door', 'boxoffice', 'cashless', 'payouts', 'safety'],
        'opening' => 'We are looking for funding to grow, and we would like to tell {org} about it.', 'covers' => 'what TicketRoom does, how it makes money and what the funding would be used for'],
    'sponsor' => ['label' => 'Sponsor', 'title' => 'Sponsorship proposal',
        'lead' => 'We invite {org} to work with TicketRoom as a sponsor.',
        'why' => 'People come to TicketRoom when they plan a night out, a race or a family day out. A sponsor reaches them while they plan, on the pages and emails they already use.',
        'offerH' => 'What we offer', 'offer' => ['Your brand in TicketRoom\'s advertising spaces on the website, on dates agreed with you.', 'A feature in TicketRoom\'s emails to people who asked to hear about events, within the consent rules of POPIA.', 'Presence at selected events run on TicketRoom, agreed with their organisers.', 'A short report after the campaign.'],
        'askH' => 'What we ask', 'ask' => ['A sponsorship amount or package, agreed together.', 'Your logo and brand guidelines.', 'A named contact for approvals.'],
        'does' => ['tickets', 'door', 'promote', 'insight'],
        'opening' => 'We would like to invite {org} to work with TicketRoom as a sponsor.', 'covers' => 'what TicketRoom does and what a sponsorship could include'],
];
const PROPOSAL_STATUSES = ['draft', 'sent', 'viewed', 'interested', 'declined', 'opted_out', 'won', 'closed'];
const PROPOSAL_LINK_DAYS = 180;

function proposal_ref(): string
{
    do { $r = 'PR-' . strtoupper(substr(str_replace(['-', '_'], '', b64url(random_bytes(9))), 0, 6)); } while (val('SELECT 1 FROM proposals WHERE ref = ?', [$r]));
    return $r;
}
function proposal_email_key(string $email): string { return hash('sha256', strtolower(trim($email))); }
function proposal_opted_out(string $email): bool { return (bool) val('SELECT 1 FROM proposal_optouts WHERE email_hash = ?', [proposal_email_key($email)]); }
// The private link: signed, bound to this proposal and its current link version.
function proposal_key(array $p): string { return sign_link(['pp' => $p['id'], 'v' => (int) $p['link_version']], PROPOSAL_LINK_DAYS * 86400); }
function proposal_url(array $p): string { return base_url() . '/proposal?r=' . rawurlencode($p['ref']) . '&k=' . rawurlencode(proposal_key($p)); }
function proposal_by_link(string $ref, ?string $key): array
{
    $p = row('SELECT * FROM proposals WHERE ref = ?', [$ref]);
    $d = verify_link($key);
    // The same answer for a wrong reference, a wrong key or a withdrawn proposal.
    if (!$p || !$d || ($d['pp'] ?? '') !== $p['id'] || (int) ($d['v'] ?? -1) !== (int) $p['link_version'] || $p['status'] === 'draft') throw not_found('This proposal link is not valid. Ask TicketRoom for a new one.');
    return $p;
}
function proposal_is_audience(?string $segment): bool { return isset(PROPOSAL_AUDIENCES[(string) $segment]); }
// One audience as the pages use it ({org} left in the lead for the admin preview to fill).
function proposal_audience(string $key): array
{
    $a = PROPOSAL_AUDIENCES[$key];
    return ['key' => $key, 'label' => $a['label'], 'title' => $a['title'], 'lead' => $a['lead'], 'why' => $a['why'], 'funder' => !empty($a['funder']),
        'offerH' => $a['offerH'], 'offer' => $a['offer'], 'askH' => $a['askH'], 'ask' => $a['ask'],
        'does' => array_map(fn($k) => ['key' => $k] + PROPOSAL_BENEFITS[$k], $a['does'])];
}
// The company details and fees the printed documents use (Company documents, and How
// TicketRoom works in the organiser portal). Public details only.
function company_doc_basics(array $s): array
{
    $l = $s['legal']; $f = $s['fees'];
    return ['company' => ['name' => 'TicketRoom', 'entityName' => $l['entityName'], 'registrationNumber' => $l['registrationNumber'], 'showRegistration' => (bool) ($l['showRegistration'] ?? false), 'companyLine' => $l['companyLine'] ?? '',
            'website' => $l['website'], 'email' => $s['support']['email'], 'phone' => $s['support']['phone']],
        'fees' => ['online' => (int) $f['ticketFeeFixedCents'], 'boxOffice' => (int) $f['boxOfficeFeeFixedCents'], 'percentBps' => (int) $f['ticketFeeBps'],
            'commissionBps' => (int) $f['organiserCommissionBps'], 'commissionFixed' => (int) $f['organiserCommissionFixedCents']]];
}

// TicketRoom's numbers from the live records (Company documents and these proposals):
// test events and test orders are left out. Kept for an hour in the data folder so a
// proposal page stays quick on a big database; Company documents always counts afresh.
function company_numbers(bool $fresh = false): array
{
    $file = tr_data_dir() . '/company-numbers.json';
    if (!$fresh && is_file($file) && filemtime($file) > time() - 3600) {
        $c = json_decode((string) @file_get_contents($file), true);
        if (is_array($c) && isset($c['numbers'], $c['asOf']) && is_array($c['numbers'])) return $c;
    }
    $paid = 'o.status IN ' . REPORT_PAID . ' AND o.test = 0 AND e.is_test = 0';
    $live = "e.is_test = 0 AND e.status IN ('published','completed')";
    $c = ['numbers' => [
        'events' => (int) val("SELECT count(*) FROM events e WHERE $live"),
        'tickets' => (int) val("SELECT count(*) FROM tickets t JOIN orders o ON o.id = t.order_id JOIN events e ON e.id = o.event_id WHERE $paid"),
        'organisers' => (int) val("SELECT count(DISTINCT e.organiser_id) FROM events e WHERE $live"),
        'cities' => (int) val("SELECT count(DISTINCT lower(trim(e.city))) FROM events e WHERE $live AND trim(e.city) <> ''"),
        'scans' => (int) val("SELECT count(*) FROM admission_log a JOIN events e ON e.id = a.event_id WHERE a.outcome = 'admitted' AND e.is_test = 0"),
    ], 'asOf' => gmdate('Y-m-d')];
    $tmp = $file . '.' . bin2hex(random_bytes(4));
    if (@file_put_contents($tmp, json_encode($c)) !== false) { if (!@rename($tmp, $file)) @unlink($tmp); }
    return $c;
}
// What a partner, funder or sponsor proposal tells them about TicketRoom: the wording
// saved in Company documents and the live numbers. Fee amounts only when "Show our fee
// amounts" is ticked there.
function proposal_story(): array
{
    $d = setting('documents'); $legal = setting('legal'); $sup = setting('support'); $f = setting('fees');
    $lines = fn($t) => array_values(array_filter(array_map('trim', explode("\n", (string) $t)), fn($x) => $x !== ''));
    $n = company_numbers();
    return ['about' => (string) ($d['about'] ?? ''), 'mission' => (string) ($d['mission'] ?? ''), 'numbers' => $n['numbers'], 'asOf' => $n['asOf'],
        'team' => array_slice($lines($d['team'] ?? ''), 0, 6), 'askAmount' => trim((string) ($d['askAmount'] ?? '')), 'askUse' => $lines($d['askUse'] ?? ''),
        'contact' => ['name' => trim((string) ($d['contactName'] ?? '')), 'role' => trim((string) ($d['contactRole'] ?? '')),
            'email' => trim((string) ($d['contactEmail'] ?? '')) ?: (string) ($sup['email'] ?? ''), 'phone' => trim((string) ($d['contactPhone'] ?? '')) ?: (string) ($sup['phone'] ?? ''),
            'website' => (string) ($legal['website'] ?? '')],
        'companyLine' => (string) ($legal['companyLine'] ?? ''),
        'fees' => !empty($d['showFees']) ? ['online' => (int) $f['ticketFeeFixedCents'], 'boxOffice' => (int) $f['boxOfficeFeeFixedCents'], 'percentBps' => (int) $f['ticketFeeBps'],
            'commissionBps' => (int) $f['organiserCommissionBps'], 'commissionFixed' => (int) $f['organiserCommissionFixedCents']] : null];
}
function proposal_benefit_keys(array $p): array
{
    $keys = json_decode((string) $p['benefits_json'], true);
    return array_values(array_filter(is_array($keys) ? $keys : [], fn($k) => is_string($k) && isset(PROPOSAL_BENEFITS[$k])));
}
// What the company sees (the proposal page and the admin preview).
function proposal_public(array $p): array
{
    // Signed as TicketRoom: the company never sees which staff account sent it.
    $out = ['ref' => $p['ref'], 'company' => $p['company'], 'contactName' => $p['contact_name'], 'segment' => $p['segment'], 'kind' => 'organiser', 'message' => $p['message'], 'terms' => $p['terms'],
        'sentAt' => $p['sent_at'], 'status' => $p['status'], 'response' => $p['response'],
        'contactEmail' => (string) setting('support')['email']];
    if (proposal_is_audience($p['segment'])) {
        $a = proposal_audience($p['segment']);
        $a['lead'] = str_replace('{org}', (string) $p['company'], $a['lead']);
        return array_merge($out, ['kind' => $p['segment'], 'segmentLabel' => $a['label'], 'intro' => $a['lead'], 'benefits' => [], 'audience' => $a, 'story' => proposal_story()]);
    }
    $seg = PROPOSAL_SEGMENTS[$p['segment']] ?? PROPOSAL_SEGMENTS['other'];
    return $out + ['segmentLabel' => $seg['label'], 'intro' => $seg['intro'], 'benefits' => array_map(fn($k) => ['key' => $k] + PROPOSAL_BENEFITS[$k], proposal_benefit_keys($p))];
}
function proposal_admin(array $p): array
{
    $u = fn($id) => $id ? (row('SELECT full_name, email FROM users WHERE id = ?', [$id]) ?: null) : null;
    return ['id' => $p['id'], 'ref' => $p['ref'], 'company' => $p['company'], 'contactName' => $p['contact_name'], 'email' => $p['email'], 'segment' => $p['segment'],
        'message' => $p['message'], 'terms' => $p['terms'], 'benefits' => proposal_benefit_keys($p), 'status' => $p['status'], 'response' => $p['response'], 'responseNote' => $p['response_note'],
        'sendCount' => (int) $p['send_count'], 'sentAt' => $p['sent_at'], 'firstViewedAt' => $p['first_viewed_at'], 'lastViewedAt' => $p['last_viewed_at'], 'viewCount' => (int) $p['view_count'],
        'respondedAt' => $p['responded_at'], 'createdAt' => $p['created_at'], 'updatedAt' => $p['updated_at'], 'createdBy' => $u($p['created_by']), 'sentBy' => $u($p['sent_by']),
        'optedOut' => proposal_opted_out($p['email'])];
}
