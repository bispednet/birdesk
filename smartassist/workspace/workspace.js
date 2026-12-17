/* birdesk technician workspace. All operational records come from the Rust APIs. */
window.BirdeskWorkspace = (function () {
  'use strict';
  const C = BirdeskCore;
  const esc = C.escape;
  const api = (path, method, data) => BirdeskAuth.request('/birdesk/v2' + path, method, data);
  const legacy = path => BirdeskAuth.request('/smartassist/api' + path);
  const authApi = (path, method, data) => BirdeskAuth.request('/birdesk/v1' + path, method, data);
  const tr = (key, fb, vars) => (typeof window !== 'undefined' && window.BirdeskI18n?.t?.(key, vars)) || fb;
  const isEn = () => typeof window !== 'undefined' && window.BirdeskI18n?.get?.() === 'en';
  const locale = () => (isEn() ? 'en-GB' : 'it-IT');

  let view = 'repairs', securityTab = 'general', initialized = false, poller = null, user = null;
  let repairsDate = '', resumeTimer = null;
  let devices = [], sessions = [], selectedCustomer = null, customerTarget = null, report = null;
  let selectedBilling = null, refreshing = false, reportFilters = {};
  let handover = null;
  let modalFocus = new Map(), customerDebounce = null, toastTimer = null;
  let generation = 0, knownDeviceIds = null;
  let smartAssistInitialized = false, reportVersion = 0, securityVersion = 0;
  let recoveryMustAcknowledge = false;
  const enrollmentRequired = () => BirdeskAuth.capabilities?.mfa_enrollment_required === true;

  const byId = id => document.getElementById(id);
  const icon = (name, size = 22) => {
    const paths = {
      monitor: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
      arrow: '<path d="M5 12h14M14 7l5 5-5 5"/>',
      clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      people: '<circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6M18 15a5 5 0 0 1 3 4v2"/>',
      shield: '<path d="M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3zM8 12l3 3 5-6"/>',
      search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M16 16l5 5"/>',
      file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5"/>'
    };
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.monitor}</svg>`;
  };

  function singleSubmission(handler) {
    return async event => {
      event.preventDefault();
      const finish = C.beginSubmission(event.currentTarget); if (!finish) return;
      try { await handler(event); } finally { finish(); }
    };
  }

  function notify(message, type = 'success') {
    const toast = byId('toast');
    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.setAttribute('aria-label', isEn() ? 'Dismiss message' : 'Chiudi messaggio');
    dismiss.textContent = '×';
    dismiss.addEventListener('click', () => { clearTimeout(toastTimer); toast.hidden = true; });
    toast.replaceChildren(document.createTextNode(message), dismiss);
    toast.className = 'toast ' + type; toast.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { toast.hidden = true; }, type === 'error' ? 10000 : 5500);
  }

  function empty(title, text, glyph = 'monitor') {
    return `<div class="empty-state"><span>${icon(glyph, 30)}</span><strong>${esc(title)}</strong>${text ? `<p>${esc(text)}</p>` : ''}</div>`;
  }

  const isShop = () => C.localStore(BirdeskAuth.capabilities);

  // Only hosts with the update protocol can opt in. The renderer never
  // chooses an installer, URL, version or path for the native process.
  const hasUpdater = () => window.__BIRDESK_DESKTOP_APP__ === true &&
    window.__SMARTASSIST_UPDATES__ === true && typeof window.chrome?.webview?.postMessage === 'function' &&
    typeof window.chrome.webview.addEventListener === 'function';
  let update = {state:'idle'}, updateManual = false, updateLater = false, updatePending = '';
  let updateTimer;

  function updateBlocker() {
    if (window.BirdeskBackups?.busy() || BirdeskCheckout.busy() || byId('optMultiTechnician')?.disabled) return 'busy';
    if (!hasUpdater() || document.hidden || document.querySelector('.modal-overlay.active, dialog[open], form[aria-busy="true"]')) return 'busy';
    if (!BirdeskAuth.authenticated) {
      const login = byId('loginForm');
      return login && !login.hidden && byId('mfaFields')?.hidden &&
        !byId('username').value && !byId('password').value && !byId('loginSubmit').disabled ? '' : 'login';
    }
    if (recoveryMustAcknowledge || enrollmentRequired() || byId('confirmMfaForm')) return 'security';
    if (document.querySelector('[data-logo-dirty]')) return 'options';
    if (handover || !byId('pickupPrompt').hidden || document.querySelector('[data-billing-session]:checked')) return 'busy';
    if (technicianOpen || launching) return 'session';
    if (!lastLaunch && (byId('connectionNote')?.value || byId('remoteId')?.value || selectedCustomer || launchSource)) return 'connection';
    // Include drafts in hidden tabs. Compare the controls in place, without
    // copying passwords or passphrases into the update state.
    for (const field of document.querySelectorAll('#securityView form :is(input,textarea,select)')) {
      if (field.id === 'waTemplateEvent') continue;
      const changed = field.type === 'checkbox' ? field.checked !== field.defaultChecked
        : field.tagName === 'SELECT' ? field.selectedIndex !== Math.max(0, Array.from(field.options).findIndex(o => o.defaultSelected))
        : field.value !== field.defaultValue;
      if (changed) return 'options';
    }
    return '';
  }
  // Queried again by the desktop immediately before the final handoff.
  function canInstallUpdate() {
    return !updateBlocker() && !sessions.some(s => s.state === 'active' && !s.ended_at);
  }

  function updateHint(reason, en) {
    const text = {
      network: en ? 'Check your internet connection and retry.' : 'Controlla la connessione a Internet e riprova.',
      signature: en ? 'The installer did not pass verification. Installation blocked.' : 'Il file non ha superato la verifica. Installazione bloccata.',
      catalog: en ? 'The update list is unavailable. Try again later.' : 'Elenco aggiornamenti non disponibile. Riprova più tardi.',
      disk: en ? 'Check disk space and permissions.' : 'Controlla lo spazio libero e i permessi sul disco.',
      installer: en ? 'Windows could not start the installer.' : 'Windows non è riuscito ad avviare l’installazione.',
      busy: en ? 'Finish the current task and close any open tickets or dialogs.' : 'Completa le operazioni in corso e chiudi le schede o finestre aperte.',
      cancelled: en ? 'Installation cancelled. You can try again when ready.' : 'Installazione annullata. Puoi riprovare quando vuoi.',
      login: en ? 'Finish signing in or clear the sign-in fields.' : 'Completa l’accesso o svuota i campi di accesso.',
      security: en ? 'Complete two-factor setup and save your recovery codes.' : 'Completa la verifica in due passaggi e salva i codici di recupero.',
      options: en ? 'Save or undo changes in Options first.' : 'Prima salva o annulla le modifiche in Opzioni.',
      connection: en ? 'Complete or clear the connection form in Remote support.' : 'Completa o svuota il modulo in Teleassistenza.',
      session: en ? 'End remote sessions and close Technician first.' : 'Termina le sessioni remote e chiudi Technician prima di procedere.',
      service: en ? 'Could not check active sessions. Check the service and retry.' : 'Impossibile verificare le sessioni attive. Controlla il servizio e riprova.',
      timeout: en ? 'SmartAssist did not respond. Try again from Help.' : 'SmartAssist non ha risposto. Riprova dal menu Aiuto.'
    };
    return Object.hasOwn(text, reason) ? text[reason] : '';
  }

  function renderUpdate() {
    if (!hasUpdater()) return;
    const {state, version, current, percent, reason} = update;
    const panel = byId('desktopUpdate'), en = isEn();
    const active = BirdeskAuth.authenticated && !enrollmentRequired() && !recoveryMustAcknowledge;
    const busy = updatePending || state === 'checking' || state === 'downloading' || state === 'installing';
    const check = byId('checkDesktopUpdate');
    if (check) check.disabled = !!updatePending || state === 'installing';
    if (byId('desktopVersion')) byId('desktopVersion').textContent = current ? 'SmartAssist ' + current + ' · ' : '';
    panel.hidden = updateLater || state === 'idle' || !(updateManual || (active && ['available','ready'].includes(state)));
    if (panel.hidden) return;
    if (active && panel.parentElement !== byId('workspaceMain')) byId('workspaceMain').prepend(panel);
    if (!active && panel.parentElement !== document.body) byId('authScreen').before(panel);
    const product = 'SmartAssist' + (version ? ' ' + version : '');
    const titles = {
      checking:en ? 'Checking for updates…' : 'Verifica aggiornamenti…',
      current:en ? 'SmartAssist is up to date' : 'SmartAssist è aggiornato',
      available:en ? product + ' is available' : product + ' disponibile',
      downloading:en ? 'Downloading ' + product : 'Download di ' + product,
      ready:en ? product + ' is ready to install' : product + ' pronto da installare',
      installing:en ? 'Starting the installer…' : 'Avvio dell’installazione…',
      error:en ? 'SmartAssist update unavailable' : 'Aggiornamento SmartAssist non disponibile'
    };
    const details = {
      current:current || '',
      available:en ? 'Keep working while the update downloads.' : 'Puoi continuare a lavorare durante il download.',
      downloading:en ? 'SmartAssist will verify the downloaded file.' : 'SmartAssist verificherà il file scaricato.',
      ready:en ? 'File verified. SmartAssist will close after confirmation.' : 'File verificato. SmartAssist si chiuderà dopo la conferma.',
      error:en ? 'Please try again later.' : 'Riprova più tardi.'
    };
    panel.dataset.state = state;
    const title = byId('desktopUpdateTitle'), hint = byId('desktopUpdateHint');
    const detail = updatePending === 'sessions' ? (en ? 'Checking active sessions…' : 'Controllo sessioni attive…')
      : updateHint(reason,en) || details[state] || '';
    if (title.textContent !== titles[state]) title.textContent = titles[state];
    if (hint.textContent !== detail) hint.textContent = detail;
    const progress = byId('desktopUpdateProgress');
    progress.hidden = !['checking','downloading'].includes(state);
    if (state === 'downloading' && Number.isFinite(percent) && percent >= 0 && percent <= 100) progress.value = percent;
    else progress.removeAttribute('value');
    const action = byId('desktopUpdateAction'), later = byId('desktopUpdateLater');
    action.hidden = !['available','ready','error'].includes(state);
    action.disabled = !!busy;
    action.textContent = state === 'ready' ? (en ? 'Install update' : 'Installa aggiornamento')
      : state === 'available' ? (en ? 'Download' : 'Scarica') : (en ? 'Retry' : 'Riprova');
    later.hidden = state === 'installing' || updatePending === 'install';
    later.textContent = state === 'current' || state === 'error' ? (en ? 'Dismiss' : 'Chiudi')
      : state === 'downloading' || state === 'checking' ? (en ? 'Hide' : 'Nascondi') : (en ? 'Later' : 'Più tardi');
  }

  function receiveUpdate({data}) {
    if (!hasUpdater() || data?.type !== 'smartassist-update' ||
        !['idle','checking','current','available','downloading','ready','installing','error'].includes(data.state)) return;
    const safeVersion = value => typeof value === 'string' && /^[0-9][0-9a-zA-Z.+-]{0,62}$/.test(value) ? value : '';
    const version = safeVersion(data.version);
    if (['available','ready'].includes(data.state) && !version) return;
    // Reveal the result of an explicit menu action. A completed background
    // download must not pull the operator away from the task in progress.
    const reveal = data.manual === true && (updatePending === 'check' || data.state === 'checking' ||
      byId('desktopUpdate').hidden || (data.state === 'ready' && update.state === 'ready'));
    clearTimeout(updateTimer);
    updatePending = '';
    update = {state:data.state, version, current:safeVersion(data.current) || update.current,
      percent:data.percent, reason:typeof data.reason === 'string' ? data.reason : ''};
    if (typeof data.manual === 'boolean') updateManual = data.manual;
    if (updateManual) updateLater = false;
    renderUpdate();
    if (reveal && !document.querySelector('.modal-overlay.active')) {
      byId('desktopUpdate').scrollIntoView({block:'nearest'});
    }
  }

  function sendUpdate(action) {
    if (!hasUpdater() || !['check','status','install','download','later'].includes(action)) return;
    if (!['later','status'].includes(action)) {
      updatePending = action;
      updateLater = false; updateManual = true;
      clearTimeout(updateTimer);
      updateTimer = setTimeout(() => receiveUpdate({data:{type:'smartassist-update', state:'error', reason:'timeout'}}), 30000);
      renderUpdate();
    }
    try { window.chrome.webview.postMessage('smartassist:update:' + action); }
    catch { receiveUpdate({data:{type:'smartassist-update', state:'error', reason:'timeout'}}); }
  }

  async function requestInstall() {
    const candidate = update, epoch = generation;
    let reason = updateBlocker();
    if (!reason && BirdeskAuth.authenticated) {
      updatePending = 'sessions';
      renderUpdate();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const result = await (await BirdeskAuth.fetch('/birdesk/v2/sessions?state=active', {signal:controller.signal})).json();
        const rows = Array.isArray(result) ? result : result.items;
        if (!Array.isArray(rows) || rows.some(s => typeof s?.state !== 'string')) reason = 'service';
        else if (rows.some(s => s.state === 'active' && !s.ended_at)) reason = 'session';
        else if (isShop() && view !== 'remote') sessions = []; // Clear a stale, unpolled timer.
      } catch { reason = 'service'; }
      finally { clearTimeout(timer); }
    }
    if (update !== candidate || epoch !== generation || updateLater) return;
    updatePending = '';
    reason ||= updateBlocker();
    if (reason) { update.reason = reason; renderUpdate(); return; }
    sendUpdate('install');
  }

  function initUpdates() {
    if (!hasUpdater()) return;
    window.chrome.webview.addEventListener('message', receiveUpdate);
    window.addEventListener('birdesk:langchange', renderUpdate);
    byId('desktopUpdateAction').addEventListener('click', () => {
      if (updatePending || updateLater) return;
      if (update.state === 'available') return sendUpdate('download');
      if (update.state === 'ready') return requestInstall();
      if (update.state === 'error') return sendUpdate('check');
    });
    byId('desktopUpdateLater').addEventListener('click', () => {
      if (updatePending === 'install') return;
      updateManual = false; updateLater = true; updatePending = '';
      clearTimeout(updateTimer);
      renderUpdate();
      sendUpdate('later');
    });
    sendUpdate('status');
  }
  // On a cold start the document may load before an older desktop host
  // registers its scripts. Ask the host before rendering the connection form.
  async function resolveDesktopHost() {
    const bridge = window.chrome?.webview;
    if (window.__BIRDESK_DESKTOP_APP__ === true || !bridge?.postMessage || !bridge.addEventListener) return;
    await new Promise(resolve => {
      const finish = () => {
        clearTimeout(timeout);
        bridge.removeEventListener?.('message', receive);
        resolve();
      };
      const receive = ({data}) => {
        if (data !== 'smartassist:desktop' && data !== 'smartassist:desktop+technician') return;
        window.__BIRDESK_DESKTOP_APP__ = true;
        window.__BIRDESK_TECHNICIAN__ = data === 'smartassist:desktop+technician';
        document.documentElement.classList.add('desktop-app');
        finish();
      };
      const timeout = setTimeout(finish, 800);
      bridge.addEventListener('message', receive);
      try { bridge.postMessage('smartassist:capabilities'); } catch { finish(); }
    });
  }
  const canPairLocalTime = () => BirdeskAuth.authenticated && isShop() &&
    BirdeskAuth.capabilities.store_mode === 'standalone' && location.origin === 'http://127.0.0.1:8095' &&
    window.__BIRDESK_DESKTOP_APP__ === true && typeof window.chrome?.webview?.postMessage === 'function';
  let localTimeState = 'idle', pairTimeout = null;
  let reportLoadedAt = 0, loadedQuery = '';

  function showLocalTimeState(state) {
    localTimeState = state;
    const node = byId('localTimeStatus'), en = isEn();
    if (!node) return;
    const paired = state === 'ok', failed = state === 'error';
    const available = canPairLocalTime();
    node.dataset.state = state;
    node.textContent = !available
      ? (en ? 'Viewing recorded hours' : 'Consultazione ore')
      : paired ? (en ? 'Technician paired on this PC' : 'Technician associato su questo PC')
      : failed ? (en ? 'Pairing not confirmed' : 'Associazione non confermata')
      : (en ? 'Pairing Technician…' : 'Associazione di Technician…');
    byId('localTimeRetry').hidden = !available || !failed;
    byId('localTimeHelp').textContent = !available
      ? (en ? 'To track new sessions on this PC, sign into the SmartAssist desktop app in local mode. Browser and LAN access cannot pair Technician.'
        : 'Per registrare nuove sessioni su questo PC accedi all’app desktop SmartAssist in modalità locale. L’associazione non è disponibile da browser o in LAN.')
      : failed ? (en ? 'Check that the SmartAssist service is running and both apps are up to date. Retry before connecting.'
        : 'Verifica che il servizio SmartAssist sia avviato e che entrambe le app siano aggiornate. Riprova prima di connetterti.')
      : (en ? 'With the SmartAssist service running, updated Technician counts each connection until disconnect, even when opened directly. Pairing ends at sign-out or session expiry.'
        : 'Con il servizio SmartAssist attivo, Technician aggiornato registra ogni sessione dalla connessione alla disconnessione, anche se lo apri direttamente. L’associazione termina quando esci o scade l’accesso.');
  }

  // Only the local Windows host receives the opaque pairing value. Never put it
  // in the renderer state, a launch URI, an error message or browser storage.
  async function pairLocalTime() {
    if (!canPairLocalTime() || enrollmentRequired() || recoveryMustAcknowledge ||
        ['pairing','waiting'].includes(localTimeState)) return;
    const epoch = generation;
    showLocalTimeState('pairing');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await BirdeskAuth.fetch('/birdesk/v1/local-time/pair', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:'{}', signal:controller.signal
      });
      const data = await response.json();
      if (epoch !== generation || !canPairLocalTime() || enrollmentRequired()) return;
      if (typeof data?.token !== 'string' || !/^[0-9a-f]{64}$/.test(data.token)) throw new Error();
      showLocalTimeState('waiting');
      pairTimeout = setTimeout(() => showLocalTimeState('error'), 5000);
      window.chrome.webview.postMessage('local-time:' + data.token);
    } catch {
      if (epoch === generation) {
        clearTimeout(pairTimeout);
        showLocalTimeState('error');
      }
    } finally { clearTimeout(timeout); }
  }

  function clearLocalTime() {
    if (!canPairLocalTime()) return;
    try { window.chrome.webview.postMessage('local-time:clear'); } catch {}
  }

  let launchSource = null, lastLaunch = null, launching = false;
  const launchAllowed = () => BirdeskAuth.authenticated && view === 'remote' && !enrollmentRequired() && !recoveryMustAcknowledge;
  const integrated = () => Boolean(window.__BIRDESK_TECHNICIAN__ && window.chrome?.webview?.postMessage);
  const connectLabel = en => integrated() ? (en ? 'Connect by ID' : 'Connetti con ID') : (en ? 'Open Technician' : 'Apri Technician');
  let technicianOpen = false;

  function technicianCommand(action) {
    if (!integrated()) return;
    window.chrome.webview.postMessage(JSON.stringify({type:'technician', action, language:isEn() ? 'en' : 'it'}));
  }
  function releaseTechnician() {
    if (!technicianOpen) return;
    technicianOpen = false;
    technicianCommand('return');
  }
  function openTechnician() {
    if (!integrated() || !launchAllowed() || technicianOpen || launching) return;
    technicianOpen = true;
    technicianCommand('open');
  }
  function openRemote() {
    if (!BirdeskAuth.authenticated || recoveryMustAcknowledge || enrollmentRequired()) return false;
    switchView('remote');
    // The operator's explicit navigation opens the real home. Restoring a URL,
    // refreshing the page and selecting a repair never start an external app.
    if (isShop() && integrated()) openTechnician();
    else byId('remoteId')?.focus();
    return true;
  }
  function technicianState(state) {
    const node = byId('technicianState'), en = isEn();
    if (!node || !launchAllowed()) return;
    technicianOpen = ['opening','embedded'].includes(state);
    const messages = {
      opening: en ? 'Opening Technician…' : 'Apertura di Technician…',
      returned: en ? 'End remote sessions in Technician.' : 'Per concludere una sessione, disconnettiti in Technician.',
      separate: en ? 'Technician is available in its own window.' : 'Technician è disponibile nella sua finestra.',
      'other-edition': en ? 'Lite or an earlier version is running. Finish your sessions, close it and retry.' : 'È aperto Lite o un client precedente. Termina le sessioni, chiudi il client e riprova.',
      unavailable: en ? 'Could not open Technician. Retry or check the installation.' : 'Apertura non riuscita. Riprova o verifica l’installazione.'
    };
    node.textContent = messages[state] || '';
    byId('technicianHome').disabled = technicianOpen;
    byId('technicianCancel').hidden = state !== 'opening';
    if (state === 'returned') byId('technicianHome').focus({preventScroll:true});
  }

  function technicianCard(en) {
    return `<section class="panel shop-guide technician-panel">
      <div class="panel-kicker">${icon('monitor', 20)} BIRDESK TECHNICIAN</div>
      <p>${en ? 'Address book, recent PCs, favourites, file transfers and settings.' : 'Rubrica, PC recenti, preferiti, trasferimento file e impostazioni.'}</p>
      <button id="technicianHome" type="button" class="btn btn-primary" data-action="technician-home">${en ? 'Open Technician here' : 'Apri Technician qui'} ${icon('arrow',16)}</button>
      <p id="technicianState" role="status" aria-live="polite"></p>
      <button id="technicianCancel" type="button" class="text-button" data-action="technician-return" hidden>${en ? 'Stay in SmartAssist' : 'Resta in SmartAssist'}</button>
      <a class="text-button" data-shop-support target="_blank" rel="noopener noreferrer">${en ? 'Download Lite for customers ↗' : 'Scarica Lite per il cliente ↗'}</a>
    </section>`;
  }

  function launchForm(local, en) {
    return `
      <section class="connect-card panel">
        <div class="panel-kicker">${icon('monitor')}<span>${integrated() ? (en ? 'QUICK CONNECTION' : 'COLLEGAMENTO RAPIDO') : 'BIRDESK TECHNICIAN'}</span><kbd class="keyboard-hint">Alt + R</kbd></div>
        <h2>${en ? 'Connect to a customer’s PC' : 'Collegati al PC del cliente'}</h2>
        <p>${en ? 'Ask the customer for their Birdesk Lite ID.' : 'Chiedi al cliente il suo ID di Birdesk Lite.'}</p>
        <form id="connectionForm">
          <div class="connection-customer customer-choice">
            <div id="remoteOrigin" hidden>
              <strong id="remoteOriginLabel"></strong>
              <button type="button" class="text-button" data-action="return-source" id="returnSource"></button>
            </div>
            <div id="customerChoiceLabel"><label>${en ? 'Customer' : 'Cliente'}</label><span id="connectionCustomer"></span></div>
            <button type="button" class="text-button" data-action="choose-launch-customer">${en ? 'Select customer' : 'Scegli cliente'}</button>
            <button class="text-button" type="button" id="clearLaunchCustomer" hidden>${en ? 'Clear selection' : 'Rimuovi selezione'}</button>
          </div>
          <label for="remoteId">${en ? 'PC’s Birdesk ID' : 'ID Birdesk del PC'}</label>
          <div class="connection-input">
            <input id="remoteId" name="device_id" ${local ? 'inputmode="numeric"' : ''} autocomplete="off" spellcheck="false" placeholder="123 456 789" maxlength="64" required aria-describedby="remoteIdHelp launchStatus">
            <button type="submit" class="btn btn-primary" id="connectSubmit">${connectLabel(en)} ${icon('arrow', 16)}</button>
          </div>
          <p class="field-help" id="remoteIdHelp">${en ? 'Paste the Lite message to extract the ID only. Enter the password in Technician.' : 'Se incolli il messaggio di Lite, usiamo solo l’ID. Inserisci la password in Technician.'}</p>
          <div class="launch-result" hidden id="launchResult">
            <p id="launchStatus" role="status" aria-live="polite"></p>
            <button type="button" class="text-button" data-action="reset-launch" id="resetLaunch">${en ? 'New connection' : 'Nuovo collegamento'}</button>
          </div>
          <section id="launchDeviceLinks" hidden></section>
          ${local ? `<p id="localCustomerHint" class="field-help" hidden>${en ? 'The timer uses the customer linked to this ID. To assign only this session use the button on its timer or report row.' : 'Il conteggio usa il cliente associato all’ID in rubrica. Per assegnare solo questa sessione usa il pulsante sul timer o nel report.'}</p>` : ''}
          ${local ? '' : `<label class="sr-only" for="connectionNote">${en ? 'Session reason' : 'Motivo dell’intervento'}</label>
          <input id="connectionNote" class="connection-note" maxlength="2000" placeholder="${en ? 'Reason for support (optional)' : 'Motivo dell’intervento (facoltativo)'}">`}
        </form>
      </section>`;
  }

  function shopGuide(en) {
    return `<aside class="panel shop-guide">
      <div class="panel-kicker">${icon('monitor', 20)} BIRDESK TECHNICIAN</div>
      <p>${en ? 'Install Technician on this PC. Customers only need Lite. To disconnect, close the session in Technician.' : 'Installa Technician su questo PC. Al cliente basta Lite. Per disconnetterti, chiudi la sessione in Technician.'}</p>
      <a class="text-button" data-shop-support target="_blank" rel="noopener noreferrer">${en ? 'Go to downloads ↗' : 'Vai ai download ↗'}</a>
    </aside>`;
  }

  function shopDirectory(en) {
    return `<section class="panel shop-directory" aria-labelledby="shopDirectoryLabel">
      <label id="shopDirectoryLabel" for="deviceSearch">${icon('people', 19)} ${en ? 'Shop address book' : 'Rubrica negozio'} <kbd class="keyboard-hint">Ctrl + K</kbd></label>
      <div class="directory-search">${icon('search', 18)}
        <input id="deviceSearch" type="search" autocomplete="off" spellcheck="false" maxlength="160" aria-controls="shopMatches"
          placeholder="${en ? 'Customer, PC name or ID' : 'Cliente, nome PC o ID'}">
      </div>
      <div id="shopMatches" hidden>
        <div class="shop-results-tools">
          <span id="shopSearchStatus" role="status"></span>
          <button type="button" class="text-button" id="shopRetry" hidden>${en ? 'Retry' : 'Riprova'}</button>
          <button type="button" class="text-button" id="shopClose">${en ? 'Close' : 'Chiudi'}</button>
        </div>
        <ul id="shopResults"></ul>
        <div class="shop-results-tools" id="shopPages" hidden>
          <button type="button" class="btn btn-secondary btn-sm" id="shopPrev">← ${en ? 'Previous' : 'Indietro'}</button>
          <button type="button" class="btn btn-secondary btn-sm" id="shopNext">${en ? 'Next' : 'Avanti'} →</button>
        </div>
      </div>
    </section>`;
  }

  // The shared directory belongs to this store. Fetch only on demand and never
  // copy devices, notes or credentials to a Technician account or browser storage.
  let dismissShopSearch;
  function bindShopDirectory() {
    const en = isEn(), epoch = generation, search = byId('deviceSearch'), panel = byId('shopMatches');
    const list = byId('shopResults'), status = byId('shopSearchStatus'), pages = byId('shopPages');
    const retry = byId('shopRetry'), previous = byId('shopPrev'), next = byId('shopNext');
    const pageSize = 4;
    let rows = [], start = 0, timer, version = 0, capped = false;
    const current = token => token === version && epoch === generation && search.isConnected && launchAllowed() && isShop();
    function clear() {
      clearTimeout(timer);
      version++;
      rows = [];
      start = 0;
      list.replaceChildren();
      pages.hidden = retry.hidden = true;
      status.textContent = '';
    }
    dismissShopSearch = () => {
      clear();
      panel.hidden = true;
      search.value = '';
    };
    function render() {
      const end = Math.min(start + pageSize, rows.length);
      status.textContent = rows.length
        ? `${start + 1}–${end} ${en ? 'of' : 'di'} ${rows.length}`
        : search.value.trim() ? (en ? 'No linked PC found.' : 'Nessun PC associato trovato.')
        : (en ? 'Link a PC from the customer record.' : 'Associa un PC dalla scheda cliente.');
      if (capped) status.textContent += en ? ' Partial list. Refine your search.' : ' Elenco parziale. Affina la ricerca.';
      pages.hidden = rows.length <= pageSize;
      previous.disabled = !start;
      next.disabled = end === rows.length;
      list.innerHTML = rows.slice(start, end).map(({name, id, label}, index) =>
        `<li><div><strong>${esc(name)}</strong><span>${label ? esc(label) + ' · ' : ''}<bdi class="mono">${esc(id)}</bdi></span></div>
          <div class="shop-result-actions"><button type="button" class="text-button" data-shop-edit="${start + index}" aria-label="${en ? 'Manage PCs for' : 'Gestisci PC di'} ${esc(name)} · ${esc(id)}">${en ? 'Manage' : 'Gestisci'}</button>
          <button type="button" class="btn btn-secondary btn-sm" data-shop-connect="${start + index}" aria-label="${en ? 'Connect to' : 'Connetti a'} ${esc(name)} · ${esc(id)}">${en ? 'Connect' : 'Connetti'}</button></div></li>`
      ).join('');
    }
    async function lookup(token, query) {
      if (!current(token)) return;
      try {
        const result = await api('/devices?q=' + encodeURIComponent(query));
        if (!current(token)) return;
        const items = Array.isArray(result) ? result : result.items;
        capped = items.length >= 2000 || result.total > items.length;
        rows = items.filter(d => d.customer_id && /^\d{6,16}$/.test(d.id))
          .map(d => ({ id:d.id, customer:d.customer_id, name:d.customer_name || d.customer_id, label:d.alias || d.hostname }))
          .sort((a,b) => a.name.localeCompare(b.name, locale()) || a.id.localeCompare(b.id));
        render();
      } catch {
        if (!current(token)) return;
        status.textContent = en ? 'Address book unavailable.' : 'Rubrica non disponibile.';
        retry.hidden = false;
      }
    }
    const sensitive = /[\r\n]|(?:password|\bpwd|\bpin|\bpasscode)\s*[:=]|^birdesk · ID:/i;
    function schedule(delay) {
      clear();
      panel.hidden = false;
      const raw = search.value.trim();
      if (sensitive.test(raw)) {
        search.value = '';
        status.textContent = en ? 'Paste only the ID.' : 'Incolla solo l’ID.';
        return;
      }
      const query = /^[\d\s]+$/.test(raw) ? raw.replace(/\s/g, '') : raw;
      status.textContent = en ? 'Searching…' : 'Ricerca in corso…';
      timer = setTimeout(lookup, delay, version, query);
    }
    search.addEventListener('focus', () => schedule(180));
    search.addEventListener('input', () => schedule(180));
    search.addEventListener('paste', e => {
      const raw = e.clipboardData?.getData('text/plain') || '';
      if (!sensitive.test(raw)) return;
      e.preventDefault();
      try { search.value = C.pastedSupportId(raw, true).id; schedule(0); }
      catch { dismissShopSearch(); notify(en ? 'Paste only the ID.' : 'Incolla solo l’ID.', 'error'); }
    });
    search.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); schedule(0); }
    });
    search.closest('.shop-directory').addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dismissShopSearch(); byId('remoteId').focus(); }
    });
    byId('shopClose').onclick = () => { dismissShopSearch(); byId('remoteId').focus(); };
    retry.onclick = () => schedule(0);
    previous.onclick = () => { start -= pageSize; render(); };
    next.onclick = () => { start += pageSize; render(); };
    list.addEventListener('click', async event => {
      const button = event.target.closest('[data-shop-edit],[data-shop-connect]');
      if (!button || launching || !current(version)) return;
      const row = rows[button.dataset.shopEdit ?? button.dataset.shopConnect];
      if (!row) return;
      const token = ++version, input = byId('remoteId'), draft = input.value, customer = selectedCustomer, launch = lastLaunch;
      button.disabled = true;
      try {
        // A colleague may have reassigned or unlinked this PC since the search.
        const fresh = await api('/devices/' + encodeURIComponent(row.id));
        if (!current(token) || !button.isConnected || launching || input.value !== draft || selectedCustomer !== customer || lastLaunch !== launch ||
            document.querySelector('.modal-overlay.active')) return;
        if (fresh.id !== row.id || fresh.customer_id !== row.customer) {
          notify(en ? 'PC link changed. Check the refreshed list.' : 'Associazione cambiata. Verifica l’elenco aggiornato.', 'error');
          schedule(0);
          return;
        }
        const changing = (customer && customer.id !== row.customer) || (draft && draft.replace(/\s/g, '') !== row.id);
        if (changing && !lastLaunch && !confirm(en ? 'Replace the current connection details?' : 'Sostituire i dati già inseriti per questa connessione?')) return;
        clearLaunchStatus();
        setLaunchCustomer({ id:row.customer, name:fresh.customer_name || row.name });
        input.value = row.id;
        dismissShopSearch();
        if (button.hasAttribute('data-shop-connect')) {
          byId('connectionForm').requestSubmit();
          byId('launchStatus').scrollIntoView({block:'nearest'});
        } else {
          input.focus();
          input.select();
          byId('launchDeviceLinks').scrollIntoView({block:'nearest'});
        }
      } catch {
        if (current(token)) notify(en ? 'Could not verify this PC. Search again.' : 'Impossibile verificare il PC. Ripeti la ricerca.', 'error');
      } finally { button.disabled = false; }
    });
  }

  function renderRemoteShell() {
    const en = isEn(), local = isShop();
    const hours = byId('remoteHours') || document.createElement('section');
    hours.id = 'remoteHours';
    hours.className = 'workspace-section';
    hours.setAttribute('aria-labelledby', 'hoursHeading');
    const prevQ = byId('deviceSearch')?.value || '';
    const prevRemoteId = byId('remoteId')?.value || '';
    const prevNote = byId('connectionNote')?.value || '';
    byId('remoteView').innerHTML = local
      ? `<div class="remote-top local-support">${launchForm(true, en)}<div class="shop-sidebar">${shopDirectory(en)}${integrated() ? technicianCard(en) : shopGuide(en)}</div></div>`
      : `<div class="remote-top">
        ${launchForm(false, en)}
        <aside class="overview-card panel"><div class="overview-number"><strong id="onlineCount">—</strong><span>${en ? 'devices active recently' : 'postazioni con attività recente'}</span></div><div class="overview-divider"></div><div class="overview-line"><span>${en ? 'Active sessions' : 'Connessioni attive'}</span><strong id="activeCount">—</strong></div><div class="overview-line"><span>${en ? 'Unassigned devices' : 'Postazioni da associare'}</span><strong id="unassignedCount">—</strong></div><div class="overview-line"><span>${en ? 'Hours in view' : 'Ore nella vista corrente'}</span><strong id="currentHours">—</strong></div><a class="text-button" data-shop-support target="_blank" rel="noopener noreferrer">${en ? 'Customer downloads ↗' : 'Download per i clienti ↗'}</a></aside>
      </div>
      <section class="workspace-section"><div class="section-heading"><h2>${en ? 'Your remote sessions' : 'Le tue connessioni'} <span class="muted-count" id="sessionCount">0</span></h2><span class="field-help">${en ? 'Device-verified time · refreshes every 20s' : 'Tempo verificato dal dispositivo · aggiornamento ogni 20 s'}</span></div><div id="sessionCards" class="session-grid">${empty(en ? 'Loading sessions' : 'Caricamento connessioni')}</div></section>
      <section class="workspace-section panel directory"><div class="section-heading"><div><h2>${en ? 'Device Directory' : 'Rubrica dispositivi'}</h2></div><div class="directory-search">${icon('search', 18)}<input id="deviceSearch" type="search" placeholder="${en ? 'ID, alias or customer…' : 'ID, nome o cliente…'}" aria-label="${en ? 'Search device directory' : 'Cerca nella rubrica dispositivi'}"></div></div><div id="newDevicesNotice" class="device-notice" hidden></div><div class="table-responsive"><table><thead><tr><th>${en ? 'Device / ID' : 'Dispositivo / ID'}</th><th>${en ? 'Customer' : 'Cliente'}</th><th>${en ? 'Last seen' : 'Ultima attività'}</th><th>${en ? 'Presence' : 'Presenza'}</th><th class="text-right">${en ? 'Actions' : 'Azioni'}</th></tr></thead><tbody id="devicesBody"><tr><td colspan="5">${en ? 'Loading directory…' : 'Caricamento rubrica…'}</td></tr></tbody></table></div><p class="table-footnote">${en ? 'You can try connecting even if the status is out of date.' : 'Puoi provare a collegarti anche se lo stato non è aggiornato.'}</p></section>`;
    byId('remoteView').querySelector('.remote-top').after(hours);
    SmartAssistShop.support(meta.shop);
    const input = byId('remoteId');
    input.value = prevRemoteId;
    input.addEventListener('input', () => {
      byId('launchDeviceLinks').querySelector('.device-links-status')?.replaceChildren();
      if (lastLaunch && input.value !== lastLaunch.id) {
        if (byId('connectionNote')) byId('connectionNote').value = '';
      }
      clearLaunchStatus();
    });
    input.addEventListener('paste', e => {
      e.preventDefault();
      try {
        const pasted = C.pastedSupportId(e.clipboardData?.getData('text/plain'), local);
        input.value = pasted.id;
        input.dispatchEvent(new Event('input'));
        if (pasted.fromLite) launchMessage(en ? 'Only the ID was pasted.' : 'È stato incollato solo l’ID.');
      } catch (error) {
        input.value = '';
        clearLaunchStatus();
        launchMessage(error.message, true);
      }
    });
    if (local) {
      bindShopDirectory();
    } else {
      byId('deviceSearch').value = prevQ;
      byId('connectionNote').value = prevNote;
      byId('deviceSearch').addEventListener('input', renderDevices);
    }
    byId('clearLaunchCustomer').addEventListener('click', () => setLaunchCustomer(null));
    byId('connectionForm').addEventListener('submit', singleSubmission(launchConnection));
    setLaunchCustomer(selectedCustomer);
    showSource();
    if (lastLaunch) showHandoff();
    if (local) {
      byId('newDeviceBadge').hidden = true;
      byId('serverStatus').textContent = BirdeskAuth.capabilities.store_mode === 'network'
        ? 'SmartAssist · LAN' : (en ? 'SmartAssist · Local' : 'SmartAssist · Locale');
      byId('serverStatus').parentElement.classList.remove('offline');
    }
  }

  // Periods and repair timestamps use the workshop's calendar in Rome.
  let labVersion = 0, labDate = '', labLevel = 'month', labMetric = 'jobs';
  let labCompareYear = '', labCompareMetric = 'delivered';
  let labInsightsOpen = false;
  const romeToday = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' }).format(new Date());
  const labPeriod = () => labDate.slice(0, { compare:4, year:4, month:7, day:10 }[labLevel]);
  const labCount = n => Number(n).toLocaleString(locale());
  const labPad = n => String(n).padStart(2, '0');

  function labStay(row) {
    if (!row.measured) return '—';
    const minutes = Math.round(row.stay_seconds / row.measured / 60);
    if (minutes < 60) return minutes + ' min';
    if (minutes < 1440) return Math.floor(minutes / 60) + ' h ' + minutes % 60 + ' min';
    return labCount(Math.floor(minutes / 1440)) + (isEn() ? ' d ' : ' g ') + Math.floor(minutes % 1440 / 60) + ' h';
  }

  function renderLabControls() {
    const en = isEn();
    labDate ||= romeToday();
    const names = {year:en?'Year':'Anno', month:en?'Month':'Mese', day:en?'Day':'Giorno', compare:en?'Compare years':'Confronta anni'};
    const compare = labLevel === 'compare', current = romeToday().slice(0,4);
    if (compare) {
      if (labPeriod() > current) labDate = romeToday();
      if (!labCompareYear || labCompareYear === labPeriod()) {
        labCompareYear = labPeriod()==='1900' ? '1901' : String(Number(labPeriod())-1);
      }
    }
    const years = selected => Array.from({length:Number(current)-1899}, (_,i) => Number(current)-i)
      .map(y=>`<option${String(y)===selected?' selected':''}>${y}</option>`).join('');
    const type = {year:'number', month:'month', day:'date'}[labLevel];
    const range = {year:'min="1900" max="9998"', month:'min="1900-01" max="9998-12"', day:'min="1900-01-01" max="9998-12-31"'}[labLevel];
    byId('reportsView').innerHTML = `
      <div class="lab-controls">
        <div class="lab-toggle" role="group" aria-label="${en?'Time scale':'Periodo'}">${Object.entries(names).map(([k, label])=>
          `<button type="button" data-lab-level="${k}" aria-pressed="${k===labLevel}">${label}</button>`).join('')}</div>
        ${compare ? `<div class="lab-years">
          <label>${en?'Year':'Anno'}<select id="labPeriod">${years(labPeriod())}</select></label>
          <button type="button" class="btn btn-secondary" id="labSwap" aria-label="${en?'Swap years':'Scambia anni'}">⇄</button>
          <label>${en?'Reference':'Riferimento'}<select id="labCompareYear">${years(labCompareYear)}</select></label>
        </div>` : `<div class="lab-stepper">
          <button type="button" class="btn btn-secondary" data-lab-step="-1" aria-label="${en?'Previous period':'Periodo precedente'}">←</button>
          <input id="labPeriod" type="${type}" ${range} required value="${labPeriod()}" aria-label="${names[labLevel]}">
          <button type="button" class="btn btn-secondary" data-lab-step="1" aria-label="${en?'Next period':'Periodo successivo'}">→</button>
        </div>`}
        <button type="button" class="text-button" id="labToday">${compare ? (en?'This year vs last year':'Anno corrente e precedente') : (en?'Current period':'Periodo corrente')}</button>
      </div>
      <div id="labResults" aria-busy="false"></div>`;
    function change(nextDate, level, focus) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate) || nextDate.slice(0,4) < '1900' || nextDate.slice(0,4) > '9998') return;
      labDate = nextDate;
      labLevel = level;
      renderLabControls();
      byId('reportsView').querySelector(focus)?.focus({ preventScroll:true });
      loadLabReport();
    }
    byId('reportsView').querySelectorAll('[data-lab-level]').forEach(button => button.onclick = () => {
      change(labDate, button.dataset.labLevel, '[data-lab-level="' + button.dataset.labLevel + '"]');
    });
    byId('reportsView').querySelectorAll('[data-lab-step]').forEach(button => button.onclick = () => {
      const dt = new Date(labDate + 'T12:00:00Z'), step = Number(button.dataset.labStep);
      if (labLevel === 'year') dt.setUTCFullYear(dt.getUTCFullYear()+step, 0, 1);
      else if (labLevel === 'month') dt.setUTCMonth(dt.getUTCMonth()+step, 1);
      else dt.setUTCDate(dt.getUTCDate()+step);
      change(dt.toISOString().slice(0,10), labLevel, '[data-lab-step="' + step + '"]');
    });
    byId('labToday').onclick = () => {
      if (compare) labCompareYear = '';
      change(romeToday(), labLevel, '#labToday');
    };
    if (compare) {
      const chooseYears = (year, reference, focus) => {
        labCompareYear = reference;
        change(year===labPeriod() ? labDate : year+'-01-01', 'compare', focus);
      };
      byId('labSwap').onclick = () => chooseYears(labCompareYear, labPeriod(), '#labSwap');
      byId('labPeriod').onchange = e => chooseYears(e.target.value,
        e.target.value===labCompareYear ? labPeriod() : labCompareYear, '#labPeriod');
      byId('labCompareYear').onchange = e => chooseYears(e.target.value===labPeriod() ? labCompareYear : labPeriod(),
        e.target.value, '#labCompareYear');
      return;
    }
    byId('labPeriod').onchange = e => {
      const input = e.target;
      if (!input.reportValidity() || (labLevel === 'year' && !/^\d{4}$/.test(input.value))) {
        input.value = labPeriod(); return;
      }
      labDate = input.value + {year:'-01-01', month:'-01', day:''}[labLevel];
      loadLabReport();
    };
  }

  function labLabels() {
    const en = isEn();
    return {
      jobs:en?'Jobs':'Schede', value:en?'Delivery value':'Valore consegnato', stay:en?'Average stay':'Permanenza media',
      average:en?'Average value':'Valore medio',
      opened:en?'Intakes':'Ingressi', delivered:en?'Delivered':'Consegne',
      scale:labLevel === 'day' ? (en?'Hour':'Ora') : labLevel === 'month' ? (en?'Day':'Giorno') : (en?'Month':'Mese')
    };
  }

  async function loadLabReport() {
    const request = ++labVersion, period = labPeriod(), node = byId('labResults');
    if (!node || !BirdeskAuth.authenticated || view !== 'reports') return;
    node.setAttribute('aria-busy','true');
    node.textContent = isEn() ? 'Loading workshop data…' : 'Caricamento dei dati di laboratorio…';
    try {
      const compare = labLevel === 'compare' ? labCompareYear : '';
      const report = await api('/reports/lab?period=' + encodeURIComponent(period) + (compare ? '&compare='+encodeURIComponent(compare) : ''));
      if (request !== labVersion || !BirdeskAuth.authenticated || view !== 'reports') return;
      if (report.period !== period || !report.summary || !Array.isArray(report.timeline)) throw new Error();
      if (compare && (report.comparison?.period !== compare || !report.comparison.summary ||
        ![report,report.comparison].every(r=>Array.isArray(r.timeline) && r.timeline.length===12 &&
          /^\d{4}-\d{2}-\d{2}$/.test(r.through) && r.through.startsWith(r.period+'-')))) throw new Error();
      renderLabReport(report, node);
    } catch {
      if (request === labVersion && BirdeskAuth.authenticated) {
        node.innerHTML = `<p class="form-error" role="alert">${isEn()?'Workshop data unavailable. Try Refresh.':'Dati del laboratorio non disponibili. Riprova con Aggiorna.'}</p>`;
      }
    } finally { if (request === labVersion) node.setAttribute('aria-busy','false'); }
  }

  // Amounts stay in cents until formatting. A missing average is different
  // from a free job. Single-period reports also work with the earlier Store.
  function labValue(row, key) {
    if (key === 'value') return row.value_cents;
    if (key === 'average') return row.delivered ? row.average_cents ?? Math.round(row.value_cents/row.delivered) : null;
    if (key === 'stay') return row.measured ? row.stay_seconds/row.measured : null;
    return row[key];
  }

  function labFormat(value, key) {
    if (value == null) return '—';
    if (key === 'value' || key === 'average') return C.money(Math.round(value));
    if (key === 'stay') return labStay({measured:1,stay_seconds:value});
    return labCount(value);
  }

  function labDelta(a, b, key) {
    if (a == null || b == null) return '—';
    const delta = a-b;
    const change = (delta>0 ? '+' : '') + labFormat(delta,key);
    if (!b) return change;
    const percent = new Intl.NumberFormat(locale(), {style:'percent',signDisplay:'exceptZero',maximumFractionDigits:1});
    return change+' · '+percent.format(delta/b);
  }

  function labInsights(data, ref, periodName) {
    // The outstanding balance is a single live snapshot, not a series value.
    const en = isEn();
    const live = Number.isSafeInteger(data.outstanding_cents)
      ? `<span class="lab-live">${en?'Current balance due · all devices ready for pickup':'Da incassare ora · tutti gli apparati pronti al ritiro'}
        <strong>${C.money(data.outstanding_cents)}</strong></span>` : '';
    if (!data.insights) return live;
    const columns = ref ? [data,ref] : [data];
    const percent = new Intl.NumberFormat(locale(), {style:'percent',maximumFractionDigits:1});
    const ratio = (value,total) => total > 0 && value != null
      ? `${labCount(value)} / ${labCount(total)} · ${percent.format(value/total)}` : '—';
    const table = (heading,rows) => `<table>
      <thead><tr><th scope="col">${heading}</th>${columns.map(s=>
        `<th scope="col">${esc(ref ? s.period : periodName)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(([key,label,format])=>`<tr data-lab-insight="${key}"><th scope="row">${label}</th>
        ${columns.map(({insights:i})=>`<td>${esc(i?.[key] == null ? '—' :
          format ? format(i[key],i) : labCount(i[key]))}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    const duration = seconds => seconds > 0 && seconds < 60 ? '< 1 min' : labFormat(seconds,'stay');
    return `<details class="panel lab-insights" ${labInsightsOpen ? 'open' : ''}>
      <summary><span>${en?'Times and outcomes':'Tempi e risultati'}</span>${live}</summary>
      <div class="lab-insights-grid">
        <div>${table(en?'Average time in each phase':'Permanenza media',[
          ['work_seconds',en?'In progress':'In lavorazione',duration],
          ['parts_seconds',en?'Waiting for parts':'In attesa di ricambi',duration],
          ['external_seconds',en?'External workshop':'In laboratorio esterno',duration],
          ['pickup_seconds',en?'From notice to pickup':'Dall’avviso al ritiro',duration]
        ])}
        <p>${en?'Average elapsed time per delivered job, including closing hours. Technician hours are not tracked here.':
          'Media per scheda riconsegnata con tempi misurabili, incluse le ore di chiusura. Le ore lavorate dai tecnici non vengono misurate qui.'}</p></div>
        <div>${table(en?'Delivered jobs':'Interventi riconsegnati',[
          ['paid_average_cents',en?'Average paid job':'Media interventi a pagamento',v=>C.money(v)],
          ['accepted',en?'Accepted quotes / decisions':'Preventivi accettati / con risposta',(v,i)=>ratio(v,i.orders)],
          ['unrepaired',en?'Unrepaired / recorded outcomes':'Non riparati / esiti registrati',(v,i)=>ratio(v,i.outcomes)],
          ['warranty',en?'Under warranty':'In garanzia'],
          ['free_warranty',en?'Of which at no charge':'Di cui senza addebito'],
          ['returns',en?'Returns linked to a previous job':'Rientri su intervento precedente']
        ])}</div>
      </div>
    </details>`;
  }

  function renderLabReport(data, node) {
    const en = isEn(), t = labLabels(), s = data.summary;
    const ref = labLevel==='compare' ? data.comparison : null;
    const keys = ['opened','delivered','value','average'];
    const metrics = ref ? keys : [...keys,'stay'];
    const choices = ref ? keys : ['jobs','value','average','stay'];
    const active = () => ref ? labCompareMetric : labMetric;
    const fmt = (row,key) => labFormat(labValue(row,key),key);
    const info = {
      opened:en?'New and reopened jobs':'Nuove schede e riaperture dallo storico',
      delivered:en?'By delivery date':'Per data di consegna',
      value:en?'Final amounts, deposits included':'Importi finali, acconti inclusi',
      average:en?'Per delivered job':'Per intervento consegnato',
      stay:(en?'Valid intervals · ':'Tempi misurabili · ')+labCount(s.measured)+' / '+labCount(s.delivered)
    };
    const metric = key => {
      const current = fmt(s,key);
      const note = ref ? `<small>${ref.period} · ${fmt(ref.summary,key)}</small>
        <b class="lab-delta">${labDelta(labValue(s,key),labValue(ref.summary,key),key)}</b>` :
        `<small>${info[key]}</small>`;
      return `<div class="metric panel" data-lab-total="${key}"><span>${t[key]}</span><strong>${current}</strong>${note}</div>`;
    };
    const headers = metrics.map(k=>`<th scope="col">${t[k]}</th>`).join('');
    const cells = r => metrics.map(k=>`<td>${fmt(r,k)}</td>`).join('');
    const categories = Object.entries(data.by_category || {}).sort(([,a],[,b])=>b.opened-a.opened || b.delivered-a.delivered);
    const maxCount = Math.max(1,...categories.map(([,r])=>r.opened+r.delivered));
    const label = i => labLevel === 'day' ? labPad(i)+':00' : labLevel === 'month' ? labPad(i+1) :
      new Intl.DateTimeFormat(locale(), {month:'short',timeZone:'UTC'}).format(new Date(Date.UTC(2020,i,1)));
    const fullDate = new Intl.DateTimeFormat(locale(), {timeZone:'UTC',year:'numeric',
      ...(labLevel==='day'||labLevel==='month'?{month:'long'}:{}), ...(labLevel==='day'?{day:'numeric'}:{})}).format(new Date(labDate+'T12:00:00Z'));
    const overview = ref ? (en?'Monthly comparison':'Confronto mensile') : (en?'Activity for ':'Attività · ')+fullDate;
    const note = en ? 'Value includes deposits. Average value divides total value by all delivered jobs, including free jobs. A dash means no average is available.' :
      'Il valore comprende gli acconti. La media divide l’importo totale per tutti gli interventi consegnati, anche gratuiti. Il trattino indica una media non calcolabile.';
    const extra = ref ? (en?'Percentage changes require a non-zero reference value.':'La variazione percentuale richiede un valore di riferimento diverso da zero.') :
      (en?'Stay is measured from intake to delivery in local time.':'La permanenza va dalla presa in carico alla consegna, in ora locale.');
    const cutoff = r => new Intl.DateTimeFormat(locale(), {timeZone:'UTC',dateStyle:'medium'}).format(new Date(r.through+'T12:00:00Z'));
    const partial = ref && !data.through.endsWith('-12-31');
    const months = ref ? Number(data.through.slice(5,7)) : data.timeline.length;
    const comparison = ref ? `<div class="lab-comparison">
      <h2>${data.period} ${en?'vs':'rispetto al'} ${ref.period}</h2>
      <span>${partial ? (en?'Year to date, through ':'Anno in corso, fino al ')+cutoff(data)+(en?' and ':' e al ')+cutoff(ref)
        : (en?'Full calendar years':'Anni solari completi')}</span></div>` : '';
    node.innerHTML = `${comparison}
      <div class="report-metrics lab-metrics${ref?' lab-pair':''}" role="status">${metrics.map(metric).join('')}</div>
      ${labInsights(data,ref,fullDate)}
      ${data.excluded_history ? `<p class="lab-history">${en?'Historical jobs excluded':'Schede storiche escluse'} · <strong>${labCount(data.excluded_history)}</strong>. ${en?'An archived job counts again when reopened.':'Una scheda storica torna nel conteggio quando viene riaperta.'}</p>` : ''}
      <section class="panel lab-chart">
        <div class="section-heading"><h2>${esc(overview)}</h2>
          <div class="lab-toggle" role="group" aria-label="${en?'Chart metric':'Dato nel grafico'}">${choices.map(key=>
            `<button type="button" data-lab-metric="${key}" aria-pressed="${key===active()}">${t[key]}</button>`).join('')}</div>
        </div>
        <div id="labPlot"></div>
        <details class="lab-table"><summary>${en?'Data table':'Dati del grafico'}</summary>
          <div class="table-responsive"><table id="labTable"></table></div>
        </details>
      </section>
      ${ref ? '' : `<section class="panel lab-categories lab-table">
        <div class="section-heading"><h2>${en?'By device type':'Per tipo di apparato'}</h2></div>
        ${!categories.length ? `<p>${en?'No devices in this period.':'Nessun apparato nel periodo.'}</p>` :
          `<div class="table-responsive"><table><thead><tr><th scope="col">${en?'Device':'Apparato'}</th>${headers}</tr></thead>
          <tbody>${categories.map(([name,r])=>`<tr><th scope="row">${esc(name ? saCategory(name) : (en?'Unspecified':'Non specificato'))}
          <span class="lab-split" aria-hidden="true"><i style="width:${100*r.opened/maxCount}%"></i><i style="width:${100*r.delivered/maxCount}%"></i></span></th>${cells(r)}</tr>`).join('')}</tbody></table></div>`}
      </section>`}<p class="lab-footnote">${note} ${extra}</p>`;
    const insights = node.querySelector('.lab-insights');
    if (insights) insights.ontoggle = () => { if (insights.isConnected) labInsightsOpen = insights.open; };
    function plot() {
      const key = active(), jobs = key==='jobs', cash = key==='value'||key==='average';
      const count = jobs || key==='opened' || key==='delivered';
      const first = jobs ? 'opened' : key;
      const buckets = data.timeline.slice(0,months).map((r,i) => {
        const a = labValue(r,first), b = ref ? labValue(ref.timeline[i],key) : jobs ? r.delivered : null;
        const amount = ref ? `${t[key]} · ${data.period} ${labFormat(a,key)} · ${ref.period} ${labFormat(b,key)}` :
          jobs ? t.opened+' '+labCount(a)+' · '+t.delivered+' '+labCount(b) : t[key]+' '+labFormat(a,key);
        return { a,b,tag:label(i),description: t.scale+' '+label(i)+' · '+amount };
      });
      const maximum = Math.max(0,...buckets.flatMap(r=>[r.a,r.b]));
      // Round monetary scales up in cents so the axis uses regular, readable
      // intervals while the tooltip and table keep the precise amount.
      const step = cash && maximum>0 ? Math.max(1,10**Math.floor(Math.log10(maximum/4))) : 1;
      const peak = count || cash ? 4*step*Math.max(1,Math.ceil(maximum/(4*step))) : Math.max(1,maximum);
      const ticks = maximum ? [4,3,2,1,0].map(n => `<span>${esc(labFormat(peak*n/4,first))}</span>`).join('') : '';
      const bar = value => `<i style="height:${value ? Math.max(2,100*value/peak) : 0}%"></i>`;
      const legend = ref ? `<span>${data.period}</span><span>${ref.period}</span>` :
        jobs ? `<span>${t.opened}</span><span>${t.delivered}</span>` : `<span>${t[key]}</span>`;
      const hint = ref ? (en?'Select a month to inspect both years.':'Seleziona un mese per leggere entrambi i valori.') :
        labLevel === 'day' ? '' : en?'Select a column for detail.':'Seleziona una colonna per il dettaglio.';
      const opened = s.opened || ref?.summary.opened, delivered = s.delivered || ref?.summary.delivered;
      const empty = !opened && !delivered ? (en?'No activity in this period.':'Nessuna attività nel periodo.')
        : key==='opened' && !opened ? (en?'No intakes in this period.':'Nessun ingresso nel periodo.')
        : !jobs && key!=='opened' && !delivered ? (en?'No deliveries in this period.':'Nessuna consegna nel periodo.')
        : cash && !maximum ? (en?'Delivered jobs have zero value.':'Le schede consegnate hanno importo pari a zero.')
        : key==='stay' && !s.measured ? (en?'No measurable stays.':'Nessun tempo di permanenza misurabile.')
        : key==='stay' && !maximum ? (en?'Recorded stays are shorter than a second.':'Le permanenze registrate sono inferiori a un secondo.') : '';
      const columns = ref ? [data.period,ref.period,en?'Change':'Variazione'].map(v=>`<th scope="col">${v}</th>`).join('') : headers;
      const monthly = ref || labLevel==='year';
      byId('labTable').innerHTML = `<thead><tr><th scope="col">${t.scale}${ref?' · '+t[key]:''}</th>${columns}</tr></thead><tbody>
        ${buckets.map(({tag,a,b},i)=>`<tr><th scope="row">${esc(tag)}</th>${ref ?
          `<td>${labFormat(a,key)}</td><td>${labFormat(b,key)}</td><td>${labDelta(a,b,key)}</td>` : cells(data.timeline[i])}</tr>`).join('')}
        </tbody>`;
      byId('labPlot').innerHTML = `<div class="lab-legend">${legend}<output id="labHint">${empty ? '' : hint}</output></div>
        ${empty ? `<p class="lab-empty" role="status">${empty}</p>` : ''}
        <div class="lab-graph"><div class="lab-axis" aria-hidden="true">${ticks}</div>
        <div class="lab-scroll"><div class="lab-bars${monthly?' lab-months':''}" style="min-width:${buckets.length*(monthly?21:32)}px">${buckets.map((r,i)=>
          `<button type="button" title="${esc(r.description)}" aria-label="${esc(r.description)}" data-lab-slot="${i}" ${labLevel==='day'?'disabled':''}>
             <span>${bar(r.a)}${jobs||ref?bar(r.b):''}</span><small>${esc(r.tag)}</small></button>`).join('')}</div></div></div>`;
      byId('labPlot').querySelectorAll('[data-lab-slot]').forEach((btn,idx)=>{
        const hintNode = byId('labHint');
        btn.onmouseenter = btn.onfocus = () => { hintNode.textContent=buckets[idx].description; };
        btn.onmouseleave = btn.onblur = () => { hintNode.textContent=empty?'':hint; };
        btn.onclick = () => {
          if (ref) { hintNode.textContent=buckets[idx].description; return; }
          if (labLevel==='day') return;
          labDate = labPeriod()+'-'+labPad(idx+1)+(labLevel==='year'?'-01':'');
          labLevel = labLevel==='year'?'month':'day';
          renderLabControls();
          byId('labPeriod').focus();
          loadLabReport();
        };
      });
    }
    node.querySelectorAll('[data-lab-metric]').forEach(button => button.onclick = () => {
      if (ref) labCompareMetric = button.dataset.labMetric;
      else labMetric = button.dataset.labMetric;
      node.querySelectorAll('[data-lab-metric]').forEach(el => el.setAttribute('aria-pressed',String(el===button)));
      plot();
    });
    plot();
  }

  function renderReportsShell() {
    const en = isEn();
    const prevFrom = byId('reportFrom')?.value;
    const prevTo = byId('reportTo')?.value;
    const customer = reportFilters.customer_id && byId('reportCustomerButton')?.textContent;
    byId('remoteHours').innerHTML = `
      <div class="section-heading"><h2 tabindex="-1" id="hoursHeading">${en ? 'Remote support hours' : 'Ore di teleassistenza'}</h2></div>
      ${isShop() ? `<div class="local-hours">
        <div class="panel local-time-panel">
          ${icon('clock',22)}
          <div role="status"><strong id="localTimeStatus"></strong><p id="localTimeHelp"></p></div>
          <button type="button" class="btn btn-secondary btn-sm" id="localTimeRetry" hidden>${en ? 'Retry pairing' : 'Riprova associazione'}</button>
        </div>
        <div class="section-heading">
          <h2>${en ? 'Active connections' : 'Connessioni attive'} <span id="sessionCount" class="muted-count">—</span></h2>
          <span id="sessionSync" class="field-help" role="status"></span>
        </div>
        <div class="session-grid" id="sessionCards"></div>
      </div>` : ''}
      <section class="panel report-controls"><form id="reportForm"><div class="form-group"><label for="reportFrom">${en ? 'From' : 'Dal'}</label><input type="date" id="reportFrom" required></div><div class="form-group"><label for="reportTo">${en ? 'To' : 'Al'}</label><input type="date" id="reportTo" required></div><div class="form-group report-customer"><label>${en ? 'Customer' : 'Cliente'}</label><button type="button" class="select-like" id="reportCustomerButton" data-action="choose-report-customer">${en ? 'All customers' : 'Tutti i clienti'}</button></div><button class="btn btn-primary" type="submit">${en ? 'Update report' : 'Aggiorna report'}</button><button type="button" class="btn btn-secondary" id="exportReport">${en ? 'Billing CSV' : 'CSV addebiti'}</button><button type="button" class="btn btn-secondary" data-admin-only data-admin-action="danea-export">Danea Easyfatt</button></form><p id="reportScope" class="field-help"></p></section>
      <div id="reportContent">${empty(en ? 'Pick a date range' : 'Scegli il periodo', en ? 'Statistics include only server-verified sessions.' : 'Le statistiche leggono solo sessioni registrate dal server.', 'clock')}</div>`;
    const today = romeToday();
    byId('reportFrom').value = prevFrom || today.slice(0,7) + '-01';
    byId('reportTo').value = prevTo || today;
    if (customer) byId('reportCustomerButton').textContent = customer;
    byId('reportForm').addEventListener('submit', e => { e.preventDefault(); loadReport(); });
    byId('exportReport').addEventListener('click', exportReport);
    if (isShop()) {
      byId('localTimeRetry').addEventListener('click', pairLocalTime);
      showLocalTimeState(localTimeState);
    }
    if (user) {
      byId('reportScope').textContent = C.isAdmin(user)
        ? (en ? 'Administrator view: all technicians. Charges must be confirmed before export.' : 'Vista amministratore: tutti i tecnici. Gli addebiti devono essere confermati prima di esportarli.')
        : (en ? 'Showing sessions and hours for your account. Billing confirmation is admin-only.' : 'La vista mostra le sessioni e le ore del tuo account. La conferma per la fatturazione è riservata all’amministratore.');
      document.querySelectorAll('[data-admin-only]').forEach(n => n.hidden = !C.isAdmin(user));
    }
  }

  function renderSharedModals() {
    const en = isEn();
    let extra = document.getElementById('workspaceSharedModals');
    if (!extra) {
      extra = document.createElement('div');
      extra.id = 'workspaceSharedModals';
      byId('workspace').append(extra);
    }
    extra.innerHTML = `
      <div class="modal-overlay" id="handoverModal" role="dialog" tabindex="-1" aria-modal="true" aria-labelledby="handoverTitle" aria-describedby="handoverSummary">
        <div class="modal">
          <div class="modal-header">
            <h3 id="handoverTitle">${en ? 'Return device' : 'Riconsegna'}</h3>
            <button type="button" class="modal-close" data-action="close-modal" data-modal="handoverModal" aria-label="${esc(tr('btn_close', 'Chiudi'))}">×</button>
          </div>
          <div class="modal-body">
            <div id="handoverSummary"></div>
            <button type="button" class="text-button" id="handoverWork">${en ? 'Review work and prices' : 'Rivedi lavori e importi'}</button>
            <div class="form-group" id="handoverChoice" hidden>
              <label for="handoverDocument">${en ? 'Document' : 'Documento'}</label>
              <select id="handoverDocument" aria-describedby="handoverNote"></select>
            </div>
            <div id="epsonSplit" hidden></div>
            <p class="field-help" id="handoverNote" aria-live="polite"></p>
            <p class="form-error" id="handoverError" role="alert"></p>
            <button type="button" class="text-button" id="handoverReview" data-action="epson-review" hidden>${en ? 'Check receipt' : 'Verifica in cassa'}</button>
          </div>
          <div class="modal-footer">
            <div class="checkout-pay" id="epsonPayment" role="group" aria-label="${en ? 'Payment received' : 'Pagamento ricevuto'}" hidden>
              <button type="button" class="btn btn-secondary" id="epsonCash" data-payment="cash">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M5 12h1m12 0h1"/></svg>
                <span><span id="epsonCashLabel"></span><strong></strong></span>
              </button>
              <button type="button" class="btn btn-secondary" id="epsonCard" data-payment="card">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/></svg>
                <span>${en ? 'Debit / credit card' : 'Bancomat / carta'}<strong></strong></span>
              </button>
            </div>
            <button type="button" class="btn btn-secondary" id="handoverCancel" data-action="close-modal" data-modal="handoverModal">${esc(tr('btn_cancel', 'Annulla'))}</button>
            <button type="button" class="btn btn-primary" id="handoverConfirm">${en ? 'Return device' : 'Riconsegna'}</button>
          </div>
        </div>
      </div>
      <div class="modal-overlay" id="remoteCustomerModal" role="dialog" aria-modal="true" aria-labelledby="customerPickerTitle"><div class="modal"><div class="modal-header"><h3 id="customerPickerTitle">${en ? 'Select a customer' : 'Associa un cliente'}</h3><button type="button" class="modal-close" data-action="close-modal" data-modal="remoteCustomerModal" aria-label="${esc(tr('btn_close', 'Chiudi'))}">×</button></div><div class="modal-body"><label for="customerPickerSearch">${en ? 'Search SmartAssist customer directory' : 'Cerca nell’anagrafica SmartAssist'}</label><input id="customerPickerSearch" type="search" placeholder="${en ? 'Name, company, phone or customer ID…' : 'Nome, ragione sociale, telefono o codice cliente…'}" autocomplete="off"><div id="customerPickerResults" class="customer-picker-results"></div></div><div class="modal-footer"><button type="button" class="btn btn-secondary" data-action="unassociated">${en ? 'Continue unassigned' : 'Continua senza anagrafica'}</button></div></div></div>
      <div class="modal-overlay" id="billingModal" role="dialog" aria-modal="true" aria-labelledby="billingTitle"><div class="modal"><div class="modal-header"><h3 id="billingTitle">${en ? 'Review session charge' : 'Verifica intervento'}</h3><button type="button" class="modal-close" data-action="close-modal" data-modal="billingModal" aria-label="${esc(tr('btn_close', 'Chiudi'))}">×</button></div><div class="modal-body"><p id="billingSummary"></p><form id="billingForm"><div class="form-grid"><div class="form-group"><label for="billMinutes">${en ? 'Billable minutes' : 'Minuti da addebitare'}</label><input id="billMinutes" type="number" min="0" step="1" required></div><div class="form-group"><label for="billRate">${en ? 'Hourly rate (€)' : 'Tariffa oraria (€)'}</label><input id="billRate" type="number" min="0" step="0.01" required></div><div class="form-group full-width"><label for="billNote">${en ? 'Billing description' : 'Descrizione per la fatturazione'}</label><textarea id="billNote" rows="3" maxlength="2000"></textarea></div></div><p class="field-help">${en ? 'Measured session time stays untouched. Admin must confirm before export.' : 'Il tempo misurato resta invariato. L’amministratore conferma gli addebiti prima dell’esportazione.'}</p><div class="modal-footer"><button type="submit" class="btn btn-primary">${en ? 'Save billing draft' : 'Salva bozza addebito'}</button></div></form></div></div></div>
      <div class="modal-overlay" id="deviceEditModal" role="dialog" aria-modal="true" aria-labelledby="deviceEditTitle"><div class="modal"><div class="modal-header"><h3 id="deviceEditTitle">${en ? 'Device details' : 'Dettagli postazione'}</h3><button type="button" class="modal-close" data-action="close-modal" data-modal="deviceEditModal" aria-label="${esc(tr('btn_close', 'Chiudi'))}">×</button></div><div class="modal-body"><form id="deviceEditForm"><input type="hidden" id="deviceEditId"><div class="form-group"><label for="deviceAlias">${en ? 'Device alias / display name' : 'Nome della postazione'}</label><input id="deviceAlias" maxlength="200"></div><div class="form-group"><label for="deviceNotes">${en ? 'Technician notes' : 'Note per il tecnico'}</label><textarea id="deviceNotes" rows="4" maxlength="2000"></textarea></div><div class="modal-footer"><button class="btn btn-primary" type="submit">${en ? 'Save details' : 'Salva dettagli'}</button></div></form></div></div></div>`;
    byId('customerPickerSearch').addEventListener('input', () => { clearTimeout(customerDebounce); customerDebounce = setTimeout(loadPickerCustomers, 200); });
    byId('billingForm').addEventListener('submit', singleSubmission(saveBilling));
    byId('deviceEditForm').addEventListener('submit', singleSubmission(saveDevice));
    byId('handoverDocument').addEventListener('change', updateHandoverChoice);
    byId('handoverConfirm').addEventListener('click', () => confirmHandover());
    byId('epsonPayment').querySelectorAll('button').forEach(button => {
      button.addEventListener('keydown', event => { if (event.key === 'Enter') event.preventDefault(); });
      button.addEventListener('click', () => confirmHandover(button.dataset.payment));
    });
    byId('handoverWork').addEventListener('click', () => {
      if (!handover || handover.saving) return;
      const r = allRepairs.find(item => item.id === handover.id && item.updated_at === handover.revision) || handover.saved;
      closeModal('handoverModal');
      if (r) window.RepairFlow.review(r);
      else notify(isEn() ? 'Refresh the ticket and try again.' : 'Aggiorna la scheda e riprova.', 'error');
    });
  }

  function syncFullscreen() {
    const button = byId('optFullscreen');
    if (!button) return;
    const active = Boolean(document.fullscreenElement);
    button.hidden = !document.fullscreenEnabled;
    button.textContent = active
      ? (isEn() ? 'Exit full screen · Esc' : 'Esci da schermo intero · Esc')
      : (isEn() ? 'Full screen · F11' : 'Schermo intero · F11');
    button.onclick = toggleFullscreen;
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      notify(isEn() ? 'Full screen is unavailable in this window.' : 'Schermo intero non disponibile in questa finestra.', 'error');
    }
  }

  function closeAccountMenu(restoreFocus = false) {
    const menu = byId('accountMenu');
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    const trigger = byId('securityButton');
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger.focus();
  }

  function initAccountMenu() {
    const trigger = byId('securityButton'), menu = byId('accountMenu');
    const logout = byId('accountLogout');
    if (document.documentElement.classList.contains('desktop-app')) {
      logout.setAttribute('aria-describedby', 'accountLogoutHint');
    }
    const items = [...menu.querySelectorAll('[role="menuitem"]')];
    const open = index => {
      trigger.setAttribute('aria-expanded', 'true');
      menu.hidden = false;
      items.at(index).focus();
    };
    trigger.addEventListener('click', () => menu.hidden ? open(0) : closeAccountMenu(true));
    trigger.addEventListener('keydown', event => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      open(event.key === 'ArrowDown' ? 0 : -1);
    });
    menu.addEventListener('keydown', event => {
      if (event.key === 'Tab') {
        // Let normal tabbing continue from the button that opened the menu.
        closeAccountMenu(true);
        return;
      }
      const current = items.indexOf(document.activeElement);
      let next;
      switch (event.key) {
        case 'Escape':
          event.preventDefault();
          event.stopPropagation();
          closeAccountMenu(true);
          return;
        case 'ArrowDown': next = (current + 1) % items.length; break;
        case 'ArrowUp': next = current - 1; break;
        case 'Home': next = 0; break;
        case 'End': next = -1; break;
        default: return;
      }
      event.preventDefault();
      items.at(next).focus();
    });
    const dismissOutside = event => {
      if (!menu.hidden && !trigger.parentElement.contains(event.target)) closeAccountMenu();
    };
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('focusin', dismissOutside);
    window.addEventListener('blur', () => closeAccountMenu());
    byId('accountSecurity').addEventListener('click', () => {
      closeAccountMenu(true);
      openOptionsTab('account');
      byId('securityView').querySelector('[data-opt-tab="account"]')?.focus();
    });
    logout.addEventListener('click', () => BirdeskAuth.logout());
  }

  function initShell() {
    renderRemoteShell();
    renderReportsShell();
    renderLabControls();
    renderSharedModals();
    BirdeskAdmin.init();
    BirdeskAuth.bindPasswordToggle('resetToggleConfirm', 'resetPwConfirm');
    BirdeskCustomers.init();
    document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => switchView(button.dataset.view)));
    initAccountMenu();
    const help = byId('helpButton');
    if (help && !document.documentElement.classList.contains('desktop-app')) {
      help.hidden = false;
      // Keep the active field and its chapter when clicking Help with a mouse.
      help.addEventListener('mousedown', e => { if (!e.button) e.preventDefault(); });
      help.addEventListener('click', window.SmartAssistHelp.open);
    }
    byId('optionsButton')?.addEventListener('click', () => openOptionsTab(securityTab));
    byId('logoutButton').addEventListener('click', () => BirdeskAuth.logout());
    byId('refreshWorkspace').addEventListener('click', () => refreshCurrent());
    document.addEventListener('click', onAction);
    document.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', syncFullscreen);
    window.chrome?.webview?.addEventListener?.('message', onLaunchResult);
    window.addEventListener('focus', () => {
      if (BirdeskAuth.authenticated && view === 'remote') refreshRemote();
      else resumeRepairs();
    });
    document.addEventListener('visibilitychange', resumeRepairs);
    window.addEventListener('hashchange', () => {
      const requested = location.hash.slice(1);
      if (BirdeskAuth.authenticated && ['remote', 'repairs', 'customers', 'reports', 'security'].includes(requested)) switchView(requested);
    });
  }

  function refreshLanguage() {
    if (!initialized) return;
    // Keep an open draft intact. Static labels still translate via i18n.applyDom;
    // generated modal labels update on the next visit instead of deleting input.
    if (document.querySelector('.modal-overlay.active') || recoveryMustAcknowledge) return;
    renderRemoteShell();
    renderReportsShell();
    renderSharedModals();
    renderLabControls();
    switchView(view);
  }

  async function start(account) {
    user = account;
    syncOptionsMenu();
    const epoch = generation;
    await resolveDesktopHost();
    if (epoch !== generation || !BirdeskAuth.authenticated) return;
    if (!initialized) { initShell(); initialized = true; }
    else { renderRemoteShell(); renderReportsShell(); renderLabControls(); }
    renderUpdate();
    document.querySelectorAll('[data-view], [data-bind-click="0"]').forEach(button => { button.disabled = enrollmentRequired(); });
    if (!enrollmentRequired()) {
      pairLocalTime();
      if (!smartAssistInitialized) { await initializeSmartAssist(); smartAssistInitialized = true; }
      else await loadMetadata();
    }
    if (epoch !== generation || !BirdeskAuth.authenticated) return;
    setLaunchCustomer(null);
    byId('userName').textContent = user.name || user.username || (isEn() ? 'Technician' : 'Tecnico');
    byId('userInitial').textContent = (user.name || user.username || 'B').substring(0, 1).toUpperCase();
    byId('reportScope').textContent = C.isAdmin(user)
      ? (isEn() ? 'Administrator view: all technicians. Charges must be confirmed before export.' : 'Vista amministratore: tutti i tecnici. Gli addebiti devono essere confermati prima di esportarli.')
      : (isEn() ? 'Showing sessions and hours for your account. Billing confirmation is admin-only.' : 'La vista mostra le sessioni e le ore del tuo account. La conferma per la fatturazione è riservata all’amministratore.');
    document.querySelectorAll('[data-admin-only]').forEach(n => n.hidden = !C.isAdmin(user));
    if (enrollmentRequired()) { requireMfa(); return; }
    if (isShop() && C.isAdmin(user)) window.BirdeskBackups?.start();
    const desired = location.hash.slice(1);
    const initial = ['repairs','customers','remote','reports','security'].includes(desired) ? desired : 'repairs';
    switchView(initial);
    if (!isShop() && initial !== 'remote') refreshRemote().catch(() => {});
    clearInterval(poller);
    poller = setInterval(() => {
      if (!document.hidden && (isShop() ? view === 'remote' : view !== 'security')) refreshRemote();
      if (!document.hidden && view === 'repairs' && (repairsDate !== romeToday() ||
          (typeof nextRepairAlert !== 'undefined' && Date.now() >= nextRepairAlert))) resumeRepairs();
    }, isShop() ? 5000 : 20000);
  }

  function suspend() {
    window.BirdeskBackups?.suspend();
    BirdeskCheckout.suspend();
    closeAccountMenu();
    clearTimeout(updateTimer);
    updatePending = ''; updateManual = false;
    byId('desktopUpdate').hidden = true;
    clearTimeout(resumeTimer); repairsDate = '';
    securityTab = 'general';
    resetHandover();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    releaseTechnician();
    clearTimeout(pairTimeout); localTimeState = 'idle'; reportLoadedAt = 0; loadedQuery = '';
    generation++; reportVersion++; securityVersion++; knownDeviceIds = null; clearInterval(poller); poller = null; user = null;
    recoveryMustAcknowledge = false;
    clearTimeout(customerDebounce); clearTimeout(toastTimer); modalFocus.clear(); refreshing = false;
    BirdeskCustomers?.suspend?.(); BirdeskAdmin?.suspend?.();
    labVersion++; labDate = ''; labLevel = 'month'; labMetric = 'jobs';
    labCompareYear = ''; labCompareMetric = 'delivered';
    byId('reportsView')?.replaceChildren();
    if (typeof suspendSmartAssist === 'function') suspendSmartAssist();
    sessions = []; devices = []; report = null; selectedBilling = null; selectedCustomer = null;
    dismissShopSearch?.();
    reportFilters = {}; customerTarget = null;
    launchSource = null; lastLaunch = null; launching = false;
    for (const id of ['remoteOriginLabel','launchStatus','launchDeviceLinks']) byId(id)?.replaceChildren();
    if (byId('launchResult')) byId('launchResult').hidden = true;
    if (byId('reportCustomerButton')) byId('reportCustomerButton').textContent = isEn() ? 'All customers' : 'Tutti i clienti';
    for (const id of ['devicesBody', 'sessionCards', 'reportContent', 'repairsTableBody', 'customersTableBody', 'doubleReceiptContent', 'custHistoryContent', 'securityView', 'wzNameDropdown', 'wzExistingText', 'wzHistoryList', 'customerPickerResults', 'ticketRows', 'ticketDetails', 'ticketComments', 'ticketTitle', 'editTitle', 'custHistoryTitle', 'customerEditTitle', 'daneaSummary', 'billingSummary', 'connectionCustomer', 'newDevicesNotice', 'toast']) byId(id)?.replaceChildren();
    for (const id of ['statOpen', 'statWaiting', 'statReady', 'statRevenue', 'userName', 'userInitial', 'ticketCount', 'newDeviceBadge', 'custCountLabel']) if (byId(id)) byId(id).textContent = '—';
    document.querySelectorAll('.modal-overlay').forEach(n => n.classList.remove('active'));
    document.querySelectorAll('input,textarea').forEach(n => { if (n.type !== 'date' && n.type !== 'checkbox') n.value = ''; });
    if (byId('stateFilter')) byId('stateFilter').value = '';
    if (byId('categoryFilter')) byId('categoryFilter').value = '';
    if (byId('nameFilter')) byId('nameFilter').value = '';
    if (byId('phoneFilter')) byId('phoneFilter').value = '';
    if (byId('dateFromFilter')) byId('dateFromFilter').value = '';
    if (byId('dateToFilter')) byId('dateToFilter').value = '';
    if (byId('pageSizeSelect')) byId('pageSizeSelect').value = String(window.BirdeskI18n?.getDefaultPageSize?.() || 25);
    if (typeof allRepairs !== 'undefined') allRepairs = [];
    if (typeof currentRepair !== 'undefined') currentRepair = null;
    if (typeof resetRepairsPagination === 'function') resetRepairsPagination();
  }

  function switchView(next) {
    if (!BirdeskAuth.authenticated) return;
    closeAccountMenu();
    if (recoveryMustAcknowledge) { notify(isEn() ? 'Save the recovery codes and confirm before continuing.' : 'Salva i codici di recupero e conferma prima di proseguire.'); return; }
    if (enrollmentRequired()) next = 'security';
    if (!['repairs', 'customers', 'reports', 'remote', 'security'].includes(next)) return;
    if (view === 'security' && next !== 'security') {
      BirdeskAuth.maskFields(byId('securityView'));
      window.PickupDesk?.suspend();
    }
    if (next !== 'remote') { releaseTechnician(); dismissShopSearch?.(); }
    view = next;
    window.BirdeskBackups?.show(view, securityTab);
    document.querySelectorAll('.view-panel').forEach(p => p.style.display = 'none');
    byId(next + 'View').style.display = 'block';
    document.querySelectorAll('[data-view]').forEach(b => { b.classList.toggle('active', b.dataset.view === next); b.setAttribute('aria-current', b.dataset.view === next ? 'page' : 'false'); });
    byId('repairStats').style.display = next === 'repairs' ? 'grid' : 'none';
    byId('workspaceMain').querySelector('.heading-actions').hidden = next === 'security' || (next === 'remote' && isShop());
    byId('filtersSection').style.display = next === 'repairs' ? 'flex' : 'none';
    const heading = byId('sectionTitle');
    const titleKey = next === 'security' ? 'nav_options' : 'nav_' + next;
    heading.dataset.i18n = titleKey;
    heading.textContent = tr(titleKey, 'SmartAssist');
    if (location.hash !== '#' + next) history.replaceState(null, '', '#' + next);
    return refreshCurrent();
  }

  // Focus and visibility events often arrive together. Do not interrupt a
  // draft or dismiss the inline pickup prompt when returning from another app.
  function resumeRepairs() {
    clearTimeout(resumeTimer);
    if (document.hidden || view !== 'repairs' || !poller) return;
    resumeTimer = setTimeout(() => {
      if (document.hidden || view !== 'repairs' || !poller || !byId('pickupPrompt').hidden ||
          document.querySelector('.modal-overlay.active')) return;
      refreshCurrent();
    }, 100);
  }

  async function refreshCurrent() {
    if (!BirdeskAuth.authenticated || recoveryMustAcknowledge) return;
    if (view === 'remote') await Promise.all([refreshRemote(), loadReport()]);
    else if (view === 'repairs') {
      repairsDate = romeToday();
      if (typeof nextRepairAlert !== 'undefined' && Date.now() >= nextRepairAlert) nextRepairAlert = Date.now() + 60000;
      await Promise.all([loadRepairs(), loadStats()]);
    }
    else if (view === 'customers') await loadCustomers();
    else if (view === 'reports') await loadLabReport();
    else if (view === 'security') await loadSecurity();
  }

  async function refreshRemote() {
    if (refreshing || !BirdeskAuth.authenticated || enrollmentRequired() || recoveryMustAcknowledge) return;
    if (isShop() && view !== 'remote') return;
    const epoch = generation; refreshing = true;
    try {
      if (isShop()) {
        const result = await api('/sessions?state=active');
        if (epoch !== generation || !BirdeskAuth.authenticated || view !== 'remote') return;
        const rows = Array.isArray(result) ? result : result.items;
        if (!Array.isArray(rows)) throw new Error();
        const active = rows.filter(s => s.state === 'active' && s.verification === 'native' && !s.ended_at);
        const changed = active.length !== sessions.length || active.some((s, i) =>
          s.id !== sessions[i].id || s.actual_seconds !== sessions[i].actual_seconds || s.customer_id !== sessions[i].customer_id);
        sessions = active;
        renderLocalSessions();
        // Refresh as the verified time changes, including the final disconnect.
        // Also pick up short sessions completed between two refreshes.
        if (changed || Date.now() - reportLoadedAt > 30000) loadReport(true);
        return;
      }
      const [deviceRows, sessionRows] = await Promise.all([api('/devices'), api('/sessions')]);
      if (epoch !== generation || !BirdeskAuth.authenticated) return;
      devices = Array.isArray(deviceRows) ? deviceRows : deviceRows.items || [];
      if (knownDeviceIds) {
        const arrived = devices.filter(d => !knownDeviceIds.has(d.id));
        if (arrived.length) notify((isEn() ? 'New endpoints registered · ID: ' : 'Nuove postazioni registrate · ID: ') + arrived.slice(0, 4).map(d => d.id).join(', '));
      }
      knownDeviceIds = new Set(devices.map(d => d.id));
      sessions = Array.isArray(sessionRows) ? sessionRows : sessionRows.items || [];
      renderDevices(); renderSessions();
      byId('onlineCount').textContent = devices.filter(d => d.online === true).length;
      byId('activeCount').textContent = sessions.filter(s => s.state === 'active').length;
      byId('unassignedCount').textContent = devices.filter(d => !d.customer_id).length;
      byId('currentHours').textContent = C.hours(sessions.reduce((sum, s) => sum + C.measuredSeconds(s), 0));
      const count = devices.filter(d => !d.customer_id).length;
      byId('newDeviceBadge').textContent = count; byId('newDeviceBadge').hidden = !count;
      byId('serverStatus').textContent = (isEn() ? 'Workspace synced · ' : 'Gestionale aggiornato · ') + new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date());
      byId('serverStatus').parentElement.classList.remove('offline');
    } catch {
      if (epoch === generation && isShop()) {
        byId('sessionSync').textContent = isEn() ? 'Service unavailable · retrying' : 'Servizio non disponibile · nuovo tentativo in corso';
        byId('sessionCount').textContent = '—';
        byId('sessionCards').replaceChildren();
      } else if (epoch === generation) {
        byId('serverStatus').textContent = isEn() ? 'Sync interrupted · retry' : 'Dati non aggiornati · riprova';
        byId('serverStatus').parentElement.classList.add('offline');
      }
    } finally { if (epoch === generation) refreshing = false; }
  }

  function renderLocalSessions() {
    const en = isEn(), list = byId('sessionCards');
    byId('sessionCount').textContent = sessions.length;
    byId('sessionSync').textContent = en ? 'Time confirmed by Technician every 10 s' : 'Tempo confermato da Technician ogni 10 s';
    // Keep each button and its focus while a heartbeat updates the timer.
    const cards = new Map(Array.from(list.children, node => [node.dataset.session, node]));
    for (const s of sessions) {
      let card = cards.get(s.id);
      if (!card) {
        card = document.createElement('article');
        card.dataset.session = s.id;
        card.className = 'session-card';
        card.innerHTML = `<div class="session-top">
            <span class="status-pill online"><i></i>${esc(C.sessionLabel(s))}</span>
            <span class="mono session-id">${esc(s.device_id)}</span>
          </div>
          <h3></h3>
          <div class="session-time"><strong></strong><span>${en ? 'since' : 'dal'} ${esc(C.dateTime(s.started_at))}</span></div>
          <div class="session-meta">
            <span>${esc(s.technician_name || (en ? 'Technician' : 'Tecnico'))}</span>
            <button type="button" class="text-button" data-action="session-customer" data-id="${esc(s.id)}"></button>
          </div>`;
        list.append(card);
      }
      cards.delete(s.id);
      card.querySelector('h3').textContent = s.customer_name || (en ? 'Unassigned' : 'Senza anagrafica');
      card.querySelector('.session-time strong').textContent = C.duration(C.measuredSeconds(s));
      card.querySelector('button').textContent = s.customer_id
        ? (en ? 'Change customer' : 'Cambia cliente') : (en ? 'Assign customer' : 'Associa cliente');
    }
    for (const stale of cards.values()) stale.remove();
  }

  function renderDevices() {
    const en = isEn();
    const q = (byId('deviceSearch')?.value || '').trim().toLocaleLowerCase(locale());
    const list = devices.filter(d => [d.id, d.alias, d.hostname, d.customer_name].join(' ').toLocaleLowerCase(locale()).includes(q));
    byId('devicesBody').innerHTML = list.length ? list.map(d => `<tr><td><div class="device-identity"><span class="device-glyph">${icon('monitor', 19)}</span><div><strong>${esc(d.alias || d.hostname || (en ? 'Customer workstation' : 'Postazione cliente'))}</strong><span class="mono subline">${esc(d.id)}<span class="platform-label">${esc(d.platform || '')}</span></span></div></div></td><td>${d.customer_id ? `<button class="table-link" data-action="history" data-customer-id="${esc(d.customer_id)}" data-name="${esc(d.customer_name)}">${esc(d.customer_name || d.customer_id)}</button>` : `<span class="muted">${en ? 'Unassigned' : 'Senza anagrafica'}</span>`}<button class="text-button subline" data-action="device-customer" data-id="${esc(d.id)}">${d.customer_id ? (en ? 'Change link' : 'Modifica associazione') : (en ? 'Assign customer' : 'Associa cliente')}</button></td><td>${esc(d.last_seen_at ? C.dateTime(d.last_seen_at) : (en ? 'Registered · awaiting ping' : 'Registrato · presenza da verificare'))}</td><td><span class="status-pill ${d.online === true ? 'online' : 'offline'}"><i></i>${d.online === true ? (en ? 'Recently active' : 'Attività recente') : d.last_seen_at ? (en ? 'Unverified' : 'Da verificare') : (en ? 'Registered' : 'Registrato')}</span></td><td><div class="table-actions"><button class="icon-button" data-action="device-edit" data-id="${esc(d.id)}" title="${en ? 'Edit name and notes' : 'Modifica nome e note'}" aria-label="${esc(d.alias || d.id)}">⋯</button><button class="btn btn-secondary btn-sm" data-action="device-connect" data-id="${esc(d.id)}">${en ? 'Use ID' : 'Usa ID'}</button></div></td></tr>`).join('') : `<tr><td colspan="5">${q ? (en ? 'No devices matching filter.' : 'Nessun dispositivo corrisponde alla ricerca.') : (en ? 'Directory is empty. Registered clients appear here automatically.' : 'La rubrica è vuota. I dispositivi compariranno dopo la registrazione sul server birdesk.')}</td></tr>`;
    const newDevices = devices.filter(d => !d.customer_id && d.created_at && Date.now() - Date.parse(d.created_at) < 86400000);
    byId('newDevicesNotice').hidden = !newDevices.length;
    byId('newDevicesNotice').textContent = newDevices.length
      ? `${newDevices.length} ${en ? 'new endpoints in last 24h · ID' : 'nuove postazioni nelle ultime 24 ore · ID'}: ${newDevices.slice(0, 4).map(d => d.id).join(', ')}${newDevices.length > 4 ? '…' : ''}`
      : '';
  }

  function renderSessions() {
    const en = isEn();
    const active = sessions.filter(s => !['closed', 'stopped', 'expired', 'rejected'].includes(s.state));
    byId('sessionCount').textContent = active.length;
    byId('sessionCards').innerHTML = active.length ? active.map(s => `<article class="session-card"><div class="session-top"><span class="status-pill ${s.state === 'active' ? 'online' : 'pending'}"><i></i>${esc(C.sessionLabel(s))}</span><span class="mono session-id">${esc(s.device_id)}</span></div><h3>${esc(s.customer_name || (en ? 'Unassigned session' : 'Intervento senza anagrafica'))}</h3><p>${esc(s.note || (en ? 'Remote assistance' : 'Assistenza remota'))}</p><div class="session-time"><strong>${C.duration(C.measuredSeconds(s))}</strong><span>${s.state === 'active' ? (en ? 'verified duration' : 'tempo verificato') : (en ? 'awaiting connection' : 'in attesa di connessione')}</span></div><div class="session-meta"><span>${esc(s.technician_name || (en ? 'Technician' : 'Tecnico'))}</span><button class="text-button" data-action="session-customer" data-id="${esc(s.id)}">${s.customer_id ? (en ? 'Change customer' : 'Cambia cliente') : (en ? 'Assign customer' : 'Associa cliente')}</button></div><div class="session-footer"><button type="button" class="btn btn-secondary btn-sm" data-action="session-reopen" data-id="${esc(s.id)}">${en ? 'Reopen Technician' : 'Riapri Technician'}</button><button type="button" class="text-button" data-action="session-stop" data-id="${esc(s.id)}">${en ? 'Stop recording' : 'Chiudi registrazione'}</button></div></article>`).join('') : empty(en ? 'No active connections' : 'Nessuna connessione attiva');
  }

  function setLaunchCustomer(customer, prefill = false) {
    if (launchSource && launchSource.customerId !== customer?.id) {
      launchSource = null;
      showSource();
    }
    if (selectedCustomer && selectedCustomer.id !== customer?.id) {
      byId('remoteId').value = '';
      clearLaunchStatus();
    }
    selectedCustomer = customer;
    const node = byId('connectionCustomer');
    if (node) node.textContent = customer ? `${customer.name} · ${customer.id}` : (isEn() ? 'Unassigned · ad-hoc intervention' : 'Nessuna anagrafica · intervento occasionale');
    if (byId('clearLaunchCustomer')) byId('clearLaunchCustomer').hidden = !customer;
    if (byId('localCustomerHint')) byId('localCustomerHint').hidden = !customer;
    BirdeskCustomers.directory(byId('launchDeviceLinks'), customer, {
      input: byId('remoteId'), prefill, refresh: refreshRemote,
      use(deviceId) {
        if (launching) return;
        clearLaunchStatus();
        byId('remoteId').value = deviceId;
        byId('connectSubmit').focus();
      }
    });
  }

  function showSource() {
    const source = launchSource, en = isEn();
    byId('remoteOrigin').hidden = !source;
    byId('customerChoiceLabel').hidden = Boolean(source);
    byId('remoteOriginLabel').textContent = source
      ? [source.customerName, source.repairNumber && '#' + source.repairNumber].filter(Boolean).join(' · ') : '';
    byId('returnSource').textContent = source?.view === 'repairs'
      ? (en ? '← Back to repairs' : '← Torna agli interventi')
      : (en ? '← Back to customers' : '← Torna ai clienti');
  }

  function clearLaunchStatus() {
    lastLaunch = null;
    byId('launchStatus').textContent = '';
    byId('launchResult').hidden = true;
    byId('remoteId').removeAttribute('aria-invalid');
    byId('connectSubmit').firstChild.textContent = connectLabel(isEn()) + ' ';
  }

  function launchMessage(text, error = false) {
    const box = byId('launchResult');
    box.hidden = false;
    box.classList.toggle('launch-error', error);
    byId('resetLaunch').hidden = !lastLaunch;
    byId('launchStatus').textContent = text;
    if (error && !lastLaunch) byId('remoteId').setAttribute('aria-invalid', 'true');
  }

  function resetConnection() {
    if (launching) return;
    clearLaunchStatus();
    launchSource = null;
    byId('connectionForm').reset();
    setLaunchCustomer(null);
    showSource();
    byId('remoteId').focus();
  }

  function fromRecord(d) {
    if (launching || !BirdeskAuth.authenticated || enrollmentRequired() || recoveryMustAcknowledge) return;
    const origin = view;
    if (!['customers', 'repairs'].includes(origin)) return;
    switchView('remote');
    resetConnection();
    launchSource = { view: origin, customerId: d.customerId, customerName: d.customerName,
      repairId: d.repairId, repairNumber: d.repairNumber };
    if (d.deviceId) byId('remoteId').value = d.deviceId;
    setLaunchCustomer(d.customerId ? { id: d.customerId, name: d.customerName } : null, !d.deviceId);
    showSource();
    byId('remoteId').focus();
  }

  async function returnToRecord() {
    const source = launchSource, epoch = generation;
    if (!source || launching) return;
    resetConnection();
    await switchView(source.view);
    if (generation !== epoch || view !== source.view) return;
    const panel = byId(source.view + 'View');
    const target = Array.from(panel.querySelectorAll('[data-action="open-remote"]')).find(({dataset}) =>
      source.repairId ? dataset.repairId === source.repairId : dataset.customerId === source.customerId);
    const edit = Array.from(panel.querySelectorAll('[data-customer-edit],[data-action="edit"]')).find(({dataset}) =>
      source.repairId ? dataset.id === source.repairId : dataset.customerEdit === source.customerId);
    (target || edit || byId('workspaceMain')).focus();
  }

  function showHandoff() {
    const en = isEn();
    const { accepted, warning, recorded, reused } = lastLaunch;
    const status = accepted === false
      ? (en ? 'Windows could not open Technician. Check that Technician is installed on this PC and try again.' : 'Windows non ha aperto Technician. Verifica che su questo PC sia installata l’edizione Technician e riprova.')
      : accepted === true
        ? (en ? 'Windows accepted the request. Complete the connection in Technician. If no window appears, check that Technician is installed.' : 'Windows ha ricevuto la richiesta. Completa la connessione in Technician. Se la finestra non compare, verifica che sia installata l’edizione Technician.')
        : (en ? 'Continue in Technician. If no window appears, check the installed edition and try again.' : 'Prosegui in Technician. Se la finestra non compare, verifica l’edizione installata e riprova.');
    const extra = recorded ? (reused
      ? (en ? 'Using the existing request.' : 'È stata riutilizzata la richiesta esistente.')
      : (en ? 'Request saved. Time starts at confirmed connection.' : 'Richiesta salvata. Il tempo parte alla conferma della connessione.')) : '';
    launchMessage([extra, status, warning].filter(Boolean).join(' '), accepted === false || Boolean(warning));
    byId('connectSubmit').firstChild.textContent = en ? 'Reopen Technician ' : 'Riapri Technician ';
  }

  function onLaunchResult(event) {
    if (event.data === 'local-time:ok' || event.data === 'local-time:error') {
      if (canPairLocalTime() && localTimeState === 'waiting') {
        clearTimeout(pairTimeout);
        showLocalTimeState(event.data === 'local-time:ok' ? 'ok' : 'error');
      }
      return;
    }
    if (event.data?.type === 'technician-state' && integrated()) {
      technicianState(event.data.state);
      return;
    }
    if (event.data?.type !== 'birdesk-launch-result' || typeof event.data.accepted !== 'boolean') return;
    if (!lastLaunch || lastLaunch.accepted !== null || !BirdeskAuth.authenticated) return;
    // The shell's response says nothing about the remote computer or the timer.
    lastLaunch.accepted = event.data.accepted;
    showHandoff();
  }

  function openViewer(id, options = {}) {
    if (!launchAllowed()) return;
    const uri = C.connectionUri(id);
    lastLaunch = { id, accepted: null, ...options };
    showHandoff();
    const link = document.createElement('a');
    link.href = uri;
    link.hidden = true;
    document.body.append(link);
    try { link.click(); } finally { link.remove(); }
  }

  async function launchConnection(e) {
    e.preventDefault();
    if (launching || !launchAllowed()) return;
    const en = isEn(), epoch = generation;
    const input = byId('remoteId'), form = byId('connectionForm');
    const current = () => epoch === generation && launchAllowed() && form === byId('connectionForm');
    let device_id;
    try {
      device_id = C.supportId(input.value, isShop());
    } catch (error) {
      clearLaunchStatus();
      launchMessage(error.message, true);
      input.focus();
      return;
    }
    input.value = device_id;
    input.removeAttribute('aria-invalid');
    // The local timer starts on a native connection event, never on a launch.
    if (isShop()) {
      openViewer(device_id);
      return;
    }
    const customer_id = selectedCustomer?.id || null;
    const repair_id = launchSource && launchSource.customerId === customer_id ? launchSource.repairId || null : null;
    const note = byId('connectionNote').value.trim();
    const controls = Array.from(form.querySelectorAll('input,button')).filter(el => !el.disabled);
    launching = true;
    controls.forEach(el => { el.disabled = true; });
    try {
      if (BirdeskAuth.capabilities?.vps_auth_required !== false) {
        const mfa = await authApi('/mfa/status');
        if (!current()) return;
        if (mfa.required_for_remote && !mfa.enabled) {
          switchView('security');
          notify(en ? 'Enable 2FA on your account before starting remote sessions.' : 'Per connetterti ai clienti, attiva prima il secondo fattore del tuo account.', 'error');
          return;
        }
      }
      const rows = await api('/sessions');
      if (!current()) return;
      const previous = C.openRequest(Array.isArray(rows) ? rows : rows.items || [], user?.id, device_id);
      if (previous) {
        if ((customer_id && customer_id !== previous.customer_id) || (repair_id && repair_id !== previous.repair_id) ||
            (note && note !== previous.note)) {
          notify(en ? 'This PC already has an open request. Check the customer and notes on its card before continuing.' : 'C’è già una richiesta per questo PC. Controlla il cliente e la nota nella scheda della connessione prima di proseguire.', 'error');
          return;
        }
        openViewer(device_id, { recorded: true, reused: true, warning: lastLaunch?.warning });
        await refreshRemote();
        return;
      }
      await api('/sessions', 'POST', { device_id, customer_id, repair_id, note });
      if (!current()) return;
      openViewer(device_id, { recorded: true });
      await refreshRemote();
    } catch (error) {
      if (current()) notify(error.message, 'error');
    } finally {
      if (epoch === generation) {
        launching = false;
        controls.forEach(el => { el.disabled = false; });
      }
    }
  }

  async function pickCustomer(target) {
    const en = isEn();
    customerTarget = target; byId('customerPickerSearch').value = '';
    byId('customerPickerTitle').textContent = target.type === 'report' ? (en ? 'Filter by customer' : 'Filtra per cliente') : (en ? 'Select a customer' : 'Associa un cliente');
    byId('remoteCustomerModal').querySelector('[data-action="unassociated"]').textContent = target.type === 'report' ? (en ? 'All customers' : 'Tutti i clienti') : (en ? 'Continue unassigned' : 'Continua senza anagrafica');
    openModal('remoteCustomerModal'); await loadPickerCustomers();
  }

  async function loadPickerCustomers() {
    const en = isEn();
    const q = byId('customerPickerSearch').value.trim();
    try {
      const list = await legacy('/customers?q=' + encodeURIComponent(q));
      if (q !== byId('customerPickerSearch').value.trim()) return;
      byId('customerPickerResults').innerHTML = list.length ? list.slice(0, 35).map(c => `<button type="button" class="customer-result" data-action="choose-customer" data-customer="${esc(JSON.stringify({ id: c.id, name: c.name }))}"><span class="customer-avatar">${esc((c.name || '?').substring(0, 1))}</span><span><strong>${esc(c.name)}</strong><small>${esc(c.id)} · ${esc(c.mobile || c.phone || c.city || tr('no_contact', 'Nessun recapito'))}</small></span><span aria-hidden="true">→</span></button>`).join('') : empty(en ? 'No customers found' : 'Nessun cliente trovato', en ? 'You can connect unassigned and link a customer later.' : 'Puoi collegarti senza anagrafica e associare l’intervento in seguito.', 'people');
    } catch (e) { byId('customerPickerResults').textContent = e.message; }
  }

  async function applyCustomer(customer) {
    if (!customerTarget) return;
    const en = isEn();
    const target = customerTarget;
    try {
      if (target.type === 'launch') setLaunchCustomer(customer, true);
      else if (target.type === 'report') { reportFilters.customer_id = customer?.id || ''; byId('reportCustomerButton').textContent = customer?.name || (en ? 'All customers' : 'Tutti i clienti'); }
      else if (target.type === 'device') {
        const current = () => customerTarget === target && BirdeskAuth.authenticated;
        if (!await BirdeskCustomers.changeLink(target.id, customer, devices.find(d => d.id === target.id), current) || !current()) return;
        if (selectedCustomer) setLaunchCustomer(selectedCustomer);
      } else await api('/sessions/' + encodeURIComponent(target.id) + '/customer', 'PUT', { customer_id: customer?.id || null });
      closeModal('remoteCustomerModal'); customerTarget = null;
      if (target.type === 'report' || target.type === 'session') await loadReport();
      if (['device', 'session'].includes(target.type)) {
        notify(customer ? (en ? 'Customer assigned.' : 'Cliente associato.') : (en ? 'Link removed.' : 'Associazione rimossa.'));
        await refreshRemote();
      }
    } catch (e) { notify(e.message, 'error'); }
  }

  function currentReportQuery() {
    const from = byId('reportFrom').value, to = byId('reportTo').value;
    if (!from || !to || from > to) throw new Error(isEn() ? 'Select a valid date range.' : 'Scegli un intervallo di date valido.');
    return C.reportQuery({ ...reportFilters, from, to });
  }

  async function loadReport(background = false) {
    const node = byId('reportContent');
    // Polling must not reset an export selection, an open draft or a filter
    // which has been edited but not yet submitted.
    const canRefresh = () => report && view === 'remote' && !document.querySelector('.modal-overlay.active') &&
      !node.matches(':focus-within') && !node.querySelector('[data-billing-session]:checked') &&
      loadedQuery === currentReportQuery();
    if (background) {
      try { if (node.getAttribute('aria-busy') === 'true' || !canRefresh()) return; }
      catch { return; }
    }
    const version = ++reportVersion;
    if (!background) {
      report = null;
      node.textContent = isEn() ? 'Loading support hours…' : 'Caricamento delle ore di teleassistenza…';
    }
    node.setAttribute('aria-busy','true');
    try {
      const query = currentReportQuery();
      const data = await api('/reports?' + query);
      if (version !== reportVersion || !BirdeskAuth.authenticated) return;
      if (background && !canRefresh()) return;
      loadedQuery = query;
      reportLoadedAt = Date.now();
      report = data;
      renderReport();
    } catch (e) {
      if (!background && version === reportVersion && BirdeskAuth.authenticated) {
        node.textContent = isEn() ? 'Hours unavailable. Check the date range and try again.' : 'Ore non disponibili. Verifica il periodo e riprova.';
        notify(e.message, 'error');
      }
    } finally { if (version === reportVersion) node.setAttribute('aria-busy','false'); }
  }

  function renderReport() {
    if (!report) return;
    const en = isEn();
    const s = report.summary || {}; const rows = report.entries || [];
    const groupTable = (list, heading, key) => `<section class="panel breakdown"><h2>${heading}</h2><div class="table-responsive"><table><thead><tr><th>${key}</th><th>${en ? 'Sessions' : 'Sessioni'}</th><th>${en ? 'Verified time' : 'Tempo verificato'}</th><th>${en ? 'Billable' : 'Da addebitare'}</th></tr></thead><tbody>${list.length ? list.map(r => `<tr><td><strong>${esc(r.name || (en ? 'Unassigned' : 'Senza anagrafica'))}</strong></td><td>${Number(r.sessions) || 0}</td><td>${C.duration(r.actual_seconds)}</td><td>${C.money(r.billable_amount_cents)}</td></tr>`).join('') : `<tr><td colspan="4">${en ? 'No sessions in range.' : 'Nessuna sessione nel periodo.'}</td></tr>`}</tbody></table></div></section>`;
    const technicianTime = s.technician_clock_seconds == null
      ? (en ? 'Unavailable' : 'Non disponibile') : C.duration(s.technician_clock_seconds);
    const endLabel = session => {
      if (session.state === 'active') return en ? 'In progress' : 'In corso';
      const end = C.dateTime(session.ended_at);
      if (session.close_reason !== 'heartbeat_timeout') return end;
      return end + (en ? ' · Interrupted, last verified time' : ' · Interrotta, ultima conferma');
    };
    byId('reportContent').innerHTML = `<div class="report-metrics">
      <div class="metric panel">
        <span>${en ? 'Total session time' : 'Tempo totale sessioni'}</span>
        <strong data-summary="sessions">${C.duration(s.actual_seconds)}</strong>
        <small>${Number(s.sessions) || 0} ${en ? 'recorded sessions, including overlaps' : 'sessioni registrate, anche simultanee'}</small>
      </div>
      <div class="metric panel">
        <span>${en ? 'Technician time' : 'Tempo dei tecnici'}</span>
        <strong data-summary="technicians">${technicianTime}</strong>
        <small>${en ? 'Overlaps counted once for each technician' : 'Le sovrapposizioni valgono una sola volta per tecnico'}</small>
      </div>
      <div class="metric panel">
        <span>${en ? 'Unassigned' : 'Senza anagrafica'}</span>
        <strong>${C.duration(s.unassociated_seconds)}</strong>
        <small>${en ? 'Link a customer before billing' : 'Da associare prima della fatturazione'}</small>
      </div>
      <div class="metric panel">
        <span>${en ? 'Confirmed billing' : 'Addebiti confermati'}</span>
        <strong>${C.money(s.billable_amount_cents)}</strong>
        <small>${C.hours((Number(s.billable_minutes) || 0) * 60)} · ${Number(s.confirmed_sessions) || 0} ${en ? 'confirmed items' : 'interventi confermati'}</small>
      </div>
    </div>
      <div class="report-breakdowns">${groupTable(report.by_customer || [], en ? 'By Customer' : 'Per cliente', en ? 'Customer' : 'Cliente')}${groupTable(report.by_technician || [], en ? 'By Technician' : 'Per tecnico', en ? 'Technician' : 'Tecnico')}</div>
      <section class="panel report-detail"><div class="section-heading"><div><h2>${en ? 'Session breakdown' : 'Dettaglio interventi'}</h2><p>${en ? 'Measured durations and billable minutes remain strictly separated.' : 'Il tempo misurato e i minuti fatturabili rimangono distinti.'}</p></div><span class="muted-count">${rows.length}</span></div><div class="table-responsive"><table><thead><tr>${C.isAdmin(user) ? `<th>${en ? 'Export' : 'Esporta'}</th>` : ''}<th>${en ? 'Customer / Device' : 'Cliente / Postazione'}</th><th>${en ? 'Technician' : 'Tecnico'}</th><th>${en ? 'Start / End' : 'Inizio / Fine'}</th><th>${en ? 'Measured' : 'Misurato'}</th><th>${en ? 'Charge' : 'Addebito'}</th><th>${en ? 'Status' : 'Verifica'}</th><th>${esc(tr('th_actions', 'Azioni'))}</th></tr></thead><tbody>${rows.length ? rows.map(r => `<tr>${C.isAdmin(user) ? `<td>${r.billing_status === 'confirmed' && r.customer_id && !r.export_id && r.state === 'closed' ? `<input type="checkbox" data-billing-session="${esc(r.id)}" aria-label="${esc(r.id)}">` : '—'}</td>` : ''}<td><strong>${esc(r.customer_name || (en ? 'Unassigned' : 'Senza anagrafica'))}</strong><span class="subline mono">${esc(r.device_id)}</span><span class="subline report-note">${esc(r.billing_note || r.note || '')}</span></td><td>${esc(r.technician_name || r.technician_id)}</td><td>${esc(C.dateTime(r.started_at))}<span class="subline">${esc(endLabel(r))}</span></td><td class="mono">${C.duration(C.measuredSeconds(r))}</td><td>${Number(r.billable_minutes) || 0} min<span class="subline">${C.money((Number(r.billable_minutes) || 0) * (Number(r.hourly_rate_cents) || 0) / 60)}</span></td><td><span class="status-pill ${r.billing_status === 'confirmed' ? 'online' : 'pending'}">${esc(C.billingLabel(r.export_id ? 'exported' : r.billing_status))}</span><span class="subline">${esc(C.verificationLabel(r))}</span></td><td><div class="report-row-actions">${reportActions(r)}</div></td></tr>`).join('') : `<tr><td colspan="${C.isAdmin(user) ? 8 : 7}">${en ? 'No sessions match current filters.' : 'Nessun intervento per i filtri selezionati.'}</td></tr>`}</tbody></table></div><p class="table-footnote">${en ? 'CSV includes confirmed billing rows. Use Danea Easyfatt export for XML invoicing.' : 'Il CSV contiene gli addebiti confermati. Per Danea Easyfatt seleziona gli interventi confermati e genera l’XML.'}</p></section>`;
  }

  function reportActions(row) {
    const en = isEn();
    if (row.billing_status === 'confirmed' || row.billing_status === 'exported') return row.export_id && C.isAdmin(user) ? `<button class="btn btn-secondary btn-sm" data-admin-action="download-danea" data-export-id="${esc(row.export_id)}">${en ? 'Download XML' : 'Scarica XML'}</button>` : `<span class="field-help">${esc(C.billingLabel(row.billing_status))}</span>`;
    let html = `<button class="btn btn-secondary btn-sm" data-action="session-customer" data-id="${esc(row.id)}">${row.customer_id ? (en ? 'Customer' : 'Cliente') : (en ? 'Assign' : 'Associa cliente')}</button>`;
    if (!C.canEditBilling(row)) return html + `<span class="field-help">${esc(row.state === 'closed' ? (en ? 'Unverified' : 'Da verificare') : C.sessionLabel(row))}</span>`;
    html += `<button class="btn btn-secondary btn-sm" data-action="billing-edit" data-id="${esc(row.id)}">${en ? 'Billing' : 'Addebito'}</button>`;
    if (C.isAdmin(user) && row.customer_id) html += `<button class="btn btn-primary btn-sm" data-action="billing-confirm" data-id="${esc(row.id)}">${en ? 'Confirm' : 'Conferma'}</button>`;
    return html;
  }

  function resetHandover() {
    handover = null;
    for (const id of ['handoverSummary', 'handoverNote', 'handoverError', 'epsonSplit']) byId(id)?.replaceChildren();
    if (byId('handoverDocument')) byId('handoverDocument').value = 'none';
    if (byId('handoverCancel')) byId('handoverCancel').textContent = tr('btn_cancel', 'Annulla');
    byId('epsonPayment')?.querySelectorAll('strong').forEach(el => { el.textContent = ''; });
    byId('handoverModal')?.querySelectorAll('button').forEach(button => { button.disabled = false; });
    if (byId('handoverConfirm')) byId('handoverConfirm').textContent = isEn() ? 'Return device' : 'Riconsegna';
  }

  async function openHandover(id, button, saved = null) {
    if (handover) return;
    const r = allRepairs.find(item => item.id === id) || saved;
    if (!r || r.state_id !== 600 || !r.updated_at) {
      notify(isEn() ? 'Refresh the ticket and try again.' : 'Aggiorna la scheda e riprova.', 'error');
      return;
    }
    // Keep only the revision shown in the list. Opening the summary never
    // requests the full ticket or its device password.
    const draft = { id, revision:r.updated_at, saved, saving:false, manual:'' };
    handover = draft;
    if (button) button.disabled = true;
    try {
      const {handover:settings} = await legacy('/meta');
      if (draft !== handover || view !== 'repairs' || (button && !button.isConnected) ||
          document.querySelector('.modal-overlay.active')) return;
      const en = isEn(), business = r.customer_type === 'Azienda';
      const total = Math.round(r.total_amount * 100), paid = Math.round(r.advance_amount * 100);
      const customerType = business ? (en ? 'Business' : 'Azienda') : (en ? 'Individual' : 'Privato');
      const epson = isShop() && r.customer_type === 'Privato' && settings?.epson?.enabled &&
        Number.isSafeInteger(settings.revision) && !settings.restore_review;
      const pending = settings?.pending;
      draft.needsSetup = epson && !BirdeskCheckout.printerReady(settings.epson);
      if (epson && !pending && !draft.needsSetup && !r.epson_receipt && !r.epson_pending &&
          !['B', 'I'].includes(r.handover_document) && total > 0 && total <= 999999999 && paid === 0) {
        // This endpoint omits PINs, customer contacts and private notes. Never
        // treat an unavailable, stale or inconsistent item list as a manual total.
        const summary = await legacy('/repairs/' + encodeURIComponent(id) + '/work');
        if (draft !== handover || view !== 'repairs' || (button && !button.isConnected) ||
            document.querySelector('.modal-overlay.active')) return;
        const items = summary?.work_items;
        if (summary?.updated_at !== draft.revision || !Array.isArray(items) ||
            items.some(item => !Number.isSafeInteger(item?.amount_cents) || item.amount_cents < 0) ||
            (items.length && items.reduce((sum, item) => sum + item.amount_cents, 0) !== total)) {
          notify(en ? 'Work changed. Refresh the ticket before checkout.' : 'Lavori modificati. Aggiorna la scheda prima di riconsegnare.', 'error');
          await loadRepairs();
          return;
        }
        draft.allocation = BirdeskCheckout.allocation(byId('epsonSplit'), total, items, updateHandoverChoice, settings.epson);
      }
      meta.handover = settings;
      byId('handoverSummary').innerHTML = `
        <p>#${esc(r.number)}/${esc(r.year)} · ${customerType}</p>
        <strong>${esc(r.customer_name)}</strong>
        <p>${esc(saDeviceName(r))}${r.serial ? ' · ' + esc(r.serial) : ''}</p>
        <dl>
          <div><dt>${en ? 'Total' : 'Totale'}</dt><dd>${C.money(total)}</dd></div>
          <div><dt>${en ? 'Deposit' : 'Acconto'}</dt><dd>${C.money(paid)}</dd></div>
          <div><dt>${paid > total ? (en ? 'Excess deposit' : 'Acconto eccedente') : (en ? 'Balance due' : 'Saldo')}</dt><dd>${C.money(Math.abs(total - paid))}</dd></div>
        </dl>`;
      draft.settings = settings;
      draft.total = total;
      draft.blocked = Boolean(r.epson_pending || pending?.id === id || r.epson_receipt);
      if (r.epson_receipt) {
        draft.helpChapter = 'cash-issued';
        draft.manual = (en ? 'Already issued · ' : 'Già emesso · ') + r.epson_receipt;
      } else if (draft.blocked) {
        draft.helpChapter = 'cash-hold';
        draft.manual = en ? 'Check this receipt in the Epson journal before continuing.' : 'Verifica lo scontrino sul giornale Epson prima di continuare.';
      } else if (['B', 'I'].includes(r.handover_document)) {
        draft.helpChapter = 'cash-recover';
        draft.manual = en ? 'Document already prepared. Download the existing XML from the ticket row.' : 'Documento già preparato. Puoi scaricare il file XML dalla riga della scheda.';
      } else if (!(total > 0) || paid !== 0) {
        draft.helpChapter = 'cash-advance';
        draft.manual = en ? 'Check the amount and any deposit at the till. Only the return will be recorded.' : 'Verifica importo ed eventuale acconto in cassa. Verrà registrata solo la riconsegna.';
      }
      const choice = byId('handoverDocument');
      const preferred = business ? settings?.business_document : settings?.private_document;
      const easyfatt = [settings?.private_document, settings?.business_document].some(k => k === 'B' || k === 'I')
        && Boolean(settings?.vat_code?.trim());
      choice.innerHTML = BirdeskCheckout.options({easyfatt, epson});
      const enabled = !draft.manual && (easyfatt || epson);
      choice.value = enabled && Array.from(choice.options).some(o => o.value === preferred) ? preferred : 'none';
      byId('handoverChoice').hidden = choice.disabled = !enabled;
      byId('handoverWork').hidden = draft.blocked;
      updateHandoverChoice();
      openModal('handoverModal');
    } finally {
      if (button) button.disabled = false;
      if (draft === handover && !byId('handoverModal').classList.contains('active')) resetHandover();
    }
  }

  function updateHandoverChoice() {
    if (!handover || handover.saving || handover.uncertain) return;
    const en = isEn(), type = byId('handoverDocument').value, epson = type === 'E';
    const {settings, total, blocked, manual} = handover;
    const pending = settings?.pending;
    const auto = type === 'I' && BirdeskCheckout.autoOpen(settings);
    const confirm = byId('handoverConfirm');
    confirm.hidden = blocked || epson;
    confirm.textContent = auto ? (en ? 'Return and open invoice' : 'Riconsegna e apri fattura')
      : type === 'none' ? (en ? 'Return device' : 'Riconsegna')
      : (en ? 'Return and download XML' : 'Riconsegna e scarica XML');
    const configure = epson && !pending && handover.needsSetup;
    byId('handoverReview').hidden = !(C.isAdmin(user) && (configure || (pending && (epson || blocked))));
    byId('handoverReview').textContent = configure
      ? (en ? 'Set up till' : 'Configura cassa') : (en ? 'Check receipt' : 'Verifica in cassa');
    const showAllocation = epson && !pending && Boolean(handover.allocation);
    byId('epsonSplit').hidden = byId('epsonPayment').hidden = !showAllocation;
    byId('handoverSummary').querySelector('dl').hidden = showAllocation;
    const ready = showAllocation && Boolean(handover.allocation());
    byId('epsonPayment').querySelectorAll('strong').forEach(el => {
      el.textContent = (en ? 'Issue ' : 'Emetti ') + C.money(total);
    });
    const roundCash = epson && total % 5 !== 0;
    byId('epsonCash').disabled = !ready || roundCash;
    byId('epsonCard').disabled = !ready;
    byId('epsonCashLabel').textContent = en ? 'Cash' : 'Contanti';
    if (roundCash) byId('epsonCash').querySelector('strong').textContent = en ? 'Handle at till' : 'Gestisci in cassa';
    let note = manual, error = '';
    if (!note && epson) {
      if (pending) error = (en ? 'Receipts paused. Check ' : 'Emissioni sospese. Verifica ') + BirdeskCheckout.pendingLabel(pending)
        + (C.isAdmin(user) ? '' : en ? ' with an administrator.' : ' con un amministratore.');
      else if (configure) error = en
        ? 'An administrator must set departments and payment codes in Checkout options.'
        : 'Un amministratore deve completare reparti e pagamenti in Opzioni di cassa.';
      else if (total > 999999999) error = en ? 'Amount exceeds the Epson limit.' : 'Importo oltre il limite della Epson.';
      else if (!showAllocation) error = en ? 'Review the ticket before issuing a receipt.' : 'Verifica la scheda prima di emettere lo scontrino.';
      else if (roundCash) note = en
        ? 'Round cash payments at the till. Wait for card terminal approval.'
        : 'Contanti con arrotondamento in cassa. Per la carta attendi la conferma del POS.';
      else note = en
        ? 'Issue after payment. For cards, wait for terminal approval.'
        : 'Emetti dopo l’incasso. Per la carta attendi la conferma del POS.';
    } else if (!note && type === 'none') {
      note = en ? 'The ticket will close. Handle payment separately.' : 'La scheda verrà chiusa. Gestisci l’incasso in cassa.';
    } else if (!note) {
      note = auto
        ? (en ? 'In Easyfatt, check the invoice and click Import.' : 'In Easyfatt controlla la fattura e premi Importa.')
        : (en ? 'Import the XML into Easyfatt. Check payment and issue the document there.' : 'Importa il file XML in Easyfatt. Verifica lì l’incasso ed emetti il documento.');
    }
    byId('handoverError').textContent = error;
    byId('handoverNote').textContent = note;
  }

  function downloadHandover(file) {
    if (!file?.xml || !/^[a-z0-9_-]+\.xml$/i.test(file.filename)) {
      throw new Error(isEn() ? 'Retrieve the XML from the ticket row.' : 'Recupera il file XML dalla riga della scheda.');
    }
    const link = document.createElement('a');
    const url = URL.createObjectURL(new Blob([file.xml], { type:'application/xml;charset=utf-8' }));
    try {
      link.href = url;
      link.download = file.filename;
      document.body.append(link);
      link.click();
    } finally {
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
  }

  async function recoverHandover(id, button) {
    if (button.disabled) return;
    button.disabled = true;
    try {
      const file = await legacy('/repairs/' + encodeURIComponent(id) + '/handover-document');
      downloadHandover(file);
      notify(isEn() ? 'Download requested. Check for an earlier import in Easyfatt.' : 'Download richiesto. Verifica se il documento è già in Easyfatt.');
    } finally {
      button.disabled = false;
    }
  }

  async function confirmHandover(payment) {
    const draft = handover;
    if (!draft || draft.saving || draft.uncertain || draft.blocked) return;
    const en = isEn(), choice = byId('handoverDocument');
    const type = choice.disabled ? 'none' : choice.value;
    const epson = type === 'E';
    if (epson && (!['cash', 'card'].includes(payment) || byId('epsonPayment').hidden)) return;
    if (payment === 'cash' && draft.total % 5 !== 0) return;
    if (!epson && payment) return;
    const split = epson && draft.allocation?.();
    if (epson && !split) return;
    const controls = byId('handoverModal').querySelectorAll('button,select,input');
    const busy = active => {
      controls.forEach(control => { control.disabled = active; });
      choice.disabled = active || byId('handoverChoice').hidden;
      draft.saving = active;
      if (!active) updateHandoverChoice();
      else if (epson) byId('handoverNote').textContent = en ? 'Waiting for the Epson receipt…' : 'Attendo la conferma della Epson…';
      else byId('handoverConfirm').textContent = en ? 'Saving…' : 'Salvataggio…';
    };
    busy(true);
    byId('handoverError').textContent = '';
    const body = {updated_at:draft.revision, document_type:type};
    if (Number.isSafeInteger(draft.settings?.revision)) body.revision = draft.settings.revision;
    if (epson) Object.assign(body, {payment, total_cents:draft.total}, split);
    let file;
    try {
      const response = await BirdeskAuth.fetch('/smartassist/api/repairs/' + encodeURIComponent(draft.id) + '/handover', {
        method:'POST', headers:{ 'Content-Type':'application/json' },
        body:JSON.stringify(body), signal:globalThis.AbortSignal?.timeout?.(epson ? 45000 : 15000)
      }, {quiet:true});
      file = await response.json();
      if (epson && (file?.document_type !== 'E' || !file.receipt?.number || file.receipt.total_cents !== draft.total)) {
        throw new Error('receipt_unconfirmed');
      }
    } catch (error) {
      if (handover !== draft) return;
      busy(false);
      if (error.status === 400 && type !== 'none') {
        byId('handoverError').textContent = error.data?.error || (type === 'I'
          ? (en ? 'Check the customer name and Easyfatt code, VAT number or tax ID. You can also choose Return only.' : 'Controlla il nome e il codice cliente Easyfatt, la partita IVA o il codice fiscale. Puoi scegliere Solo riconsegna.')
          : (en ? 'Verify the amount and tax settings.' : 'Verifica importo e impostazioni fiscali.'));
        choice.focus();
        return;
      }
      if (epson) {
        draft.uncertain = true;
        choice.disabled = byId('handoverWork').disabled = byId('epsonPayment').hidden = true;
        byId('epsonSplit').hidden = true;
        byId('handoverSummary').querySelector('dl').hidden = false;
        byId('handoverNote').textContent = error.data?.error || '';
        byId('handoverError').textContent = en
          ? 'Receipt not confirmed. Do not retry. Check the ticket and the Epson journal with an administrator.'
          : 'Emissione non confermata. Non ripetere l’operazione. Verifica la scheda e il giornale Epson con un amministratore.';
        byId('handoverReview').hidden = !C.isAdmin(user);
        byId('handoverCancel').textContent = en ? 'Close' : 'Chiudi';
        byId('handoverCancel').focus();
      } else {
        closeModal('handoverModal');
        notify(error.status === 409
          ? (en ? 'Ticket changed. Check its current status before continuing.' : 'Scheda modificata. Controlla lo stato aggiornato prima di continuare.')
          : (en ? 'Return not confirmed. Check the ticket before retrying.' : 'Riconsegna non confermata. Controlla la scheda prima di riprovare.'), 'error');
      }
      await Promise.all([loadRepairs(), loadStats()]);
      return;
    }
    if (handover !== draft) return;
    let message = en ? 'Device returned.' : 'Riconsegna registrata.', severity = 'success';
    try {
      if (epson) {
        const {number, z_number} = file.receipt;
        message += (en ? ' Receipt ' : ' Scontrino ') + z_number + '–' + number + ' · ' + C.money(draft.total);
      } else if (type !== 'none') {
        const auto = type === 'I' && BirdeskCheckout.autoOpen(draft.settings);
        if (auto) byId('handoverConfirm').textContent = en ? 'Opening Easyfatt…' : 'Apro Easyfatt…';
        const launch = auto ? await BirdeskCheckout.openInvoice(file.xml, encodeBase64) : null;
        if (handover !== draft) return;
        if (launch?.status === 'opened') {
          message += en ? ' Check the invoice and click Import in Easyfatt.' : ' Controlla la fattura e premi Importa in Easyfatt.';
        } else if (launch && !['missing','invalid','error'].includes(launch.status)) {
          severity = 'error';
          message += en ? ' Check Easyfatt before downloading the XML from the ticket.' : ' Verifica Easyfatt prima di scaricare il file XML dalla scheda.';
        } else {
          downloadHandover(file);
          if (auto) {
            severity = 'error';
            message += en ? ' Could not open Easyfatt.' : ' Apertura di Easyfatt non riuscita.';
          }
          message += en ? ' Import the XML into Easyfatt.' : ' Importa il file XML in Easyfatt.';
        }
      }
    } catch {
      message = en ? 'Device returned. Use Download XML on the closed ticket.' : 'Riconsegna registrata. Usa Scarica XML sulla scheda chiusa.';
      severity = 'error';
    }
    busy(false);
    closeModal('handoverModal');
    notify(message, severity);
    await Promise.all([loadRepairs(), loadStats()]);
  }

  function download(url, filename) {
    const parsed = new URL(url, window.location.origin);
    if (parsed.origin !== window.location.origin || !(/^\/birdesk\/v2\/reports\/export\.csv$/.test(parsed.pathname) || /^\/birdesk\/v2\/billing\/exports\/[^/]+\/xml$/.test(parsed.pathname))) throw new Error(isEn() ? 'Invalid download path.' : 'Percorso di download non valido.');
    const link = document.createElement('a'); link.href = parsed.href; link.download = filename; document.body.append(link); link.click(); link.remove();
  }

  async function exportReport() {
    try {
      await authApi('/auth/me');
      download('/birdesk/v2/reports/export.csv?' + currentReportQuery(), `birdesk-billing-${byId('reportFrom').value}-${byId('reportTo').value}.csv`);
      notify(isEn() ? 'CSV export downloaded (confirmed items only).' : 'Download CSV richiesto. Sono inclusi gli addebiti confermati.');
    } catch (e) { notify(e.message, 'error'); }
  }

  function openBilling(id) {
    selectedBilling = (report?.entries || sessions).find(s => s.id === id);
    if (!selectedBilling) return;
    const s = selectedBilling;
    byId('billingSummary').textContent = `${s.customer_name || (isEn() ? 'Unassigned' : 'Senza anagrafica')} · ID ${s.device_id} · ${C.duration(C.measuredSeconds(s))}`;
    byId('billMinutes').value = s.billable_minutes || 0;
    byId('billRate').value = ((s.hourly_rate_cents || 0) / 100).toFixed(2);
    byId('billNote').value = s.billing_note || s.note || '';
    openModal('billingModal');
  }

  async function saveBilling(e) {
    e.preventDefault(); if (!selectedBilling) return;
    try {
      await api('/sessions/' + encodeURIComponent(selectedBilling.id) + '/billing', 'PUT', { billable_minutes: Number(byId('billMinutes').value), hourly_rate_cents: Math.round(Number(byId('billRate').value) * 100), note: byId('billNote').value.trim() });
      closeModal('billingModal');
      notify(isEn() ? 'Billing draft saved.' : 'Bozza addebito salvata.');
      await loadReport();
    } catch (error) { notify(error.message, 'error'); }
  }

  function openDevice(id) {
    const d = devices.find(row => row.id === id); if (!d) return;
    byId('deviceEditId').value = id; byId('deviceAlias').value = d.alias || ''; byId('deviceNotes').value = d.notes || '';
    openModal('deviceEditModal');
  }

  async function saveDevice(e) {
    e.preventDefault();
    try {
      await api('/devices/' + encodeURIComponent(byId('deviceEditId').value), 'PATCH', { alias: byId('deviceAlias').value.trim(), notes: byId('deviceNotes').value.trim() });
      closeModal('deviceEditModal');
      notify(isEn() ? 'Workstation updated.' : 'Postazione aggiornata.');
      await refreshRemote();
    } catch (error) { notify(error.message, 'error'); }
  }

  function encodeBase64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }

  function optionKeys() {
    if (enrollmentRequired()) return ['account'];
    const admin = C.isAdmin(user);
    const assistant = window.__smartassistWA === true && typeof window.chrome?.webview?.postMessage === 'function';
    const keys = ['general'];
    if (admin || assistant) keys.push('whatsapp');
    keys.push('account');
    if (admin) keys.push('shop', 'checkout', 'users', 'archive', 'audit');
    return keys;
  }

  function syncOptionsMenu() {
    if (window.__smartassistOptions === true) {
      window.chrome?.webview?.postMessage('smartassist-options:' + optionKeys().join(','));
    }
  }

  function openOptionsTab(tab) {
    const allowed = optionKeys();
    securityTab = allowed.includes(tab) ? tab : allowed[0];
    if (view === 'security') activateSecurityTab(securityTab);
    else switchView('security');
  }

  function activateSecurityTab(tab) {
    const allowed = optionKeys();
    securityTab = allowed.includes(tab) ? tab : allowed[0];
    if (securityTab !== 'whatsapp' && byId('waSettings')) byId('waSettings').open = false;
    BirdeskAuth.maskFields(byId('securityView'));
    document.querySelectorAll('[data-opt-tab]').forEach(btn => {
      const active = btn.dataset.optTab === securityTab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
      btn.tabIndex = active ? 0 : -1;
    });
    document.querySelectorAll('[data-opt-pane]').forEach(pane => {
      pane.hidden = pane.dataset.optPane !== securityTab;
    });
    window.BirdeskBackups?.show(view, securityTab);
    if (securityTab === 'whatsapp' && byId('waSettings') && !C.isAdmin(user)) byId('waSettings').open = true;
    if (securityTab === 'checkout' && byId('handoverSettings')) byId('handoverSettings').open = true;
    if (securityTab === 'audit') loadAuditEvents();
    // Load these once per visit to Options. Keep edits when switching tabs.
    const pane = document.querySelector('[data-opt-pane="' + securityTab + '"]');
    if (!pane || pane.dataset.loaded) return;
    if (securityTab === 'users') loadUsers();
    if (securityTab === 'archive') {
      loadStorePanel();
      loadTechnicianDownloads();
    }
    pane.dataset.loaded = '1';
  }

  function bindOptionsNavigation() {
    const buttons = [...document.querySelectorAll('[data-opt-tab]')];
    buttons.forEach((btn, index) => {
      const key = btn.dataset.optTab;
      const pane = document.querySelector('[data-opt-pane="' + key + '"]');
      pane.id = 'options-' + key;
      pane.setAttribute('role','tabpanel');
      pane.setAttribute('aria-labelledby',btn.id);
      btn.setAttribute('aria-controls',pane.id);
      btn.addEventListener('click', () => activateSecurityTab(key));
      btn.addEventListener('keydown', event => {
        const to = { ArrowUp:index - 1, ArrowDown:index + 1, ArrowLeft:index - 1,
          ArrowRight:index + 1, Home:0, End:buttons.length - 1 }[event.key];
        if (!Number.isInteger(to) || event.altKey || event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        const next = buttons[(to + buttons.length) % buttons.length];
        next.focus();
        activateSecurityTab(next.dataset.optTab);
      });
    });
  }

  function bindWorkshopMode(en) {
    const input = byId('optMultiTechnician');
    if (!input) return;
    const epoch = generation;
    const current = () => epoch === generation && BirdeskAuth.authenticated;
    const status = byId('optTeamStatus');
    input.addEventListener('change', async () => {
      const desired = input.checked;
      input.disabled = true;
      status.textContent = en ? 'Saving…' : 'Salvataggio…';
      try {
        const response = await BirdeskAuth.fetch('/smartassist/api/workshop-options', {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ multi_technician: desired })
        }, { quiet: true });
        if (!response.ok || (await response.json()).multi_technician !== desired) throw new Error();
        if (!current()) return;
        input.defaultChecked = desired;
        status.textContent = en ? 'Saved' : 'Salvato';
      } catch {
        if (!current()) return;
        input.checked = !desired;
        status.textContent = en ? 'Change not confirmed' : 'Modifica non confermata';
      } finally {
        if (current()) {
          const refreshed = await loadMetadata();
          input.disabled = false;
          if (current() && refreshed) syncWorkshopMode();
        }
      }
    });
  }

  function syncWorkshopMode() {
    const input = byId('optMultiTechnician');
    if (input && !input.disabled && typeof meta.multi_technician === 'boolean' && input.checked !== meta.multi_technician) {
      input.checked = input.defaultChecked = meta.multi_technician;
      byId('optTeamStatus').textContent = '';
    }
  }

  // The API saves the entire shop record. Only submit edits from this form,
  // merging them with current server values for the other tab.
  function bindShopForms(en, stillCurrent) {
    const brand = SmartAssistShop.bind(meta.shop || {}, en);
    const forms = [byId('inlineShopForm'), byId('shopMessagesForm')].filter(Boolean);
    let saving = false;
    for (const form of forms) form.addEventListener('submit', singleSubmission(async () => {
      if (saving) return;
      const messages = form.id === 'shopMessagesForm';
      let edits;
      try { edits = messages ? {} : brand.changes(); }
      catch (error) { notify(error.message, 'error'); return; }
      const submitted = Array.from(form.querySelectorAll('input:not([type=file]),textarea'), field => [field, field.value]);
      const changes = messages ? {
        sms_text: byId('optShopSms').value.trim(),
        whatsapp_templates: window.PickupDesk?.readTemplates()
      } : {
        ...edits,
        name: byId('optShopName').value.trim(), tagline: byId('optShopTag').value.trim(),
        address: byId('optShopAddr').value.trim(), vat: byId('optShopVat').value.trim(),
        phone: byId('optShopPhone').value.trim(), email: byId('optShopEmail').value.trim()
      };
      saving = true;
      const buttons = forms.map(f => f.querySelector('[type=submit]'));
      buttons.forEach(b => b.disabled = true);
      try {
        const response = await BirdeskAuth.fetch('/smartassist/api/meta');
        const { shop } = await response.json();
        if (!stillCurrent()) return;
        if (!response.ok || !shop) throw new Error(en ? 'Shop details unavailable.' : 'Dati del laboratorio non disponibili.');
        const { name, tagline, address, vat, phone, email, sms_text, whatsapp_templates } = shop;
        const saved = await BirdeskAuth.fetch('/smartassist/api/meta', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, tagline, address, vat, phone, email, sms_text, whatsapp_templates, ...changes })
        });
        if (!stillCurrent()) return;
        if (!saved.ok) throw new Error(en ? 'Could not save shop details.' : 'Dati del laboratorio non salvati.');
        if (!messages) brand.saved(edits);
        for (const [field,value] of submitted) field.defaultValue = value;
        await loadMetadata();
        if (stillCurrent()) notify(messages ? (en ? 'Messages saved.' : 'Messaggi salvati.')
          : (en ? 'Shop details saved.' : 'Dati del laboratorio salvati.'));
      } catch (error) {
        if (stillCurrent()) notify(error.message, 'error');
      } finally {
        saving = false;
        buttons.forEach(b => b.disabled = false);
      }
    }));
  }

  async function loadAuditEvents() {
    const box = byId('auditEventsList');
    if (!box || !C.isAdmin(user)) return;
    const en = isEn();
    box.innerHTML = `<p class="field-help">${en ? 'Loading activity log…' : 'Caricamento registro attività…'}</p>`;
    try {
      const store = BirdeskAuth.capabilities?.vps_auth_required === false;
      const res = await authApi(store ? '/audit-events' : '/audit');
      const rows = Array.isArray(res) ? res : (res.items || []);
      const items = store ? rows : rows.map(ev => ({
        created: Number(ev.at) * 1000, actor: ev.actor, action: ev.event, target: ev.subject
      }));
      if (!items.length) {
        box.innerHTML = `<p class="field-help">${en ? 'No recorded events yet.' : 'Nessuna attività registrata.'}</p>`;
        return;
      }
      box.innerHTML = `<div class="table-responsive"><table><thead><tr><th>${en ? 'Timestamp' : 'Data / Ora'}</th><th>${en ? 'Actor' : 'Operatore'}</th><th>${en ? 'Action' : 'Azione'}</th><th>${en ? 'Target' : 'Dettaglio'}</th></tr></thead><tbody>${items.map(ev => `<tr><td class="mono">${esc(C.dateTime(ev.created))}</td><td><strong>${esc(ev.actor || '')}</strong></td><td><code>${esc(ev.action || '')}</code></td><td class="mono">${esc(ev.target || '')}</td></tr>`).join('')}</tbody></table></div>`;
    } catch (err) {
      box.innerHTML = `<p class="form-error">${esc(err.message)}</p>`;
    }
  }

  async function loadSecurity() {
    const version = ++securityVersion;
    const stillCurrent = () => version === securityVersion && BirdeskAuth.authenticated && view === 'security';
    const en = isEn();
    const admin = C.isAdmin(user);
    const mustMfa = enrollmentRequired();
    const isDesktop = Boolean(window.__BIRDESK_DESKTOP_APP__ || window.chrome?.webview);
    const curLang = window.BirdeskI18n?.get?.() || 'it';
    const curTheme = window.BirdeskTheme?.get?.() || 'dark';
    const curPageSize = window.BirdeskI18n?.getDefaultPageSize?.() || 25;
    const shop = (typeof meta !== 'undefined' && meta?.shop) ? meta.shop : {};
    const validTabs = optionKeys();
    if (!validTabs.includes(securityTab)) securityTab = validTabs[0];
    syncOptionsMenu();
    const titles = {
      general: en ? 'Workstation' : 'Postazione', whatsapp: 'WhatsApp',
      account: en ? 'Account and security' : 'Account e sicurezza',
      shop: en ? 'Workshop' : 'Laboratorio', checkout: en ? 'Checkout and invoices' : 'Cassa e fatture',
      users: en ? 'Users' : 'Utenti', archive: en ? 'Archive and service' : 'Archivio e servizio',
      audit: en ? 'Activity log' : 'Registro attività'
    };
    const navBtn = key => `<button type="button" class="options-nav-btn" data-opt-tab="${key}" id="option-${key}" role="tab"><strong>${esc(titles[key])}</strong></button>`;

    byId('securityView').innerHTML = `
      ${mustMfa ? `<section class="panel security-card" style="margin-bottom:18px" role="status"><h2>${en ? 'Two-factor setup required' : 'Attiva il secondo fattore'}</h2><p>${en ? 'Your account must complete authenticator enrollment before opening shop records. Use Enable 2FA below, save the recovery codes and sign in again.' : 'Per aprire i dati del negozio devi completare l’attivazione dell’autenticatore. Premi Attiva secondo fattore, salva i codici di recupero e accedi nuovamente.'}</p></section>` : ''}
      <div class="options-layout">
        <aside class="options-sidebar panel" role="tablist" aria-orientation="vertical" aria-label="${esc(tr('nav_options', 'Opzioni'))}">
          ${validTabs.map(navBtn).join('')}
        </aside>
        <div class="options-main">
          <div class="options-pane" data-opt-pane="general" ${securityTab !== 'general' ? 'hidden' : ''}>
            <section class="panel admin-users" style="margin-top:0">
              <div class="section-heading"><h2>${esc(tr('opt_pref_title', 'Preferenze'))}</h2></div>
              <div style="padding:12px 24px 24px">
                <div class="options-card-form">
                  <div class="form-group">
                    <label for="optLangSelect">${esc(tr('opt_lang_lbl', 'Lingua'))}</label>
                    <select id="optLangSelect">
                      <option value="it" ${curLang === 'it' ? 'selected' : ''}>Italiano (IT)</option>
                      <option value="en" ${curLang === 'en' ? 'selected' : ''}>English (EN)</option>
                    </select>
                  </div>
                  <div class="form-group">
                    <label for="optThemeSelect">${esc(tr('opt_theme_lbl', 'Tema grafico'))}</label>
                    <select id="optThemeSelect">
                      <option value="dark" ${curTheme === 'dark' ? 'selected' : ''}>${en ? 'Dark' : 'Scuro'}</option>
                      <option value="light" ${curTheme === 'light' ? 'selected' : ''}>${en ? 'Light' : 'Chiaro'}</option>
                    </select>
                  </div>
                  <div class="form-group">
                    <label for="optPageSizeSelect">${esc(tr('opt_pagesize_lbl', 'Interventi per pagina'))}</label>
                    <select id="optPageSizeSelect">
                      <option value="25" ${curPageSize === 25 ? 'selected' : ''}>${esc(tr('page_size_25', '25 per pagina'))}</option>
                      <option value="50" ${curPageSize === 50 ? 'selected' : ''}>${esc(tr('page_size_50', '50 per pagina'))}</option>
                      <option value="100" ${curPageSize === 100 ? 'selected' : ''}>${esc(tr('page_size_100', '100 per pagina'))}</option>
                    </select>
                  </div>
                </div>
                <div class="zoom-setting">
                  <label for="optZoom">${en ? 'Interface zoom' : 'Zoom interfaccia'}</label>
                  <div class="zoom-controls">
                    <span class="zoom-scale">
                      <span aria-hidden="true">A</span>
                      <input id="optZoom" type="range" min="80" max="150" step="5" value="100" aria-describedby="optZoomHint optZoomLimit">
                      <span aria-hidden="true">A</span>
                    </span>
                    <output id="optZoomValue" for="optZoom">100%</output>
                    <button id="optZoomReset" class="btn btn-secondary btn-sm" type="button">${en ? 'Reset to 100%' : 'Ripristina 100%'}</button>
                    <button id="optFullscreen" class="btn btn-secondary btn-sm" type="button" aria-keyshortcuts="F11" hidden></button>
                  </div>
                  <p class="field-help" id="optZoomHint">${en ? 'Zoom does not affect printing.' : 'Lo zoom non modifica la stampa.'}</p>
                  <p class="field-help" id="optZoomLimit" hidden>${en ? 'Widen the window to restore your saved zoom level.' : 'Allarga la finestra per tornare allo zoom salvato.'}</p>
                </div>
                <div class="print-preference">
                  ${window.SmartAssistPrint.options(en)}
                </div>
                <div class="print-preference">
                  <label><input id="optPrintCredentials" type="checkbox" aria-describedby="optPrintHelp" ${hidePrintedCredentials() ? '' : 'checked'}>
                    ${en ? 'Print device PINs and passwords' : 'Stampa PIN e password del dispositivo'}</label>
                  <p class="field-help" id="optPrintHelp">${en ? 'The unlock field is for the workshop. The fault description appears on both copies.' : 'Campo di sblocco sulla copia laboratorio. Il difetto compare su entrambe le copie.'}</p>
                </div>
                ${hasUpdater() && !mustMfa ? `<div class="update-check">
                  <p class="field-help"><strong id="desktopVersion"></strong>${en ? 'Automatic check at startup.' : 'Controllo automatico all’avvio.'}</p>
                  <button type="button" class="btn btn-secondary btn-sm" aria-controls="desktopUpdate" id="checkDesktopUpdate">${en ? 'Check for updates' : 'Verifica aggiornamenti'}</button>
                </div>` : ''}
              </div>
            </section>
          </div>
          ${validTabs.includes('whatsapp') ? `
          <div class="options-pane" data-opt-pane="whatsapp" hidden>
            ${window.PickupDesk?.options(en) || ''}
            ${admin ? `
            <section class="panel admin-users">
              <div class="section-heading"><h2>${en ? 'Shop messages' : 'Messaggi del laboratorio'}</h2></div>
              <form id="shopMessagesForm" style="padding:12px 24px 24px">
                <div class="options-card-form">
                  <div class="form-group full-width">
                    <label for="optShopSms">${en ? 'First pickup notice' : 'Primo avviso di ritiro'}</label>
                    <textarea id="optShopSms" rows="3" aria-describedby="optSmsTokens" placeholder="${en ? 'Automatic' : 'Automatico'}">${esc(normalizeWhatsAppTemplate(shop.sms_text))}</textarea>
                    <span class="field-help" id="optSmsTokens">[NOME] [ID_RPR_NO] [MODEL] [DUE] [SHOP] [PHONE] [EMAIL] [WEBSITE] [SUPPORT] [TERMS]</span>
                  </div>
                  ${window.PickupDesk?.templates(shop)||''}
                </div>
                <button type="submit" class="btn btn-primary" id="saveShopMessagesBtn">${en ? 'Save messages' : 'Salva messaggi'}</button>
              </form>
            </section>` : ''}
          </div>` : ''}
          ${admin && !mustMfa ? `
          <div class="options-pane" data-opt-pane="shop" hidden>
            ${typeof meta?.multi_technician === 'boolean' ? `
            <section class="panel workshop-mode">
              <div>
                <label for="optMultiTechnician">${en ? 'Multiple technicians' : 'Gestione multi-tecnico'}</label>
                <p class="field-help" id="optTeamHelp">${en ? 'Assign repairs and show “Mine” on all workstations.' : 'Attiva le assegnazioni e il filtro «Le mie» su tutte le postazioni.'}</p>
              </div>
              <span id="optTeamStatus" role="status"></span>
              <label class="workshop-switch">
                <input type="checkbox" role="switch" id="optMultiTechnician" aria-describedby="optTeamHelp" ${meta.multi_technician ? 'checked' : ''}>
                <span aria-hidden="true"></span>
              </label>
            </section>` : ''}
            <section class="panel admin-users">
              <div class="section-heading"><h2>${en ? 'Shop details' : 'Dati del laboratorio'}</h2></div>
              <form id="inlineShopForm" style="padding:12px 24px 24px">
                <div class="options-card-form">
                  <div class="form-group"><label for="optShopName">${en ? 'Shop / Business Name *' : 'Nome o ragione sociale *'}</label><input id="optShopName" value="${esc(shop.name || '')}" required maxlength="160"></div>
                  <div class="form-group"><label for="optShopTag">${en ? 'Subtitle / Activity' : 'Sottotitolo / Attività'}</label><input id="optShopTag" value="${esc(shop.tagline || '')}" maxlength="160"></div>
                  <div class="form-group"><label for="optShopPhone">${en ? 'Phone / WhatsApp' : 'Telefono / WhatsApp'}</label><input id="optShopPhone" value="${esc(shop.phone || '')}" maxlength="80"></div>
                  <div class="form-group"><label for="optShopEmail">${en ? 'Shop Email' : 'Email laboratorio'}</label><input id="optShopEmail" type="email" value="${esc(shop.email || '')}" maxlength="200"></div>
                  <div class="form-group"><label for="optShopVat">${en ? 'VAT / Tax ID' : 'Partita IVA / Codice fiscale'}</label><input id="optShopVat" value="${esc(shop.vat || '')}" maxlength="80"></div>
                  <div class="form-group"><label for="optShopAddr">${en ? 'Full Address' : 'Indirizzo'}</label><input id="optShopAddr" value="${esc(shop.address || '')}" maxlength="240"></div>
                </div>
                ${SmartAssistShop.fields(en)}
                <div style="margin-top:14px"><button type="submit" class="btn btn-primary" id="saveInlineShopBtn">${en ? 'Save shop details' : 'Salva dati laboratorio'}</button></div>
              </form>
            </section>
            <details id="repairPrices" class="panel admin-users">
              <summary>${en ? 'Repair price list' : 'Listino interventi'}</summary>
            </details>
          </div>
          <div class="options-pane" data-opt-pane="checkout" hidden>
            ${BirdeskCheckout.settings()}
          </div>` : ''}
          <div class="options-pane" data-opt-pane="users" ${securityTab !== 'users' ? 'hidden' : ''}>
            <section id="adminUsers" class="panel admin-users" style="margin-top:0" hidden></section>
          </div>
          <div class="options-pane" data-opt-pane="account" ${securityTab !== 'account' ? 'hidden' : ''}>
            <div class="security-grid">
              <section class="panel security-card"><div class="security-icon">${icon('shield', 28)}</div><h2>${en ? 'Two-Factor Authentication (2FA)' : 'Accesso protetto (2FA)'}</h2><p id="mfaStatus">${en ? 'Checking 2FA status…' : 'Verifica del secondo fattore…'}</p><div id="mfaControls"></div></section>
              <section class="panel security-card"><div class="security-icon">${icon('people', 28)}</div><h2>${esc(user?.name || (en ? 'Your account' : 'Il tuo account'))}</h2><p>${admin ? (en ? 'Administrator · full control of shop archive, customers, options and staff.' : 'Amministratore · gestione completa del negozio, anagrafiche, archivi e operatori.') : (en ? 'Technician · repair tickets, customers and remote sessions.' : 'Tecnico · interventi, anagrafiche e sessioni remote.')}</p>${admin && !mustMfa ? `<button class="btn btn-secondary" id="shopSettingsButton">${en ? 'Edit shop details' : 'Modifica dati del negozio'}</button>` : ''}${isDesktop && location.protocol !== 'https:' ? '' : `<a class="text-button" href="/smartassist/track.html" target="_blank" rel="noopener">${en ? 'Open customer tracking portal ↗' : 'Apri tracciamento clienti ↗'}</a>`}</section>
            </div>
            <div id="securityResult" class="panel recovery-panel" hidden></div>
            <section class="panel security-card account-password"><h2>${en ? 'Change your password' : 'Cambia la tua password'}</h2><p>${en ? 'Use at least 10 characters (maximum 72 UTF-8 bytes). Changing the password signs your account out on every device.' : 'Usa almeno 10 caratteri (massimo 72 byte UTF-8). Il cambio password disconnette il tuo account da tutti i dispositivi.'}</p><form id="changePasswordForm"><div class="form-grid"><div class="form-group"><label for="currentPassword">${en ? 'Current password' : 'Password attuale'}</label><input id="currentPassword" type="password" autocomplete="current-password" required></div><div class="form-group"><label for="newPassword">${en ? 'New password' : 'Nuova password'}</label><input id="newPassword" type="password" autocomplete="new-password" minlength="10" maxlength="72" required></div><div class="form-group"><label for="confirmPassword">${en ? 'Confirm new password' : 'Conferma nuova password'}</label><input id="confirmPassword" type="password" autocomplete="new-password" minlength="10" maxlength="72" required></div></div><p id="changePasswordError" class="form-error" role="alert"></p><button class="btn btn-primary" type="submit">${en ? 'Change password and sign out' : 'Cambia password ed esci'}</button></form></section>
          </div>
          <div class="options-pane" data-opt-pane="archive" ${securityTab !== 'archive' ? 'hidden' : ''}>
            ${isShop() && admin && !mustMfa ? '<section id="backupPanel" class="panel" hidden></section>' : ''}
            ${isDesktop && admin ? `
            <section class="panel admin-users" style="margin-top:0;margin-bottom:22px">
              <div class="section-heading"><div><h2>${en ? 'Windows service' : 'Servizio Windows'}</h2><p>${en ? 'Local SmartAssist archive.' : 'Archivio locale di SmartAssist.'}</p></div><div class="table-actions"><button type="button" class="btn btn-secondary" id="desktopSvcDialogBtn">${en ? 'Service window' : 'Stato e gestione servizio'}</button><button type="button" class="btn btn-primary" id="desktopSvcRestartBtn">${en ? 'Restart service' : 'Riavvia servizio'}</button></div></div>
            </section>` : ''}
            <section id="storeArchivePanel" class="panel admin-users" style="margin-top:0" hidden></section>
            <section id="nativeDownloads" class="panel admin-users"></section>
          </div>
          <div class="options-pane" data-opt-pane="audit" ${securityTab !== 'audit' ? 'hidden' : ''}>
            <section class="panel admin-users" style="margin-top:0">
              <div class="section-heading"><div><h2>${en ? 'Security & Store Activity Log' : 'Registro Attività e Sicurezza'}</h2><p>${en ? 'Latest sign-ins, user changes, archive exports and configuration updates.' : 'Ultimi accessi, modifiche account, backup esportati ed eventi di sicurezza.'}</p></div><button type="button" class="btn btn-secondary btn-sm" id="refreshAuditBtn">${en ? '↻ Refresh' : '↻ Aggiorna'}</button></div>
              <div id="auditEventsList" style="padding:12px 24px 24px"></div>
            </section>
          </div>
        </div>
      </div>`;

    if (byId('backupPanel')) window.BirdeskBackups?.mount();
    if (byId('repairPrices')) window.RepairFlow.bindPrices(byId('repairPrices'));
    bindOptionsNavigation();
    bindWorkshopMode(en);
    bindShopForms(en, stillCurrent);
    byId('refreshAuditBtn')?.addEventListener('click', loadAuditEvents);
    byId('checkDesktopUpdate')?.addEventListener('click', () => sendUpdate('check'));
    renderUpdate();
    byId('desktopSvcDialogBtn')?.addEventListener('click', () => {
      try { window.chrome?.webview?.postMessage(JSON.stringify({ type: 'service', action: 'dialog' })); } catch {}
    });
    byId('desktopSvcRestartBtn')?.addEventListener('click', () => {
      if (!confirm(en ? 'Restart SmartAssist? All workstations will briefly lose their connection. Save your changes first.' : 'Riavviare SmartAssist? Tutte le postazioni perderanno temporaneamente la connessione. Salva prima le modifiche.')) return;
      try { window.chrome.webview.postMessage(JSON.stringify({ type: 'service', action: 'restart' })); }
      catch { notify(en ? 'Could not send the restart request.' : 'Impossibile inviare il comando di riavvio.', 'error'); }
    });
    BirdeskCheckout.bindSettings(stillCurrent, singleSubmission);

    window.BirdeskZoom?.sync();
    syncFullscreen();
    window.SmartAssistPrint.bindOptions(stillCurrent);
    window.PickupDesk?.bindOptions(stillCurrent);
    activateSecurityTab(securityTab);
    byId('optPrintCredentials')?.addEventListener('change', ev => {
      if (setHidePrintedCredentials(!ev.target.checked)) {
        notify(tr('opt_saved', 'Preferenze salvate.'));
      } else {
        ev.target.checked = !hidePrintedCredentials();
        notify(en ? 'Could not save your printing preference.' : 'Impossibile salvare la preferenza di stampa.', 'error');
      }
    });
    byId('optLangSelect')?.addEventListener('change', (ev) => {
      window.BirdeskI18n?.set?.(ev.target.value, true);
      notify(tr('opt_saved', 'Preferenze salvate.'));
    });
    byId('optThemeSelect')?.addEventListener('change', (ev) => {
      window.BirdeskTheme?.set?.(ev.target.value);
      notify(tr('opt_saved', 'Preferenze salvate.'));
    });
    byId('optPageSizeSelect')?.addEventListener('change', (ev) => {
      const sz = window.BirdeskI18n?.setDefaultPageSize?.(ev.target.value) || Number(ev.target.value) || 25;
      if (byId('pageSizeSelect')) {
        byId('pageSizeSelect').value = String(sz);
        byId('pageSizeSelect').dispatchEvent(new Event('change'));
      }
      notify(tr('opt_saved', 'Preferenze salvate.'));
    });
    byId('shopSettingsButton')?.addEventListener('click', () => openOptionsTab('shop'));
    for (const id of ['currentPassword', 'newPassword', 'confirmPassword']) BirdeskAuth.bindPasswordToggle(id + 'Toggle', id);
    byId('changePasswordForm').addEventListener('submit', changePassword);

    try {
      const status = await authApi('/mfa/status');
      if (!stillCurrent()) return;
      byId('mfaStatus').textContent = status.enabled
        ? (en ? `TOTP 2FA enabled · ${Number(status.recovery_codes_remaining) || 0} recovery codes remaining.` : `Autenticazione a due fattori attiva · ${Number(status.recovery_codes_remaining) || 0} codici di recupero disponibili.`)
        : (en ? 'Add two-factor authentication to protect your account even if your password is exposed.' : 'Aggiungi un secondo fattore per proteggere l’account anche se la password viene conosciuta.');
      byId('mfaControls').innerHTML = status.enabled
        ? `<form id="disableMfaForm"><label for="disableMfaCode">${en ? 'Authenticator or recovery code' : 'Codice dell’autenticatore o recupero'}</label><input id="disableMfaCode" autocomplete="one-time-code" required><div class="inbox-controls"><button class="btn btn-secondary" type="submit">${en ? 'Disable 2FA' : 'Disattiva secondo fattore'}</button><button class="btn btn-primary" type="button" id="regenerateRecovery">${en ? 'Regenerate recovery codes' : 'Rigenera codici di recupero'}</button></div></form>`
        : `<button class="btn btn-primary" id="enrollMfa">${en ? 'Enable 2FA' : 'Attiva secondo fattore'}</button>`;
      byId('enrollMfa')?.addEventListener('click', enrollMfa);
      byId('disableMfaForm')?.addEventListener('submit', singleSubmission(disableMfa));
      byId('regenerateRecovery')?.addEventListener('click', regenerateRecovery);
    } catch (e) { if (stillCurrent() && byId('mfaStatus')) byId('mfaStatus').textContent = e.message; }

  }

  function requireMfa() {
    window.BirdeskBackups?.suspend();
    clearInterval(poller); poller = null;
    document.querySelectorAll('[data-view], [data-bind-click="0"]').forEach(button => { button.disabled = true; });
    switchView('security');
  }

  async function changePassword(event) {
    event.preventDefault();
    const form = byId('changePasswordForm'), error = byId('changePasswordError');
    const password = byId('newPassword').value;
    error.textContent = '';
    if (!C.validPassword(password)) { error.textContent = isEn() ? 'Use at least 10 characters and at most 72 UTF-8 bytes.' : 'Usa almeno 10 caratteri e al massimo 72 byte UTF-8.'; return; }
    if (password !== byId('confirmPassword').value) { error.textContent = tr('setup_pw_mismatch', 'Le due password non coincidono.'); return; }
    const finish = C.beginSubmission(form); if (!finish) return;
    try {
      await authApi('/auth/password', 'POST', { current_password: byId('currentPassword').value, new_password: password });
      form.reset();
      BirdeskAuth.showLogin(isEn() ? 'Password changed. Sign in again on each device.' : 'Password aggiornata. Accedi nuovamente su ciascun dispositivo.');
    } catch (err) { if (BirdeskAuth.authenticated) error.textContent = err.message; }
    finally { finish(); }
  }

  async function loadStorePanel() {
    const panel = byId('storeArchivePanel'); if (!panel) return;
    if (BirdeskAuth.capabilities?.vps_auth_required !== false) { panel.hidden = true; return; }
    const en = isEn();
    try {
      const info = await authApi('/store/info');
      const isStandalone = info.mode !== 'network';
      const adminBlock = C.isAdmin(user) ? `
        <div class="security-grid" style="margin-top:16px">
          <div class="panel security-card">
            <h3>${en ? 'Export Encrypted Archive (.bsa)' : 'Esporta Archivio Cifrato (.bsa)'}</h3>
            <p class="field-help">${en ? 'Bundles repairs, customers, encrypted PINs and local users for moving to another PC, Linux server or NAS.' : 'Impacchetta schede, clienti, PIN cifrati e utenti per trasferirli su un altro PC o server Linux/NAS.'}</p>
            <form id="storeExportForm">
              <div class="form-group"><label for="exportPassphrase">${en ? 'Encryption passphrase (min 8 chars)' : 'Passphrase di cifratura (min 8 caratteri)'}</label><input id="exportPassphrase" type="password" minlength="8" required autocomplete="new-password"></div>
              <button class="btn btn-primary" type="submit" id="exportArchiveBtn" style="margin-top:10px">${en ? 'Download archive (.bsa)' : 'Scarica archivio (.bsa)'}</button>
            </form>
          </div>
          <div class="panel security-card">
            <h3>${en ? 'Import / Restore Archive (.bsa)' : 'Importa / Ripristina Archivio (.bsa)'}</h3>
            <p class="field-help">${en ? 'Replaces current customers and repairs with the archive contents. A recovery snapshot is created before replacement. Web import limit: 90 MiB.' : 'Sostituisce clienti e riparazioni attuali con il contenuto dell’archivio. Prima viene creata una copia di recupero. Limite importazione web: 90 MiB.'}</p>
            <form id="storeImportForm">
              <div class="form-group"><label for="importArchiveFile">${en ? 'Archive file (.bsa)' : 'File archivio (.bsa)'}</label><input id="importArchiveFile" type="file" accept=".bsa,application/octet-stream" required></div>
              <div class="form-group" style="margin-top:8px"><label for="importPassphrase">${en ? 'Archive passphrase' : 'Passphrase dell’archivio'}</label><input id="importPassphrase" type="password" minlength="8" required autocomplete="off"></div>
              <label class="check-label" style="margin-top:10px"><input type="checkbox" id="importReplaceUsers">${en ? 'Replace local operator accounts as well' : 'Sostituisci anche gli utenti operatori locali'}</label>
              <button class="btn btn-secondary" type="submit" id="importArchiveBtn" style="margin-top:10px">${en ? 'Import archive' : 'Importa archivio'}</button>
            </form>
          </div>
        </div>
        <div class="security-grid" style="margin-top:16px">
          <div class="panel security-card">
            <h3>${en ? 'Shop Installation Mode (Standalone / LAN Server)' : 'Modalità installazione negozio (Standalone / Rete LAN)'}</h3>
            <p class="field-help">${en ? 'Use Standalone for single PC (127.0.0.1 only) or LAN Network Server to serve multiple Windows, Linux and macOS desks.' : 'Usa Standalone per singola postazione (solo 127.0.0.1) oppure Server di Rete LAN per condividere il database tra più postazioni.'}</p>
            <form id="storeModeForm" style="margin-top:12px">
              <div class="form-group" style="width:100%"><label for="storeModeSelect">${en ? 'Mode' : 'Modalità'}</label><select id="storeModeSelect"><option value="standalone" ${isStandalone ? 'selected' : ''}>${en ? 'Standalone · Single workstation (127.0.0.1)' : 'Standalone · Postazione singola (127.0.0.1)'}</option><option value="network" ${!isStandalone ? 'selected' : ''}>${en ? 'LAN Server · Multi-desk network (0.0.0.0)' : 'Server di Rete · Multi-postazione LAN (0.0.0.0)'}</option></select></div>
              <div class="form-group" style="width:100%"><label for="storePublicUrl">${en ? 'Reachable URL' : 'Indirizzo raggiungibile in rete'}</label><input id="storePublicUrl" value="${esc(info.public_url || '')}" placeholder="http://192.168.1.50:8095"></div>
              <button class="btn btn-primary" type="submit" id="saveModeBtn">${en ? 'Save mode in store.env' : 'Salva modalità in store.env'}</button>
            </form>
          </div>
          <div class="panel security-card">
            <h3>${esc(tr('opt_srv_title', 'Opzioni Sicurezza & Relay VPS'))}</h3>
            <p class="field-help">${esc(tr('opt_srv_desc', 'Controlla l’obbligo del secondo fattore (2FA) e gli endpoint opzionali del VPS Relay P2P.'))}</p>
            <form id="storeOptionsForm" style="margin-top:12px">
              <label class="check-label"><input type="checkbox" id="optRequireMfa" ${info.require_mfa ? 'checked' : ''}>${esc(tr('opt_require_mfa', 'Richiedi 2FA TOTP obbligatoria al login operatori'))}</label>
              <div class="form-group" style="width:100%"><label for="optVpsRelayServer">${esc(tr('opt_vps_relay', 'Server VPS Relay P2P (opzionale)'))}</label><input id="optVpsRelayServer" value="${esc(info.vps_relay_server || '')}" placeholder="relay.example.org:21116" autocomplete="off"></div>
              <div class="form-group" style="width:100%"><label for="optVpsPublicKey">${esc(tr('opt_vps_key', 'Chiave pubblica VPS Relay (opzionale)'))}</label><input id="optVpsPublicKey" value="${esc(info.vps_public_key || '')}" placeholder="id_ed25519..." autocomplete="off"></div>
              <button class="btn btn-primary" type="submit" id="saveStoreOptionsBtn">${esc(tr('opt_srv_save', 'Salva opzioni server'))}</button>
            </form>
          </div>
        </div>` : '';

      panel.hidden = false;
      panel.innerHTML = `<div class="section-heading"><div><h2>${en ? 'Shop Archive & Store Mode' : 'Archivio Negozio & Modalità'} (${esc(isStandalone ? 'Standalone' : (en ? 'LAN Server' : 'Rete LAN'))})</h2><p>${en ? 'Listen:' : 'Ascolto:'} <strong class="mono">${esc(info.http_bind)}</strong> · URL: <strong class="mono">${esc(info.public_url)}</strong> · ${Number(info.stats?.customers || 0)} ${en ? 'customers' : 'clienti'} · ${Number(info.stats?.repairs || 0)} ${en ? 'repairs' : 'schede'} · ${Number(info.stats?.users || 0)} ${en ? 'operators' : 'operatori'}${info.data_dir ? ` · ${en ? 'Folder' : 'Cartella'}: <span class="mono">${esc(info.data_dir)}</span>` : ''}</p></div></div>${adminBlock}`;

      for (const id of ['exportPassphrase', 'importPassphrase']) BirdeskAuth.bindPasswordToggle(id + 'Toggle', id);
      byId('storeExportForm')?.addEventListener('submit', singleSubmission(exportStoreArchive));
      byId('storeImportForm')?.addEventListener('submit', singleSubmission(importStoreArchive));
      byId('storeModeSelect')?.addEventListener('change', () => {
        if (byId('storeModeSelect').value === 'standalone') byId('storePublicUrl').value = 'http://127.0.0.1:8095';
        else if (byId('storePublicUrl').value === 'http://127.0.0.1:8095') byId('storePublicUrl').value = `http://${location.hostname || 'localhost'}:8095`;
      });
      byId('storeModeForm')?.addEventListener('submit', singleSubmission(saveStoreMode));
      byId('storeOptionsForm')?.addEventListener('submit', singleSubmission(saveStoreOptions));
    } catch { panel.hidden = true; }
  }

  async function saveStoreOptions(e) {
    e.preventDefault();
    const btn = byId('saveStoreOptionsBtn');
    btn.disabled = true;
    try {
      await authApi('/store/options', 'POST', {
        require_mfa: Boolean(byId('optRequireMfa').checked),
        vps_relay_server: byId('optVpsRelayServer').value.trim(),
        vps_public_key: byId('optVpsPublicKey').value.trim()
      });
      notify(tr('opt_srv_saved', 'Opzioni di sicurezza e relay salvate in store.env.'));
      await loadStorePanel();
    } catch (err) { notify(err.message, 'error'); }
    finally { btn.disabled = false; }
  }

  async function exportStoreArchive(e) {
    e.preventDefault(); const btn = byId('exportArchiveBtn'); btn.disabled = true;
    try {
      const passphrase = byId('exportPassphrase').value;
      const response = await BirdeskAuth.fetch('/birdesk/v1/store/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ passphrase }) });
      const blob = await response.blob();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `birdesk-archivio-${new Date().toISOString().slice(0, 10)}.bsa`;
      link.hidden = true; document.body.append(link); link.click();
      setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 1500);
      byId('exportPassphrase').value = '';
      notify(isEn() ? 'Encrypted archive (.bsa) exported successfully.' : 'Archivio cifrato (.bsa) esportato correttamente.');
    } catch (err) { notify(err.message, 'error'); }
    finally { btn.disabled = false; }
  }

  async function importStoreArchive(e) {
    e.preventDefault(); const btn = byId('importArchiveBtn');
    const file = byId('importArchiveFile').files?.[0];
    if (!file) { notify(isEn() ? 'Select a .bsa archive file first.' : 'Seleziona prima un file .bsa da ripristinare.', 'error'); return; }
    if (file.size > 90 * 1024 * 1024) { notify(isEn() ? 'Archive exceeds the 90 MiB web import limit. Use a local restore for larger archives.' : 'L’archivio supera il limite web di 90 MiB. Per archivi più grandi usa un ripristino locale.', 'error'); return; }
    const replacingUsers = Boolean(byId('importReplaceUsers').checked);
    if (!confirm((isEn() ? `Restore ${file.name}? This replaces the current customers and repairs.` : `Ripristinare ${file.name}? Clienti e riparazioni attuali verranno sostituiti.`) + (replacingUsers ? (isEn() ? ' Local operator accounts will also be replaced.' : ' Verranno sostituiti anche gli account operatori locali.') : ''))) return;
    btn.disabled = true;
    try {
      const passphrase = byId('importPassphrase').value;
      const replace_users = Boolean(byId('importReplaceUsers').checked);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const result = await authApi('/store/import-archive', 'POST', { passphrase, replace_users, archive_base64: encodeBase64(bytes) });
      byId('importPassphrase').value = '';
      notify(isEn()
        ? `Archive imported (${result.customers_count} customers, ${result.repairs_count} tickets, ${result.rekeyed_pins} re-keyed PINs).`
        : `Archivio importato (${result.customers_count} clienti, ${result.repairs_count} schede, ${result.rekeyed_pins} PIN ri-cifrati).`);
      if (result.reauthenticate) {
        const recoveryNote = result.recovery_codes_reset ? (isEn() ? ' Old recovery codes were invalidated: use your authenticator, then generate new recovery codes from Account.' : ' I vecchi codici di recupero sono stati invalidati: usa l’autenticatore, poi rigenera i codici da Account.') : '';
        BirdeskAuth.showLogin((isEn() ? 'Users replaced: please sign in with the imported account.' : 'Utenti importati: accedi con il nuovo account.') + recoveryNote);
        return;
      }
      await Promise.all([loadMetadata(), loadStats(), loadRepairs(), loadStorePanel()]);
      window.BirdeskBackups?.refresh();
    } catch (err) { notify(err.message, 'error'); }
    finally { btn.disabled = false; }
  }

  async function saveStoreMode(e) {
    e.preventDefault(); const btn = byId('saveModeBtn'); btn.disabled = true;
    try {
      const mode = byId('storeModeSelect').value;
      const public_url = byId('storePublicUrl').value.trim();
      const res = await authApi('/store/mode', 'POST', { mode, public_url });
      notify(isEn()
        ? `Mode "${res.mode}" saved (bind ${res.http_bind}). Restart smartassist-store to apply the network listener.`
        : `Modalità "${res.mode}" salvata (bind ${res.http_bind}). Riavvia il servizio smartassist-store per applicare il binding di rete.`);
      await loadStorePanel();
    } catch (err) { notify(err.message, 'error'); }
    finally { btn.disabled = false; }
  }

  async function loadTechnicianDownloads() {
    const box = byId('nativeDownloads'); if (!box) return;
    if (BirdeskAuth.capabilities?.vps_auth_required === false) { box.hidden = true; return; }
    const en = isEn();
    try {
      const response = await authApi('/releases/all');
      const list = (Array.isArray(response) ? response : response.items || []).filter(r => r.edition === 'technician');
      box.innerHTML = `<div class="section-heading"><div><h2>${en ? 'birdesk Technician Client' : 'Client tecnico birdesk'}</h2><p>${en ? 'Install the desktop client on your workstation to launch remote sessions.' : 'Installa l’app completa sulla tua postazione per aprire le connessioni remote.'}</p></div></div>${list.length ? `<div class="technician-releases">${list.map(r => `<div class="technician-release"><div><strong>${esc(r.platform)} · ${esc(r.architecture)}</strong><span class="subline">${en ? 'Version' : 'Versione'} ${esc(r.version)} · ${esc(C.dateTime(r.published_at))}</span></div><a class="btn btn-secondary btn-sm" href="/birdesk/v1/downloads/${encodeURIComponent(r.id)}" download>${en ? 'Download client' : 'Scarica client tecnico'}</a></div>`).join('')}</div>` : `<p class="field-help">${en ? 'No signed technician release published yet.' : 'Non è ancora stata pubblicata una versione compilata e firmata del client tecnico.'}</p>`}`;
    } catch (e) { box.innerHTML = `<div class="section-heading"><h2>${en ? 'birdesk Technician Client' : 'Client tecnico birdesk'}</h2></div><p class="field-help">${esc(e.message)}</p>`; }
  }

  async function enrollMfa() {
    const en = isEn();
    try {
      const result = await authApi('/mfa/enroll/start', 'POST', {});
      const box = byId('securityResult'); box.hidden = false;
      box.innerHTML = `<h2>${en ? 'Link authenticator app' : 'Collega l’app di autenticazione'}</h2><p>${en ? `Add a TOTP account using this manual key within ${Math.floor((result.expires_in || 600) / 60)} minutes.` : `Aggiungi un account TOTP usando questa chiave manuale. Completa la configurazione entro ${Math.floor((result.expires_in || 600) / 60)} minuti.`}</p><code class="secret-code">${esc(result.secret)}</code><p class="field-help">${en ? 'Store this key inside your authenticator app only.' : 'Conserva la chiave solo nella tua app di autenticazione.'}</p><form id="confirmMfaForm"><label for="confirmMfaCode">${en ? '6-digit code from app' : 'Codice a sei cifre generato dall’app'}</label><input id="confirmMfaCode" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required><button class="btn btn-primary" type="submit">${en ? 'Verify & activate' : 'Verifica e attiva'}</button></form>`;
      byId('confirmMfaForm').addEventListener('submit', confirmMfa); byId('confirmMfaCode').focus();
    } catch (e) { notify(e.message, 'error'); }
  }

  async function confirmMfa(e) {
    e.preventDefault(); const en = isEn();
    const finish = C.beginSubmission(byId('confirmMfaForm')); if (!finish) return;
    try {
      const result = await authApi('/mfa/enroll/confirm', 'POST', { code: byId('confirmMfaCode').value.trim() });
      recoveryMustAcknowledge = true;
      window.BirdeskBackups?.suspend();
      byId('securityResult').innerHTML = `<h2>${en ? 'Two-factor enabled' : 'Secondo fattore attivato'}</h2><p>${en ? 'Save these one-time recovery codes in a secure place.' : 'Salva questi codici di recupero in un luogo protetto. Ogni codice si può usare una sola volta.'}</p><div class="recovery-codes">${(result.recovery_codes || []).map(c => `<code>${esc(c)}</code>`).join('')}</div><button class="btn btn-primary" id="mfaDone">${en ? 'Codes saved · sign in again' : 'Ho salvato i codici · accedi di nuovo'}</button>`;
      byId('mfaDone').addEventListener('click', () => { recoveryMustAcknowledge = false; BirdeskAuth.showLogin(en ? '2FA enabled. Sign in with password and OTP code.' : 'Secondo fattore attivato. Accedi con la password e il nuovo codice.'); });
      byId('mfaControls').replaceChildren(); byId('mfaStatus').textContent = en ? 'Enabled · sign in required.' : 'Attivo · nuovo accesso richiesto.';
    } catch (error) { notify(error.message, 'error'); }
    finally { finish(); }
  }

  async function regenerateRecovery() {
    const code = byId('disableMfaCode').value.trim(), en = isEn();
    if (!code) { byId('disableMfaCode').reportValidity(); return; }
    if (!confirm(en ? 'Replace all old recovery codes? Save the new codes after this operation.' : 'Sostituire tutti i codici di recupero precedenti? Salva i nuovi codici al termine.')) return;
    const finish = C.beginSubmission(byId('disableMfaForm')); if (!finish) return;
    const button = byId('regenerateRecovery'); button.disabled = true;
    try {
      const result = await authApi('/mfa/recovery/regenerate', 'POST', { code });
      recoveryMustAcknowledge = true;
      window.BirdeskBackups?.suspend();
      byId('disableMfaCode').value = '';
      const box = byId('securityResult'); box.hidden = false;
      box.innerHTML = `<h2>${en ? 'New recovery codes' : 'Nuovi codici di recupero'}</h2><p>${en ? 'Previous codes no longer work. Save these single-use codes in a secure place.' : 'I codici precedenti non sono più validi. Salva questi codici monouso in un luogo protetto.'}</p><div class="recovery-codes">${(result.recovery_codes || []).map(value => `<code>${esc(value)}</code>`).join('')}</div><button type="button" class="btn btn-primary" id="recoveryDone">${en ? 'Saved · hide codes' : 'Salvati · nascondi codici'}</button>`;
      byId('recoveryDone').addEventListener('click', () => {
        recoveryMustAcknowledge = false; box.replaceChildren(); box.hidden = true;
        if (isShop() && C.isAdmin(user)) window.BirdeskBackups?.start();
        loadSecurity();
      });
      box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (error) { notify(error.message, 'error'); }
    finally { finish(); button.disabled = false; }
  }

  async function disableMfa(e) {
    e.preventDefault(); const en = isEn();
    if (!confirm(en ? 'Disable 2FA on this account?' : 'Disattivare il secondo fattore di questo account?')) return;
    try {
      await authApi('/mfa/disable', 'POST', { code: byId('disableMfaCode').value.trim() });
      BirdeskAuth.showLogin(en ? '2FA disabled. Sign in again.' : 'Secondo fattore disattivato. Accedi nuovamente.');
    } catch (error) { notify(error.message, 'error'); }
  }

  async function loadUsers() { return BirdeskAdmin.loadUsers(user); }

  async function onAction(event) {
    const button = event.target.closest('[data-action]'); if (!button) return;
    const d = button.dataset;
    const en = isEn();
    try {
      switch (d.action) {
        case 'technician-home': openTechnician(); break;
        case 'technician-return': releaseTechnician(); break;
        case 'defect': selectDefectChip(d.value); break;
        case 'accessory': toggleAccessoryChip(d.value); break;
        case 'backup': selectBackupChip(d.value); break;
        case 'select-customer': selectCustomerFromDropdown(JSON.parse(d.customer)); break;
        case 'history': openCustomerHistoryModal(d.customerId, d.name); break;
        case 'receipt': openDoubleReceipt(d.id); break;
        case 'history-receipt': closeModal('custHistoryModal'); openDoubleReceipt(d.id); break;
        case 'edit': openEditModal(d.id, d.focusState === 'true'); break;
        case 'handover': await openHandover(d.id, button); break;
        case 'handover-download': await recoverHandover(d.id, button); break;
        case 'epson-review':
          if (handover?.saving) return;
          if (handover) closeModal('handoverModal');
          if (!C.isAdmin(user)) {
            notify(isEn() ? 'Ask an administrator to check the Epson journal.' : 'Chiedi a un amministratore di verificare il giornale Epson.', 'error');
            break;
          }
          openOptionsTab('checkout');
          if (byId('handoverSettings')) {
            const settings = byId('handoverSettings');
            settings.open = true;
            settings.querySelector('summary').focus();
            settings.scrollIntoView({block:'start'});
          }
          break;
        case 'pickup-prompt':
        case 'whatsapp': openWhatsAppModal(d.id, d.pickup === 'true'); break;
        case 'past-device': usePastDevice(d.category, d.brand, d.model); break;
        case 'reveal-pin': {
          const input = byId(d.target || 'edPin');
          input.type = input.type === 'password' ? 'text' : 'password';
          button.textContent = input.type === 'password' ? tr('pin_show', 'Mostra') : tr('pin_hide', 'Nascondi');
          button.setAttribute('aria-pressed', String(input.type === 'text'));
          break;
        }
        case 'close-modal': closeModal(d.modal); break;
        case 'choose-launch-customer': await pickCustomer({ type: 'launch' }); break;
        case 'choose-report-customer': await pickCustomer({ type: 'report' }); break;
        case 'device-customer': await pickCustomer({ type: 'device', id: d.id }); break;
        case 'session-customer': await pickCustomer({ type: 'session', id: d.id }); break;
        case 'choose-customer': await applyCustomer(JSON.parse(d.customer)); break;
        case 'unassociated': await applyCustomer(null); break;
        case 'open-remote': fromRecord(d); break;
        case 'return-source': await returnToRecord(); break;
        case 'reset-launch': resetConnection(); break;
        case 'session-reopen': {
          const s = sessions.find(row => row.id === d.id);
          if (!s || launching || !launchAllowed()) break;
          if (s.technician_id !== user?.id) { notify(en ? 'Only the assigned technician can reopen this request.' : 'Solo il tecnico assegnato può riaprire questa richiesta.', 'error'); break; }
          resetConnection();
          byId('remoteId').value = s.device_id;
          setLaunchCustomer(s.customer_id ? {id:s.customer_id, name:s.customer_name} : null);
          byId('connectionNote').value = s.note || '';
          byId('connectionForm').requestSubmit();
          break;
        }
        case 'device-connect': {
          if (launching) break;
          const device = devices.find(row => row.id === d.id);
          if (!device) break;
          const sameCustomer = device.customer_id && device.customer_id === selectedCustomer?.id;
          if (sameCustomer && !lastLaunch) {
            clearLaunchStatus();
          } else {
            const draft = launchSource || selectedCustomer || byId('connectionNote').value.trim();
            if (draft && !lastLaunch && !confirm(en
              ? 'Use the directory entry for this device? This clears the current customer, ticket link and note from the form.'
              : 'Usare i dati della rubrica per questo dispositivo? Il modulo perderà il cliente attuale, il collegamento alla scheda e la nota.')) break;
            resetConnection();
            setLaunchCustomer(device.customer_id ? { id: device.customer_id, name: device.customer_name } : null);
          }
          byId('remoteId').value = d.id;
          byId('remoteId').scrollIntoView({ block: 'center' });
          byId('connectSubmit').focus();
          break;
        }
        case 'device-edit': openDevice(d.id); break;
        case 'session-stop': if (confirm(en ? 'Close recording for this session? Also close the remote desktop window to end access.' : 'Chiudere la registrazione di questo intervento? Per interrompere il controllo remoto, chiudi anche la finestra della connessione.')) { await api('/sessions/' + encodeURIComponent(d.id) + '/stop', 'POST', {}); await refreshRemote(); notify(en ? 'Recording closed.' : 'Registrazione chiusa. Chiudi la finestra remota per interrompere il collegamento.'); } break;
        case 'billing-edit': openBilling(d.id); break;
        case 'billing-confirm': if (confirm(en ? 'Confirm this charge for export? Verify customer, minutes and rate.' : 'Confermare questo addebito per l’esportazione? Verifica cliente, durata e tariffa.')) { await api('/sessions/' + encodeURIComponent(d.id) + '/billing/confirm', 'POST', {}); notify(en ? 'Billing charge confirmed.' : 'Addebito confermato.'); await loadReport(); } break;
      }
    } catch (error) { notify(error.message, 'error'); }
  }

  function openModal(id, focusTarget) {
    const modal = byId(id); if (!modal) return;
    modalFocus.set(id, document.activeElement); modal.classList.add('active');
    const heading = modal.querySelector('h3'); if (heading && !heading.id) { heading.id = id + 'Title'; modal.setAttribute('aria-labelledby', heading.id); }
    // Keep Enter neutral at checkout. A deferred focus on the close button can
    // steal a keypress from a control the operator has already selected.
    if (id === 'handoverModal') {
      modal.focus({preventScroll:true});
      return;
    }
    setTimeout(() => {
      if (modal.classList.contains('active') && (!modal.contains(document.activeElement) || document.activeElement===modal)) (focusTarget || modal.querySelector('input:not([type="hidden"]),textarea,select,button'))?.focus();
    }, 20);
  }

  function closeModal(id) {
    if (id === 'doubleReceiptModal' && window.SmartAssistPrint?.busy()) return;
    if (id === 'handoverModal') {
      if (handover?.saving) return;
      resetHandover();
    }
    if (id === 'waModal' && !clearWhatsAppDraft()) return;
    if (id === 'repairDetailModal') window.RepairDetail?.suspend();
    if (id === 'repairFlowModal' && !window.RepairFlow.close()) return;
    if (id === 'editModal') window.RepairFlow?.clearEdit();
    const modal = byId(id); if (!modal) return; modal.classList.remove('active');
    BirdeskAuth.maskFields(modal);
    if (id === 'resetUserPwModal') {
      byId('resetPwInput').value = '';
      byId('resetPwConfirm').value = '';
    }
    if (id === 'userModal') byId('userEditPassword').value = '';
    if (id === 'customerEditModal') BirdeskCustomers.suspend();
    if (id === 'editModal' || id === 'wizardModal') {
      const pin = byId(id === 'editModal' ? 'edPin' : 'wzPin'); pin.type = 'password'; pin.value = '';
      if (id === 'editModal' && typeof currentRepair !== 'undefined') currentRepair = null;
      document.querySelectorAll('[data-action="reveal-pin"]').forEach(button => { button.textContent = tr('pin_show', 'Mostra'); button.setAttribute('aria-pressed', 'false'); });
    }
    if (id === 'doubleReceiptModal') {
      window.SmartAssistPrint?.reset();
      byId('doubleReceiptContent')?.replaceChildren();
    }
    if (id === 'editModal') byId('edPickupInfo')?.replaceChildren();
    modalFocus.get(id)?.focus(); modalFocus.delete(id);
  }

  // The host calls the same entry point as browser F1, including before login.
  // Only fixed chapter names leave this window. Never send text, record IDs,
  // document URLs or query strings to the public manual.
  window.SmartAssistHelp = (() => {
    const visible = selector => Boolean(document.querySelector(selector)?.getClientRects().length);
    const at = selectors => Boolean(document.activeElement?.closest(selectors)?.getClientRects().length);

    function intake() {
      if (at('#wzWarranty,#wzParent,[data-warranty-id]')) return 'lab-warranty';
      if (at('#wzHistoryBox,#wzExistingAlert,[data-bind-click="9"]')) return 'lab-history';
      if (at('.device-category-group,#wzBrand,#wzModel,#wzSerial,#wzBrands')) return 'lab-device';
      if (at('#wzPin,[data-target="wzPin"],#wzAccessories,#accessoryChips')) return 'lab-unlock';
      if (at('#wzDefect,#defectChips,#wzBackup,#backupChips')) return 'lab-fault';
      if (at('#wzQuote,#wzAdvance,[type="submit"]')) return 'lab-estimate';
      if (visible('#wzParent')) return 'lab-warranty';
      return visible('#wzHistoryBox') && !at('input') ? 'lab-history' : 'lab-intake';
    }

    function work(dialog) {
      if (at('[data-opportunity]')) return 'lab-opportunity';
      if (at('.work-catalog,.work-lines,.work-tools,#edTotal,#edAdvance')) return 'lab-prices';
      if (at('#flowNotify,#edSaveNotice')) return 'lab-message';
      if (dialog.querySelector('[data-lab]')) return 'lab-external';
      if (dialog.querySelector('[data-ordered]')) return 'lab-order';
      if (dialog.querySelector('[data-outcome]')) return 'lab-outcome';
      return 'lab-status';
    }

    function ticket() {
      if (at('#rwOwner')) return 'lab-owner';
      if (at('#rwActivity,[data-rw="activity"]')) return 'lab-activity';
      if (at('.rw-quote')) return 'lab-quote';
      if (at('[data-rw="opportunity"]')) return 'lab-opportunity';
      if (at('[data-rw="external"],[data-lab]')) return 'lab-external';
      if (at('#repairDetailPart')) return 'lab-order';
      if (at('.rw-piece,.rw-queue')) return 'lab-parts';
      if (at('[data-rw="parent"],#repairDetailWarranty')) return 'lab-warranty';
      if (at('#repairDetailRemote')) return 'rd-origin';
      if (at('#repairDetailPrint')) return 'a4';
      if (at('#repairDetailWhatsApp')) return 'lab-message';
      if (at('#repairDetailHandover')) return 'lab-return';
      if (at('#repairDetailEdit')) return 'lab-edit';
      if (at('.contact-log')) return 'lab-phone';
      if (visible('.checkout-pending')) return 'cash-hold';
      if (visible('.checkout-receipt')) return 'cash-issued';
      return 'lab-detail';
    }

    function checkout() {
      if (handover?.uncertain) return 'cash-hold';
      if (handover?.helpChapter) return handover.helpChapter;
      if (at('#handoverWork')) return 'cash-review';
      const type = byId('handoverDocument')?.value;
      if (type === 'E') {
        if (handover?.settings?.pending) return 'cash-hold';
        if (handover?.needsSetup) return 'cash-read';
        if (at('#epsonPayment')) return 'cash-payment';
        if (visible('#epsonPartsAmount')) return 'cash-split';
        if (visible('#epsonSplit .checkout-lines')) return 'cash-lines';
        return 'cash-payment';
      }
      if (type === 'I' && BirdeskCheckout.autoOpen(handover?.settings)) return 'cash-invoice';
      return type === 'I' || type === 'B' ? 'cash-xml' : 'cash-review';
    }

    function modalTopic(dialog) {
      switch (dialog.id) {
        case 'wizardModal': return intake();
        case 'repairDetailModal': return ticket();
        case 'repairFlowModal': return work(dialog);
        case 'editModal':
          if (at('[data-i18n="btn_delete"]')) return 'lab-delete';
          if (at('#edState')) return byId('edState').value === '900' ? 'lab-cancel' : 'lab-status';
          return at('#edWork,#edTotal,#edAdvance,#edSaveNotice') ? work(dialog) : 'lab-edit';
        case 'doubleReceiptModal': return 'a4';
        case 'waModal':
          if (at('#waTools')) return 'wa-ai';
          if (visible('#waConfirm')) return 'lab-confirm';
          return whatsAppDraft?.reminder ? 'lab-reminders' : 'lab-message';
        case 'handoverModal': return checkout();
        case 'custHistoryModal':
          if (at('[data-warranty-id]')) return 'lab-warranty';
          return at('[data-action="history-receipt"]') ? 'a4' : 'history';
        case 'customerEditModal':
          if (at('[data-use-device],[data-unlink-device]')) return 'rd-links';
          return at('.customer-device-links') ? 'rd-link' : 'customer-add';
        case 'remoteCustomerModal':
          if (customerTarget?.type === 'report') return 'rd-filter';
          return customerTarget?.type === 'device' ? 'rd-link' : customerTarget?.type === 'launch' ? 'rd-quick' : 'rd-assign';
        case 'deviceEditModal': return 'rd-managed';
        case 'billingModal': return 'rd-billing';
        case 'daneaModal': return 'rd-export';
        case 'userModal': return byId('userEditId').value ? 'roles' : 'add-user';
        case 'resetUserPwModal': return 'roles';
        case 'shopModal': return 'team';
        default: return 'home';
      }
    }

    function options() {
      switch (securityTab) {
        case 'general':
          if (at('#optPrintCredentials')) return 'print-pin';
          if (at('#optQuickPrint,#optA4Printer,#a4PrinterChoice')) return 'printer';
          if (at('#checkDesktopUpdate')) return 'updates';
          return 'workstation';
        case 'whatsapp': return at('#waSettings') || !visible('#shopMessagesForm') ? 'wa-ai' : 'templates';
        case 'account': return enrollmentRequired() || recoveryMustAcknowledge || at('#mfaControls,#mfaStatus') ? 'mfa' : 'pass-change';
        case 'shop': return at('#repairPrices') ? 'prices' : 'team';
        case 'users': return at('[data-admin-action="new-user"]') ? 'add-user' : 'roles';
        case 'audit': return 'audit';
        case 'checkout':
          if (at('#epsonReview')) return 'cash-journal';
          if (at('#epsonRestore,#epsonRestoreLabel')) return 'cash-restore';
          if (at('#handoverTax')) return 'cash-easyfatt';
          if (at('.checkout-code,#epsonMore')) return 'cash-codes';
          if (at('#epsonManage')) return 'cash-departments';
          if (at('#epsonEnforceDepartmentKind')) return 'cash-manual';
          if (at('#epsonConfig')) return 'cash-read';
          if (!at('#handoverSettingsForm')) {
            if (visible('#epsonReviewForm')) return 'cash-journal';
            if (visible('#epsonRestore')) return 'cash-restore';
          }
          return 'cash-defaults';
        case 'archive':
          if (at('#backupKey')) return 'key';
          if (at('#backupCopyArea,#backupVerify,#backupExternalConfirm')) return 'manual-copy';
          if (at('#backupUsb')) return 'usb';
          if (at('#backupDrive')) return 'cloud';
          if (at('#storeExportForm')) return 'archive';
          if (at('#storeImportForm')) return 'restore';
          if (at('#storeModeForm')) return 'lan';
          if (at('#storeOptionsForm')) return 'relay';
          if (at('#desktopSvcDialogBtn,#desktopSvcRestartBtn')) return 'service';
          return 'backups';
        default: return 'option-map';
      }
    }

    function remote() {
      if (at('.technician-panel')) return 'rd-console';
      if (at('#localTimeRetry,#localTimeStatus')) return 'rd-pair';
      if (at('[data-admin-action="danea-export"]')) return 'rd-export';
      if (at('[data-admin-action="download-danea"]')) return 'rd-xml';
      if (at('[data-action="billing-edit"]')) return 'rd-billing';
      if (at('[data-action="session-customer"]')) return 'rd-assign';
      if (at('[data-action="session-stop"]')) return 'rd-close';
      if (at('[data-action="billing-confirm"],#exportReport,[data-billing-session]')) return 'rd-confirm';
      if (at('#reportForm')) return 'rd-filter';
      if (at('#reportContent,#remoteHours')) return 'rd-totals';
      if (at('#sessionCards')) return isShop() ? 'rd-clocks' : 'rd-record';
      if (at('[data-use-device],[data-unlink-device]')) return 'rd-links';
      if (at('.customer-device-links')) return 'rd-link';
      if (at('#deviceSearch,#shopMatches,#devicesBody')) return isShop() ? 'rd-book' : 'rd-managed';
      if (launchSource) return 'rd-origin';
      return isShop() ? 'rd-quick' : 'rd-managed';
    }

    function topic() {
      if (at('#desktopUpdate')) return 'updates';
      if (!byId('authScreen').hidden) {
        if (visible('#setupForm')) return 'setup';
        if (visible('#mfaFields')) return 'mfa';
        return visible('#loginForm') ? 'login' : 'home';
      }
      if (visible('#epsonDepartments[open]')) {
        if (visible('#epsonDepartmentConfirm')) return 'cash-change';
        return visible('#epsonDepartmentsBody .checkout-warning') ? 'cash-locked' : 'cash-departments';
      }
      const dialog = [...document.querySelectorAll('.modal-overlay.active')].at(-1);
      if (dialog) return modalTopic(dialog);
      if (at('#accountLogout,#logoutButton')) return 'logout';
      if (at('#accountSecurity')) return 'pass-change';
      if (at('#backupNotice')) return 'backups';
      if (at('[data-action="open-remote"]')) return 'rd-origin';
      if (at('[data-action="history"]')) return 'history';
      if (view === 'security') return options();
      if (view === 'remote') return remote();
      if (view === 'reports') {
        if (at('.lab-insights')) return 'insight';
        if (at('.lab-categories')) return 'categories';
        return labLevel === 'compare' ? 'compare' : 'report';
      }
      if (view === 'customers') {
        if (at('#newCustomerButton,[data-customer-edit]')) return 'customer-add';
        if (at('[data-customer-report]')) return 'rd-filter';
        return at('#custFilters,#custFiltersToggle') ? 'filters' : 'customers';
      }
      if (view !== 'repairs') return 'home';
      if (at('#jobScope,.desk-owner')) return 'lab-owner';
      if (at('.repair-state')) return document.activeElement.value === '900' ? 'lab-cancel' : 'lab-status';
      if (at('[data-job="parts"]')) return 'lab-parts';
      if (at('[data-job="external"]')) return 'lab-external';
      if (at('[data-job="activity"]')) return 'lab-activity';
      if (at('[data-job="opportunity"]')) return 'lab-opportunity';
      if (at('[data-action="handover"]')) return 'lab-return';
      if (at('[data-action="handover-download"]')) return 'cash-recover';
      if (at('[data-action="epson-review"]')) return 'cash-hold';
      if (at('[data-action="whatsapp"],#pickupPrompt')) return 'lab-message';
      if (at('[data-action="receipt"]')) return 'a4';
      if (at('[data-action="edit"]')) return 'lab-edit';
      if (at('[data-action="detail"]')) return 'lab-detail';
      if (at('#searchInput')) return 'lab-barcode';
      if (at('[data-repair-alert="reminder"],[data-repair-alert="review"]')) return 'lab-reminders';
      if (at('[data-repair-alert]')) return 'lab-alerts';
      if (byId('stateFilter').value.startsWith('pickup-')) return 'lab-overdue';
      if (at('#filtersSection,#pageSizeSelect,[id^="repairsPrev"],[id^="repairsNext"]')) return 'lab-filters';
      return 'lab-desk';
    }

    function open() {
      const lang = isEn() ? 'en' : 'it', chapter = topic();
      if (window.__smartassistHelp === true && window.chrome?.webview?.postMessage) {
        window.chrome.webview.postMessage('smartassist:help:' + lang + ':' + chapter);
        return;
      }
      const manual = lang === 'en' ? 'https://rd.bisped.net/manual/' : 'https://rd.bisped.net/manuale/';
      window.open(manual + (chapter === 'home' ? '' : '#' + chapter), '_blank', 'noopener,noreferrer');
    }

    // Capture also works in the native HTML till dialog, which stops bubbling.
    // WebView2 consumes its native accelerator before it can reach this handler.
    document.addEventListener('keydown', event => {
      if (event.key !== 'F1' || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey ||
          event.shiftKey || event.metaKey || technicianOpen || document.hidden) return;
      event.preventDefault();
      if (!event.repeat) open();
    }, true);
    return Object.freeze({ open });
  })();

  function onKey(e) {
    if (e.key === 'F11' && !e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey &&
        window.__BIRDESK_DESKTOP_APP__ && BirdeskAuth.authenticated && document.fullscreenEnabled) {
      e.preventDefault();
      if (!e.repeat) toggleFullscreen();
      return;
    }
    if (e.key === 'Escape' && document.fullscreenElement) {
      e.preventDefault();
      toggleFullscreen();
      return;
    }
    const modals = [...document.querySelectorAll('.modal-overlay.active')]; const top = modals.at(-1);
    if (e.key === 'Escape' && top) { e.preventDefault(); closeModal(top.id); return; }
    if (e.key === 'Tab' && top) {
      const focusable = [...top.querySelectorAll('button:not([disabled]),a[href],input:not([type="hidden"]):not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex="0"]')].filter(n => n.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0], last = focusable.at(-1);
      if (e.shiftKey && (document.activeElement === first || document.activeElement === top)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      return;
    }
    if (!BirdeskAuth.authenticated || top || enrollmentRequired()) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); (view === 'remote' ? (byId('deviceSearch') || byId('remoteId')) : view === 'customers' ? byId('custSearchInput') : byId('searchInput')).focus(); }
    if (e.altKey && e.key.toLowerCase() === 'r') { e.preventDefault(); openRemote(); }
    if (e.altKey && e.key.toLowerCase() === 'n') { e.preventDefault(); openWizard(); }
    if (e.key === 'Enter' && e.target.matches('[role="button"][data-action]')) e.target.click();
  }

  function openHours() {
    switchView('remote');
    if (view !== 'remote') return;
    byId('hoursHeading').focus({preventScroll:true});
    byId('remoteHours').scrollIntoView({block:'start'});
  }
  function openCustomerReport(customer) { reportFilters.customer_id = customer.id; byId('reportCustomerButton').textContent = customer.name; openHours(); }
  document.addEventListener('DOMContentLoaded', () => { initUpdates(); BirdeskAuth.boot(); });
  return { start, suspend, clearLocalTime, switchView, openRemote, openHours, openOptionsTab, syncWorkshopMode, refreshLanguage, requireMfa, notify, openModal, closeModal, openCustomerReport, fromRecord, download, canInstallUpdate, openHandover };
})();
