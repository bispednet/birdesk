<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

// For shared hosting, public/ may be copied into /Assistenza while src/ remains private.
// Set BISPED_DOWNLOADS_APP to the absolute module directory (containing src/).
// Without that variable the packaged public/ + ../src/ layout is used.
$bispedApp = getenv('BISPED_DOWNLOADS_APP');
$bispedApp = is_string($bispedApp) && $bispedApp !== '' ? $bispedApp : dirname(__DIR__);
if (!str_starts_with($bispedApp, DIRECTORY_SEPARATOR)
    || !is_file($bispedApp . '/src/Http.php') || is_link($bispedApp . '/src/Http.php')) {
    http_response_code(503);
    header('Cache-Control: no-store');
    header('Content-Type: text/plain; charset=utf-8');
    header('X-Content-Type-Options: nosniff');
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') { echo 'BISPED: download temporaneamente non disponibili. / Downloads temporarily unavailable.'; }
    exit;
}
require_once $bispedApp . '/src/Http.php';
unset($bispedApp);
