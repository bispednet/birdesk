<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

if (PHP_SAPI !== 'cli' || $argc < 2 || $argc > 3
    || ($argc === 3 && !in_array($argv[2], ['--allow-mutable', '--refresh'], true))) { exit(2); }
require_once dirname(__DIR__) . '/src/Http.php';
require_once dirname(__DIR__) . '/src/GitHubMirror.php';

use Bisped\Downloads\CatalogException;
use Bisped\Downloads\Files;
use Bisped\Downloads\GitHubMirror;
use Bisped\Downloads\Http;

// Anonymous requests only. Never log response bodies or temporary redirect URLs.
function fetchGitHub(string $url, ?callable $consume = null, int $timeout = 600): int
{
    for ($i = 0; $i < 3; ++$i) {
        $request = curl_init($url);
        curl_setopt_array($request, [
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_NOBODY => $consume === null,
            CURLOPT_USERAGENT => 'BirdeskMirrorVerifier/1',
            CURLOPT_WRITEFUNCTION => static function($handle, string $chunk) use ($consume): int {
                if ($consume !== null && curl_getinfo($handle, CURLINFO_RESPONSE_CODE) === 200) { $consume($chunk); }
                return strlen($chunk);
            },
        ]);
        if (!curl_exec($request)) { throw new CatalogException('github_request_failed'); }
        $status = curl_getinfo($request, CURLINFO_RESPONSE_CODE);
        if ($status === 200) { return curl_getinfo($request, CURLINFO_CONTENT_LENGTH_DOWNLOAD_T); }
        $next = curl_getinfo($request, CURLINFO_REDIRECT_URL);
        if (!in_array($status, [302, 303, 307], true) || !is_string($next)
            || !preg_match('~\Ahttps://(?:release-assets|objects)\.githubusercontent\.com/~D', $next)) {
            throw new CatalogException('github_release_unavailable');
        }
        $url = $next;
    }
    throw new CatalogException('github_redirect_limit');
}

// Never replace bindings published by another verifier while these checks ran.
function saveIndex(array $config, string $index, ?string $original): void
{
    $target = $config['storage_dir'] . '/' . GitHubMirror::INDEX;
    $lock = fopen($config['storage_dir'] . '/publish.lock', 'c');
    if (!$lock || !flock($lock, LOCK_EX)) { throw new CatalogException('mirror_lock_unavailable'); }
    $temporary = null;
    try {
        if ($original !== null && Files::read($target, 4096) !== $original) {
            throw new CatalogException('mirror_index_changed');
        }
        $temporary = $target . '.' . bin2hex(random_bytes(12));
        $read = fileperms($config['storage_dir'] . '/manifest.json') & 0044;
        if (file_put_contents($temporary, $index) !== strlen($index) || !chmod($temporary, 0600 | $read)
            || !rename($temporary, $target)) {
            throw new CatalogException('mirror_index_not_saved');
        }
    } finally {
        if ($temporary !== null && is_file($temporary)) { unlink($temporary); }
        fclose($lock);
    }
}

$previous = null;
try {
    $config = Http::config();
    $catalog = Http::catalog($config);
    $target = $config['storage_dir'] . '/' . GitHubMirror::INDEX;
    $mode = $argv[2] ?? '';
    $original = $mode === '--refresh' ? Files::read($target, 4096) : null;
    $previous = $original !== null ? json_decode($original, false, 4, JSON_THROW_ON_ERROR) : null;
    if ($mode === '--refresh' && !($previous instanceof stdClass)) { throw new CatalogException('mirror_index_invalid'); }
    if (!extension_loaded('curl')) { throw new CatalogException('php_curl_required'); }
    $metadata = '';
    fetchGitHub(GitHubMirror::apiUrl($argv[1]), static function(string $chunk) use (&$metadata): void {
        if (strlen($metadata) + strlen($chunk) > 1048576) { throw new CatalogException('github_metadata_size'); }
        $metadata .= $chunk;
    }, 15);
    $index = GitHubMirror::verify($catalog, $argv[1], json_decode($metadata, false, 32, JSON_THROW_ON_ERROR),
        'fetchGitHub', $mode === '--allow-mutable', $previous,
        static fn(string $url): int => fetchGitHub($url, null, 10));
    saveIndex($config, $index, $original);
    fwrite(STDOUT, "Verified GitHub mirror for v" . $argv[1] . "\n");
    exit(0);
} catch (Throwable $e) {
    if ($previous instanceof stdClass) {
        try {
            $paused = GitHubMirror::pause($previous, $argv[1]);
            if ($paused !== null) { saveIndex($config, $paused, $original); }
        } catch (Throwable) {
            fwrite(STDERR, "mirror_pause_not_saved\n");
        }
    }
    fwrite(STDERR, ($e instanceof CatalogException ? $e->getMessage() : 'github_verification_failed') . "\n");
    exit(1);
}
