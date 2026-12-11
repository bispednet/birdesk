<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

namespace Bisped\Downloads;

require_once __DIR__ . '/Http.php';
require_once __DIR__ . '/AccountsDb.php';
require_once __DIR__ . '/Mailer.php';

final class ApiAuth
{
    /** @return array<string,mixed> */
    public static function readJsonBody(): array
    {
        $raw = file_get_contents('php://input');
        if (!is_string($raw) || trim($raw) === '') {
            return [];
        }
        if (strlen($raw) > 2097152) {
            throw new AccountException('payload_too_large');
        }
        $decoded = json_decode($raw, true);
        if (!is_array($decoded)) {
            throw new AccountException('invalid_json_body');
        }
        return $decoded;
    }

    public static function bearerToken(): string
    {
        $auth = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
        if (!is_string($auth) || !preg_match('/^Bearer\s+([A-Za-z0-9._-]+)$/i', trim($auth), $m)) {
            return '';
        }
        return $m[1];
    }

    /**
     * Authenticates either via Bearer API token OR web session cookie.
     * Mutating web-session calls MUST supply valid X-CSRF-Token header.
     * @return array{db:AccountsDb, config:AccountsConfig, user:array<string,mixed>, mode:string, bearer:string, session_raw:string}
     */
    public static function requireUser(bool $requireCsrfForSession = false): array
    {
        $config = AccountsConfig::load();
        $db = new AccountsDb($config);
        $bearer = self::bearerToken();
        if ($bearer !== '') {
            $user = $db->validateApiToken($bearer);
            if ($user !== null) {
                return [
                    'db' => $db,
                    'config' => $config,
                    'user' => $user,
                    'mode' => 'bearer',
                    'bearer' => $bearer,
                    'session_raw' => '',
                ];
            }
        }
        $sessionRaw = is_string($_COOKIE['birdesk_session'] ?? null) ? $_COOKIE['birdesk_session'] : '';
        if ($sessionRaw !== '') {
            $validated = $db->validateWebSession($sessionRaw);
            if ($validated !== null) {
                if ($requireCsrfForSession) {
                    $csrfHeader = (string) ($_SERVER['HTTP_X_CSRF_TOKEN'] ?? '');
                    if ($csrfHeader === '' || !hash_equals($validated['csrf_token'], $csrfHeader)) {
                        throw new AccountException('csrf_invalid');
                    }
                }
                return [
                    'db' => $db,
                    'config' => $config,
                    'user' => $validated['user'],
                    'mode' => 'session',
                    'bearer' => '',
                    'session_raw' => $sessionRaw,
                ];
            }
        }
        throw new AccountException('unauthorized');
    }

    public static function json(int $status, array $payload): void
    {
        Http::apiHeaders();
        http_response_code($status);
        echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
    }

    public static function errorStatus(string $code): int
    {
        return match ($code) {
            'unauthorized' => 401,
            'csrf_invalid' => 403,
            'invalid_credentials', 'current_password_invalid' => 401,
            'email_already_registered' => 409,
            'user_not_found' => 404,
            'method_not_allowed' => 405,
            default => 400,
        };
    }
}
