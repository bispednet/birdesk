/* Store checkout. The browser only contacts BirdeskStore. Printer access
   belongs to the service, and only the Windows host launches Easyfatt. */
window.BirdeskCheckout = (function () {
  'use strict';
  const C = BirdeskCore, esc = C.escape;
  const $ = id => document.getElementById(id);
  const t = (it, en) => window.BirdeskI18n?.get?.() === 'en' ? en : it;
  const store = () => C.localStore(BirdeskAuth.capabilities);
  const api = (path, body) => BirdeskAuth.request('/smartassist/api/' + path,
    body ? 'POST' : 'GET', body, {quiet:true});
  const native = () => store() && window.__BIRDESK_EASYFATT__ === true &&
    typeof window.chrome?.webview?.postMessage === 'function' &&
    typeof window.chrome.webview.addEventListener === 'function';
  const autoOpen = settings => settings?.easyfatt_open && native();

  // A positive host reply means that Easyfatt started. Only the operator
  // can confirm the import. Never retry a request with an unknown outcome.
  let currentCommand = null;
  function command(action, xml, encodeBase64) {
    if (!native() || currentCommand) return Promise.resolve({status:'missing'});
    const webview = window.chrome.webview;
    let message = 'smartassist:easyfatt:' + action, id = '';
    if (action === 'open') {
      if (!xml || typeof xml !== 'string') return Promise.resolve({status:'invalid'});
      const bytes = new TextEncoder().encode(xml);
      if (bytes.length > 256 * 1024) return Promise.resolve({status:'invalid'});
      id = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,'0')).join('');
      message += ':' + id + ':' + encodeBase64(bytes);
    }
    return new Promise(resolve => {
      const finish = result => {
        if (currentCommand !== finish) return;
        currentCommand = null;
        clearTimeout(timeout);
        webview.removeEventListener?.('message', receive);
        resolve(result);
      };
      const receive = ({data}) => {
        if (data?.type === 'easyfatt' && data.action === action && data.id === id) finish(data);
      };
      const timeout = setTimeout(() => finish({status:'unknown'}), action === 'pick' ? 120000 : 20000);
      currentCommand = finish;
      try {
        webview.addEventListener('message', receive);
        webview.postMessage(message);
      } catch {
        finish({status:'error'});
      }
    });
  }

  function options({epson = false, easyfatt = true} = {}) {
    return `<option value="none">${t('Solo riconsegna','Return only')}</option>
      ${epson ? `<option value="E">${t('Scontrino fiscale · Epson RT','Fiscal receipt · Epson RT')}</option>` : ''}
      ${easyfatt ? `<option value="B">${t('Vendita al banco · Easyfatt','Counter sale · Easyfatt')}</option>
      <option value="I">${t('Fattura · Easyfatt','Invoice · Easyfatt')}</option>` : ''}`;
  }

  function settings() {
    const local = store() && Number.isSafeInteger(meta.handover?.revision);
    return `<details id="handoverSettings" class="panel admin-users">
      <summary>${t('Cassa e fatturazione','Checkout and invoicing')}<span id="epsonBadge" class="checkout-badge" hidden>${t('Verifica richiesta','Review needed')}</span></summary>
      <div id="epsonReview" hidden></div>
      <form id="handoverSettingsForm">
        <p class="field-help">${t('Scegli il documento da proporre alla riconsegna. Il tecnico può cambiarlo prima di confermare.', 'Choose what to offer at checkout. Technicians can change it before confirming.')}</p>
        <div class="checkout-grid">
          <div class="form-group">
            <label for="handoverPrivate">${t('Privati','Individuals')}</label>
            <select id="handoverPrivate">${options({epson:local})}</select>
          </div>
          <div class="form-group">
            <label for="handoverBusiness">${t('Aziende','Businesses')}</label>
            <select id="handoverBusiness">${options()}</select>
          </div>
        </div>
        ${local ? `<p class="checkout-warning" id="epsonRestore" hidden>${t('Dopo il ripristino confronta le operazioni con il giornale Epson prima di riattivare la cassa.', 'After a restore, compare receipts with the Epson journal before enabling checkout.')}</p>
        <fieldset id="epsonConfig" hidden disabled>
          <legend>Epson RT</legend>
          <p class="field-help">${t('Controlla sulla cassa il reparto IVA e il numero operatore. La verifica legge solo lo stato della stampante.', 'Check the VAT department and operator number at the till. The test only reads printer status.')}</p>
          <div class="checkout-grid">
            <div class="form-group">
              <label for="epsonHost">${t('Indirizzo IP della stampante','Printer IP address')}</label>
              <input id="epsonHost" maxlength="15" autocomplete="off" required inputmode="decimal" pattern="[0-9]{1,3}([.][0-9]{1,3}){3}">
            </div>
            <div class="form-group">
              <label for="epsonSerial">${t('Matricola (facoltativa)','Serial number (optional)')}</label>
              <input id="epsonSerial" maxlength="11" autocomplete="off" pattern="[A-Za-z0-9]{11}" title="${t('11 lettere o cifre','11 letters or digits')}">
            </div>
            <div class="form-group">
              <label for="epsonOperator">${t('Operatore','Operator')}</label>
              <input id="epsonOperator" type="number" min="1" max="12" required>
            </div>
            <div class="form-group">
              <label for="epsonDepartment">${t('Reparto IVA','VAT department')}</label>
              <input id="epsonDepartment" type="number" min="1" max="99" required>
            </div>
          </div>
          <div class="checkout-tools">
            <button type="button" class="btn btn-secondary btn-sm" id="epsonCheck">${t('Verifica stampante','Check printer')}</button>
            <span id="epsonStatus" role="status"></span>
          </div>
          <label class="checkout-check" id="epsonRestoreLabel" hidden><input type="checkbox" id="epsonRestoreConfirmed">${t('Ho confrontato le operazioni con il giornale Epson.', 'I checked the Epson journal against the restored records.')}</label>
        </fieldset>` : ''}
        <fieldset id="handoverTax" hidden disabled>
          <legend>Danea Easyfatt</legend>
          <div class="checkout-grid">
            <div class="form-group">
              <label for="handoverVatCode">${t('Codice IVA in Easyfatt','Easyfatt VAT code')}</label>
              <input id="handoverVatCode" maxlength="32" required>
            </div>
            <div class="form-group">
              <label for="handoverVatPercent">${t('Aliquota IVA (%)','VAT rate (%)')}</label>
              <input id="handoverVatPercent" type="number" min="0" max="100" step="0.01" required>
            </div>
          </div>
          <p class="field-help">${t('Importi IVA inclusa. Verifica e conferma i documenti in Easyfatt.', 'Prices include VAT. Review and finalise documents in Easyfatt.')}</p>
          ${local ? `<label class="checkout-check"><input type="checkbox" id="easyfattOpen">${t('Apri automaticamente le fatture in Easyfatt da SmartAssist Desktop','Open invoices in Easyfatt automatically from SmartAssist Desktop')}</label>
          ${native() ? `<div class="checkout-tools" id="easyfattLocal">
            <span id="easyfattStatus" role="status"></span>
            <button type="button" class="btn btn-secondary btn-sm" id="easyfattPick">${t('Scegli Easyfatt su questo PC','Locate Easyfatt on this PC')}</button>
            <button type="button" class="text-button" id="easyfattReset" hidden>${t('Rileva automaticamente','Detect automatically')}</button>
          </div>` : `<p class="field-help">${t('Su questa postazione viene scaricato il file XML da importare.', 'This workstation downloads an XML file for import.')}</p>`}` : ''}
        </fieldset>
        <div class="handover-save">
          <button type="submit" class="btn btn-primary" id="handoverSettingsSave">${t('Salva opzioni di cassa','Save checkout settings')}</button>
          <span id="handoverSettingsFeedback" role="status" aria-live="polite"></span>
        </div>
      </form>
    </details>`;
  }

  function pendingLabel(p) {
    return `#${p.number}/${p.year} · ${C.money(p.total_cents)} · ${p.payment === 'cash' ? t('Contanti','Cash') : t('Carta','Card')}`;
  }

  function reviewPending(p, stillCurrent, singleSubmission) {
    const host = $('epsonReview');
    host.hidden = $('epsonBadge').hidden = !p;
    $('handoverSettingsForm').hidden = Boolean(p);
    if (!p) { host.replaceChildren(); return; }
    host.innerHTML = `<form id="epsonReviewForm" class="checkout-warning">
      <strong>${t('Esito da verificare','Review required')} · ${esc(pendingLabel(p))}</strong>
      <p>${esc(C.dateTime(p.at))} · ${t('Prima di continuare controlla il giornale Epson. Le nuove emissioni sono sospese. La verifica registra l’esito senza ristampare.', 'Check the Epson journal first. Other receipts are paused. This records the outcome without reprinting.')}</p>
      <div class="form-group">
        <label for="epsonOutcome">${t('Esito nel giornale Epson','Outcome in the Epson journal')}</label>
        <select id="epsonOutcome" required>
          <option value="">${t('Seleziona dopo la verifica','Choose after checking')}</option>
          <option value="yes">${t('Emesso · registra la riconsegna','Issued · record the return')}</option>
          <option value="no">${t('Non emesso · lascia la scheda aperta','Not issued · leave ticket open')}</option>
        </select>
      </div>
      <fieldset id="epsonIssued" class="checkout-grid" disabled hidden>
        <div class="form-group"><label for="epsonNumber">${t('Numero documento','Document number')}</label><input id="epsonNumber" pattern="[0-9]{1,8}" maxlength="8" inputmode="numeric" required></div>
        <div class="form-group"><label for="epsonZ">${t('Numero chiusura Z','Z report number')}</label><input id="epsonZ" pattern="[0-9]{1,8}" maxlength="8" inputmode="numeric" required></div>
        <div class="form-group"><label for="epsonDate">${t('Data emissione','Issue date')}</label><input type="date" id="epsonDate" required></div>
      </fieldset>
      <div class="form-group">
        <label for="epsonReviewNote">${t('Nota di verifica','Review note')}</label>
        <input id="epsonReviewNote" type="text" maxlength="200" pattern=".*\\S.*" required>
      </div>
      <label class="checkout-check"><input type="checkbox" id="epsonChecked" required>${t('Confermo di aver verificato l’operazione sul giornale Epson.', 'I verified this operation in the Epson journal.')}</label>
      <div class="checkout-tools">
        <button type="submit" id="epsonResolve" class="btn btn-primary">${t('Registra esito','Record outcome')}</button>
        <span id="epsonReviewStatus" role="status"></span>
      </div>
    </form>`;
    const form = $('epsonReviewForm'), outcome = $('epsonOutcome'), receipt = $('epsonIssued');
    const status = $('epsonReviewStatus');
    outcome.addEventListener('change', () => {
      receipt.hidden = receipt.disabled = outcome.value !== 'yes';
      $('epsonChecked').checked = false;
    });
    form.addEventListener('submit', singleSubmission(async () => {
      const issued = outcome.value === 'yes';
      const body = {
        attempt_id:p.attempt_id, issued, note:$('epsonReviewNote').value.trim(),
        number:issued ? $('epsonNumber').value : '', z_number:issued ? $('epsonZ').value : '',
        date:issued ? $('epsonDate').value : ''
      };
      if (!body.note || !outcome.value || !$('epsonChecked').checked) return;
      const fields = form.querySelectorAll('input,select');
      fields.forEach(el => { el.disabled = true; });
      status.textContent = t('Registrazione…','Recording…');
      try {
        const result = await api('epson/resolve', body);
        if (!stillCurrent() || !result?.ok) return;
        meta.handover.pending = null;
        reviewPending(null);
        BirdeskWorkspace.notify(issued ? t('Documento registrato. Riconsegna completata.', 'Receipt recorded. Device returned.')
          : t('Verifica registrata. La scheda è ancora aperta.', 'Review recorded. Ticket still open.'));
      } catch (error) {
        if (stillCurrent()) {
          status.textContent = error.data?.error || error.message;
          $('epsonChecked').checked = false;
        }
      } finally {
        fields.forEach(el => { el.disabled = false; });
      }
    }));
  }

  function bindSettings(stillCurrent, singleSubmission) {
    const form = $('handoverSettingsForm');
    if (!form) return;
    const feedback = $('handoverSettingsFeedback'), details = $('handoverSettings');
    const privateChoice = $('handoverPrivate'), businessChoice = $('handoverBusiness');
    const code = $('handoverVatCode'), rate = $('handoverVatPercent');
    const printer = $('epsonConfig'), serial = $('epsonSerial'), host = $('epsonHost');
    const check = $('epsonCheck'), status = $('epsonStatus');
    let config, checking = false, saving = false, changed = false;
    const easyfatt = () => [privateChoice.value, businessChoice.value].some(k => k === 'B' || k === 'I');
    const sync = () => {
      $('handoverTax').disabled = $('handoverTax').hidden = !easyfatt();
      if (printer) {
        printer.disabled = printer.hidden = privateChoice.value !== 'E';
        $('epsonRestore').hidden = $('epsonRestoreLabel').hidden = !config.restore_review;
        $('epsonRestoreConfirmed').required = Boolean(config.restore_review);
      }
    };
    const fill = result => {
      config = result || {};
      privateChoice.value = config.private_document || 'none';
      businessChoice.value = config.business_document || 'none';
      code.value = config.vat_code || '';
      rate.value = config.vat_percent ?? 22;
      if (printer) {
        const rt = config.epson || {};
        host.value = rt.host || '';
        serial.value = rt.serial || '';
        $('epsonOperator').value = rt.operator ?? 1;
        $('epsonDepartment').value = rt.department ?? 1;
        $('easyfattOpen').checked = Boolean(config.easyfatt_open);
        $('epsonRestoreConfirmed').checked = false;
        reviewPending(config.pending, stillCurrent, singleSubmission);
      }
      for (const select of [privateChoice,businessChoice]) {
        const selected = select.selectedIndex;
        Array.from(select.options).forEach((option,i) => { option.defaultSelected = i === selected; });
      }
      for (const el of form.querySelectorAll('input')) {
        if (el.type === 'checkbox') el.defaultChecked = el.checked;
        else el.defaultValue = el.value;
      }
      changed = false;
      sync();
    };
    fill(meta.handover);

    async function detect(action) {
      const label = $('easyfattStatus'), pick = $('easyfattPick'), reset = $('easyfattReset');
      if (!label || pick.disabled) return;
      pick.disabled = reset.disabled = true;
      label.textContent = t('Ricerca di Easyfatt…', 'Looking for Easyfatt…');
      const reply = await command(action);
      if (!stillCurrent()) return;
      pick.disabled = reset.disabled = false;
      reset.hidden = !reply.custom;
      label.textContent = reply.status === 'ready'
        ? t('Easyfatt disponibile su questo PC.', 'Easyfatt available on this PC.')
        : reply.status === 'cancelled' ? t('Scelta annullata.', 'Selection cancelled.')
        : t('Easyfatt non disponibile. Verrà scaricato il file XML.', 'Easyfatt unavailable. XML will be downloaded.');
    }
    $('easyfattPick')?.addEventListener('click', () => detect('pick'));
    $('easyfattReset')?.addEventListener('click', () => detect('reset'));
    details.addEventListener('toggle', async () => {
      if (!details.open || !printer) return;
      detect('status');
      if (saving || changed || $('epsonReviewForm')?.matches('[aria-busy=true]')) return;
      // The store may have changed on another till since login.
      const current = config;
      try {
        const result = await api('meta');
        if (stillCurrent() && !checking && !saving && !changed && config === current && result.handover) {
          fill(meta.handover = result.handover);
        }
      } catch (error) {
        if (stillCurrent()) feedback.textContent = error.message;
      }
    });
    $('epsonReview').addEventListener('input', () => { changed = true; });
    form.addEventListener('input', event => {
      changed = true;
      feedback.textContent = '';
      if (event.target === host || event.target === serial) status.textContent = '';
      sync();
    });
    check?.addEventListener('click', async () => {
      if (checking || saving || !host.reportValidity()) return;
      checking = check.disabled = $('handoverSettingsSave').disabled = true;
      const address = host.value, expected = serial.value.trim().toUpperCase();
      status.textContent = t('Verifica in corso…', 'Checking…');
      try {
        const result = await api('epson/check', {host:address});
        if (!stillCurrent() || host.value !== address || expected !== serial.value.trim().toUpperCase()) return;
        const mismatch = expected && result.serial && result.serial !== expected;
        status.dataset.state = result.ready && !mismatch ? 'ok' : 'error';
        if (!expected && result.serial && result.ready) {
          serial.value = result.serial;
          changed = true;
        }
        status.textContent = mismatch
          ? t('Matricola diversa da quella impostata. Verifica la stampante.', 'Different serial number. Check the printer.')
          : result.message || (result.ready ? t('Stampante pronta.', 'Printer ready.') : t('Stampante non pronta.', 'Printer not ready.'));
      } catch (error) {
        if (stillCurrent()) {
          status.dataset.state = 'error';
          status.textContent = error.data?.error || error.message;
        }
      } finally {
        checking = check.disabled = false;
        if (stillCurrent()) $('handoverSettingsSave').disabled = false;
      }
    });

    form.addEventListener('submit', singleSubmission(async () => {
      if (checking || saving || form.hidden) return;
      const body = {
        private_document:privateChoice.value, business_document:businessChoice.value,
        vat_code:easyfatt() ? code.value.trim() : config.vat_code || '',
        vat_percent:easyfatt() ? rate.valueAsNumber : config.vat_percent ?? 22
      };
      if (easyfatt() && !body.vat_code) {
        feedback.textContent = t('Inserisci il codice IVA di Easyfatt.', 'Enter the Easyfatt VAT code.');
        code.focus();
        return;
      }
      if (printer) {
        const enabled = body.private_document === 'E';
        const old = config.epson || {};
        body.revision = config.revision;
        body.easyfatt_open = $('easyfattOpen').checked;
        body.epson = {
          enabled, host:enabled ? host.value.trim() : old.host || '',
          serial:enabled ? serial.value.trim().toUpperCase() : old.serial || '',
          operator:enabled ? $('epsonOperator').valueAsNumber : old.operator || 1,
          department:enabled ? $('epsonDepartment').valueAsNumber : old.department || 1
        };
        if (enabled && config.restore_review) body.restore_confirmed = $('epsonRestoreConfirmed').checked;
      }
      const fields = form.querySelectorAll('input,select,button[type=button]');
      saving = true;
      fields.forEach(field => { field.disabled = true; });
      feedback.textContent = t('Salvataggio…','Saving…');
      try {
        const result = await api('handover-settings', body);
        if (!stillCurrent()) return;
        fill(meta.handover = result);
        feedback.textContent = t('Opzioni salvate.', 'Settings saved.');
      } catch (error) {
        if (stillCurrent()) feedback.textContent = error.status === 409
          ? t('Configurazione cambiata. Riapri le opzioni e verifica i dati.', 'Settings changed. Reopen options and review the new values.')
          : error.data?.error || error.message;
      } finally {
        fields.forEach(field => { field.disabled = false; });
        saving = false;
        if (stillCurrent()) sync();
      }
    }));
  }

  return {settings, bindSettings, pendingLabel, options, autoOpen,
    openInvoice:(xml, encode) => command('open', xml, encode),
    busy:() => Boolean(currentCommand), suspend:() => currentCommand?.({status:'cancelled'})};
})();
