<?php
$path = rawurldecode(parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?: '/');
if (PHP_SAPI === 'cli-server' && preg_match('~^/(assets|uploads)/[\w./-]+$~', $path) && !str_contains($path, '..') && is_file(__DIR__ . $path)) return false;
require __DIR__ . '/app/lib.php';
require __DIR__ . '/app/store.php';
require __DIR__ . '/app/pages.php';
header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: DENY');
header('Referrer-Policy: strict-origin-when-cross-origin');
header("Content-Security-Policy: default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self' https://www.payfast.co.za https://sandbox.payfast.co.za");
if ($path !== '/' && str_ends_with($path, '/')) { header('Location: /' . trim($path, '/'), true, 301); exit; }
route($path);
