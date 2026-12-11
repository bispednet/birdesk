<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

require_once __DIR__ . '/bootstrap.php';

use Bisped\Downloads\Http;

Http::portalHeaders();
if (Http::handleTheme('account.php')) { return; }
if (Http::handleConsent('account.php')) { return; }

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
$pageTitle = $t('BIRDESK · Account e Rubrica', 'BIRDESK · Account & Address Book');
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
        ['href' => './?lang=' . $lang . '#downloads', 'label' => 'Download', 'class' => 'nav-download'],
    ]) ?>

    <section class="portal-head">
      <div>
        <p class="eyebrow">BIRDESK ACCOUNT</p>
        <h1 class="portal-h1"><?= $t('Il tuo account e la tua Rubrica', 'Your Account & Address Book') ?></h1>
        <div class="portal-identity">
          <span class="acc-dot" aria-hidden="true"></span>
          <span><?= $e((string) $user['email']) ?></span>
        </div>
      </div>
      <div class="portal-actions">
        <button id="portal-logout" type="button" class="icon-btn"><?= $t('Disconnetti', 'Sign out') ?></button>
      </div>
    </section>

    <div id="portal-notice" class="alert" role="status" hidden></div>

    <div class="portal-tabs" role="tablist">
      <button type="button" class="portal-tab" role="tab" aria-selected="true" data-tab="rubrica"><?= $t('Rubrica', 'Address Book') ?></button>
      <button type="button" class="portal-tab" role="tab" aria-selected="false" data-tab="profile"><?= $t('Profilo e notifiche email', 'Profile & Email Notices') ?></button>
      <button type="button" class="portal-tab" role="tab" aria-selected="false" data-tab="danger"><?= $t('Rimuovi account', 'Delete Account') ?></button>
    </div>

    <section id="panel-rubrica" class="portal-panel">
      <div class="ab-shell">
        <aside class="ab-left">
          <div class="ab-toolbar">
            <input id="ab-search" type="search" placeholder="<?= $t('Cerca contatti…', 'Search contacts…') ?>">
            <button id="ab-add-group" type="button" class="icon-btn" title="<?= $t('Nuovo gruppo', 'New group') ?>">+ 📁</button>
            <button id="ab-add-contact" type="button" class="icon-btn" title="<?= $t('Nuovo contatto', 'New contact') ?>">+ 🖥</button>
          </div>
          <div id="ab-tree" class="ab-tree"></div>
        </aside>
        <div id="ab-right" class="ab-right"></div>
      </div>
    </section>

    <section id="panel-profile" class="portal-panel" hidden>
      <div class="profile-grid">
        <article class="card">
          <h2 class="portal-card-h2"><?= $t('Profilo e notifiche email', 'Profile & Email Notifications') ?></h2>
          <form id="profile-form">
            <div class="field">
              <label for="prof-display-name"><?= $t('Nome visualizzato', 'Display name') ?></label>
              <input id="prof-display-name" type="text" maxlength="80">
            </div>
            <label class="check-row">
              <input id="prof-email-notifications" type="checkbox">
              <span><strong><?= $t('Abilita notifiche email', 'Enable email notifications') ?></strong><br><small class="check-hint"><?= $t('Ricevi comunicazioni di sicurezza riguardanti il tuo account.', 'Receive security notices regarding your account.') ?></small></span>
            </label>
            <label class="check-row">
              <input id="prof-notify-login" type="checkbox">
              <span><strong><?= $t('Notifica nuovo accesso', 'New sign-in alert') ?></strong><br><small class="check-hint"><?= $t('Avviso email quando accedi dal web o colleghi un PC Technician.', 'Email alert when signing in or linking a Technician PC.') ?></small></span>
            </label>
            <button class="button" type="submit"><?= $t('Salva preferenze', 'Save preferences') ?></button>
          </form>
        </article>

        <article class="card">
          <h2 class="portal-card-h2"><?= $t('Password accesso', 'Account Password') ?></h2>
          <form id="password-form">
            <div class="field" id="group-current-password">
              <label for="prof-current-pw"><?= $t('Password attuale', 'Current password') ?></label>
              <input id="prof-current-pw" type="password" autocomplete="current-password">
            </div>
            <div class="field">
              <label for="prof-new-pw"><?= $t('Nuova password (min. 8 caratteri)', 'New password (min. 8 characters)') ?></label>
              <input id="prof-new-pw" type="password" required minlength="8" maxlength="128" autocomplete="new-password">
            </div>
            <button class="button button-secondary" type="submit"><?= $t('Aggiorna password', 'Update password') ?></button>
          </form>

          <h3 class="portal-card-h3"><?= $t('App Birdesk Technician collegate', 'Linked Birdesk Technician Clients') ?></h3>
          <table class="data-table">
            <thead><tr><th><?= $t('Dispositivo', 'Device') ?></th><th><?= $t('Ultimo uso', 'Last used') ?></th><th></th></tr></thead>
            <tbody id="tokens-tbody"></tbody>
          </table>
        </article>
      </div>
    </section>

    <section id="panel-danger" class="portal-panel" hidden>
      <article class="card danger-card">
        <p class="eyebrow">GDPR · ART. 17</p>
        <h2 class="danger-h2"><?= $t('Rimuovi definitivamente account', 'Permanently Delete Account') ?></h2>
        <p class="danger-sub"><?= $t('Questa operazione cancella subito dal server il tuo account, tutti i gruppi e i contatti salvati in Rubrica e scollega ogni installazione di Birdesk Technician.', 'This immediately deletes your account, all synced groups and contacts, and revokes every linked Birdesk Technician session.') ?></p>
        <form id="delete-account-form">
          <div class="field">
            <label for="del-confirm-email"><?= $t('Scrivi la tua email per confermare:', 'Type your email to confirm:') ?> <code><?= $e((string) $user['email']) ?></code></label>
            <input id="del-confirm-email" type="email" required autocomplete="off">
          </div>
          <div class="field"<?= ((string) ($user['password_hash'] ?? '')) === '' ? ' hidden' : '' ?>>
            <label for="del-password"><?= $t('Password attuale', 'Current password') ?></label>
            <input id="del-password" type="password" autocomplete="current-password">
          </div>
          <button type="submit" class="btn-danger-solid"><?= $t('Elimina account definitivamente', 'Delete account permanently') ?></button>
        </form>
      </article>
    </section>

    <footer class="site-footer portal-footer">
      <div class="footer-legal">
        <span>&copy; 2026 bisp&amp;d s.r.l. · REA LI-138175 · PEC bisped@pec.it</span>
        <span><a href="./?lang=<?= $lang ?>">Home</a> · <a href="privacy.php?lang=<?= $lang ?>">Privacy</a> · <a href="cookie-policy.php?lang=<?= $lang ?>">Cookie</a></span>
      </div>
    </footer>
  </main>

  <?= Http::renderCookieBanner('account.php', $lang) ?>
</body>
</html>
