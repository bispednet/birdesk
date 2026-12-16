<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

require_once __DIR__ . '/bootstrap.php';

use Bisped\Downloads\Http;

Http::headers();
if (!Http::allowedMethod()) { return; }
if (Http::handleTheme('terms.php')) { return; }
header('Content-Type: text/html; charset=utf-8');
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'HEAD') { return; }

$lang = Http::language();
$english = $lang === 'en';
$theme = Http::theme();
$t = static fn(string $it, string $en): string => $english ? $en : $it;
$e = static fn(string $text): string => Http::escape($text);
$pageUrl = 'https://rd.bisped.net/terms.php' . ($english ? '?lang=en' : '');
$heading = $t('Termini d’uso e licenze', 'Terms of use and licences');
$pageTitle = $heading . ' · Birdesk';
$pageDescription = $t(
    'Queste condizioni riguardano il download e l’uso di Birdesk e SmartAssist, distribuiti da BISP&D S.r.l.',
    'These terms cover the download and use of Birdesk and SmartAssist, distributed by BISP&D S.r.l.'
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
  <a class="skip" href="#terms-title"><?= $t('Vai al contenuto', 'Skip to content') ?></a>
  <div class="shell">
    <?= Http::renderTopbar('terms.php', $lang, [
        ['href' => './?lang=' . $lang . '#come-funziona', 'label' => $t('Come funziona', 'How it works')],
        ['href' => './?lang=' . $lang . '#downloads', 'label' => $t('Download', 'Downloads'), 'class' => 'nav-download'],
    ]) ?>

    <main class="intro legal-page" aria-labelledby="terms-title">
      <div class="section-heading">
        <h1 id="terms-title" tabindex="-1"><?= $e($heading) ?></h1>
        <p><?= $e($pageDescription) ?></p>
      </div>
      <div class="legal-stack">
        <section class="card">
          <h2><?= $t('Accesso remoto', 'Remote access') ?></h2>
          <p><?= $t(
              'Puoi collegarti ai tuoi dispositivi. Per accedere a un altro dispositivo devi prima ottenere il consenso esplicito e informato del proprietario o di chi è autorizzato a usarlo. La stessa regola vale per l’accesso non presidiato.',
              'You may connect to your own devices. For any other device, first get explicit, informed permission from its owner or authorised user. This also applies to unattended access.'
          ) ?></p>
          <p><?= $t(
              'Sono vietati gli accessi non autorizzati e l’uso improprio dell’infrastruttura di rd.bisped.net.',
              'Unauthorised access and misuse of the infrastructure at rd.bisped.net are prohibited.'
          ) ?></p>
        </section>

        <section class="card">
          <h2><?= $t('Codice sorgente e licenze', 'Source code and licences') ?></h2>
          <p><?= $t(
              'La licenza <a href="https://github.com/bispednet/birdesk/blob/main/LICENSE" rel="noopener noreferrer">AGPL-3.0</a> si applica ai client e al motore remoto derivati da RustDesk e ai prodotti che li incorporano. Il portale dei download e gli strumenti indipendenti contrassegnati <a href="https://github.com/bispednet/birdesk/blob/main/licenses/MIT.txt" rel="noopener noreferrer">MIT</a> seguono la licenza MIT. Le librerie di terzi mantengono le proprie licenze.',
              'The <a href="https://github.com/bispednet/birdesk/blob/main/LICENSE" rel="noopener noreferrer">AGPL-3.0</a> licence covers the clients and remote access engine derived from RustDesk and the products that incorporate them. The download site and independent tools marked <a href="https://github.com/bispednet/birdesk/blob/main/licenses/MIT.txt" rel="noopener noreferrer">MIT</a> use the MIT licence. Third-party libraries retain their own licences.'
          ) ?></p>
          <p>
            <a href="https://github.com/bispednet/birdesk" rel="noopener noreferrer"><?= $t('Sorgenti su GitHub', 'Source code on GitHub') ?></a> ·
            <a href="https://github.com/bispednet/birdesk/blob/main/NOTICE" rel="noopener noreferrer"><?= $t('Attribuzioni', 'Attributions') ?></a> ·
            <a href="https://github.com/bispednet/birdesk/blob/main/CODE_SIGNING_POLICY.md" rel="noopener noreferrer"><?= $t('Firma dei file Windows', 'Windows code signing') ?></a>
          </p>
        </section>

        <section class="card">
          <h2><?= $t('Garanzie e legge applicabile', 'Warranty and applicable law') ?></h2>
          <p><?= $t(
              'Il software gratuito è fornito «così com’è», senza garanzie nei limiti delle licenze e delle norme italiane ed europee. Prima di un intervento sui dati o sul sistema, fai una copia di sicurezza.',
              'The free software is provided “as is”, without warranty to the extent allowed by its licences and Italian and EU law. Back up your data before making changes to files or systems.'
          ) ?></p>
          <p><?= $t(
              'Si applica la legge italiana. Se sei un consumatore, restano valide le tutele inderogabili del Paese in cui risiedi abitualmente.',
              'Italian law applies. If you are a consumer, you retain the mandatory legal protections of the country where you normally live.'
          ) ?></p>
        </section>

        <p><a href="https://bisped.net/ritiro" rel="noopener noreferrer" hreflang="it"><?= $t('Condizioni di assistenza e ritiro in laboratorio', 'Workshop repairs and collection terms (in Italian)') ?></a></p>
      </div>
      <a href="./?lang=<?= $lang ?>#downloads"><?= $t('Torna ai download', 'Back to downloads') ?></a>
    </main>

    <footer class="site-footer">
      <div class="footer-legal">
        <span>&copy; 2026 BISP&amp;D S.r.l. · <?= Http::companyRegistration($lang) ?> · PEC <a href="mailto:bisped@pec.it">bisped@pec.it</a></span>
        <span><a href="./?lang=<?= $lang ?>">Home</a> · <a href="privacy.php?lang=<?= $lang ?>">Privacy</a> · <a href="cookie-policy.php?lang=<?= $lang ?>"><?= $t('Cookie', 'Cookies') ?></a></span>
      </div>
    </footer>
  </div>
</body>
</html>
