<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

require_once __DIR__ . '/bootstrap.php';

use Bisped\Downloads\Http;

Http::headers();
if (!Http::allowedMethod()) { return; }
if (Http::handleTheme('cookie-policy.php')) { return; }
if (Http::handleConsent('cookie-policy.php')) { return; }
header('Content-Type: text/html; charset=utf-8');
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'HEAD') { return; }

$lang = Http::language();
$english = $lang === 'en';
$theme = Http::theme();
$t = static fn(string $it, string $en): string => $english ? $en : $it;
$e = static fn(string $text): string => Http::escape($text);
$pageUrl = $english ? 'https://rd.bisped.net/cookie-policy.php?lang=en' : 'https://rd.bisped.net/cookie-policy.php';
$pageTitle = 'BIRDESK · Cookie Policy';
$pageDescription = $t(
    'Informativa estesa sui cookie (Linee guida Garante Privacy 10 giugno 2021): esclusivamente cookie tecnici essenziali, nessuna profilazione.',
    'Cookie Policy (ePrivacy / GDPR compliant): strictly essential technical cookies only, zero analytics or advertising cookies.'
);
$hasConsent = Http::hasConsent();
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
  <main class="shell">
    <?= Http::renderTopbar('cookie-policy.php', $lang, [
        ['href' => 'privacy.php?lang=' . $lang, 'label' => 'Privacy'],
        ['href' => 'terms.php?lang=' . $lang, 'label' => $t('Termini', 'Terms')],
        ['href' => './?lang=' . $lang . '#downloads', 'label' => 'Download', 'class' => 'nav-download'],
    ]) ?>

    <section class="intro" aria-labelledby="cookie-title">
      <div class="section-heading">
        <p class="eyebrow">ePrivacy · GARANTE PRIVACY</p>
        <h1 id="cookie-title">Cookie Policy</h1>
        <p><?= $t('Informativa ai sensi dell’art. 122 del D.Lgs. 196/2003, del Regolamento (UE) 2016/679 e delle Linee guida del Garante del 10 giugno 2021.', 'Information under EU ePrivacy rules and GDPR regarding technical cookies used on rd.bisped.net.') ?></p>
      </div>

      <div class="legal-stack">
        <article class="card">
          <h2><?= $t('1. Solo cookie tecnici essenziali', '1. Strictly Essential Technical Cookies Only') ?></h2>
          <p><?= $t(
            'Questo sito <strong>non utilizza cookie di profilazione, analisi statistica o tracciamento pubblicitario</strong>, né esegue JavaScript di terze parti. Impiega unicamente cookie tecnici strettamente necessari per memorizzare le preferenze dell’utente (tema e avviso) e garantire la protezione di rete.',
            'This website <strong>uses zero analytics, advertising, or behavioral tracking cookies</strong> and executes no third-party JavaScript. It only uses strictly necessary technical cookies to remember user preferences (theme and notice acknowledgement) and protect network delivery.'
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
                <td><code>birdesk_theme</code></td>
                <td>rd.bisped.net (1ª parte)</td>
                <td><?= $t('Cookie tecnico HttpOnly/SameSite=Lax: memorizza la preferenza tema chiaro/scuro selezionata manualmente.', 'First-party technical HttpOnly/SameSite=Lax cookie storing manual light/dark theme choice.') ?></td>
                <td><?= $t('180 giorni', '180 days') ?></td>
              </tr>
              <tr>
                <td><code>birdesk_session</code></td>
                <td>rd.bisped.net (1ª parte)</td>
                <td><?= $t('Cookie tecnico strettamente necessario di sessione autenticata (impostato solo quando effettui l’accesso al portale Account).', 'Strictly necessary authenticated session cookie (set only if you sign in to the Account portal).') ?></td>
                <td><?= $t('14 giorni / logout', '14 days / sign-out') ?></td>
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
          <h2><?= $t('3. Gestione delle preferenze', '3. Managing Preferences') ?></h2>
          <p><?= $t(
            'Puoi disabilitare o cancellare i cookie in qualsiasi momento dalle impostazioni del tuo browser oppure reimpostare qui le preferenze tecniche salvate.',
            'You can delete or block cookies anytime via your browser settings or reset stored technical preferences below.'
          ) ?></p>
          <p>
            <?php if ($hasConsent): ?>
              <?= $t('Avviso cookie: <strong>accettato</strong>.', 'Cookie notice: <strong>acknowledged</strong>.') ?> · <a href="cookie-policy.php?consent=reset&amp;lang=<?= $lang ?>"><?= $t('Ripristina scelta', 'Reset choice') ?></a>
            <?php else: ?>
              <?= $t('Avviso cookie: <strong>non ancora salvato</strong>.', 'Cookie notice: <strong>not stored yet</strong>.') ?> · <a href="cookie-policy.php?consent=accept&amp;lang=<?= $lang ?>"><?= $t('Accetta cookie tecnici', 'Accept essential cookies') ?></a>
            <?php endif; ?>
            <?php if ($theme !== 'system'): ?>
              · <a href="cookie-policy.php?theme=system&amp;lang=<?= $lang ?>"><?= $t('Ripristina tema automatico', 'Reset theme to system default') ?></a>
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

  <?= Http::renderCookieBanner('cookie-policy.php', $lang) ?>
</body>
</html>
