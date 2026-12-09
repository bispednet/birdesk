/* Requests entered by customers on the public portal; no automatic sending. */
window.BirdeskInbox = (function () {
  'use strict';
  const esc = BirdeskCore.escape;
  const id = x => document.getElementById(x);
  const api = (path, method, body) => BirdeskAuth.request('/birdesk/v1' + path, method, body);
  const tr = (key, fb, vars) => (typeof window !== 'undefined' && window.BirdeskI18n?.t?.(key, vars)) || fb;

  const statusKeys = ['new', 'in_progress', 'waiting_customer', 'resolved', 'closed'];
  const statusLabel = (s) => tr('tk_st_' + s, ({ new: 'Nuova', in_progress: 'In lavorazione', waiting_customer: 'In attesa del cliente', resolved: 'Risolta', closed: 'Chiusa' })[s] || s);
  const priorityLabel = (p) => tr('tk_pr_' + (p || 'normal'), ({ low: 'Bassa', normal: 'Normale', high: 'Alta', urgent: 'Urgente' })[p] || p || 'Normale');

  let current = null, requests = [], openVersion = 0;
  let page = 0, total = 0, hasMore = false, loadVersion = 0, searchTimer = null;
  const pageSize = 50;
  const en = () => window.BirdeskI18n?.get?.() === 'en';

  function renderShell() {
    const oldSearch = id('ticketSearch')?.value || '';
    const oldFilter = id('ticketFilter')?.value || 'open';
    id('ticketsView').innerHTML = `<section class="panel inbox-list"><div class="section-heading"><div><h2>${esc(tr('tk_heading', 'Richieste dal portale clienti'))}</h2><p>${esc(tr('tk_sub', 'Il punto di partenza per le nuove assistenze.'))}</p></div><div class="inbox-controls"><label class="sr-only" for="ticketSearch">${en() ? 'Search requests' : 'Cerca richieste'}</label><input id="ticketSearch" type="search" maxlength="200" placeholder="${en() ? 'Name, subject, email or number…' : 'Nome, oggetto, email o numero…'}"><label class="sr-only" for="ticketFilter">${esc(tr('tk_state_lbl', 'Stato richieste'))}</label><select id="ticketFilter"><option value="open">${esc(tr('tk_f_open', 'Aperte'))}</option><option value="all">${esc(tr('tk_f_all', 'Tutte'))}</option><option value="closed">${esc(tr('tk_f_closed', 'Risolte e chiuse'))}</option></select></div></div><div class="table-responsive"><table><thead><tr><th>${esc(tr('tk_col_req', 'Richiesta'))}</th><th>${esc(tr('tk_col_cust', 'Cliente / Contatto'))}</th><th>${esc(tr('tk_col_recv', 'Ricevuta'))}</th><th>${esc(tr('tk_col_prio', 'Priorità'))}</th><th>${esc(tr('tk_col_state', 'Stato'))}</th><th>${esc(tr('th_actions', 'Azioni'))}</th></tr></thead><tbody id="ticketRows"><tr><td colspan="6">${esc(tr('tk_loading', 'Caricamento richieste…'))}</td></tr></tbody></table></div><div class="inbox-pagination"><span id="ticketPageInfo" role="status" aria-live="polite"></span><button type="button" class="btn btn-secondary btn-sm" id="ticketsPrevious">${en() ? 'Previous' : 'Precedenti'}</button><button type="button" class="btn btn-secondary btn-sm" id="ticketsNext">${en() ? 'Next' : 'Successive'}</button></div></section>`;
    id('ticketSearch').value = oldSearch; id('ticketFilter').value = oldFilter;
    id('ticketFilter').addEventListener('change', () => { page = 0; load(); });
    id('ticketSearch').addEventListener('input', () => { clearTimeout(searchTimer); page = 0; searchTimer = setTimeout(load, 200); });
    id('ticketsPrevious').addEventListener('click', () => { if (page > 0) { page--; load(); } });
    id('ticketsNext').addEventListener('click', () => { if (hasMore) { page++; load(); } });
  }

  function renderModal() {
    let wrap = document.getElementById('ticketModalWrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.id = 'ticketModalWrap';
      id('workspace').append(wrap);
    }
    wrap.innerHTML = `<div class="modal-overlay" id="ticketModal" role="dialog" aria-modal="true" aria-labelledby="ticketTitle"><div class="modal large"><div class="modal-header"><h3 id="ticketTitle">${esc(tr('tk_modal_title', 'Richiesta cliente'))}</h3><button class="modal-close" type="button" data-action="close-modal" data-modal="ticketModal" aria-label="${esc(tr('btn_close', 'Chiudi'))}">×</button></div><div class="modal-body"><div id="ticketDetails"></div><div class="ticket-state-row"><label for="ticketState">${esc(tr('tk_state_lbl', 'Stato della richiesta'))}</label><select id="ticketState">${statusKeys.map(v => `<option value="${v}">${esc(statusLabel(v))}</option>`).join('')}</select><button class="btn btn-secondary" type="button" id="ticketSaveStatus">${esc(tr('tk_state_save', 'Aggiorna stato'))}</button></div><div id="ticketComments"></div><form id="ticketReplyForm"><label for="ticketReply">${esc(tr('tk_reply_lbl', 'Aggiungi un aggiornamento'))}</label><textarea id="ticketReply" rows="3" required maxlength="10000" placeholder="${esc(tr('tk_reply_ph', 'Descrivi l’attività o il prossimo passaggio…'))}"></textarea><div class="ticket-reply-actions"><label class="check-label"><input id="ticketInternal" type="checkbox" checked>${esc(tr('tk_internal', 'Nota interna · visibile solo ai tecnici'))}</label><button class="btn btn-primary" type="submit" id="ticketReplySubmit">${esc(tr('tk_btn_internal', 'Salva aggiornamento'))}</button></div><p class="field-help" id="ticketReplyHint">${esc(tr('tk_hint_internal', 'Le note interne restano riservate ai tecnici Bisped.'))}</p></form></div></div></div>`;
    id('ticketSaveStatus').addEventListener('click', saveStatus);
    id('ticketReplyForm').addEventListener('submit', reply);
    id('ticketInternal').addEventListener('change', () => {
      const checked = id('ticketInternal').checked;
      id('ticketReplyHint').textContent = checked ? tr('tk_hint_internal', 'Le note interne restano riservate ai tecnici Bisped.') : tr('tk_hint_public', 'Questo aggiornamento sarà visibile al cliente nel portale della richiesta.');
      id('ticketReplySubmit').textContent = checked ? tr('tk_btn_internal', 'Salva aggiornamento') : tr('tk_btn_public', 'Pubblica risposta al cliente');
    });
  }

  function init() {
    renderShell();
    renderModal();
    document.addEventListener('click', e => { const b = e.target.closest('[data-ticket-id]'); if (b) open(b.dataset.ticketId); });
  }

  function refreshLanguage() {
    if (!id('ticketsView')) return;
    const prevFilter = id('ticketFilter')?.value || 'open';
    renderShell();
    id('ticketFilter').value = prevFilter;
    renderModal();
    render();
  }

  async function load() {
    const version = ++loadVersion;
    const query = new URLSearchParams({ limit: String(pageSize), offset: String(page * pageSize), status: id('ticketFilter')?.value === 'all' ? '' : id('ticketFilter')?.value || 'open', q: id('ticketSearch')?.value.trim() || '' });
    try {
      const data = await api('/tickets?' + query);
      if (version !== loadVersion || !BirdeskAuth.authenticated) return;
      requests = Array.isArray(data) ? data : data.items || [];
      total = Number.isSafeInteger(data.total) ? data.total : requests.length;
      hasMore = data.has_more === true;
      if (page > 0 && !requests.length) { page = Math.max(0, Math.ceil(total / pageSize) - 1); return load(); }
      render();
      const n = Number.isSafeInteger(data.open_count) ? data.open_count : null;
      id('ticketCount').textContent = n ?? '';
      id('ticketCount').hidden = !n;
    } catch (e) {
      if (version === loadVersion && BirdeskAuth.authenticated && id('ticketRows')) id('ticketRows').innerHTML = `<tr><td colspan="6">${esc(e.message)}</td></tr>`;
    }
  }

  function render() {
    const tbody = id('ticketRows');
    if (!tbody) return;
    const filter = id('ticketFilter')?.value || 'open';
    id('ticketPageInfo').textContent = `${requests.length ? page * pageSize + 1 : 0}–${page * pageSize + requests.length} ${en() ? 'of' : 'di'} ${total}`;
    id('ticketsPrevious').disabled = page === 0; id('ticketsNext').disabled = !hasMore;
    const list = requests.filter(r => filter === 'all' || (filter === 'open' ? !['closed', 'resolved'].includes(r.status) : ['closed', 'resolved'].includes(r.status)));
    tbody.innerHTML = list.length ? list.map(r => `<tr><td><strong>${esc(r.subject)}</strong><span class="subline">#${esc(r.number || r.id)}</span></td><td>${esc(r.name || r.customer_name || 'Cliente')}<span class="subline">${esc(r.email || r.phone || '')}</span></td><td>${esc(BirdeskCore.dateTime(r.created_at))}</td><td>${esc(priorityLabel(r.priority))}</td><td><span class="status-pill ${r.status === 'new' ? 'pending' : ''}">${esc(statusLabel(r.status))}</span></td><td><button class="btn btn-secondary btn-sm" data-ticket-id="${esc(r.id)}">${esc(tr('tk_open_btn', 'Apri richiesta →'))}</button></td></tr>`).join('') : `<tr><td colspan="6">${esc(tr('tk_empty', 'Nessuna richiesta per questo filtro.'))}</td></tr>`;
  }

  async function open(ticketId) {
    const version = ++openVersion;
    try {
      const data = await api('/tickets/' + encodeURIComponent(ticketId));
      if (version !== openVersion || !BirdeskAuth.authenticated) return;
      current = data;
      const r = current;
      id('ticketTitle').textContent = `#${r.number || r.id} · ${r.subject}`;
      id('ticketDetails').innerHTML = `<div class="ticket-contact"><strong>${esc(r.name || r.customer_name || 'Cliente')}</strong><span>${esc(r.email || '')} ${esc(r.phone || '')}</span><small>${esc(BirdeskCore.dateTime(r.created_at))}</small></div><p class="ticket-description">${esc(r.description || '')}</p>${r.device_id ? `<p class="field-help">ID: <strong class="mono">${esc(r.device_id)}</strong></p>` : ''}`;
      id('ticketState').value = r.status;
      id('ticketComments').innerHTML = (r.comments || []).map(c => `<article class="ticket-comment ${c.internal ? 'internal' : ''}"><header><strong>${esc(c.author_name || c.author || 'Bisped')}</strong><span>${esc(c.internal ? tr('tk_note_int_tag', 'Nota interna') : tr('tk_note_pub_tag', 'Visibile al cliente'))} · ${esc(BirdeskCore.dateTime(c.created_at))}</span></header><p>${esc(c.body)}</p></article>`).join('');
      id('ticketReply').value = '';
      id('ticketInternal').checked = true;
      id('ticketReplyHint').textContent = tr('tk_hint_internal', 'Le note interne restano riservate ai tecnici Bisped.');
      id('ticketReplySubmit').textContent = tr('tk_btn_internal', 'Salva aggiornamento');
      BirdeskWorkspace.openModal('ticketModal');
    } catch (e) { if (version === openVersion && BirdeskAuth.authenticated) BirdeskWorkspace.notify(e.message, 'error'); }
  }

  async function saveStatus() {
    if (!current || id('ticketSaveStatus').disabled) return;
    const button = id('ticketSaveStatus'); button.disabled = true;
    const target = current.id;
    try {
      await api('/tickets/' + encodeURIComponent(target), 'PATCH', { status: id('ticketState').value });
      BirdeskWorkspace.notify(tr('tk_state_updated', 'Stato della richiesta aggiornato.'));
      await load();
    } catch (e) { BirdeskWorkspace.notify(e.message, 'error'); }
    finally { button.disabled = false; }
  }

  async function reply(e) {
    e.preventDefault();
    if (!current) return;
    const finish = BirdeskCore.beginSubmission(id('ticketReplyForm')); if (!finish) return;
    const target = current.id, version = openVersion;
    const internal = id('ticketInternal').checked;
    try {
      await api('/tickets/' + encodeURIComponent(target) + '/comments', 'POST', { body: id('ticketReply').value.trim(), internal });
      BirdeskWorkspace.notify(internal ? tr('tk_saved_internal', 'Nota interna salvata.') : tr('tk_saved_public', 'Risposta pubblicata nel portale del cliente.'));
      if (version === openVersion && current?.id === target) await open(target);
    } catch (error) { BirdeskWorkspace.notify(error.message, 'error'); }
    finally { finish(); }
  }

  function dismiss() { current = null; openVersion++; }
  function suspend() { dismiss(); requests = []; page = 0; total = 0; hasMore = false; loadVersion++; clearTimeout(searchTimer); }
  return { init, load, refreshLanguage, dismiss, suspend };
})();
