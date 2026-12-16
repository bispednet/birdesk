<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

require_once dirname(__DIR__) . '/bootstrap.php';

use Bisped\Downloads\Http;
use Bisped\Downloads\GitHubMirror;

require_once Http::appDir() . '/src/GitHubMirror.php';

Http::apiHeaders();
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') {
    header('Allow: GET');
    http_response_code(405);
    echo json_encode(['error' => 'method_not_allowed']);
    return;
}

// Older clients still need the default listing. Automatic updates opt in
// to signed Windows x64 downloads, filtered before choosing each edition.
$channel = $_GET['channel'] ?? null;
if ($channel !== null && !in_array($channel, ['signed', 'stable'], true)) {
    http_response_code(400);
    echo json_encode(['ok' => false, 'error' => 'invalid_channel']);
    return;
}

try {
    $config = Http::config();
    $catalog = Http::catalog($config);
    $mirrors = GitHubMirror::links($config['storage_dir'], $catalog->releases());
    $editions = [];
    foreach ($catalog->releases() as $release) {
        $track = $release->channel ?? 'stable';
        if ($channel !== null && (!$release->code_signed
            || $release->architecture !== 'x86_64'
            || ($channel === 'stable' && $track !== 'stable')
            || !preg_match('/\A[0-9]+\.[0-9]+\.[0-9]+(?:-rc\.[0-9]+)?\z/D', $release->version)
            || ($track === 'stable' && str_contains($release->version, '-')))) {
            continue;
        }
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
                'channel' => $track,
                'download_url' => '../download.php?id=' . rawurlencode($release->id),
            ];
            // Older clients expect a same-origin download without redirects.
            if (isset($mirrors[$release->id])) {
                $editions[$release->edition]['github_url'] = $mirrors[$release->id];
            }
        }
    }
    http_response_code(200);
    echo json_encode([
        'ok' => true,
        'editions' => (object) $editions,
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
} catch (Throwable $e) {
    error_log('BISPED api/latest: catalog_unavailable');
    http_response_code(503);
    echo json_encode(['ok' => false, 'error' => 'catalog_unavailable']);
}
