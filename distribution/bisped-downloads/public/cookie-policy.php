<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

require_once __DIR__ . '/bootstrap.php';

use Bisped\Downloads\Http;

Http::headers();
if (!Http::allowedMethod()) { return; }
if (Http::handleTheme('cookie-policy.php')) { return; }
header('Content-Type: text/html; charset=utf-8');
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'HEAD') { return; }

$lang = Http::language();
$english = $lang === 'en';
$theme = Http::theme();
$t = static fn(string $it, string $en): string => $english ? $en : $it;
$e = static fn(string $text): string => Http::escape($text);
$pageUrl = 'https://rd.bisped.net/cookie-policy.php' . ($english ? '?lang=en' : '');
$heading = $t('Informativa sui cookie', 'Cookie notice');
$pageTitle = $heading . ' · Birdesk';
$pageDescription = $t(
    'Su rd.bisped.net usiamo solo cookie tecnici per l’accesso, il tema e la sicurezza. Non usiamo cookie pubblicitari, statistici o di profilazione.',
    'We use only essential cookies on rd.bisped.net for sign-in, theme preferences and security. We use no cookies for advertising, analytics or profiling.'
);
?>
<!doctype html>
<html lang="<?= $lang ?>"<?= $theme !== 'system' ? ' data-theme="' . $e($theme) . '"' : '' ?>>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title><?= $e($pageTitle) ?></title>
  <meta name="description" content="<?= $e($pageDescription) ?>">
  <meta name="theme-color" content="#d71124">
  <link rel="canonical" href="<?= $e($pageUrl) ?>">
  <link rel="alternate" hreflang="it" href="https://rd.bisped.net/cookie-policy.php">
  <link rel="alternate" hreflang="en" href="https://rd.bisped.net/cookie-policy.php?lang=en">
  <link rel="alternate" hreflang="x-default" href="https://rd.bisped.net/cookie-policy.php">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="BIRDESK · BISPED">
  <meta property="og:title" content="<?= $e($pageTitle) ?>">
  <meta property="og:description" content="<?= $e($pageDescription) ?>">
  <meta property="og:url" content="<?= $e($pageUrl) ?>">
  <meta property="og:image" content="https://rd.bisped.net/assets/og-preview.png">
  <link rel="icon" href="assets/birdesk-icon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="assets/styles.css?v=<?= (int) filemtime(__DIR__ . '/assets/styles.css') ?>">
  <link rel="stylesheet" href="assets/product.css?v=<?= (int) filemtime(__DIR__ . '/assets/product.css') ?>">
</head>
<body>
  <a class="skip" href="#cookie-title"><?= $t('Vai al contenuto', 'Skip to content') ?></a>
  <div class="shell">
    <?= Http::renderTopbar('cookie-policy.php', $lang, [
        ['href' => './?lang=' . $lang . '#come-funziona', 'label' => $t('Come funziona', 'How it works')],
        ['href' => './?lang=' . $lang . '#downloads', 'label' => $t('Download', 'Downloads'), 'class' => 'nav-download'],
    ]) ?>

    <main class="intro legal-page" aria-labelledby="cookie-title">
      <div class="section-heading">
        <h1 id="cookie-title" tabindex="-1"><?= $e($heading) ?></h1>
        <p><?= $e($pageDescription) ?></p>
      </div>
      <div class="legal-stack">
        <section class="card">
          <h2><?= $t('Cookie di Birdesk', 'Birdesk cookies') ?></h2>
          <p><code>birdesk_session</code> <?= $t('mantiene attivo l’accesso al tuo account per un massimo di 14 giorni. Se esci prima, la sessione termina subito.', 'keeps you signed in for up to 14 days. Signing out ends the session immediately.') ?></p>
          <p><code>birdesk_theme</code> <?= $t('ricorda per 180 giorni il tema chiaro o scuro che scegli. Se usi il tema del sistema, questo cookie non serve.', 'remembers your choice of light or dark theme for 180 days. Using the system theme requires no cookie.') ?></p>
          <?php if ($theme !== 'system'): ?>
            <p><a href="cookie-policy.php?theme=system&amp;lang=<?= $lang ?>"><?= $t('Ripristina il tema del sistema', 'Use the system theme') ?></a></p>
          <?php endif; ?>
        </section>

        <section class="card">
          <h2><?= $t('Protezione del sito', 'Site protection') ?></h2>
          <p><?= $t(
              'Per limitare il traffico automatico, Cloudflare può impostare <code>__cf_bm</code>, che scade dopo 30 minuti di inattività. Se superi un controllo di sicurezza, <code>cf_clearance</code> ne ricorda l’esito per un periodo configurabile.',
              'Cloudflare may set <code>__cf_bm</code> to limit automated traffic. It expires after 30 minutes of inactivity. If you pass a security check, <code>cf_clearance</code> records the result for a configurable period.'
          ) ?></p>
          <p><a href="https://developers.cloudflare.com/fundamentals/reference/policies-compliances/cloudflare-cookies/" rel="noopener noreferrer" hreflang="en"><?= $t('Cookie di Cloudflare (in inglese)', 'Cloudflare cookies') ?></a></p>
        </section>

        <section class="card">
          <h2><?= $t('Come gestirli', 'Managing cookies') ?></h2>
          <p><?= $t(
              'Puoi eliminare o bloccare i cookie nelle impostazioni del browser. Se li blocchi, potresti non riuscire ad accedere all’account o a salvare il tema.',
              'You can delete or block cookies in your browser settings. Blocking them may prevent you from signing in or saving your theme.'
          ) ?></p>
          <p><a href="https://www.garanteprivacy.it/home/docweb/-/docweb-display/docweb/9677876" rel="noopener noreferrer" hreflang="it"><?= $t('Linee guida del Garante sui cookie', 'Italian Data Protection Authority guidelines on cookies (in Italian)') ?></a></p>
        </section>
      </div>
      <a href="./?lang=<?= $lang ?>#downloads"><?= $t('Torna ai download', 'Back to downloads') ?></a>
    </main>

    <footer class="site-footer">
      <div class="footer-legal">
        <span>&copy; 2026 BISP&amp;D S.r.l. · <?= Http::companyRegistration($lang) ?> · PEC <a href="mailto:bisped@pec.it">bisped@pec.it</a></span>
        <span><a href="./?lang=<?= $lang ?>">Home</a> · <a href="terms.php?lang=<?= $lang ?>"><?= $t('Termini d’uso', 'Terms of use') ?></a> · <a href="privacy.php?lang=<?= $lang ?>">Privacy</a></span>
      </div>
    </footer>
  </div>
</body>
</html>
