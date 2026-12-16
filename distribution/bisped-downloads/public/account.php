<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

require_once __DIR__ . '/bootstrap.php';

use Bisped\Downloads\Http;

Http::portalHeaders();
if (Http::handleTheme('account.php')) { return; }

$lang = Http::language();
$english = $lang === 'en';
$theme = Http::theme();
$t = static fn(string $it, string $en): string => $english ? $en : $it;
$e = static fn(string $text): string => Http::escape($text);

$session = Http::currentSessionUser();
if ($session === null) {
    header('Location: login.php?lang=' . $lang, true, 303);
    return;
}
$user = $session['user'];
$csrf = $session['csrf_token'];
$pageTitle = $t('Account Birdesk', 'Birdesk account');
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
  <script src="assets/portal.js?v=<?= (int) filemtime(__DIR__ . '/assets/portal.js') ?>" defer></script>
</head>
<body>
  <main class="shell" id="portal-app" data-lang="<?= $lang ?>" data-csrf="<?= $e($csrf) ?>">
    <?= Http::renderTopbar('account.php', $lang, [
        ['href' => './?lang=' . $lang . '#come-funziona', 'label' => $t('Come funziona', 'How it works')],
        ['href' => './?lang=' . $lang . '#downloads', 'label' => $t('Download', 'Downloads'), 'class' => 'nav-download'],
    ]) ?>

    <section class="portal-head">
      <div>
        <h1 class="portal-h1"><?= $e($pageTitle) ?></h1>
        <div class="portal-identity">
          <span class="acc-dot" aria-hidden="true"></span>
          <span><?= $e((string) $user['email']) ?></span>
        </div>
      </div>
      <div class="portal-actions">
        <button id="portal-logout" type="button" class="icon-btn"><?= $t('Esci', 'Sign out') ?></button>
      </div>
    </section>

    <div id="portal-notice" class="alert" role="status" hidden></div>

    <div class="portal-tabs" role="tablist" aria-label="<?= $e($pageTitle) ?>">
      <button type="button" class="portal-tab" role="tab" id="tab-rubrica" aria-controls="panel-rubrica" aria-selected="true" data-tab="rubrica"><?= $t('Rubrica', 'Address book') ?></button>
      <button type="button" class="portal-tab" role="tab" id="tab-profile" aria-controls="panel-profile" aria-selected="false" tabindex="-1" data-tab="profile"><?= $t('Profilo', 'Profile') ?></button>
      <button type="button" class="portal-tab" role="tab" id="tab-danger" aria-controls="panel-danger" aria-selected="false" tabindex="-1" data-tab="danger"><?= $t('Elimina account', 'Delete account') ?></button>
    </div>

    <section id="panel-rubrica" class="portal-panel" role="tabpanel" aria-labelledby="tab-rubrica">
      <div class="ab-shell">
        <aside class="ab-left">
          <div class="ab-toolbar">
            <label class="sr-only" for="ab-search"><?= $t('Cerca nella rubrica', 'Search address book') ?></label>
            <input id="ab-search" type="search" placeholder="<?= $t('Nome o ID Birdesk', 'Name or Birdesk ID') ?>">
            <button id="ab-add-group" type="button" class="icon-btn"><?= $t('Nuovo gruppo', 'New group') ?></button>
            <button id="ab-add-contact" type="button" class="icon-btn"><?= $t('Nuovo contatto', 'New contact') ?></button>
          </div>
          <div id="ab-tree" class="ab-tree"></div>
        </aside>
        <div id="ab-right" class="ab-right"></div>
      </div>
    </section>

    <section id="panel-profile" class="portal-panel" role="tabpanel" aria-labelledby="tab-profile" hidden>
      <div class="profile-grid">
        <article class="card">
          <h2 class="portal-card-h2"><?= $t('Profilo e notifiche', 'Profile and notifications') ?></h2>
          <form id="profile-form">
            <div class="field">
              <label for="prof-display-name"><?= $t('Nome visualizzato', 'Display name') ?></label>
              <input id="prof-display-name" type="text" maxlength="80">
            </div>
            <label class="check-row">
              <input id="prof-email-notifications" type="checkbox">
              <span><?= $t('Ricevi notifiche via email', 'Receive email notifications') ?></span>
            </label>
            <label class="check-row">
              <input id="prof-notify-login" type="checkbox">
              <span><?= $t('Avvisami a ogni nuovo accesso', 'Notify me of each new sign-in') ?></span>
            </label>
            <button class="button" type="submit"><?= $t('Salva preferenze', 'Save preferences') ?></button>
          </form>
        </article>

        <article class="card">
          <h2 class="portal-card-h2"><?= $t('Password dell’account', 'Account password') ?></h2>
          <form id="password-form">
            <div class="field" id="group-current-password">
              <label for="prof-current-pw"><?= $t('Password attuale', 'Current password') ?></label>
              <input id="prof-current-pw" type="password" autocomplete="current-password">
            </div>
            <div class="field">
              <label for="prof-new-pw"><?= $t('Nuova password (almeno 8 caratteri)', 'New password (at least 8 characters)') ?></label>
              <input id="prof-new-pw" type="password" required minlength="8" maxlength="128" autocomplete="new-password">
            </div>
            <button class="button button-secondary" type="submit"><?= $t('Aggiorna password', 'Update password') ?></button>
          </form>

          <h3 class="portal-card-h3"><?= $t('PC collegati a Birdesk Technician', 'PCs linked to Birdesk Technician') ?></h3>
          <table class="data-table">
            <thead><tr><th><?= $t('Dispositivo', 'Device') ?></th><th><?= $t('Ultimo uso', 'Last used') ?></th><th></th></tr></thead>
            <tbody id="tokens-tbody"></tbody>
          </table>
        </article>
      </div>
    </section>

    <section id="panel-danger" class="portal-panel" role="tabpanel" aria-labelledby="tab-danger" hidden>
      <article class="card danger-card">
        <h2 class="danger-h2"><?= $t('Elimina account e rubrica', 'Delete account and address book') ?></h2>
        <p class="danger-sub"><?= $t('Perderai definitivamente l’account, i gruppi e i contatti sincronizzati. I PC con Birdesk Technician perderanno l’accesso alla rubrica.', 'Your account, groups and synced contacts will be permanently deleted. Linked PCs will lose access to the address book.') ?></p>
        <form id="delete-account-form">
          <div class="field">
            <label for="del-confirm-email"><?= $t('Per confermare, digita', 'To confirm, type') ?> <code><?= $e((string) $user['email']) ?></code></label>
            <input id="del-confirm-email" type="email" required autocomplete="off">
          </div>
          <div class="field"<?= ((string) ($user['password_hash'] ?? '')) === '' ? ' hidden' : '' ?>>
            <label for="del-password"><?= $t('Password attuale', 'Current password') ?></label>
            <input id="del-password" type="password" autocomplete="current-password">
          </div>
          <button type="submit" class="btn-danger-solid"><?= $t('Elimina definitivamente', 'Delete permanently') ?></button>
        </form>
      </article>
    </section>

    <footer class="site-footer portal-footer">
      <div class="footer-legal">
        <span>&copy; 2026 BISP&amp;D S.r.l. · <?= Http::companyRegistration($lang) ?> · PEC bisped@pec.it</span>
        <span><a href="./?lang=<?= $lang ?>">Home</a> · <a href="terms.php?lang=<?= $lang ?>"><?= $t('Termini', 'Terms') ?></a> · <a href="privacy.php?lang=<?= $lang ?>">Privacy</a> · <a href="cookie-policy.php?lang=<?= $lang ?>"><?= $t('Cookie', 'Cookies') ?></a></span>
      </div>
    </footer>
  </main>

</body>
</html>
