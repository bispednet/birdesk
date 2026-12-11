<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

require_once __DIR__ . '/bootstrap.php';

use Bisped\Downloads\Http;

Http::headers();
if (!Http::allowedMethod()) { return; }
try {
    $catalog = Http::catalog();
} catch (Throwable $error) {
    Http::error(503, $error);
    return;
}
header('Content-Type: text/html; charset=utf-8');
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'HEAD') { return; }
$lang = Http::language();
$english = $lang === 'en';
$t = static fn(string $it, string $en): string => $english ? $en : $it;
$e = static fn(string $text): string => Http::escape($text);
$latest = [];
foreach ($catalog->releases() as $release) {
    $latest[$release->edition . ':' . $release->platform . ':' . $release->architecture] ??= $release;
}
$releases = array_values($latest);
?>
<!doctype html>
<html lang="<?= $lang ?>">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="<?= $t('BIRDESK, il software di assistenza remota BISPED. Scarica Lite, Technician e il gestionale SmartAssist per Windows.', 'BIRDESK, remote support software by BISPED. Download Lite, Technician and the SmartAssist workspace for Windows.') ?>">
  <meta name="theme-color" content="#d71124">
  <title>BIRDESK · <?= $t('Assistenza remota e download', 'Remote support and downloads') ?></title>
  <link rel="icon" href="assets/birdesk-icon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="assets/styles.css?v=<?= (int) filemtime(__DIR__ . '/assets/styles.css') ?>">
  <link rel="stylesheet" href="assets/product.css?v=<?= (int) filemtime(__DIR__ . '/assets/product.css') ?>">
</head>
<body>
  <a class="skip" href="#downloads"><?= $t('Vai ai download', 'Skip to downloads') ?></a>
  <main class="shell">
    <header class="topbar">
      <a class="brand" href="?lang=<?= $lang ?>" aria-label="BIRDESK · <?= $t('Pagina iniziale', 'Home') ?>"><img src="assets/birdesk-wordmark.svg" alt="BIRDESK · BISPED remote desktop" width="203" height="60"></a>
      <nav class="main-nav" aria-label="<?= $t('Navigazione principale', 'Main navigation') ?>">
        <a href="#prodotto"><?= $t('Il prodotto', 'The product') ?></a>
        <a href="#come-funziona"><?= $t('Come funziona', 'How it works') ?></a>
        <a class="nav-download" href="#downloads">Download</a>
      </nav>
      <nav class="languages" aria-label="<?= $t('Lingua', 'Language') ?>">
        <a href="?lang=it" lang="it" hreflang="it"<?= !$english ? ' aria-current="page"' : '' ?>>IT</a>
        <a href="?lang=en" lang="en" hreflang="en"<?= $english ? ' aria-current="page"' : '' ?>>EN</a>
      </nav>
    </header>
    <section class="intro hero" aria-labelledby="page-title">
      <div class="hero-copy">
        <p class="eyebrow"><?= $t('BISPED, anche da remoto', 'BISPED, wherever you are') ?></p>
        <h1 id="page-title"><?= $t('Il tuo tecnico.', 'Your technician.') ?> <span><?= $t('Anche a distanza.', 'Even at a distance.') ?></span></h1>
        <p class="lead"><?= $t('BIRDESK è il software di assistenza remota BISPED. Dal tuo PC al nostro tecnico, con una sessione che autorizzi tu.', 'BIRDESK is remote support software by BISPED. Connect your PC to your technician through a session you approve.') ?></p>
        <div class="hero-actions"><a class="button" href="#downloads"><?= $t('Vai ai download', 'Find your download') ?></a><a class="text-link" href="#come-funziona"><?= $t('Scopri come funziona', 'See how it works') ?></a></div>
        <p class="hero-note"><?= $t('Birdesk Lite per Windows · Assistenza su richiesta', 'Birdesk Lite for Windows · Support by arrangement') ?></p>
      </div>
      <div class="connection" role="img" aria-label="<?= $t('Il tuo computer e il tecnico BISPED si collegano dopo la tua autorizzazione.', 'Your computer connects to your BISPED technician after you approve the session.') ?>">
        <div class="connection-top"><img src="assets/birdesk-icon.svg" alt="" width="28" height="28"><strong>BIRDESK</strong><span><?= $t('Assistenza remota', 'Remote support') ?></span></div>
        <div class="connection-devices">
          <div class="device"><div class="monitor monitor-client"><div class="desktop-window"><i></i><i></i><i></i></div><div class="desktop-line"></div><div class="desktop-line short"></div></div><span class="monitor-stand"></span><strong><?= $t('Il tuo PC', 'Your PC') ?></strong><span>Birdesk Lite</span></div>
          <div class="connection-bridge"><span></span><b aria-hidden="true">✓</b><span></span></div>
          <div class="device"><div class="monitor monitor-technician"><div class="mini-screen"></div><div class="mini-toolbar"><i></i><i></i><i></i></div></div><span class="monitor-stand"></span><strong><?= $t('Il tuo tecnico', 'Your technician') ?></strong><span>BISPED</span></div>
        </div>
        <div class="permission"><b aria-hidden="true">✓</b><div><strong><?= $t('Il collegamento lo autorizzi tu.', 'You approve the connection.') ?></strong><span><?= $t('Una persona al tuo fianco. Anche da qui.', 'A person by your side. From wherever you are.') ?></span></div></div>
      </div>
    </section>
    <section id="prodotto" class="product-section" aria-labelledby="product-title">
      <div class="section-heading"><p class="eyebrow">BIRDESK</p><h2 id="product-title"><?= $t('Un programma per te.', 'One app for you.') ?> <span><?= $t('Gli strumenti per il tecnico.', 'The tools for your technician.') ?></span></h2><p><?= $t('Due edizioni, pensate per le due parti della stessa assistenza.', 'Two editions, designed for the two sides of the same support session.') ?></p></div>
      <div class="editions">
        <article class="edition edition-lite"><div class="edition-heading"><p class="tag"><?= $t('Per i clienti', 'For customers') ?></p><span class="edition-symbol" aria-hidden="true">L</span></div><h3>Birdesk Lite</h3><p><?= $t('Il client per ricevere assistenza sul tuo computer. Aprilo quando te lo chiede il tecnico, comunica il tuo ID e autorizza il collegamento.', 'The client for receiving support on your computer. Open it when your technician asks, share your ID and approve the connection.') ?></p><a class="text-link" href="#downloads"><?= $t('Download per Windows', 'Windows downloads') ?></a></article>
        <article class="edition"><div class="edition-heading"><p class="tag"><?= $t('Per gli operatori', 'For operators') ?></p><span class="edition-symbol technician-symbol" aria-hidden="true">T</span></div><h3>Birdesk Technician</h3><p><?= $t('La postazione di lavoro dei tecnici BISPED, con gli strumenti per avviare e gestire le sessioni di assistenza.', 'The BISPED technician workspace, with the tools to start and manage support sessions.') ?></p><a class="text-link" href="#downloads"><?= $t('Download per Windows', 'Windows downloads') ?></a></article>
        <article class="edition"><div class="edition-heading"><p class="tag"><?= $t('Per il negozio', 'For your shop') ?></p><span class="edition-symbol technician-symbol" aria-hidden="true">S</span></div><h3>SmartAssist</h3><p><?= $t('Il gestionale per clienti e interventi. Si installa sul tuo PC e parte con un database nuovo, senza dati di altri negozi.', 'The workspace for customers and repairs. Install it on your PC and start with a new database, without another shop’s data.') ?></p><a class="text-link" href="#downloads"><?= $t('Download del gestionale', 'Download the workspace') ?></a></article>
      </div>
    </section>
    <section id="come-funziona" class="how-section" aria-labelledby="how-title">
      <div class="section-heading"><p class="eyebrow"><?= $t('Da dove iniziare', 'Getting started') ?></p><h2 id="how-title"><?= $t('Tre passaggi. Una persona che ti aiuta.', 'Three steps. A person ready to help.') ?></h2></div>
      <ol class="steps">
        <li><span aria-hidden="true">1</span><div><h3><?= $t('Apri Birdesk Lite', 'Open Birdesk Lite') ?></h3><p><?= $t('Scarica la versione adatta al tuo PC e apri il programma quando te lo chiede il tecnico.', 'Download the version for your PC and open the app when your technician asks.') ?></p></div></li>
        <li><span aria-hidden="true">2</span><div><h3><?= $t('Comunica il tuo ID', 'Share your ID') ?></h3><p><?= $t('Condividi il codice con il tecnico BISPED con cui hai concordato l’intervento.', 'Share the code with the BISPED technician you have arranged support with.') ?></p></div></li>
        <li><span aria-hidden="true">3</span><div><h3><?= $t('Autorizza la sessione', 'Approve the session') ?></h3><p><?= $t('Consenti l’accesso quando richiesto. Puoi terminare la connessione dal programma.', 'Allow access when requested. You can end the connection from the app.') ?></p></div></li>
      </ol>
    </section>
    <section id="downloads" aria-labelledby="download-title">
      <div class="section-heading"><p class="eyebrow"><?= $t('Il punto di partenza', 'Start here') ?></p><h2 id="download-title"><?= $t('Scegli il tuo download.', 'Choose your download.') ?></h2>
        <p><?= $t('Lite per ricevere assistenza, Technician per i tecnici, SmartAssist per gestire il negozio.', 'Lite to receive support, Technician for technicians, SmartAssist to manage your shop.') ?></p>
      </div>
      <?php if ($releases === []): ?>
        <div class="card empty"><h3><?= $t('Stiamo preparando il download.', 'Your download is being prepared.') ?></h3>
          <p><?= $t('Non è ancora presente una versione pubblicata. Contatta il tuo tecnico per organizzare l’assistenza.', 'No version has been published yet. Contact your technician to arrange support.') ?></p><a class="text-link" href="tel:+39056531136"><?= $t('Chiama BISPED', 'Call BISPED') ?> · 0565 31136</a></div>
      <?php else: ?>
        <div class="downloads">
        <?php foreach ($releases as $release):
            $source = $catalog->artifact($release->source_id);
            $arch = ['x86_64' => '64 bit (x64)', 'aarch64' => 'ARM64', 'x86' => '32 bit (x86)'][$release->architecture];
            $downloadUrl = 'download.php?id=' . rawurlencode($release->id) . '&lang=' . $lang;
            $product = ['lite' => 'Birdesk Lite', 'technician' => 'Birdesk Technician', 'store' => 'SmartAssist'][$release->edition];
        ?>
          <article class="card download">
            <p class="platform">Windows · <?= $e($arch) ?></p>
            <h3><?= $e($product) ?></h3>
            <?php if ($release->edition === 'store'): ?><p><?= $t('Database nuovo alla prima installazione. Nessun dato cliente incluso.', 'A new database on first installation. No customer data included.') ?></p><?php endif; ?>
            <?php if (($release->channel ?? 'stable') === 'preview'): ?><p class="release-note"><?= $t('Versione di anteprima.', 'Preview version.') ?><?php if (!$release->code_signed): ?> <?= $t('Non firmata digitalmente: Windows può mostrare un avviso sull’editore.', 'Not digitally signed: Windows may show a publisher warning.') ?><?php endif; ?></p><?php endif; ?>
            <p class="version"><?= $t('Versione', 'Version') ?> <?= $e($release->version) ?> <span>· <?= $e(Http::size($release->size_bytes)) ?></span></p>
            <p class="date"><?= $t('Pubblicato il', 'Published on') ?> <time datetime="<?= $e($release->published_at) ?>"><?= $e(substr($release->published_at, 0, 10)) ?></time></p>
            <a class="button" href="<?= $e($downloadUrl) ?>"><?= $t('Scarica per Windows', 'Download for Windows') ?><span class="sr-only"> <?= $e($product . ', ' . $arch . ', ' . $release->version) ?></span></a>
            <details class="details"><summary><?= $t('Verifica e codice sorgente', 'Verification and source code') ?></summary>
              <p><?= $t('Il file è verificato tramite SHA-256 prima del download. Puoi confrontare questo valore dopo averlo scaricato.', 'The file is checked with SHA-256 before download. You can compare this value after downloading.') ?></p>
              <p class="hash"><span>SHA-256</span><code><?= $e($release->sha256) ?></code></p>
              <p><a href="https://github.com/bispednet/birdesk" rel="noopener noreferrer"><?= $t('Codice sorgente su GitHub', 'Source code on GitHub') ?></a></p>
              <p class="license"><?= $e($source->license) ?> · <?= $t('Repository pubblico del progetto.', 'Public project repository.') ?></p>
            </details>
          </article>
        <?php endforeach; ?>
        </div>
      <?php endif; ?>
      <p class="release-note"><?= $t('Firma gratuita open source: ', '') ?>Free code signing provided by <a href="https://signpath.io" rel="noopener noreferrer">SignPath.io</a>, certificate by <a href="https://signpath.org" rel="noopener noreferrer">SignPath Foundation</a> · <a href="https://github.com/bispednet/birdesk/blob/main/CODE_SIGNING_POLICY.md" rel="noopener noreferrer"><?= $t('Policy firma', 'Code Signing Policy') ?></a> · <a href="privacy.php?lang=<?= $lang ?>"><?= $t('Informativa privacy', 'Privacy Policy') ?></a>.</p>
    </section>
    <aside class="notice"><strong><?= $t('Il controllo resta a te.', 'You stay in control.') ?></strong>
      <p><?= $t('Avvia una sessione solo con il tecnico che hai contattato. Puoi interrompere l’assistenza chiudendo la connessione dal programma.', 'Start a session only with the technician you contacted. You can stop assistance by closing the connection in the program.') ?></p>
    </aside>
    <footer><div><strong>BIRDESK</strong><span><?= $t('L’assistenza remota di BISPED.', 'Remote support by BISPED.') ?></span></div><a href="tel:+39056531136">BISPED · 0565 31136</a><a href="privacy.php?lang=<?= $lang ?>">Privacy</a><span>IT / EN · Windows</span></footer>
  </main>
</body>
</html>
