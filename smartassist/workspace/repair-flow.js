// Ticket shortcuts use the revision visible to the operator. They never PUT a
// complete repair (in particular the PIN, contacts and technician notes).
window.RepairFlow = (() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const t = (it, en) => saIsEn() ? en : it;
  const esc = BirdeskCore.escape;
  const money = BirdeskCore.money;
  const pricesURL = '/smartassist/api/repair-prices';
  const repairURL = id => '/smartassist/api/repairs/' + encodeURIComponent(id);
  const readPrices = () => BirdeskAuth.request(pricesURL, 'GET', undefined, {quiet:true});
  const cents = amount => Math.round((Number(amount) || 0) * 100);
  const fmt = value => (value / 100).toFixed(2).replace('.', saIsEn() ? '.' : ',');
  const message = (text, kind) => BirdeskWorkspace.notify(text, kind);
  const maxAmount = 999999999;
  const busy = new Set();
  let active, edit, epoch = 0;

  // Integers throughout. Accept Italian and English decimals without guessing
  // whether thousands separators were intended.
  function price(raw) {
    const match = /^(\d{1,7})(?:[,.](\d{1,2}))?$/.exec(raw.trim());
    if (!match) throw new Error(t('Usa un importo positivo o zero con al massimo due decimali.', 'Use a non-negative amount with up to two decimals.'));
    return Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
  }

  function lineEditor(host, catalog, changed) {
    const limit = catalog ? 64 : 40;
    function add(item = null, focus = false, kind = item?.kind) {
      if (host.children.length >= limit) return;
      const row = document.createElement('div');
      row.className = 'work-row';
      row.innerHTML = `<input class="work-name" maxlength="128" required autocomplete="off"
          aria-label="${t('Lavoro o ricambio', 'Service or part')}" placeholder="${t('Lavoro o ricambio', 'Service or part')}">
        <select class="work-kind" aria-label="${t('Tipo di voce','Item type')}">
          ${!kind ? `<option value="">${t('Scegli tipo','Select type')}</option>` : ''}
          <option value="service">${t('Assistenza','Labour')}</option>
          <option value="part">${t('Ricambio','Part')}</option>
        </select>
        <label class="work-cost"><span>€</span><input class="work-amount" type="text" inputmode="decimal"
          aria-label="${t('Importo in euro', 'Amount in euros')}" required maxlength="10" autocomplete="off" placeholder="0,00"></label>
        <button class="work-remove" type="button" aria-label="${t('Rimuovi voce', 'Remove item')}" title="${t('Rimuovi voce', 'Remove item')}">×</button>`;
      const name = row.querySelector('.work-name');
      name.value = item?.name || '';
      row.querySelector('.work-kind').value = kind || '';
      row.querySelector('.work-amount').value = item ? fmt(item.amount_cents) : '';
      row.querySelector('.work-remove').addEventListener('click', () => {
        const next = row.nextElementSibling || row.previousElementSibling;
        row.remove();
        changed();
        (next?.querySelector('input') || host.parentNode.querySelector('[data-new-line]'))?.focus({preventScroll:true});
      });
      host.append(row);
      if (focus) name.focus();
    }
    function values() {
      const names = new Set();
      let sum = 0;
      const items = Array.from(host.children, row => {
        const name = row.querySelector('.work-name').value.trim();
        if (!name) throw new Error(t('Indica il nome di ogni voce.', 'Enter a name for each item.'));
        if (catalog && names.has(name.toLowerCase())) throw new Error(t('Il nome compare due volte nel listino.', 'Duplicate name in the price list.'));
        names.add(name.toLowerCase());
        const amount_cents = price(row.querySelector('.work-amount').value);
        const kind = row.querySelector('.work-kind').value;
        sum += amount_cents;
        return kind ? {name, amount_cents, kind} : {name, amount_cents};
      });
      if (!catalog && sum > maxAmount) throw new Error(t('Totale troppo alto.', 'Total too high.'));
      return {items, sum};
    }
    host.addEventListener('input', changed);
    host.parentNode.querySelectorAll('[data-new-line]').forEach(button => button.addEventListener('click', () => {
      add(null, true, button.dataset.newLine);
      changed();
    }));
    return {add, values, full:() => host.children.length >= limit};
  }

  const addButtons = style => `<button type="button" class="${style}" data-new-line="service">${t('+ Assistenza', '+ Labour')}</button>
    <button type="button" class="${style}" data-new-line="part">${t('+ Ricambio', '+ Part')}</button>`;

  function bindPrices(details) {
    details.addEventListener('toggle', async () => {
      if (!details.open || details.querySelector('form')) return;
      const form = document.createElement('form');
      form.innerHTML = `<p class="field-help">${t('Prezzi proposti ai tecnici. Le schede già salvate conservano i propri importi.', 'Suggested prices for technicians. Saved tickets keep their original amounts.')}</p>
        <div class="work-lines"></div><p role="status" class="field-help">${t('Caricamento…', 'Loading…')}</p>
        <div class="work-tools" hidden>${addButtons('btn btn-secondary btn-sm')}
        <button type="submit" class="btn btn-primary btn-sm">${t('Salva listino', 'Save price list')}</button></div>`;
      details.append(form);
      const note = form.querySelector('[role=status]');
      const add = form.querySelectorAll('[data-new-line]');
      const lines = lineEditor(form.querySelector('.work-lines'), true, () => {
        note.textContent = '';
        add.forEach(button => { button.disabled = lines.full(); });
      });
      let revision, saving = false;
      try {
        const result = await readPrices();
        if (!form.isConnected) return;
        revision = result.revision;
        result.items.forEach(item => lines.add(item));
        note.textContent = '';
        add.forEach(button => { button.disabled = lines.full(); });
        form.querySelector('.work-tools').hidden = false;
      } catch (error) {
        note.textContent = error.message;
        details.addEventListener('toggle', () => form.remove(), {once:true});
        return;
      }
      form.addEventListener('submit', async e => {
        e.preventDefault();
        if (saving) return;
        saving = true;
        const controls = form.querySelectorAll('button,input,select');
        try {
          const {items} = lines.values();
          if (!items.length) throw new Error(t('Inserisci almeno una voce.', 'Add at least one item.'));
          controls.forEach(n => n.disabled = true);
          const result = await BirdeskAuth.request(pricesURL, 'PUT', {revision, items}, {quiet:true});
          revision = result.revision;
          note.textContent = t('Listino salvato.', 'Price list saved.');
        } catch (error) {
          note.textContent = error.status === 409
            ? t('Listino modificato da un altro operatore. Copia le modifiche e riapri le opzioni.', 'Price list changed by a colleague. Copy your changes and reopen options.')
            : error.message;
        } finally {
          saving = false;
          controls.forEach(n => n.disabled = false);
          add.forEach(button => { button.disabled = lines.full(); });
        }
      });
    });
  }

  function parts(box, required) {
    const id = box.id === 'edWork' ? 'edPart' : 'flowPart';
    box.innerHTML = `<label for="${id}">${t('Nome ricambio', 'Part name')} ${required ? '*' : t('(aggiungi allo storico)', '(add to history)')}</label>
      <input id="${id}" autocomplete="off" maxlength="128" placeholder="${t('Es. RAM 16 GB DDR4', 'e.g. 16 GB DDR4 RAM')}" ${required ? 'required' : ''}>
      <p class="field-help">${t('Il ricambio rimane nello storico della scheda, senza addebiti automatici.', 'The part stays in the ticket history. It is not charged automatically.')}</p>`;
    const input = byId(id);
    return {read() {
      const part_name = input.value.trim();
      if (required && !part_name) throw new Error(t('Indica il nome del ricambio.', 'Enter a part name.'));
      return part_name ? {part_name} : {};
    }};
  }

  // A manually entered total (often the intake quote) is an alternative to
  // detailed lines. Never add a second copy of the original total to the jobs.
  function work(box, repair, initialItems, editing) {
    const amount = byId('edTotal');
    const advance = byId('edAdvance');
    const original = editing ? amount.value : String(repair.total_amount || 0);
    const originalCents = cents(original);
    const quote = cents(repair.quote_amount);
    const totalId = editing ? 'edWorkTotal' : 'flowTotal';
    const dueId = editing ? 'edWorkDue' : 'flowDue';
    box.innerHTML = `<div class="work-heading"><strong>${t('Assistenza e ricambi', 'Labour and parts')}</strong>
      ${quote ? `<small>${t('Preventivo', 'Quote')} ${money(quote)}</small>` : ''}</div>
      <div class="work-catalog" aria-label="${t('Listino interventi', 'Repair price list')}"></div>
      <div class="work-lines"></div>
      <div class="work-tools">${addButtons('text-button')}
        <button type="button" class="text-button" data-free>${t('Senza addebito', 'No charge')}</button></div>
      <p class="work-manual field-help"></p>
      <div class="work-sums" aria-live="polite">
        <div>${t('Totale','Total')}<strong id="${totalId}"></strong></div>
        <div>${t('Acconto','Deposit')}<strong data-deposit></strong></div>
        <div><span data-balance></span><strong id="${dueId}"></strong></div>
      </div>`;
    const catalog = box.querySelector('.work-catalog');
    const manual = box.querySelector('.work-manual');
    const host = box.querySelector('.work-lines');
    const add = box.querySelectorAll('[data-new-line]');
    const free = box.querySelector('[data-free]');
    let prices = [];
    const lines = lineEditor(host, false, update);
    function read() {
      const {items, sum} = lines.values();
      if (items.length) return {work_items:items, total_amount:sum / 100};
      if (!editing && !originalCents) throw new Error(t('Scegli un lavoro oppure «Senza addebito».', 'Select a service or No charge.'));
      const manualTotal = editing ? Number(amount.value) : originalCents / 100;
      return initialItems?.length ? {total_amount:manualTotal, work_items:[]} : {total_amount:manualTotal};
    }
    function update() {
      const detailed = !!host.childElementCount;
      const deposit = editing ? cents(advance.value) : cents(repair.advance_amount);
      const names = new Set([...host.querySelectorAll('.work-name')].map(n => n.value.trim().toLowerCase()));
      catalog.querySelectorAll('[data-price]').forEach((btn, i) => {
        const selected = names.has(prices[i].name.toLowerCase());
        btn.setAttribute('aria-pressed', String(selected));
        btn.disabled = lines.full() || selected;
      });
      add.forEach(button => { button.disabled = lines.full(); });
      free.hidden = detailed;
      let total;
      try { total = detailed ? lines.values().sum : editing ? cents(amount.value) : originalCents; }
      catch { total = null; }
      box.querySelector('#' + totalId).textContent = total === null ? '—' : money(total);
      box.querySelector('[data-deposit]').textContent = money(deposit);
      box.querySelector('[data-balance]').textContent = total !== null && total < deposit
        ? t('Acconto eccedente', 'Excess deposit') : t('Saldo', 'Balance');
      box.querySelector('#' + dueId).textContent = total === null ? '—' : money(Math.abs(total - deposit));
      const fallback = editing ? cents(savedManual) : originalCents;
      manual.hidden = !fallback && !editing;
      manual.textContent = detailed && editing
        ? t('Correggi gli importi sulle singole righe. Per tornare al totale manuale rimuovi le voci.', 'Edit each item price. Remove all items to enter a manual total.')
        : fallback
        ? (detailed ? t('Le voci sostituiscono il totale precedente di ', 'The items replace the previous total of ')
          : t('Importo già in scheda. Se aggiungi voci, il loro totale sostituisce ', 'Adding items replaces the previous total of ')) + money(fallback) + '.'
        : t('Scegli i lavori qui o inserisci il totale manualmente più sotto.', 'Choose services here or enter the total manually below.');
      if (editing) {
        amount.readOnly = detailed;
        if (detailed && total !== null) amount.value = (total / 100).toFixed(2);
        else if (!detailed) amount.value = savedManual;
        recalcDue();
      }
    }
    let savedManual = original;
    const changeManual = () => { if (!amount.readOnly) savedManual = amount.value; update(); };
    if (editing) {
      amount.addEventListener('input', changeManual);
      advance.addEventListener('input', update);
    }
    const items = initialItems || [];
    if (items.reduce((sum, item) => sum + item.amount_cents, 0) === originalCents) {
      items.forEach(item => lines.add(item));
    }
    free.addEventListener('click', () => { lines.add({name:free.textContent, amount_cents:0}); update(); });
    update();
    catalog.textContent = t('Caricamento listino…', 'Loading prices…');
    readPrices().then(result => {
      if (!catalog.isConnected) return;
      prices = result.items;
      catalog.replaceChildren();
      prices.forEach((item, index) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.price = String(index);
        btn.innerHTML = `<span>${esc(item.name)}</span><b>${money(item.amount_cents)}</b>`;
        btn.addEventListener('click', () => { lines.add(item); update(); });
        catalog.append(btn);
      });
      update();
    }).catch(() => {
      catalog.textContent = t('Listino non disponibile. Inserisci una voce manuale.', 'Price list unavailable. Add a custom item.');
    });
    return {read, dispose(restore) {
      if (!editing) return;
      amount.removeEventListener('input', changeManual);
      advance.removeEventListener('input', update);
      amount.readOnly = false;
      if (restore) { amount.value = savedManual; recalcDue(); }
    }};
  }

  function selector(r) {
    const states = [...meta.states];
    if (!states.some(s => s.id === r.state_id)) states.unshift({id:r.state_id, name:r.state_name});
    const label = saStateName(r.state_id, r.state_name);
    if (r.epson_pending || r.epson_receipt) return `<strong>${esc(label)}</strong>`;
    const title = t('Cambia stato', 'Change status') + ' #' + r.number + '/' + r.year;
    const options = states.map(s =>
      `<option value="${Number(s.id)}" ${s.id === r.state_id ? 'selected' : ''}>${esc(saStateName(s.id, s.name))}</option>`
    ).join('');
    return `<label class="row-status" data-status="${Number(r.state_id)}" title="${esc(title)}">
      <span aria-hidden="true">${esc(label)}</span>
      <select class="repair-state" aria-label="${esc(title)}" ${busy.has(r.id) ? 'disabled' : ''}>${options}</select>
    </label>`;
  }

  function clearEdit(restore = false) {
    edit?.dispose?.(restore);
    edit = null;
    byId('edWork').replaceChildren();
    byId('edWork').hidden = true;
  }
  function prepareEdit(r) {
    const state = Number(byId('edState').value);
    const box = byId('edWork');
    if (edit?.state === state) return;
    if (edit && [600,700].includes(edit.state) && [600,700].includes(state)) {
      edit.state = state;
      return;
    }
    clearEdit(true);
    if (!r || ![400,600,700].includes(state)) return;
    box.hidden = false;
    edit = state === 400 ? parts(box, r.state_id !== state) : work(box, r, r.work_items, true);
    edit.state = state;
  }
  function editFields() {
    const fields = edit?.read() || {};
    if (fields.work_items && JSON.stringify(fields.work_items) === JSON.stringify(currentRepair.work_items)) {
      delete fields.work_items;
    }
    return fields;
  }

  function close() {
    if (active?.saving) return false;
    active = null;
    byId('repairFlowModal')?.replaceChildren();
    return true;
  }
  function suspend() {
    epoch++;
    active = null;
    busy.clear();
    close();
    clearEdit();
  }
  function conflict() {
    return t('La scheda è cambiata su un’altra postazione. Copia eventuali modifiche e riaprila.', 'The ticket changed elsewhere. Copy any changes and reopen it.');
  }
  const actionFor = id => [...byId('repairsTableBody').querySelectorAll('tr[data-repair-id]')].find(row => row.dataset.repairId === id);
  function usesCheckout(r) {
    const config = meta.handover;
    const kind = r.customer_type === 'Azienda' ? config?.business_document : config?.private_document;
    return ['E','I','B'].includes(kind);
  }
  async function continueCheckout(r) {
    if (!r || r.state_id !== 600 || document.querySelector('.modal-overlay.active') ||
        byId('repairsView').style.display === 'none') return;
    const button = actionFor(r.id)?.querySelector('[data-action="handover"]');
    if (button) return button.click();
    // Saving a ready ticket may have moved it outside the current filter.
    // Keep that filter and continue with only the fields needed at the till.
    const {id, updated_at, state_id, number, year, customer_type, customer_name,
      brand, model, serial, device_category, advance_amount, total_amount, quote_amount,
      epson_pending, epson_receipt, handover_document} = r;
    try {
      await BirdeskWorkspace.openHandover(id, null, {id, updated_at, state_id, number, year,
        customer_type, customer_name, brand, model, serial, device_category, advance_amount,
        total_amount, quote_amount, epson_pending, epson_receipt, handover_document});
    } catch {
      message(t('Lavori salvati. Riapri Riconsegna dalla scheda.', 'Work saved. Reopen Return device from the ticket.'),'error');
    }
  }
  async function save(r, state, data, draft = null, notice = false) {
    if (busy.has(r.id)) return;
    const generation = epoch;
    const row = actionFor(r.id);
    const select = row?.querySelector('.repair-state');
    const form = byId('flowForm');
    const setSaving = value => {
      if (select) select.disabled = value;
      if (!draft) return;
      draft.saving = value;
      form.inert = value;
      form.setAttribute('aria-busy', String(value));
    };
    busy.add(r.id);
    setSaving(true);
    let updated;
    try {
      const response = await BirdeskAuth.fetch(repairURL(r.id), {
        method:'PUT', headers:{'Content-Type':'application/json'}, signal:globalThis.AbortSignal?.timeout?.(15000),
        body:JSON.stringify({updated_at:r.updated_at, state_id:state, ...data})
      }, {quiet:true});
      if (draft?.checkout) updated = await response.json();
    } catch (error) {
      if (epoch !== generation) return;
      const explanation = error.status === 409 ? conflict() : error.message;
      if (draft && error.status === 409) {
        byId('flowSave').disabled = true;
        if (byId('flowNotify')) byId('flowNotify').disabled = true;
      }
      if (draft) byId('flowError').textContent = explanation;
      else message(explanation, 'error');
      if (error.status === 409) await Promise.all([loadRepairs(), loadStats()]);
      return;
    } finally {
      if (epoch === generation) {
        setSaving(false);
        busy.delete(r.id);
        const current = actionFor(r.id)?.querySelector('.repair-state');
        if (current) current.disabled = false;
      }
    }
    if (epoch !== generation) return;
    if (draft) closeModal('repairFlowModal');
    const restoreFocus = document.activeElement === select || document.activeElement === document.body;
    await Promise.all([loadRepairs(), loadStats()]);
    if (epoch !== generation || document.querySelector('.modal-overlay.active') || byId('repairsView').style.display === 'none') return;
    const refreshed = actionFor(r.id);
    if (restoreFocus && document.activeElement === document.body) {
      (refreshed?.querySelector('.repair-state') || byId('resetRepairFilters')).focus({preventScroll:true});
    }
    if (draft?.checkout) {
      await continueCheckout(updated);
    } else if (state === 600 && r.state_id !== state) {
      if (notice) await openWhatsAppModal(r.id, true);
      else showPickupPrompt(r);
    } else {
      const name = meta.states.find(s => s.id === state)?.name;
      message(`#${r.number}/${r.year} · ${data.part_name ? t('Ricambio registrato','Part recorded') : saStateName(state, name)}`);
    }
  }

  async function open(r, state, checkout = false) {
    if (active || busy.has(r.id)) return;
    if (!r.updated_at) {
      message(t('Aggiorna l’elenco e riprova.', 'Refresh the list and try again.'), 'error');
      return;
    }
    const waiting = state === 400;
    const delivering = state === 700;
    const draft = {saving:false, checkout};
    active = draft;
    let overlay = byId('repairFlowModal');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.className = 'modal-overlay';
      overlay.id = 'repairFlowModal';
      overlay.setAttribute('role','dialog');
      overlay.setAttribute('aria-modal','true');
      overlay.setAttribute('aria-labelledby','flowTitle');
      byId('workspace').append(overlay);
    }
    const title = waiting ? (r.state_id === 400 ? t('Aggiungi ricambio', 'Add part') : t('Attesa ricambi', 'Waiting for parts'))
      : delivering ? t('Chiudi e riconsegna', 'Close and return')
      : checkout ? t('Verifica lavori e importi', 'Review work and prices') : t('Pronta per il ritiro', 'Ready for pickup');
    const confirmText = waiting ? t('Salva ricambio', 'Save part')
      : delivering ? t('Conferma riconsegna', 'Confirm return')
      : checkout ? t('Salva e continua', 'Save and continue') : t('Salva', 'Save');
    const context = [r.customer_name, [r.brand, r.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
    const canNotify = !waiting && !delivering && !checkout && !!(r.mobile || r.phone);
    overlay.innerHTML = `<form id="flowForm" class="modal ${waiting ? 'flow-parts' : ''}">
      <div class="modal-header"><div><h3 id="flowTitle">${title}</h3>
        <p>#${esc(r.number)}/${esc(r.year)} · ${esc(context)}</p></div>
        <button type="button" class="modal-close" data-action="close-modal" data-modal="repairFlowModal" aria-label="${t('Chiudi', 'Close')}">×</button></div>
      <div class="modal-body">
        <div id="flowWork"></div>
        ${delivering ? `<p class="field-help">${t('Registra la consegna senza documenti. Per Easyfatt scegli prima «Pronta per il ritiro», poi «Riconsegna».','Records return without documents. For Easyfatt select Ready for pickup, then Return device.')}</p>` : ''}
        <p id="flowError" class="form-error" role="alert"></p>
      </div>
      <div class="modal-footer">
        <button type="button" id="flowCancel" class="btn btn-secondary" data-action="close-modal" data-modal="repairFlowModal">${t('Annulla','Cancel')}</button>
        <button type="submit" id="flowSave" class="btn ${canNotify ? 'btn-secondary' : 'btn-primary'}" disabled>${confirmText}</button>
        ${canNotify ? `<button type="submit" id="flowNotify" class="btn btn-primary" disabled>${t('Salva e avvisa', 'Save and notify')}</button>` : ''}
      </div></form>`;
    const box = byId('flowWork');
    const form = byId('flowForm');
    const error = byId('flowError');
    const saveBtn = byId('flowSave');
    const clearValidation = () => {
      if (error.dataset.validation) {
        error.textContent = '';
        delete error.dataset.validation;
      }
    };
    form.addEventListener('input', clearValidation);
    box.addEventListener('click', clearValidation);
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (draft !== active || draft.saving || saveBtn.disabled) return;
      error.textContent = '';
      clearValidation();
      try {
        const fields = draft.fields.read();
        if (checkout && r.state_id === 600 && JSON.stringify(fields.work_items || []) === JSON.stringify(draft.initialItems)) {
          closeModal(overlay.id);
          continueCheckout(r);
          return;
        }
        save(r, state, fields, draft, event.submitter?.id === 'flowNotify');
      } catch (err) { error.dataset.validation = '1'; error.textContent = err.message; }
    });
    if (waiting) draft.fields = parts(box, true);
    else box.textContent = t('Caricamento lavori…', 'Loading work…');
    openModal(overlay.id, waiting ? byId('flowPart') : byId('flowCancel'));
    if (!waiting) {
      try {
        const summary = await BirdeskAuth.request(repairURL(r.id) + '/work', 'GET', undefined, {quiet:true});
        if (active !== draft) return;
        if (summary.updated_at !== r.updated_at) {
          await Promise.all([loadRepairs(),loadStats()]);
          throw new Error(conflict());
        }
        draft.initialItems = summary.work_items;
        draft.fields = work(box, r, summary.work_items, false);
      } catch (err) {
        if (active === draft) {
          box.replaceChildren();
          error.textContent = err.message;
        }
        return;
      }
    }
    saveBtn.disabled = false;
    if (canNotify) byId('flowNotify').disabled = false;
  }

  const table = byId('repairsTableBody');
  table.addEventListener('click', event => {
    const row = event.target.closest('tr[data-repair-id]');
    if (!row || event.defaultPrevented || busy.has(row.dataset.repairId)) return;
    const detail = event.target.closest('[data-action="detail"]');
    if (!detail && (event.target.closest('a,button,input,label,select,[data-action],.repair-tracking') || window.getSelection()?.isCollapsed === false)) return;
    window.RepairDetail.open(row.dataset.repairId, detail || row.querySelector('.ticket-number'));
  });
  table.addEventListener('change', event => {
    const select = event.target;
    if (!select.matches('.repair-state')) return;
    const row = select.closest('tr');
    const r = allRepairs.find(item => item.id === row.dataset.repairId);
    if (!r) return;
    const next = Number(select.value);
    select.value = String(r.state_id);
    if (next === r.state_id || busy.has(r.id)) return;
    if (!r.updated_at) {
      message(t('Aggiorna l’elenco e riprova.', 'Refresh the list and try again.'), 'error');
      return;
    }
    if ((r.state_id >= 600 || next === 900) && !(r.state_id === 600 && next === 700)) {
      const label = saStateName(next, meta.states.find(item => item.id === next)?.name);
      const hint = r.state_id === 600 && r.pickup_notified_at
        ? t(' Se la scheda tornerà pronta, i giorni dal primo avviso ripartiranno da zero.', ' Returning to ready will start a new pickup notice cycle.') : '';
      if (!confirm(`#${r.number}/${r.year} · ${t('Passare a', 'Change to')} «${label}»?${hint}`)) return;
    }
    if (next === 700 && (r.state_id === 600 || usesCheckout(r))) return open(r, 600, true);
    if ([400,600,700].includes(next)) return open(r, next);
    save(r, next, {});
  });
  byId('edState').addEventListener('change', () => prepareEdit(currentRepair));
  return {selector, bindPrices, close, suspend, prepareEdit, clearEdit, editFields, usesCheckout, continueCheckout,
    addPart:r => open(r, 400), review:r => open(r, 600, true)};
})();
