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
$pageParams = $mode === 'register' ? ['mode' => 'register'] : [];
if ($desktopPort > 0) {
    $pageParams += ['desktop_port' => $desktopPort, 'desktop_nonce' => $desktopNonce];
}
$pageHref = 'login.php' . ($pageParams ? '?' . http_build_query($pageParams, '', '&', PHP_QUERY_RFC3986) : '');
if (Http::handleTheme($pageHref)) { return; }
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
        'Google non è disponibile. Accedi con email e password.',
        'Google sign-in is unavailable. Use your email and password.'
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
    } catch (AccountException $err) {
        $errorMsg = match ($err->getMessage()) {
            'email_already_registered' => $t('Email già registrata. Scegli «Accedi».', 'Email already registered. Choose “Sign in”.'),
            'invalid_email' => $t('Inserisci un indirizzo email valido.', 'Enter a valid email address.'),
            'invalid_password_length' => $t('Controlla la lunghezza della password. Usa almeno 8 caratteri.', 'Check the password length. Use at least 8 characters.'),
            'invalid_credentials' => $t('Email o password non corretti.', 'Invalid email or password.'),
            default => $t('Operazione non riuscita. Riprova.', 'Something went wrong. Try again.'),
        };
    }
}

$selfQuery = '?lang=' . $lang
    . ($desktopPort > 0 ? '&desktop_port=' . $desktopPort . '&desktop_nonce=' . rawurlencode($desktopNonce) : '');
$googleHref = 'login.php?provider=google&lang=' . $lang
    . ($desktopPort > 0 ? '&desktop_port=' . $desktopPort . '&desktop_nonce=' . rawurlencode($desktopNonce) : '');
$heading = $mode === 'register' ? $t('Crea un account Birdesk', 'Create a Birdesk account') : $t('Accedi a Birdesk', 'Sign in to Birdesk');
?>
<!doctype html>
<html lang="<?= $lang ?>"<?= $theme !== 'system' ? ' data-theme="' . $e($theme) . '"' : '' ?>>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title><?= $e($heading) ?></title>
  <meta name="theme-color" content="#d71124">
  <link rel="icon" href="assets/birdesk-icon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="assets/styles.css?v=<?= (int) filemtime(__DIR__ . '/assets/styles.css') ?>">
  <link rel="stylesheet" href="assets/product.css?v=<?= (int) filemtime(__DIR__ . '/assets/product.css') ?>">
  <link rel="stylesheet" href="assets/portal.css?v=<?= (int) filemtime(__DIR__ . '/assets/portal.css') ?>">
</head>
<body>
  <main class="shell">
    <?= Http::renderTopbar($pageHref, $lang, [
        ['href' => './?lang=' . $lang . '#come-funziona', 'label' => $t('Come funziona', 'How it works')],
        ['href' => './?lang=' . $lang . '#downloads', 'label' => $t('Download', 'Downloads'), 'class' => 'nav-download'],
    ]) ?>

    <section class="auth-wrap" aria-labelledby="auth-title">
      <div class="card auth-card">
        <h1 id="auth-title" class="portal-h1"><?= $e($heading) ?></h1>
        <p class="portal-sub">
          <?= $desktopPort > 0
              ? $t('Collega questo PC alla rubrica di Birdesk Technician.', 'Link this PC to your Birdesk Technician address book.')
              : $t('Gestisci la rubrica di Birdesk Technician.', 'Manage your Birdesk Technician address book.') ?>
        </p>

        <?php if ($errorMsg !== ''): ?>
          <div class="alert" role="alert"><?= $e($errorMsg) ?></div>
        <?php endif; ?>

        <?php if ($config->googleEnabled()): ?>
        <a class="btn-google" href="<?= $e($googleHref) ?>">
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.24 1.26-.96 2.33-2.04 3.04l3.3 2.56c1.92-1.77 3.04-4.38 3.04-7.48 0-.72-.06-1.42-.18-2.08H12z"/>
            <path fill="#34A853" d="M12 22c2.7 0 4.96-.9 6.62-2.44l-3.3-2.56c-.9.6-2.05.96-3.32.96-2.55 0-4.72-1.72-5.49-4.04l-3.4 2.62C4.76 19.81 8.11 22 12 22z"/>
            <path fill="#4A90E2" d="M6.51 13.92A5.98 5.98 0 0 1 6.2 12c0-.67.12-1.31.31-1.92L3.11 7.46A9.97 9.97 0 0 0 2 12c0 1.61.39 3.14 1.11 4.54l3.4-2.62z"/>
            <path fill="#FBBC05" d="M12 6.04c1.47 0 2.79.5 3.83 1.5l2.87-2.87C16.95 3.04 14.7 2 12 2 8.11 2 4.76 4.19 3.11 7.46l3.4 2.62c.77-2.32 2.94-4.04 5.49-4.04z"/>
          </svg>
          <span><?= $t('Continua con Google', 'Continue with Google') ?></span>
        </a>

        <div class="auth-divider"><?= $t('oppure', 'or') ?></div>
        <?php endif; ?>

        <form method="post" action="login.php<?= $e($selfQuery . '&mode=' . $mode) ?>">
          <?php if ($mode === 'register'): ?>
            <div class="field">
              <label for="f-name"><?= $t('Nome o azienda (facoltativo)', 'Name or company (optional)') ?></label>
              <input id="f-name" name="display_name" type="text" maxlength="80" autocomplete="name" value="<?= $e((string) ($_POST['display_name'] ?? '')) ?>">
            </div>
          <?php endif; ?>
          <div class="field">
            <label for="f-email">Email</label>
            <input id="f-email" name="email" type="email" required maxlength="190" autocomplete="email" value="<?= $e((string) ($_POST['email'] ?? '')) ?>">
          </div>
          <div class="field">
            <label for="f-pw"><?= $mode === 'register' ? $t('Password (almeno 8 caratteri)', 'Password (at least 8 characters)') : 'Password' ?></label>
            <input id="f-pw" name="password" type="password" required minlength="8" maxlength="128" autocomplete="<?= $mode === 'register' ? 'new-password' : 'current-password' ?>">
          </div>
          <button class="button btn-full" type="submit">
            <?= $mode === 'register' ? $t('Crea account', 'Create account') : $t('Accedi', 'Sign in') ?>
          </button>
        </form>
        <p class="auth-switch">
          <?php if ($mode === 'register'): ?>
            <?= $t('Hai già un account?', 'Already have an account?') ?>
            <a href="login.php<?= $e($selfQuery . '&mode=login') ?>"><?= $t('Accedi', 'Sign in') ?></a>
          <?php else: ?>
            <?= $t('Non hai un account?', 'New to Birdesk?') ?>
            <a href="login.php<?= $e($selfQuery . '&mode=register') ?>"><?= $t('Registrati', 'Create an account') ?></a>
          <?php endif; ?>
        </p>
      </div>
    </section>

    <footer class="site-footer">
      <div class="footer-legal">
        <span>&copy; 2026 BISP&amp;D S.r.l. · <?= Http::companyRegistration($lang) ?> · PEC bisped@pec.it</span>
        <span><a href="./?lang=<?= $lang ?>">Home</a> · <a href="terms.php?lang=<?= $lang ?>"><?= $t('Termini', 'Terms') ?></a> · <a href="privacy.php?lang=<?= $lang ?>">Privacy</a> · <a href="cookie-policy.php?lang=<?= $lang ?>"><?= $t('Cookie', 'Cookies') ?></a></span>
      </div>
    </footer>
  </main>

</body>
</html>
