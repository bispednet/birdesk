<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

namespace Bisped\Downloads;

require_once __DIR__ . '/AccountsDb.php';

final class GoogleOAuth
{
    public function __construct(
        private readonly AccountsConfig $config,
        private readonly AccountsDb $db,
    ) {}

    public function buildAuthorizationUrl(string $lang, int $desktopPort = 0, string $desktopNonce = ''): string
    {
        if (!$this->config->googleEnabled()) {
            throw new AccountException('google_oauth_not_configured');
        }
        $state = $this->db->createOAuthState($lang, $desktopPort, $desktopNonce);
        $challenge = rtrim(strtr(base64_encode(hash('sha256', $state['code_verifier'], true)), '+/', '-_'), '=');
        $redirectUri = $this->config->publicOrigin . '/auth/google-callback.php';

        $params = [
            'client_id' => $this->config->googleClientId,
            'redirect_uri' => $redirectUri,
            'response_type' => 'code',
            'scope' => 'openid email profile',
            'state' => $state['raw_state'],
            'code_challenge' => $challenge,
            'code_challenge_method' => 'S256',
            'prompt' => 'select_account',
            'hl' => $lang === 'en' ? 'en' : 'it',
        ];
        return 'https://accounts.google.com/o/oauth2/v2/auth?' . http_build_query($params, '', '&', PHP_QUERY_RFC3986);
    }

    /** @return array{sub:string, email:string, name:string, state_row:array<string,mixed>} */
    public function exchangeCode(string $code, string $rawState): array
    {
        if (!$this->config->googleEnabled()) {
            throw new AccountException('google_oauth_not_configured');
        }
        if (!function_exists('curl_init')) {
            throw new AccountException('curl_extension_required');
        }
        $stateRow = $this->db->consumeOAuthState($rawState);
        if ($stateRow === null) {
            throw new AccountException('invalid_or_expired_oauth_state');
        }
        $redirectUri = $this->config->publicOrigin . '/auth/google-callback.php';
        $tokenResp = $this->postForm('https://oauth2.googleapis.com/token', [
            'code' => $code,
            'client_id' => $this->config->googleClientId,
            'client_secret' => $this->config->googleClientSecret,
            'redirect_uri' => $redirectUri,
            'grant_type' => 'authorization_code',
            'code_verifier' => (string) $stateRow['code_verifier'],
        ]);
        $accessToken = (string) ($tokenResp['access_token'] ?? '');
        if ($accessToken === '') {
            throw new AccountException('google_token_exchange_failed');
        }
        $userInfo = $this->getJson('https://openidconnect.googleapis.com/v1/userinfo', $accessToken);
        $sub = trim((string) ($userInfo['sub'] ?? ''));
        $email = trim((string) ($userInfo['email'] ?? ''));
        $verified = (bool) ($userInfo['email_verified'] ?? false);
        if ($sub === '' || $email === '' || !$verified) {
            throw new AccountException('google_verified_email_required');
        }
        $name = trim((string) ($userInfo['name'] ?? ''));
        return [
            'sub' => $sub,
            'email' => $email,
            'name' => $name,
            'state_row' => $stateRow,
        ];
    }

    /** @return array<string,mixed> */
    private function postForm(string $url, array $fields): array
    {
        $ch = curl_init($url);
        if ($ch === false) {
            throw new AccountException('curl_init_failed');
        }
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => http_build_query($fields, '', '&', PHP_QUERY_RFC3986),
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 15,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_HTTPHEADER => ['Content-Type: application/x-www-form-urlencoded'],
        ]);
        $body = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        if (!is_string($body) || $status < 200 || $status >= 300) {
            throw new AccountException('google_oauth_http_error');
        }
        $decoded = json_decode($body, true);
        if (!is_array($decoded)) {
            throw new AccountException('google_oauth_invalid_json');
        }
        return $decoded;
    }

    /** @return array<string,mixed> */
    private function getJson(string $url, string $bearer): array
    {
        $ch = curl_init($url);
        if ($ch === false) {
            throw new AccountException('curl_init_failed');
        }
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 15,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $bearer],
        ]);
        $body = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        if (!is_string($body) || $status < 200 || $status >= 300) {
            throw new AccountException('google_userinfo_http_error');
        }
        $decoded = json_decode($body, true);
        if (!is_array($decoded)) {
            throw new AccountException('google_userinfo_invalid_json');
        }
        return $decoded;
    }
}
