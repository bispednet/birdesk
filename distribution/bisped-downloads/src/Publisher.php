<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

namespace Bisped\Downloads;

use stdClass;

require_once __DIR__ . '/Catalog.php';
require_once __DIR__ . '/SourceArchive.php';

/** Local, offline publisher. No HTTP, process execution, or existing application imports. */
final class Publisher
{
    /** @param array<string,string> $options @return array<string,mixed> */
    public static function publish(array $options): array
    {
        foreach (['release-manifest', 'release-id', 'release-dir', 'source-archive', 'key-file', 'output'] as $name) {
            if (!isset($options[$name]) || $options[$name] === '') {
                throw new CatalogException('missing_option_' . $name);
            }
        }
        $keyPath = $options['key-file'];
        if (DIRECTORY_SEPARATOR === '/' && (($mode = @fileperms($keyPath)) === false || ($mode & 0077) !== 0)) {
            throw new CatalogException('private_key_permissions_require_0600');
        }
        $seed = Envelope::base64(trim(Files::read($keyPath, 256)), SODIUM_CRYPTO_SIGN_SEEDBYTES);
        $pair = sodium_crypto_sign_seed_keypair($seed);
        sodium_memzero($seed);
        $secret = sodium_crypto_sign_secretkey($pair);
        $public = base64_encode(sodium_crypto_sign_publickey($pair));
        sodium_memzero($pair);
        try {
            $input = Envelope::verify(Files::read($options['release-manifest'], Envelope::MAX_BYTES), $public);
            if (!isset($input->releases) || !is_array($input->releases) || count($input->releases) > 200) {
                throw new CatalogException('invalid_release_manifest');
            }
            $selected = array_values(array_filter($input->releases, static fn($release): bool =>
                $release instanceof stdClass && ($release->id ?? null) === $options['release-id']));
            if (count($selected) !== 1) {
                throw new CatalogException('release_id_not_unique_or_missing');
            }
            $release = clone $selected[0];
            Catalog::validateArtifact($release, false);
            $inputDirectory = Files::directory($options['release-dir']);
            $binary = Files::verified($inputDirectory, $release);
            fclose($binary);
            $source = self::source($options['source-archive']);
            $release->source_id = $source->id;

            $outputPath = $options['output'];
            if (!str_starts_with($outputPath, DIRECTORY_SEPARATOR)) {
                $outputPath = getcwd() . DIRECTORY_SEPARATOR . $outputPath;
            }
            if (!file_exists($outputPath) && !mkdir($outputPath, 0750, true)) {
                throw new CatalogException('output_creation_failed');
            }
            $output = Files::directory($outputPath);
            Files::outside($output, dirname(__DIR__) . '/public');
            if ($output === $inputDirectory || $output . '/manifest.json' === realpath($options['release-manifest'])) {
                throw new CatalogException('separate_output_directory_required');
            }
            $lockPath = $output . '/publish.lock';
            if (is_link($lockPath)) {
                throw new CatalogException('publisher_lock_invalid');
            }
            $lock = @fopen($lockPath, 'c');
            if ($lock === false || !flock($lock, LOCK_EX | LOCK_NB)) {
                if (is_resource($lock)) { fclose($lock); }
                throw new CatalogException('publisher_busy');
            }
            @chmod($lockPath, 0640);
            try {
                $manifestPath = $output . '/manifest.json';
                $payload = (object) ['schema' => 1, 'releases' => [], 'sources' => []];
                if (file_exists($manifestPath) || is_link($manifestPath)) {
                    // This validates every previous public mapping and immutable file metadata.
                    new Catalog($output, $public);
                    $payload = Envelope::verify(Files::read($manifestPath, Envelope::MAX_BYTES), $public);
                }
                $idempotent = false;
                foreach ($payload->releases as $old) {
                    Catalog::validateArtifact($old, false);
                    if ($old->id === $source->id || $old->file === $source->file) {
                        throw new CatalogException('source_conflicts_with_release');
                    }
                    if ($old->id === $release->id) {
                        if (Envelope::canonical($old) !== Envelope::canonical($release)) {
                            throw new CatalogException('release_id_already_used');
                        }
                        $idempotent = true;
                    } elseif ($old->file === $release->file) {
                        throw new CatalogException('artifact_filename_already_used');
                    }
                }
                $sourceKnown = false;
                foreach ($payload->sources as $old) {
                    if ($old->id === $release->id || $old->file === $release->file) {
                        throw new CatalogException('release_conflicts_with_source');
                    }
                    if ($old->id === $source->id) {
                        if ($old->file !== $source->file || $old->sha256 !== $source->sha256
                            || $old->size_bytes !== $source->size_bytes || $old->license !== $source->license) {
                            throw new CatalogException('source_id_already_used');
                        }
                        $source = $old;
                        $sourceKnown = true;
                    } elseif ($old->file === $source->file) {
                        throw new CatalogException('source_filename_already_used');
                    }
                }
                if (!$idempotent && count($payload->releases) >= 200) {
                    throw new CatalogException('catalog_release_limit');
                }
                if (!$sourceKnown && count($payload->sources) >= 200) {
                    throw new CatalogException('catalog_source_limit');
                }
                if ($release->file === $source->file || $release->id === $source->id) {
                    throw new CatalogException('release_conflicts_with_source');
                }
                self::copyImmutable($inputDirectory . '/' . $release->file, $output, $release);
                self::copyImmutable($options['source-archive'], $output, $source);
                SourceArchive::validate($output . '/' . $source->file);
                if (!$idempotent) { $payload->releases[] = $release; }
                if (!$sourceKnown) { $payload->sources[] = $source; }
                $signed = Envelope::sign($payload, $secret);
                if (strlen($signed) > Envelope::MAX_BYTES) {
                    throw new CatalogException('catalog_too_large');
                }
                if (!$idempotent || !$sourceKnown || !file_exists($manifestPath)) {
                    self::atomicWrite($manifestPath, $signed);
                }
                new Catalog($output, $public);
                return ['ok' => true, 'release_id' => $release->id, 'source_id' => $source->id,
                    'public_key' => $public, 'unchanged' => $idempotent && $sourceKnown];
            } finally {
                flock($lock, LOCK_UN);
                fclose($lock);
            }
        } finally {
            sodium_memzero($secret);
        }
    }

    private static function source(string $path): stdClass
    {
        $name = Files::name(basename($path), true);
        SourceArchive::validate($path);
        $handle = Files::openRegular($path);
        try {
            $before = fstat($handle);
            $hash = hash_init('sha256');
            $count = hash_update_stream($hash, $handle);
            $after = fstat($handle);
            if ($before === false || $after === false || $count !== $before['size']
                || $after['size'] !== $before['size'] || $after['mtime'] !== $before['mtime']
                || $after['ctime'] !== $before['ctime']) {
                throw new CatalogException('source_changed');
            }
            $digest = hash_final($hash);
            $source = (object) ['id' => 'source-' . $digest, 'file' => $name, 'sha256' => $digest,
                'size_bytes' => $count, 'published_at' => gmdate('Y-m-d\TH:i:s\Z'), 'license' => 'AGPL-3.0'];
            Catalog::validateArtifact($source, true);
            return $source;
        } finally {
            fclose($handle);
        }
    }

    private static function copyImmutable(string $inputPath, string $output, stdClass $artifact): void
    {
        $destination = $output . '/' . $artifact->file;
        if (file_exists($destination) || is_link($destination)) {
            $verified = Files::verified($output, $artifact);
            fclose($verified);
            return;
        }
        $input = Files::openRegular($inputPath);
        $temporary = $output . '/.publish-' . bin2hex(random_bytes(16));
        $target = @fopen($temporary, 'xb');
        if ($target === false) { fclose($input); throw new CatalogException('copy_creation_failed'); }
        try {
            $copied = stream_copy_to_stream($input, $target, $artifact->size_bytes + 1);
            if ($copied !== $artifact->size_bytes || !fflush($target) || !fsync($target)) {
                throw new CatalogException('copy_failed');
            }
            fclose($target);
            $target = null;
            $temporaryArtifact = clone $artifact;
            $temporaryArtifact->file = basename($temporary);
            $checked = Files::verified($output, $temporaryArtifact);
            fclose($checked);
            if (!chmod($temporary, 0640)) {
                throw new CatalogException('copy_permissions_failed');
            }
            // A hard link publishes atomically without replacing an existing name.
            if (!link($temporary, $destination)) {
                throw new CatalogException('immutable_file_conflict');
            }
        } finally {
            fclose($input);
            if (is_resource($target)) { fclose($target); }
            if (is_file($temporary)) { unlink($temporary); }
        }
    }

    private static function atomicWrite(string $path, string $bytes): void
    {
        $temporary = dirname($path) . '/.manifest-' . bin2hex(random_bytes(16));
        $handle = @fopen($temporary, 'xb');
        if ($handle === false) { throw new CatalogException('manifest_creation_failed'); }
        try {
            if (fwrite($handle, $bytes) !== strlen($bytes) || !fflush($handle) || !fsync($handle)
                || !chmod($temporary, 0640)) {
                throw new CatalogException('manifest_write_failed');
            }
            fclose($handle);
            $handle = null;
            if (!rename($temporary, $path)) {
                throw new CatalogException('manifest_replace_failed');
            }
        } finally {
            if (is_resource($handle)) { fclose($handle); }
            if (is_file($temporary)) { unlink($temporary); }
        }
    }
}
