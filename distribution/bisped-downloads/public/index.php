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

$pageUrl = $english ? 'https://rd.bisped.net/?lang=en' : 'https://rd.bisped.net/';
$pageTitle = $t(
    'BIRDESK · Assistenza remota, ticketing e SmartAssist — BISPED Piombino',
    'BIRDESK · Open-Source Remote Support, Ticketing & SmartAssist — BISPED'
);
$pageDescription = $t(
    'Software gratuito e open source per teleassistenza Windows e gestione negozio SmartAssist. Sviluppato da BISPED Piombino (oltre 20.000 clienti) per ticketing, assistenza remota e laboratori IT, aperto a tutti.',
    'Free, open-source Windows remote desktop support, ticketing, and SmartAssist repair-shop suite. Built by BISPED Piombino (20,000+ customers) and released publicly for everyone.'
);
$ogImage = 'https://rd.bisped.net/assets/og-preview.png';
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
  <meta property="og:image:alt" content="BIRDESK remote desktop support and SmartAssist workspace by BISPED Piombino">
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
    <header class="topbar">
      <a class="brand" href="?lang=<?= $lang ?>" aria-label="BIRDESK · <?= $t('Pagina iniziale', 'Home') ?>"><img src="assets/birdesk-wordmark.svg" alt="BIRDESK · BISPED remote desktop" width="203" height="60"></a>
      <nav class="main-nav" aria-label="<?= $t('Navigazione principale', 'Main navigation') ?>">
        <a href="#prodotto"><?= $t('Il prodotto', 'Suite') ?></a>
        <a href="#bisped"><?= $t('Il progetto', 'About') ?></a>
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
        <p class="eyebrow"><?= $t('BISPED PIOMBINO · OPEN SOURCE', 'BISPED PIOMBINO · OPEN SOURCE') ?></p>
        <h1 id="page-title"><?= $t('Assistenza remota.', 'Remote support.') ?> <span><?= $t('Semplice e aperta.', 'Fast, private, open.') ?></span></h1>
        <p class="lead"><?= $t('BIRDESK è la piattaforma gratuita e open source creata da BISPED per l’assistenza desktop, il ticketing e la gestione del laboratorio. Dal nostro negozio fisico a Piombino, libera per chiunque voglia usarla.', 'BIRDESK is the free, open-source platform built by BISPED for consented remote desktop support, ticketing, and repair-shop management. Born in our physical IT shop in Piombino, Italy, and shared openly with everyone.') ?></p>
        <div class="hero-actions"><a class="button" href="#downloads"><?= $t('Vai ai download', 'Download for Windows') ?></a><a class="text-link" href="#come-funziona"><?= $t('Scopri come funziona', 'See how it works') ?></a></div>
        <p class="hero-note"><?= $t('Windows x64 · Zero telemetria · Codice sorgente pubblico su GitHub', 'Windows x64 · Zero telemetry · Public source code on GitHub') ?></p>
      </div>
      <div class="connection" role="img" aria-label="<?= $t('Il tuo computer e il tecnico si collegano dopo la tua autorizzazione.', 'Your computer connects to your technician after you approve the session.') ?>">
        <div class="connection-top"><img src="assets/birdesk-icon.svg" alt="" width="28" height="28"><strong>BIRDESK</strong><span><?= $t('Assistenza remota cifrata', 'Encrypted remote support') ?></span></div>
        <div class="connection-devices">
          <div class="device"><div class="monitor monitor-client"><div class="desktop-window"><i></i><i></i><i></i></div><div class="desktop-line"></div><div class="desktop-line short"></div></div><span class="monitor-stand"></span><strong><?= $t('Il tuo PC', 'Your PC') ?></strong><span>Birdesk Lite</span></div>
          <div class="connection-bridge"><span></span><b aria-hidden="true">✓</b><span></span></div>
          <div class="device"><div class="monitor monitor-technician"><div class="mini-screen"></div><div class="mini-toolbar"><i></i><i></i><i></i></div></div><span class="monitor-stand"></span><strong><?= $t('Il tuo tecnico', 'Technician') ?></strong><span>Technician &amp; SmartAssist</span></div>
        </div>
        <div class="permission"><b aria-hidden="true">✓</b><div><strong><?= $t('Il collegamento lo autorizzi tu.', 'You stay in control of every session.') ?></strong><span><?= $t('Sessioni cifrate end-to-end, nessuna installazione obbligatoria per ricevere aiuto.', 'End-to-end encrypted sessions with one-time approval.') ?></span></div></div>
      </div>
    </section>

    <section id="prodotto" class="product-section" aria-labelledby="product-title">
      <div class="section-heading"><p class="eyebrow">BIRDESK &amp; SMARTASSIST</p><h2 id="product-title"><?= $t('Un programma per te.', 'Built for customers.') ?> <span><?= $t('Un ecosistema completo per chi fa assistenza.', 'Engineered for support teams and repair shops.') ?></span></h2><p><?= $t('Tre applicazioni integrate e gratuite: dalla richiesta rapida sul PC del cliente fino al ticketing e alla scheda intervento in negozio.', 'Three cohesive open-source applications covering instant client support, operator consoles, and local repair-shop ticketing.') ?></p></div>
      <div class="editions">
        <article class="edition edition-lite"><div class="edition-heading"><p class="tag"><?= $t('Per i clienti', 'For customers') ?></p><span class="edition-symbol" aria-hidden="true">L</span></div><h3>Birdesk Lite</h3><p><?= $t('Il client leggero per ricevere assistenza remota sul tuo PC. Lo apri al volo senza configurazioni, comunichi ID e password monouso al tecnico e approvi il collegamento.', 'Lightweight client to receive remote support. Launch without setup, share your one-time ID and password, and approve the connection.') ?></p><a class="text-link" href="#downloads"><?= $t('Scarica Birdesk Lite', 'Download Birdesk Lite') ?></a></article>
        <article class="edition"><div class="edition-heading"><p class="tag"><?= $t('Per gli operatori', 'For technicians') ?></p><span class="edition-symbol technician-symbol" aria-hidden="true">T</span></div><h3>Birdesk Technician</h3><p><?= $t('La console desktop completa per operatori e laboratori: connessione rapida agli ID clienti, gestione sessioni remote, trasferimento file e integrazione diretta con SmartAssist.', 'The operator desktop console: instant customer connection, file transfer, remote display adaptation, and direct SmartAssist workflow integration.') ?></p><a class="text-link" href="#downloads"><?= $t('Scarica Birdesk Technician', 'Download Birdesk Technician') ?></a></article>
        <article class="edition"><div class="edition-heading"><p class="tag"><?= $t('Per il negozio', 'For repair shops') ?></p><span class="edition-symbol technician-symbol" aria-hidden="true">S</span></div><h3>SmartAssist</h3><p><?= $t('Il gestionale locale per anagrafica clienti, ticketing, schede di riparazione e tracciamento interventi. Funziona su singolo PC o server LAN aziendale.', 'Local management workspace for customer records, service tickets, repair orders, and shop operations on a single PC or LAN server.') ?></p><a class="text-link" href="#downloads"><?= $t('Scarica SmartAssist', 'Download SmartAssist') ?></a></article>
      </div>
    </section>

    <section id="bisped" class="story-section" aria-labelledby="story-title">
      <div class="section-heading">
        <p class="eyebrow"><?= $t('DAL NEGOZIO AL CODICE APERTO', 'FROM OUR SHOP TO THE COMMUNITY') ?></p>
        <h2 id="story-title"><?= $t('Creato da BISPED Piombino per i nostri oltre 20.000 clienti.', 'Built by BISPED Piombino for 20,000+ real customers.') ?> <span><?= $t('Pubblicato gratuitamente per tutti.', 'Released free and open source for everyone.') ?></span></h2>
        <p><?= $t('Nel nostro punto vendita e centro assistenza di Piombino gestiamo ogni giorno riparazioni hardware, smartphone, aziende e teleassistenza. Abbiamo sviluppato Birdesk e SmartAssist per unire ticketing, gestionale del laboratorio e desktop remoto in uno strumento affidabile, e lo mettiamo a disposizione di tutta la comunità.', 'Inside our physical IT, smartphone, and technical support store in Piombino, Italy, we handle thousands of customer repairs and remote support sessions. We built Birdesk and SmartAssist to integrate ticketing, shop workflow, and encrypted remote desktop — and made the full software publicly available for everyone.') ?></p>
      </div>
      <div class="story-grid">
        <article class="story-stat">
          <strong>20.000+</strong>
          <h3><?= $t('Clienti serviti da BISPED', 'Customers served by BISPED') ?></h3>
          <p><?= $t('Software progettato su flussi reali di banco, laboratorio, ticketing e teleassistenza per privati e imprese.', 'Battle-tested around daily front-desk intake, workshop repairs, ticketing, and remote support for home users and businesses.') ?></p>
        </article>
        <article class="story-stat">
          <strong><?= $t('Ticketing &amp; CRM', 'Ticketing &amp; CRM') ?></strong>
          <h3><?= $t('Integrato con il gestionale', 'Integrated with SmartAssist') ?></h3>
          <p><?= $t('Schede di riparazione, storico interventi, tracking clienti e avvio diretto della sessione remota dalla stessa postazione.', 'Repair tickets, customer history, public status tracking, and direct remote session launch from one workstation.') ?></p>
        </article>
        <article class="story-stat">
          <strong>100% Open Source</strong>
          <h3><?= $t('Gratuito per tutti', 'Free for everyone') ?></h3>
          <p><?= $t('Nessun abbonamento nascosto o lock-in. Usa i nostri pacchetti oppure compila e ospita il tuo server in autonomia.', 'No subscription lock-in or hidden telemetry. Use our free downloads or self-host your own relay and management stack.') ?></p>
          <p class="story-links"><a class="text-link" href="https://bisped.net/" rel="noopener noreferrer"><?= $t('Sito BISPED Piombino', 'Visit BISPED Piombino') ?></a> · <a class="text-link" href="https://bisped.net/teleassistenza" rel="noopener noreferrer"><?= $t('Servizio teleassistenza', 'Remote support service') ?></a></p>
        </article>
      </div>
    </section>

    <section id="come-funziona" class="how-section" aria-labelledby="how-title">
      <div class="section-heading"><p class="eyebrow"><?= $t('DA DOVE INIZIARE', 'GETTING STARTED') ?></p><h2 id="how-title"><?= $t('Tre passaggi per ricevere assistenza.', 'Three steps to start a support session.') ?></h2></div>
      <ol class="steps">
        <li><span aria-hidden="true">1</span><div><h3><?= $t('Apri Birdesk Lite', 'Open Birdesk Lite') ?></h3><p><?= $t('Scarica e avvia Birdesk Lite sul tuo PC Windows quando concordi la sessione con il tecnico.', 'Download and launch Birdesk Lite on your Windows PC when scheduled with your technician.') ?></p></div></li>
        <li><span aria-hidden="true">2</span><div><h3><?= $t('Invia ID e password', 'Share ID &amp; one-time password') ?></h3><p><?= $t('Copia con un clic il tuo ID e la password temporanea e comunicali all’operatore.', 'Copy your Device ID and temporary password in one click and share them with your technician.') ?></p></div></li>
        <li><span aria-hidden="true">3</span><div><h3><?= $t('Autorizza e controlla', 'Approve and stay in control') ?></h3><p><?= $t('La connessione si avvia solo con il tuo consenso e puoi terminarla in qualunque istante.', 'The session runs only with your approval and can be ended at any moment from your screen.') ?></p></div></li>
      </ol>
    </section>

    <section id="downloads" aria-labelledby="download-title">
      <div class="section-heading"><p class="eyebrow"><?= $t('DOWNLOAD UFFICIALI', 'OFFICIAL DOWNLOADS') ?></p><h2 id="download-title"><?= $t('Scegli il tuo pacchetto.', 'Choose your download.') ?></h2>
        <p><?= $t('Lite per i clienti in teleassistenza, Technician per gli operatori, SmartAssist per il gestionale in negozio.', 'Lite to receive remote support, Technician for support operators, SmartAssist for repair-shop ticketing and management.') ?></p>
      </div>
      <?php if ($releases === []): ?>
        <div class="card empty"><h3><?= $t('Stiamo preparando i pacchetti.', 'Downloads are being updated.') ?></h3>
          <p><?= $t('Nessuna release pubblicata in questo momento. Contatta BISPED o visita la pagina su GitHub Releases.', 'No published release is currently listed. Check back shortly or visit GitHub Releases.') ?></p><a class="text-link" href="https://github.com/bispednet/birdesk/releases" rel="noopener noreferrer">GitHub Releases</a></div>
      <?php else: ?>
        <div class="downloads">
        <?php foreach ($releases as $release):
            $source = $catalog->artifact($release->source_id);
            $arch = ['x86_64' => '64 bit (x64)', 'aarch64' => 'ARM64', 'x86' => '32 bit (x86)'][$release->architecture];
            $downloadUrl = 'download.php?id=' . rawurlencode($release->id) . '&lang=' . $lang;
            $product = ['lite' => 'Birdesk Lite', 'technician' => 'Birdesk Technician', 'store' => 'SmartAssist'][$release->edition];
            $cardDescription = match ($release->edition) {
                'lite' => $t('Client rapido per ricevere supporto remoto autorizzato sul tuo PC Windows.', 'Quick support client for customers to receive approved remote assistance on Windows.'),
                'technician' => $t('Console desktop operatore per avviare sessioni remote e collegarsi al gestionale.', 'Operator desktop console for remote support sessions and SmartAssist integration.'),
                'store' => $t('Gestionale per clienti, ticketing e riparazioni. Funziona in locale sul tuo PC o sulla rete del negozio.', 'Workspace for customers, ticketing, and repairs. Runs locally on your PC or over your shop LAN.'),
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
              <?php if ($isPreview): ?><span class="badge-preview"><?= $t('Anteprima', 'Release Candidate') ?></span><?php endif; ?>
            </div>
            <h3 itemprop="name"><?= $e($product) ?></h3>
            <p class="card-desc" itemprop="description"><?= $e($cardDescription) ?></p>
            <p class="version"><?= $t('Versione', 'Version') ?> <?= $e($release->version) ?> <span>· <?= $e(Http::size($release->size_bytes)) ?></span></p>
            <p class="date"><?= $t('Pubblicato il', 'Published on') ?> <time datetime="<?= $e($release->published_at) ?>"><?= $e(substr($release->published_at, 0, 10)) ?></time></p>
            <a class="button" href="<?= $e($downloadUrl) ?>"><?= $t('Scarica per Windows', 'Download for Windows') ?><span class="sr-only"> <?= $e($product . ', ' . $arch . ', ' . $release->version) ?></span></a>
            <details class="details"><summary><?= $t('Verifica integrità e sorgenti', 'Integrity checksum &amp; source code') ?></summary>
              <p class="hash"><span>SHA-256</span><code><?= $e($release->sha256) ?></code></p>
              <p><a href="https://github.com/bispednet/birdesk" rel="noopener noreferrer"><?= $t('Codice sorgente su GitHub', 'Source code on GitHub') ?></a> · <a href="https://github.com/bispednet/birdesk/releases" rel="noopener noreferrer">GitHub Releases</a></p>
              <p class="license"><?= $e($source->license) ?> / MIT</p>
            </details>
          </article>
        <?php endforeach; ?>
        </div>
      <?php endif; ?>
      <p class="signing-note">Free code signing provided by <a href="https://signpath.io" rel="noopener noreferrer">SignPath.io</a>, certificate by <a href="https://signpath.org" rel="noopener noreferrer">SignPath Foundation</a> · <a href="https://github.com/bispednet/birdesk/blob/main/CODE_SIGNING_POLICY.md" rel="noopener noreferrer"><?= $t('Policy firma', 'Code Signing Policy') ?></a> · <a href="privacy.php?lang=<?= $lang ?>"><?= $t('Privacy Policy', 'Privacy Policy') ?></a>.</p>
    </section>

    <aside class="notice"><strong><?= $t('Il controllo resta sempre a te.', 'Security &amp; transparency.') ?></strong>
      <p><?= $t('Avvia una sessione solo con il tecnico che hai contattato. Nessun accesso non richiesto: puoi chiudere il collegamento in qualsiasi momento.', 'Only share your ID and temporary password with a technician you contacted. Every session requires your explicit consent and stops the moment you close it.') ?></p>
    </aside>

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
