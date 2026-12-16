<?php
// SPDX-License-Identifier: MIT
declare(strict_types=1);

require_once __DIR__ . '/bootstrap.php';

use Bisped\Downloads\Http;

Http::headers();
if (!Http::allowedMethod()) { return; }
if (Http::handleTheme('privacy.php')) { return; }
header('Content-Type: text/html; charset=utf-8');
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'HEAD') { return; }

$lang = Http::language();
$english = $lang === 'en';
$theme = Http::theme();
$t = static fn(string $it, string $en): string => $english ? $en : $it;
$e = static fn(string $text): string => Http::escape($text);
$pageUrl = 'https://rd.bisped.net/privacy.php' . ($english ? '?lang=en' : '');
$heading = $t('Informativa sulla privacy', 'Privacy notice');
$pageTitle = $heading . ' · Birdesk';
$pageDescription = $t(
    'Puoi scaricare Birdesk e SmartAssist senza un account. La rubrica online di Birdesk Technician è facoltativa.',
    'You can download Birdesk and SmartAssist without an account. The Birdesk Technician online address book is optional.'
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
  <a class="skip" href="#privacy-title"><?= $t('Vai al contenuto', 'Skip to content') ?></a>
  <div class="shell">
    <?= Http::renderTopbar('privacy.php', $lang, [
        ['href' => './?lang=' . $lang . '#come-funziona', 'label' => $t('Come funziona', 'How it works')],
        ['href' => './?lang=' . $lang . '#downloads', 'label' => $t('Download', 'Downloads'), 'class' => 'nav-download'],
    ]) ?>

    <main class="intro legal-page" aria-labelledby="privacy-title">
      <div class="section-heading">
        <h1 id="privacy-title" tabindex="-1"><?= $e($heading) ?></h1>
        <p><?= $e($pageDescription) ?></p>
      </div>
      <div class="legal-stack">
        <section class="card">
          <h2><?= $t('Sito e download', 'Website and downloads') ?></h2>
          <p><?= $t(
              'Per consegnare i file e prevenire abusi, BISP&amp;D e Cloudflare trattano l’indirizzo IP e i dati tecnici della richiesta. Conserviamo i log per il tempo necessario a diagnosticare problemi e proteggere il servizio. La base giuridica è il legittimo interesse alla sicurezza (art. 6, par. 1, lett. f GDPR).',
              'BISP&amp;D and Cloudflare process your IP address and technical request data to deliver files and prevent abuse. We retain logs for as long as needed to diagnose problems and protect the service. We rely on our legitimate interest in security (Article 6(1)(f) GDPR).'
          ) ?></p>
          <p><?= $t(
              'Quando il file è distribuito da GitHub, il browser o l’app che si aggiorna contatta GitHub. Il link <strong>Mirror</strong>, se presente, scarica lo stesso file da BISP&amp;D.',
              'When GitHub hosts the download, your browser or the app being updated contacts GitHub. Where available, the <strong>Mirror</strong> link downloads the same file from BISP&amp;D.'
          ) ?></p>
          <p><?= $t(
              'I fornitori possono trattare dati anche fuori dallo Spazio economico europeo. Le loro informative descrivono i trasferimenti e le garanzie applicate.',
              'Providers may process data outside the European Economic Area. Their privacy notices explain the transfers and safeguards.'
          ) ?></p>
          <p>
            <a href="https://www.cloudflare.com/privacypolicy/" rel="noopener noreferrer">Cloudflare</a> ·
            <a href="https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement" rel="noopener noreferrer" hreflang="en">GitHub</a>
          </p>
        </section>

        <section class="card">
          <h2><?= $t('Teleassistenza', 'Remote support') ?></h2>
          <p><?= $t(
              'Birdesk usa l’ID del dispositivo e i dati di connessione per collegare i due PC. Autorizzi l’accesso con la conferma a schermo o la password monouso. Se attivi l’accesso non presidiato, la password fissa consente di collegarsi anche in tua assenza.',
              'Birdesk uses the device ID and connection data to connect the two PCs. You authorise access on screen or with a one-time password. If you enable unattended access, a permanent password allows connections while you are away.'
          ) ?></p>
          <p><?= $t(
              'Quando la sessione passa dal server di inoltro, la cifratura da punto a punto impedisce al server di leggere schermo, comandi e file. Trattiamo i dati di connessione per fornire il servizio richiesto (art. 6, par. 1, lett. b GDPR).',
              'When a session uses the relay, end-to-end encryption prevents the relay from reading screen contents, input or files. We process connection data to provide the service you request (Article 6(1)(b) GDPR).'
          ) ?></p>
        </section>

        <section class="card">
          <h2><?= $t('Account e rubrica online', 'Account and online address book') ?></h2>
          <p><?= $t(
              'Per sincronizzare la rubrica servono un account e un indirizzo email. Se accedi con Google, riceviamo da Google l’identificativo del profilo, il nome e l’email. Conserviamo i gruppi, i contatti e gli ID che salvi. Le password dei dispositivi sono cifrate sul server.',
              'Syncing your address book requires an account and email address. If you sign in with Google, we receive your profile ID, name and email address from Google. We store the groups, contacts and device IDs you save. Device passwords are encrypted on the server.'
          ) ?></p>
          <p><?= $t(
              'Usiamo questi dati per la sincronizzazione e gli avvisi email che hai attivato (art. 6, par. 1, lett. b GDPR). Conserviamo il profilo e la rubrica fino alla cancellazione dell’account.',
              'We use this data for syncing and for the email alerts you enable (Article 6(1)(b) GDPR). We keep your profile and address book until you delete your account.'
          ) ?></p>
          <p>
            <a href="account.php?lang=<?= $lang ?>"><?= $t('Gestisci le notifiche o elimina l’account', 'Manage notifications or delete your account') ?></a> ·
            <a href="https://policies.google.com/privacy?hl=<?= $lang ?>" rel="noopener noreferrer"><?= $t('Privacy di Google', 'Google privacy policy') ?></a>
          </p>
        </section>

        <section class="card">
          <h2><?= $t('Dati del negozio in SmartAssist', 'Shop records in SmartAssist') ?></h2>
          <p><?= $t(
              'SmartAssist verifica gli aggiornamenti su rd.bisped.net. Anagrafiche, schede di riparazione e tempi di teleassistenza restano nell’archivio del negozio. Per le richieste su questi dati contatta il laboratorio che ha gestito l’intervento.',
              'SmartAssist checks for updates on rd.bisped.net. Customer records, repair tickets and remote support times stay in the shop’s database. For requests about these records, contact the shop that handled your repair.'
          ) ?></p>
          <p><?= $t(
              'In base alle funzioni che il negozio utilizza, SmartAssist invia i dati di vendita alla stampante Epson, quelli della fattura a Easyfatt e il numero di telefono con la bozza del messaggio a WhatsApp. I backup sono locali per impostazione predefinita.',
              'When the shop uses these features, SmartAssist passes sale details to the Epson printer, invoice data to Easyfatt, and the phone number and draft message to WhatsApp. Backups are local by default.'
          ) ?></p>
          <p>
            <a href="https://github.com/bispednet/birdesk/blob/main/PRIVACY.md#<?= $t('italiano', 'english') ?>" rel="noopener noreferrer"><?= $t('Dati, integrazioni e backup', 'Data, integrations and backups') ?></a> ·
            <a href="https://github.com/bispednet/birdesk/blob/main/CODE_SIGNING_POLICY.md" rel="noopener noreferrer"><?= $t('Firma dei file Windows', 'Windows code signing') ?></a>
          </p>
        </section>

        <section class="card">
          <h2><?= $t('Titolare e diritti', 'Controller and your rights') ?></h2>
          <p><?= $t(
              'Il titolare del trattamento per il sito e i servizi Birdesk è <strong>BISP&amp;D S.r.l.</strong>, Piazza della Costituzione 68, 57025 Piombino (LI), Italia. Capitale sociale 100.000 € i.v. Non cediamo dati personali a terzi per finalità commerciali.',
              'The data controller for this site and Birdesk services is <strong>BISP&amp;D S.r.l.</strong>, Piazza della Costituzione 68, 57025 Piombino (LI), Italy. Fully paid share capital of €100,000. We do not share personal data with third parties for commercial purposes.'
          ) ?></p>
          <p><?= $t(
              'Nei casi previsti dagli artt. 15–22 GDPR puoi accedere ai tuoi dati, chiederne la rettifica, la cancellazione, la limitazione o la portabilità e opporti al trattamento. Scrivi a',
              'Where Articles 15–22 GDPR apply, you can access your data, request correction, erasure, restriction or portability, and object to processing. Email'
          ) ?> <a href="mailto:negozio@bisped.net">negozio@bisped.net</a> <?= $t('o via PEC a', 'or use certified email (PEC) at') ?> <a href="mailto:bisped@pec.it">bisped@pec.it</a>.</p>
          <p><?= $t(
              'Puoi presentare reclamo al <a href="https://www.garanteprivacy.it/" rel="noopener noreferrer">Garante per la protezione dei dati personali</a> o all’autorità di controllo competente.',
              'You may lodge a complaint with the <a href="https://www.garanteprivacy.it/" rel="noopener noreferrer">Italian Data Protection Authority</a> or your local supervisory authority.'
          ) ?></p>
          <p><?= $t('Informativa ai sensi dell’art. 13 del', 'Notice under Article 13 of') ?> <a href="https://eur-lex.europa.eu/legal-content/<?= $english ? 'EN' : 'IT' ?>/TXT/?uri=CELEX%3A32016R0679" rel="noopener noreferrer"><?= $t('Regolamento (UE) 2016/679', 'Regulation (EU) 2016/679') ?></a>.</p>
        </section>
      </div>
      <a href="./?lang=<?= $lang ?>#downloads"><?= $t('Torna ai download', 'Back to downloads') ?></a>
    </main>

    <footer class="site-footer">
      <div class="footer-legal">
        <span>&copy; 2026 BISP&amp;D S.r.l. · <?= Http::companyRegistration($lang) ?> · PEC <a href="mailto:bisped@pec.it">bisped@pec.it</a></span>
        <span><a href="./?lang=<?= $lang ?>">Home</a> · <a href="terms.php?lang=<?= $lang ?>"><?= $t('Termini d’uso', 'Terms of use') ?></a> · <a href="cookie-policy.php?lang=<?= $lang ?>"><?= $t('Cookie', 'Cookies') ?></a></span>
      </div>
    </footer>
  </div>
</body>
</html>
