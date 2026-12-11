<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

require_once dirname(__DIR__) . '/bootstrap.php';
require_once \Bisped\Downloads\Http::appDir() . '/src/ApiAuth.php';

use Bisped\Downloads\AccountException;
use Bisped\Downloads\AccountsConfig;
use Bisped\Downloads\AccountsDb;
use Bisped\Downloads\ApiAuth;
use Bisped\Downloads\Http;
use Bisped\Downloads\Mailer;

Http::apiHeaders();
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$action = is_string($_GET['action'] ?? null) ? trim($_GET['action']) : '';

try {
    if ($method === 'GET' && ($action === '' || $action === 'me')) {
        $ctx = ApiAuth::requireUser(false);
        $db = $ctx['db'];
        $user = $ctx['user'];
        $uid = (string) $user['id'];
        ApiAuth::json(200, [
            'ok' => true,
            'user' => $db->publicUser($user),
            'tokens' => $db->listApiTokens($uid),
            'notifications' => $db->listNotifications($uid, 10),
            'google_enabled' => $ctx['config']->googleEnabled(),
        ]);
        return;
    }

    if ($method !== 'POST') {
        header('Allow: GET, POST');
        ApiAuth::json(405, ['ok' => false, 'error' => 'method_not_allowed']);
        return;
    }

    $body = ApiAuth::readJsonBody();
    $lang = (($body['lang'] ?? $_GET['lang'] ?? 'it') === 'en') ? 'en' : 'it';

    if ($action === 'register') {
        $config = AccountsConfig::load();
        $db = new AccountsDb($config);
        $email = (string) ($body['email'] ?? '');
        $password = (string) ($body['password'] ?? '');
        $displayName = (string) ($body['display_name'] ?? '');
        $deviceLabel = (string) ($body['device_label'] ?? 'Birdesk Technician');
        $user = $db->registerEmailUser($email, $password, $displayName);
        $token = $db->createApiToken((string) $user['id'], $deviceLabel);
        (new Mailer($config, $db))->notifyUser($user, 'welcome', $lang);
        ApiAuth::json(201, [
            'ok' => true,
            'user' => $db->publicUser($user),
            'token' => $token['raw_token'],
            'expires_at' => $token['expires_at'],
        ]);
        return;
    }

    if ($action === 'login') {
        $config = AccountsConfig::load();
        $db = new AccountsDb($config);
        $email = (string) ($body['email'] ?? '');
        $password = (string) ($body['password'] ?? '');
        $deviceLabel = (string) ($body['device_label'] ?? 'Birdesk Technician');
        $user = $db->authenticateEmailUser($email, $password);
        $token = $db->createApiToken((string) $user['id'], $deviceLabel);
        (new Mailer($config, $db))->notifyUser($user, 'login', $lang);
        ApiAuth::json(200, [
            'ok' => true,
            'user' => $db->publicUser($user),
            'token' => $token['raw_token'],
            'expires_at' => $token['expires_at'],
        ]);
        return;
    }

    $ctx = ApiAuth::requireUser(true);
    $db = $ctx['db'];
    $user = $ctx['user'];
    $uid = (string) $user['id'];

    if ($action === 'update_profile') {
        $displayName = array_key_exists('display_name', $body)
            ? (string) $body['display_name']
            : (string) $user['display_name'];
        $emailNotifications = array_key_exists('email_notifications', $body)
            ? (bool) $body['email_notifications']
            : ((int) $user['email_notifications']) === 1;
        $notifyLogin = array_key_exists('notify_login', $body)
            ? (bool) $body['notify_login']
            : ((int) $user['notify_login']) === 1;
        $notifyAddressbook = array_key_exists('notify_addressbook', $body)
            ? (bool) $body['notify_addressbook']
            : ((int) $user['notify_addressbook']) === 1;
        $updated = $db->updateProfile($uid, $displayName, $emailNotifications, $notifyLogin, $notifyAddressbook);
        ApiAuth::json(200, ['ok' => true, 'user' => $db->publicUser($updated)]);
        return;
    }

    if ($action === 'change_password') {
        $current = (string) ($body['current_password'] ?? '');
        $next = (string) ($body['new_password'] ?? '');
        $db->changePassword($uid, $current, $next);
        ApiAuth::json(200, ['ok' => true]);
        return;
    }

    if ($action === 'revoke_token') {
        $tokenId = (string) ($body['token_id'] ?? '');
        $revoked = $db->revokeApiTokenByPrefix($uid, $tokenId);
        ApiAuth::json(200, ['ok' => $revoked, 'tokens' => $db->listApiTokens($uid)]);
        return;
    }

    if ($action === 'logout') {
        if ($ctx['bearer'] !== '') {
            $db->revokeApiTokenRaw($ctx['bearer']);
        }
        if ($ctx['session_raw'] !== '') {
            $db->deleteWebSession($ctx['session_raw']);
            Http::setSessionCookie('', true);
        }
        ApiAuth::json(200, ['ok' => true]);
        return;
    }

    if ($action === 'delete_account') {
        $confirmEmail = strtolower(trim((string) ($body['confirm_email'] ?? '')));
        if ($confirmEmail !== strtolower((string) $user['email'])) {
            throw new AccountException('confirm_email_mismatch');
        }
        $existingHash = (string) ($user['password_hash'] ?? '');
        if ($existingHash !== '') {
            $pwd = (string) ($body['password'] ?? '');
            if (!password_verify($pwd, $existingHash)) {
                throw new AccountException('invalid_credentials');
            }
        }
        $db->deleteUser($uid);
        if ($ctx['session_raw'] !== '') {
            Http::setSessionCookie('', true);
        }
        ApiAuth::json(200, ['ok' => true]);
        return;
    }

    ApiAuth::json(400, ['ok' => false, 'error' => 'unknown_action']);
} catch (AccountException $e) {
    ApiAuth::json(ApiAuth::errorStatus($e->getMessage()), ['ok' => false, 'error' => $e->getMessage()]);
} catch (Throwable $e) {
    error_log('BISPED api/account: ' . $e->getMessage());
    ApiAuth::json(500, ['ok' => false, 'error' => 'server_error']);
}
