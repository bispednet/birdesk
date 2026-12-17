import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { request, useResource } from "./api";
import { publicIdentity, readIdentity } from "./identity.mjs";
import { LangToggle, useI18n, type Lang } from "./i18n";
import type { Config, List, Release, Ticket } from "./types";
import {
  Badge,
  dateTime,
  Empty,
  ErrorState,
  Field,
  Icon,
  Link,
  Loading,
  navigate,
  Status,
  ThemeToggle,
  useToast,
} from "./ui";
import { createSubmissionKeys, releaseIsDownloadable, safeUrl } from "./utils.mjs";

const QUESTIONS: Record<Lang, ReadonlyArray<readonly [string, string]>> = {
  it: [
    [
      "Devo installare birdesk?",
      "Per un intervento occasionale puoi avviare birdesk Lite senza installarlo. Il servizio di sistema, quando concordato con il tecnico, permette di intervenire sulle finestre con privilegi elevati. La sua installazione non abilita automaticamente un accesso permanente.",
    ],
    [
      "Quali dati devo comunicare al tecnico?",
      "Il client mostra l’ID del tuo dispositivo e la password temporanea di sessione. Comunicali al tecnico solo quando vuoi iniziare il collegamento. Non inserire mai password di accesso o codici bancari nei moduli web.",
    ],
    [
      "Windows mi chiede l’autorizzazione di amministratore: è normale?",
      "Per installare il servizio o intervenire su programmi che richiedono privilegi elevati, Windows può mostrare una richiesta UAC. Verifica che l’operazione sia stata concordata con il tecnico e che il programma provenga da questa pagina.",
    ],
    [
      "Posso interrompere o revocare l’accesso?",
      "Sì. Puoi terminare la sessione dal client. La password mostrata è temporanea: condividila solo per l’intervento concordato. Per rimuovere il componente di sistema, disinstalla il servizio dalle opzioni disponibili.",
    ],
    [
      "Come funziona il collegamento e dove restano i dati?",
      "Il traffico remoto viaggia cifrato direttamente fra cliente e tecnico quando la rete lo permette, oppure attraverso un relay. Il relay può vedere indirizzi e metadati della connessione. Le schede sono conservate sul server SmartAssist scelto dal laboratorio: locale nel profilo Store o sul server applicativo nel profilo integrato.",
    ],
  ],
  en: [
    [
      "Do I need to install birdesk?",
      "For one-off support you can run birdesk Lite without installing it. When agreed with the technician, the system service allows assistance with elevated windows. Installing it does not automatically enable permanent access.",
    ],
    [
      "What details should I share with the technician?",
      "The client displays your Device ID and temporary session password. Share them with your technician only when starting a session. Never type computer or banking passwords into web forms.",
    ],
    [
      "Windows prompts for administrator permission: is that normal?",
      "When installing the system service or working inside elevated tools, Windows may display a UAC prompt. Confirm that the action was agreed with your technician and came from this official portal.",
    ],
    [
      "Can I stop or revoke remote access?",
      "Yes. You can end the session from the client. The displayed password is temporary: share it only for the agreed support session. To remove the system component, uninstall the service through the available options.",
    ],
    [
      "How does the connection work and where is data stored?",
      "Remote traffic is encrypted and travels directly between client and technician when the network allows, or through a relay. The relay can see addresses and connection metadata. Customer records reside on the SmartAssist server selected by the shop: locally with Store, or on the application server with the integrated profile.",
    ],
  ],
};

export function PublicApp({ path }: { path: string }) {
  if (path === "/support/track") path = "/track";
  const { lang } = useI18n();
  const config = useResource<Config>("/public/settings");
  const [shop, setShop] = useState(() => publicIdentity(null));
  useEffect(() => {
    const request = new AbortController();
    readIdentity(request.signal).then(setShop).catch(() => { /* Keep neutral branding. */ });
    return () => request.abort();
  }, []);
  const identity = shop.logo
    ? <img className="shop-logo" alt={shop.name || "birdesk"} src={shop.logo} />
    : <strong className="shop-title">{shop.name || "birdesk"}</strong>;
  const [menu, setMenu] = useState(false);
  const [token, setToken] = useState(() => {
    const hash = window.location.hash.slice(1);
    return path === "/track" && /^[A-Za-z0-9_-]{20,200}$/.test(hash)
      ? hash
      : "";
  });

  useEffect(() => {
    setMenu(false);
    if (path === "/track" && window.location.hash)
      window.history.replaceState(null, "", "/track");
  }, [path]);

  const navCopy =
    lang === "en"
      ? {
          skip: "Skip to content",
          openMenu: "Open menu",
          mainNav: "Main navigation",
          download: "Downloads",
          support: "Request support",
          track: "Track request",
          techArea: "Technician area",
          notFoundTitle: "This page is unavailable",
          notFoundBody: "You can submit a support request or return home.",
          backHome: "Back to home",
          dlClient: "Download client",
          privacy: "Data & privacy",
          letsTalk: "Get in touch",
          visitSite: "Website",
          supportSite: "Support and downloads",
          terms: "Service terms",
          techOnly: "Technician restricted access",
        }
      : {
          skip: "Vai al contenuto",
          openMenu: "Apri menu",
          mainNav: "Navigazione principale",
          download: "Download",
          support: "Richiedi assistenza",
          track: "Segui una richiesta",
          techArea: "Area tecnici",
          notFoundTitle: "Questa pagina non è disponibile",
          notFoundBody:
            "Puoi richiedere assistenza o tornare alla pagina iniziale.",
          backHome: "Torna alla home",
          dlClient: "Scarica il client",
          privacy: "Dati e riservatezza",
          letsTalk: "Parliamone",
          visitSite: "Sito web",
          supportSite: "Assistenza e download",
          terms: "Condizioni di assistenza",
          techOnly: "Accesso riservato ai tecnici",
        };

  return (
    <div className="public-site">
      <a href="#main" className="skip-link">
        {navCopy.skip}
      </a>
      <header className="site-header">
        <div className="site-nav">
          <Link href="/" className="logo-link">
            {identity}
          </Link>
          <div className="site-nav-actions">
            <LangToggle />
            <ThemeToggle />
            <button
              className="icon-button mobile-menu"
              onClick={() => setMenu(!menu)}
              aria-label={navCopy.openMenu}
              aria-expanded={menu}
            >
              <Icon name={menu ? "close" : "menu"} />
            </button>
          </div>
          <nav className={menu ? "open" : ""} aria-label={navCopy.mainNav}>
            <Link
              href="/download"
              aria-current={path === "/download" ? "page" : undefined}
            >
              {navCopy.download}
            </Link>
            <Link
              href="/support"
              aria-current={path === "/support" ? "page" : undefined}
            >
              {navCopy.support}
            </Link>
            <Link
              href="/track"
              aria-current={path === "/track" ? "page" : undefined}
            >
              {navCopy.track}
            </Link>
            <LangToggle className="nav-theme-desktop" />
            <ThemeToggle className="nav-theme-desktop" />
            <a href="/smartassist/" className="nav-console">
              <Icon name="lock" size={16} />
              {navCopy.techArea}
            </a>
          </nav>
        </div>
      </header>
      <main id="main">
        {path === "/" ? (
          <Landing lang={lang} shop={shop} />
        ) : path === "/download" ? (
          <Downloads lang={lang} />
        ) : path === "/support" ? (
          <Support
            lang={lang}
            onTrack={(newToken) => {
              setToken(newToken);
              navigate("/track");
            }}
          />
        ) : path === "/track" ? (
          <Tracking lang={lang} token={token} setToken={setToken} />
        ) : path === "/privacy" ? (
          <Privacy lang={lang} config={config.data} shop={shop} />
        ) : (
          <div className="page-width narrow public-section">
            <Empty
              title={navCopy.notFoundTitle}
              icon="file"
              action={
                <Link href="/" className="button primary">
                  {navCopy.backHome}
                </Link>
              }
            >
              {navCopy.notFoundBody}
            </Empty>
          </div>
        )}
      </main>
      <footer className="site-footer">
        <div className="page-width footer-top">
          <div>
            {identity}
            {shop.logo && shop.name && <p>{shop.name}</p>}
            {shop.tagline && <p>{shop.tagline}</p>}
          </div>
          <div>
            <h3>birdesk</h3>
            <Link href="/download">{navCopy.dlClient}</Link>
            <Link href="/support">{navCopy.support}</Link>
            <Link href="/track">{navCopy.track}</Link>
            <Link href="/privacy">{navCopy.privacy}</Link>
            {shop.terms && <a href={shop.terms} target="_blank" rel="noopener noreferrer">{navCopy.terms}</a>}
          </div>
          {(config.data?.support_email || config.data?.support_phone || shop.website || shop.support) && <div>
            <h3>{navCopy.letsTalk}</h3>
            {config.data?.support_email && (
              <a href={`mailto:${config.data.support_email}`}>
                <Icon name="mail" size={16} />
                {config.data.support_email}
              </a>
            )}
            {config.data?.support_phone && (
              <a
                href={`tel:${config.data.support_phone.replace(/[^+0-9]/g, "")}`}
              >
                <Icon name="phone" size={16} />
                {config.data.support_phone}
              </a>
            )}
            {shop.website && <a href={shop.website} target="_blank" rel="noopener noreferrer">
              {navCopy.visitSite}
              <Icon name="external" size={14} />
            </a>}
            {shop.support && <a href={shop.support} target="_blank" rel="noopener noreferrer">
              {navCopy.supportSite}
              <Icon name="external" size={14} />
            </a>}
          </div>}
        </div>
        <div className="page-width footer-bottom">
          <span>© {new Date().getFullYear()} bisped · birdesk</span>
          <a href="/smartassist/">{navCopy.techOnly}</a>
        </div>
      </footer>
    </div>
  );
}

function Landing({ lang, shop }: { lang: Lang; shop: ReturnType<typeof publicIdentity> }) {
  const c =
    lang === "en"
      ? {
          heroTitle1: "Your support.",
          heroTitle2: "One click away.",
          heroBody:
            "Request support and track your technician’s updates.",
          requestBtn: "Request support",
          howBtn: "How it works",
          caption: "Control stays in your hands.",
          artLabel: "Your computer and remote support",
          yourPc: "Your computer",
          hereNow: "We're here.",
          together: "Let's solve it together.",
          artFoot: "Remote support",
          cardTitle: "Real assistance.",
          cardSub: "A technician following your case.",
          r1: "Support right on your computer",
          r2: "Requests and progress updates",
          r3: "Talk to a technician",
          howEyebrow: "START HERE",
          howH1: "Three steps.",
          howH2: "One problem less.",
          howDesc:
            "For a quick remote fix or ongoing lab maintenance: it starts from your request.",
          s1T: "Tell us what happens",
          s1B: "Describe the issue and leave your contact details. Passwords or secrets are never needed.",
          s1L: "Open a request",
          s2T: "Prepare the link",
          s2B: "The technician tells you whether to launch birdesk Lite on the fly or use the installed client.",
          s2L: "Go to downloads",
          s3T: "Work through it together",
          s3B: "Approve the connection agreed with your technician. You can end the remote session at any moment.",
          s3L: "Track your request",
          careVisual1: "Close by.",
          careVisual2: "Even remotely.",
          careEyebrow: "ONE REFERENCE POINT",
          careH1: "Technical support,",
          careH2: "at your own pace.",
          careDesc:
            "From your home laptop to your business workstations, start from a clear request and return to every update whenever needed.",
          chk1: "A dedicated request for your case",
          chk2: "Updates and replies in one clean place",
          chk3: "Explicit, technician-agreed remote access",
          faqEyebrow: "BEFORE YOU CONNECT",
          faqH1: "Two minutes for",
          faqH2: "clear answers.",
          faqDesc: "Answers to the questions customers ask most often.",
          ctaEyebrow: "GET STARTED",
          ctaTitle: "Tell us how we can help.",
          ctaBody: "Submit a request and we will take the next step together.",
        }
      : {
          heroTitle1: "La tua assistenza.",
          heroTitle2: "A un clic da te.",
          heroBody:
            "Richiedi assistenza e segui gli aggiornamenti del tecnico.",
          requestBtn: "Richiedi assistenza",
          howBtn: "Come funziona",
          caption: "Il controllo resta nelle tue mani.",
          artLabel: "Il tuo computer e l’assistenza remota",
          yourPc: "Il tuo computer",
          hereNow: "Ci siamo.",
          together: "Facciamolo insieme.",
          artFoot: "Assistenza remota",
          cardTitle: "Un aiuto concreto.",
          cardSub: "Una persona che ti segue.",
          r1: "Supporto sul tuo computer",
          r2: "Richieste e aggiornamenti",
          r3: "Parla con il tecnico",
          howEyebrow: "PARTIAMO DA QUI",
          howH1: "Tre passi.",
          howH2: "Un problema in meno.",
          howDesc:
            "Per un intervento occasionale o un’assistenza continuativa: cominciamo dalla tua richiesta.",
          s1T: "Raccontaci cosa succede",
          s1B: "Descrivi il problema e lasciaci un recapito. Non servono password o dati riservati.",
          s1L: "Apri una richiesta",
          s2T: "Prepara il collegamento",
          s2B: "Il tecnico ti indica quale client scaricare e se avviarlo o installarlo sul tuo computer.",
          s2L: "Vai ai download",
          s3T: "Ci lavoriamo insieme",
          s3B: "Autorizza il collegamento concordato con il tecnico. Puoi interrompere la sessione in ogni momento.",
          s3L: "Segui il tuo intervento",
          careVisual1: "Vicini.",
          careVisual2: "Anche da lontano.",
          careEyebrow: "UN PUNTO DI RIFERIMENTO",
          careH1: "L’assistenza tecnica,",
          careH2: "con il tuo ritmo.",
          careDesc:
            "Dal computer di casa alle postazioni della tua attività, parti da una richiesta chiara e ritrova il filo dell’intervento quando ti serve.",
          chk1: "Una richiesta dedicata al tuo problema",
          chk2: "Aggiornamenti e risposte nello stesso posto",
          chk3: "Accesso remoto concordato con il tecnico",
          faqEyebrow: "PRIMA DI COLLEGARTI",
          faqH1: "Due minuti per",
          faqH2: "fare chiarezza.",
          faqDesc: "Le risposte alle domande che ci fate più spesso.",
          ctaEyebrow: "COMINCIAMO",
          ctaTitle: "Dicci come possiamo aiutarti.",
          ctaBody: "Apri una richiesta: il prossimo passo lo facciamo insieme.",
        };

  return (
    <>
      <section className="hero page-width">
        <div className="hero-copy">
          <span className="eyebrow">
            <span className="red-line" />
            {shop.name || "birdesk"}
          </span>
          <h1>
            {c.heroTitle1}
            <br />
            <span>{c.heroTitle2}</span>
          </h1>
          <p>{c.heroBody}</p>
          <div className="hero-actions">
            <Link href="/support" className="button primary large">
              {c.requestBtn}
              <Icon name="message" />
            </Link>
            <a className="button secondary large" href="#come-funziona">
              {c.howBtn}
            </a>
          </div>
          <div className="hero-caption">
            <Icon name="shield" size={18} />
            <span>{c.caption}</span>
          </div>
        </div>
        <div className="hero-art" aria-label={c.artLabel}>
          <div className="art-ring ring-one" />
          <div className="art-ring ring-two" />
          <div className="art-grid" />
          <div className="art-screen">
            <div className="art-titlebar">
              <span />
              <span />
              <span />
              <span className="art-title">{c.yourPc}</span>
            </div>
            <div className="art-screen-body">
              <div className="art-mark">
                <Icon name="monitor" size={36} />
              </div>
              <span className="art-word">{c.hereNow}</span>
              <p>{c.together}</p>
              <div className="art-rule" />
              <div className="art-guidance">
                <Icon name="monitor" size={20} />
                {c.artFoot}
              </div>
            </div>
          </div>
          <div className="art-card">
            <span className="art-card-icon">
              <Icon name="shield" size={24} />
            </span>
            <div>
              <strong>{c.cardTitle}</strong>
              <span>{c.cardSub}</span>
            </div>
          </div>
          <div className="art-corner">birdesk</div>
        </div>
      </section>
      <section className="service-ribbon">
        <div className="page-width ribbon-grid">
          <div>
            <Icon name="monitor" />
            <span>{c.r1}</span>
          </div>
          <div>
            <Icon name="file" />
            <span>{c.r2}</span>
          </div>
          <div>
            <Icon name="users" />
            <span>{c.r3}</span>
          </div>
        </div>
      </section>
      <section className="page-width how-section" id="come-funziona">
        <div className="section-heading">
          <span className="eyebrow">{c.howEyebrow}</span>
          <h2>
            {c.howH1}
            <br />
            {c.howH2}
          </h2>
          <p>{c.howDesc}</p>
        </div>
        <div className="steps">
          <article>
            <span className="step-icon">
              <Icon name="message" size={26} />
            </span>
            <h3>{c.s1T}</h3>
            <p>{c.s1B}</p>
            <Link href="/support" className="inline-link">
              {c.s1L}
            </Link>
          </article>
          <article>
            <span className="step-icon">
              <Icon name="download" size={26} />
            </span>
            <h3>{c.s2T}</h3>
            <p>{c.s2B}</p>
            <Link href="/download" className="inline-link">
              {c.s2L}
            </Link>
          </article>
          <article>
            <span className="step-icon">
              <Icon name="monitor" size={26} />
            </span>
            <h3>{c.s3T}</h3>
            <p>{c.s3B}</p>
            <Link href="/track" className="inline-link">
              {c.s3L}
            </Link>
          </article>
        </div>
      </section>
      <section className="care-section">
        <div className="page-width care-layout">
          <div className="care-visual">
            <div className="care-monogram">
              <Icon name="users" size={48} />
            </div>
            <span>
              {c.careVisual1}
              <br />
              {c.careVisual2}
            </span>
          </div>
          <div className="care-copy">
            <span className="eyebrow">{c.careEyebrow}</span>
            <h2>
              {c.careH1}
              <br />
              {c.careH2}
            </h2>
            <p>{c.careDesc}</p>
            <ul className="check-list">
              <li>
                <Icon name="check" />
                {c.chk1}
              </li>
              <li>
                <Icon name="check" />
                {c.chk2}
              </li>
              <li>
                <Icon name="check" />
                {c.chk3}
              </li>
            </ul>
          </div>
        </div>
      </section>
      <section className="page-width faq-section">
        <div className="section-heading">
          <span className="eyebrow">{c.faqEyebrow}</span>
          <h2>
            {c.faqH1}
            <br />
            {c.faqH2}
          </h2>
          <p>{c.faqDesc}</p>
        </div>
        <div className="faq-list">
          {QUESTIONS[lang].map(([question, answer]) => (
            <details key={question}>
              <summary>
                {question}
                <Icon name="plus" size={20} />
              </summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </section>
      <section className="page-width contact-band">
        <div>
          <span className="eyebrow">{c.ctaEyebrow}</span>
          <h2>{c.ctaTitle}</h2>
          <p>{c.ctaBody}</p>
        </div>
        <Link href="/support" className="button light large">
          {c.requestBtn}
          <Icon name="message" />
        </Link>
      </section>
    </>
  );
}

function PublicHeading({
  label,
  title,
  children,
}: {
  label: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <header className="public-heading">
      <span className="eyebrow">{label}</span>
      <h1>{title}</h1>
      <p>{children}</p>
    </header>
  );
}

function Privacy({ lang, config, shop }: { lang: Lang; config: Config | null; shop: ReturnType<typeof publicIdentity> }) {
  const c =
    lang === "en"
      ? {
          eyebrow: "TRANSPARENCY",
          title: "Data & privacy.",
          lead: "How birdesk processes support requests, stores customer records, and protects remote access.",
          s1T: "Your support request details",
          s1P1: "The request form collects name, contact details, subject and problem description, plus an optional birdesk Device ID so a technician can prepare for your session.",
          s1P2: "Never enter OS passwords, banking codes or credentials in web forms. Remote connections are initiated only after your confirmation inside the desktop client.",
          s2T: "Your tracking code",
          s2P: "The personal tracking code issued after submission grants access to replies and updates. Store it safely. Internal technician notes remain hidden from the public tracking page.",
          s3T: "Data location and encrypted connections",
          s3P: "Support requests are stored on the server hosting this portal. Repair records reside on the SmartAssist server selected by the shop: a local Store or the integrated application server. Structured PIN fields are encrypted; other records and historical notes require protected storage and backups. The remote relay processes device IDs, addresses and operational metadata.",
          s4T: "Cookies and restricted access",
          s4P1: "This portal uses an HttpOnly session cookie for authenticated operators. TOTP adds a second factor and is mandatory where required by the server policy.",
          s4P2: "birdesk includes no advertising trackers, profiling cookies or third-party analytics.",
          asideEyebrow: "CONTACTS",
          asideTitle: "Privacy questions",
          asideBody:
            "Ask the workshop for its privacy notice, data retention periods and how to exercise your rights.",
          asideBtn: "Service terms",
        }
      : {
          eyebrow: "TRASPARENZA",
          title: "Dati e riservatezza.",
          lead: "Come birdesk gestisce le richieste, conserva i dati clienti e protegge l’accesso remoto.",
          s1T: "Le informazioni della tua richiesta",
          s1P1: "Il modulo raccoglie nome, recapiti, oggetto e descrizione del problema. Puoi aggiungere l’ID birdesk del dispositivo così il tecnico prepara l’intervento.",
          s1P2: "Non inserire password, codici bancari o altre credenziali nei moduli web. Il collegamento remoto avviene nel client secondo le autorizzazioni concordate con il tecnico.",
          s2T: "Il codice della conversazione",
          s2P: "Il codice ricevuto all’apertura permette di consultare gli aggiornamenti e rispondere. Conservalo in un luogo riservato. Le note interne del team non sono visibili nella pagina pubblica.",
          s3T: "Collocazione dei dati e collegamenti cifrati",
          s3P: "Le richieste di assistenza sono conservate sul server che ospita questo portale. Le riparazioni risiedono sul server SmartAssist scelto dal laboratorio: Store locale oppure server applicativo integrato. I campi PIN strutturati sono cifrati; gli altri dati e le note storiche richiedono protezione di disco e backup. Il relay remoto tratta ID, indirizzi e metadati operativi.",
          s4T: "Cookie e accesso all’area riservata",
          s4P1: "Questo portale usa cookie di sessione HttpOnly per gli operatori autenticati. TOTP aggiunge un secondo fattore ed è obbligatorio quando richiesto dalla policy del server.",
          s4P2: "Il portale birdesk non include tracker pubblicitari, analytics esterni o cookie di profilazione.",
          asideEyebrow: "CONTATTI",
          asideTitle: "Informativa sulla privacy",
          asideBody:
            "Puoi chiedere al laboratorio l’informativa sulla privacy, i tempi di conservazione dei dati e come esercitare i tuoi diritti.",
          asideBtn: "Condizioni di assistenza",
        };

  return (
    <section className="page-width narrow public-section">
      <PublicHeading label={c.eyebrow} title={c.title}>
        {c.lead}
      </PublicHeading>
      <div className="privacy-content">
        <section>
          <Icon name="message" size={24} />
          <h2>{c.s1T}</h2>
          <p>{c.s1P1}</p>
          <p>{c.s1P2}</p>
        </section>
        <section>
          <Icon name="lock" size={24} />
          <h2>{c.s2T}</h2>
          <p>{c.s2P}</p>
        </section>
        <section>
          <Icon name="monitor" size={24} />
          <h2>{c.s3T}</h2>
          <p>{c.s3P}</p>
        </section>
        <section>
          <Icon name="shield" size={24} />
          <h2>{c.s4T}</h2>
          <p>{c.s4P1}</p>
          <p>{c.s4P2}</p>
        </section>
      </div>
      <aside className="privacy-official">
        <span className="eyebrow">{c.asideEyebrow}</span>
        <h2>{c.asideTitle}</h2>
        <p>{c.asideBody}</p>
        {shop.terms && <a
          href={shop.terms}
          target="_blank"
          rel="noopener noreferrer"
          className="button primary"
        >
          {c.asideBtn} <Icon name="external" size={16} />
        </a>}
        {config?.support_email && (
          <a className="privacy-contact" href={`mailto:${config.support_email}`}>
            <Icon name="mail" size={17} /> {config.support_email}
          </a>
        )}
        {config?.support_phone && (
          <a
            className="privacy-contact"
            href={`tel:${config.support_phone.replace(/[^+0-9]/g, "")}`}
          >
            <Icon name="phone" size={17} /> {config.support_phone}
          </a>
        )}
      </aside>
    </section>
  );
}

function Downloads({ lang }: { lang: Lang }) {
  const releases = useResource<List<Release>>("/releases");
  const toast = useToast();

  const published = (releases.data?.items ?? []).filter(releaseIsDownloadable);

  const c =
    lang === "en"
      ? {
          eyebrow: "BIRDESK",
          title: "Download birdesk.",
          lead: "Choose Lite for instant help or Technician for lab operations and SmartAssist.",
          loading: "Checking available downloads…",
          published: "Published build",
          version: "Version",
          downloadFor: "Download for",
          size: "Size",
          publishedAt: "Published",
          verify: "File verification",
          copied: "SHA-256 checksum copied",
          copyFallback: "Select the checksum text to copy.",
          copyBtn: "Copy checksum",
          emptyEyebrow: "WE TAKE CARE OF THE NEXT STEP",
          emptyTitle: "Client builds are not listed here yet.",
          emptyBody:
            "No published releases are listed on this endpoint right now. Open a support request or launch your shop SmartAssist instance.",
          emptyBtn: "Request support",
          g1T: "birdesk Lite — Instant client",
          g1B: "Clean portable client: shows your Device ID & temporary PIN, includes Light/Dark theme, IT/EN selector, and an Options dialog for network relay settings.",
          g2T: "birdesk Technician + SmartAssist",
          g2B: "Technician client with access to SmartAssist. Linking remote sessions, device enrollment and signed session timing requires the integrated server profile; local Store can be used independently.",
          g3T: "P2P & minimal VPS Relay options",
          g3B: "Encrypted peer-to-peer connections when the network allows, with a relay fallback. Relay operators can see connection metadata; the shop chooses where its SmartAssist records are hosted.",
        }
      : {
          eyebrow: "BIRDESK",
          title: "Scarica birdesk.",
          lead: "Scegli birdesk Lite per assistenza immediata o Technician per laboratorio e SmartAssist.",
          loading: "Verifica dei download disponibili…",
          published: "Versione pubblicata",
          version: "Versione",
          downloadFor: "Scarica per",
          size: "Dimensione",
          publishedAt: "Pubblicata",
          verify: "Verifica del file",
          copied: "Codice SHA-256 copiato",
          copyFallback: "Copia il codice selezionando il testo.",
          copyBtn: "Copia codice",
          emptyEyebrow: "CI OCCUPIAMO NOI DEL PROSSIMO PASSO",
          emptyTitle: "Il client non è ancora pubblicato qui.",
          emptyBody:
            "Nessuna release pubblica è configurata su questo endpoint in questo momento. Apri una richiesta o usa i pacchetti distribuiti dal laboratorio.",
          emptyBtn: "Richiedi assistenza",
          g1T: "birdesk Lite — Client immediato",
          g1B: "Client portatile essenziale: mostra ID dispositivo e password temporanea, integra tema Chiaro/Scuro, lingua IT/EN e finestra Opzioni.",
          g2T: "birdesk Technician + SmartAssist",
          g2B: "Client per operatori con accesso a SmartAssist. Il collegamento fra sessioni remote, registrazione dispositivi e tempi firmati richiede il profilo server integrato; lo Store locale funziona anche separatamente.",
          g3T: "Opzioni P2P e Relay VPS minimale",
          g3B: "Connessioni cifrate P2P quando la rete lo permette, con relay di supporto. Il relay vede i metadati della connessione; il laboratorio sceglie dove ospitare il proprio archivio SmartAssist.",
        };

  return (
    <section className="page-width public-section">
      <PublicHeading label={c.eyebrow} title={c.title}>
        {c.lead}
      </PublicHeading>
      {releases.loading ? (
        <Loading label={c.loading} />
      ) : releases.error ? (
        <ErrorState error={releases.error} retry={releases.refresh} />
      ) : published.length ? (
        <div className="download-grid">
          {published.map((release) => (
            <article className="download-card" key={release.id}>
              <div className="download-card-head">
                <span className="step-icon">
                  <Icon name="monitor" size={28} />
                </span>
                <Badge tone="green">{c.published}</Badge>
              </div>
              <h2>{release.platform}</h2>
              <p>
                {release.architecture} · {c.version} {release.version}
              </p>
              <a
                className="button primary"
                href={safeUrl(release.download_url) ?? undefined}
                download
              >
                <Icon name="download" />
                {c.downloadFor} {release.platform}
              </a>
              <dl>
                <div>
                  <dt>{c.size}</dt>
                  <dd>{(release.size_bytes / 1048576).toFixed(1)} MB</dd>
                </div>
                <div>
                  <dt>{c.publishedAt}</dt>
                  <dd>{dateTime(release.published_at, lang)}</dd>
                </div>
              </dl>
              <details className="download-hash">
                <summary>{c.verify}</summary>
                <p>SHA-256</p>
                <code>{release.sha256}</code>
                <button
                  className="text-button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(release.sha256);
                      toast(c.copied);
                    } catch {
                      toast(c.copyFallback);
                    }
                  }}
                >
                  <Icon name="copy" size={15} />
                  {c.copyBtn}
                </button>
              </details>
            </article>
          ))}
        </div>
      ) : (
        <div className="download-empty">
          <div className="download-empty-icon">
            <Icon name="download" size={42} />
          </div>
          <div>
            <span className="eyebrow">{c.emptyEyebrow}</span>
            <h2>{c.emptyTitle}</h2>
            <p>{c.emptyBody}</p>
            <Link href="/support" className="button primary">
              {c.emptyBtn}
            </Link>
          </div>
        </div>
      )}
      <div className="download-guidance">
        <article>
          <Icon name="play" />
          <h3>{c.g1T}</h3>
          <p>{c.g1B}</p>
        </article>
        <article>
          <Icon name="monitor" />
          <h3>{c.g2T}</h3>
          <p>{c.g2B}</p>
        </article>
        <article>
          <Icon name="shield" />
          <h3>{c.g3T}</h3>
          <p>{c.g3B}</p>
        </article>
      </div>
    </section>
  );
}

function Support({
  lang,
  onTrack,
}: {
  lang: Lang;
  onTrack: (token: string) => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [created, setCreated] = useState<{
    number: string;
    tracking_token: string;
  } | null>(null);
  const toast = useToast();

  const submitBusy = useRef(false);
  const submissionKeys = useRef(createSubmissionKeys());

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitBusy.current) return;
    submitBusy.current = true;
    const data = Object.fromEntries(
      new FormData(event.currentTarget).entries(),
    );
    setPending(true);
    setError(null);
    const payload = {
      ...Object.fromEntries(Object.entries(data).map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value])),
      device_id: String(data.device_id || '').trim() || null,
      consent: data.consent === "on",
    };
    try {
      setCreated(
        await request("/support-request", "POST", payload, undefined, submissionKeys.current.forPayload(payload) || undefined),
      );
    } catch (e) {
      setError(e as Error);
    } finally {
      submitBusy.current = false;
      setPending(false);
    }
  }

  const c =
    lang === "en"
      ? {
          eyebrow: "HERE TO HELP",
          titleCreated: "Request received.",
          titleForm: "Where shall we begin?",
          leadCreated:
            "Save your tracking code to read updates and reply to the technician.",
          leadForm:
            "Tell us what happened. A technician will review your case and get back to you.",
          yourReq: "YOUR REQUEST",
          codeDesc:
            "The personal code below unlocks your conversation page. Store it safely.",
          codeLabel: "Access code",
          copied: "Code copied",
          copyFallback: "Select the code text to copy it.",
          copyBtn: "Copy code",
          trackBtn: "Follow request",
          nameL: "Full name *",
          nameP: "How should we call you?",
          emailL: "Email *",
          emailP: "name@example.com",
          phoneL: "Phone",
          phoneP: "A phone number to reach you",
          devL: "birdesk ID",
          devH: "If the client is already open. Optional.",
          devP: "Your device ID",
          subL: "Briefly, what is happening? *",
          subP: "Example: printer does not respond",
          descL: "Add a few details *",
          descH: "Never enter passwords, banking codes or secrets.",
          descP:
            "When did it start? Is there an error message? Which device are you using?",
          consent:
            "I authorize the workshop to use these details to manage and reply to my support request. Remote access still requires my separate confirmation.",
          privacyLink: "How we protect your data",
          reqNote: "* Required fields",
          sending: "Sending…",
          sendBtn: "Submit request",
          asideT1: "Tell us",
          asideT2: "what happened.",
          asideDesc:
            "A clear request helps the technician understand the problem and prepare the intervention.",
          beforeSend: "Before sending",
          b1: "Mention the computer or app involved.",
          b2: "Include the exact wording of any error message.",
          b3: "Tell us what troubleshooting steps you already tried.",
          noPwd: "We never ask for passwords in this form.",
        }
      : {
          eyebrow: "SIAMO QUI PER AIUTARTI",
          titleCreated: "Richiesta ricevuta.",
          titleForm: "Da dove cominciamo?",
          leadCreated:
            "Conserva il tuo codice per leggere gli aggiornamenti e rispondere al tecnico.",
          leadForm:
            "Raccontaci il problema. Un tecnico potrà prendere in carico la tua richiesta e contattarti.",
          yourReq: "LA TUA RICHIESTA",
          codeDesc:
            "Il codice qui sotto permette di accedere alla conversazione. Tienilo in un posto sicuro.",
          codeLabel: "Codice di accesso",
          copied: "Codice copiato",
          copyFallback: "Seleziona il codice per copiarlo.",
          copyBtn: "Copia codice",
          trackBtn: "Segui la richiesta",
          nameL: "Nome e cognome *",
          nameP: "Come ti chiami?",
          emailL: "Email *",
          emailP: "nome@esempio.it",
          phoneL: "Telefono",
          phoneP: "Un recapito per contattarti",
          devL: "ID birdesk",
          devH: "Se hai già aperto il client. È facoltativo.",
          devP: "ID del tuo dispositivo",
          subL: "In poche parole, cosa succede? *",
          subP: "Ad esempio: la stampante non risponde",
          descL: "Aggiungi qualche dettaglio *",
          descH: "Non inserire password, codici di accesso o dati riservati.",
          descP:
            "Da quando succede? Compare un messaggio di errore? Quale dispositivo stai usando?",
          consent:
            "Autorizzo il laboratorio a usare questi dati per gestire e rispondere alla mia richiesta. L’accesso remoto al computer richiede una successiva autorizzazione.",
          privacyLink: "Come usiamo i tuoi dati",
          reqNote: "* Campi obbligatori",
          sending: "Invio in corso…",
          sendBtn: "Invia richiesta",
          asideT1: "Descrivi",
          asideT2: "il problema.",
          asideDesc:
            "La richiesta aiuta il tecnico a capire il problema e a preparare l’intervento.",
          beforeSend: "Prima di inviare",
          b1: "Indica il computer o il programma coinvolto.",
          b2: "Riporta il testo dell’eventuale errore.",
          b3: "Spiega cosa hai già provato a fare.",
          noPwd: "Non ti chiediamo password in questo modulo.",
        };

  return (
    <section className="page-width public-section">
      <PublicHeading
        label={c.eyebrow}
        title={created ? c.titleCreated : c.titleForm}
      >
        {created ? c.leadCreated : c.leadForm}
      </PublicHeading>
      <div className="support-layout">
        <div className="public-form-card">
          {created ? (
            <div className="request-success">
              <span className="success-check">
                <Icon name="check" size={32} />
              </span>
              <span className="eyebrow">{c.yourReq}</span>
              <h2>{created.number}</h2>
              <p>{c.codeDesc}</p>
              <div className="tracking-secret">
                <span>{c.codeLabel}</span>
                <code>{created.tracking_token}</code>
                <button
                  className="text-button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(
                        created.tracking_token,
                      );
                      toast(c.copied);
                    } catch {
                      toast(c.copyFallback);
                    }
                  }}
                >
                  <Icon name="copy" size={16} />
                  {c.copyBtn}
                </button>
              </div>
              <button
                className="button primary"
                onClick={() => onTrack(created.tracking_token)}
              >
                {c.trackBtn}
              </button>
            </div>
          ) : (
            <form onSubmit={submit}>
              <div className="form-grid">
                <Field label={c.nameL}>
                  <input
                    name="name"
                    autoComplete="name"
                    minLength={2}
                    maxLength={160}
                    required
                    placeholder={c.nameP}
                  />
                </Field>
                <Field label={c.emailL}>
                  <input
                    name="email"
                    type="email"
                    autoComplete="email"
                    maxLength={254}
                    required
                    placeholder={c.emailP}
                  />
                </Field>
                <Field label={c.phoneL}>
                  <input
                    name="phone"
                    type="tel"
                    autoComplete="tel"
                    maxLength={40}
                    placeholder={c.phoneP}
                  />
                </Field>
                <Field label={c.devL} hint={c.devH}>
                  <input
                    name="device_id"
                    inputMode="numeric"
                    maxLength={32}
                    placeholder={c.devP}
                  />
                </Field>
                <Field label={c.subL} className="wide">
                  <input
                    name="subject"
                    minLength={3}
                    maxLength={200}
                    required
                    placeholder={c.subP}
                  />
                </Field>
                <Field label={c.descL} className="wide" hint={c.descH}>
                  <textarea
                    name="description"
                    rows={6}
                    minLength={10}
                    maxLength={12000}
                    required
                    placeholder={c.descP}
                  />
                </Field>
              </div>
              <div className="honeypot" aria-hidden="true">
                <label>
                  Website
                  <input name="website" tabIndex={-1} autoComplete="off" />
                </label>
              </div>
              <label className="check-field consent">
                <input type="checkbox" name="consent" required />
                <span>{c.consent}</span>
              </label>
              <a
                className="text-button form-privacy-link"
                href="/privacy"
                target="_blank"
                rel="noreferrer"
              >
                {c.privacyLink} <Icon name="external" size={14} />
              </a>
              {error && <ErrorState error={error} />}
              <div className="form-actions">
                <span className="required-note">{c.reqNote}</span>
                <button className="button primary" disabled={pending}>
                  {pending ? (
                    <>
                      <span className="spinner" />
                      {c.sending}
                    </>
                  ) : (
                    <>
                      {c.sendBtn}
                      <Icon name="message" size={18} />
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
        <aside className="support-aside">
          <span className="aside-icon">
            <Icon name="users" size={28} />
          </span>
          <h2>
            {c.asideT1}
            <br />
            {c.asideT2}
          </h2>
          <p>{c.asideDesc}</p>
          <div className="aside-divider" />
          <h3>{c.beforeSend}</h3>
          <ul>
            <li>{c.b1}</li>
            <li>{c.b2}</li>
            <li>{c.b3}</li>
          </ul>
          <div className="aside-tip">
            <Icon name="lock" size={18} />
            <span>{c.noPwd}</span>
          </div>
        </aside>
      </div>
    </section>
  );
}

function Tracking({
  lang,
  token,
  setToken,
}: {
  lang: Lang;
  token: string;
  setToken: (token: string) => void;
}) {
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const commentBusy = useRef(false);
  const ticket = useResource<Ticket>(
    token ? "/track" : null,
    token ? { token } : undefined,
  );

  async function comment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (commentBusy.current) return;
    const form = event.currentTarget;
    const body = String(new FormData(form).get("body") || '').trim();
    if (body.length < 2) { setError(new Error(lang === 'en' ? 'Write at least two characters.' : 'Scrivi almeno due caratteri.')); return; }
    commentBusy.current = true;
    setPending(true);
    setError(null);
    try {
      await request("/track/comments", "POST", {
        token, body,
      });
      form.reset();
      ticket.refresh();
    } catch (e) {
      setError(e as Error);
    } finally {
      commentBusy.current = false;
      setPending(false);
    }
  }

  const c =
    lang === "en"
      ? {
          eyebrow: "STAY IN TOUCH",
          title: "Your request.",
          lead: "Enter the tracking code received after submission to view updates and reply to your technician.",
          codeL: "Access code",
          codeH: "Your personal tracking code, separate from the ticket number.",
          codeP: "Paste your code",
          openBtn: "Open request",
          otherCode: "Use another code",
          openedOn: "Opened on",
          yourMsg: "Your request",
          updateFallback: "Update",
          addMsg: "Add a message",
          msgP: "Write an update or reply to the technician…",
          sending: "Sending…",
          sendMsg: "Send message",
          exitBtn: "Leave conversation",
        }
      : {
          eyebrow: "RESTIAMO IN CONTATTO",
          title: "La tua richiesta.",
          lead: "Inserisci il codice ricevuto all’apertura per leggere gli aggiornamenti e rispondere al tecnico.",
          codeL: "Codice di accesso",
          codeH: "È il codice personale, diverso dal numero della richiesta.",
          codeP: "Incolla il tuo codice",
          openBtn: "Apri richiesta",
          otherCode: "Usa un altro codice",
          openedOn: "Aperta il",
          yourMsg: "La tua richiesta",
          updateFallback: "Aggiornamento",
          addMsg: "Aggiungi un messaggio",
          msgP: "Scrivi un aggiornamento o rispondi al tecnico…",
          sending: "Invio…",
          sendMsg: "Invia messaggio",
          exitBtn: "Esci dalla conversazione",
        };

  return (
    <section className="page-width narrow public-section">
      <PublicHeading label={c.eyebrow} title={c.title}>
        {c.lead}
      </PublicHeading>
      {!token ? (
        <form
          className="public-form-card tracking-form"
          onSubmit={(e) => {
            e.preventDefault();
            setToken(input.trim());
          }}
        >
          <Field label={c.codeL} hint={c.codeH}>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              minLength={20}
              maxLength={200}
              pattern="[A-Za-z0-9_-]{20,200}"
              autoComplete="off"
              spellCheck={false}
              required
              placeholder={c.codeP}
            />
          </Field>
          <button className="button primary" type="submit">
            {c.openBtn}
          </button>
        </form>
      ) : (
        <>
          {ticket.loading ? (
            <Loading />
          ) : ticket.error ? (
            <>
              <ErrorState error={ticket.error} retry={ticket.refresh} />
              <button className="text-button" onClick={() => { setInput(""); setError(null); setToken(""); }}>
                {c.otherCode}
              </button>
            </>
          ) : (
            ticket.data && (
              <div className="tracking-ticket">
                <div className="ticket-title">
                  <span className="eyebrow">{ticket.data.number}</span>
                  <Status value={ticket.data.status} />
                  <h2>{ticket.data.subject}</h2>
                  <p>
                    {c.openedOn} {dateTime(ticket.data.created_at, lang)}
                  </p>
                </div>
                <div className="conversation">
                  <article className="comment initial">
                    <span className="comment-meta">{c.yourMsg}</span>
                    <p>{ticket.data.description}</p>
                  </article>
                  {(ticket.data.comments ?? [])
                    .filter((cm) => !cm.internal)
                    .map((cm) => (
                      <article key={cm.id} className="comment">
                        <div className="comment-meta">
                          <strong>
                            {cm.author_name || cm.author || c.updateFallback}
                          </strong>
                          <time>{dateTime(cm.created_at, lang)}</time>
                        </div>
                        <p>{cm.body}</p>
                      </article>
                    ))}
                </div>
                {ticket.data.status !== "closed" && (
                  <form className="reply-form" onSubmit={comment}>
                    <Field label={c.addMsg}>
                      <textarea
                        name="body"
                        required
                        minLength={2}
                        maxLength={10000}
                        rows={4}
                        placeholder={c.msgP}
                      />
                    </Field>
                    {error && <ErrorState error={error} />}
                    <button
                      type="submit"
                      className="button primary"
                      disabled={pending}
                    >
                      {pending ? c.sending : c.sendMsg}
                    </button>
                  </form>
                )}
                <button className="text-button" onClick={() => { setInput(""); setError(null); setToken(""); }}>
                  {c.exitBtn}
                </button>
              </div>
            )
          )}
        </>
      )}
    </section>
  );
}
