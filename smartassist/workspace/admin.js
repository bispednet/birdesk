/* Administrator account and accounting controls; role enforcement belongs to the server. */
window.BirdeskAdmin = (function () {
  'use strict';
  const esc = BirdeskCore.escape;
  const id = x => document.getElementById(x);
  const request = (path, method, body) => BirdeskAuth.request('/birdesk/v1' + path, method, body);
  const tr = (key, fb, vars) => (typeof window !== 'undefined' && window.BirdeskI18n?.t?.(key, vars)) || fb;
  const isEn = () => typeof window !== 'undefined' && window.BirdeskI18n?.get?.() === 'en';
  let users = [];

  function init() {
    const area = document.createElement('div');
    area.innerHTML = `
      <div class="modal-overlay" id="userModal" role="dialog" aria-modal="true" aria-labelledby="userModalTitle"><div class="modal"><div class="modal-header"><h3 id="userModalTitle" data-i18n="adm_modal_new">Account tecnico</h3><button type="button" class="modal-close" data-action="close-modal" data-modal="userModal" data-i18n-aria="btn_close" aria-label="Chiudi">×</button></div><div class="modal-body"><form id="userForm"><input type="hidden" id="userEditId"><div class="form-group"><label for="userEditName" data-i18n="auth_username">Nome utente</label><input id="userEditName" required maxlength="100" autocomplete="off"></div><div class="form-group"><label for="userEditEmail" data-i18n="cm_email">Email</label><input id="userEditEmail" type="email" maxlength="250"></div><div class="form-group" id="userPasswordGroup"><label for="userEditPassword" data-i18n="adm_pw_init">Password iniziale (almeno 14 caratteri)</label><input id="userEditPassword" type="password" minlength="14" autocomplete="new-password"></div><div class="form-grid"><div class="form-group"><label for="userEditRole" data-i18n="adm_col_role">Ruolo</label><select id="userEditRole"><option value="technician" data-i18n="adm_role_tech">Tecnico</option><option value="admin" data-i18n="adm_role_admin">Amministratore</option></select></div><div class="form-group" id="userStatusGroup"><label for="userEditStatus" data-i18n="adm_acc_status">Stato account</label><select id="userEditStatus"><option value="1" data-i18n="adm_active">Attivo</option><option value="0" data-i18n="adm_disabled">Disattivato</option></select></div></div><p class="field-help" data-i18n="adm_role_help">I tecnici Bisped accedono alle anagrafiche e ai propri interventi. Gli amministratori gestiscono gli account e la fatturazione di tutti i tecnici.</p><div class="modal-footer"><button type="submit" id="userSave" class="btn btn-primary" data-i18n="adm_save_user">Salva account</button></div><p id="userError" class="form-error" role="alert"></p></form></div></div></div>
      <div class="modal-overlay" id="daneaModal" role="dialog" aria-modal="true" aria-labelledby="daneaModalTitle"><div class="modal"><div class="modal-header"><h3 id="daneaModalTitle">Esporta in Danea Easyfatt</h3><button type="button" class="modal-close" data-action="close-modal" data-modal="daneaModal" data-i18n-aria="btn_close" aria-label="Chiudi">×</button></div><div class="modal-body"><p id="daneaSummary"></p><form id="daneaForm"><div class="form-grid"><div class="form-group"><label for="daneaDocumentType">Tipo di documento</label><select id="daneaDocumentType"><option value="G">Rapporto di intervento</option><option value="L">Pro forma</option><option value="I">Fattura</option></select></div><div class="form-group"><label for="daneaDocumentDate">Data documento</label><input id="daneaDocumentDate" type="date" required></div><div class="form-group"><label for="daneaVatCode">Codice IVA presente in Easyfatt</label><input id="daneaVatCode" type="text" required maxlength="20" placeholder="Codice della tua tabella IVA"></div><div class="form-group"><label for="daneaVatPercent">Aliquota IVA (%)</label><input id="daneaVatPercent" type="number" min="0" max="100" step="0.01" required value="22"></div></div><label class="check-label"><input id="daneaPricesIncludeVat" type="checkbox">Le tariffe includono l’IVA</label><label class="check-label"><input id="daneaIncludeNotes" type="checkbox">Includi note del consuntivo nei documenti cliente</label><p class="field-help">Vengono esportati solo gli interventi selezionati, confermati e associati a un cliente. Controlla l’anteprima in Easyfatt.</p><div class="modal-footer"><button class="btn btn-primary" type="submit" id="daneaCreate">Genera XML Easyfatt</button></div><p id="daneaError" class="form-error" role="alert"></p></form></div></div></div>`;
    id('workspace').append(area);
    window.BirdeskI18n?.applyDom?.(area);
    id('userForm').addEventListener('submit', saveUser);
    id('daneaForm').addEventListener('submit', exportDanea);
    document.addEventListener('click', e => {
      const button = e.target.closest('[data-admin-action]'); if (!button) return;
      if (!BirdeskCore.isAdmin(BirdeskAuth.user)) return;
      if (button.dataset.adminAction === 'new-user') openUser(null);
      if (button.dataset.adminAction === 'edit-user') openUser(users.find(u => (u.guid || u.id) === button.dataset.id));
      if (button.dataset.adminAction === 'danea-export') openDanea();
      if (button.dataset.adminAction === 'download-danea') downloadDanea(button.dataset.exportId);
    });
  }

  async function loadUsers(account) {
    const box = id('adminUsers'); if (!box || !BirdeskCore.isAdmin(account)) return;
    box.hidden = false;
    try {
      const data = await request('/users');
      users = Array.isArray(data) ? data : data.items || [];
      box.innerHTML = `<div class="section-heading"><div><h2>${esc(tr('adm_users_title', 'Tecnici e accessi'))}</h2><p>${esc(tr('adm_users_sub', 'Un account per il gestionale e il client tecnico.'))}</p></div><button class="btn btn-primary" type="button" data-admin-action="new-user">${esc(tr('adm_new_user', '＋ Nuovo tecnico'))}</button></div><div class="table-responsive"><table><thead><tr><th>${esc(tr('adm_col_tech', 'Tecnico'))}</th><th>${esc(tr('adm_col_role', 'Ruolo'))}</th><th>${esc(tr('adm_col_status', 'Stato'))}</th><th class="text-right">${esc(tr('th_actions', 'Azioni'))}</th></tr></thead><tbody>${users.map(u => `<tr><td><strong>${esc(u.name || u.username)}</strong><span class="subline">${esc(u.email || '')}</span></td><td>${esc(BirdeskCore.isAdmin(u) ? tr('adm_role_admin', 'Amministratore') : tr('adm_role_tech', 'Tecnico'))}</td><td><span class="status-pill ${u.status === 0 || u.active === false ? 'offline' : 'online'}">${esc(u.status === 0 || u.active === false ? tr('adm_disabled', 'Disattivato') : tr('adm_active', 'Attivo'))}</span></td><td class="text-right"><button class="btn btn-secondary btn-sm" type="button" data-admin-action="edit-user" data-id="${esc(u.guid || u.id)}">${esc(tr('adm_edit_user', 'Modifica account'))}</button></td></tr>`).join('')}</tbody></table></div><p class="table-footnote">${esc(tr('adm_users_note', 'Gli account disattivati perdono l’accesso. L’amministratore non può rimuovere il proprio accesso amministrativo.'))}</p>`;
    } catch (e) { box.innerHTML = `<div class="section-heading"><h2>${esc(tr('adm_users_title', 'Tecnici e accessi'))}</h2></div><p>${esc(e.message)}</p>`; }
  }

  function openUser(user) {
    if (!BirdeskCore.isAdmin(BirdeskAuth.user)) return;
    id('userForm').reset(); id('userError').textContent = '';
    id('userModalTitle').textContent = user ? tr('adm_modal_edit', 'Modifica account tecnico') : tr('adm_modal_new', 'Nuovo account tecnico');
    id('userEditId').value = user ? (user.guid || user.id) : '';
    id('userEditName').value = user?.name || user?.username || '';
    id('userEditEmail').value = user?.email || '';
    id('userEditRole').value = BirdeskCore.isAdmin(user) ? 'admin' : 'technician';
    id('userEditStatus').value = user?.status === 0 || user?.active === false ? '0' : '1';
    const self = Boolean(user && (user.id === BirdeskAuth.user?.id || (user.guid && user.guid === BirdeskAuth.user?.guid)));
    id('userEditRole').disabled = self;
    id('userEditStatus').disabled = self;
    id('userPasswordGroup').hidden = Boolean(user);
    id('userEditPassword').required = !user;
    id('userStatusGroup').hidden = !user;
    BirdeskWorkspace.openModal('userModal');
  }

  async function saveUser(e) {
    e.preventDefault(); const finish = BirdeskCore.beginSubmission(id('userForm')); if (!finish) return;
    const button = id('userSave'); button.disabled = true; id('userError').textContent = '';
    try {
      const userId = id('userEditId').value;
      const payload = { name: id('userEditName').value.trim(), email: id('userEditEmail').value.trim(), is_admin: id('userEditRole').value === 'admin' };
      if (userId) payload.status = Number(id('userEditStatus').value); else payload.password = id('userEditPassword').value;
      await request(userId ? '/users/' + encodeURIComponent(userId) : '/users', userId ? 'PATCH' : 'POST', payload);
      id('userEditPassword').value = '';
      BirdeskWorkspace.closeModal('userModal');
      BirdeskWorkspace.notify(tr('adm_user_saved', 'Account tecnico salvato.'));
      await loadUsers(BirdeskAuth.user);
    } catch (error) { id('userError').textContent = error.message; } finally { finish(); button.disabled = false; }
  }

  async function downloadDanea(exportId) {
    try { await request('/auth/me'); BirdeskWorkspace.download('/birdesk/v2/billing/exports/' + encodeURIComponent(exportId) + '/xml', 'birdesk-easyfatt-' + exportId + '.xml'); }
    catch (error) { BirdeskWorkspace.notify(error.message, 'error'); }
  }

  let selectedSessions = [];
  function openDanea() {
    if (!BirdeskCore.isAdmin(BirdeskAuth.user)) return;
    selectedSessions = [...document.querySelectorAll('[data-billing-session]:checked')].map(n => n.dataset.billingSession);
    if (!selectedSessions.length) {
      BirdeskWorkspace.notify(isEn() ? 'Select at least one confirmed session to export.' : 'Seleziona almeno un intervento confermato da esportare.', 'error');
      return;
    }
    id('daneaForm').reset(); id('daneaError').textContent = '';
    id('daneaDocumentDate').value = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' }).format(new Date());
    id('daneaSummary').textContent = isEn() ? `${selectedSessions.length} sessions selected. One document per customer.` : `${selectedSessions.length} interventi selezionati. Un documento per cliente.`;
    BirdeskWorkspace.openModal('daneaModal');
  }

  async function exportDanea(e) {
    e.preventDefault(); const finish = BirdeskCore.beginSubmission(id('daneaForm')); if (!finish) return;
    const button = id('daneaCreate'); button.disabled = true; id('daneaError').textContent = '';
    try {
      const result = await BirdeskAuth.request('/birdesk/v2/billing/exports/danea', 'POST', { session_ids: selectedSessions, document_date: id('daneaDocumentDate').value, document_type: id('daneaDocumentType').value, vat_code: id('daneaVatCode').value.trim(), vat_percent: Number(id('daneaVatPercent').value), prices_include_vat: id('daneaPricesIncludeVat').checked, include_billing_notes: id('daneaIncludeNotes').checked });
      BirdeskWorkspace.download('/birdesk/v2/billing/exports/' + encodeURIComponent(result.id) + '/xml', `birdesk-easyfatt-${id('daneaDocumentDate').value}-${result.id}.xml`);
      BirdeskWorkspace.closeModal('daneaModal');
      BirdeskWorkspace.notify(isEn() ? `Easyfatt XML generated: ${result.document_count} documents, ${result.session_count} sessions.` : `XML Easyfatt generato: ${result.document_count} documenti, ${result.session_count} interventi.`);
      BirdeskWorkspace.switchView('reports');
    } catch (error) {
      id('daneaError').textContent = error.message + (isEn() ? ' Verify that sessions are confirmed and not yet exported.' : ' Verifica che gli interventi siano confermati e non già esportati.');
    } finally { finish(); button.disabled = false; }
  }

  function suspend() { users = []; selectedSessions = []; }
  return { init, loadUsers, suspend };
})();
