<?php
// Tickets as a PDF, attached to the order email. Built here, with no outside
// library or service: one A4 page per ticket, the QR code drawn as vector
// squares so it prints sharp at any size.
declare(strict_types=1);

const TICKET_PDF_MAX = 60; // larger orders get the link only (the email would get too big)

// Text for the PDF's built-in fonts (Windows-1252), escaped for a PDF string.
function pdf_str(string $s): string
{
    $s = str_replace(["\u{2019}", "\u{2018}", "\u{201C}", "\u{201D}", "\u{2013}", "\u{2014}", "\u{00B7}"], ["'", "'", '"', '"', '-', '-', "\xB7"], $s);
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
        if ($cur !== '' && pdf_width($try, $size, $bold) > $max) { $out[] = $cur; $cur = $word; } else $cur = $try;
    }
    if ($cur !== '') $out[] = $cur;
    if (count($out) > $lines) { $out = array_slice($out, 0, $lines); $out[$lines - 1] = rtrim(mb_substr($out[$lines - 1], 0, max(1, mb_strlen($out[$lines - 1]) - 1))) . '...'; }
    return $out;
}
function pdf_rgb(string $hex): string
{
    $h = ltrim($hex, '#');
    return sprintf('%.3F %.3F %.3F', hexdec(substr($h, 0, 2)) / 255, hexdec(substr($h, 2, 2)) / 255, hexdec(substr($h, 4, 2)) / 255);
}
function pdf_text(float $x, float $y, string $font, float $size, string $s, string $colour = '#0B1A33'): string
{
    return 'BT ' . pdf_rgb($colour) . " rg /$font " . sprintf('%.1F', $size) . ' Tf ' . sprintf('%.2F %.2F', $x, $y) . ' Td ' . pdf_str($s) . " Tj ET\n";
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

// One page for one ticket.
function ticket_pdf_page(array $t, array $e, array $o, int $i, int $of): string
{
    $W = 595; $L = 48; $R = $W - 48; $ink = '#0B1A33'; $muted = '#5B6475';
    $s = pdf_rgb($ink) . " rg 0 762 $W 80 re f\n";
    $s .= pdf_text($L, 794, 'F2', 22, 'TicketRoom', '#FFFFFF');
    $count = $of > 1 ? "Ticket $i of $of" : 'Your ticket';
    $s .= pdf_text($R - pdf_width($count, 11), 797, 'F1', 11, $count, '#FFFFFF');
    $y = 722;
    if ((int) ($t['test'] ?? 0) === 1 || (int) ($e['is_test'] ?? 0) === 1) {
        $s .= pdf_rgb('#B42318') . " rg $L " . ($y - 6) . ' ' . ($R - $L) . " 26 re f\n";
        $s .= pdf_text($L + 10, $y + 2, 'F2', 12, 'TEST TICKET. IT WILL NOT GET YOU IN.', '#FFFFFF');
        $y -= 40;
    }
    foreach (pdf_wrap((string) $e['title'], 26, $R - $L, true) as $line) { $s .= pdf_text($L, $y, 'F2', 26, $line, $ink); $y -= 31; }
    $y -= 2;
    $s .= pdf_text($L, $y, 'F2', 13, when_str($e['starts_at']), $ink); $y -= 19;
    foreach (array_slice(array_filter(array_map('trim', explode("\n", place($e)))), 0, 3) as $line) {
        foreach (pdf_wrap($line, 12, $R - $L, false, 2) as $l2) { $s .= pdf_text($L, $y, 'F1', 12, $l2, $muted); $y -= 16; }
    }
    $y -= 10;
    $s .= pdf_rgb('#E3E6EC') . " rg $L $y " . ($R - $L) . " 1 re f\n";
    $y -= 28;
    $rows = [['TICKET', (string) ($t['type_name'] ?? 'Ticket')], ['NAME', (string) ($t['holder_name'] ?: $o['buyer_name'])]];
    if (!empty($t['seat_label'])) $rows[] = ['SEAT', (string) $t['seat_label']];
    $rows[] = ['ORDER', (string) $o['reference']];
    $colW = ($R - $L) / 2;
    foreach (array_chunk($rows, 2) as $pair) {
        foreach ($pair as $k => [$label, $value]) {
            $x = $L + $k * $colW;
            $s .= pdf_text($x, $y, 'F1', 9, $label, $muted);
            $s .= pdf_text($x, $y - 17, 'F2', 14, pdf_wrap($value, 14, $colW - 12, true, 1)[0] ?? '', $ink);
        }
        $y -= 46;
    }
    // The QR code, centred, with its quiet zone kept white.
    $q = 250; $qx = ($W - $q) / 2; $qy = max(150, $y - $q - 6);
    $s .= pdf_rgb('#FFFFFF') . ' rg ' . ($qx - 16) . ' ' . ($qy - 16) . ' ' . ($q + 32) . ' ' . ($q + 32) . " re f\n";
    $s .= pdf_qr(qr_payload($t), $qx, $qy, $q);
    $code = (string) $t['code'];
    $s .= pdf_text(($W - strlen($code) * 15 * 0.6) / 2, $qy - 34, 'F3', 15, $code, $ink);
    $s .= pdf_text(($W - pdf_width('Show this code at the gate', 10)) / 2, $qy - 52, 'F1', 10, 'Show this code at the gate', $muted);
    // Footer.
    $s .= pdf_rgb('#E3E6EC') . " rg $L 92 " . ($R - $L) . " 1 re f\n";
    $s .= pdf_text($L, 72, 'F1', 9, 'Your QR code is your way in. Keep it private: if someone else scans it first, you will not get in.', $muted);
    $s .= pdf_text($L, 58, 'F1', 9, 'Each ticket lets one person in, once. Your tickets are also in My tickets at ticketroom.co.za.', $muted);
    return $s;
}

// The valid tickets of an order as one PDF, or null when there are none (or too many).
function ticket_pdf(string $orderId): ?string
{
    $o = row('SELECT * FROM orders WHERE id = ?', [$orderId]);
    if (!$o) return null;
    $e = row('SELECT * FROM events WHERE id = ?', [$o['event_id']]);
    $tickets = rows("SELECT t.*, tt.name AS type_name FROM tickets t LEFT JOIN ticket_types tt ON tt.id = t.ticket_type_id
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
