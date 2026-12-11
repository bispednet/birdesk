<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

require_once __DIR__ . '/bootstrap.php';

use Bisped\Downloads\Http;

Http::headers();
if (!Http::allowedMethod()) { return; }
if (Http::handleConsent('cookie-policy.php')) { return; }
header('Content-Type: text/html; charset=utf-8');
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'HEAD') { return; }

$lang = Http::language();
$english = $lang === 'en';
$t = static fn(string $it, string $en): string => $english ? $en : $it;
$e = static fn(string $text): string => Http::escape($text);
$pageUrl = $english ? 'https://rd.bisped.net/cookie-policy.php?lang=en' : 'https://rd.bisped.net/cookie-policy.php';
$pageTitle = $t('BIRDESK · Cookie Policy', 'BIRDESK · Cookie Policy');
$pageDescription = $t(
    'Informativa estesa sui cookie (Linee guida Garante Privacy 10 giugno 2021): esclusivamente cookie tecnici essenziali, nessuna profilazione.',
    'Cookie Policy (ePrivacy / GDPR compliant): strictly essential technical cookies only, zero analytics or advertising cookies.'
);
$hasConsent = Http::hasConsent();
?>
<!doctype html>
<html lang="<?= $lang ?>">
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
  <main class="shell">
    <header class="topbar">
      <a class="brand" href="./?lang=<?= $lang ?>" aria-label="BIRDESK · <?= $t('Pagina iniziale', 'Home') ?>">
        <img src="assets/birdesk-icon.svg" alt="" width="34" height="34">
        <span>birdesk</span>
      </a>
      <nav class="main-nav" aria-label="<?= $t('Navigazione principale', 'Main navigation') ?>">
        <a href="privacy.php?lang=<?= $lang ?>">Privacy</a>
        <a href="terms.php?lang=<?= $lang ?>"><?= $t('Termini', 'Terms') ?></a>
        <a class="nav-download" href="./?lang=<?= $lang ?>#edizioni">Download</a>
      </nav>
      <nav class="languages" aria-label="<?= $t('Lingua', 'Language') ?>">
        <a href="cookie-policy.php?lang=it" lang="it" hreflang="it"<?= !$english ? ' aria-current="page"' : '' ?>>IT</a>
        <a href="cookie-policy.php?lang=en" lang="en" hreflang="en"<?= $english ? ' aria-current="page"' : '' ?>>EN</a>
      </nav>
    </header>

    <section aria-labelledby="cookie-title">
      <div class="section-head" style="margin-top:28px;">
        <p class="eyebrow">ePrivacy · GARANTE PRIVACY</p>
        <h1 id="cookie-title">Cookie Policy</h1>
        <p><?= $t('Informativa ai sensi dell’art. 122 del D.Lgs. 196/2003, del Regolamento (UE) 2016/679 e delle Linee guida del Garante del 10 giugno 2021.', 'Information under EU ePrivacy rules and GDPR regarding technical cookies used on rd.bisped.net.') ?></p>
      </div>

      <div class="legal-stack">
        <article class="card">
          <h2><?= $t('1. Solo cookie tecnici essenziali', '1. Strictly Essential Technical Cookies Only') ?></h2>
          <p><?= $t(
            'Questo sito <strong>non utilizza cookie di profilazione, analisi statistica o tracciamento pubblicitario</strong>, né esegue JavaScript di terze parti. Impiega unicamente cookie tecnici strettamente necessari per memorizzare la presa visione dell’informativa e garantire la protezione di rete.',
            'This website <strong>uses zero analytics, advertising, or behavioral tracking cookies</strong> and executes no third-party JavaScript. It only uses strictly necessary technical cookies to remember banner acknowledgement and protect network delivery.'
          ) ?></p>
        </article>

        <article class="card">
          <h2><?= $t('2. Elenco dei cookie utilizzati', '2. Cookies Used on This Site') ?></h2>
          <table class="cookie-table">
            <thead>
              <tr>
                <th><?= $t('Nome', 'Name') ?></th>
                <th><?= $t('Fornitore', 'Provider') ?></th>
                <th><?= $t('Finalità', 'Purpose') ?></th>
                <th><?= $t('Durata', 'Duration') ?></th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><code>birdesk_consent</code></td>
                <td>rd.bisped.net (1ª parte)</td>
                <td><?= $t('Cookie tecnico HttpOnly/SameSite=Lax: registra la chiusura del banner informativo.', 'First-party technical HttpOnly/SameSite=Lax cookie recording notice acknowledgement.') ?></td>
                <td><?= $t('180 giorni', '180 days') ?></td>
              </tr>
              <tr>
                <td><code>__cf_bm</code> / <code>cf_clearance</code></td>
                <td>Cloudflare (tecnico)</td>
                <td><?= $t('Eventuali cookie tecnici di sicurezza infrastrutturale anti-bot e protezione DDoS.', 'Infrastructure-level anti-abuse and DDoS security cookies when required by edge protection.') ?></td>
                <td><?= $t('Sessione / 30 min', 'Session / 30 min') ?></td>
              </tr>
            </tbody>
          </table>
        </article>

        <article class="card">
          <h2><?= $t('3. Gestione delle preferenze', '3. Managing Cookie Preferences') ?></h2>
          <p><?= $t(
            'Puoi disabilitare o cancellare i cookie in qualsiasi momento dalle impostazioni del tuo browser (Chrome, Edge, Firefox, Safari) oppure reimpostare la scelta su questo sito.',
            'You can delete or block cookies anytime via your browser settings (Chrome, Edge, Firefox, Safari) or reset your acknowledgement state on this site.'
          ) ?></p>
          <p>
            <?php if ($hasConsent): ?>
              <?= $t('Stato attuale: <strong>informativa accettata</strong>.', 'Current state: <strong>notice acknowledged</strong>.') ?> · <a href="cookie-policy.php?consent=reset&amp;lang=<?= $lang ?>"><?= $t('Ripristina scelta cookie', 'Reset cookie choice') ?></a>
            <?php else: ?>
              <?= $t('Stato attuale: <strong>nessun cookie tecnico di preferenza salvato</strong>.', 'Current state: <strong>no preference cookie stored yet</strong>.') ?> · <a href="cookie-policy.php?consent=accept&amp;lang=<?= $lang ?>"><?= $t('Accetta cookie tecnici', 'Accept essential cookies') ?></a>
            <?php endif; ?>
          </p>
        </article>
      </div>

      <p><a class="button" href="./?lang=<?= $lang ?>"><?= $t('Torna ai download', 'Back to downloads') ?></a></p>
    </section>

    <footer class="site-footer">
      <div class="footer-legal">
        <span>&copy; 2026 bisp&amp;d s.r.l. · REA LI-138175 · PEC bisped@pec.it</span>
        <span><a href="./?lang=<?= $lang ?>">Home</a> · <a href="privacy.php?lang=<?= $lang ?>">Privacy</a> · <a href="terms.php?lang=<?= $lang ?>"><?= $t('Termini', 'Terms') ?></a></span>
      </div>
    </footer>
  </main>

  <?php if (!$hasConsent): ?>
  <aside class="cookie-banner" role="dialog" aria-label="<?= $t('Informativa cookie', 'Cookie notice') ?>">
    <p><?= $t(
      '<strong>Cookie tecnici:</strong> questo sito utilizza esclusivamente cookie tecnici essenziali per sicurezza e funzionamento, senza tracciamento né profilazione.',
      '<strong>Essential cookies only:</strong> this site uses strictly technical cookies for security and basic preferences, with zero tracking or profiling.'
    ) ?></p>
    <div class="cookie-actions">
      <a class="cookie-accept" href="cookie-policy.php?consent=accept&amp;lang=<?= $lang ?>"><?= $t('Accetta', 'Accept') ?></a>
    </div>
  </aside>
  <?php endif; ?>
</body>
</html>
