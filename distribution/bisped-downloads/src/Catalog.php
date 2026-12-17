<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

namespace Bisped\Downloads;

use DateTimeImmutable;
use JsonException;
use RuntimeException;
use stdClass;

final class CatalogException extends RuntimeException {}

/** Canonical JSON for the signed, integer-only release envelope protocol. */
final class Envelope
{
    public const MAX_BYTES = 1048576;

    public static function canonical(mixed $value, int $depth = 0): string
    {
        if ($depth > 24) {
            throw new CatalogException('json_depth');
        }
        if ($value instanceof stdClass) {
            $keys = array_keys(get_object_vars($value));
            usort($keys, static fn($a, $b): int => strcmp((string) $a, (string) $b));
            $parts = [];
            foreach ($keys as $key) {
                $parts[] = self::canonical((string) $key, $depth + 1) . ':'
                    . self::canonical($value->{(string) $key}, $depth + 1);
            }
            return '{' . implode(',', $parts) . '}';
        }
        if (is_array($value)) {
            if (!array_is_list($value)) {
                throw new CatalogException('json_object_required');
            }
            return '[' . implode(',', array_map(
                static fn($item): string => self::canonical($item, $depth + 1), $value
            )) . ']';
        }
        if (!is_null($value) && !is_string($value) && !is_bool($value) && !is_int($value)) {
            throw new CatalogException('json_type');
        }
        try {
            return json_encode($value, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE
                | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_LINE_TERMINATORS);
        } catch (JsonException $error) {
            throw new CatalogException('json_encoding', 0, $error);
        }
    }

    public static function base64(string $encoded, int $bytes): string
    {
        $decoded = base64_decode($encoded, true);
        if ($decoded === false || strlen($decoded) !== $bytes || base64_encode($decoded) !== $encoded) {
            throw new CatalogException('invalid_key_or_signature');
        }
        return $decoded;
    }

    public static function verify(string $json, string $publicKey): stdClass
    {
        if (PHP_VERSION_ID < 80200 || PHP_INT_SIZE < 8 || !function_exists('sodium_crypto_sign_verify_detached')) {
            throw new CatalogException('php_requirements');
        }
        if (strlen($json) > self::MAX_BYTES) {
            throw new CatalogException('catalog_too_large');
        }
        try {
            $envelope = json_decode($json, false, 32, JSON_THROW_ON_ERROR | JSON_BIGINT_AS_STRING);
        } catch (JsonException $error) {
            throw new CatalogException('invalid_json', 0, $error);
        }
        if (!$envelope instanceof stdClass || !isset($envelope->payload, $envelope->signature)
            || !$envelope->payload instanceof stdClass || !is_string($envelope->signature)) {
            throw new CatalogException('invalid_envelope');
        }
        $signature = self::base64($envelope->signature, SODIUM_CRYPTO_SIGN_BYTES);
        $key = self::base64($publicKey, SODIUM_CRYPTO_SIGN_PUBLICKEYBYTES);
        if (!sodium_crypto_sign_verify_detached($signature, self::canonical($envelope->payload), $key)) {
            throw new CatalogException('invalid_signature');
        }
        if (($envelope->payload->schema ?? null) !== 1) {
            throw new CatalogException('unsupported_schema');
        }
        return $envelope->payload;
    }

    public static function sign(stdClass $payload, string $secretKey): string
    {
        $envelope = (object) [
            'payload' => $payload,
            'signature' => base64_encode(sodium_crypto_sign_detached(self::canonical($payload), $secretKey)),
        ];
        return json_encode($envelope, JSON_THROW_ON_ERROR | JSON_PRETTY_PRINT
            | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n";
    }
}

final class Files
{
    public static function directory(string $path): string
    {
        if ($path === '' || !str_starts_with($path, DIRECTORY_SEPARATOR) || is_link($path)) {
            throw new CatalogException('invalid_storage_directory');
        }
        $real = realpath($path);
        if ($real === false || $real === DIRECTORY_SEPARATOR || !is_dir($real)) {
            throw new CatalogException('storage_unavailable');
        }
        return rtrim($real, DIRECTORY_SEPARATOR);
    }

    public static function outside(string $path, string $publicDirectory): void
    {
        $public = realpath($publicDirectory);
        if ($public !== false && ($path === $public || str_starts_with($path, $public . DIRECTORY_SEPARATOR))) {
            throw new CatalogException('private_path_in_webroot');
        }
    }

    public static function name(mixed $name, bool $source = false): string
    {
        if (!is_string($name) || strlen($name) > 180
            || !preg_match('/\A[A-Za-z0-9][A-Za-z0-9._-]*\z/D', $name)
            || str_contains($name, '..')) {
            throw new CatalogException('invalid_filename');
        }
        $pattern = $source ? '/\.(?:zip|tar\.gz)\z/iD' : '/\.(?:exe|msi|zip)\z/iD';
        if (!preg_match($pattern, $name)) {
            throw new CatalogException('invalid_file_type');
        }
        return $name;
    }

    /** A bounded read from a regular file; symbolic links are never followed. */
    public static function read(string $path, int $limit): string
    {
        $handle = self::openRegular($path);
        try {
            $data = stream_get_contents($handle, $limit + 1);
            if ($data === false || strlen($data) > $limit) {
                throw new CatalogException('file_too_large_or_unreadable');
            }
            return $data;
        } finally {
            fclose($handle);
        }
    }

    /** @return resource */
    public static function openRegular(string $path)
    {
        clearstatcache(true, $path);
        $before = @lstat($path);
        if ($before === false || ($before['mode'] & 0170000) !== 0100000) {
            throw new CatalogException('regular_file_required');
        }
        $handle = @fopen($path, 'rb');
        if ($handle === false) {
            throw new CatalogException('file_unreadable');
        }
        $after = fstat($handle);
        if ($after === false || ($after['mode'] & 0170000) !== 0100000
            || $before['dev'] !== $after['dev'] || $before['ino'] !== $after['ino']) {
            fclose($handle);
            throw new CatalogException('file_changed');
        }
        return $handle;
    }

    /** @return resource Verified descriptor is also used to send the bytes. */
    public static function verified(string $directory, stdClass $artifact)
    {
        $handle = self::openRegular($directory . DIRECTORY_SEPARATOR . $artifact->file);
        try {
            if (!flock($handle, LOCK_SH)) {
                throw new CatalogException('file_busy');
            }
            $before = fstat($handle);
            if ($before === false || $before['size'] !== $artifact->size_bytes) {
                throw new CatalogException('artifact_size_mismatch');
            }
            $hash = hash_init('sha256');
            $count = hash_update_stream($hash, $handle);
            $after = fstat($handle);
            if ($count !== $artifact->size_bytes || $after === false
                || $before['size'] !== $after['size'] || $before['mtime'] !== $after['mtime']
                || $before['ctime'] !== $after['ctime']
                || !hash_equals($artifact->sha256, hash_final($hash))) {
                throw new CatalogException('artifact_hash_mismatch');
            }
            if (!rewind($handle)) {
                throw new CatalogException('artifact_seek_failed');
            }
            return $handle;
        } catch (\Throwable $error) {
            fclose($handle);
            throw $error;
        }
    }
}

final class Catalog
{
    /** @var array<string, stdClass> */
    private array $artifacts = [];
    /** @var list<stdClass> */
    private array $releases = [];
    private string $directory;

    public function __construct(string $directory, string $publicKey)
    {
        $this->directory = Files::directory($directory);
        $payload = Envelope::verify(Files::read($this->directory . '/manifest.json', Envelope::MAX_BYTES), $publicKey);
        if (!isset($payload->releases, $payload->sources) || !is_array($payload->releases)
            || !is_array($payload->sources) || count($payload->releases) > 200 || count($payload->sources) > 200) {
            throw new CatalogException('invalid_catalog');
        }
        $sources = [];
        $names = [];
        foreach ($payload->sources as $source) {
            self::validateArtifact($source, true);
            if (isset($sources[$source->id]) || isset($names[$source->file])) {
                throw new CatalogException('duplicate_artifact');
            }
            $sources[$source->id] = $source;
            $names[$source->file] = true;
        }
        $seen = [];
        foreach ($payload->releases as $release) {
            self::validateArtifact($release, false);
            if (isset($seen[$release->id]) || isset($sources[$release->id]) || isset($names[$release->file])) {
                throw new CatalogException('duplicate_artifact');
            }
            if (!isset($release->source_id) || !is_string($release->source_id)
                || !isset($sources[$release->source_id])) {
                throw new CatalogException('corresponding_source_required');
            }
            $seen[$release->id] = true;
            $names[$release->file] = true;
            $this->artifacts[$release->id] = $release;
            $this->artifacts[$release->source_id] = $sources[$release->source_id];
            $this->releases[] = $release;
        }
        foreach ($this->artifacts as $artifact) {
            $handle = Files::openRegular($this->directory . '/' . $artifact->file);
            $info = fstat($handle);
            fclose($handle);
            if ($info === false || $info['size'] !== $artifact->size_bytes) {
                throw new CatalogException('artifact_size_mismatch');
            }
        }
        // A separate server installer is a companion download, never a workstation update.
        foreach ($this->releases as $release) {
            $setup = $release->server_setup ?? null;
            if (!$setup instanceof stdClass || $release->edition !== 'store' || !$release->code_signed
                || $release->architecture !== 'x86_64' || ($release->channel ?? '') !== 'preview'
                || !preg_match('/\A\d+\.\d+\.\d+-rc\.\d+\z/D', $release->version)
                || $release->id !== "windows-store-x64-{$release->version}-preview"
                || ($setup->file ?? null) !== "BirdeskServer-Setup-{$release->version}-windows-x64.exe"
                || !is_string($setup->sha256 ?? null) || !preg_match('/\A[0-9a-f]{64}\z/D', $setup->sha256)
                || !is_int($setup->size_bytes ?? null) || $setup->size_bytes < 1 || $setup->size_bytes > 536870912) {
                continue;
            }
            $id = "windows-server-x64-{$release->version}-preview";
            if (isset($this->artifacts[$id]) || isset($names[$setup->file])) {
                continue;
            }
            $this->artifacts[$id] = (object) [
                'id' => $id, 'edition' => 'server', 'code_signed' => true,
                'file' => $setup->file, 'sha256' => $setup->sha256, 'size_bytes' => $setup->size_bytes,
            ];
        }
        usort($this->releases, static fn(stdClass $a, stdClass $b): int =>
            ((new DateTimeImmutable($b->published_at)) <=> (new DateTimeImmutable($a->published_at)))
            ?: strcmp($a->id, $b->id));
    }

    public static function validateArtifact(mixed $artifact, bool $source): void
    {
        if (!$artifact instanceof stdClass) {
            throw new CatalogException('invalid_artifact');
        }
        if (!isset($artifact->id) || !is_string($artifact->id)
            || !preg_match('/\A[A-Za-z0-9][A-Za-z0-9._-]{0,127}\z/D', $artifact->id)) {
            throw new CatalogException('invalid_id');
        }
        Files::name($artifact->file ?? null, $source);
        if (!isset($artifact->sha256) || !is_string($artifact->sha256)
            || !preg_match('/\A[0-9a-f]{64}\z/D', $artifact->sha256)
            || !isset($artifact->size_bytes) || !is_int($artifact->size_bytes)
            || $artifact->size_bytes < 1 || $artifact->size_bytes > 2147483648) {
            throw new CatalogException('invalid_artifact_digest_or_size');
        }
        $date = $artifact->published_at ?? null;
        if (!is_string($date) || !preg_match('/\A(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?Z\z/D', $date, $match)
            || !checkdate((int) $match[2], (int) $match[3], (int) $match[1])
            || (int) $match[4] > 23 || (int) $match[5] > 59 || (int) $match[6] > 59
            || (new DateTimeImmutable($date))->getTimestamp() > time() + 300) {
            throw new CatalogException('invalid_publication_date');
        }
        if ($source) {
            if (!in_array($artifact->license ?? null, ['AGPL-3.0', 'AGPL-3.0-only', 'AGPL-3.0-or-later'], true)) {
                throw new CatalogException('source_license_required');
            }
        } else {
            $channel = $artifact->channel ?? 'stable';
            if (!in_array($artifact->edition ?? null, ['lite', 'technician', 'store'], true)
                || ($artifact->platform ?? null) !== 'windows'
                || !in_array($artifact->architecture ?? null, ['x86_64', 'aarch64', 'x86'], true)
                || !in_array($channel, ['stable', 'preview'], true)
                || !is_bool($artifact->code_signed ?? null)
                || ($channel === 'stable' && $artifact->code_signed !== true)
                || (($artifact->edition ?? null) === 'store' && ($artifact->data_included ?? null) !== false)
                || !isset($artifact->version) || !is_string($artifact->version)
                || !preg_match('/\A[0-9][A-Za-z0-9.+_-]{0,63}\z/D', $artifact->version)) {
                throw new CatalogException('invalid_public_release');
            }
        }
    }

    /** @return list<stdClass> */
    public function releases(): array { return $this->releases; }
    public function artifact(string $id): ?stdClass { return $this->artifacts[$id] ?? null; }
    /** @return resource */
    public function open(string $id)
    {
        $artifact = $this->artifact($id);
        if ($artifact === null) {
            throw new CatalogException('artifact_not_found');
        }
        return Files::verified($this->directory, $artifact);
    }
}
