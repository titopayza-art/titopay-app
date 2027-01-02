<?php
// Builds the place list for own maps (no Google): towns, suburbs and known
// places in South Africa, searched as organisers type and used to fill the
// town and province from a pin. Source: GeoNames (CC BY 4.0), the ZA file.
//
//   curl -O https://download.geonames.org/export/dump/ZA.zip && unzip ZA.zip ZA.txt
//   php dev/maps/make-places.php ZA.txt public_html/api/data/places-za.sqlite
//
// The output is read-only at run time (api/lib/maps.php). It is not a
// database of the site and holds no personal data.
declare(strict_types=1);

[$_, $src, $out] = $argv + [null, null, null];
if (!$src || !$out || !is_file($src)) { fwrite(STDERR, "usage: php make-places.php <GeoNames ZA.txt> <output .sqlite>\n"); exit(2); }

const PROVINCE = ['02' => 'KwaZulu-Natal', '03' => 'Free State', '05' => 'Eastern Cape', '06' => 'Gauteng', '07' => 'Mpumalanga', '08' => 'Northern Cape', '09' => 'Limpopo', '10' => 'North West', '11' => 'Western Cape'];
// What each kept GeoNames code is called on screen, and how far up the list it goes.
const KINDS = [
    'PPLC' => ['City', 6], 'PPLA' => ['City', 5], 'PPLA2' => ['Town', 4], 'PPLA3' => ['Town', 3], 'PPL' => ['Town', 1], 'PPLL' => ['Village', 0], 'PPLX' => ['Suburb', 2], 'PPLF' => ['Village', 0], 'STLMT' => ['Village', 0],
    'STDM' => ['Stadium', 5], 'AMTH' => ['Amphitheatre', 5], 'THTR' => ['Theatre', 5], 'OPRA' => ['Opera house', 5], 'CSNO' => ['Casino', 4], 'MALL' => ['Shopping centre', 4], 'CTRB' => ['Business centre', 3],
    'HTL' => ['Hotel', 2], 'RSRT' => ['Resort', 3], 'RECG' => ['Golf course', 3], 'RECR' => ['Racetrack', 3], 'UNIV' => ['University', 4], 'SCHC' => ['College', 2], 'SCH' => ['School', 1],
    'MUS' => ['Museum', 3], 'ZOO' => ['Zoo', 3], 'GDN' => ['Garden', 3], 'SQR' => ['Square', 3], 'MKT' => ['Market', 3], 'LIBR' => ['Library', 2], 'HSTS' => ['Historic site', 2], 'MNMT' => ['Monument', 2],
    'BLDG' => ['Building', 2], 'CH' => ['Church', 1], 'HSP' => ['Hospital', 1], 'AIRP' => ['Airport', 4], 'RSTN' => ['Station', 1], 'BUSTN' => ['Bus station', 1], 'CMP' => ['Camp', 1], 'EST' => ['Estate', 1],
    'PRK' => ['Park', 3], 'RESN' => ['Nature reserve', 2], 'RES' => ['Reserve', 1], 'LCTY' => ['Area', 1], 'AREA' => ['Area', 1],
];
function key_of(string $s): string
{
    $s = function_exists('transliterator_transliterate') ? (string) transliterator_transliterate('Any-Latin; Latin-ASCII; Lower()', $s) : strtolower($s);
    return trim(preg_replace('/[^a-z0-9]+/', ' ', $s));
}
$rows = [];
$fh = fopen($src, 'r');
while (($l = fgets($fh)) !== false) {
    $f = explode("\t", rtrim($l, "\n"));
    if (count($f) < 15 || $f[8] !== 'ZA' || !isset(KINDS[$f[7]]) || !isset(PROVINCE[$f[10]])) continue;
    $rows[] = ['id' => (int) $f[0], 'name' => $f[1], 'ascii' => $f[2], 'code' => $f[7], 'cls' => $f[6], 'lat' => round((float) $f[4], 6), 'lng' => round((float) $f[5], 6), 'prov' => PROVINCE[$f[10]], 'pop' => (int) $f[14]];
}
fclose($fh);
// The town a place belongs to: itself for a town, else the biggest town
// within 25 km, else the nearest town within 60 km (grid of half degrees).
$grid = [];
$cell = fn($lat, $lng) => floor($lat * 2) . ':' . floor($lng * 2);
foreach ($rows as $i => $r) if ($r['cls'] === 'P' && $r['code'] !== 'PPLX') $grid[$cell($r['lat'], $r['lng'])][] = $i;
$km = function (array $a, array $b): float {
    $d = M_PI / 180; $x = sin(($b['lat'] - $a['lat']) * $d / 2) ** 2 + cos($a['lat'] * $d) * cos($b['lat'] * $d) * sin(($b['lng'] - $a['lng']) * $d / 2) ** 2;
    return 12742 * atan2(sqrt($x), sqrt(1 - $x));
};
foreach ($rows as $i => &$r) {
    if ($r['cls'] === 'P' && $r['code'] !== 'PPLX') { $r['city'] = $r['name']; continue; }
    $best = null; $bestBig = null; [$cy, $cx] = [floor($r['lat'] * 2), floor($r['lng'] * 2)];
    for ($dy = -1; $dy <= 1; $dy++) for ($dx = -1; $dx <= 1; $dx++) foreach ($grid[($cy + $dy) . ':' . ($cx + $dx)] ?? [] as $j) {
        $d = $km($r, $rows[$j]);
        if (!$best || $d < $best[0]) $best = [$d, $j];
        if ($rows[$j]['pop'] > 0 && $d <= 25 && (!$bestBig || $rows[$j]['pop'] > $rows[$bestBig[1]]['pop'])) $bestBig = [$d, $j];
    }
    $r['city'] = $bestBig ? $rows[$bestBig[1]]['name'] : ($best && $best[0] <= 60 ? $rows[$best[1]]['name'] : '');
}
unset($r);

@unlink($out);
@mkdir(dirname($out), 0755, true);
$db = new PDO('sqlite:' . $out, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$db->exec('PRAGMA journal_mode = OFF; PRAGMA page_size = 4096;');
$db->exec('CREATE TABLE places (id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, town INTEGER NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL, city TEXT NOT NULL, province TEXT NOT NULL, rank REAL NOT NULL)');
$db->exec('CREATE TABLE names (key TEXT NOT NULL, id INTEGER NOT NULL, PRIMARY KEY (key, id)) WITHOUT ROWID');
$db->exec('CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
$db->beginTransaction();
$ip = $db->prepare('INSERT INTO places VALUES (?,?,?,?,?,?,?,?,?)');
$in = $db->prepare('INSERT OR IGNORE INTO names VALUES (?,?)');
foreach ($rows as $r) {
    [$kind, $weight] = KINDS[$r['code']];
    $ip->execute([$r['id'], $r['name'], $kind, $r['cls'] === 'P' ? 1 : 0, $r['lat'], $r['lng'], $r['city'], $r['prov'], round($weight + log10(max(1, $r['pop'])), 3)]);
    // Each word starts a key that runs to the end of the name, so "city sandton"
    // never matches but "sandton city" and "city" both find "Sandton City".
    foreach (array_unique([key_of($r['name']), key_of($r['ascii'])]) as $k) {
        $w = explode(' ', $k);
        for ($i = 0; $i < count($w); $i++) if ($w[$i] !== '') $in->execute([implode(' ', array_slice($w, $i)), $r['id']]);
    }
}
$meta = $db->prepare('INSERT INTO meta VALUES (?,?)');
foreach (['source' => 'GeoNames ZA (CC BY 4.0, geonames.org)', 'built' => gmdate('Y-m-d'), 'rows' => (string) count($rows)] as $k => $v) $meta->execute([$k, $v]);
$db->commit();
$db->exec('CREATE INDEX places_ll ON places (lat, lng)');
$db->exec('ANALYZE; VACUUM;');
echo json_encode(['rows' => count($rows), 'bytes' => filesize($out)]) . "\n";
