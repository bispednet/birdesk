<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

require_once __DIR__ . '/bootstrap.php';

use Bisped\Downloads\Http;

Http::headers();
if (!Http::allowedMethod()) { return; }
if (Http::handleConsent('privacy.php')) { return; }
header('Content-Type: text/html; charset=utf-8');
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'HEAD') { return; }

$lang = Http::language();
$english = $lang === 'en';
$t = static fn(string $it, string $en): string => $english ? $en : $it;
$e = static fn(string $text): string => Http::escape($text);
$pageUrl = $english ? 'https://rd.bisped.net/privacy.php?lang=en' : 'https://rd.bisped.net/privacy.php';
$pageTitle = $t('BIRDESK · Privacy Policy — GDPR (UE 2016/679)', 'BIRDESK · Privacy Policy — EU GDPR');
$pageDescription = $t(
    'Informativa sul trattamento dei dati personali ai sensi degli artt. 13 e 14 del Regolamento UE 2016/679 (GDPR) per BIRDESK e SmartAssist.',
    'Privacy Policy under EU Regulation 2016/679 (GDPR) for BIRDESK remote support and SmartAssist.'
);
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
      <a class="brand" href="./?lang=<?= $lang ?>" aria-label="BIRDESK · <?= $t('Pagina iniziale', 'Home') ?>">
        <img src="assets/birdesk-icon.svg" alt="" width="34" height="34">
        <span>birdesk</span>
      </a>
      <nav class="main-nav" aria-label="<?= $t('Navigazione principale', 'Main navigation') ?>">
        <a href="./?lang=<?= $lang ?>#come-funziona"><?= $t('Come funziona', 'How it works') ?></a>
        <a href="cookie-policy.php?lang=<?= $lang ?>">Cookie</a>
        <a class="nav-download" href="./?lang=<?= $lang ?>#edizioni">Download</a>
      </nav>
      <nav class="languages" aria-label="<?= $t('Lingua', 'Language') ?>">
        <a href="privacy.php?lang=it" lang="it" hreflang="it"<?= !$english ? ' aria-current="page"' : '' ?>>IT</a>
        <a href="privacy.php?lang=en" lang="en" hreflang="en"<?= $english ? ' aria-current="page"' : '' ?>>EN</a>
      </nav>
    </header>

    <section aria-labelledby="privacy-title">
      <div class="section-head" style="margin-top:28px;">
        <p class="eyebrow">GDPR · UE 2016/679</p>
        <h1 id="privacy-title"><?= $t('Informativa sulla Privacy', 'Privacy Policy') ?></h1>
        <p><?= $t('Informativa resa ai sensi dell’art. 13 del Regolamento (UE) 2016/679 per gli utenti del portale e delle applicazioni Birdesk e SmartAssist.', 'Information provided pursuant to Article 13 of EU Regulation 2016/679 (GDPR) for users of the Birdesk portal, desktop clients, and SmartAssist.') ?></p>
      </div>

      <div class="legal-stack">
        <article class="card">
          <h2><?= $t('Trasferimento dei dati in rete', 'Network Data Transfer Notice') ?></h2>
          <p><strong>This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.</strong></p>
          <?php if (!$english): ?>
          <p>Questo programma non trasferisce alcuna informazione ad altri sistemi in rete, se non su specifica richiesta dell’utente o della persona che lo installa o lo utilizza.</p>
          <?php endif; ?>
        </article>

        <article class="card">
          <h2><?= $t('1. Titolare del trattamento', '1. Data Controller') ?></h2>
          <p><?= $t(
            'Il Titolare del trattamento è <strong>bisp&amp;d s.r.l.</strong>, con sede legale in Piazza della Costituzione, 68 — 57025 Piombino (LI), Italia · REA LI-138175 · Capitale Sociale 100.000 &euro; i.v. · PEC: <a href="mailto:bisped@pec.it">bisped@pec.it</a> · Email: <a href="mailto:negozio@bisped.net">negozio@bisped.net</a>. Non ricorrono i presupposti per la nomina di un DPO ai sensi dell’art. 37 GDPR.',
            'The Data Controller is <strong>bisp&amp;d s.r.l.</strong>, Piazza della Costituzione 68, 57025 Piombino (LI), Italy · REA LI-138175 · Paid-in share capital EUR 100,000 · PEC: <a href="mailto:bisped@pec.it">bisped@pec.it</a> · Email: <a href="mailto:negozio@bisped.net">negozio@bisped.net</a>.'
          ) ?></p>
        </article>

        <article class="card">
          <h2><?= $t('2. Dati trattati, finalità e base giuridica', '2. Data Categories, Purposes & Legal Bases') ?></h2>
          <p><?= $t(
            '<strong>a) Navigazione e sicurezza di rete:</strong> l’infrastruttura TLS/CDN (Cloudflare) e il web server possono trattare indirizzi IP tecnici e metadati di richiesta per erogare i pacchetti e prevenire attacchi informatici (base giuridica: legittimo interesse, art. 6.1.f GDPR). Nessuna profilazione o statistica pubblicitaria.<br><br><strong>b) Sessioni di assistenza remota (Birdesk Lite e Technician):</strong> la connessione avviene solo su iniziativa dell’utente tramite comunicazione dell’ID e consenso esplicito. Il server di segnalazione e relay (<code>rd.bisped.net</code>) instrada traffico cifrato end-to-end (<em>libsodium</em>) senza accedere al contenuto di schermo, tastiera o file (base giuridica: esecuzione del servizio richiesto dall’interessato, art. 6.1.b GDPR).<br><br><strong>c) Gestionale SmartAssist:</strong> si installa e conserva i dati localmente sul dispositivo o sulla rete aziendale dell’utente, senza invio a server esterni.',
            '<strong>a) Web delivery & security:</strong> HTTPS edge infrastructure (Cloudflare) and origin logs process strictly technical request metadata required to deliver downloads and prevent abuse (legal basis: legitimate interest, Art. 6(1)(f) GDPR). Zero advertising or analytics profiling.<br><br><strong>b) Remote support sessions (Birdesk Lite & Technician):</strong> connections occur strictly upon user initiation and explicit approval. The relay server (<code>rd.bisped.net</code>) routes end-to-end encrypted traffic (<em>libsodium</em>) without inspecting screen contents, keystrokes, or transferred files (legal basis: performance of a service requested by the user, Art. 6(1)(b) GDPR).<br><br><strong>c) SmartAssist:</strong> stores shop and ticketing records exclusively on the operator’s local PC or LAN with zero external telemetry.'
          ) ?></p>
        </article>

        <article class="card">
          <h2><?= $t('3. Conservazione, destinatari e diritti dell’interessato', '3. Retention, Recipients & Data Subject Rights') ?></h2>
          <p><?= $t(
            'I log tecnici di trasporto sono conservati per il tempo strettamente necessario alla diagnostica e alla sicurezza dei sistemi. Nessun dato viene ceduto a terzi per finalità commerciali.<br><br>In qualità di interessato puoi esercitare in qualsiasi momento i diritti previsti dagli artt. 15–22 GDPR (accesso, rettifica, cancellazione, limitazione, opposizione) scrivendo a <a href="mailto:negozio@bisped.net">negozio@bisped.net</a> o <a href="mailto:bisped@pec.it">bisped@pec.it</a>, nonché proporre reclamo al Garante per la protezione dei dati personali (<a href="https://www.garanteprivacy.it/" rel="noopener noreferrer">garanteprivacy.it</a>).',
            'Technical transport logs are retained strictly as long as needed for security and fault diagnosis. No personal data is sold or shared for marketing.<br><br>Under Articles 15–22 GDPR, you may request access, rectification, erasure, restriction, or objection at any time by emailing <a href="mailto:negozio@bisped.net">negozio@bisped.net</a> or <a href="mailto:bisped@pec.it">bisped@pec.it</a>, and you have the right to lodge a complaint with your supervisory authority.'
          ) ?></p>
        </article>

        <article class="card">
          <h2><?= $t('4. Documenti correlati', '4. Related Documents') ?></h2>
          <p><a href="cookie-policy.php?lang=<?= $lang ?>"><?= $t('Cookie Policy', 'Cookie Policy') ?></a> · <a href="terms.php?lang=<?= $lang ?>"><?= $t('Termini d’uso', 'Terms of Use') ?></a> · <a href="https://github.com/bispednet/birdesk/blob/main/CODE_SIGNING_POLICY.md" rel="noopener noreferrer">Code Signing Policy</a> · <a href="https://github.com/bispednet/birdesk/blob/main/PRIVACY.md" rel="noopener noreferrer">PRIVACY.md (GitHub)</a></p>
        </article>
      </div>

      <p><a class="button" href="./?lang=<?= $lang ?>"><?= $t('Torna ai download', 'Back to downloads') ?></a></p>
    </section>

    <footer class="site-footer">
      <div class="footer-legal">
        <span>&copy; 2026 bisp&amp;d s.r.l. · REA LI-138175 · PEC bisped@pec.it</span>
        <span><a href="./?lang=<?= $lang ?>">Home</a> · <a href="cookie-policy.php?lang=<?= $lang ?>">Cookie</a> · <a href="terms.php?lang=<?= $lang ?>"><?= $t('Termini', 'Terms') ?></a></span>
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
      <a class="cookie-accept" href="privacy.php?consent=accept&amp;lang=<?= $lang ?>"><?= $t('Accetta', 'Accept') ?></a>
    </div>
  </aside>
  <?php endif; ?>
</body>
</html>
