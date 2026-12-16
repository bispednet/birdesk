<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

namespace Bisped\Downloads;

use stdClass;

require_once __DIR__ . '/Catalog.php';

/**
 * The web application reads only a local list of verified release fingerprints.
 * The repository is fixed. Version, filename and all other fields come exclusively
 * from the signed catalog, never from an HTTP parameter or a mirror-supplied URL.
 */
final class GitHubMirror
{
    public const INDEX = 'github-mirror.json';
    private const REPO = 'bispednet/birdesk';

    public static function apiUrl(string $version): string
    {
        if (!preg_match('/\A[0-9]+\.[0-9]+\.[0-9]+(?:-rc\.[0-9]+)?\z/D', $version) || strlen($version) > 64) {
            throw new CatalogException('invalid_mirror_version');
        }
        return 'https://api.github.com/repos/' . self::REPO . '/releases/tags/v' . $version;
    }

    private static function url(stdClass $release): string
    {
        return 'https://github.com/' . self::REPO . '/releases/download/v'
            . rawurlencode($release->version) . '/' . rawurlencode($release->file);
    }

    private static function fingerprint(stdClass $release): string
    {
        return hash('sha256', Envelope::canonical($release));
    }

    /** @param list<stdClass> $releases @return array<string,string> */
    public static function links(string $directory, array $releases): array
    {
        $file = $directory . '/' . self::INDEX;
        if (!is_file($file)) { return []; }
        try {
            $index = json_decode(Files::read($file, 4096), false, 4, JSON_THROW_ON_ERROR);
            if (($index->schema ?? null) !== 1 || !is_array($index->verified ?? null)
                || !is_int($index->expires ?? null)
                || ($index->expires !== 0 && ($index->expires <= time() || $index->expires > time() + 3600))) {
                return [];
            }
            $links = [];
            foreach ($releases as $release) {
                if ($release->code_signed && in_array(self::fingerprint($release), $index->verified, true)) {
                    $links[$release->id] = self::url($release);
                }
            }
            return $links;
        } catch (CatalogException | \JsonException) {
            // Invalid or unavailable mirror metadata must never block local downloads.
            return [];
        }
    }

    /** Preserve the original bindings for recovery, but stop serving external links now. */
    public static function pause(stdClass $previous, string $version): ?string
    {
        if (($previous->schema ?? null) !== 1 || ($previous->version ?? null) !== $version
            || !is_int($previous->expires ?? null) || $previous->expires <= time()) {
            return null;
        }
        $paused = clone $previous;
        $paused->expires = time();
        return json_encode($paused, JSON_THROW_ON_ERROR) . "\n";
    }

    /** The CLI supplies the metadata and a bounded HTTPS download function. */
    public static function verify(
        Catalog $catalog, string $version, stdClass $metadata, callable $download,
        bool $allowMutable = false, ?stdClass $previous = null, ?callable $probe = null,
    ): string {
        self::apiUrl($version);
        $preview = str_contains($version, '-rc.');
        if (($metadata->tag_name ?? null) !== 'v' . $version || ($metadata->draft ?? null) !== false
            || !is_bool($metadata->immutable ?? null) || ($metadata->prerelease ?? null) !== $preview
            || !is_array($metadata->assets ?? null)) {
            throw new CatalogException('expected_public_release');
        }
        if (!$metadata->immutable && !$allowMutable && $previous === null) {
            throw new CatalogException('expected_immutable_public_release');
        }
        $verified = [];
        $assetIds = [];
        $sizes = [];
        foreach ($catalog->releases() as $release) {
            if ($release->version !== $version || $release->architecture !== 'x86_64') { continue; }
            if (!$release->code_signed || !str_ends_with($release->file, '.exe')
                || ($release->channel ?? 'stable') !== ($preview ? 'preview' : 'stable')
                || isset($verified[$release->edition])) {
                throw new CatalogException('mirror_release_not_eligible');
            }
            $url = self::url($release);
            $assets = array_values(array_filter($metadata->assets, static fn($asset): bool =>
                ($asset->name ?? null) === $release->file));
            if (count($assets) !== 1 || ($assets[0]->state ?? null) !== 'uploaded'
                || !is_int($assets[0]->id ?? null) || $assets[0]->id < 1
                || ($assets[0]->browser_download_url ?? null) !== $url
                || ($assets[0]->size ?? null) !== $release->size_bytes
                || ($assets[0]->digest ?? null) !== 'sha256:' . $release->sha256) {
                throw new CatalogException('github_asset_mismatch');
            }
            $verified[$release->edition] = self::fingerprint($release);
            $assetIds[$release->edition] = $assets[0]->id;
            if ($previous !== null) {
                $sizes[$url] = $release->size_bytes;
                continue;
            }
            fclose($catalog->open($release->id)); // The fallback must also match.
            $hash = hash_init('sha256');
            $received = 0;
            $download($url, static function(string $chunk) use ($release, $hash, &$received): void {
                $received += strlen($chunk);
                if ($received > $release->size_bytes) { throw new CatalogException('github_asset_oversized'); }
                hash_update($hash, $chunk);
            });
            if ($received !== $release->size_bytes || !hash_equals($release->sha256, hash_final($hash))) {
                throw new CatalogException('github_download_mismatch');
            }
        }
        if (!$verified) { throw new CatalogException('no_signed_release_for_version'); }
        $verified = array_values($verified);
        $assetIds = array_values($assetIds);
        if ($previous !== null && (($previous->schema ?? null) !== 1 || ($previous->version ?? null) !== $version
            || !is_int($previous->expires ?? null) || $previous->expires < 1
            || ($previous->verified ?? null) !== $verified || ($previous->assets ?? null) !== $assetIds)) {
            throw new CatalogException('mirror_requires_full_verification');
        }
        if ($probe !== null) {
            foreach ($sizes as $url => $size) {
                if ($probe($url) !== $size) { throw new CatalogException('github_download_unavailable'); }
            }
        }
        return json_encode([
            'schema' => 1, 'version' => $version, 'verified' => $verified, 'assets' => $assetIds,
            'expires' => $metadata->immutable ? 0 : time() + 3600,
        ], JSON_THROW_ON_ERROR) . "\n";
    }
}
