<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

require_once __DIR__ . '/bootstrap.php';

use Bisped\Downloads\Http;

Http::headers();
if (!Http::allowedMethod()) { return; }
if (Http::handleTheme('terms.php')) { return; }
if (Http::handleConsent('terms.php')) { return; }
header('Content-Type: text/html; charset=utf-8');
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'HEAD') { return; }

$lang = Http::language();
$english = $lang === 'en';
$theme = Http::theme();
$t = static fn(string $it, string $en): string => $english ? $en : $it;
$e = static fn(string $text): string => Http::escape($text);
$pageUrl = $english ? 'https://rd.bisped.net/terms.php?lang=en' : 'https://rd.bisped.net/terms.php';
$pageTitle = $t('BIRDESK · Termini d’uso e Licenze', 'BIRDESK · Terms of Use & Licenses');
$pageDescription = $t(
    'Condizioni di utilizzo, licenze open source AGPL-3.0 / MIT e regole di accesso consensuale per Birdesk e SmartAssist.',
    'Terms of use, AGPL-3.0 / MIT open-source licensing, and consented remote access rules for Birdesk and SmartAssist.'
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
  <link rel="alternate" hreflang="it" href="https://rd.bisped.net/terms.php">
  <link rel="alternate" hreflang="en" href="https://rd.bisped.net/terms.php?lang=en">
  <link rel="alternate" hreflang="x-default" href="https://rd.bisped.net/terms.php">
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
    <?= Http::renderTopbar('terms.php', $lang, [
        ['href' => 'privacy.php?lang=' . $lang, 'label' => 'Privacy'],
        ['href' => 'cookie-policy.php?lang=' . $lang, 'label' => 'Cookie'],
        ['href' => './?lang=' . $lang . '#downloads', 'label' => 'Download', 'class' => 'nav-download'],
    ]) ?>

    <section class="intro" aria-labelledby="terms-title">
      <div class="section-heading">
        <p class="eyebrow">AGPL-3.0 · MIT</p>
        <h1 id="terms-title"><?= $t('Termini d’uso e Licenze', 'Terms of Use & Licensing') ?></h1>
        <p><?= $t('Condizioni applicabili al download e all’utilizzo delle applicazioni pubbliche Birdesk e SmartAssist distribuite da bisp&amp;d s.r.l.', 'Conditions governing downloads and usage of Birdesk and SmartAssist software provided by bisp&amp;d s.r.l.') ?></p>
      </div>

      <div class="legal-stack">
        <article class="card">
          <h2><?= $t('1. Licenze Open Source', '1. Open-Source Licenses') ?></h2>
          <p><?= $t(
            'I client e il motore di controllo remoto derivati da RustDesk sono concessi in licenza <strong>GNU Affero General Public License v3.0 (AGPL-3.0)</strong>. Il modulo di distribuzione e gli strumenti indipendenti sono concessi sotto licenza <strong>MIT</strong>. Il codice sorgente completo è disponibile su <a href="https://github.com/bispednet/birdesk" rel="noopener noreferrer">github.com/bispednet/birdesk</a>.',
            'The remote desktop clients and relay core derived from RustDesk are licensed under <strong>GNU Affero General Public License v3.0 (AGPL-3.0)</strong>. Independent distribution tooling is licensed under the <strong>MIT License</strong>. Complete source code is available at <a href="https://github.com/bispednet/birdesk" rel="noopener noreferrer">github.com/bispednet/birdesk</a>.'
          ) ?></p>
        </article>

        <article class="card">
          <h2><?= $t('2. Uso consentito della teleassistenza', '2. Acceptable Remote Support Use') ?></h2>
          <p><?= $t(
            'L’accesso remoto può essere utilizzato esclusivamente su dispositivi propri o con il consenso informato ed esplicito del proprietario/utilizzatore del dispositivo collegato. È severamente vietato qualsiasi accesso non autorizzato o abuso dell’infrastruttura pubblica <code>rd.bisped.net</code>.',
            'Remote desktop sessions may only be established on devices you own or with the explicit, informed consent of the device operator. Any unauthorized access or abuse of the <code>rd.bisped.net</code> relay infrastructure is strictly prohibited.'
          ) ?></p>
        </article>

        <article class="card">
          <h2><?= $t('3. Esclusione di garanzia e legge applicabile', '3. Warranty Disclaimer & Governing Law') ?></h2>
          <p><?= $t(
            'Il software gratuito viene fornito "così com’è" ("AS IS"), nei limiti consentiti dalle licenze open source AGPL-3.0 / MIT e dalla normativa italiana ed europea vigente. Prima di effettuare interventi critici su dati o sistemi si raccomanda di mantenere un backup aggiornato. Eventuali controversie sono regolate dalla legge italiana.',
            'This free software is provided "AS IS" without warranty to the extent permitted by the AGPL-3.0 / MIT open-source licenses and applicable Italian and EU law. Users should maintain up-to-date backups prior to system interventions. Governed by Italian law.'
          ) ?></p>
        </article>
      </div>

      <p><a class="button" href="./?lang=<?= $lang ?>"><?= $t('Torna ai download', 'Back to downloads') ?></a></p>
    </section>

    <footer class="site-footer">
      <div class="footer-legal">
        <span>&copy; 2026 bisp&amp;d s.r.l. · REA LI-138175 · PEC bisped@pec.it</span>
        <span><a href="./?lang=<?= $lang ?>">Home</a> · <a href="privacy.php?lang=<?= $lang ?>">Privacy</a> · <a href="cookie-policy.php?lang=<?= $lang ?>">Cookie</a></span>
      </div>
    </footer>
  </main>

  <?= Http::renderCookieBanner('terms.php', $lang) ?>
</body>
</html>
