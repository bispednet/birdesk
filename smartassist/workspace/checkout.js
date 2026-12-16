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

  const validCode = (value, max) => Number.isInteger(value) && value >= 1 && value <= max;
  const departmentKind = kind => kind === 'service' ? t('Servizi','Services') : kind === 'part' ? t('Beni','Goods') : '—';
  const printerReady = rt => validCode(rt?.department, 99) && validCode(rt?.parts_department, 99) &&
    rt.department !== rt.parts_department && (rt.cash_index === 0 || validCode(rt.cash_index, 5)) && validCode(rt.card_index, 10);

  // The backend owns the item prices. Send only the classification of priced
  // lines, in order. A ticket without items requires an explicit parts amount.
  function allocation(host, total, items, onChange, rt) {
    const priced = items.filter(item => item.amount_cents > 0);
    const serviceLabel = t('Assistenza', 'Labour'), partLabel = t('Ricambi', 'Parts');
    let rows = '', read;
    if (priced.length) {
      rows = `<div class="checkout-lines">${priced.map(item => `
        <label class="checkout-line">
          <span>${esc(item.name)}</span><b>${C.money(item.amount_cents)}</b>
          <select required aria-label="${t('Tipo', 'Type')} · ${esc(item.name)}">
            <option value="">${t('Scegli tipo', 'Select type')}</option>
            <option value="service"${item.kind === 'service' ? ' selected' : ''}>${serviceLabel}</option>
            <option value="part"${item.kind === 'part' ? ' selected' : ''}>${partLabel}</option>
          </select>
        </label>`).join('')}</div>`;
    } else {
      rows = `<div class="checkout-manual">
        <label for="epsonPartsAmount">${partLabel} (€)</label>
        <input id="epsonPartsAmount" type="text" inputmode="decimal" maxlength="10" autocomplete="off" required
          aria-describedby="epsonSplitHint" placeholder="${t('Importo', 'Amount')}">
        <button type="button" class="btn btn-secondary btn-sm" data-all="service">${t('Solo assistenza','Labour only')}</button>
        <button type="button" class="btn btn-secondary btn-sm" data-all="part">${t('Solo ricambi','Parts only')}</button>
      </div>`;
    }
    const manual = rt?.enforce_department_kind === false
      ? `<p class="checkout-warning checkout-kind-notice">${t('Reparti manuali','Manual departments')} · ${serviceLabel} ${esc(rt.department)} · ${partLabel} ${esc(rt.parts_department)}</p>`
      : '';
    host.innerHTML = rows + manual + `<div class="checkout-sums" aria-live="polite">
      <span>${serviceLabel} <b data-service></b></span><span>${partLabel} <b data-parts></b></span>
    </div><p class="field-help" id="epsonSplitHint" role="status"></p>`;
    const hint = host.querySelector('#epsonSplitHint');
    const show = (parts, message = '') => {
      host.querySelector('[data-service]').textContent = parts == null ? '—' : C.money(total - parts);
      host.querySelector('[data-parts]').textContent = parts == null ? '—' : C.money(parts);
      hint.textContent = message;
    };
    if (priced.length) {
      const selects = [...host.querySelectorAll('select')];
      read = () => {
        const kinds = selects.map(select => select.value);
        if (kinds.some(kind => !['service','part'].includes(kind))) {
          show(null, t('Indica il tipo per ogni voce.', 'Choose a type for each item.'));
          return null;
        }
        show(priced.reduce((sum, item, i) => sum + (kinds[i] === 'part' ? item.amount_cents : 0), 0));
        return {line_kinds:kinds};
      };
      selects.forEach(select => select.addEventListener('change', onChange));
    } else {
      const field = host.querySelector('input');
      read = () => {
        const text = field.value.trim();
        const match = /^(\d{1,7})(?:[,.](\d{1,2}))?$/.exec(text);
        const value = match ? Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0')) : null;
        if (value === null || value > total) {
          field.setAttribute('aria-invalid', String(Boolean(text)));
          show(null, text
            ? t('Importo non valido. Massimo ', 'Invalid amount. Maximum ') + C.money(total)
            : t('Per un lavoro misto inserisci il prezzo dei ricambi.', 'For a mixed job enter the parts amount.'));
          return null;
        }
        field.removeAttribute('aria-invalid');
        show(value);
        return {parts_cents:value};
      };
      field.addEventListener('input', onChange);
      host.querySelectorAll('button').forEach(button => button.addEventListener('click', () => {
        field.value = button.dataset.all === 'part' ? (total / 100).toFixed(2).replace('.', t(',', '.')) : '0';
        onChange();
      }));
    }
    return read;
  }

  function codeField(id, label, maximum, minimum = 1) {
    return `<div class="form-group">
      <label for="${id}">${label}</label>
      <div class="checkout-code">
        <input id="${id}" type="number" min="${minimum}" max="${maximum}" required autocomplete="off" placeholder="${minimum}–${maximum}">
        <select id="${id}Options" aria-label="${label} · ${t('Voci lette dalla cassa','Till entries')}" hidden></select>
      </div>
    </div>`;
  }

  function settings() {
    const local = store() && Number.isSafeInteger(meta.handover?.revision);
    return `<details id="handoverSettings" class="panel admin-users">
      <summary>${t('Cassa e fatturazione','Checkout and invoicing')}<span id="epsonBadge" class="checkout-badge" hidden>${t('Verifica richiesta','Review needed')}</span></summary>
      <div id="epsonReview" hidden></div>
      <form id="handoverSettingsForm">
        <p class="field-help">${t('Documento proposto alla riconsegna', 'Default document at checkout')}</p>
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
          <p class="checkout-warning" id="epsonMigration" hidden>${t('Prima di emettere scontrini, completa e salva i reparti e i metodi di pagamento.', 'Set and save both departments and payment methods before issuing receipts.')}</p>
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
              <input id="epsonOperator" type="number" min="1" max="12" required placeholder="1–12">
            </div>
          </div>
          <div class="checkout-tools">
            <button type="button" class="btn btn-secondary btn-sm" id="epsonCheck">${t('Leggi cassa','Read till')}</button>
            <button type="button" class="btn btn-secondary btn-sm" id="epsonManage" aria-haspopup="dialog" hidden>${t('Configura reparti','Configure departments')}</button>
            <button type="button" class="btn btn-secondary btn-sm" id="epsonMore" hidden>${t('Altri reparti','More departments')}</button>
            <span id="epsonStatus" role="status"></span>
          </div>
          <div class="checkout-kind">
            <label class="checkout-check"><input type="checkbox" id="epsonEnforceDepartmentKind" checked aria-describedby="epsonKindNotice">${t('Differenziazione beni / servizi vincolante','Enforce goods / services distinction')}</label>
            <p class="checkout-warning checkout-kind-notice" id="epsonKindNotice" role="status" hidden></p>
          </div>
          <div class="checkout-grid">
            ${codeField('epsonDepartment', t('Reparto assistenza · manodopera','Service department · labour'), 99)}
            ${codeField('epsonPartsDepartment', t('Reparto vendita · ricambi','Sales department · parts'), 99)}
            ${codeField('epsonCashIndex', t('Codice contanti','Cash code'), 5, 0)}
            ${codeField('epsonCardIndex', t('Codice Bancomat / carta','Debit / credit card code'), 10)}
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
      ${local ? `<dialog id="epsonDepartments" aria-labelledby="epsonDepartmentsTitle" aria-describedby="epsonDepartmentsSerial">
        <header><div>
          <h3 id="epsonDepartmentsTitle">${t('Configura reparti','Configure departments')}</h3>
          <p id="epsonDepartmentsSerial"></p>
        </div><button id="epsonDepartmentsClose" type="button" class="modal-close" aria-label="${t('Chiudi','Close')}">×</button></header>
        <section id="epsonDepartmentsBody" tabindex="-1"></section>
      </dialog>` : ''}
    </details>`;
  }

  function pendingLabel(p) {
    return `#${p.number}/${p.year} · ${C.money(p.total_cents)} · ${p.payment === 'cash' ? t('Contanti','Cash') : t('Bancomat / carta','Card')}`;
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

  // Reading is advisory. Pair a named list with each numeric entry, never
  // auto-select a fiscal code, and discard previous readings on device changes.
  function tillCodes() {
    const fields = ['epsonDepartment','epsonPartsDepartment','epsonCashIndex','epsonCardIndex'].map($);
    const [service, parts] = fields;
    const groups = new Map(), cash = new Map(), cards = new Map();
    const more = $('epsonMore'), enforce = $('epsonEnforceDepartmentKind'), notice = $('epsonKindNotice');
    let next = null;
    const selectFor = field => $(field.id + 'Options');
    const sync = () => {
      for (const field of fields) {
        const select = selectFor(field);
        select.value = String(field.valueAsNumber);
        if (select.selectedIndex < 0) select.selectedIndex = 0;
      }
      const a = service.valueAsNumber, b = parts.valueAsNumber;
      const labourAsGoods = groups.get(a)?.kind === 'part', partsAsServices = groups.get(b)?.kind === 'service';
      service.setCustomValidity(enforce.checked && labourAsGoods
        ? t('Questo reparto è di vendita. Scegli un reparto di assistenza.', 'This is a sales department. Choose a service department.') : '');
      parts.setCustomValidity(a === b
        ? t('Usa due reparti diversi per assistenza e ricambi.', 'Use separate departments for labour and parts.')
        : enforce.checked && partsAsServices
          ? t('Questo reparto è di assistenza. Scegli un reparto di vendita.', 'This is a service department. Choose a sales department.') : '');
      notice.hidden = enforce.checked;
      if (!enforce.checked) {
        const warnings = [];
        if (labourAsGoods) warnings.push(t(`manodopera come beni (reparto ${a})`, `labour as goods (department ${a})`));
        if (partsAsServices) warnings.push(t(`ricambi come servizi (reparto ${b})`, `parts as services (department ${b})`));
        notice.textContent = warnings.length
          ? t('La Epson registra ', 'Epson records ') + warnings.join(t(' e ', ' and ')) + '.'
          : t('La Epson usa il tipo programmato in cassa.', 'Epson uses the type programmed on the till.');
      } else notice.textContent = '';
    };
    for (const field of fields) {
      const select = selectFor(field);
      select.addEventListener('change', () => {
        field.value = select.value;
        field.dispatchEvent(new Event('input',{bubbles:true}));
      });
    }
    const choices = (field, entries, kind) => {
      const select = selectFor(field);
      select.replaceChildren(new Option(t('Scegli dalla cassa','Choose from till'),''));
      for (const item of entries.values()) {
        if (kind && enforce.checked && item.kind !== kind) continue;
        const type = kind && !enforce.checked ? departmentKind(item.kind) : '';
        const vat = Number.isInteger(item.vat_basis_points) ? ' · ' + t('IVA ', 'VAT ') +
          (item.vat_basis_points / 100).toLocaleString(t('it-IT','en-GB')) + '%' : '';
        select.add(new Option([String(item.id),type,item.name].filter(Boolean).join(' · ') + vat, String(item.id)));
      }
      select.hidden = select.options.length < 2;
    };
    const render = () => {
      choices(service, groups, 'service');
      choices(parts, groups, 'part');
      choices(fields[2], cash);
      choices(fields[3], cards);
      more.hidden = !next;
      sync();
    };
    const merge = (entries, items, max) => {
      for (const item of items || []) if (validCode(item.id, max)) entries.set(item.id, item);
    };
    return {
      sync, render,
      get next() { return next; },
      clear(resetFields = false) {
        groups.clear(); cash.clear(); cards.clear(); next = null;
        if (resetFields) fields.forEach(field => { field.value = ''; });
        render();
      },
      append(result, start) {
        merge(groups, result.departments, 99);
        if (result.cash_methods?.length) cash.set(0, {id:0, name:t('Contanti standard','Standard cash')});
        merge(cash, result.cash_methods, 5);
        merge(cards, result.card_methods, 10);
        next = validCode(result.next_department, 99) && result.next_department > start ? result.next_department : null;
        render();
      }
    };
  }

  // A department change targets the saved Epson itself. The dialog owns one
  // reading at a time. Never reuse that reading once a write has been attempted.
  function departmentEditor(stillCurrent, settings, invalidate, refreshCodes) {
    const dialog = $('epsonDepartments'), close = $('epsonDepartmentsClose');
    const body = $('epsonDepartmentsBody'), manage = $('epsonManage');
    const vat = item => Number.isInteger(item.vat_basis_points)
      ? (item.vat_basis_points / 100).toLocaleString(t('it-IT','en-GB')) + '%'
      : t('Gruppo ', 'Group ') + item.vat_group;
    const label = item => item.name || t('Senza nome', 'Unnamed');
    let writing = false, sequence = 0;
    const active = token => sequence === token && stillCurrent() && dialog.open;
    const render = markup => {
      body.innerHTML = markup;
      body.scrollTop = 0;
      body.focus({preventScroll:true});
    };
    const sync = () => {
      const current = settings(), rt = current?.epson;
      manage.hidden = !(store() && C.isAdmin(BirdeskAuth.user) && rt?.enabled && rt.host && rt.serial &&
        !current.pending && !current.restore_review);
      manage.disabled = manage.hidden || $('epsonHost').value.trim() !== rt.host ||
        $('epsonSerial').value.trim().toUpperCase() !== rt.serial || $('epsonOperator').valueAsNumber !== rt.operator ||
        $('epsonCheck').disabled || $('handoverPrivate').value !== 'E';
    };

    // Keep requests on the authenticated Store and bound the time the editor
    // has to wait. After a timeout, the next operation must be a fresh read.
    async function send(path, data) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 45000);
      try {
        const response = await BirdeskAuth.fetch('/smartassist/api/epson/departments' + path, {
          method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data), signal:controller.signal
        }, {quiet:true});
        return await response.json();
      } finally { clearTimeout(timer); }
    }

    function showError(start, error, uncertain) {
      const message = uncertain
        ? t('Modifica non confermata. Rileggi il reparto prima di procedere.', 'Change unconfirmed. Read the department again before proceeding.')
        : t('Impossibile leggere i reparti. Verifica la cassa.', 'Unable to read departments. Check the till.');
      render(`<p class="checkout-warning" role="alert">${esc(t(error?.data?.error || message, message))}</p>
        <footer><button type="button" class="btn btn-secondary" id="epsonDepartmentsReload">${t('Rileggi reparti','Read departments again')}</button></footer>`);
      $('epsonDepartmentsReload').onclick = () => load(start);
    }

    async function load(start) {
      if (writing || !dialog.open || !stillCurrent()) return;
      const token = ++sequence, config = settings();
      render(`<p role="status">${t('Lettura reparti…','Reading departments…')}</p>`);
      try {
        const page = await send('', {department_start:start, revision:config.revision});
        if (!active(token)) return;
        if (page.serial !== config.epson.serial || !Array.isArray(page.departments) ||
            page.departments.some((item,i) => item?.id !== start+i || !validCode(item.id,99) || i >= 10))
          return showError(start);
        const warning = page.read_warning
          ? t(page.read_warning, 'Read only. Check the current values and refresh before changing a department.')
          : page.ready !== true && t(page.message || 'Sola lettura. Verifica lo stato della cassa.',
            'Read only. Return to registration mode after the daily close, before issuing any new receipt.');
        const canChange = item => page.ready === true && !page.read_warning && !item.issue &&
          ['service','part'].includes(item.kind) && /^[a-f0-9]{64}$/i.test(item.fingerprint);
        function list() {
          render(`${warning ? `<p class="checkout-warning" role="status">${esc(warning)}
              <button type="button" class="btn btn-secondary btn-sm" id="epsonDepartmentsReload">${t('Rileggi','Refresh')}</button></p>` : ''}
            <table aria-labelledby="epsonDepartmentsTitle">
              <thead><tr><th>${t('Reparto','Department')}</th><th>${t('IVA','VAT')}</th><th>${t('Tipo','Type')}</th><th></th></tr></thead>
              <tbody>${page.departments.map(item => `<tr>
                <th scope="row"><b>${item.id}</b> ${esc(label(item))}${item.issue ? `<small>${esc(t(item.issue,
                  [config.epson.department,config.epson.parts_department].includes(item.id) ? 'In use in checkout settings.' : 'Read only. Check the department on the till.'))}</small>` : ''}</th>
                <td data-vat="${t('IVA','VAT')}">${esc(vat(item))}</td><td>${departmentKind(item.kind)}</td>
                <td>${canChange(item) ? `<button type="button" class="btn btn-secondary btn-sm" data-dept="${item.id}"
                  aria-label="${t('Cambia tipo reparto ','Change department type ')}${item.id}">${t('Cambia','Change')}</button>` : ''}</td>
              </tr>`).join('')}</tbody>
            </table>
            <footer>
              <button type="button" class="btn btn-secondary btn-sm" id="epsonDepartmentsPrev" ${start === 1 ? 'disabled' : ''}>${t('Precedente','Previous')}</button>
              <span>${t('Pagina','Page')} ${Math.ceil(start / 10)}</span>
              <button type="button" class="btn btn-secondary btn-sm" id="epsonDepartmentsNext"
                ${page.next_department === start + 10 && start < 91 ? '' : 'disabled'}>${t('Successiva','Next')}</button>
            </footer>`);
          if (warning) $('epsonDepartmentsReload').onclick = () => load(start);
          $('epsonDepartmentsPrev').onclick = () => load(start - 10);
          $('epsonDepartmentsNext').onclick = () => load(start + 10);
          for (const item of page.departments.filter(canChange)) {
            body.querySelector(`[data-dept="${item.id}"]`).onclick = () => confirm(item);
          }
        }
        function confirm(item) {
          const kind = item.kind === 'service' ? 'part' : 'service';
          render(`<div class="checkout-dept-confirm">
            <h4>${t('Reparto','Department')} ${item.id} · ${esc(label(item))}</h4>
            <p><strong>${departmentKind(item.kind)} → ${departmentKind(kind)}</strong></p>
            <p>${t('IVA invariata','VAT unchanged')} · ${esc(vat(item))}</p>
            <p class="checkout-warning">${t('La modifica viene scritta sulla Epson e vale per tutte le postazioni che usano questa cassa.',
              'This change is written to the Epson and applies to all workstations using this till.')}</p>
            </div><footer>
              <button type="button" class="btn btn-secondary" id="epsonDepartmentCancel">${t('Annulla','Cancel')}</button>
              <button type="button" class="btn btn-primary" id="epsonDepartmentConfirm">${t('Conferma sulla cassa','Confirm on till')}</button>
            </footer>`);
          $('epsonDepartmentCancel').onclick = () => {
            list();
            body.querySelector(`[data-dept="${item.id}"]`).focus();
          };
          $('epsonDepartmentConfirm').onclick = async event => {
            if (writing || !active(token) || event.detail > 1 || settings() !== config || manage.disabled) return;
            writing = close.disabled = true;
            const update = ++sequence;
            invalidate();
            render(`<p role="status">${t('Scrittura e verifica del reparto…','Writing and verifying department…')}</p>`);
            try {
              const result = await send('/change', {department:item.id, revision:config.revision, fingerprint:item.fingerprint, kind, confirmed:true});
              if (!active(update)) return;
              if (result.verified !== true || result.department !== item.id || result.serial !== page.serial || result.kind !== kind)
                return showError(start, null, true);
              render(`<p role="status"><strong>${t('Reparto verificato','Department verified')} · ${item.id} · ${esc(label(item))} · ${departmentKind(kind)}</strong></p>
                <p>${t('Per usarlo in SmartAssist, selezionalo nelle opzioni e salva.', 'To use it in SmartAssist, select it in settings and save.')}</p>
                <footer><button type="button" class="btn btn-primary" id="epsonDepartmentRefresh">${t('Leggi cassa','Read till')}</button></footer>`);
              $('epsonDepartmentRefresh').onclick = () => { dialog.close(); refreshCodes(); };
            } catch (error) {
              if (active(update)) showError(start, error, true);
            } finally { writing = close.disabled = false; }
          };
        }
        list();
      } catch (error) {
        if (active(token)) showError(start, error, false);
      }
    }

    manage.onclick = () => {
      sync();
      if (manage.disabled || dialog.open || !stillCurrent()) return;
      $('epsonDepartmentsSerial').textContent = t('Matricola ', 'Serial ') + settings().epson.serial;
      dialog.showModal();
      load(1);
    };
    close.onclick = () => dialog.close();
    dialog.addEventListener('keydown', event => event.stopPropagation());
    dialog.addEventListener('cancel', event => { if (writing) event.preventDefault(); });
    dialog.addEventListener('close', () => {
      if (!dialog.open) { ++sequence; body.replaceChildren(); }
    });
    return {sync, open:() => dialog.open};
  }

  function bindSettings(stillCurrent, singleSubmission) {
    const form = $('handoverSettingsForm');
    if (!form) return;
    const feedback = $('handoverSettingsFeedback'), details = $('handoverSettings');
    const privateChoice = $('handoverPrivate'), businessChoice = $('handoverBusiness');
    const code = $('handoverVatCode'), rate = $('handoverVatPercent');
    const printer = $('epsonConfig'), serial = $('epsonSerial'), host = $('epsonHost');
    const service = $('epsonDepartment'), parts = $('epsonPartsDepartment');
    const check = $('epsonCheck'), more = $('epsonMore'), status = $('epsonStatus');
    const codes = printer && tillCodes();
    let config, checking = false, saving = false, changed = false, autoSerial = '', readRevision = 0;
    const departments = printer && departmentEditor(stillCurrent, () => config, () => {
      ++readRevision;
      codes.clear();
      status.dataset.state = '';
      status.textContent = t('Rileggi la cassa per aggiornare i reparti.', 'Read the till again to refresh departments.');
    }, () => readTill(1));
    const easyfatt = () => [privateChoice.value, businessChoice.value].some(k => k === 'B' || k === 'I');
    const sync = () => {
      $('handoverTax').disabled = $('handoverTax').hidden = !easyfatt();
      if (printer) {
        printer.disabled = printer.hidden = privateChoice.value !== 'E';
        departments.sync();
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
        if (host.value !== rt.host || serial.value !== rt.serial) {
          codes.clear();
          status.textContent = '';
        }
        host.value = rt.host || '';
        serial.value = rt.serial || '';
        serial.setCustomValidity('');
        autoSerial = '';
        const configured = Boolean(rt.host || rt.enabled);
        $('epsonOperator').value = configured ? rt.operator || '' : '';
        service.value = configured ? rt.department || '' : '';
        parts.value = configured ? rt.parts_department || '' : '';
        $('epsonCashIndex').value = configured ? rt.cash_index ?? '' : '';
        $('epsonCardIndex').value = configured ? rt.card_index || '' : '';
        $('epsonEnforceDepartmentKind').checked = rt.enforce_department_kind !== false;
        codes.render();
        const migration = rt.enabled && !printerReady(rt);
        $('epsonMigration').hidden = !migration;
        $('easyfattOpen').checked = Boolean(config.easyfatt_open);
        $('epsonRestoreConfirmed').checked = false;
        reviewPending(config.pending, stillCurrent, singleSubmission);
        if (migration) $('epsonBadge').hidden = false;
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
        if (stillCurrent() && !departments.open() && !checking && !saving && !changed && config === current && result.handover) {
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
      if (event.target === host || event.target === serial) {
        ++readRevision;
        status.textContent = '';
        serial.setCustomValidity('');
        if (event.target === host && autoSerial && autoSerial === serial.value) serial.value = '';
        autoSerial = '';
        codes.clear(event.target === host);
      }
      if (event.target === $('epsonEnforceDepartmentKind')) codes.render();
      else if (printer?.contains(event.target) && event.target.tagName === 'INPUT') codes.sync();
      sync();
    });
    async function readTill(start) {
      if (!start || checking || saving || departments.open() || !host.reportValidity() || !serial.reportValidity()) return;
      checking = check.disabled = more.disabled = $('handoverSettingsSave').disabled = true;
      departments.sync();
      const revision = ++readRevision;
      if (start === 1) codes.clear();
      const address = host.value, expected = serial.value.trim().toUpperCase();
      status.dataset.state = '';
      status.textContent = t('Verifica in corso…', 'Checking…');
      try {
        const result = await api('epson/check', start === 1 ? {host:address} : {host:address, department_start:start});
        if (!stillCurrent() || revision !== readRevision || host.value !== address || expected !== serial.value.trim().toUpperCase()) return;
        const mismatch = expected && result.serial && result.serial !== expected;
        status.dataset.state = result.ready && !mismatch && !result.read_warning ? 'ok' : 'error';
        if (mismatch) {
          codes.clear();
          status.textContent = t('Matricola diversa da quella impostata. Verifica la stampante.', 'Different serial number. Check the printer.');
          serial.setCustomValidity(status.textContent);
          return;
        }
        if (!expected && result.serial && result.ready) {
          autoSerial = serial.value = result.serial;
          changed = true;
        }
        codes.append(result, start);
        const state = result.ready ? t('Stampante pronta.', 'Printer ready.')
          : t(result.message || 'Stampante non pronta.', 'Printer not ready. Check the till.');
        status.textContent = result.read_warning
          ? state + ' ' + t(result.read_warning, 'Some codes could not be read. Check the till before issuing a receipt.')
          : state;
      } catch (error) {
        if (stillCurrent() && revision === readRevision) {
          status.dataset.state = 'error';
          status.textContent = t(error.data?.error || error.message, 'Cannot read the till. Check the address and connection.');
        }
      } finally {
        checking = check.disabled = more.disabled = false;
        if (stillCurrent()) {
          $('handoverSettingsSave').disabled = false;
          departments.sync();
        }
      }
    }
    check?.addEventListener('click', () => readTill(1));
    more?.addEventListener('click', () => readTill(codes.next));

    form.addEventListener('submit', singleSubmission(async () => {
      if (checking || saving || form.hidden || departments?.open()) return;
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
          department:enabled ? service.valueAsNumber : old.department || 1,
          parts_department:enabled ? parts.valueAsNumber : old.parts_department || 0,
          enforce_department_kind:enabled ? $('epsonEnforceDepartmentKind').checked : old.enforce_department_kind !== false,
          cash_index:enabled ? $('epsonCashIndex').valueAsNumber : old.cash_index ?? null,
          card_index:enabled ? $('epsonCardIndex').valueAsNumber : old.card_index || 0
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

  return {settings, bindSettings, pendingLabel, options, autoOpen, allocation, printerReady,
    openInvoice:(xml, encode) => command('open', xml, encode),
    busy:() => Boolean(currentCommand), suspend:() => currentCommand?.({status:'cancelled'})};
})();
