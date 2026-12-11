<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

require_once __DIR__ . '/bootstrap.php';

use Bisped\Downloads\Http;

Http::headers();
if (!Http::allowedMethod()) { return; }
if (Http::handleConsent('./')) { return; }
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
$byEdition = [];
foreach ($catalog->releases() as $release) {
    $key = $release->edition . ':' . $release->platform . ':' . $release->architecture;
    $latest[$key] ??= $release;
    $byEdition[$release->edition] ??= $release;
}
$releases = array_values($latest);
$lite = $byEdition['lite'] ?? null;
$technician = $byEdition['technician'] ?? null;

$pageUrl = $english ? 'https://rd.bisped.net/?lang=en' : 'https://rd.bisped.net/';
$pageTitle = $t(
    'BIRDESK · Download Assistenza Remota Windows e SmartAssist',
    'BIRDESK · Free Windows Remote Desktop Support & SmartAssist'
);
$pageDescription = $t(
    'Scarica gratis Birdesk Lite per ricevere assistenza remota su Windows in un clic. Suite open source BISPED con console operatore e gestionale SmartAssist.',
    'Download Birdesk Lite free for instant consented remote support on Windows. Open-source remote desktop and SmartAssist repair-shop suite by BISPED.'
);
$ogImage = 'https://rd.bisped.net/assets/og-preview.png';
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
  <a class="skip" href="#edizioni"><?= $t('Vai ai download', 'Skip to downloads') ?></a>
  <main class="shell">
    <header class="topbar">
      <a class="brand" href="?lang=<?= $lang ?>" aria-label="BIRDESK · <?= $t('Pagina iniziale', 'Home') ?>">
        <img src="assets/birdesk-icon.svg" alt="" width="34" height="34">
        <span>birdesk</span>
      </a>
      <nav class="main-nav" aria-label="<?= $t('Navigazione principale', 'Main navigation') ?>">
        <a href="#come-funziona"><?= $t('Come funziona', 'How it works') ?></a>
        <a href="#perche"><?= $t('Caratteristiche', 'Features') ?></a>
        <a class="nav-download" href="#edizioni">Download</a>
      </nav>
      <nav class="languages" aria-label="<?= $t('Lingua', 'Language') ?>">
        <a href="?lang=it" lang="it" hreflang="it"<?= !$english ? ' aria-current="page"' : '' ?>>IT</a>
        <a href="?lang=en" lang="en" hreflang="en"<?= $english ? ' aria-current="page"' : '' ?>>EN</a>
      </nav>
    </header>

    <section class="hero-box" aria-labelledby="page-title">
      <h1 id="page-title"><?= $t('Scarica Birdesk per Windows', 'Download Birdesk for Windows') ?></h1>
      <p class="hero-lead"><?= $t('Assistenza remota gratuita e sicura. Nessuna installazione richiesta.', 'Free, secure remote support. No installation required.') ?></p>
      <?php if ($lite !== null): ?>
        <div class="cta-row">
          <a class="cta-primary" href="<?= $e('download.php?id=' . rawurlencode($lite->id) . '&lang=' . $lang) ?>">
            <span class="cta-title"><?= $t('Scarica Birdesk Lite', 'Download Birdesk Lite') ?></span>
            <span class="cta-sub"><?= $t('Ricevi assistenza · Gratis', 'Get support · Free') ?></span>
          </a>
          <?php if ($technician !== null): ?>
            <a class="cta-secondary" href="<?= $e('download.php?id=' . rawurlencode($technician->id) . '&lang=' . $lang) ?>">
              <span class="cta-title">Birdesk Technician</span>
              <span class="cta-sub"><?= $t('Console tecnico · Offri assistenza', 'Operator console · Give support') ?></span>
            </a>
          <?php endif; ?>
        </div>
        <p class="hero-meta"><?= $t('Versione', 'Version') ?> <?= $e($lite->version) ?> · Windows 10/11 (64 bit) · <?= $e(Http::size($lite->size_bytes)) ?> · Open Source</p>
      <?php else: ?>
        <div class="cta-row">
          <a class="cta-primary" href="https://github.com/bispednet/birdesk/releases" rel="noopener noreferrer">
            <span class="cta-title"><?= $t('Vai ai download su GitHub', 'Download from GitHub Releases') ?></span>
            <span class="cta-sub">Windows x64 · Open Source</span>
          </a>
        </div>
      <?php endif; ?>
      <p class="hero-legal"><?= $t(
        'Scaricando Birdesk accetti i <a href="terms.php?lang=it">Termini d’uso</a>, la <a href="privacy.php?lang=it">Privacy Policy</a> e la <a href="cookie-policy.php?lang=it">Cookie Policy</a>.',
        'By downloading Birdesk you agree to our <a href="terms.php?lang=en">Terms of Use</a>, <a href="privacy.php?lang=en">Privacy Policy</a>, and <a href="cookie-policy.php?lang=en">Cookie Policy</a>.'
      ) ?></p>
    </section>

    <section id="come-funziona" class="steps-band" aria-label="<?= $t('Come funziona in tre passaggi', 'How it works in three steps') ?>">
      <ol class="steps-row">
        <li><span aria-hidden="true">1</span><div><strong><?= $t('Apri Birdesk Lite', 'Open Birdesk Lite') ?></strong><p><?= $t('Avvia il file scaricato con un clic.', 'Run the file with one click, no setup needed.') ?></p></div></li>
        <li><span aria-hidden="true">2</span><div><strong><?= $t('Invia ID e password', 'Share ID &amp; password') ?></strong><p><?= $t('Copia il codice e comunicalo al tecnico.', 'Copy your session code and send it to support.') ?></p></div></li>
        <li><span aria-hidden="true">3</span><div><strong><?= $t('Approva l’accesso', 'Approve the session') ?></strong><p><?= $t('Il controllo resta tuo in ogni momento.', 'You approve access and can end it anytime.') ?></p></div></li>
      </ol>
    </section>

    <section id="perche" class="features-band" aria-labelledby="features-title">
      <div class="section-head">
        <p class="eyebrow">BIRDESK SUITE</p>
        <h2 id="features-title"><?= $t('Semplice per chi riceve aiuto. Completo per chi lavora.', 'Effortless for customers. Built for support teams.') ?></h2>
      </div>
      <div class="features-grid">
        <article class="feature-card">
          <h3><?= $t('Immediato', 'Instant Launch') ?></h3>
          <p><?= $t('Un singolo file portatile: lo apri quando serve e si chiude a fine sessione.', 'One portable file: open when needed, zero background clutter afterward.') ?></p>
        </article>
        <article class="feature-card">
          <h3><?= $t('Sicuro', 'End-to-End Encrypted') ?></h3>
          <p><?= $t('Connessioni cifrate, password temporanea ad ogni avvio e nessuna telemetria.', 'Encrypted sessions, one-time passwords on launch, and zero tracking.') ?></p>
        </article>
        <article class="feature-card">
          <h3><?= $t('Integrato con SmartAssist', 'Integrated Ticketing') ?></h3>
          <p><?= $t('Nasce nell’assistenza reale BISPED su oltre 20.000 clienti per unire ticketing, riparazioni e desktop remoto.', 'Built from BISPED’s daily support of 20,000+ customers, uniting ticketing, shop repairs, and remote desktop.') ?></p>
        </article>
        <article class="feature-card">
          <h3><?= $t('Libero e Open Source', 'Free &amp; Open Source') ?></h3>
          <p><?= $t('Codice pubblico su GitHub (AGPL-3.0 / MIT), gratuito per uso personale, aziende e laboratori.', 'Public source on GitHub (AGPL-3.0 / MIT), free for individuals, teams, and IT shops.') ?></p>
        </article>
      </div>
    </section>

    <section id="edizioni" class="editions-band" aria-labelledby="editions-title">
      <div class="section-head">
        <p class="eyebrow"><?= $t('TUTTI I PACCHETTI WINDOWS', 'ALL WINDOWS PACKAGES') ?></p>
        <h2 id="editions-title"><?= $t('Scegli la tua edizione.', 'Choose your edition.') ?></h2>
        <p><?= $t('Lite per i clienti, Technician per gli operatori, SmartAssist per il gestionale locale del negozio.', 'Lite for customers, Technician for operators, SmartAssist for local repair-shop management.') ?></p>
      </div>
      <?php if ($releases === []): ?>
        <div class="card"><p><?= $t('Nessun pacchetto presente nel catalogo locale. Consulta', 'No local packages listed right now. See') ?> <a href="https://github.com/bispednet/birdesk/releases" rel="noopener noreferrer">GitHub Releases</a>.</p></div>
      <?php else: ?>
        <div class="editions-grid">
        <?php foreach ($releases as $release):
            $source = $catalog->artifact($release->source_id);
            $arch = ['x86_64' => '64 bit (x64)', 'aarch64' => 'ARM64', 'x86' => '32 bit (x86)'][$release->architecture];
            $downloadUrl = 'download.php?id=' . rawurlencode($release->id) . '&lang=' . $lang;
            $product = ['lite' => 'Birdesk Lite', 'technician' => 'Birdesk Technician', 'store' => 'SmartAssist'][$release->edition];
            $desc = match ($release->edition) {
                'lite' => $t('Per ricevere assistenza remota in modo rapido e sicuro.', 'Quick client to receive consented remote assistance.'),
                'technician' => $t('Console desktop per operatori, rubrica e sessioni remote.', 'Operator desktop console for remote sessions and SmartAssist.'),
                'store' => $t('Gestionale locale per clienti, ticketing e riparazioni.', 'Local workspace for customer records, ticketing, and repairs.'),
            };
            $isPreview = (($release->channel ?? 'stable') === 'preview');
        ?>
          <article class="card edition-card" itemscope itemtype="https://schema.org/SoftwareApplication">
            <meta itemprop="operatingSystem" content="Windows 10, Windows 11 (x64)">
            <meta itemprop="applicationCategory" content="<?= $release->edition === 'store' ? 'BusinessApplication' : 'UtilitiesApplication' ?>">
            <meta itemprop="isAccessibleForFree" content="true">
            <meta itemprop="softwareVersion" content="<?= $e($release->version) ?>">
            <div class="card-badges">
              <p class="platform">Windows · <?= $e($arch) ?></p>
              <?php if ($isPreview): ?><span class="badge-tag"><?= $t('Anteprima', 'Release Candidate') ?></span><?php endif; ?>
            </div>
            <h3 itemprop="name"><?= $e($product) ?></h3>
            <p class="card-desc" itemprop="description"><?= $e($desc) ?></p>
            <p class="card-meta"><?= $t('Versione', 'Version') ?> <?= $e($release->version) ?> · <?= $e(Http::size($release->size_bytes)) ?> · <time datetime="<?= $e($release->published_at) ?>"><?= $e(substr($release->published_at, 0, 10)) ?></time></p>
            <a class="button" href="<?= $e($downloadUrl) ?>"><?= $t('Scarica', 'Download') ?><span class="sr-only"> <?= $e($product . ' ' . $release->version) ?></span></a>
            <details class="details"><summary><?= $t('SHA-256 e sorgenti', 'SHA-256 &amp; Source') ?></summary>
              <p class="hash"><span>SHA-256</span><code><?= $e($release->sha256) ?></code></p>
              <p><a href="https://github.com/bispednet/birdesk" rel="noopener noreferrer">GitHub</a> · <a href="https://github.com/bispednet/birdesk/releases" rel="noopener noreferrer">Releases</a> · <?= $e($source->license) ?> / MIT</p>
            </details>
          </article>
        <?php endforeach; ?>
        </div>
      <?php endif; ?>
      <p class="signing-line">Free code signing provided by <a href="https://signpath.io" rel="noopener noreferrer">SignPath.io</a>, certificate by <a href="https://signpath.org" rel="noopener noreferrer">SignPath Foundation</a> · <a href="https://github.com/bispednet/birdesk/blob/main/CODE_SIGNING_POLICY.md" rel="noopener noreferrer"><?= $t('Policy firma', 'Code Signing Policy') ?></a>.</p>
    </section>

    <footer class="site-footer">
      <div class="footer-grid">
        <div class="footer-col">
          <h4>BIRDESK</h4>
          <p><?= $t('Teleassistenza remota open source e gestionale SmartAssist per laboratori e imprese.', 'Open-source remote support and SmartAssist management suite.') ?></p>
        </div>
        <div class="footer-col">
          <h4><?= $t('Prodotti', 'Products') ?></h4>
          <ul>
            <li><a href="#edizioni">Birdesk Lite</a></li>
            <li><a href="#edizioni">Birdesk Technician</a></li>
            <li><a href="#edizioni">SmartAssist</a></li>
            <li><a href="https://github.com/bispednet/birdesk" rel="noopener noreferrer">GitHub</a></li>
          </ul>
        </div>
        <div class="footer-col">
          <h4><?= $t('Legale', 'Legal') ?></h4>
          <ul>
            <li><a href="privacy.php?lang=<?= $lang ?>"><?= $t('Privacy Policy', 'Privacy Policy') ?></a></li>
            <li><a href="cookie-policy.php?lang=<?= $lang ?>"><?= $t('Cookie Policy', 'Cookie Policy') ?></a></li>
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
        <span>IT / EN · Windows x64 · AGPL-3.0 / MIT</span>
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
      <a class="cookie-more" href="cookie-policy.php?lang=<?= $lang ?>"><?= $t('Cookie Policy', 'Cookie Policy') ?></a>
      <a class="cookie-accept" href="?consent=accept&amp;lang=<?= $lang ?>"><?= $t('Accetta', 'Accept') ?></a>
    </div>
  </aside>
  <?php endif; ?>
</body>
</html>
