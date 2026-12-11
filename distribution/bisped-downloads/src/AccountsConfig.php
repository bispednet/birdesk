<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

namespace Bisped\Downloads;

require_once __DIR__ . '/Catalog.php';

final class AccountException extends \RuntimeException {}

final class AccountsConfig
{
    public function __construct(
        public readonly string $dbPath,
        public readonly string $encryptionKey,
        public readonly string $publicOrigin,
        public readonly string $googleClientId,
        public readonly string $googleClientSecret,
        public readonly string $mailFrom,
        public readonly string $smtpUrl,
        public readonly string $smtpUser,
        public readonly string $smtpPass,
    ) {}

    public function googleEnabled(): bool
    {
        return $this->googleClientId !== '' && $this->googleClientSecret !== '';
    }

    public static function load(): self
    {
        $configFile = getenv('BISPED_ACCOUNTS_CONFIG');
        if (!is_string($configFile) || $configFile === '') {
            $downloadsConfig = getenv('BISPED_DOWNLOADS_CONFIG');
            if (is_string($downloadsConfig) && $downloadsConfig !== '') {
                $candidate = dirname($downloadsConfig) . '/accounts.php';
                if (is_file($candidate)) {
                    $configFile = $candidate;
                }
            }
        }
        if (!is_string($configFile) || !str_starts_with($configFile, DIRECTORY_SEPARATOR)) {
            throw new \RuntimeException('accounts_config_required');
        }
        $publicRoots = [dirname(__DIR__) . '/public'];
        if (!empty($_SERVER['DOCUMENT_ROOT'])) {
            $publicRoots[] = $_SERVER['DOCUMENT_ROOT'];
        }
        Files::read($configFile, 65536);
        $resolved = realpath($configFile);
        if ($resolved === false) {
            throw new \RuntimeException('accounts_config_required');
        }
        foreach ($publicRoots as $public) {
            Files::outside($resolved, $public);
        }
        $raw = (static fn(string $path): mixed => require $path)($resolved);
        if (!is_array($raw) || !isset($raw['db_path'], $raw['encryption_key_b64'])
            || !is_string($raw['db_path']) || !is_string($raw['encryption_key_b64'])) {
            throw new \RuntimeException('invalid_accounts_config');
        }
        $dbPath = $raw['db_path'];
        if (!str_starts_with($dbPath, DIRECTORY_SEPARATOR) || is_link($dbPath)) {
            throw new \RuntimeException('invalid_db_path');
        }
        $dbDir = Files::directory(dirname($dbPath));
        foreach ($publicRoots as $public) {
            Files::outside($dbDir, $public);
        }
        $normalizedDbPath = $dbDir . DIRECTORY_SEPARATOR . basename($dbPath);
        if (str_contains(basename($dbPath), '..') || basename($dbPath) === '') {
            throw new \RuntimeException('invalid_db_path');
        }
        $key = base64_decode($raw['encryption_key_b64'], true);
        if ($key === false || strlen($key) !== SODIUM_CRYPTO_AEAD_XCHACHA20POLY1305_IETF_KEYBYTES) {
            throw new \RuntimeException('invalid_accounts_encryption_key');
        }
        $origin = is_string($raw['public_origin'] ?? null) && $raw['public_origin'] !== ''
            ? rtrim($raw['public_origin'], '/')
            : 'https://rd.bisped.net';

        return new self(
            dbPath: $normalizedDbPath,
            encryptionKey: $key,
            publicOrigin: $origin,
            googleClientId: trim((string) ($raw['google_client_id'] ?? '')),
            googleClientSecret: trim((string) ($raw['google_client_secret'] ?? '')),
            mailFrom: trim((string) ($raw['mail_from'] ?? 'noreply@bisped.net')) ?: 'noreply@bisped.net',
            smtpUrl: trim((string) ($raw['smtp_url'] ?? '')),
            smtpUser: trim((string) ($raw['smtp_user'] ?? '')),
            smtpPass: (string) ($raw['smtp_pass'] ?? ''),
        );
    }
}
