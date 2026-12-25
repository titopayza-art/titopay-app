<?php
// Proposals (Admin portal, Proposals): a short, personal case for TicketRoom
// sent to one company. Staff pick the kind of events the company runs, the
// benefits that matter to them and add a note; the company gets an email with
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
function proposal_benefit_keys(array $p): array
{
    $keys = json_decode((string) $p['benefits_json'], true);
    return array_values(array_filter(is_array($keys) ? $keys : [], fn($k) => is_string($k) && isset(PROPOSAL_BENEFITS[$k])));
}
// What the company sees (the proposal page and the admin preview).
function proposal_public(array $p): array
{
    $seg = PROPOSAL_SEGMENTS[$p['segment']] ?? PROPOSAL_SEGMENTS['other'];
    $sender = $p['sent_by'] ? row('SELECT full_name FROM users WHERE id = ?', [$p['sent_by']]) : null;
    return ['ref' => $p['ref'], 'company' => $p['company'], 'contactName' => $p['contact_name'], 'segment' => $p['segment'], 'segmentLabel' => $seg['label'],
        'intro' => $seg['intro'], 'message' => $p['message'], 'terms' => $p['terms'],
        'benefits' => array_map(fn($k) => ['key' => $k] + PROPOSAL_BENEFITS[$k], proposal_benefit_keys($p)),
        'from' => $sender['full_name'] ?? null, 'sentAt' => $p['sent_at'], 'status' => $p['status'], 'response' => $p['response'],
        'contactEmail' => (string) setting('support')['email']];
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
