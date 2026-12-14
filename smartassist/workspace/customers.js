/* One customer directory shared by repairs and remote support. */
window.BirdeskCustomers = (function () {
  'use strict';
  const id = x => document.getElementById(x);
  const api = (path, method, body) => BirdeskAuth.request('/smartassist/api' + path, method, body);
  const remote = (path, method, body) => BirdeskAuth.request('/birdesk/v2' + path, method, body);
  const isEn = () => window.BirdeskI18n?.get?.() === 'en';
  const tr = (key, fb, vars) => (typeof window !== 'undefined' && window.BirdeskI18n?.t?.(key, vars)) || fb;
  let original = null;
  let version = 0;

  function init() {
    const heading = id('customersView').querySelector('.table-card>div');
    const add = document.createElement('button');
    add.className = 'btn btn-primary btn-sm';
    add.type = 'button';
    add.textContent = tr('btn_new_customer', '＋ Nuovo cliente');
    add.setAttribute('data-i18n', 'btn_new_customer');
    add.id = 'newCustomerButton';
    add.addEventListener('click', () => open(null));
    heading.append(add);

    const wrapper = document.createElement('div');
    wrapper.innerHTML = `<div class="modal-overlay" id="customerEditModal" role="dialog" aria-modal="true" aria-labelledby="customerEditTitle"><div class="modal large"><div class="modal-header"><h3 id="customerEditTitle" data-i18n="cm_title">Anagrafica cliente</h3><button class="modal-close" type="button" data-action="close-modal" data-modal="customerEditModal" data-i18n-aria="btn_close" aria-label="Chiudi">×</button></div><div class="modal-body"><form id="customerEditForm"><input type="hidden" id="customerId"><div class="form-grid"><div class="form-group"><label for="customerType" data-i18n="cm_type">Tipo cliente</label><select id="customerType"><option value="Privato" data-i18n="type_privato">Privato</option><option value="Azienda" data-i18n="badge_biz_short">Azienda</option></select></div><div class="form-group"><label for="customerName" data-i18n="cm_name">Nominativo / Ragione sociale</label><input id="customerName" required maxlength="250"></div><div class="form-group"><label for="customerMobile" data-i18n="cm_mobile">Cellulare</label><input id="customerMobile" type="tel" maxlength="50"></div><div class="form-group"><label for="customerPhone" data-i18n="cm_phone">Telefono fisso</label><input id="customerPhone" type="tel" maxlength="50"></div><div class="form-group"><label for="customerEmail" data-i18n="cm_email">Email</label><input id="customerEmail" type="email" maxlength="250"></div><div class="form-group"><label for="customerCity" data-i18n="cm_city">Città</label><input id="customerCity" maxlength="250"></div><div class="form-group full-width"><label for="customerAddress" data-i18n="cm_address">Indirizzo</label><input id="customerAddress" maxlength="500"></div><div class="form-group"><label for="customerFiscalCode" data-i18n="cm_cf">Codice fiscale</label><input id="customerFiscalCode" maxlength="30"></div><div class="form-group"><label for="customerVat" data-i18n="cm_vat">Partita IVA</label><input id="customerVat" maxlength="30"></div><div class="form-group full-width"><label for="customerNotes" data-i18n="cm_notes">Note per il laboratorio e l’assistenza</label><textarea id="customerNotes" rows="3" maxlength="10000"></textarea></div><div class="form-group full-width" id="customerDaneaGroup"><label for="customerDaneaCode" data-i18n="cm_danea">Collega un codice cliente Danea esistente (facoltativo)</label><input id="customerDaneaCode" maxlength="128" data-i18n-ph="cm_danea_ph" placeholder="Inserisci solo il codice verificato in Easyfatt"><p class="field-help" data-i18n="cm_danea_help">L’ID SmartAssist resta invariato. Un campo vuoto lascia invariato il collegamento Danea esistente.</p></div></div><div class="modal-footer"><button class="btn btn-primary" type="submit" id="customerSave" data-i18n="cm_save">Salva anagrafica</button></div><p id="customerEditError" class="form-error" role="alert"></p></form></div></div></div>`;
    id('workspace').append(wrapper);
    window.BirdeskI18n?.applyDom?.(wrapper);
    const area = document.createElement('section');
    area.id = 'customerDeviceLinks';
    id('customerEditForm').before(area);
    id('customerEditForm').addEventListener('submit', save);
    document.addEventListener('click', e => {
      const b = e.target.closest('[data-customer-edit]');
      if (b) open(b.dataset.customerEdit);
      const report = e.target.closest('[data-customer-report]');
      if (report) BirdeskWorkspace.openCustomerReport({ id: report.dataset.customerReport, name: report.dataset.customerName });
    });
  }

  const fields = { customerType: 'customer_type', customerName: 'name', customerMobile: 'mobile', customerPhone: 'phone', customerEmail: 'email', customerCity: 'city', customerAddress: 'address', customerFiscalCode: 'fiscal_code', customerVat: 'vat_no', customerNotes: 'notes' };

  async function open(customerId) {
    const requestVersion = ++version;
    try {
      const data = customerId ? await api('/customers/' + encodeURIComponent(customerId)) : null;
      if (requestVersion !== version || !BirdeskAuth.authenticated) return;
      original = data;
      id('customerEditForm').reset();
      id('customerEditError').textContent = '';
      id('customerId').value = original?.id || '';
      id('customerEditTitle').textContent = original
        ? tr('cm_title_edit', 'Modifica cliente · ' + original.id, { id: original.id })
        : tr('cm_title_new', 'Nuova anagrafica cliente');
      for (const [field, key] of Object.entries(fields)) {
        id(field).value = original?.[key] || (key === 'customer_type' ? 'Privato' : '');
      }
      id('customerDaneaCode').value = '';
      id('customerDaneaGroup').hidden = !BirdeskCore.isAdmin(BirdeskAuth.user);
      directory(id('customerDeviceLinks'), original, {
        use(deviceId) {
          if (!original) return;
          const dirty = Object.entries(fields).some(([field, key]) =>
            id(field).value !== (original[key] || (key === 'customer_type' ? 'Privato' : ''))) || id('customerDaneaCode').value.trim();
          if (dirty && !confirm(isEn() ? 'Leave without saving customer edits?' : 'Passare alla teleassistenza senza salvare le modifiche all’anagrafica?')) return;
          const { id: customerId, name: customerName } = original;
          BirdeskWorkspace.closeModal('customerEditModal');
          BirdeskWorkspace.fromRecord({ customerId, customerName, deviceId });
        },
        refresh: () => loadCustomers()
      });
      BirdeskWorkspace.openModal('customerEditModal');
    } catch (e) { BirdeskWorkspace.notify(e.message, 'error'); }
  }

  async function save(e) {
    e.preventDefault();
    const finish = BirdeskCore.beginSubmission(id('customerEditForm')); if (!finish) return;
    id('customerSave').disabled = true;
    id('customerEditError').textContent = '';
    try {
      const payload = { ...(original || {}) };
      for (const [field, key] of Object.entries(fields)) payload[key] = id(field).value.trim();
      const customerId = id('customerId').value;
      const saved = await api(customerId ? '/customers/' + encodeURIComponent(customerId) : '/customers', customerId ? 'PUT' : 'POST', payload);
      const key = saved.id || customerId;
      const daneaCode = id('customerDaneaCode').value.trim();
      let note = tr('cm_saved', 'Anagrafica salvata.');
      if (daneaCode && BirdeskCore.isAdmin(BirdeskAuth.user)) {
        try {
          await BirdeskAuth.request('/birdesk/v2/customers/' + encodeURIComponent(key) + '/external/danea', 'PUT', { code: daneaCode });
          note += tr('cm_danea_ok', ' Collegamento Danea aggiornato.');
        } catch {
          note += tr('cm_danea_err', ' Collegamento Danea non salvato: verifica il codice e riprova.');
        }
      }
      BirdeskWorkspace.closeModal('customerEditModal');
      BirdeskWorkspace.notify(note);
      await loadCustomers();
    } catch (error) { id('customerEditError').textContent = error.message; }
    finally { finish(); id('customerSave').disabled = false; }
  }

  // An unversioned save can claim a free ID but may not move it to another
  // customer. Reassignment always requires seeing and confirming its latest owner.
  async function changeLink(deviceId, customer, prior, current) {
    const en = isEn(), url = '/devices/' + encodeURIComponent(deviceId);
    const update = revision => remote(url + '/customer', 'PUT', {
      customer_id: customer?.id || null, expected_revision: revision
    });
    if (!customer) {
      if (!prior?.customer_id || !current()) return false;
      if (!confirm(en
        ? `Unlink ${deviceId} from ${prior.customer_name || prior.customer_id}? History will be kept.`
        : `Scollegare ${deviceId} da ${prior.customer_name || prior.customer_id}? Lo storico resterà invariato.`)) return false;
      await update(prior.revision);
      return true;
    }
    try { await update(undefined); }
    catch (e) {
      if (e.status !== 409 || !current()) throw e;
      const owner = await remote(url);
      if (!current()) return false;
      if (owner.customer_id === customer.id) return true;
      if (!owner.customer_id || !Number.isInteger(owner.revision)) throw e;
      const from = owner.customer_name || owner.customer_id;
      if (!confirm(en
        ? `ID ${deviceId} belongs to ${from}. Move it to ${customer.name}? Past sessions will stay with the original customer.`
        : `L’ID ${deviceId} è associato a ${from}. Spostarlo su ${customer.name}? Le sessioni passate resteranno al cliente originale.`)) return false;
      await update(owner.revision);
    }
    return true;
  }

  function directory(node, customer, { input, use, refresh, prefill = false }) {
    node.replaceChildren();
    node.hidden = !customer;
    if (!customer) return;
    const en = isEn(), local = BirdeskCore.localStore(BirdeskAuth.capabilities);
    const modal = !input;
    node.className = 'customer-device-links';
    node.innerHTML = `<div class="device-links-head">
        <strong>${en ? 'Linked PCs' : 'PC associati'}</strong>
        ${modal ? `<button class="btn btn-secondary btn-sm" type="button" id="customerRemote">${en ? 'Remote support' : 'Teleassistenza'} →</button>` : ''}
      </div>
      <div class="device-links-save">
        ${modal ? `<input type="text" autocomplete="off" spellcheck="false" maxlength="64" ${local ? 'inputmode="numeric"' : ''} id="customerDeviceId" placeholder="${en ? 'Birdesk ID' : 'ID Birdesk'}" aria-label="${en ? 'Birdesk ID' : 'ID Birdesk'}">` : ''}
        <button type="button" class="btn btn-secondary btn-sm" data-link-device>${en ? 'Link ID' : 'Associa ID'}</button>
        <span class="field-help">${en ? 'Only Link ID saves this ID. Connecting does not save it.' : 'Il collegamento si salva solo con «Associa ID». Puoi connetterti anche senza salvarlo.'}</span>
      </div>
      <div role="status" aria-live="polite" class="device-links-status"></div>
      <div class="device-links-list"></div>`;
    const list = node.querySelector('.device-links-list');
    const status = node.querySelector('.device-links-status');
    const saveButton = node.querySelector('[data-link-device]');
    const current = () => status.isConnected && BirdeskAuth.authenticated;
    const message = (text, error = false) => {
      status.textContent = text;
      status.classList.toggle('form-error', error);
    };
    if (modal) {
      input = id('customerDeviceId');
      input.oninput = () => message('');
      input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); saveButton.click(); } };
      input.onpaste = e => {
        e.preventDefault();
        try {
          input.value = BirdeskCore.pastedSupportId(e.clipboardData?.getData('text/plain'), local).id;
          message('');
        } catch (e) { input.value = ''; message(e.message, true); }
      };
      id('customerRemote').onclick = () => {
        try { use(input.value.trim() ? BirdeskCore.supportId(input.value, local) : ''); }
        catch (e) { message(e.message, true); }
      };
    }
    let loading = 0, busy = false;
    async function reload(autofill) {
      const token = ++loading;
      try {
        const rows = await remote('/customers/' + encodeURIComponent(customer.id) + '/devices');
        if (!current() || token !== loading) return;
        node.querySelector('.device-links-head strong').textContent = (en ? 'Linked PCs' : 'PC associati') + ' · ' + rows.length;
        list.replaceChildren();
        for (const row of rows) {
          const line = document.createElement('div');
          line.innerHTML = `<button type="button" class="text-button" data-use-device></button><button type="button" class="text-button" data-unlink-device>${en ? 'Unlink' : 'Scollega'}</button>`;
          const pick = line.firstElementChild;
          pick.textContent = [row.alias || row.hostname, row.id].filter(Boolean).join(' · ');
          pick.title = en ? 'Use ID' : 'Usa ID';
          pick.onclick = () => { if (!busy) use(row.id); };
          line.lastElementChild.onclick = () => change(row);
          list.append(line);
        }
        if (autofill && !busy && rows.length === 1 && !input.value) input.value = rows[0].id;
      } catch {
        if (current() && token === loading) list.textContent = en ? 'Could not load linked IDs.' : 'Impossibile caricare gli ID associati.';
      }
    }
    async function change(prior) {
      if (busy || !current()) return;
      busy = true;
      saveButton.disabled = true;
      message('');
      try {
        const device = prior?.id || BirdeskCore.supportId(input.value, local);
        if (!await changeLink(device, prior ? null : customer, prior, current) || !current()) return;
        if ((modal && !prior) || (prior && input.value === device)) {
          input.value = '';
          input.dispatchEvent(new Event('input'));
        }
        message(prior ? (en ? 'ID unlinked.' : 'ID scollegato.') : (en ? 'ID linked.' : 'ID associato.'));
        await reload(false);
        if (current()) await refresh();
      } catch (e) {
        if (!current()) return;
        message(e.status === 404 && !local
          ? (en ? 'Check that this ID is registered on the server.' : 'Verifica che questo ID sia registrato sul server.')
          : e.message, true);
        if (e.status === 409) await reload(false);
      } finally { busy = false; saveButton.disabled = false; }
    }
    saveButton.onclick = () => change(null);
    reload(prefill);
  }

  function suspend() { original = null; version++; id('customerDeviceLinks')?.replaceChildren(); }
  return { init, open, suspend, directory, changeLink };
})();
