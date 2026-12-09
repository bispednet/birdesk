<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

namespace Bisped\Downloads;

use JsonException;
use stdClass;
use ZipArchive;

require_once __DIR__ . '/Catalog.php';

/** Validate the public source package protocol, without extracting any member. */
final class SourceArchive
{
    private const MANIFEST = 'birdesk/SOURCE_MANIFEST.json';
    private const MAX_ENTRIES = 25000;
    private const MAX_TOTAL = 2147483648;
    private const MAX_MEMBER = 134217728;
    private const REQUIRED = [
        'birdesk/LICENSE', 'birdesk/README.md', 'birdesk/Cargo.toml',
        'birdesk/clients/native/Cargo.toml', 'birdesk/docs/BUILD.md',
    ];

    public static function validate(string $path): void
    {
        if (!class_exists(ZipArchive::class)) {
            throw new CatalogException('publisher_requires_zip_extension');
        }
        if (!str_ends_with(strtolower($path), '.zip')) {
            throw new CatalogException('public_source_zip_required');
        }
        $regular = Files::openRegular($path);
        fclose($regular);
        $archive = new ZipArchive();
        if ($archive->open($path, ZipArchive::RDONLY | ZipArchive::CHECKCONS) !== true) {
            throw new CatalogException('invalid_source_zip');
        }
        try {
            if ($archive->numFiles < 2 || $archive->numFiles > self::MAX_ENTRIES) {
                throw new CatalogException('source_entry_limit');
            }
            $entries = [];
            $caseNames = [];
            $total = 0;
            for ($index = 0; $index < $archive->numFiles; $index++) {
                $info = $archive->statIndex($index);
                if ($info === false || !isset($info['name'], $info['size']) || !is_int($info['size'])) {
                    throw new CatalogException('invalid_source_member');
                }
                $name = $info['name'];
                self::path($name);
                if (isset($entries[$name]) || isset($caseNames[strtolower($name)])) {
                    throw new CatalogException('duplicate_source_member');
                }
                $mode = 0;
                $attributes = 0;
                if ($archive->getExternalAttributesIndex($index, $mode, $attributes)
                    && $mode === ZipArchive::OPSYS_UNIX && !in_array(($attributes >> 16) & 0170000, [0, 0100000], true)) {
                    throw new CatalogException('source_regular_files_required');
                }
                if (($info['encryption_method'] ?? 0) !== 0 || $info['size'] < 0 || $info['size'] > self::MAX_MEMBER) {
                    throw new CatalogException('source_member_limit_or_encryption');
                }
                $total += $info['size'];
                if ($total > self::MAX_TOTAL) {
                    throw new CatalogException('source_uncompressed_limit');
                }
                $entries[$name] = $info;
                $caseNames[strtolower($name)] = true;
            }
            if (!isset($entries[self::MANIFEST]) || $entries[self::MANIFEST]['size'] > 8388608) {
                throw new CatalogException('public_source_manifest_required');
            }
            $json = $archive->getFromName(self::MANIFEST, 8388609);
            try {
                $manifest = is_string($json) ? json_decode($json, false, 16, JSON_THROW_ON_ERROR | JSON_BIGINT_AS_STRING) : null;
            } catch (JsonException $error) {
                throw new CatalogException('invalid_source_manifest', 0, $error);
            }
            if (!$manifest instanceof stdClass || ($manifest->schema ?? null) !== 2
                || !property_exists($manifest, 'private_input_files') || $manifest->private_input_files !== []
                || !isset($manifest->files) || !is_array($manifest->files)
                || count($manifest->files) !== count($entries) - 1) {
                throw new CatalogException('public_source_manifest_required');
            }
            $listed = [];
            foreach ($manifest->files as $row) {
                if (!$row instanceof stdClass || !isset($row->path, $row->sha256, $row->size_bytes)
                    || !is_string($row->path) || !is_string($row->sha256) || !is_int($row->size_bytes)
                    || !preg_match('/\A[0-9a-f]{64}\z/D', $row->sha256)
                    || $row->path === self::MANIFEST || isset($listed[$row->path]) || !isset($entries[$row->path])
                    || $row->size_bytes !== $entries[$row->path]['size']) {
                    throw new CatalogException('source_index_mismatch');
                }
                $stream = $archive->getStream($row->path);
                if ($stream === false) { throw new CatalogException('source_member_unreadable'); }
                try {
                    $hash = hash_init('sha256');
                    $bytes = 0;
                    while (!feof($stream)) {
                        $chunk = fread($stream, 65536);
                        if ($chunk === false || ($chunk === '' && !feof($stream))) {
                            throw new CatalogException('source_member_unreadable');
                        }
                        $bytes += strlen($chunk);
                        if ($bytes > $row->size_bytes) {
                            throw new CatalogException('source_member_limit_or_encryption');
                        }
                        hash_update($hash, $chunk);
                    }
                    if ($bytes !== $row->size_bytes || !hash_equals($row->sha256, hash_final($hash))) {
                        throw new CatalogException('source_member_hash_mismatch');
                    }
                } finally {
                    fclose($stream);
                }
                $listed[$row->path] = true;
            }
            foreach (self::REQUIRED as $required) {
                if (!isset($listed[$required])) {
                    throw new CatalogException('source_build_files_required');
                }
            }
        } finally {
            $archive->close();
        }
    }

    private static function path(string $name): void
    {
        if ($name === '' || strlen($name) > 1024 || preg_match('/[\\\\:\x00-\x1f\x7f]/', $name)
            || str_ends_with($name, '/') || ($name !== 'LEGGIMI_PRIMA.txt' && !str_starts_with($name, 'birdesk/'))) {
            throw new CatalogException('invalid_source_path');
        }
        foreach (explode('/', $name) as $part) {
            if ($part === '' || $part === '.' || $part === '..') {
                throw new CatalogException('invalid_source_path');
            }
        }
        $lower = strtolower($name);
        if (str_contains($lower, '/dati-riservati/') || str_contains($lower, 'dati-importazione')
            || str_contains($lower, '/initial-admin.txt') || str_ends_with($lower, '.bsa')
            || preg_match('/\.(?:db|sqlite|sqlite3)(?:-wal|-shm)?\z/', $lower)
                && $lower !== 'birdesk/infra/relay-engine/db_v2.sqlite3') {
            throw new CatalogException('private_data_not_public_source');
        }
    }
}
