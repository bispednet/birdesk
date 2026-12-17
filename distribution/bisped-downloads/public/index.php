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
    if ($release->architecture === 'x86_64') { $byEdition[$release->edition] ??= $release; }
}
// The catalogue is chronological. Keep customer, technician and shop in a fixed order.
$releases = array_values($latest);
$order = ['lite' => 0, 'technician' => 1, 'store' => 2];
usort($releases, static fn($a, $b) => $order[$a->edition] <=> $order[$b->edition]);
$products = ['lite' => 'Birdesk Lite', 'technician' => 'Birdesk Technician', 'store' => 'SmartAssist'];
$architectures = ['x86_64' => 'x64', 'aarch64' => 'ARM64', 'x86' => 'x86'];
$commonArch = count(array_unique(array_column($releases, 'architecture'))) === 1;
$versionLabel = static fn(stdClass $r): string =>
    (($r->channel ?? 'stable') === 'preview' ? $t('Anteprima ', 'Preview ') : '') . $r->version;
$versions = array_unique(array_map($versionLabel, $releases));
$commonVersion = count($versions) === 1;
$download = $t('Scarica', 'Download');
$manual = $english ? 'manual/' : 'manuale/';
$mirrors = GitHubMirror::links($config['storage_dir'], $releases);
$local = static fn(stdClass $release): string =>
    'download.php?id=' . rawurlencode($release->id) . ($english ? '&lang=en' : '');

$pageUrl = $english ? 'https://rd.bisped.net/?lang=en' : 'https://rd.bisped.net/';
$pageTitle = $t('Birdesk e SmartAssist per Windows | Download', 'Birdesk and SmartAssist for Windows | Downloads');
$pageDescription = $t(
    'Scarica Birdesk Lite per ricevere assistenza remota, Birdesk Technician per offrirla o SmartAssist per gestire il laboratorio.',
    'Download Birdesk Lite to get remote support, Birdesk Technician to provide it or SmartAssist to manage your repair shop.'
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
  <meta property="og:image:alt" content="Birdesk · SmartAssist · BISPED">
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
        ['href' => $manual, 'label' => $t('Manuale', 'Manual')],
        ['href' => '#downloads', 'label' => $t('Download', 'Downloads'), 'class' => 'nav-download'],
    ]) ?>

    <section class="hero" aria-labelledby="page-title">
      <div class="hero-copy">
        <h1 id="page-title"><?= $t('Assistenza remota', 'Remote support') ?></h1>
        <p class="lead"><?= $t('Con Birdesk Lite ricevi assistenza sul tuo PC Windows senza installare nulla.', 'Get help on your Windows PC with Birdesk Lite. No installation needed.') ?></p>
        <div class="hero-actions">
          <?php foreach (['lite', 'technician'] as $edition):
              $r = $byEdition[$edition] ?? null;
              if (!$r) { continue; }
              $primary = $edition === 'lite';
              $label = ($primary ? $download . ' ' : '') . $products[$edition];
          ?>
          <div class="action">
            <a class="button<?= $primary ? '' : ' button-secondary' ?>" rel="noopener noreferrer"
               aria-label="<?= $e($download . ' ' . $products[$edition] . ' (Windows x64)') ?>"
               href="<?= $e($mirrors[$r->id] ?? $local($r)) ?>">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg>
              <?= $e($label) ?>
            </a>
            <?php if (!$r->code_signed): ?><small class="unsigned"><?= $t('Senza firma digitale', 'Unsigned executable') ?></small><?php endif; ?>
          </div>
          <?php endforeach; ?>
          <?php if (!$byEdition): ?>
            <a class="button" href="#downloads"><?= $t('Vai ai download', 'View downloads') ?></a>
          <?php endif; ?>
        </div>
      </div>
      <section id="come-funziona" aria-labelledby="how-title">
        <h2 id="how-title"><?= $t('Come funziona', 'How it works') ?></h2>
        <ol class="steps">
          <li><span aria-hidden="true">1</span><div><?= $t('Apri <strong>Birdesk Lite</strong>.', 'Open <strong>Birdesk Lite</strong>.') ?></div></li>
          <li><span aria-hidden="true">2</span><div><?= $t('Comunica ID e password monouso <strong>solo al tecnico che hai contattato</strong>.', 'Share your ID and one-time password <strong>only with the technician you contacted</strong>.') ?></div></li>
          <li><span aria-hidden="true">3</span><div><?= $t('Al termine, chiudi la connessione in Birdesk.', 'When you’re done, end the session in Birdesk.') ?></div></li>
        </ol>
      </section>
    </section>

    <section id="downloads" aria-labelledby="download-title">
      <div class="download-heading" id="prodotto">
        <h2 id="download-title"><?= $t('Download per Windows', 'Windows downloads') ?><?= $commonArch ? ' ' . $architectures[$releases[0]->architecture] : '' ?></h2>
        <?php if ($commonVersion): ?><span><?= $e($versions[0]) ?></span><?php endif; ?>
      </div>
      <?php if (!$releases): ?>
        <p class="empty"><?= $t('Download temporaneamente non disponibili.', 'Downloads are temporarily unavailable.') ?>
          <a href="https://github.com/bispednet/birdesk/releases" rel="noopener noreferrer"><?= $t('Vedi le versioni su GitHub', 'See releases on GitHub') ?></a>
        </p>
      <?php else: ?>
        <div class="downloads">
        <?php foreach ($releases as $release):
            $source = $catalog->artifact($release->source_id);
            $arch = $architectures[$release->architecture];
            $mirror = $mirrors[$release->id] ?? null;
            $product = $products[$release->edition];
            $isStore = $release->edition === 'store';
            $icon = $isStore ? 'smartassist' : 'birdesk';
            $description = match ($release->edition) {
                'lite' => $t('Per ricevere assistenza sul tuo PC.', 'Get help on your PC.'),
                'technician' => $t('Per collegarti ai PC dei clienti.', 'Connect to your customers’ PCs.'),
                'store' => $t('Per gestire clienti e riparazioni. Include Birdesk Technician.', 'Manage customers and repairs. Includes Birdesk Technician.'),
            };
            $name = $product . ' ' . $arch . ' ' . $release->version;
            $published = new DateTimeImmutable($release->published_at);
        ?>
          <article class="download" itemscope itemtype="https://schema.org/SoftwareApplication">
            <meta itemprop="operatingSystem" content="Windows <?= $arch ?>">
            <meta itemprop="applicationCategory" content="<?= $isStore ? 'BusinessApplication' : 'UtilitiesApplication' ?>">
            <meta itemprop="isAccessibleForFree" content="true">
            <meta itemprop="softwareVersion" content="<?= $e($release->version) ?>">
            <h3><img src="assets/<?= $icon ?>-icon.svg" width="36" height="36" alt=""><span itemprop="name"><?= $product ?></span></h3>
            <p class="card-desc" itemprop="description"><?= $e($description) ?></p>
            <p class="file-info">
              <?php if (!$commonArch): ?><?= $arch ?> · <?php endif; ?>
              <?php if (!$commonVersion): ?><?= $e($versionLabel($release)) ?> · <?php endif; ?>
              <?= $isStore ? $t('Installazione', 'Installer') : $t('Portatile', 'Portable') ?> · <?= $e(Http::size($release->size_bytes)) ?>
            </p>
            <?php if (!$release->code_signed): ?>
              <p class="unsigned" data-signature="unsigned"><?= $t('Eseguibile senza firma digitale', 'Unsigned executable') ?></p>
            <?php endif; ?>
            <a class="button" rel="noopener noreferrer" aria-label="<?= $e($download . ' ' . $name) ?>"
               href="<?= $e($mirror ?? $local($release)) ?>"><?= $download ?></a>
            <div class="file-links">
              <?php if ($mirror): ?>
              <a class="download-alternative" href="<?= $e($local($release)) ?>"
                 aria-label="<?= $e('Mirror · ' . $name) ?>">Mirror</a>
              <?php endif; ?>
              <details class="details">
                <summary><?= $t('Dettagli', 'Details') ?><span class="sr-only"> · <?= $e($name) ?></span></summary>
                <div class="file-details">
                  <p><time datetime="<?= $e($release->published_at) ?>"><?= $published->format($english ? 'j M Y' : 'd/m/Y') ?></time>
                  <?php if ($release->code_signed): ?> · <span data-signature="signed"><?= $t('Firma digitale Windows', 'Digitally signed for Windows') ?></span><?php endif; ?></p>
                  <p class="hash">SHA-256<code><?= $e($release->sha256) ?></code></p>
                  <?php if ($isStore && isset($release->server_setup)
                      && ($server = $catalog->artifact("windows-server-x64-{$release->version}-preview"))
                      && ($server->edition ?? '') === 'server'): ?>
                    <p><a href="<?= $e($local($server)) ?>"><?= $t('Server di teleassistenza', 'Remote support server') ?></a> · <?= $e(Http::size($server->size_bytes)) ?></p>
                  <?php endif; ?>
                  <p><a href="https://github.com/bispednet/birdesk" rel="noopener noreferrer"><?= $t('Codice sorgente', 'Source code') ?></a> · <?= $e($source->license) ?> / MIT</p>
                </div>
              </details>
            </div>
          </article>
        <?php endforeach; ?>
        </div>
      <?php endif; ?>
    </section>

    <footer class="site-footer">
      <div class="footer-links">
        <a href="<?= $manual ?>#rd-lite"><?= $t('Guida Birdesk', 'Birdesk guide') ?></a>
        <a href="<?= $manual ?>"><?= $t('Manuale SmartAssist', 'SmartAssist manual') ?></a>
        <a href="manuale/SmartAssist-Birdesk-RC28.pdf?v=cabaee3f48" type="application/pdf" download hreflang="it"><?= $t('Manuale PDF', 'PDF manual (Italian)') ?></a>
        <a href="https://github.com/bispednet/birdesk/releases"><?= $t('Versioni precedenti', 'Past releases') ?></a>
        <a href="https://github.com/bispednet/birdesk">GitHub</a>
        <a href="terms.php?lang=<?= $lang ?>"><?= $t('Termini d’uso', 'Terms of use') ?></a>
        <a href="privacy.php?lang=<?= $lang ?>">Privacy</a>
        <a href="cookie-policy.php?lang=<?= $lang ?>"><?= $t('Cookie', 'Cookies') ?></a>
      </div>
      <div class="footer-links contacts">
        <a href="https://bisped.net/">BISP&amp;D S.r.l.</a>
        <a href="tel:+39056531136">+39 0565 31136</a>
        <a href="mailto:negozio@bisped.net">negozio@bisped.net</a>
        <span><?= Http::companyRegistration($lang) ?> · <?= $t('Cap. soc. € 100.000 i.v.', 'Paid-in capital €100,000') ?> · PEC bisped@pec.it</span>
      </div>
    </footer>
  </main>
</body>
</html>
