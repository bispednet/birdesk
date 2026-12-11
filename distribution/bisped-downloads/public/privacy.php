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
$e = static fn(string $text): string => Http::escape($text);
$pageUrl = $english ? 'https://rd.bisped.net/privacy.php?lang=en' : 'https://rd.bisped.net/privacy.php';
$pageTitle = $t('BIRDESK · Informativa sulla privacy — BISPED', 'BIRDESK · Privacy Policy — BISPED');
$pageDescription = $t(
    'Informativa sulla privacy di BIRDESK e SmartAssist: zero telemetria, cifratura end-to-end e controllo totale dell’utente.',
    'Privacy Policy for BIRDESK and SmartAssist: zero telemetry, end-to-end encryption, and user-consented remote sessions only.'
);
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
  <link rel="alternate" hreflang="it" href="https://rd.bisped.net/privacy.php">
  <link rel="alternate" hreflang="en" href="https://rd.bisped.net/privacy.php?lang=en">
  <link rel="alternate" hreflang="x-default" href="https://rd.bisped.net/privacy.php">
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
      <a class="brand" href="./?lang=<?= $lang ?>" aria-label="BIRDESK · <?= $t('Pagina iniziale', 'Home') ?>"><img src="assets/birdesk-wordmark.svg" alt="BIRDESK · BISPED remote desktop" width="203" height="60"></a>
      <nav class="main-nav" aria-label="<?= $t('Navigazione principale', 'Main navigation') ?>">
        <a href="./?lang=<?= $lang ?>#prodotto"><?= $t('Il prodotto', 'Suite') ?></a>
        <a href="./?lang=<?= $lang ?>#bisped"><?= $t('Il progetto', 'About') ?></a>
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
        <p><?= $t('Software open source sviluppato da BISPED Piombino senza telemetria, senza tracciamento e con sessioni solo su consenso dell’utente.', 'Open-source software developed by BISPED Piombino with zero telemetry, no tracking, and user-consented sessions only.') ?></p>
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
        <p><?= $t('SmartAssist funziona su singolo PC o rete locale LAN per clienti, ticketing e riparazioni. Gli installer ufficiali partono con un database locale vuoto, senza dati precaricati e senza inviare archivi a server esterni.', 'SmartAssist runs locally on a single PC or private LAN for customers, ticketing, and repairs. Official installers initialize a fresh local database with zero preloaded customer records and no external cloud sync.') ?></p>
      </article>

      <article class="card">
        <h3><?= $t('4. Portale download e firma del codice', '4. Download Portal and Code Signing') ?></h3>
        <p><?= $t('Questo sito non utilizza cookie di profilazione né JavaScript e verifica l’integrità dei file tramite impronte SHA-256.', 'This website uses no tracking cookies and no JavaScript, and verifies released downloads using SHA-256 checksums.') ?></p>
        <p>Free code signing provided by <a href="https://signpath.io" rel="noopener noreferrer">SignPath.io</a>, certificate by <a href="https://signpath.org" rel="noopener noreferrer">SignPath Foundation</a>.</p>
        <p><a class="text-link" href="https://github.com/bispednet/birdesk/blob/main/PRIVACY.md" rel="noopener noreferrer">PRIVACY.md (GitHub)</a> · <a class="text-link" href="https://github.com/bispednet/birdesk/blob/main/CODE_SIGNING_POLICY.md" rel="noopener noreferrer">CODE_SIGNING_POLICY.md (GitHub)</a></p>
      </article>

      <p><a class="button" href="./?lang=<?= $lang ?>"><?= $t('Torna ai download', 'Back to downloads') ?></a></p>
    </section>

    <footer>
      <div><strong>BIRDESK · BISPED</strong><span><?= $t('Negozio e laboratorio IT a Piombino — oltre 20.000 clienti.', 'IT store &amp; repair lab in Piombino, Italy — 20,000+ customers.') ?></span></div>
      <a href="https://bisped.net/" rel="noopener noreferrer">bisped.net</a>
      <a href="https://github.com/bispednet/birdesk" rel="noopener noreferrer">GitHub</a>
      <a href="privacy.php?lang=<?= $lang ?>">Privacy</a>
      <a href="tel:+39056531136">0565 31136</a>
      <span>IT / EN · Windows</span>
    </footer>
  </main>
</body>
</html>
