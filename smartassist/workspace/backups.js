// SmartAssist local Store. Backup jobs and their timestamps belong to the service.
window.BirdeskBackups = (function () {
  'use strict';
  const endpoint = '/birdesk/v1/store/backups';
  const id = name => document.getElementById(name);
  const en = () => window.BirdeskI18n?.get() === 'en';
  const t = (it, english) => en() ? english : it;
  const permitted = () => BirdeskAuth.authenticated && BirdeskCore.localStore(BirdeskAuth.capabilities) &&
    BirdeskCore.isAdmin(BirdeskAuth.user) && !BirdeskAuth.capabilities.mfa_enrollment_required;
  let active = false, home = false, editing = false, state = null, unavailable = false;
  let timer, epoch = 0, sequence = 0, saving = false, oauthUrl = '', exportedKey = false;
  const current = token => active && permitted() && token === epoch;
  const busy = () => saving || !!state?.busy || state?.oauth === 'pending';
  const text = (key, value) => {
    const node = id(key);
    if (node && node.textContent !== value) node.textContent = value;
  };
  const date = stamp => stamp > 0
    ? new Date(stamp * 1000).toLocaleString(en() ? 'en-GB' : 'it-IT', {dateStyle:'medium',timeStyle:'short'})
    : t('Nessuna copia', 'No backup yet');

  function warning() {
    if (unavailable) return t('Stato dei backup non disponibile.', 'Backup status unavailable.');
    if (!state) return '';
    const messages = [];
    if (state.overdue) {
      const n = Math.max(0, Math.floor(state.days_without_external));
      messages.push(t(`Nessun backup esterno da ${n} giorni.`, `No external backup for ${n} days.`));
    }
    if (state.error === 'local') messages.push(t('Backup locale non riuscito. Controlla lo spazio su disco.', 'Local backup failed. Check free disk space.'));
    if (state.error === 'usb') messages.push(t('Copia USB non riuscita. Controlla il supporto e lo spazio libero.', 'USB backup failed. Check the drive and available space.'));
    else if (state.usb_pending && !state.usb_present) messages.push(t('Inserisci l’unità USB associata per completare la copia.', 'Insert the paired USB drive to complete the backup.'));
    if (state.error === 'drive' && state.google_configured) messages.push(t('Caricamento su Google Drive non riuscito.', 'Google Drive upload failed.'));
    if (state.error === 'config') messages.push(t('Controlla la configurazione dei backup.', 'Check backup configuration.'));
    return messages.join(' ');
  }

  function banner() {
    const box = id('backupNotice');
    const message = home && active && permitted() ? warning() : '';
    box.hidden = !message;
    if (!message) return;
    if (!box.childElementCount) {
      box.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 3 7v5c0 4 5 8 9 10 4-2 9-6 9-10V7ZM12 8v5M12 16v.2"/></svg><strong id="backupNoticeText"></strong><button class="btn btn-secondary btn-sm" type="button" id="backupOpen"></button>`;
      id('backupOpen').addEventListener('click', () => {
        if (!permitted()) return;
        BirdeskWorkspace.openOptionsTab('archive');
        id('backupPanel')?.focus();
      });
    }
    text('backupNoticeText', message);
    text('backupOpen', t('Gestisci backup', 'Manage backups'));
  }

  function clearDrafts(scope) {
    BirdeskAuth.maskFields(scope);
    scope?.querySelectorAll('input').forEach(node => {
      if (node.type === 'checkbox') node.checked = false;
      else node.value = '';
    });
  }

  function suspend() {
    clearTimeout(timer);
    epoch++; sequence++;
    active = home = editing = saving = unavailable = exportedKey = false;
    state = null; oauthUrl = '';
    for (const name of ['backupNotice','backupPanel']) {
      const node = id(name);
      if (node) { node.hidden = true; node.replaceChildren(); }
    }
  }

  function start() {
    suspend();
    active = permitted();
    if (active) refresh();
  }

  function show(view, tab) {
    home = view === 'repairs';
    editing = view === 'security' && tab === 'archive';
    if (!editing) {
      clearDrafts(id('backupPanel'));
      exportedKey = false;
      if (id('backupKeySaved')) id('backupKeySaved').hidden = true;
    }
    banner();
  }

  async function refresh() {
    const token = epoch;
    if (!current(token) || saving) return;
    const version = ++sequence;
    clearTimeout(timer);
    try {
      const result = await BirdeskAuth.request(endpoint, 'GET', undefined, {quiet:true});
      if (!current(token) || version !== sequence) return;
      if (typeof result?.enabled !== 'boolean') throw new Error();
      state = result;
      unavailable = false;
      if (result.oauth !== 'pending' || !result.local_admin || !result.google_configured) oauthUrl = '';
      if (result.key_saved || !result.local_admin) exportedKey = false;
    } catch {
      if (!current(token) || version !== sequence) return;
      unavailable = true;
    }
    const watchUsb = editing && state?.usb_supported && state.local_admin && id('backupUsb')?.open;
    const fast = !unavailable && (state?.busy || state?.oauth === 'pending');
    timer = setTimeout(refresh, fast ? 2000 : watchUsb && !unavailable ? 5000 : 60000);
    paint();
  }

  function mount() {
    const root = id('backupPanel');
    if (!root || !active || !permitted()) return;
    root.hidden = false;
    root.tabIndex = -1;
    const action = (name, label, primary = false) => `<button type="button" id="backup${name}" class="btn ${primary?'btn-primary':'btn-secondary'}">${label}</button>`;
    const access = (name, label) => `<div class="backup-line"><div class="form-group">
      <label for="${name}Password">${t('Password amministratore SmartAssist','SmartAssist administrator password')}</label>
      <input id="${name}Password" type="password" autocomplete="off" required></div>
      <button class="btn btn-secondary" type="submit">${label}</button></div>`;
    root.innerHTML = `
      <div class="backup-line backup-head">
        <div><h2>${t('Backup automatico','Automatic backup')}</h2>
          <p>${t('SmartAssist conserva le ultime 8 copie locali cifrate (.bsa).','SmartAssist keeps the last 8 encrypted local backups (.bsa).')}</p></div>
        ${action('Run',t('Esegui ora','Back up now'),true)}
      </div>
      <p class="backup-warning" id="backupWarning" role="status" hidden></p>
      <p id="backupLoading">${t('Verifica in corso…','Checking backups…')}</p>
      ${action('Refresh',t('Riprova','Retry'))}
      <fieldset id="backupControls" hidden>
        <legend class="sr-only">${t('Impostazioni backup','Backup settings')}</legend>
        <div class="backup-metrics">
          <div><span>${t('Ultima copia locale','Last local backup')}</span><strong id="backupLocalAt"></strong></div>
          <div><span id="backupExternalLabel"></span><strong id="backupExternalAt"></strong></div>
          <form id="backupSettings" class="backup-line">
            <div class="form-group"><label for="backupPeriod">${t('Frequenza','Frequency')}</label>
              <select id="backupPeriod">
                <option value="7">${t('Ogni settimana','Weekly')}</option>
                <option value="1">${t('Ogni giorno','Daily')}</option>
                <option value="0">${t('Disattivato','Off')}</option>
              </select></div>
            <button type="submit" class="btn btn-secondary" id="backupSave" hidden>${t('Salva','Save')}</button>
          </form>
        </div>
        <p id="backupFeedback" role="status" hidden></p>
        <p id="backupLocalOnly" hidden>${t('Per salvare la chiave o associare un’unità USB, accedi come amministratore sul PC che ospita i dati.','To save the key or pair a USB drive, sign in as administrator on the computer that hosts the data.')}</p>
        <details id="backupKey">
          <summary>${t('Chiave di ripristino','Recovery key')}<span id="backupKeyStatus"></span></summary>
          <p>${t('Per ripristinare il backup automatico serve questa chiave. Custodiscila separatamente dalle copie, ad esempio in un gestore di password.','You need this key to restore an automatic backup. Keep it separate from the archives, for example in a password manager.')}</p>
          <form id="backupKeyForm">${access('backupKey',t('Scarica chiave (.txt)','Download key (.txt)'))}</form>
          ${action('KeySaved',t('Ho salvato la chiave separatamente','I saved the key separately'),true)}
        </details>
        <details id="backupUsb">
          <summary>${t('Copia su USB o disco esterno','Copy to USB or external drive')}<span id="backupUsbStatus"></span></summary>
          <div id="backupUsbAuto" hidden>
            <h3>${t('Copia automatica','Automatic copy')}</h3>
            <p id="backupUsbHelp" role="status"></p>
            <form id="backupPair">
              <div class="backup-line">
                <div class="form-group"><label for="backupDevice">${t('Unità USB su questo PC','USB drive on this PC')}</label>
                  <select id="backupDevice" required><option value=""></option></select>
                </div>
                ${action('Scan',t('Aggiorna elenco','Refresh list'))}
              </div>
              <div id="backupPairCredentials" hidden>${access('backupPair',t('Associa unità','Pair drive'))}</div>
            </form>
            <details id="backupUnpairOptions">
              <summary>${t('Rimuovi associazione','Remove pairing')}</summary>
              <p>${t('I file già salvati sull’unità rimangono disponibili.','Existing backups will stay on the drive.')}</p>
              <form id="backupUnpair">${access('backupUnpair',t('Scollega unità','Unpair drive'))}</form>
            </details>
            <h3 class="backup-manual">${t('Copia manuale anche per dischi non in elenco','Manual copy for any drive, including unlisted drives')}</h3>
          </div>
          <p>${t('Salva l’ultimo .bsa sul supporto esterno e selezionalo di nuovo da lì. Il controllo invia al servizio solo l’impronta del file.','Save the latest .bsa on the external drive, then select it from that drive. Only the file checksum is sent to the service.')}</p>
          <p id="backupNoLocal">${t('Prima crea una copia con “Esegui ora”.','Use “Back up now” to create a copy first.')}</p>
          <div id="backupCopyArea">
            ${action('Copy',t('Scarica ultima copia (.bsa)','Download latest backup (.bsa)'))}
            <p id="backupVerifyHelp" hidden></p>
            <form id="backupVerify">
              <div class="form-group"><label for="backupArchive">${t('File .bsa sul supporto esterno','External .bsa file')}</label>
              <input type="file" id="backupArchive" accept=".bsa" required></div>
              <label class="backup-confirm"><input type="checkbox" id="backupExternalConfirm" required> ${t('Confermo che il file selezionato è sul supporto esterno.','I confirm the selected file is on the external drive.')}</label>
              <button type="submit" class="btn btn-secondary">${t('Verifica e registra la copia','Verify and record backup')}</button>
            </form>
          </div>
        </details>
        <details id="backupDrive" hidden>
          <summary>Google Drive<span id="backupDriveStatus"></span></summary>
          <p id="backupDriveInfo"></p>
          <form id="backupConnect">
            ${access('backupConnect',t('Accedi con Google','Sign in with Google'))}
          </form>
          <form id="backupDisconnect">
            <p>${t('Le copie già caricate restano su Google Drive.','Backups already uploaded will stay on Google Drive.')}</p>
            ${access('backupDisconnect',t('Scollega Google Drive','Disconnect Google Drive'))}
          </form>
          <div class="backup-line" id="backupConsent">
            <a class="btn btn-secondary" id="backupOAuthLink" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${t('Apri Google nel browser','Open Google in browser')}</a>
            ${action('Confirm',t('Conferma account e carica il backup','Confirm account and upload backup'),true)}
            ${action('Cancel',t('Annulla','Cancel'))}
          </div>
        </details>
      </fieldset>`;
    for (const name of ['backupKey','backupConnect','backupDisconnect','backupPair','backupUnpair']) {
      BirdeskAuth.bindPasswordToggle(name+'Toggle', name+'Password');
    }
    for (const details of root.querySelectorAll('details')) {
      details.addEventListener('toggle', () => { if (!details.open) clearDrafts(details); });
    }
    id('backupRefresh').addEventListener('click', refresh);
    id('backupScan').addEventListener('click', refresh);
    id('backupUsb').addEventListener('toggle', () => {
      if (editing && state?.usb_supported && state.local_admin && id('backupUsb')?.open) refresh();
    });
    id('backupDevice').addEventListener('change', () => {
      clearDrafts(id('backupPairCredentials'));
      showUsbChoice();
    });
    id('backupArchive').addEventListener('change', () => { id('backupExternalConfirm').checked = false; });
    id('backupPeriod').addEventListener('change', () => { id('backupSave').hidden = !draftSchedule(); });
    for (const name of ['Run','Copy','Cancel','Confirm','KeySaved']) {
      id('backup'+name).addEventListener('click', () => execute(name));
    }
    for (const name of ['Settings','KeyForm','Pair','Unpair','Verify','Connect','Disconnect']) {
      id('backup'+name).addEventListener('submit', event => { event.preventDefault(); execute(name); });
    }
    paint();
  }

  function draftSchedule() {
    const field = id('backupPeriod');
    return field && field.value !== [...field.options].find(o => o.defaultSelected)?.value;
  }
  function feedback(message = '', failed = false) {
    const box = id('backupFeedback');
    if (!box) return;
    box.hidden = !message;
    box.classList.toggle('backup-warning', failed);
    text('backupFeedback', message);
  }

  function showUsbChoice() {
    const chosen = !!id('backupDevice').value;
    id('backupPairCredentials').hidden = !chosen;
    id('backupPairPassword').required = chosen;
  }

  function paintUsb(keyHint) {
    const area = id('backupUsbAuto');
    const select = id('backupDevice');
    const supported = state.usb_supported && state.local_admin && !state.drive_email && !['pending','ready'].includes(state.oauth);
    area.hidden = !supported;
    // Keep an empty default choice at index 0 when pairing isn't available.
    // An empty select (-1) looks like an unsaved change to the desktop updater.
    if ((!supported || state.usb_paired || !state.key_saved) && (select.length !== 1 || select.value)) {
      select.replaceChildren(new Option('', ''));
    }
    if (!supported) { clearDrafts(area); text('backupUsbStatus', ''); return; }
    const paired = state.usb_paired;
    const options = Array.isArray(state.usb_options) ? state.usb_options : [];
    const status = paired ? state.usb_present ? t('Unità collegata','Drive connected') :
      t('In attesa dell’unità','Waiting for drive') : t('Nessuna unità associata','No paired drive');
    text('backupUsbStatus', status);
    id('backupPair').hidden = !state.key_saved || paired;
    id('backupUnpairOptions').hidden = !state.key_saved || !paired;
    if (paired || !state.key_saved) {
      clearDrafts(id('backupPair'));
    } else {
      // Rebuild only if the list changed. Never switch silently to another disk.
      const old = select.value;
      const choices = [new Option(options.length ? t('Scegli un’unità','Choose a drive') :
        t('Inserisci una chiavetta USB','Insert a USB drive'), '')];
      for (const item of options) choices.push(new Option(item.label, item.id));
      if (select.length !== choices.length || choices.some((opt,i) => opt.value !== select[i].value || opt.text !== select[i].text)) {
        select.replaceChildren(...choices);
        if (old && options.some(item => item.id === old)) select.value = old;
        else clearDrafts(id('backupPairCredentials'));
      }
      showUsbChoice();
      select.disabled = !options.length;
    }
    const help = !state.key_saved ? keyHint :
      !paired ? t('Scegli il supporto da usare per la prima copia e per quelle programmate. Se manca al momento del backup, la copia riparte quando lo ricolleghi.',
        'Choose the drive for the first copy and scheduled backups. If it is unavailable at backup time, copying resumes when you reconnect it.') :
      state.usb_pending && !state.usb_present ? t('Ricollega l’unità associata. SmartAssist copierà e verificherà il backup in attesa.', 'Reconnect your paired drive. SmartAssist will copy and verify the pending backup.') :
      state.usb_pending ? t('Copia USB in attesa di verifica.', 'USB copy awaiting verification.') :
      t('Le copie cifrate vengono salvate sull’unità associata e verificate dopo la scrittura.', 'Encrypted backups go to the paired drive and are verified after writing.');
    text('backupUsbHelp', help);
  }

  function paint() {
    banner();
    if (!id('backupControls') || !active) return;
    const message = warning();
    id('backupWarning').hidden = !message;
    text('backupWarning', message);
    id('backupLoading').hidden = unavailable || !!state;
    const configError = state?.error === 'config';
    id('backupRefresh').hidden = !unavailable && !configError;
    id('backupControls').hidden = !state || configError;
    id('backupControls').disabled = saving || unavailable;
    id('backupRun').disabled = !state || saving || unavailable || configError || state.busy;
    if (!state || configError) return;
    for (const submit of id('backupControls').querySelectorAll('button:not(.password-eye)')) {
      submit.disabled = !!state.busy;
    }
    const local = state.local_admin === true;
    const needsKey = !state.key_saved;
    const pending = state.oauth === 'pending';
    const ready = state.oauth === 'ready' && !!state.pending_email;
    const drive = !!state.drive_email;
    const mode = state.enabled ? String(state.interval_days) : '0';
    if (!id('backupPeriod').dataset.synced || !draftSchedule()) {
      for (const option of id('backupPeriod').options) option.defaultSelected = option.value === mode;
      id('backupPeriod').value = mode;
      id('backupPeriod').dataset.synced = 'true';
      id('backupSave').hidden = true;
    }
    text('backupRun', state.busy ? t('Backup in corso…','Backing up…') : t('Esegui ora','Back up now'));
    text('backupLocalAt', date(state.local_at));
    const source = state.external_kind === 'usb' ? ' · USB' : state.external_kind === 'drive' && state.google_configured ? ' · Drive' :
      state.external_kind === 'manual' ? t(' · manuale',' · manual') : '';
    text('backupExternalLabel', t('Ultima copia esterna','Last external backup') + source);
    text('backupExternalAt', date(state.external_at));
    id('backupLocalOnly').hidden = local;
    id('backupKey').hidden = !local;
    id('backupDrive').hidden = !local || state.google_configured !== true || state.usb_paired;
    text('backupKeyStatus', needsKey ? t('Da salvare','Save first') : t('Salvata','Saved'));
    id('backupKeyStatus').classList.toggle('backup-warning', needsKey);
    id('backupKeySaved').hidden = !needsKey || !exportedKey;
    id('backupNoLocal').hidden = !!state.local_at;
    id('backupCopyArea').hidden = !state.local_at;
    const keyHint = t('Prima salva la chiave di ripristino e conferma di averla conservata separatamente.', 'Save the recovery key first and confirm you kept it separately.');
    paintUsb(keyHint);
    const verifyHint = needsKey ? keyHint : !window.crypto?.subtle ?
      t('Verifica la copia dal PC che ospita SmartAssist o via HTTPS.', 'Verify the backup from the SmartAssist host or via HTTPS.') : '';
    id('backupVerify').hidden = !!verifyHint;
    id('backupVerifyHelp').hidden = !verifyHint;
    text('backupVerifyHelp', verifyHint);
    if (!local) clearDrafts(id('backupKey'));
    if (id('backupDrive').hidden) {
      clearDrafts(id('backupDrive'));
      id('backupOAuthLink').removeAttribute('href');
      text('backupDriveInfo', ''); text('backupDriveStatus', '');
      return;
    }
    id('backupConnect').hidden = needsKey || drive || pending || ready;
    id('backupDisconnect').hidden = !drive || pending || ready;
    id('backupConsent').hidden = !pending && !ready;
    id('backupConfirm').hidden = !ready || needsKey;
    id('backupOAuthLink').hidden = !pending || !oauthUrl;
    if (pending && oauthUrl) id('backupOAuthLink').href = oauthUrl;
    else id('backupOAuthLink').removeAttribute('href');
    text('backupDriveStatus', ready ? t('Da confermare','Confirm account') : pending ? t('Accesso in corso','Signing in') :
      drive ? state.drive_email : t('Non collegato','Not connected'));
    let info = t('Accedi nel browser e conferma l’account qui prima del primo caricamento. Su Drive verranno salvati i backup cifrati, senza la chiave.',
      'Sign in through your browser, then confirm the account here before the first upload. Drive will receive encrypted backups without the key.');
    if (state.oauth === 'failed') info = t('Accesso a Google non completato. Riprova dal browser.', 'Google sign-in did not finish. Please try again.');
    if (drive) info = t('Destinazione dei backup cifrati', 'Destination for encrypted backups') + ' · ' + state.drive_email;
    if (needsKey) info = keyHint;
    if (pending) info = oauthUrl
      ? t('Completa l’accesso nel browser e torna qui per confermare l’account.', 'Finish signing in through your browser and come back here to confirm.')
      : t('Completa l’accesso nel browser già aperto o annulla e ricomincia.', 'Finish signing in using the open browser or cancel and try again.');
    if (ready) {
      info = t(`Vuoi inviare i backup cifrati a ${state.pending_email}?`, `Send encrypted backups to ${state.pending_email}?`);
      if (!state.enabled) info += t(' La conferma riattiva anche il backup automatico.', ' Confirming also turns automatic backups back on.');
    }
    text('backupDriveInfo', info);
  }

  function download(blob, name) {
    const link = document.createElement('a');
    const href = URL.createObjectURL(blob);
    link.href = href; link.download = name;
    link.hidden = true;
    document.body.append(link);
    try { link.click(); }
    finally { link.remove(); setTimeout(() => URL.revokeObjectURL(href), 2000); }
  }

  const getPassword = name => {
    const field = id(name+'Password');
    const password = field.value;
    field.value = '';
    BirdeskAuth.maskFields(field.form);
    return password;
  };

  function consentUrl(url) {
    const base = 'https://accounts.google.com/o/oauth2/v2/auth?';
    if (typeof url !== 'string' || url.length > 4096 || !url.startsWith(base) ||
        !/^(?:[A-Za-z0-9._~*+=&-]|%[\dA-Fa-f]{2})+$/.test(url.slice(base.length))) {
      throw new Error(t('Indirizzo di accesso Google non valido. Annulla e riprova.', 'Invalid Google sign-in URL. Cancel and try again.'));
    }
    return url;
  }

  async function checksum(file) {
    if (!file || !/\.bsa$/i.test(file.name) || await file.slice(0,16).text() !== 'BIRDESK_BSA_V1\0\0') {
      throw new Error(t('Seleziona un archivio SmartAssist .bsa valido.', 'Select a valid SmartAssist .bsa archive.'));
    }
    const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  }

  async function execute(name) {
    const token = epoch;
    if (!current(token) || !editing || saving || !state || unavailable || state.busy || state.error === 'config') return;
    if (['Connect','Disconnect','Confirm','Cancel'].includes(name) && (!state.local_admin || state.google_configured !== true || state.usb_paired)) return;
    if (['Pair','Unpair'].includes(name) && (!state.local_admin || !state.key_saved || !state.usb_supported || state.drive_email)) return;
    if (['KeyForm','KeySaved'].includes(name) && !state.local_admin) return;
    if (!state.key_saved && ['Connect','Confirm','Verify'].includes(name)) return;
    if (name === 'KeySaved' && !exportedKey) return;
    if (name === 'Confirm' && (state.oauth !== 'ready' || !state.pending_email)) return;
    if (name === 'Verify' && (!id('backupExternalConfirm').checked || !window.crypto?.subtle)) return;
    const panel = id('backupPanel');
    const visible = () => current(token) && editing && panel === id('backupPanel');
    const post = (action, data = {}) => BirdeskAuth.request(endpoint, 'POST', {action, ...data}, {quiet:true});
    const schedule = Number(id('backupPeriod').value);
    const usb = state.usb_options?.find(option => option.id === id('backupDevice').value);
    if (name === 'Pair') {
      if (state.usb_paired || !usb) return;
      const question = t(
        `Associare ${usb.label} e avviare subito la prima copia cifrata? SmartAssist userà questa unità anche per i backup programmati.`,
        `Pair ${usb.label} and start the first encrypted backup now? SmartAssist will also use this drive for scheduled backups.`);
      if (!confirm(question + (state.enabled ? '' : t(' La conferma riattiva il backup automatico.', ' Confirming turns automatic backups back on.')))) return;
    }
    if (name === 'Unpair' && (!state.usb_paired || !confirm(t(
      'Interrompere le copie automatiche su questa unità USB? I file già salvati resteranno sul supporto.',
      'Stop automatic backups to this USB drive? Existing files will stay on the drive.')))) return;
    if (name === 'Settings' && !schedule && !confirm(t('Disattivare i backup programmati? Le copie esistenti restano disponibili.',
      'Turn off scheduled backups? Existing backups will remain available.'))) return;
    saving = true; sequence++;
    clearTimeout(timer);
    panel.setAttribute('aria-busy','true');
    feedback();
    paint();
    try {
      let message = '';
      switch (name) {
        case 'Run':
          await post('run');
          message = t('Backup richiesto. Le date cambiano solo a operazione completata.', 'Backup requested. Dates change only after completion.');
          break;
        case 'Settings':
          await post('settings', {enabled:!!schedule, interval_days:schedule || state.interval_days});
          if (visible()) id('backupPeriod').removeAttribute('data-synced');
          message = t('Programmazione aggiornata.', 'Schedule updated.');
          break;
        case 'KeyForm': {
          const result = await post('key', {password:getPassword('backupKey')});
          if (!visible()) return;
          if (!result?.key || typeof result.key !== 'string') throw new Error(t('Chiave non disponibile.', 'Key unavailable.'));
          download(new Blob([result.key], {type:'text/plain;charset=utf-8'}), 'SmartAssist-chiave-ripristino.txt');
          exportedKey = true;
          break;
        }
        case 'KeySaved':
          await post('key_saved');
          if (visible()) id('backupKey').open = false;
          message = t('Ora puoi configurare la copia esterna.', 'You can now set up external backups.');
          break;
        case 'Pair':
          await post('usb_pair', {id:usb.id, password:getPassword('backupPair')});
          message = t('Unità associata. La data esterna cambia dopo la verifica della copia.', 'Drive paired. The external date changes after the copy is verified.');
          break;
        case 'Unpair':
          await post('usb_unpair', {password:getPassword('backupUnpair')});
          if (visible()) id('backupUnpairOptions').open = false;
          message = t('Unità scollegata. Le copie esistenti sono state conservate.', 'Drive unpaired. Existing backups were kept.');
          break;
        case 'Connect': {
          const result = await post('connect', {password:getPassword('backupConnect')});
          if (!visible()) return;
          oauthUrl = consentUrl(result?.url);
          const link = id('backupOAuthLink');
          link.href = oauthUrl; link.click();
          break;
        }
        case 'Confirm':
          await post('confirm');
          message = t('Account confermato. Controlla la data della copia esterna al termine del caricamento.', 'Account confirmed. Check the external backup date after upload.');
          break;
        case 'Disconnect':
          await post('disconnect', {password:getPassword('backupDisconnect')});
          message = t('Google Drive scollegato. Le copie esistenti sono state conservate.', 'Google Drive disconnected. Existing backups were kept.');
          break;
        case 'Cancel':
          await post('cancel');
          oauthUrl = '';
          break;
        case 'Copy': {
          const response = await BirdeskAuth.fetch(endpoint, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({action:'copy'})}, {quiet:true});
          const blob = await response.blob();
          if (await blob.slice(0,16).text() !== 'BIRDESK_BSA_V1\0\0') throw new Error(t('Copia non valida.', 'Invalid backup.'));
          if (!visible()) return;
          const stamp = new Date(state.local_at * 1000).toISOString().slice(0,19).replaceAll(':','-');
          download(blob, `SmartAssist-${stamp}Z.bsa`);
          message = t('Salva sul supporto esterno, poi seleziona il file per verificarlo.', 'Save to the external drive, then select that file to verify it.');
          break;
        }
        case 'Verify': {
          const sha256 = await checksum(id('backupArchive').files[0]);
          if (!visible()) return;
          await post('verify', {sha256, external_confirmed:true});
          if (visible()) { id('backupVerify').reset(); id('backupUsb').open = false; }
          message = t('La copia corrisponde al backup locale. Verifica registrata.', 'The file matches the local backup. Verification recorded.');
          break;
        }
      }
      if (visible()) feedback(message);
    } catch (error) {
      if (!visible()) return;
      const code = error.data?.error || error.data?.detail;
      const message = code === 'backup_setup_required' ? t('Salva la chiave e seleziona una sola destinazione automatica.', 'Save the recovery key and use one automatic destination at a time.') :
        code === 'usb_missing' || (name === 'Pair' && error.status === 400 && code !== 'invalid_credentials') ?
        t('Associazione non riuscita. Ricollega l’unità e aggiorna l’elenco.', 'Could not pair the drive. Reconnect it and refresh the list.') :
        code === 'invalid_google_client' ? t('Controlla la configurazione di Google sul PC locale.', 'Check the Google configuration on the local PC.') :
        code === 'google_connection_expired' ? t('Accesso scaduto. Accedi di nuovo a Google.', 'Sign-in expired. Sign in to Google again.') :
        code === 'backup_missing' ? t('Copia non disponibile. Usa “Esegui ora” per crearne una nuova.', 'Backup unavailable. Use “Back up now” to create a new one.') :
        code === 'backup_busy' ? t('Backup in corso. Riprova tra poco.', 'Backup in progress. Try again shortly.') :
        name === 'Verify' && error.status === 400 ?
        t('Copia non confermata. Salva la chiave e seleziona l’ultimo .bsa dal supporto esterno.', 'Backup not confirmed. Save the key and select the latest .bsa from your external drive.') :
        error.status === 403 ? t('Verifica la password e i permessi di amministratore.', 'Check your password and administrator permissions.') :
        error.message;
      feedback(message, true);
    } finally {
      if (current(token)) {
        saving = false;
        panel.removeAttribute('aria-busy');
        await refresh();
      }
    }
  }

  return {start, suspend, mount, show, refresh, busy};
})();
