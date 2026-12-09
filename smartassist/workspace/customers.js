/* One customer directory shared by repairs and remote support. */
window.BirdeskCustomers = (function () {
  'use strict';
  const id = x => document.getElementById(x);
  const api = (path, method, body) => BirdeskAuth.request('/smartassist/api' + path, method, body);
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

  function suspend() { original = null; version++; }
  return { init, open, suspend };
})();
