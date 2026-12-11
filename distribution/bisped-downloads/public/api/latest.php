<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

require_once dirname(__DIR__) . '/bootstrap.php';

use Bisped\Downloads\Http;

Http::apiHeaders();
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') {
    header('Allow: GET');
    http_response_code(405);
    echo json_encode(['error' => 'method_not_allowed']);
    return;
}

try {
    $catalog = Http::catalog();
    $editions = [];
    foreach ($catalog->releases() as $release) {
        if (!isset($editions[$release->edition])) {
            $editions[$release->edition] = [
                'id' => $release->id,
                'edition' => $release->edition,
                'platform' => $release->platform,
                'architecture' => $release->architecture,
                'version' => $release->version,
                'filename' => $release->file,
                'size_bytes' => $release->size_bytes,
                'sha256' => $release->sha256,
                'published_at' => $release->published_at,
                'code_signed' => $release->code_signed,
                'channel' => $release->channel,
                'download_url' => '../download.php?id=' . rawurlencode($release->id),
            ];
        }
    }
    http_response_code(200);
    echo json_encode([
        'ok' => true,
        'editions' => (object) $editions,
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
} catch (Throwable $e) {
    error_log('BISPED api/latest: ' . $e->getMessage());
    http_response_code(503);
    echo json_encode(['ok' => false, 'error' => 'catalog_unavailable']);
}
