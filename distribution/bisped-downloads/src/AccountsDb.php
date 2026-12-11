<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

namespace Bisped\Downloads;

use DateTimeImmutable;
use DateTimeZone;
use PDO;

require_once __DIR__ . '/AccountsConfig.php';

final class AccountsDb
{
    private PDO $pdo;
    private string $key;

    public function __construct(AccountsConfig $config)
    {
        $this->key = $config->encryptionKey;
        $this->pdo = new PDO('sqlite:' . $config->dbPath, null, null, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]);
        $this->pdo->exec('PRAGMA journal_mode = WAL;');
        $this->pdo->exec('PRAGMA foreign_keys = ON;');
        $this->pdo->exec('PRAGMA busy_timeout = 5000;');
        $this->initSchema();
    }

    private function initSchema(): void
    {
        $this->pdo->exec(<<<'SQL'
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL DEFAULT '',
    google_sub TEXT UNIQUE,
    email_notifications INTEGER NOT NULL DEFAULT 1,
    notify_login INTEGER NOT NULL DEFAULT 1,
    notify_addressbook INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_login_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf_token TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS api_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    device_label TEXT NOT NULL DEFAULT 'Birdesk Technician',
    created_at TEXT NOT NULL,
    last_used_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens(user_id);

CREATE TABLE IF NOT EXISTS oauth_states (
    state_hash TEXT PRIMARY KEY,
    code_verifier TEXT NOT NULL,
    lang TEXT NOT NULL DEFAULT 'it',
    desktop_port INTEGER NOT NULL DEFAULT 0,
    desktop_nonce TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS address_groups (
    id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS idx_groups_user ON address_groups(user_id);

CREATE TABLE IF NOT EXISTS address_contacts (
    id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    group_id TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL,
    birdesk_id TEXT NOT NULL,
    password_enc TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS idx_contacts_user ON address_contacts(user_id);

CREATE TABLE IF NOT EXISTS notification_events (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    recipient_email TEXT NOT NULL,
    event_type TEXT NOT NULL,
    subject TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notification_events(user_id, created_at);
SQL);
    }

    public static function clip(string $value, int $maxChars): string
    {
        $chars = preg_split('//u', $value, $maxChars + 1, PREG_SPLIT_NO_EMPTY);
        if (!is_array($chars) || count($chars) <= $maxChars) {
            return $value;
        }
        return implode('', array_slice($chars, 0, $maxChars));
    }

    public static function nowIso(): string
    {
        return (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.u\Z');
    }

    public static function addSecondsIso(int $seconds): string
    {
        return (new DateTimeImmutable('now', new DateTimeZone('UTC')))
            ->modify('+' . $seconds . ' seconds')
            ->format('Y-m-d\TH:i:s.u\Z');
    }

    public static function uuidV4(): string
    {
        $data = random_bytes(16);
        $data[6] = chr((ord($data[6]) & 0x0f) | 0x40);
        $data[8] = chr((ord($data[8]) & 0x3f) | 0x80);
        $hex = bin2hex($data);
        return sprintf(
            '%s-%s-%s-%s-%s',
            substr($hex, 0, 8),
            substr($hex, 8, 4),
            substr($hex, 12, 4),
            substr($hex, 16, 4),
            substr($hex, 20, 12)
        );
    }

    public static function normalizeEmail(string $email): string
    {
        $trimmed = strtolower(trim($email));
        if ($trimmed === '' || strlen($trimmed) > 190 || filter_var($trimmed, FILTER_VALIDATE_EMAIL) === false) {
            throw new AccountException('invalid_email');
        }
        return $trimmed;
    }

    public static function validId(string $id): string
    {
        $trimmed = trim($id);
        if ($trimmed === '' || strlen($trimmed) > 80 || preg_match('/^[A-Za-z0-9_-]+$/', $trimmed) !== 1) {
            throw new AccountException('invalid_identifier');
        }
        return $trimmed;
    }

    public static function normalizeTimestamp(string $value, ?string $fallback = null): string
    {
        $trimmed = trim($value);
        if ($trimmed === '') {
            return $fallback ?? '';
        }
        try {
            return (new DateTimeImmutable($trimmed, new DateTimeZone('UTC')))
                ->setTimezone(new DateTimeZone('UTC'))
                ->format('Y-m-d\TH:i:s.u\Z');
        } catch (\Throwable) {
            return $fallback ?? self::nowIso();
        }
    }

    private static function compareTimestamps(string $a, string $b): int
    {
        $ta = new DateTimeImmutable(self::normalizeTimestamp($a, '1970-01-01T00:00:00.000000Z'));
        $tb = new DateTimeImmutable(self::normalizeTimestamp($b, '1970-01-01T00:00:00.000000Z'));
        return $ta <=> $tb;
    }

    private function hashToken(string $rawToken): string
    {
        return hash('sha256', $rawToken);
    }

    private function encryptSecret(string $plaintext, string $userId): string
    {
        if ($plaintext === '') {
            return '';
        }
        $nonce = random_bytes(SODIUM_CRYPTO_AEAD_XCHACHA20POLY1305_IETF_NPUBBYTES);
        $cipher = sodium_crypto_aead_xchacha20poly1305_ietf_encrypt($plaintext, $userId, $nonce, $this->key);
        return 'v1:' . base64_encode($nonce . $cipher);
    }

    private function decryptSecret(string $stored, string $userId): string
    {
        if ($stored === '') {
            return '';
        }
        if (!str_starts_with($stored, 'v1:')) {
            return '';
        }
        $raw = base64_decode(substr($stored, 3), true);
        $nonceLen = SODIUM_CRYPTO_AEAD_XCHACHA20POLY1305_IETF_NPUBBYTES;
        if ($raw === false || strlen($raw) <= $nonceLen) {
            return '';
        }
        $nonce = substr($raw, 0, $nonceLen);
        $cipher = substr($raw, $nonceLen);
        $plain = sodium_crypto_aead_xchacha20poly1305_ietf_decrypt($cipher, $userId, $nonce, $this->key);
        return is_string($plain) ? $plain : '';
    }

    private static function hashPassword(string $password): string
    {
        if (strlen($password) < 8 || strlen($password) > 128) {
            throw new AccountException('invalid_password_length');
        }
        $algo = defined('PASSWORD_ARGON2ID') ? PASSWORD_ARGON2ID : PASSWORD_BCRYPT;
        return password_hash($password, $algo);
    }

    /** @return array<string,mixed> */
    public function publicUser(array $row): array
    {
        return [
            'id' => (string) $row['id'],
            'email' => (string) $row['email'],
            'display_name' => (string) $row['display_name'],
            'has_password' => ((string) ($row['password_hash'] ?? '')) !== '',
            'google_linked' => ((string) ($row['google_sub'] ?? '')) !== '',
            'email_notifications' => ((int) $row['email_notifications']) === 1,
            'notify_login' => ((int) $row['notify_login']) === 1,
            'notify_addressbook' => ((int) $row['notify_addressbook']) === 1,
            'created_at' => (string) $row['created_at'],
            'last_login_at' => (string) $row['last_login_at'],
        ];
    }

    /** @return array<string,mixed> */
    public function registerEmailUser(string $emailRaw, string $password, string $displayName = ''): array
    {
        $email = self::normalizeEmail($emailRaw);
        $passwordHash = self::hashPassword($password);
        $name = self::clip(trim($displayName), 80);
        if ($name === '') {
            $name = strstr($email, '@', true) ?: $email;
        }
        $now = self::nowIso();
        $id = self::uuidV4();

        $existing = $this->findUserByEmail($email);
        if ($existing !== null) {
            throw new AccountException('email_already_registered');
        }

        $stmt = $this->pdo->prepare(
            'INSERT INTO users (id, email, display_name, password_hash, google_sub, email_notifications, notify_login, notify_addressbook, created_at, updated_at, last_login_at)
             VALUES (:id, :email, :display_name, :password_hash, NULL, 1, 1, 0, :created_at, :updated_at, :last_login_at)'
        );
        $stmt->execute([
            ':id' => $id,
            ':email' => $email,
            ':display_name' => $name,
            ':password_hash' => $passwordHash,
            ':created_at' => $now,
            ':updated_at' => $now,
            ':last_login_at' => $now,
        ]);

        return $this->findUserById($id) ?? throw new AccountException('user_create_failed');
    }

    /** @return array<string,mixed> */
    public function authenticateEmailUser(string $emailRaw, string $password): array
    {
        $email = self::normalizeEmail($emailRaw);
        $user = $this->findUserByEmail($email);
        if ($user === null || ((string) $user['password_hash']) === '') {
            throw new AccountException('invalid_credentials');
        }
        if (!password_verify($password, (string) $user['password_hash'])) {
            throw new AccountException('invalid_credentials');
        }
        $now = self::nowIso();
        $this->pdo->prepare('UPDATE users SET last_login_at = :now WHERE id = :id')
            ->execute([':now' => $now, ':id' => $user['id']]);
        return $this->findUserById((string) $user['id']) ?? $user;
    }

    /** @return array{user: array<string,mixed>, created: bool} */
    public function upsertGoogleUser(string $sub, string $emailRaw, string $displayName = ''): array
    {
        $sub = trim($sub);
        if ($sub === '' || strlen($sub) > 128) {
            throw new AccountException('invalid_google_subject');
        }
        $email = self::normalizeEmail($emailRaw);
        $name = self::clip(trim($displayName), 80);
        if ($name === '') {
            $name = strstr($email, '@', true) ?: $email;
        }
        $now = self::nowIso();

        $bySub = $this->pdo->prepare('SELECT * FROM users WHERE google_sub = :sub LIMIT 1');
        $bySub->execute([':sub' => $sub]);
        $row = $bySub->fetch();
        if (is_array($row)) {
            $this->pdo->prepare(
                'UPDATE users SET email = :email, display_name = CASE WHEN display_name = "" THEN :name ELSE display_name END, last_login_at = :now, updated_at = :now WHERE id = :id'
            )->execute([
                ':email' => $email,
                ':name' => $name,
                ':now' => $now,
                ':id' => $row['id'],
            ]);
            return ['user' => $this->findUserById((string) $row['id']) ?? $row, 'created' => false];
        }

        $byEmail = $this->findUserByEmail($email);
        if ($byEmail !== null) {
            $this->pdo->prepare(
                'UPDATE users SET google_sub = :sub, display_name = CASE WHEN display_name = "" THEN :name ELSE display_name END, last_login_at = :now, updated_at = :now WHERE id = :id'
            )->execute([
                ':sub' => $sub,
                ':name' => $name,
                ':now' => $now,
                ':id' => $byEmail['id'],
            ]);
            return ['user' => $this->findUserById((string) $byEmail['id']) ?? $byEmail, 'created' => false];
        }

        $id = self::uuidV4();
        $this->pdo->prepare(
            'INSERT INTO users (id, email, display_name, password_hash, google_sub, email_notifications, notify_login, notify_addressbook, created_at, updated_at, last_login_at)
             VALUES (:id, :email, :display_name, "", :google_sub, 1, 1, 0, :created_at, :updated_at, :last_login_at)'
        )->execute([
            ':id' => $id,
            ':email' => $email,
            ':display_name' => $name,
            ':google_sub' => $sub,
            ':created_at' => $now,
            ':updated_at' => $now,
            ':last_login_at' => $now,
        ]);
        return ['user' => $this->findUserById($id) ?? throw new AccountException('user_create_failed'), 'created' => true];
    }

    /** @return ?array<string,mixed> */
    public function findUserByEmail(string $email): ?array
    {
        $stmt = $this->pdo->prepare('SELECT * FROM users WHERE email = :email LIMIT 1');
        $stmt->execute([':email' => strtolower(trim($email))]);
        $row = $stmt->fetch();
        return is_array($row) ? $row : null;
    }

    /** @return ?array<string,mixed> */
    public function findUserById(string $id): ?array
    {
        $stmt = $this->pdo->prepare('SELECT * FROM users WHERE id = :id LIMIT 1');
        $stmt->execute([':id' => $id]);
        $row = $stmt->fetch();
        return is_array($row) ? $row : null;
    }

    /** @return array{raw_token:string, csrf_token:string, expires_at:string} */
    public function createWebSession(string $userId): array
    {
        $this->pruneExpired();
        $rawToken = bin2hex(random_bytes(32));
        $csrf = bin2hex(random_bytes(24));
        $now = self::nowIso();
        $expires = self::addSecondsIso(1209600); // 14 days
        $this->pdo->prepare(
            'INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, expires_at) VALUES (:h, :u, :c, :ca, :ea)'
        )->execute([
            ':h' => $this->hashToken($rawToken),
            ':u' => $userId,
            ':c' => $csrf,
            ':ca' => $now,
            ':ea' => $expires,
        ]);
        return ['raw_token' => $rawToken, 'csrf_token' => $csrf, 'expires_at' => $expires];
    }

    /** @return ?array{user:array<string,mixed>, csrf_token:string} */
    public function validateWebSession(string $rawToken): ?array
    {
        if ($rawToken === '' || strlen($rawToken) < 32) {
            return null;
        }
        $stmt = $this->pdo->prepare(
            'SELECT s.csrf_token, s.expires_at, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = :h LIMIT 1'
        );
        $stmt->execute([':h' => $this->hashToken($rawToken)]);
        $row = $stmt->fetch();
        if (!is_array($row)) {
            return null;
        }
        if (self::compareTimestamps((string) $row['expires_at'], self::nowIso()) <= 0) {
            $this->deleteWebSession($rawToken);
            return null;
        }
        $csrf = (string) $row['csrf_token'];
        unset($row['csrf_token'], $row['expires_at']);
        return ['user' => $row, 'csrf_token' => $csrf];
    }

    public function deleteWebSession(string $rawToken): void
    {
        if ($rawToken === '') {
            return;
        }
        $this->pdo->prepare('DELETE FROM sessions WHERE token_hash = :h')->execute([':h' => $this->hashToken($rawToken)]);
    }

    /** @return array{raw_token:string, token_hash:string, expires_at:string} */
    public function createApiToken(string $userId, string $deviceLabel = 'Birdesk Technician'): array
    {
        $this->pruneExpired();
        $rawToken = 'bd_' . bin2hex(random_bytes(32));
        $hash = $this->hashToken($rawToken);
        $now = self::nowIso();
        $expires = self::addSecondsIso(7776000); // 90 days
        $label = self::clip(trim($deviceLabel) ?: 'Birdesk Technician', 80);
        $this->pdo->prepare(
            'INSERT INTO api_tokens (token_hash, user_id, device_label, created_at, last_used_at, expires_at) VALUES (:h, :u, :l, :ca, :lu, :ea)'
        )->execute([
            ':h' => $hash,
            ':u' => $userId,
            ':l' => $label,
            ':ca' => $now,
            ':lu' => $now,
            ':ea' => $expires,
        ]);
        return ['raw_token' => $rawToken, 'token_hash' => $hash, 'expires_at' => $expires];
    }

    /** @return ?array<string,mixed> */
    public function validateApiToken(string $rawToken): ?array
    {
        if ($rawToken === '' || strlen($rawToken) < 20) {
            return null;
        }
        $hash = $this->hashToken($rawToken);
        $stmt = $this->pdo->prepare(
            'SELECT t.expires_at, u.* FROM api_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = :h LIMIT 1'
        );
        $stmt->execute([':h' => $hash]);
        $row = $stmt->fetch();
        if (!is_array($row)) {
            return null;
        }
        if (self::compareTimestamps((string) $row['expires_at'], self::nowIso()) <= 0) {
            $this->pdo->prepare('DELETE FROM api_tokens WHERE token_hash = :h')->execute([':h' => $hash]);
            return null;
        }
        $this->pdo->prepare('UPDATE api_tokens SET last_used_at = :now WHERE token_hash = :h')
            ->execute([':now' => self::nowIso(), ':h' => $hash]);
        unset($row['expires_at']);
        return $row;
    }

    public function revokeApiTokenRaw(string $rawToken): void
    {
        if ($rawToken === '') {
            return;
        }
        $this->pdo->prepare('DELETE FROM api_tokens WHERE token_hash = :h')->execute([':h' => $this->hashToken($rawToken)]);
    }

    public function revokeApiTokenByPrefix(string $userId, string $tokenId): bool
    {
        $stmt = $this->pdo->prepare('DELETE FROM api_tokens WHERE user_id = :u AND token_hash = :h');
        $stmt->execute([':u' => $userId, ':h' => $tokenId]);
        return $stmt->rowCount() > 0;
    }

    /** @return list<array<string,mixed>> */
    public function listApiTokens(string $userId): array
    {
        $stmt = $this->pdo->prepare(
            'SELECT token_hash, device_label, created_at, last_used_at, expires_at FROM api_tokens WHERE user_id = :u ORDER BY last_used_at DESC'
        );
        $stmt->execute([':u' => $userId]);
        $rows = [];
        foreach ($stmt->fetchAll() as $row) {
            $rows[] = [
                'id' => (string) $row['token_hash'],
                'device_label' => (string) $row['device_label'],
                'created_at' => (string) $row['created_at'],
                'last_used_at' => (string) $row['last_used_at'],
                'expires_at' => (string) $row['expires_at'],
            ];
        }
        return $rows;
    }

    public function updateProfile(
        string $userId,
        string $displayName,
        bool $emailNotifications,
        bool $notifyLogin,
        bool $notifyAddressbook
    ): array {
        $name = self::clip(trim($displayName), 80);
        $now = self::nowIso();
        $this->pdo->prepare(
            'UPDATE users SET display_name = :n, email_notifications = :en, notify_login = :nl, notify_addressbook = :na, updated_at = :u WHERE id = :id'
        )->execute([
            ':n' => $name,
            ':en' => $emailNotifications ? 1 : 0,
            ':nl' => $notifyLogin ? 1 : 0,
            ':na' => $notifyAddressbook ? 1 : 0,
            ':u' => $now,
            ':id' => $userId,
        ]);
        return $this->findUserById($userId) ?? throw new AccountException('user_not_found');
    }

    public function changePassword(string $userId, string $currentPassword, string $newPassword): void
    {
        $user = $this->findUserById($userId);
        if ($user === null) {
            throw new AccountException('user_not_found');
        }
        $existingHash = (string) $user['password_hash'];
        if ($existingHash !== '' && !password_verify($currentPassword, $existingHash)) {
            throw new AccountException('current_password_invalid');
        }
        $newHash = self::hashPassword($newPassword);
        $this->pdo->prepare('UPDATE users SET password_hash = :h, updated_at = :u WHERE id = :id')
            ->execute([':h' => $newHash, ':u' => self::nowIso(), ':id' => $userId]);
    }

    public function deleteUser(string $userId): void
    {
        $this->pdo->beginTransaction();
        try {
            $this->pdo->prepare('DELETE FROM notification_events WHERE user_id = :u')->execute([':u' => $userId]);
            $this->pdo->prepare('DELETE FROM users WHERE id = :u')->execute([':u' => $userId]);
            $this->pdo->commit();
        } catch (\Throwable $e) {
            if ($this->pdo->inTransaction()) {
                $this->pdo->rollBack();
            }
            throw $e;
        }
    }

    /** @return array{raw_state:string, code_verifier:string} */
    public function createOAuthState(string $lang, int $desktopPort = 0, string $desktopNonce = ''): array
    {
        $this->pruneExpired();
        $rawState = bin2hex(random_bytes(24));
        $verifier = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
        $now = self::nowIso();
        $expires = self::addSecondsIso(900); // 15 min
        $this->pdo->prepare(
            'INSERT INTO oauth_states (state_hash, code_verifier, lang, desktop_port, desktop_nonce, created_at, expires_at)
             VALUES (:h, :v, :l, :p, :n, :ca, :ea)'
        )->execute([
            ':h' => $this->hashToken($rawState),
            ':v' => $verifier,
            ':l' => $lang === 'en' ? 'en' : 'it',
            ':p' => $desktopPort,
            ':n' => $desktopNonce,
            ':ca' => $now,
            ':ea' => $expires,
        ]);
        return ['raw_state' => $rawState, 'code_verifier' => $verifier];
    }

    /** @return ?array<string,mixed> */
    public function consumeOAuthState(string $rawState): ?array
    {
        if ($rawState === '') {
            return null;
        }
        $hash = $this->hashToken($rawState);
        $stmt = $this->pdo->prepare('SELECT * FROM oauth_states WHERE state_hash = :h LIMIT 1');
        $stmt->execute([':h' => $hash]);
        $row = $stmt->fetch();
        $this->pdo->prepare('DELETE FROM oauth_states WHERE state_hash = :h')->execute([':h' => $hash]);
        if (!is_array($row)) {
            return null;
        }
        if (self::compareTimestamps((string) $row['expires_at'], self::nowIso()) <= 0) {
            return null;
        }
        return $row;
    }

    /** @return array{groups:list<array<string,mixed>>, contacts:list<array<string,mixed>>, server_time:string} */
    public function getAddressBook(string $userId): array
    {
        $gStmt = $this->pdo->prepare(
            'SELECT id, name, sort_order, created_at, updated_at, deleted_at FROM address_groups WHERE user_id = :u ORDER BY sort_order ASC, name COLLATE NOCASE ASC'
        );
        $gStmt->execute([':u' => $userId]);
        $groups = [];
        foreach ($gStmt->fetchAll() as $g) {
            $groups[] = [
                'id' => (string) $g['id'],
                'name' => (string) $g['name'],
                'sort_order' => (int) $g['sort_order'],
                'created_at' => (string) $g['created_at'],
                'updated_at' => (string) $g['updated_at'],
                'deleted_at' => (string) $g['deleted_at'],
            ];
        }

        $cStmt = $this->pdo->prepare(
            'SELECT id, group_id, name, birdesk_id, password_enc, description, created_at, updated_at, deleted_at FROM address_contacts WHERE user_id = :u ORDER BY name COLLATE NOCASE ASC'
        );
        $cStmt->execute([':u' => $userId]);
        $contacts = [];
        foreach ($cStmt->fetchAll() as $c) {
            $contacts[] = [
                'id' => (string) $c['id'],
                'group_id' => (string) $c['group_id'],
                'name' => (string) $c['name'],
                'birdesk_id' => (string) $c['birdesk_id'],
                'password' => $this->decryptSecret((string) $c['password_enc'], $userId),
                'description' => (string) $c['description'],
                'created_at' => (string) $c['created_at'],
                'updated_at' => (string) $c['updated_at'],
                'deleted_at' => (string) $c['deleted_at'],
            ];
        }

        return [
            'groups' => $groups,
            'contacts' => $contacts,
            'server_time' => self::nowIso(),
        ];
    }

    /**
     * Deterministic Last-Write-Wins bidirectional address book merge.
     * @param list<array<string,mixed>> $incomingGroups
     * @param list<array<string,mixed>> $incomingContacts
     * @return array{groups:list<array<string,mixed>>, contacts:list<array<string,mixed>>, server_time:string}
     */
    public function syncAddressBook(string $userId, array $incomingGroups, array $incomingContacts): array
    {
        if (count($incomingGroups) > 500 || count($incomingContacts) > 2000) {
            throw new AccountException('addressbook_limit_exceeded');
        }
        $now = self::nowIso();
        $this->pdo->beginTransaction();
        try {
            $existingGroups = [];
            $gQuery = $this->pdo->prepare('SELECT id, updated_at FROM address_groups WHERE user_id = :u');
            $gQuery->execute([':u' => $userId]);
            foreach ($gQuery->fetchAll() as $row) {
                $existingGroups[(string) $row['id']] = (string) $row['updated_at'];
            }

            foreach ($incomingGroups as $item) {
                if (!is_array($item)) {
                    continue;
                }
                $id = self::validId((string) ($item['id'] ?? ''));
                $name = self::clip(trim((string) ($item['name'] ?? '')), 80);
                if ($name === '' && ((string) ($item['deleted_at'] ?? '')) === '') {
                    continue;
                }
                $sortOrder = (int) ($item['sort_order'] ?? 0);
                $updatedAt = self::normalizeTimestamp((string) ($item['updated_at'] ?? ''), $now);
                $deletedAt = self::normalizeTimestamp((string) ($item['deleted_at'] ?? ''), '');
                if (!isset($existingGroups[$id])) {
                    $this->pdo->prepare(
                        'INSERT INTO address_groups (id, user_id, name, sort_order, created_at, updated_at, deleted_at)
                         VALUES (:id, :u, :n, :so, :ca, :ua, :da)
                         ON CONFLICT(user_id, id) DO UPDATE SET name = excluded.name, sort_order = excluded.sort_order, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at'
                    )->execute([
                        ':id' => $id,
                        ':u' => $userId,
                        ':n' => $name ?: 'Gruppo',
                        ':so' => $sortOrder,
                        ':ca' => $updatedAt,
                        ':ua' => $updatedAt,
                        ':da' => $deletedAt,
                    ]);
                } elseif (self::compareTimestamps($updatedAt, $existingGroups[$id]) > 0) {
                    $this->pdo->prepare(
                        'UPDATE address_groups SET name = :n, sort_order = :so, updated_at = :ua, deleted_at = :da WHERE id = :id AND user_id = :u'
                    )->execute([
                        ':n' => $name ?: 'Gruppo',
                        ':so' => $sortOrder,
                        ':ua' => $updatedAt,
                        ':da' => $deletedAt,
                        ':id' => $id,
                        ':u' => $userId,
                    ]);
                }
            }

            $existingContacts = [];
            $cQuery = $this->pdo->prepare('SELECT id, updated_at FROM address_contacts WHERE user_id = :u');
            $cQuery->execute([':u' => $userId]);
            foreach ($cQuery->fetchAll() as $row) {
                $existingContacts[(string) $row['id']] = (string) $row['updated_at'];
            }

            foreach ($incomingContacts as $item) {
                if (!is_array($item)) {
                    continue;
                }
                $id = self::validId((string) ($item['id'] ?? ''));
                $groupIdRaw = trim((string) ($item['group_id'] ?? ''));
                $groupId = $groupIdRaw !== '' ? self::validId($groupIdRaw) : '';
                $name = self::clip(trim((string) ($item['name'] ?? '')), 100);
                $birdeskId = self::clip(preg_replace('/\s+/', '', trim((string) ($item['birdesk_id'] ?? ''))) ?? '', 64);
                $deletedAt = self::normalizeTimestamp((string) ($item['deleted_at'] ?? ''), '');
                if ($deletedAt === '' && ($name === '' || $birdeskId === '')) {
                    continue;
                }
                $password = self::clip((string) ($item['password'] ?? ''), 256);
                $passwordEnc = $password === '' ? '' : $this->encryptSecret($password, $userId);
                $description = self::clip(trim((string) ($item['description'] ?? '')), 1000);
                $updatedAt = self::normalizeTimestamp((string) ($item['updated_at'] ?? ''), $now);

                if (!isset($existingContacts[$id])) {
                    $this->pdo->prepare(
                        'INSERT INTO address_contacts (id, user_id, group_id, name, birdesk_id, password_enc, description, created_at, updated_at, deleted_at)
                         VALUES (:id, :u, :g, :n, :bid, :penc, :desc, :ca, :ua, :da)
                         ON CONFLICT(user_id, id) DO UPDATE SET group_id = excluded.group_id, name = excluded.name, birdesk_id = excluded.birdesk_id, password_enc = excluded.password_enc, description = excluded.description, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at'
                    )->execute([
                        ':id' => $id,
                        ':u' => $userId,
                        ':g' => $groupId,
                        ':n' => $name ?: $birdeskId,
                        ':bid' => $birdeskId ?: '000000000',
                        ':penc' => $passwordEnc,
                        ':desc' => $description,
                        ':ca' => $updatedAt,
                        ':ua' => $updatedAt,
                        ':da' => $deletedAt,
                    ]);
                } elseif (self::compareTimestamps($updatedAt, $existingContacts[$id]) > 0) {
                    $this->pdo->prepare(
                        'UPDATE address_contacts SET group_id = :g, name = :n, birdesk_id = :bid, password_enc = :penc, description = :desc, updated_at = :ua, deleted_at = :da WHERE id = :id AND user_id = :u'
                    )->execute([
                        ':g' => $groupId,
                        ':n' => $name ?: $birdeskId,
                        ':bid' => $birdeskId ?: '000000000',
                        ':penc' => $passwordEnc,
                        ':desc' => $description,
                        ':ua' => $updatedAt,
                        ':da' => $deletedAt,
                        ':id' => $id,
                        ':u' => $userId,
                    ]);
                }
            }

            $this->pdo->commit();
        } catch (\Throwable $e) {
            if ($this->pdo->inTransaction()) {
                $this->pdo->rollBack();
            }
            throw $e;
        }
        return $this->getAddressBook($userId);
    }

    public function logNotification(string $userId, string $email, string $eventType, string $subject, string $status): void
    {
        $this->pdo->prepare(
            'INSERT INTO notification_events (id, user_id, recipient_email, event_type, subject, status, created_at)
             VALUES (:id, :u, :e, :t, :s, :st, :ca)'
        )->execute([
            ':id' => self::uuidV4(),
            ':u' => $userId,
            ':e' => $email,
            ':t' => $eventType,
            ':s' => self::clip($subject, 160),
            ':st' => $status,
            ':ca' => self::nowIso(),
        ]);
    }

    /** @return list<array<string,string>> */
    public function listNotifications(string $userId, int $limit = 10): array
    {
        $stmt = $this->pdo->prepare(
            'SELECT event_type, subject, status, created_at FROM notification_events WHERE user_id = :u ORDER BY created_at DESC LIMIT :lim'
        );
        $stmt->bindValue(':u', $userId, PDO::PARAM_STR);
        $stmt->bindValue(':lim', $limit, PDO::PARAM_INT);
        $stmt->execute();
        $out = [];
        foreach ($stmt->fetchAll() as $row) {
            $out[] = [
                'event_type' => (string) $row['event_type'],
                'subject' => (string) $row['subject'],
                'status' => (string) $row['status'],
                'created_at' => (string) $row['created_at'],
            ];
        }
        return $out;
    }

    private function pruneExpired(): void
    {
        $now = self::nowIso();
        $this->pdo->prepare('DELETE FROM sessions WHERE expires_at <= :now')->execute([':now' => $now]);
        $this->pdo->prepare('DELETE FROM api_tokens WHERE expires_at <= :now')->execute([':now' => $now]);
        $this->pdo->prepare('DELETE FROM oauth_states WHERE expires_at <= :now')->execute([':now' => $now]);
    }
}
