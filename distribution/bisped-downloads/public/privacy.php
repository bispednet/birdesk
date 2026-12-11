<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

require_once __DIR__ . '/bootstrap.php';

use Bisped\Downloads\Http;

Http::headers();
if (!Http::allowedMethod()) { return; }
header('Content-Type: text/html; charset=utf-8');
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'HEAD') { return; }
$lang = Http::language();
$english = $lang === 'en';
$t = static fn(string $it, string $en): string => $english ? $en : $it;
?>
<!doctype html>
<html lang="<?= $lang ?>">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="<?= $t('Informativa sulla privacy di BIRDESK e SmartAssist.', 'Privacy Policy for BIRDESK and SmartAssist.') ?>">
  <meta name="theme-color" content="#d71124">
  <title>BIRDESK · <?= $t('Informativa sulla privacy', 'Privacy Policy') ?></title>
  <link rel="icon" href="assets/birdesk-icon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="assets/styles.css?v=<?= (int) filemtime(__DIR__ . '/assets/styles.css') ?>">
  <link rel="stylesheet" href="assets/product.css?v=<?= (int) filemtime(__DIR__ . '/assets/product.css') ?>">
</head>
<body>
  <main class="shell">
    <header class="topbar">
      <a class="brand" href="./?lang=<?= $lang ?>" aria-label="BIRDESK · <?= $t('Pagina iniziale', 'Home') ?>"><img src="assets/birdesk-wordmark.svg" alt="BIRDESK · BISPED remote desktop" width="203" height="60"></a>
      <nav class="main-nav" aria-label="<?= $t('Navigazione principale', 'Main navigation') ?>">
        <a href="./?lang=<?= $lang ?>#prodotto"><?= $t('Il prodotto', 'The product') ?></a>
        <a href="./?lang=<?= $lang ?>#come-funziona"><?= $t('Come funziona', 'How it works') ?></a>
        <a class="nav-download" href="./?lang=<?= $lang ?>#downloads">Download</a>
      </nav>
      <nav class="languages" aria-label="<?= $t('Lingua', 'Language') ?>">
        <a href="privacy.php?lang=it" lang="it" hreflang="it"<?= !$english ? ' aria-current="page"' : '' ?>>IT</a>
        <a href="privacy.php?lang=en" lang="en" hreflang="en"<?= $english ? ' aria-current="page"' : '' ?>>EN</a>
      </nav>
    </header>

    <section aria-labelledby="privacy-title">
      <div class="section-heading">
        <p class="eyebrow">BIRDESK &amp; SMARTASSIST</p>
        <h1 id="privacy-title"><?= $t('Informativa sulla privacy', 'Privacy Policy') ?></h1>
        <p><?= $t('Software open source senza telemetria, senza tracciamento e con sessioni solo su consenso dell’utente.', 'Open-source software with zero telemetry, no tracking, and user-consented sessions only.') ?></p>
      </div>

      <article class="card">
        <h3><?= $t('Trasferimento dei dati in rete', 'Network Data Transfer Notice') ?></h3>
        <p><strong>This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.</strong></p>
        <?php if (!$english): ?>
        <p>Questo programma non trasferisce alcuna informazione ad altri sistemi in rete, se non su specifica richiesta dell’utente o della persona che lo installa o lo utilizza.</p>
        <?php endif; ?>
      </article>

      <article class="card">
        <h3><?= $t('1. Telemetria e analisi', '1. Telemetry and Analytics') ?></h3>
        <p><?= $t('Birdesk Lite, Birdesk Technician e SmartAssist non contengono pubblicità, sistemi di tracciamento comportamentale, beacon statistici né invii automatici di dati personali in background.', 'Birdesk Lite, Birdesk Technician, and SmartAssist contain no advertising, behavioral tracking, analytics beacons, or silent background data uploads.') ?></p>
      </article>

      <article class="card">
        <h3><?= $t('2. Sessioni di assistenza remota (Lite e Technician)', '2. Remote Support Sessions (Lite and Technician)') ?></h3>
        <p><?= $t('Il collegamento remoto avviene solo quando l’utente comunica il proprio ID e approva esplicitamente la sessione tramite password monouso o conferma a schermo. Le sessioni sono cifrate end-to-end tramite libsodium e instradate sul server configurato (predefinito rd.bisped.net) senza ispezione dei contenuti.', 'Remote access happens only when the user shares their session ID and explicitly approves the session via one-time password or interactive prompt. Sessions use end-to-end libsodium encryption through the configured relay server (default rd.bisped.net) without content inspection.') ?></p>
      </article>

      <article class="card">
        <h3><?= $t('3. Gestionale locale SmartAssist', '3. Local Store Workspace (SmartAssist)') ?></h3>
        <p><?= $t('SmartAssist funziona su singolo PC o rete locale LAN. Gli installer ufficiali sono distribuiti senza database clienti (data_included: false) e generano un database locale al primo avvio, senza inviare dati a server esterni.', 'SmartAssist runs locally on a single PC or private LAN. Official installers ship with zero customer data (data_included: false) and initialize a fresh local database on first launch without external cloud sync.') ?></p>
      </article>

      <article class="card">
        <h3><?= $t('4. Portale download e firma del codice', '4. Download Portal and Code Signing') ?></h3>
        <p><?= $t('Questo sito non utilizza cookie né JavaScript e verifica l’integrità dei file tramite SHA-256.', 'This website uses no cookies and no JavaScript, and verifies released downloads using SHA-256 checksums.') ?></p>
        <p>Free code signing provided by <a href="https://signpath.io" rel="noopener noreferrer">SignPath.io</a>, certificate by <a href="https://signpath.org" rel="noopener noreferrer">SignPath Foundation</a>.</p>
        <p><a class="text-link" href="https://github.com/bispednet/birdesk/blob/main/PRIVACY.md" rel="noopener noreferrer">PRIVACY.md (GitHub)</a> · <a class="text-link" href="https://github.com/bispednet/birdesk/blob/main/CODE_SIGNING_POLICY.md" rel="noopener noreferrer">CODE_SIGNING_POLICY.md (GitHub)</a></p>
      </article>

      <p><a class="button" href="./?lang=<?= $lang ?>"><?= $t('Torna ai download', 'Back to downloads') ?></a></p>
    </section>

    <footer>
      <div><strong>BIRDESK</strong><span><?= $t('L’assistenza remota di BISPED.', 'Remote support by BISPED.') ?></span></div>
      <a href="tel:+39056531136">BISPED · 0565 31136</a>
      <a href="privacy.php?lang=<?= $lang ?>">Privacy</a>
      <span>IT / EN · Windows</span>
    </footer>
  </main>
</body>
</html>
