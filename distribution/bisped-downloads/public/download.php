<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

require_once __DIR__ . '/bootstrap.php';

use Bisped\Downloads\Http;

Http::headers();
if (!Http::allowedMethod()) { return; }
$id = $_GET['id'] ?? null;
if (!is_string($id) || !preg_match('/\A[A-Za-z0-9][A-Za-z0-9._-]{0,127}\z/D', $id)) {
    Http::error(404);
    return;
}
try {
    $config = Http::config();
    $catalog = Http::catalog($config);
    $artifact = $catalog->artifact($id);
    if ($artifact === null || !isset($artifact->edition)) {
        Http::error(404);
        return;
    }
    // Nothing from the file is sent until the complete digest has matched.
    $handle = $catalog->open($id);
} catch (Throwable $error) {
    Http::error(503, $error);
    return;
}
// Keep the updater's 200 response, with the original no-store policy in browsers.
// Only exact, version-specific public downloads can opt in to Cloudflare caching.
$query = 'id=' . rawurlencode($id);
if ($config['cloudflare_cache'] && $artifact->code_signed
    && in_array($_SERVER['QUERY_STRING'] ?? '', [$query, $query . '&lang=it', $query . '&lang=en'], true)) {
    header('Cloudflare-CDN-Cache-Control: public, max-age=86400');
    header('ETag: "sha256-' . $artifact->sha256 . '"');
}
header('Content-Type: application/octet-stream');
header('Content-Disposition: attachment; filename="' . $artifact->file . '"');
header('Content-Length: ' . $artifact->size_bytes);
header('Accept-Ranges: none');
header('X-Download-Options: noopen');
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') {
    $remaining = $artifact->size_bytes;
    while ($remaining > 0 && !connection_aborted()) {
        $chunk = fread($handle, min(65536, $remaining));
        if ($chunk === false || $chunk === '') { break; }
        echo $chunk;
        $remaining -= strlen($chunk);
    }
}
fclose($handle);
