<?php
// Event safety tips as a PDF (the download on the Event Safety page, /safety, and in the
// organiser portal): page 1 is six steps at a glance, as numbered circles along a path, with
// the emergency numbers; pages 2 and 3 are all the tips, with the same wording as the page,
// so people can print it, save it or send it to their group. Made here with the ticket PDF writer (lib/ticketpdf.php): real text, no
// outside library or service. When the tips on the page change, change them here too
// (dev/tests/safetypdf.js checks that every tip on the page is in the PDF).
declare(strict_types=1);

const SAFETY_NUMBERS = [
    ['112', 'Cellphone emergency', 'Emergency response from a cellphone.'],
    ['10111', 'Police', 'SAPS police emergencies.'],
    ['10177', 'Ambulance', 'Ambulance emergency services.'],
];
const SAFETY_SECTIONS = [
    ['Before you go', 'Make a simple plan', [
        'Check the venue, entry rules and your route home before you leave.',
        'Charge your phone, keep your ticket and ID accessible, and never post your ticket QR code.',
        "Tell someone you trust where you're going and when you expect to be back. If you're under 18, arrange your trip with a parent, guardian or trusted adult.",
        'Agree on a meeting point with your friends in case you get separated.',
        "Take only what you need. Keep your bag zipped and secure; don't leave valuables unattended or visible in a car.",
    ]],
    ['At the event', 'Stay aware, look out for each other', [
        'Notice the exits and where to find security or first aid when you arrive.',
        "Keep your drink with you. Don't take drinks from strangers or leave a drink unattended. If you lose sight of it or suspect it has been tampered with, don't drink it; tell a friend and venue staff.",
        "Keep your belongings close, bags zipped and phone out of easy reach. Don't leave items on the floor, at a table or with someone you don't know.",
        "Be careful about sharing your room, travel or personal details with people you've just met. Stay with your group; if someone makes you uncomfortable or follows you, go to a well-lit staffed area and tell security.",
        "Respect people's space and consent. If something feels wrong, move to a staffed area and tell security.",
        'If a friend becomes unwell or very intoxicated, stay with them and get venue medical staff or security immediately.',
        "Follow instructions from event staff, especially if a crowd is moving or an area is being cleared. Don't push; move calmly towards an open area if you feel unsafe.",
    ]],
    ['Getting home', 'Leave together, arrive safely', [
        'Use your agreed route and pickup point. Wait in a well-lit public place and check the vehicle and driver details before getting in.',
        "Use a trusted transport option. Don't accept a lift from someone you don't know or walk alone through an isolated area.",
        "Stay with your group or let someone you trust know when you're leaving; share your trip if your transport app offers it.",
        'Never drive after drinking or get into a car with an impaired driver. Arrange a sober driver or another safe ride.',
    ]],
];
const SAFETY_STREET = [
    ['On foot', "Plan your route before you set off. Use busy, well-lit streets, walk with someone where possible and skip isolated shortcuts. Keep your phone, jewellery and cash out of sight. If you think you're being followed, go into a staffed shop, venue or other busy place; don't go home or confront the person."],
    ['At an ATM', "Prefer an ATM inside a bank or shopping centre. Shield your PIN, keep your card in view and decline help from strangers. If anyone crowds or distracts you, cancel the transaction and leave; don't let anyone take your card or see your PIN."],
    ['In a car', 'Lock the doors and keep windows mostly closed in traffic. Put bags and devices out of sight before you arrive, not while parked. Choose a well-lit, staffed parking area and keep your keys ready when returning to the car.'],
    ['Meeting your ride', "Use a trusted transport service, confirm the number plate and driver before getting in, and wait in a well-lit public pickup area. Share your trip with someone you trust when possible. Don't accept an unsolicited lift or share a ride PIN with anyone except your verified driver."],
];

// The six steps on page 1 of the PDF and on the organiser portal's Event safety tips page
// (GET /api/public/safety-steps): the highlighted words are in amber. Each part break is at
// a space. Icons are drawn on a 24-unit grid, y pointing down, with M, L, C, H, V and Z only.
const SAFETY_STEPS = [
    ['route', [['Check the venue', true], [' and ', false], ['your route home', true], [' before you leave.', false]]],
    ['phone', [['Charge your phone', true], [' and ', false], ['tell someone you trust', true], [" where you're going.", false]]],
    ['group', [['Agree on a meeting point', true], [' with your friends in case you get separated.', false]]],
    ['drink', [['Keep your drink with you.', true], [' If you lose sight of it, ', false], ["don't drink it.", true]]],
    ['exit', [['Notice the exits', true], [' and where to find ', false], ['security and first aid.', true]]],
    ['home', [['Leave together,', true], [' use ', false], ['trusted transport', true], [' and never drive after drinking.', false]]],
];
const SAFETY_ICONS = [
    'route' => [['p', 'M12 21 C12 21 5 14.6 5 9.8 C5 5.9 8.1 3 12 3 C15.9 3 19 5.9 19 9.8 C19 14.6 12 21 12 21 Z'], ['c', 12, 9.8, 2.6]],
    'phone' => [['p', 'M9.2 2 H14.8 C16 2 17 3 17 4.2 V19.8 C17 21 16 22 14.8 22 H9.2 C8 22 7 21 7 19.8 V4.2 C7 3 8 2 9.2 2 Z'], ['p', 'M11 18.5 H13']],
    'group' => [['c', 9, 8, 3.2], ['p', 'M3 20 C3 16.4 5.7 14 9 14 C12.3 14 15 16.4 15 20'], ['c', 16.5, 8.6, 2.6], ['p', 'M17 14 C19.5 14.3 21 16.6 21 19.5']],
    'drink' => [['p', 'M5 4 H19 L12 12 Z'], ['p', 'M12 12 V20'], ['p', 'M8 20 H16'], ['p', 'M15.5 2 L14 6.5']],
    'exit' => [['p', 'M13 4 H18 C18.6 4 19 4.4 19 5 V19 C19 19.6 18.6 20 18 20 H13'], ['p', 'M15 12 H4'], ['p', 'M8 8 L4 12 L8 16']],
    'home' => [['p', 'M3 11 L12 4 L21 11'], ['p', 'M5.5 9.5 V20 H18.5 V9.5'], ['p', 'M10 20 V14.5 H14 V20']],
];
// An icon's path (absolute M, L, C, H, V, Z) as PDF path operators.
function safety_path(string $d): string
{
    $out = ''; $x = 0.0; $y = 0.0;
    preg_match_all('/([MLCHVZ])([^MLCHVZ]*)/', $d, $m, PREG_SET_ORDER);
    foreach ($m as [, $cmd, $args]) {
        $n = array_map('floatval', preg_split('/[\s,]+/', trim($args), -1, PREG_SPLIT_NO_EMPTY));
        if ($cmd === 'M' || $cmd === 'L') for ($i = 0; $i + 1 < count($n); $i += 2) { [$x, $y] = [$n[$i], $n[$i + 1]]; $out .= sprintf('%.2F %.2F %s ', $x, $y, $cmd === 'M' && $i === 0 ? 'm' : 'l'); }
        elseif ($cmd === 'H') { $x = $n[0]; $out .= sprintf('%.2F %.2F l ', $x, $y); }
        elseif ($cmd === 'V') { $y = $n[0]; $out .= sprintf('%.2F %.2F l ', $x, $y); }
        elseif ($cmd === 'C') for ($i = 0; $i + 5 < count($n); $i += 6) { $out .= vsprintf('%.2F %.2F %.2F %.2F %.2F %.2F c ', array_slice($n, $i, 6)); [$x, $y] = [$n[$i + 4], $n[$i + 5]]; }
        else $out .= 'h ';
    }
    return $out;
}
// An icon with its top-left corner at ($x, $top), $size points wide, as strokes in $colour.
function safety_icon(string $key, float $x, float $top, float $size, string $colour): string
{
    $k = $size / 24;
    $s = 'q ' . sprintf('%.4F 0 0 %.4F %.2F %.2F cm', $k, -$k, $x, $top) . ' ' . pdf_rgb($colour) . " RG 2 w 1 J 1 j\n";
    foreach (SAFETY_ICONS[$key] as $sh) $s .= ($sh[0] === 'c' ? pdf_circle($sh[1], $sh[2], $sh[3]) : safety_path($sh[1])) . "S\n";
    return $s . "Q\n";
}
// A step's words in lines no wider than $max: each line is a list of [word, highlighted].
function safety_rich_lines(array $parts, float $size, float $max): array
{
    $words = [];
    foreach ($parts as [$t, $hi]) foreach (preg_split('/\s+/', trim($t), -1, PREG_SPLIT_NO_EMPTY) as $w) $words[] = [$w, $hi];
    $lines = []; $cur = []; $curW = 0.0; $sp = pdf_tw(' ', $size, true);
    foreach ($words as $wd) {
        $w = pdf_tw($wd[0], $size, true);
        if ($cur && $curW + $sp + $w > $max) { $lines[] = $cur; $cur = []; $curW = 0.0; }
        $curW += ($cur ? $sp : 0) + $w; $cur[] = $wd;
    }
    if ($cur) $lines[] = $cur;
    return $lines;
}

// The TicketRoom mark for a dark background (white second ticket, navy tear line), as in
// assets/logo-mark-dark.svg; pdf_logo_mark draws the version for light paper.
function safety_mark_on_dark(float $x, float $top, float $h): string
{
    $k = $h / 48;
    return 'q ' . sprintf('%.4F 0 0 %.4F %.2F %.2F cm', $k, -$k, $x, $top) . "\n"
        . 'q ' . pdf_rotate(-24, 32, 24) . ' ' . pdf_rgb('#F2A93B') . ' rg ' . pdf_ticket_shape(3, 7, 36, 26, 3, 4) . "f Q\n"
        . 'q ' . pdf_rotate(-14, 36, 26) . " 1 1 1 rg " . pdf_ticket_shape(17, 12, 38, 28, 3, 4.5) . "f\n"
        . pdf_rgb('#0B1D3F') . " RG 2.4 w 1 J [3.2 3.6] 0 d 44 16 m 44 36 l S Q\nQ\n";
}

// Lines of text no wider than $max points (no limit on the number of lines).
function safety_wrap(string $s, float $size, float $max, bool $bold = false): array
{
    $out = []; $cur = '';
    foreach (preg_split('/\s+/', trim($s)) as $w) {
        $try = $cur === '' ? $w : "$cur $w";
        if ($cur !== '' && pdf_tw($try, $size, $bold) > $max) { $out[] = $cur; $cur = $w; } else $cur = $try;
    }
    if ($cur !== '') $out[] = $cur;
    return $out;
}

// Whose tips these are: the copyright line on the PDF and on the organiser portal page.
function safety_owner(array $s): array
{
    $host = preg_replace('#^https?://(www\.)?#i', '', rtrim((string) ($s['legal']['website'] ?: 'ticketroom.co.za'), '/'));
    return ['owner' => (string) ($s['legal']['entityName'] ?: 'TicketRoom'), 'year' => (int) date('Y'),
        'site' => strtolower($host) === 'ticketroom.co.za' ? 'www.TicketRoom.co.za' : 'www.' . $host];
}

function safety_pdf(): string
{
    $s = settings_all();
    $L = 42.0; $W = 595 - 2 * $L; $TOP = 842.0; $FOOT = 58.0;
    $INK = '#0B1A33'; $NAVY = '#0B1D3F'; $AMBER = '#F2A93B'; $MUTED = '#556074'; $LINE = '#E1E6EE';
    ['site' => $site, 'year' => $year] = safety_owner($s);
    $line = trim((string) ($s['legal']['companyLine'] ?? ''));

    $pages = []; $c = ''; $y = 0.0;
    $word = fn(float $x, float $base, float $size, string $a = '#FFFFFF') => pdf_text($x, $base, 'F2', $size, 'TICKET', $a, 0.4) . pdf_text($x + pdf_tw('TICKET', $size, true, 0.4) + 0.4, $base, 'F2', $size, 'ROOM', $AMBER, 0.4);
    $newPage = function () use (&$pages, &$c, &$y, $L, $W, $TOP, $INK, $MUTED, $LINE, $word) {
        if ($c !== '') $pages[] = $c;
        // Running head on the pages after the first.
        $c = pdf_logo_mark($L, $TOP - 34, 16) . $word($L + 26, $TOP - 46.5, 10, $INK)
            . pdf_right($L + $W, $TOP - 46, 'F2', 7.5, 'EVENT SAFETY TIPS', $MUTED)
            . pdf_rgb($LINE) . ' RG 0.8 w ' . sprintf('%.2F %.2F m %.2F %.2F l S', $L, $TOP - 58, $L + $W, $TOP - 58) . "\n";
        $y = $TOP - 80;
    };
    $need = function (float $h) use (&$y, $FOOT, $newPage) { if ($y - $h < $FOOT + 8) $newPage(); };
    $para = function (string $t, float $size, float $lh, float $x, float $w, string $colour, bool $bold = false) use (&$c, &$y) {
        foreach (safety_wrap($t, $size, $w, $bold) as $ln) { $c .= pdf_text($x, $y - $size, $bold ? 'F2' : 'F1', $size, $ln, $colour); $y -= $lh; }
    };
    $paraH = fn(string $t, float $size, float $lh, float $w, bool $bold = false) => count(safety_wrap($t, $size, $w, $bold)) * $lh;
    $heading = function (string $kick, string $title) use (&$c, &$y, $L, $INK, $AMBER) {
        $c .= pdf_rgb($AMBER) . ' rg ' . sprintf('%.2F %.2F 14 2.4 re f', $L, $y - 6) . "\n"
            . pdf_text($L + 20, $y - 8, 'F2', 7.5, strtoupper($kick), $AMBER, 1.1)
            . pdf_text($L, $y - 28, 'F2', 15, $title, $INK);
        $y -= 40;
    };
    $HEAD_H = 40.0;
    $bulletH = fn(string $t) => $paraH($t, 9.5, 12.8, $W - 16) + 4;
    $bullet = function (string $t) use (&$c, &$y, $L, $W, $INK, $AMBER, $para) {
        $c .= pdf_rgb($AMBER) . ' rg ' . pdf_circle($L + 3.5, $y - 6.6, 2.3) . "f\n";
        $para($t, 9.5, 12.8, $L + 16, $W - 16, $INK);
        $y -= 4;
    };

    // ---- page 1: six steps as numbered circles along a winding path ----
    $c = pdf_logo_mark($L, $TOP - 34, 20) . $word($L + 32, $TOP - 48.5, 12, $INK);
    if ($line !== '') $c .= pdf_text($L + 32, $TOP - 60, 'F2', 6.5, strtoupper($line), $MUTED, 0.8);
    $q = 50; $qx = $L + $W - $q; $qy = $TOP - 34 - $q;
    $c .= pdf_qr(base_url() . '/safety', $qx, $qy, $q)
        . pdf_right($qx - 8, $qy + $q - 8, 'F2', 6.5, 'SCAN FOR', $MUTED) . pdf_right($qx - 8, $qy + $q - 17, 'F2', 6.5, 'THE LATEST TIPS', $MUTED)
        . pdf_center(297.5, $TOP - 118, 'F2', 26, 'Have a good night.', $NAVY)
        . pdf_center(297.5, $TOP - 148, 'F2', 26, 'Get home safe.', $AMBER)
        . pdf_center(297.5, $TOP - 168, 'F1', 10, 'Six habits for a great event, from leaving home to getting back.', $MUTED);
    $r = 72.0; $cxL = $L + $r + 14; $cxR = 595 - $cxL; $c1 = $TOP - 184 - $r;
    $pts = array_map(fn($i, $o) => [$i % 2 ? $cxR : $cxL, $c1 - $o], range(0, 5), [0, 52, 162, 214, 324, 376]);
    // The path behind the circles.
    $c .= pdf_rgb('#E2EAF6') . ' RG 28 w 1 J 1 j ' . sprintf('%.2F %.2F m ', $pts[0][0], $pts[0][1]);
    for ($i = 1; $i < 6; $i++) {
        [$x1, $y1] = $pts[$i - 1]; [$x2, $y2] = $pts[$i]; $dx = ($x2 - $x1) * 0.55;
        $c .= sprintf('%.2F %.2F %.2F %.2F %.2F %.2F c ', $x1 + $dx, $y1, $x2 - $dx, $y2, $x2, $y2);
    }
    $c .= "S\n";
    foreach (SAFETY_STEPS as $i => [$ico, $parts]) {
        [$cx, $cy] = $pts[$i]; $right = $i % 2 === 1;
        $c .= pdf_rgb($NAVY) . ' rg ' . pdf_circle($cx, $cy, $r) . "f\n";
        foreach ([9.4, 9.0, 8.6, 8.2] as $size) { $lines = safety_rich_lines($parts, $size, 104); if (count($lines) <= 5) break; }
        $lh = $size * 1.32; $block = 21 + 6 + count($lines) * $lh;
        $top = $cy + $block / 2;
        $c .= pdf_center($cx, $top - 18, 'F2', 21, sprintf('%02d', $i + 1), $AMBER);
        $ly = $top - 27 - $size;
        foreach ($lines as $ln) {
            $sp = pdf_tw(' ', $size, true);
            $w = array_sum(array_map(fn($wd) => pdf_tw($wd[0], $size, true), $ln)) + $sp * (count($ln) - 1);
            $x = $cx - $w / 2;
            // Words of the same colour go out together.
            foreach (array_reduce($ln, function ($runs, $wd) { $k = count($runs) - 1; if ($k >= 0 && $runs[$k][1] === $wd[1]) $runs[$k][0] .= ' ' . $wd[0]; else $runs[] = $wd; return $runs; }, []) as [$t, $hi]) {
                $c .= pdf_text($x, $ly, 'F2', $size, $t, $hi ? $AMBER : '#FFFFFF');
                $x += pdf_tw($t, $size, true) + $sp;
            }
            $ly -= $lh;
        }
        // The icon on the rim, on the side facing the middle.
        $bx = $cx + ($right ? -1 : 1) * $r * 0.766; $by = $cy + $r * 0.643;
        $c .= '1 1 1 rg ' . pdf_rgb($AMBER) . ' RG 2 w ' . pdf_circle($bx, $by, 21) . "B\n" . safety_icon($ico, $bx - 11, $by + 11, 22, $NAVY);
    }
    // In an emergency: the three numbers.
    $by = 68.0; $bh = 60.0;
    $c .= pdf_rgb($NAVY) . ' rg ' . pdf_rrect($L, $by, $W, $bh, 10) . "f\n"
        . pdf_text($L + 18, $by + 35, 'F2', 7, 'IN AN EMERGENCY', $AMBER, 1.1)
        . pdf_text($L + 18, $by + 17, 'F2', 13, 'Call for help', '#FFFFFF');
    $colW = ($W - 170 - 14) / 3;
    foreach (SAFETY_NUMBERS as $i => [$num, $label]) {
        $x = $L + 170 + $i * $colW;
        $c .= pdf_text($x, $by + 29, 'F2', 19, $num, '#FFFFFF') . pdf_text($x, $by + 15, 'F1', 7.5, $label, '#C8D4EA');
    }

    // ---- pages 2 and 3: all the tips ----
    $newPage();
    $heading('Save these numbers', 'Need urgent help?');
    $para('If someone is in immediate danger, alert venue security or the medical team and call for help. Cellphone emergency 112, police 10111, ambulance 10177.', 9.5, 13, $L, $W, $MUTED);
    $y -= 8;
    $c .= pdf_text($L, $y - 9.5, 'F2', 9.5, 'Private ambulance providers:', $INK)
        . pdf_text($L + pdf_tw('Private ambulance providers: ', 9.5, true), $y - 9.5, 'F1', 9.5, "ER24 \u{00B7} 084 124     Netcare 911 \u{00B7} 082 911", $INK);
    $y -= 15;
    $para('These national providers take emergency calls. They are independent services and may charge; availability and response depend on your location. Check costs with the call-taker if you can do so without delaying urgent help.', 8.5, 11.5, $L, $W, $MUTED);
    $y -= 8;
    $call = "When calling, give the event name, exact gate or entrance, nearest road or landmark, what happened and how many people need help. Stay on the line and follow the call-taker's instructions.";
    $vary = "Emergency services can vary by area. Follow the venue's directions and tell staff where you are. For police assistance, use 10111 only for emergencies.";
    $bh = 16 + $paraH($call, 9, 12.5, $W - 28) + 4 + $paraH($vary, 8.3, 11.3, $W - 28) + 12;
    $c .= pdf_rgb('#FFF4E0') . ' rg ' . pdf_rrect($L, $y - $bh, $W, $bh, 8) . "f\n" . pdf_rgb($AMBER) . ' rg ' . sprintf('%.2F %.2F 3 %.2F re f', $L, $y - $bh + 8, $bh - 16) . "\n";
    $y -= 12;
    $para($call, 9, 12.5, $L + 16, $W - 28, $INK);
    $y -= 4;
    $para($vary, 8.3, 11.3, $L + 16, $W - 28, $MUTED);
    $y -= 24;

    // ---- the tips ----
    foreach (SAFETY_SECTIONS as [$kick, $title, $items]) {
        $need($HEAD_H + $bulletH($items[0]));
        $heading($kick, $title);
        foreach ($items as $t) { $need($bulletH($t)); $bullet($t); }
        $y -= 10;
    }

    $alc = "At events, don't buy, share or supply alcohol to anyone under 18. Venues may ask for valid ID. If someone is unwell after drinking, get medical help straight away; don't leave them alone.";
    $law = 'South African law prohibits selling or supplying liquor to minors, subject to a limited guardian-supervision exception (Liquor Act).';
    $need($HEAD_H + $paraH($alc, 9.5, 13.2, $W) + $paraH($law, 8.3, 11.3, $W) + 6);
    $heading('Alcohol and age', 'Alcohol is for 18+ only');
    $para($alc, 9.5, 13.2, $L, $W, $INK);
    $y -= 3;
    $para($law, 8.3, 11.3, $L, $W, $MUTED);
    $y -= 14;

    // ---- street-smart: two columns of cards ----
    $intro = "A few habits can help you stay aware on the way to and from an event. Crime is never the victim's fault.";
    $cw = ($W - 10) / 2;
    $cardH = fn(string $t) => 30 + $paraH($t, 8.5, 11.3, $cw - 24);
    $rows = array_chunk(SAFETY_STREET, 2);
    $need($HEAD_H + 18 + max($cardH($rows[0][0][1]), $cardH($rows[0][1][1])));
    $heading('Out and about', 'Street-smart in South Africa');
    $para($intro, 9.5, 13, $L, $W, $MUTED);
    $y -= 4;
    foreach ($rows as $row) {
        $h = max(array_map(fn($r) => $cardH($r[1]), $row));
        $need($h + 8);
        $top = $y;
        foreach ($row as $i => [$t, $txt]) {
            $x = $L + $i * ($cw + 10);
            $c .= pdf_rgb('#F3F5F9') . ' rg ' . pdf_rrect($x, $top - $h, $cw, $h, 8) . "f\n" . pdf_text($x + 12, $top - 19, 'F2', 10, $t, $INK);
            $y = $top - 27;
            $para($txt, 8.5, 11.3, $x + 12, $cw - 24, $INK);
        }
        $y = $top - $h - 8;
    }
    $y -= 6;

    // ---- speak up, and where the advice comes from ----
    $help = 'Find event security, the organiser or first aid. You can also contact TicketRoom about a ticket or account issue. For immediate danger, call emergency services.';
    $hh = 27 + $paraH($help, 9, 12.5, $W - 32) + 7;
    $need($hh + 33);
    $c .= pdf_rgb($NAVY) . ' rg ' . pdf_rrect($L, $y - $hh, $W, $hh, 8) . "f\n"
        . pdf_text($L + 16, $y - 19, 'F2', 12, 'Speak up early', '#FFFFFF');
    $y -= 27;
    $para($help, 9, 12.5, $L + 16, $W - 32, '#C8D4EA');
    $y -= 19;
    $para("These are practical precautions, not guarantees. For more guidance, see SAPS personal safety tips and SAPS advice for visitors at saps.gov.za. Contact TicketRoom: $site/contact.", 7.8, 10.6, $L, $W, $MUTED);
    $pages[] = $c;

    // ---- footers, now that the page count is known ----
    $legal = "\u{00A9} $year " . $s['legal']['entityName'] . (($s['legal']['showRegistration'] ?? false) && $s['legal']['registrationNumber'] ? "  \u{00B7}  Reg. no. " . $s['legal']['registrationNumber'] : '') . "  \u{00B7}  $site";
    $n = count($pages);
    foreach ($pages as $i => &$p) {
        $p .= pdf_rgb($LINE) . ' RG 0.8 w ' . sprintf('%.2F %.2F m %.2F %.2F l S', $L, 50, $L + $W, 50) . "\n"
            . pdf_text($L, 36, 'F1', 7.5, $legal, $MUTED) . pdf_right($L + $W, 36, 'F1', 7.5, 'Page ' . ($i + 1) . " of $n", $MUTED);
    }
    unset($p);
    return pdf_document($pages, 'Event safety tips - TicketRoom');
}
