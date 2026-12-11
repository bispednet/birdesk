<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

require_once __DIR__ . '/bootstrap.php';
require_once \Bisped\Downloads\Http::appDir() . '/src/GoogleOAuth.php';
require_once \Bisped\Downloads\Http::appDir() . '/src/Mailer.php';

use Bisped\Downloads\AccountException;
use Bisped\Downloads\AccountsConfig;
use Bisped\Downloads\AccountsDb;
use Bisped\Downloads\GoogleOAuth;
use Bisped\Downloads\Http;
use Bisped\Downloads\Mailer;

Http::portalHeaders();
if (Http::handleTheme('login.php')) { return; }
if (Http::handleConsent('login.php')) { return; }

$lang = Http::language();
$english = $lang === 'en';
$theme = Http::theme();
$t = static fn(string $it, string $en): string => $english ? $en : $it;
$e = static fn(string $text): string => Http::escape($text);

$desktopPortRaw = (string) ($_REQUEST['desktop_port'] ?? '');
$desktopNonceRaw = (string) ($_REQUEST['desktop_nonce'] ?? '');
$desktopPort = ctype_digit($desktopPortRaw) ? (int) $desktopPortRaw : 0;
if ($desktopPort < 1024 || $desktopPort > 65535) {
    $desktopPort = 0;
}
$desktopNonce = preg_match('/^[A-Za-z0-9_-]{8,128}$/', $desktopNonceRaw) === 1 ? $desktopNonceRaw : '';
if ($desktopPort === 0 || $desktopNonce === '') {
    $desktopPort = 0;
    $desktopNonce = '';
}

$mode = ($_REQUEST['mode'] ?? 'login') === 'register' ? 'register' : 'login';
$errorMsg = '';

try {
    $config = AccountsConfig::load();
    $db = new AccountsDb($config);
} catch (Throwable $err) {
    Http::error(503, $err);
    return;
}

$existingSession = Http::currentSessionUser();
if ($existingSession !== null && ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET' && ($_GET['provider'] ?? '') === '') {
    if ($desktopPort > 0) {
        $tok = $db->createApiToken((string) $existingSession['user']['id'], 'Birdesk Technician');
        $cb = 'http://127.0.0.1:' . $desktopPort . '/callback?' . http_build_query([
            'token' => $tok['raw_token'],
            'nonce' => $desktopNonce,
            'email' => (string) $existingSession['user']['email'],
        ], '', '&', PHP_QUERY_RFC3986);
        header('Location: ' . $cb, true, 303);
        return;
    }
    header('Location: account.php?lang=' . $lang, true, 303);
    return;
}

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET' && ($_GET['provider'] ?? '') === 'google') {
    if ($config->googleEnabled()) {
        $oauth = new GoogleOAuth($config, $db);
        header('Location: ' . $oauth->buildAuthorizationUrl($lang, $desktopPort, $desktopNonce), true, 302);
        return;
    }
    $errorMsg = $t(
        'Accesso Google non ancora configurato su questo server: utilizza email e password.',
        'Google Sign-In is not configured on this server yet: please use email and password.'
    );
}

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST') {
    $email = (string) ($_POST['email'] ?? '');
    $password = (string) ($_POST['password'] ?? '');
    $displayName = (string) ($_POST['display_name'] ?? '');
    $mailer = new Mailer($config, $db);
    try {
        if ($mode === 'register') {
            $user = $db->registerEmailUser($email, $password, $displayName);
            $mailer->notifyUser($user, 'welcome', $lang);
        } else {
            $user = $db->authenticateEmailUser($email, $password);
            $mailer->notifyUser($user, 'login', $lang);
        }
        $session = $db->createWebSession((string) $user['id']);
        Http::setSessionCookie($session['raw_token']);
        if ($desktopPort > 0) {
            $tok = $db->createApiToken((string) $user['id'], 'Birdesk Technician');
            $cb = 'http://127.0.0.1:' . $desktopPort . '/callback?' . http_build_query([
                'token' => $tok['raw_token'],
                'nonce' => $desktopNonce,
                'email' => (string) $user['email'],
            ], '', '&', PHP_QUERY_RFC3986);
            header('Location: ' . $cb, true, 303);
            return;
        }
        header('Location: account.php?lang=' . $lang, true, 303);
        return;
    } catch (AccountException $e) {
        $errorMsg = match ($e->getMessage()) {
            'email_already_registered' => $t('Questa email è già registrata.', 'This email is already registered.'),
            'invalid_email' => $t('Inserisci un indirizzo email valido.', 'Please enter a valid email address.'),
            'invalid_password_length' => $t('La password deve avere almeno 8 caratteri.', 'Password must be at least 8 characters long.'),
            'invalid_credentials' => $t('Email o password non corretti.', 'Invalid email or password.'),
            default => $t('Accesso non riuscito.', 'Sign-in failed.'),
        };
    }
}

$selfQuery = '?lang=' . $lang
    . ($desktopPort > 0 ? '&desktop_port=' . $desktopPort . '&desktop_nonce=' . rawurlencode($desktopNonce) : '');
$googleHref = 'login.php?provider=google&lang=' . $lang
    . ($desktopPort > 0 ? '&desktop_port=' . $desktopPort . '&desktop_nonce=' . rawurlencode($desktopNonce) : '');
$pageTitle = $t('BIRDESK · Accedi al tuo account', 'BIRDESK · Sign in');
?>
<!doctype html>
<html lang="<?= $lang ?>"<?= $theme !== 'system' ? ' data-theme="' . $e($theme) . '"' : '' ?>>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title><?= $e($pageTitle) ?></title>
  <meta name="theme-color" content="#d71124">
  <link rel="icon" href="assets/birdesk-icon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="assets/styles.css?v=<?= (int) filemtime(__DIR__ . '/assets/styles.css') ?>">
  <link rel="stylesheet" href="assets/product.css?v=<?= (int) filemtime(__DIR__ . '/assets/product.css') ?>">
  <link rel="stylesheet" href="assets/portal.css?v=<?= (int) filemtime(__DIR__ . '/assets/portal.css') ?>">
</head>
<body>
  <main class="shell">
    <?= Http::renderTopbar('login.php', $lang, [
        ['href' => './?lang=' . $lang . '#come-funziona', 'label' => $t('Come funziona', 'How it works')],
        ['href' => './?lang=' . $lang . '#prodotto', 'label' => $t('Il prodotto', 'The suite')],
        ['href' => './?lang=' . $lang . '#downloads', 'label' => 'Download', 'class' => 'nav-download'],
    ]) ?>

    <section class="auth-wrap" aria-labelledby="auth-title">
      <div class="card auth-card">
        <p class="eyebrow">BIRDESK ACCOUNT</p>
        <h1 id="auth-title" class="portal-h1">
          <?= $mode === 'register'
              ? $t('Crea il tuo account', 'Create your account')
              : $t('Accedi a Birdesk', 'Sign in to Birdesk') ?>
        </h1>
        <p class="portal-sub">
          <?= $desktopPort > 0
              ? $t('Accedi per collegare e sincronizzare la rubrica su Birdesk Technician.', 'Sign in to link and sync your address book with Birdesk Technician.')
              : $t('Gestisci la rubrica centralizzata dei tuoi PC e le notifiche email.', 'Manage your centralized device address book and email notifications.') ?>
        </p>

        <div class="auth-tabs" role="tablist">
          <a class="<?= $mode === 'login' ? 'is-active' : '' ?>" href="login.php<?= $e($selfQuery . '&mode=login') ?>"><?= $t('Accedi', 'Sign in') ?></a>
          <a class="<?= $mode === 'register' ? 'is-active' : '' ?>" href="login.php<?= $e($selfQuery . '&mode=register') ?>"><?= $t('Registrati', 'Create account') ?></a>
        </div>

        <?php if ($errorMsg !== ''): ?>
          <div class="alert" role="alert"><?= $e($errorMsg) ?></div>
        <?php endif; ?>

        <a class="btn-google<?= $config->googleEnabled() ? '' : ' is-disabled' ?>" href="<?= $e($googleHref) ?>">
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.24 1.26-.96 2.33-2.04 3.04l3.3 2.56c1.92-1.77 3.04-4.38 3.04-7.48 0-.72-.06-1.42-.18-2.08H12z"/>
            <path fill="#34A853" d="M12 22c2.7 0 4.96-.9 6.62-2.44l-3.3-2.56c-.9.6-2.05.96-3.32.96-2.55 0-4.72-1.72-5.49-4.04l-3.4 2.62C4.76 19.81 8.11 22 12 22z"/>
            <path fill="#4A90E2" d="M6.51 13.92A5.98 5.98 0 0 1 6.2 12c0-.67.12-1.31.31-1.92L3.11 7.46A9.97 9.97 0 0 0 2 12c0 1.61.39 3.14 1.11 4.54l3.4-2.62z"/>
            <path fill="#FBBC05" d="M12 6.04c1.47 0 2.79.5 3.83 1.5l2.87-2.87C16.95 3.04 14.7 2 12 2 8.11 2 4.76 4.19 3.11 7.46l3.4 2.62c.77-2.32 2.94-4.04 5.49-4.04z"/>
          </svg>
          <span><?= $t('Continua con Google', 'Continue with Google') ?></span>
        </a>

        <div class="auth-divider"><?= $t('oppure con email', 'or with email') ?></div>

        <form method="post" action="login.php<?= $e($selfQuery . '&mode=' . $mode) ?>">
          <?php if ($mode === 'register'): ?>
            <div class="field">
              <label for="f-name"><?= $t('Nome o ragione sociale', 'Name') ?></label>
              <input id="f-name" name="display_name" type="text" maxlength="80" autocomplete="name" value="<?= $e((string) ($_POST['display_name'] ?? '')) ?>">
            </div>
          <?php endif; ?>
          <div class="field">
            <label for="f-email">Email</label>
            <input id="f-email" name="email" type="email" required maxlength="190" autocomplete="email" value="<?= $e((string) ($_POST['email'] ?? '')) ?>">
          </div>
          <div class="field">
            <label for="f-pw">Password</label>
            <input id="f-pw" name="password" type="password" required minlength="8" maxlength="128" autocomplete="<?= $mode === 'register' ? 'new-password' : 'current-password' ?>">
          </div>
          <button class="button btn-full" type="submit">
            <?= $mode === 'register' ? $t('Crea account', 'Create account') : $t('Accedi', 'Sign in') ?>
          </button>
        </form>
      </div>
    </section>

    <footer class="site-footer">
      <div class="footer-legal">
        <span>&copy; 2026 bisp&amp;d s.r.l. · REA LI-138175 · PEC bisped@pec.it</span>
        <span><a href="./?lang=<?= $lang ?>">Home</a> · <a href="privacy.php?lang=<?= $lang ?>">Privacy</a> · <a href="cookie-policy.php?lang=<?= $lang ?>">Cookie</a></span>
      </div>
    </footer>
  </main>

  <?= Http::renderCookieBanner('login.php', $lang) ?>
</body>
</html>
