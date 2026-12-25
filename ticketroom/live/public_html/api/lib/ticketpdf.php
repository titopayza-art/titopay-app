<?php
// Tickets as a PDF, attached to the order email. Built here, with no outside
// library or service: one A4 page per ticket, the QR code drawn as vector
// squares so it prints sharp at any size. The page follows TicketRoom's ticket
// design, the same as the ticket in My tickets and the saved ticket image:
// logo, navy header with the event, the details, the QR code in a frame, a
// tear line, the ticket code, and the tagline underneath.
declare(strict_types=1);

const TICKET_PDF_MAX = 60; // larger orders get the link only (the email would get too big)

// Text for the PDF's built-in fonts (Windows-1252), escaped for a PDF string.
function pdf_str(string $s): string
{
    $s = str_replace(["\u{2019}", "\u{2018}", "\u{201C}", "\u{201D}", "\u{2013}", "\u{2014}"], ["'", "'", '"', '"', '-', '-'], $s);
    $w = @iconv('UTF-8', 'Windows-1252//TRANSLIT//IGNORE', $s);
    if ($w === false) $w = preg_replace('/[^\x20-\x7e]/', '?', $s);
    return '(' . strtr($w, ['\\' => '\\\\', '(' => '\\(', ')' => '\\)', "\r" => '', "\n" => ' ']) . ')';
}
// Rough width of text in points (Helvetica averages about half an em).
function pdf_width(string $s, float $size, bool $bold = false): float { return mb_strlen($s) * $size * ($bold ? 0.56 : 0.5); }
function pdf_wrap(string $s, float $size, float $max, bool $bold = false, int $lines = 3): array
{
    $out = []; $cur = '';
    foreach (preg_split('/\s+/', trim($s)) as $word) {
        $try = $cur === '' ? $word : "$cur $word";
        if ($cur !== '' && pdf_tw($try, $size, $bold) > $max) { $out[] = $cur; $cur = $word; } else $cur = $try;
    }
    if ($cur !== '') $out[] = $cur;
    if (count($out) > $lines) {
        $out = array_slice($out, 0, $lines);
        $last = $out[$lines - 1];
        while (mb_strlen($last) > 1 && pdf_tw("$last...", $size, $bold) > $max) $last = mb_substr($last, 0, -1);
        $out[$lines - 1] = rtrim($last) . '...';
    }
    return $out;
}
// Exact widths of the built-in Helvetica fonts (Adobe's metrics in 1/1000 em,
// characters 32 to 126), so text can be centred and right-aligned properly.
const PDF_HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
    1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
    333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const PDF_HELV_BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
    975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
    333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
// Width of text in points; $spacing is the extra space between letters.
function pdf_tw(string $s, float $size, bool $bold = false, float $spacing = 0): float
{
    $m = $bold ? PDF_HELV_BOLD : PDF_HELV;
    $w = 0; $n = 0;
    foreach (mb_str_split($s) as $ch) { $o = mb_ord($ch); $w += $o >= 32 && $o <= 126 ? $m[$o - 32] : ($o === 0xB7 ? 278 : 556); $n++; }
    return $w * $size / 1000 + max(0, $n - 1) * $spacing;
}
function pdf_rgb(string $hex): string
{
    $h = ltrim($hex, '#');
    return sprintf('%.3F %.3F %.3F', hexdec(substr($h, 0, 2)) / 255, hexdec(substr($h, 2, 2)) / 255, hexdec(substr($h, 4, 2)) / 255);
}
function pdf_text(float $x, float $y, string $font, float $size, string $s, string $colour = '#0B1A33', float $spacing = 0): string
{
    return 'BT ' . pdf_rgb($colour) . " rg /$font " . sprintf('%.1F', $size) . ' Tf ' . sprintf('%.2F Tc %.2F %.2F', $spacing, $x, $y) . ' Td ' . pdf_str($s) . " Tj ET\n";
}
// Centred on $mid, or ending at $right. Fonts: F1 Helvetica, F2 Helvetica-Bold.
function pdf_center(float $mid, float $y, string $font, float $size, string $s, string $colour, float $spacing = 0): string
{
    return pdf_text($mid - pdf_tw($s, $size, $font === 'F2', $spacing) / 2, $y, $font, $size, $s, $colour, $spacing);
}
function pdf_right(float $right, float $y, string $font, float $size, string $s, string $colour): string
{
    return pdf_text($right - pdf_tw($s, $size, $font === 'F2'), $y, $font, $size, $s, $colour);
}
// The largest size (down to $min) at which the text fits in $max points.
function pdf_fit(string $s, float $size, float $max, bool $bold = true, float $min = 8): float
{
    while ($size > $min && pdf_tw($s, $size, $bold) > $max) $size -= 0.5;
    return $size;
}

// Shapes. Curves use the usual 0.5523 factor for quarter circles.
const PDF_K = 0.5523;
// A rectangle with rounded corners; ($x, $y) is the bottom-left corner.
function pdf_rrect(float $x, float $y, float $w, float $h, float $r): string
{
    $k = PDF_K * $r;
    $p = fn(float ...$v) => implode(' ', array_map(fn($n) => sprintf('%.2F', $n), $v));
    return $p($x + $r, $y) . " m\n" . $p($x + $w - $r, $y) . " l\n" . $p($x + $w - $r + $k, $y, $x + $w, $y + $r - $k, $x + $w, $y + $r) . " c\n"
        . $p($x + $w, $y + $h - $r) . " l\n" . $p($x + $w, $y + $h - $r + $k, $x + $w - $r + $k, $y + $h, $x + $w - $r, $y + $h) . " c\n"
        . $p($x + $r, $y + $h) . " l\n" . $p($x + $r - $k, $y + $h, $x, $y + $h - $r + $k, $x, $y + $h - $r) . " c\n"
        . $p($x, $y + $r) . " l\n" . $p($x, $y + $r - $k, $x + $r - $k, $y, $x + $r, $y) . " c h\n";
}
function pdf_circle(float $cx, float $cy, float $r): string
{
    $k = PDF_K * $r;
    return sprintf("%.2F %.2F m %.2F %.2F %.2F %.2F %.2F %.2F c %.2F %.2F %.2F %.2F %.2F %.2F c %.2F %.2F %.2F %.2F %.2F %.2F c %.2F %.2F %.2F %.2F %.2F %.2F c h\n",
        $cx + $r, $cy, $cx + $r, $cy + $k, $cx + $k, $cy + $r, $cx, $cy + $r, $cx - $k, $cy + $r, $cx - $r, $cy + $k, $cx - $r, $cy,
        $cx - $r, $cy - $k, $cx - $k, $cy - $r, $cx, $cy - $r, $cx + $k, $cy - $r, $cx + $r, $cy - $k, $cx + $r, $cy);
}
// The logo's ticket shape (rounded corners, a notch on each side), in the
// logo's own coordinates (y pointing down, as in logo-mark.svg).
function pdf_ticket_shape(float $x, float $y, float $w, float $h, float $r, float $n): string
{
    $k = PDF_K * $r; $nk = PDF_K * $n; $m = $y + $h / 2;
    $p = fn(float ...$v) => implode(' ', array_map(fn($v) => sprintf('%.3F', $v), $v));
    return $p($x + $r, $y) . ' m ' . $p($x + $w - $r, $y) . ' l ' . $p($x + $w - $r + $k, $y, $x + $w, $y + $r - $k, $x + $w, $y + $r) . ' c '
        . $p($x + $w, $m - $n) . ' l ' . $p($x + $w - $nk, $m - $n, $x + $w - $n, $m - $nk, $x + $w - $n, $m) . ' c ' . $p($x + $w - $n, $m + $nk, $x + $w - $nk, $m + $n, $x + $w, $m + $n) . ' c '
        . $p($x + $w, $y + $h - $r) . ' l ' . $p($x + $w, $y + $h - $r + $k, $x + $w - $r + $k, $y + $h, $x + $w - $r, $y + $h) . ' c '
        . $p($x + $r, $y + $h) . ' l ' . $p($x + $r - $k, $y + $h, $x, $y + $h - $r + $k, $x, $y + $h - $r) . ' c '
        . $p($x, $m + $n) . ' l ' . $p($x + $nk, $m + $n, $x + $n, $m + $nk, $x + $n, $m) . ' c ' . $p($x + $n, $m - $nk, $x + $nk, $m - $n, $x, $m - $n) . ' c '
        . $p($x, $y + $r) . ' l ' . $p($x, $y + $r - $k, $x + $r - $k, $y, $x + $r, $y) . " c h\n";
}
// SVG's rotate(a, cx, cy) as a PDF matrix.
function pdf_rotate(float $deg, float $cx, float $cy): string
{
    $c = cos(deg2rad($deg)); $s = sin(deg2rad($deg));
    return sprintf('%.5F %.5F %.5F %.5F %.4F %.4F cm', $c, $s, -$s, $c, $cx - $c * $cx + $s * $cy, $cy - $s * $cx - $c * $cy);
}
// The TicketRoom mark (assets/logo-mark-dark.svg, 64 x 48) with its top-left
// corner at ($x, $top), $h points tall.
function pdf_logo_mark(float $x, float $top, float $h): string
{
    $k = $h / 48;
    return 'q ' . sprintf('%.4F 0 0 %.4F %.2F %.2F cm', $k, -$k, $x, $top) . "\n"
        . 'q ' . pdf_rotate(-24, 32, 24) . ' ' . pdf_rgb('#F2A93B') . ' rg ' . pdf_ticket_shape(3, 7, 36, 26, 3, 4) . "f Q\n"
        . 'q ' . pdf_rotate(-14, 36, 26) . ' ' . pdf_rgb('#0B1D3F') . ' rg ' . pdf_ticket_shape(17, 12, 38, 28, 3, 4.5) . "f\n"
        . "1 1 1 RG 2.4 w 1 J [3.2 3.6] 0 d 44 16 m 44 36 l S Q\nQ\n";
}

// A whole PDF from page content streams. Fonts: F1 Helvetica, F2 Helvetica-Bold, F3 Courier-Bold.
function pdf_document(array $pages, string $title): string
{
    $objs = [];
    $objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
    $objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
    $objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
    $objs[5] = '<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>';
    $objs[6] = '<< /Title ' . pdf_str($title) . ' /Producer (TicketRoom) /Creator (TicketRoom) >>';
    $kids = [];
    $n = 7;
    foreach ($pages as $content) {
        $zip = function_exists('gzcompress');
        $data = $zip ? gzcompress($content, 6) : $content;
        $objs[$n] = '<< /Length ' . strlen($data) . ($zip ? ' /Filter /FlateDecode' : '') . " >>\nstream\n" . $data . "\nendstream";
        $objs[$n + 1] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ' . $n . ' 0 R >>';
        $kids[] = ($n + 1) . ' 0 R';
        $n += 2;
    }
    $objs[2] = '<< /Type /Pages /Kids [' . implode(' ', $kids) . '] /Count ' . count($kids) . ' >>';
    ksort($objs);
    $out = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
    $offsets = [];
    foreach ($objs as $i => $body) { $offsets[$i] = strlen($out); $out .= "$i 0 obj\n$body\nendobj\n"; }
    $xref = strlen($out);
    $count = max(array_keys($objs)) + 1;
    $out .= "xref\n0 $count\n0000000000 65535 f \n";
    for ($i = 1; $i < $count; $i++) $out .= sprintf("%010d 00000 n \n", $offsets[$i] ?? 0);
    return $out . "trailer\n<< /Size $count /Root 1 0 R /Info 6 0 R >>\nstartxref\n$xref\n%%EOF\n";
}

// The QR code as filled squares, bottom-left corner at ($x, $y), $size points wide.
function pdf_qr(string $payload, float $x, float $y, float $size): string
{
    $m = tr_qr_matrix($payload, 'M');
    $n = count($m);
    $cell = $size / $n;
    $s = pdf_rgb('#0B1A33') . " rg\n";
    for ($r = 0; $r < $n; $r++) {
        for ($c = 0; $c < $n; $c++) {
            if (!$m[$r][$c]) continue;
            $start = $c;
            while ($c + 1 < $n && $m[$r][$c + 1]) $c++;
            $s .= sprintf("%.3F %.3F %.3F %.3F re\n", $x + $start * $cell, $y + $size - ($r + 1) * $cell, ($c - $start + 1) * $cell, $cell);
        }
    }
    return $s . "f\n";
}

// Where, as on the ticket in My tickets: the venue and the town, each once
// (some events have the venue typed into the address as well).
function ticket_pdf_place(array $e): string
{
    $parts = [];
    $venue = trim((string) ($e['venue_name'] ?? ''));
    foreach ([$venue !== '' ? $venue : ($e['address'] ?? ''), $e['city'] ?? ''] as $p) {
        $p = trim((string) $p);
        if ($p !== '' && !str_contains(mb_strtolower(implode(', ', $parts)), mb_strtolower($p))) $parts[] = $p;
    }
    return implode(', ', $parts);
}

// One page for one ticket.
function ticket_pdf_page(array $t, array $e, array $o, int $i, int $of): string
{
    $W = 595; $MID = $W / 2; $X = 78; $CW = 439; $R = $X + $CW;
    $C = ['navy' => '#0B1D3F', 'amber' => '#F2A93B', 'ink' => '#0E1A30', 'muted' => '#5E6C84', 'line' => '#E2E7F0', 'soft' => '#C9D5EA', 'dash' => '#C3CDE0'];
    $test = (int) ($t['test'] ?? 0) === 1; $testEvent = (int) ($e['is_test'] ?? 0) === 1;

    // What goes on the ticket, worked out first so the page can make room.
    $titleSize = 26;
    $title = pdf_wrap((string) $e['title'], $titleSize, $CW - 60, true, 2);
    if (count($title) > 1) { $titleSize = 22; $title = pdf_wrap((string) $e['title'], $titleSize, $CW - 60, true, 2); }
    // A run club or attraction ticket shows the session it was booked for.
    $start = !empty($t['visit_starts_at']) ? $t['visit_starts_at'] : $e['starts_at'];
    $when = !empty($t['visit_at']) && strlen((string) $t['visit_at']) === 10 ? sched_visit_label((string) $t['visit_at'], $e) : sa_time($start, 'D, j M Y') . ', ' . time_str($start);
    $place = pdf_wrap(ticket_pdf_place($e), 12, $CW - 60, true, 2);
    $rows = [['Ticket', (string) ($t['type_name'] ?? 'Ticket')]];
    if (!empty($t['seat_label'])) $rows[] = ['Seat', (string) $t['seat_label']];
    $rows[] = ['Holder', (string) ($t['holder_name'] ?: ($o['buyer_name'] ?: 'Not set'))];
    if ((int) ($t['admits'] ?? 1) > 1) $rows[] = ['Admits', (int) $t['admits'] . ' people'];
    $rows[] = ['Order', (string) $o['reference']];
    $headH = 34 + 34 + (count($title) - 1) * ($titleSize * 1.15) + 24 + count($place) * 17 + 24;
    $band = $test || $testEvent ? 30 : 0;
    // The QR frame gives way when the event name is long or there are many rows.
    $fixed = $headH + $band + 34 + count($rows) * 22 + 6 + 20 + 22 + 36 + 40 + 24 + 26;
    $box = max(160, min(200, 748 - 116 - $fixed));

    // Logo: the mark and the TICKETROOM wordmark, centred above the ticket.
    $wT = pdf_tw('TICKET', 24, true); $wR = pdf_tw('ROOM', 24, true);
    $lx = $MID - (40 + 10 + $wT + $wR) / 2;
    $s = pdf_logo_mark($lx, 800, 30);
    $s .= pdf_text($lx + 50, 776.5, 'F2', 24, 'TICKET', $C['navy']) . pdf_text($lx + 50 + $wT, 776.5, 'F2', 24, 'ROOM', $C['amber']);

    // The card, and the navy header clipped to its rounded top.
    $top = 748;
    $bottom = $top - $fixed - $box;
    $card = pdf_rrect($X, $bottom, $CW, $top - $bottom, 18);
    $s .= '1 1 1 rg ' . $card . "f\n";
    $s .= 'q ' . $card . 'W n ' . pdf_rgb($C['navy']) . sprintf(' rg %.2F %.2F %.2F %.2F re f', $X, $top - $headH, $CW, $headH) . "\n";
    if ($band) $s .= pdf_rgb($C['amber']) . sprintf(' rg %.2F %.2F %.2F %.2F re f', $X, $top - $headH - $band, $CW, $band) . "\n";
    $s .= "Q\n";
    $s .= pdf_rgb($C['line']) . ' RG 1 w ' . $card . "S\n";

    // Header: label, event, when and where.
    $y = $top - 34;
    $s .= pdf_center($MID, $y, 'F2', 10, 'TICKETROOM TICKET', $C['amber'], 3);
    $y -= 34;
    foreach ($title as $n => $line) { $s .= pdf_center($MID, $y, 'F2', $titleSize, $line, '#FFFFFF'); if ($n < count($title) - 1) $y -= $titleSize * 1.15; }
    $y -= 24;
    $s .= pdf_center($MID, $y, 'F2', pdf_fit($when, 12, $CW - 60), $when, $C['soft']);
    foreach ($place as $line) { $y -= 17; $s .= pdf_center($MID, $y, 'F2', 12, $line, $C['soft']); }
    $y = $top - $headH;
    if ($band) {
        $label = $test ? 'TEST TICKET · not valid for entry' : 'TEST EVENT · not a real event';
        $s .= pdf_center($MID, $y - 19.5, 'F2', 11, $label, $C['navy']);
        $y -= $band;
    }

    // Details: label on the left, value on the right.
    $y -= 34;
    foreach ($rows as [$label, $value]) {
        $s .= pdf_text($X + 30, $y, 'F2', 11.5, $label, $C['muted']);
        $s .= pdf_right($R - 30, $y, 'F2', pdf_fit($value, 12.5, $CW - 150), $value, $C['ink']);
        $y -= 22;
    }

    // The QR code in its frame, with the white quiet zone kept clear.
    $y -= 6;
    $s .= '1 1 1 rg ' . pdf_rgb($C['line']) . ' RG 1.5 w ' . pdf_rrect($MID - $box / 2, $y - $box, $box, $box, 16) . "B\n";
    $q = $box - 32;
    $s .= pdf_qr(qr_payload($t), $MID - $q / 2, $y - $box + 16, $q);
    $y -= $box + 20;
    $s .= pdf_center($MID, $y, 'F2', 10.5, $test ? 'Test ticket: the gate refuses it' : 'Scan at the entrance', $C['muted']);

    // Tear line, with a notch cut into each side of the card.
    $y -= 22;
    $s .= pdf_rgb($C['dash']) . sprintf(' RG 1.5 w [7 5] 0 d %.2F %.2F m %.2F %.2F l S [] 0 d', $X + 24, $y, $R - 24, $y) . "\n";
    foreach ([$X, $R] as $cx) {
        $s .= '1 1 1 rg ' . pdf_circle($cx, $y, 13) . "f\n";
        $dir = $cx === $X ? 1 : -1; $k = PDF_K * 13;
        $s .= pdf_rgb($C['line']) . sprintf(' RG 1 w %.2F %.2F m %.2F %.2F %.2F %.2F %.2F %.2F c %.2F %.2F %.2F %.2F %.2F %.2F c S',
            $cx, $y + 13, $cx + $dir * $k, $y + 13, $cx + $dir * 13, $y + $k, $cx + $dir * 13, $y, $cx + $dir * 13, $y - $k, $cx + $dir * $k, $y - 13, $cx, $y - 13) . "\n";
    }

    // The ticket code, spaced out, and the reminder under it.
    $y -= 36;
    $s .= pdf_center($MID, $y, 'F2', 10, 'TICKET CODE', $C['muted'], 3);
    $y -= 40;
    $code = (string) $t['code'];
    $sp = 7;
    while ($sp > 1 && pdf_tw($code, 30, true, $sp) > $CW - 60) $sp -= 1;
    $s .= pdf_center($MID, $y, 'F2', 30, $code, $C['navy'], $sp);
    $y -= 24;
    $note = 'Present this ticket at the entrance. Do not share the code publicly.';
    $s .= pdf_center($MID, $y, 'F2', pdf_fit($note, 10, $CW - 40), $note, $C['muted']);

    // Under the ticket: the tagline, and which ticket this is.
    $s .= pdf_center($MID, $bottom - 34, 'F2', 13, 'Your event. Your ticket.', $C['navy']);
    $host = parse_url(base_url(), PHP_URL_HOST) ?: 'ticketroom.co.za';
    $foot = ($of > 1 ? "Ticket $i of $of. " : '') . "Your tickets are also in My tickets at $host.";
    $s .= pdf_center($MID, $bottom - 52, 'F1', 9, $foot, $C['muted']);
    return $s;
}

// The valid tickets of an order as one PDF, or null when there are none (or too many).
function ticket_pdf(string $orderId): ?string
{
    $o = row('SELECT * FROM orders WHERE id = ?', [$orderId]);
    if (!$o) return null;
    $e = row('SELECT * FROM events WHERE id = ?', [$o['event_id']]);
    if ($e) $e = maps_holder_event($e);
    $tickets = rows("SELECT t.*, tt.name AS type_name, CASE WHEN tt.own_tickets = 1 THEN 1 ELSE tt.admits END AS admits FROM tickets t LEFT JOIN ticket_types tt ON tt.id = t.ticket_type_id
                      WHERE t.order_id = ? AND t.status = 'valid' ORDER BY t.created_at, t.code", [$orderId]);
    if (!$e || !$tickets || count($tickets) > TICKET_PDF_MAX) return null;
    $pages = [];
    foreach ($tickets as $i => $t) $pages[] = ticket_pdf_page($t, $e, $o, $i + 1, count($tickets));
    return pdf_document($pages, "Tickets for {$e['title']}");
}
// The attachment for an order email: [name, type, bytes], or null.
function ticket_pdf_attachment(string $orderId): ?array
{
    $pdf = ticket_pdf($orderId);
    if ($pdf === null) return null;
    $ref = preg_replace('/[^A-Za-z0-9-]/', '', (string) val('SELECT reference FROM orders WHERE id = ?', [$orderId])) ?: 'order';
    return ['name' => "TicketRoom-tickets-$ref.pdf", 'type' => 'application/pdf', 'data' => $pdf];
}
