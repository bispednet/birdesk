<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

require_once dirname(__DIR__) . '/bootstrap.php';
require_once \Bisped\Downloads\Http::appDir() . '/src/GoogleOAuth.php';
require_once \Bisped\Downloads\Http::appDir() . '/src/Mailer.php';

use Bisped\Downloads\AccountsConfig;
use Bisped\Downloads\AccountsDb;
use Bisped\Downloads\GoogleOAuth;
use Bisped\Downloads\Http;
use Bisped\Downloads\Mailer;

Http::portalHeaders();

$code = (string) ($_GET['code'] ?? '');
$state = (string) ($_GET['state'] ?? '');
$oauthError = (string) ($_GET['error'] ?? '');

if ($oauthError !== '' || $code === '' || $state === '') {
    header('Location: ../login.php?lang=it', true, 303);
    return;
}

try {
    $config = AccountsConfig::load();
    $db = new AccountsDb($config);
    $oauth = new GoogleOAuth($config, $db);
    $result = $oauth->exchangeCode($code, $state);
    $stateRow = $result['state_row'];
    $lang = (($stateRow['lang'] ?? 'it') === 'en') ? 'en' : 'it';

    $upserted = $db->upsertGoogleUser($result['sub'], $result['email'], $result['name']);
    $user = $upserted['user'];
    $mailer = new Mailer($config, $db);
    $mailer->notifyUser($user, $upserted['created'] ? 'welcome' : 'login', $lang);

    $session = $db->createWebSession((string) $user['id']);
    Http::setSessionCookie($session['raw_token']);

    $desktopPort = (int) ($stateRow['desktop_port'] ?? 0);
    $desktopNonce = (string) ($stateRow['desktop_nonce'] ?? '');
    if ($desktopPort >= 1024 && $desktopPort <= 65535 && $desktopNonce !== '') {
        $tok = $db->createApiToken((string) $user['id'], 'Birdesk Technician');
        $cb = 'http://127.0.0.1:' . $desktopPort . '/callback?' . http_build_query([
            'token' => $tok['raw_token'],
            'nonce' => $desktopNonce,
            'email' => (string) $user['email'],
        ], '', '&', PHP_QUERY_RFC3986);
        header('Location: ' . $cb, true, 303);
        return;
    }

    header('Location: ../account.php?lang=' . $lang, true, 303);
} catch (Throwable $e) {
    error_log('BISPED google-callback: ' . $e->getMessage());
    header('Location: ../login.php?lang=it', true, 303);
}
