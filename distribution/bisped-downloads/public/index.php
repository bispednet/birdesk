<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

require_once __DIR__ . '/bootstrap.php';

use Bisped\Downloads\GitHubMirror;
use Bisped\Downloads\Http;

require_once Http::appDir() . '/src/GitHubMirror.php';

Http::headers();
if (!Http::allowedMethod()) { return; }
if (Http::handleTheme('./')) { return; }
if (Http::handleConsent('./')) { return; }
try {
    $config = Http::config();
    $catalog = Http::catalog($config);
} catch (Throwable $error) {
    Http::error(503, $error);
    return;
}
header('Content-Type: text/html; charset=utf-8');
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'HEAD') { return; }

$lang = Http::language();
$english = $lang === 'en';
$theme = Http::theme();
$t = static fn(string $it, string $en): string => $english ? $en : $it;
$e = static fn(string $text): string => Http::escape($text);

$latest = [];
$byEdition = [];
foreach ($catalog->releases() as $release) {
    $key = $release->edition . ':' . $release->platform . ':' . $release->architecture;
    $latest[$key] ??= $release;
    $byEdition[$release->edition] ??= $release;
}
$releases = array_values($latest);
$mirrors = GitHubMirror::links($config['storage_dir'], $releases);
$local = static fn(stdClass $release): string =>
    'download.php?id=' . rawurlencode($release->id) . ($english ? '&lang=en' : '');
$lite = $byEdition['lite'] ?? null;
$technician = $byEdition['technician'] ?? null;

$pageUrl = $english ? 'https://rd.bisped.net/?lang=en' : 'https://rd.bisped.net/';
$pageTitle = $t(
    'BIRDESK · Download Assistenza Remota Windows e SmartAssist',
    'BIRDESK · Free Windows Remote Desktop Support & SmartAssist'
);
$pageDescription = $t(
    'Scarica gratis Birdesk Lite per ricevere assistenza remota su Windows in un clic. Suite open source BISPED con console operatore e gestionale SmartAssist.',
    'Download Birdesk Lite free for instant consented remote support on Windows. Open-source remote desktop and SmartAssist workspace by BISPED.'
);
$ogImage = 'https://rd.bisped.net/assets/og-preview.png';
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
  <link rel="alternate" hreflang="it" href="https://rd.bisped.net/">
  <link rel="alternate" hreflang="en" href="https://rd.bisped.net/?lang=en">
  <link rel="alternate" hreflang="x-default" href="https://rd.bisped.net/">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="BIRDESK · BISPED">
  <meta property="og:locale" content="<?= $english ? 'en_US' : 'it_IT' ?>">
  <meta property="og:locale:alternate" content="<?= $english ? 'it_IT' : 'en_US' ?>">
  <meta property="og:url" content="<?= $e($pageUrl) ?>">
  <meta property="og:title" content="<?= $e($pageTitle) ?>">
  <meta property="og:description" content="<?= $e($pageDescription) ?>">
  <meta property="og:image" content="<?= $ogImage ?>">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="Birdesk Remote Desktop Support & SmartAssist by BISPED">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="<?= $e($pageTitle) ?>">
  <meta name="twitter:description" content="<?= $e($pageDescription) ?>">
  <meta name="twitter:image" content="<?= $ogImage ?>">
  <link rel="icon" href="assets/birdesk-icon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="assets/styles.css?v=<?= (int) filemtime(__DIR__ . '/assets/styles.css') ?>">
  <link rel="stylesheet" href="assets/product.css?v=<?= (int) filemtime(__DIR__ . '/assets/product.css') ?>">
</head>
<body>
  <a class="skip" href="#downloads"><?= $t('Vai ai download', 'Skip to downloads') ?></a>
  <main class="shell">
    <?= Http::renderTopbar('./', $lang, [
        ['href' => '#come-funziona', 'label' => $t('Come funziona', 'How it works')],
        ['href' => '#prodotto', 'label' => $t('Il prodotto', 'The suite')],
        ['href' => '#downloads', 'label' => 'Download', 'class' => 'nav-download'],
    ]) ?>

    <section class="intro hero" aria-labelledby="page-title">
      <div class="hero-copy">
        <p class="eyebrow">BIRDESK · OPEN SOURCE</p>
        <h1 id="page-title"><?= $t('Assistenza remota.', 'Remote support.') ?> <span><?= $t('In un clic.', 'In one click.') ?></span></h1>
        <p class="lead"><?= $t('Scarica Birdesk Lite gratis e ricevi supporto sul tuo PC Windows senza installare nulla. Sessioni cifrate che autorizzi tu.', 'Download Birdesk Lite free for instant consented Windows support with zero setup. Encrypted sessions under your control.') ?></p>
        <div class="hero-actions">
          <?php if ($lite !== null): ?>
            <a class="button" rel="noopener noreferrer" href="<?= $e($mirrors[$lite->id] ?? $local($lite)) ?>"><?= $t('Scarica Birdesk Lite', 'Download Birdesk Lite') ?></a>
          <?php else: ?>
            <a class="button" href="#downloads"><?= $t('Vai ai download', 'Find your download') ?></a>
          <?php endif; ?>
          <?php if ($technician !== null): ?>
            <a class="button button-secondary" rel="noopener noreferrer" href="<?= $e($mirrors[$technician->id] ?? $local($technician)) ?>">Birdesk Technician</a>
          <?php endif; ?>
        </div>
        <p class="hero-note">
          <?php if (isset($mirrors[$lite->id ?? '']) || isset($mirrors[$technician->id ?? ''])): ?>
            <?= $t('Se GitHub è bloccato, scarica da BISPED', 'If GitHub is blocked, download from BISPED') ?>
            <?php if (isset($mirrors[$lite->id ?? ''])): ?><a href="<?= $e($local($lite)) ?>">Lite</a><?php endif; ?>
            <?php if (isset($mirrors[$technician->id ?? ''])): ?><a href="<?= $e($local($technician)) ?>">Technician</a><?php endif; ?><br>
          <?php endif; ?>
          <?php if ($lite !== null): ?>
            <?= $t('Versione', 'Version') ?> <?= $e($lite->version) ?> · Windows 64 bit · <?= $e(Http::size($lite->size_bytes)) ?> ·
            <?php if (!$lite->code_signed): ?><?= $t('Anteprima senza firma digitale', 'Unsigned preview') ?> ·<?php endif; ?>
          <?php endif; ?>
          <?= $t(
            'Accetti <a href="terms.php?lang=it">Termini</a>, <a href="privacy.php?lang=it">Privacy</a> e <a href="cookie-policy.php?lang=it">Cookie</a>.',
            'Includes <a href="terms.php?lang=en">Terms</a>, <a href="privacy.php?lang=en">Privacy</a> &amp; <a href="cookie-policy.php?lang=en">Cookie Policy</a>.'
          ) ?>
        </p>
      </div>
      <div class="connection" role="img" aria-label="<?= $t('Il tuo computer e il tecnico si collegano dopo la tua autorizzazione.', 'Your computer connects to your technician after you approve the session.') ?>">
        <div class="connection-top"><img src="assets/birdesk-icon.svg" alt="" width="28" height="28"><strong>BIRDESK</strong><span><?= $t('Assistenza remota', 'Remote support') ?></span></div>
        <div class="connection-devices">
          <div class="device"><div class="monitor monitor-client"><div class="desktop-window"><i></i><i></i><i></i></div><div class="desktop-line"></div><div class="desktop-line short"></div></div><span class="monitor-stand"></span><strong><?= $t('Il tuo PC', 'Your PC') ?></strong><span>Birdesk Lite</span></div>
          <div class="connection-bridge"><span></span><b aria-hidden="true">✓</b><span></span></div>
          <div class="device"><div class="monitor monitor-technician"><div class="mini-screen"></div><div class="mini-toolbar"><i></i><i></i><i></i></div></div><span class="monitor-stand"></span><strong><?= $t('Il tuo tecnico', 'Technician') ?></strong><span>Technician</span></div>
        </div>
        <div class="permission"><b aria-hidden="true">✓</b><div><strong><?= $t('Il collegamento lo autorizzi tu.', 'You approve every connection.') ?></strong><span><?= $t('Cifratura end-to-end. Termini la sessione quando vuoi.', 'End-to-end encrypted. End the session anytime.') ?></span></div></div>
      </div>
    </section>

    <section id="come-funziona" class="how-section" aria-labelledby="how-title">
      <div class="section-heading"><p class="eyebrow"><?= $t('Da dove iniziare', 'Getting started') ?></p><h2 id="how-title"><?= $t('Tre passaggi. Zero configurazioni.', 'Three steps. Ready in seconds.') ?></h2></div>
      <ol class="steps">
        <li><span aria-hidden="true">1</span><div><h3><?= $t('Apri Birdesk Lite', 'Open Birdesk Lite') ?></h3><p><?= $t('Avvia il file scaricato con un clic, nessuna installazione richiesta.', 'Run the downloaded file with one click, no setup required.') ?></p></div></li>
        <li><span aria-hidden="true">2</span><div><h3><?= $t('Comunica ID e password', 'Share ID & password') ?></h3><p><?= $t('Copia il codice temporaneo generato e invialo al tuo tecnico.', 'Copy your generated one-time credentials and share them with support.') ?></p></div></li>
        <li><span aria-hidden="true">3</span><div><h3><?= $t('Autorizza la sessione', 'Approve the session') ?></h3><p><?= $t('Il controllo resta sempre nelle tue mani e puoi chiudere quando vuoi.', 'Control remains in your hands and ends the moment you close it.') ?></p></div></li>
      </ol>
    </section>

    <section id="prodotto" class="product-section" aria-labelledby="product-title">
      <div class="section-heading"><p class="eyebrow">BIRDESK &amp; SMARTASSIST</p><h2 id="product-title"><?= $t('Immediato per chi riceve aiuto.', 'Simple for customers.') ?> <span><?= $t('Completo per chi fa assistenza.', 'Engineered for support teams.') ?></span></h2><p><?= $t('Sviluppato da BISPED sulla gestione reale di oltre 20.000 clienti per integrare ticketing, laboratorio e desktop remoto — rilasciato gratuitamente e open source per tutti.', 'Built by BISPED across 20,000+ real customer workflows to integrate ticketing, repair management, and remote desktop — released free and open source for everyone.') ?></p></div>
      <div class="editions">
        <article class="edition edition-lite"><div class="edition-heading"><p class="tag"><?= $t('Per i clienti', 'For customers') ?></p><span class="edition-symbol" aria-hidden="true">L</span></div><h3>Birdesk Lite</h3><p><?= $t('Client portatile per ricevere supporto remoto sicuro sul tuo PC Windows.', 'Portable client to receive secure remote support on your Windows PC.') ?></p><a class="text-link" href="#downloads"><?= $t('Scarica Birdesk Lite', 'Download Birdesk Lite') ?></a></article>
        <article class="edition"><div class="edition-heading"><p class="tag"><?= $t('Per gli operatori', 'For operators') ?></p><span class="edition-symbol technician-symbol" aria-hidden="true">T</span></div><h3>Birdesk Technician</h3><p><?= $t('Per chi fa solo teleassistenza. Il pulsante SmartAssist apre il gestionale installato o ti guida al setup.', 'For remote support on its own. The SmartAssist button opens the installed app or guides you through setup.') ?></p><a class="text-link" href="#downloads"><?= $t('Scarica Birdesk Technician', 'Download Birdesk Technician') ?></a></article>
        <article class="edition"><div class="edition-heading"><p class="tag"><?= $t('Per il negozio', 'For your shop') ?></p><span class="edition-symbol technician-symbol" aria-hidden="true">S</span></div><h3>SmartAssist</h3><p><?= $t('Clienti, ticketing, riparazioni e Birdesk Technician completo in un unico setup Windows.', 'Customer records, ticketing, repairs and the full Birdesk Technician console in one Windows setup.') ?></p><a class="text-link" href="#downloads"><?= $t('Scarica SmartAssist', 'Download SmartAssist') ?></a></article>
      </div>
    </section>

    <section id="downloads" aria-labelledby="download-title">
      <div class="section-heading"><p class="eyebrow"><?= $t('Pacchetti ufficiali Windows', 'Official Windows packages') ?></p><h2 id="download-title"><?= $t('Tutte le edizioni.', 'All editions.') ?></h2>
        <p><?= $t('Se ricevi assistenza, ti basta aprire Lite. Per il banco del negozio scarica SmartAssist. Apri Teleassistenza per usare Technician. Se hai già un archivio su un altro PC del negozio, configura la LAN in Technician.', 'For support, just open Lite. For the shop counter, download SmartAssist and open Remote Support to use Technician. If your shop already has a server on another PC, configure LAN access in Technician.') ?></p>
      </div>
      <?php if ($releases === []): ?>
        <div class="card empty"><h3><?= $t('Stiamo aggiornando i pacchetti.', 'Updates in progress.') ?></h3>
          <p><?= $t('Al momento non ci sono file nel catalogo locale. Puoi scaricare le ultime build direttamente su GitHub.', 'No packages are currently listed in the local catalog. Visit GitHub Releases.') ?></p><a class="text-link" href="https://github.com/bispednet/birdesk/releases" rel="noopener noreferrer">GitHub Releases</a></div>
      <?php else: ?>
        <div class="downloads">
        <?php foreach ($releases as $release):
            $source = $catalog->artifact($release->source_id);
            $arch = ['x86_64' => '64 bit (x64)', 'aarch64' => 'ARM64', 'x86' => '32 bit (x86)'][$release->architecture];
            $mirror = $mirrors[$release->id] ?? null;
            $product = ['lite' => 'Birdesk Lite', 'technician' => 'Birdesk Technician', 'store' => 'SmartAssist'][$release->edition];
            $cardDesc = match ($release->edition) {
                'lite' => $t('Apri il file e comunica il tuo ID al tecnico che hai contattato. Per un intervento occasionale puoi usarlo senza installazione.', 'Open the file and share your ID with the technician you contacted. For a one-time support session, no installation is needed.'),
                'technician' => $t('Teleassistenza autonoma e postazioni LAN. Il pulsante SmartAssist riapre il gestionale o propone installazione e configurazione di rete.', 'Standalone remote support and LAN workstations. The SmartAssist button opens your workspace or offers installation and network setup.'),
                'store' => $t('Include Birdesk Technician. Se aggiorni SmartAssist, salva il lavoro e chiudi il gestionale prima di eseguire il setup sul PC che ospita i dati.', 'Includes Birdesk Technician. Before updating, save your work and close SmartAssist. Run setup on the PC hosting your shop data.'),
            };
            $isPreview = (($release->channel ?? 'stable') === 'preview');
        ?>
          <article class="card download" itemscope itemtype="https://schema.org/SoftwareApplication">
            <meta itemprop="operatingSystem" content="Windows 10, Windows 11 (x64)">
            <meta itemprop="applicationCategory" content="<?= $release->edition === 'store' ? 'BusinessApplication' : 'UtilitiesApplication' ?>">
            <meta itemprop="isAccessibleForFree" content="true">
            <meta itemprop="softwareVersion" content="<?= $e($release->version) ?>">
            <div class="card-badges">
              <p class="platform">Windows · <?= $e($arch) ?></p>
              <?php if ($isPreview): ?><span class="badge-tag"><?= $t('Anteprima', 'Release Candidate') ?></span><?php endif; ?>
            </div>
            <h3 itemprop="name"><?= $e($product) ?></h3>
            <p class="card-desc" itemprop="description"><?= $e($cardDesc) ?></p>
            <p class="version"><?= $t('Versione', 'Version') ?> <?= $e($release->version) ?> <span>· <?= $e(Http::size($release->size_bytes)) ?></span></p>
            <p class="date"><?= $t('Pubblicato il', 'Published on') ?> <time datetime="<?= $e($release->published_at) ?>"><?= $e(substr($release->published_at, 0, 10)) ?></time></p>
            <p class="date" data-signature="<?= $release->code_signed ? 'signed' : 'unsigned' ?>"><?= $release->code_signed
              ? $t('Firma digitale Windows presente', 'Windows digital signature present')
              : $t('Eseguibile senza firma digitale', 'Unsigned executable') ?></p>
            <a class="button" rel="noopener noreferrer" href="<?= $e($mirror ?? $local($release)) ?>"><?= $mirror
                ? $t('Scarica da GitHub', 'Download from GitHub')
                : $t('Scarica per Windows', 'Download for Windows') ?><span class="sr-only"> <?= $e($product . ', ' . $arch . ', ' . $release->version) ?></span></a>
            <?php if ($mirror): ?>
              <a class="text-link download-alternative" href="<?= $e($local($release)) ?>"><?= $t('Scarica dal server BISPED', 'Download from BISPED') ?><span class="sr-only"> <?= $e($product . ', ' . $arch . ', ' . $release->version) ?></span></a>
            <?php endif; ?>
            <details class="details"><summary><?= $t('SHA-256 e codice sorgente', 'SHA-256 & source code') ?></summary>
              <p class="hash"><span>SHA-256</span><code><?= $e($release->sha256) ?></code></p>
              <p><a href="https://github.com/bispednet/birdesk" rel="noopener noreferrer">GitHub</a> · <a href="https://github.com/bispednet/birdesk/releases" rel="noopener noreferrer">Releases</a> · <?= $e($source->license) ?> / MIT</p>
            </details>
          </article>
        <?php endforeach; ?>
        </div>
      <?php endif; ?>
      <p class="signing-line"><?= $t('Lo stato della firma Windows è indicato per ciascun file. Puoi confrontare il codice SHA-256 del download con quello riportato nella scheda.', 'Each file lists its Windows signature status. You can compare the SHA-256 hash of your download with the one on its card.') ?></p>
    </section>

    <aside class="notice"><strong><?= $t('Il controllo resta a te.', 'You stay in control.') ?></strong>
      <p><?= $t('Avvia una sessione solo con il tecnico che hai contattato. Puoi interrompere l’assistenza chiudendo la connessione dal programma.', 'Start a session only with the technician you contacted. You can stop assistance by closing the connection in the program.') ?></p>
    </aside>

    <footer class="site-footer">
      <div class="footer-grid">
        <div class="footer-col">
          <h4>BIRDESK</h4>
          <p><?= $t('Teleassistenza remota open source e gestionale SmartAssist per aziende, laboratori e privati.', 'Open-source remote desktop support and SmartAssist workspace.') ?></p>
        </div>
        <div class="footer-col">
          <h4><?= $t('Prodotti', 'Products') ?></h4>
          <ul>
            <li><a href="#downloads">Birdesk Lite</a></li>
            <li><a href="#downloads">Birdesk Technician</a></li>
            <li><a href="#downloads">SmartAssist</a></li>
            <li><a href="https://github.com/bispednet/birdesk" rel="noopener noreferrer">GitHub</a></li>
          </ul>
        </div>
        <div class="footer-col">
          <h4><?= $t('Legale', 'Legal') ?></h4>
          <ul>
            <li><a href="privacy.php?lang=<?= $lang ?>">Privacy Policy</a></li>
            <li><a href="cookie-policy.php?lang=<?= $lang ?>">Cookie Policy</a></li>
            <li><a href="terms.php?lang=<?= $lang ?>"><?= $t('Termini d’uso', 'Terms of Use') ?></a></li>
            <li><a href="https://github.com/bispednet/birdesk/blob/main/CODE_SIGNING_POLICY.md" rel="noopener noreferrer">Code Signing Policy</a></li>
          </ul>
        </div>
        <div class="footer-col">
          <h4><?= $t('Supporto', 'Support') ?></h4>
          <ul>
            <li><a href="https://bisped.net/" rel="noopener noreferrer">bisped.net</a></li>
            <li><a href="https://bisped.net/teleassistenza" rel="noopener noreferrer"><?= $t('Servizio teleassistenza', 'Remote support service') ?></a></li>
            <li><a href="tel:+39056531136">+39 0565 31136</a></li>
            <li><a href="mailto:negozio@bisped.net">negozio@bisped.net</a></li>
          </ul>
        </div>
      </div>
      <div class="footer-legal">
        <span>&copy; 2026 bisp&amp;d s.r.l. · REA LI-138175 · Cap. Soc. 100.000 &euro; i.v. · PEC bisped@pec.it</span>
        <span>IT / EN · Windows · AGPL-3.0 / MIT</span>
      </div>
    </footer>
  </main>

  <?= Http::renderCookieBanner('./', $lang) ?>
</body>
</html>
