// Ticket and explicit technician shortcuts. Keep the PIN out of the DOM until revealed.
window.RepairDetail = (() => {
  'use strict';
  const id = 'repairDetailModal';
  const byId = key => document.getElementById(key);
  const esc = value => BirdeskCore.escape(value);
  const t = (it, en) => saIsEn() ? en : it;
  let request, rendered, refreshOwner;

  function suspend() {
    request?.abort();
    rendered?.abort();
    rendered = null;
    refreshOwner = null;
    request = null;
    const modal = byId(id);
    modal?.classList.remove('active');
    modal?.replaceChildren();
  }

  // Local database timestamps already use Rome time. Don't apply the PC's offset a second time.
  function when(value) {
    const local = /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d:\d\d)(?::\d\d(?:\.\d+)?)?)?$/.exec(value);
    return local ? `${local[3]}/${local[2]}/${local[1]}${local[4] ? ' · ' + local[4] : ''}` : esc(BirdeskCore.dateTime(value));
  }

  function history(repair, en, note) {
    const changes = repair.workflow?.events || [];
    // Legacy part_name writes can appear in both histories on the same save.
    const recorded = new Set((repair.history || []).filter(e => e.part_name).map(e => e.at + '/' + e.part_name));
    const events = [...(repair.history || []), ...changes.filter(e =>
      e.action !== 'part_needed' || !recorded.has(e.at + '/' + e.detail))];
    if (!events.length) {
      return `<p class="muted">${en ? 'No changes recorded.' : 'Nessuna variazione registrata.'}</p>`;
    }
    // Merge the two newest-first streams without reversing equal timestamps.
    const key = e => String(e.at || '').replace('T',' ');
    if (changes.length) events.sort((a,b) => key(b).localeCompare(key(a)));
    const actions = {
      assigned:t('Assegnazione','Assignment'), activity:t('Attività','Activity'),
      quote_decision:t('Preventivo','Quote'),
      part_needed:t('Da ordinare','To order'), part_ordered:t('Ricambio ordinato','Part ordered'),
      part_received:t('Ricambio ricevuto','Part received'), external_sent:t('Invio esterno','Sent out'),
      external_updated:t('Laboratorio esterno','External workshop'), external_returned:t('Rientrato','Returned to workshop'),
      outcome:t('Esito','Outcome'), warranty:t('Garanzia','Warranty'), opportunity:t('Opportunità di vendita','Sales opportunity')
    };
    const labels = {
      outcome:RepairFlow.outcomes(), warranty:warranties(),
      quote_decision:{accepted:t('Accettato','Accepted'),declined:t('Rifiutato','Declined')},
      opportunity:{none:t('Nessuna','None'),open:t('Aperta','Open'),done:t('Completata','Completed')}
    };
    return `<ol class="rd-timeline">${events.map(event => {
      if (event.action) {
        const detail = labels[event.action]?.[event.detail] || event.detail;
        return `<li><div class="rd-event"><strong>${esc(actions[event.action] || event.action)}</strong>
          <span>${when(event.at)}${event.actor_name ? ' · ' + esc(event.actor_name) : ''}</span></div>
          ${detail ? `<p>${note(detail)}</p>` : ''}</li>`;
      }
      const current = esc(saStateName(event.state_id));
      const same = event.from_state_id === event.state_id;
      const title = !event.from_state_id ? (en ? 'Checked in' : 'Presa in carico') + ' · ' + current
        : !same ? `${esc(saStateName(event.from_state_id))} → ${current}`
        : event.part_name ? (en ? 'Part added' : 'Ricambio aggiunto') : (en ? 'Charges updated' : 'Importo aggiornato');
      const items = (event.work_items || []).map(item => {
        const type = item.kind === 'service' ? (en ? 'Labour' : 'Assistenza')
          : item.kind === 'part' ? (en ? 'Part' : 'Ricambio') : '';
        return `<li><span>${type ? type + ' · ' : ''}${note(item.name)}</span><b>${BirdeskCore.money(item.amount_cents)}</b></li>`;
      }).join('');
      return `<li>
        <div class="rd-event"><strong>${title}</strong><span>${when(event.at)}${event.actor_name ? ' · ' + esc(event.actor_name) : ''}</span></div>
        ${event.part_name ? `<p>${en ? 'Part' : 'Ricambio'} · <strong>${note(event.part_name)}</strong></p>` : ''}
        ${items ? `<ul class="rd-items">${items}</ul>` : ''}
        ${Number.isInteger(event.total_cents) && (items || event.state_id === 600 || (same && !event.part_name))
          ? `<p class="rd-total">${en ? 'Total' : 'Totale'} <b>${BirdeskCore.money(event.total_cents)}</b></p>` : ''}
      </li>`;
    }).join('')}</ol>`;
  }

  function pendingParts(events, note) {
    const parts = [];
    for (const event of events || []) {
      if (event.state_id !== 400) break;
      if (event.part_name) parts.push(note(event.part_name));
      if (event.from_state_id !== 400) break;
    }
    return parts.reverse().join(' · ');
  }

  function warranties() {
    return {none:t('Nessuna','None'), shop:t('Intervento precedente','Previous repair'),
      product:t('Prodotto venduto','Product sold'), manufacturer:t('Produttore','Manufacturer')};
  }

  function ownerControl(r) {
    const w = r.workflow || {};
    if (!multiTechnician(w)) return '';
    const team = meta.operators || [];
    if (!r.epson_receipt && !r.epson_pending && r.state_id < 700 && team.length) {
      const options = [...team];
      if (w.assignee_id && !options.some(o => o.id === w.assignee_id)) {
        options.unshift({id:w.assignee_id,name:w.assignee_name || t('Non attivo','Inactive')});
      }
      return `<label class="rw-owner" data-rw-owner>${t('Tecnico','Technician')}
        <select id="rwOwner"><option value="">${t('Non assegnato','Unassigned')}</option>
        ${options.map(o => `<option value="${esc(o.id)}" ${o.id === w.assignee_id ? 'selected':''}>${esc(o.name)}</option>`).join('')}</select>
      </label>`;
    }
    return w.assignee_name ? `<strong data-rw-owner>${esc(w.assignee_name)}</strong>` : '';
  }

  function shortcuts(r, note, addPart) {
    const w = r.workflow || {};
    const canEdit = !r.epson_receipt && !r.epson_pending && r.state_id < 700;
    const canLog = canEdit && r.workflow && [300,500].includes(r.state_id);
    const control = (key, label, extra = '') => `<button type="button" class="btn btn-secondary btn-sm" data-rw="${key}" ${extra}>${label}</button>`;
    const toolbar = [];
    if (canEdit && r.workflow) {
      if (canLog) toolbar.push(control('activity',t('+ Attività','+ Activity'),'aria-expanded="false" aria-controls="rwActivity"'));
      if (r.state_id === 100) toolbar.push(control('start',t('Inizia lavorazione','Start work')));
      if (r.state_id === 200) {
        toolbar.unshift(`<div class="rw-quote"><strong>${t('Preventivo','Quote')} ${BirdeskCore.money(Math.round((r.quote_amount || 0)*100))}</strong>
          ${control('accept',t('Accettato','Accepted'))}${control('decline',t('Rifiutato','Declined'))}</div>`);
      }
    }
    if (w.warranty && w.warranty !== 'none') {
      toolbar.push(`<span>${t('Garanzia','Warranty')} · ${esc(warranties()[w.warranty] || w.warranty)}</span>`);
    }
    if (w.parent_id && w.parent_number) toolbar.push(control('parent',`#${esc(w.parent_number)}/${esc(w.parent_year)}`));
    if (w.outcome && r.state_id >= 600) toolbar.push(`<strong>${esc(RepairFlow.outcomes()[w.outcome] || w.outcome)}</strong>`);
    if (!r.epson_pending && w.opportunity === 'open') toolbar.push(control('opportunity',t('Completa opportunità','Complete opportunity')));

    const result = [];
    if (toolbar.length) result.push(`<div class="rw-toolbar">${toolbar.join('')}</div>`);
    if (canLog) result.push(`<form id="rwActivity" hidden>
      <input id="rwNote" maxlength="1200" required autocomplete="off" aria-label="${t('Attività','Activity')}"
        placeholder="${t('Es. Test memoria superato','e.g. Memory test passed')}">
      <button type="submit" class="btn btn-primary btn-sm">${t('Salva','Save')}</button></form>`);
    if (r.state_id === 400 && w.parts?.length) {
      result.push(`<div class="rw-part-title">${t('Ricambi','Parts')}${addPart}</div>`);
      const pending = w.parts.filter(part => part.status !== 'received');
      result.push(`<div class="rw-queue">${pending.map(part => {
        const ordered = part.status === 'ordered', last = pending.length === 1;
        const status = ordered ? t('Ordinato','Ordered') : part.legacy ? t('Verifica ordine','Check order') : t('Da ordinare','To order');
        return `<div class="rw-piece">
          <div>
            <button type="button" class="rw-part-name" data-rw="edit-order" aria-expanded="false" title="${t('Modifica fornitore e arrivo previsto','Edit supplier and expected date')}">${note(part.name)}</button>
            <p>${[status,part.supplier && note(part.supplier),part.expected_on && t('Arrivo ','Due ') + when(part.expected_on)].filter(Boolean).join(' · ')}</p>
          </div>${!ordered ? control('ordered', t('Segna ordinato','Mark ordered'), `data-part="${esc(part.id)}"`) : ''}
          ${control('received', last ? t('Ricevuto · riprendi','Received · resume') : t('Ricevuto','Received'), `data-part="${esc(part.id)}"`)}
        </div>`;
      }).join('') || control('start',t('Riprendi lavorazione','Resume work'))}</div>`);
    }
    if (r.state_id === 450) {
      const ext = w.external || {};
      result.push(`<div class="rw-queue"><div class="rw-piece">
        <div><strong>${note(ext.name)}</strong>
        <p>${[ext.due_on && t('Rientro ','Due back ') + when(ext.due_on),ext.reference && note(ext.reference),
          Number.isInteger(ext.cost_cents) && BirdeskCore.money(ext.cost_cents)].filter(Boolean).join(' · ')}</p></div>
        ${control('external',t('Rientrato · riprendi','Back · resume'))}
      </div></div>`);
    }
    return result.join('');
  }

  function bindShortcuts(modal, r, signal, focus) {
    const body = byId('repairDetailContent');
    const noteForm = byId('rwActivity');
    let owner;
    const control = key => body.querySelector('[data-rw="' + key + '"]');
    let saving = false;
    async function apply(patch, state, target) {
      if (saving || signal.aborted) return;
      saving = true;
      const actions = byId('repairDetailActions');
      body.inert = actions.inert = true;
      try {
        const ok = await RepairFlow.updateWorkflow(r, patch, state);
        if (signal.aborted) return;
        if (!ok) {
          if (owner) owner.value = r.workflow?.assignee_id || '';
          return;
        }
        if (state === 300 || patch.opportunity === 'done') {
          closeModal(id);
          return;
        }
        // The list may now be filtered out. Always re-read the server revision
        // and event stream before enabling another order action on this ticket.
        const response = await BirdeskAuth.fetch('/smartassist/api/repairs/' + encodeURIComponent(r.id),
          {signal}, {quiet:true});
        const fresh = await response.json();
        if (signal.aborted) return;
        if (fresh.id !== r.id) throw new Error();
        body.inert = actions.inert = false;
        render(modal,fresh,target);
      } catch {
        if (!signal.aborted) {
          closeModal(id);
          BirdeskWorkspace.notify(t('Riapri la scheda per verificare l’aggiornamento.', 'Reopen the ticket to check the update.'), 'error');
        }
      } finally {
        saving = false;
        if (body.isConnected) body.inert = actions.inert = false;
      }
    }
    // Keep unsaved work, contact dates and part edits intact when another
    // workstation changes the team's settings while the detail is open.
    refreshOwner = () => {
      let bar = body.querySelector('.rw-toolbar');
      bar?.querySelector('[data-rw-owner]')?.remove();
      const markup = ownerControl(r);
      if (markup) {
        if (!bar) {
          bar = document.createElement('div');
          bar.className = 'rw-toolbar';
          body.querySelector('.rd-meta').after(bar);
        }
        const quote = bar.querySelector('.rw-quote');
        if (quote) quote.insertAdjacentHTML('afterend',markup);
        else bar.insertAdjacentHTML('afterbegin',markup);
      } else if (bar && !bar.childElementCount) bar.remove();
      owner = byId('rwOwner');
    };
    refreshOwner();
    body.addEventListener('change', event => {
      if (owner && event.target === owner && multiTechnician(r.workflow)) apply({assignee_id:owner.value},undefined,'assignee');
    }, {signal});
    noteForm?.addEventListener('submit', event => {
      event.preventDefault();
      const activity = byId('rwNote').value.trim();
      if (activity) apply({activity});
      else byId('rwNote').focus();
    }, {signal});
    function editOrder(action) {
      const row = action.closest('.rw-piece');
      const existing = row.querySelector('form');
      action.setAttribute('aria-expanded', String(!existing));
      if (existing) { existing.remove(); return; }
      const part = r.workflow.parts.find(item => item.id === row.querySelector('[data-part]').dataset.part);
      if (!part) return;
      const form = document.createElement('form');
      form.className = 'rw-fields';
      form.innerHTML = `<label>${t('Fornitore','Supplier')}<input data-supplier maxlength="128" autocomplete="off"></label>
        <label>${t('Arrivo previsto','Expected on')}<input data-expected type="date"></label>
        <button class="btn btn-primary btn-sm" type="submit">${t('Salva','Save')}</button>`;
      const supplier = form.querySelector('[data-supplier]');
      const due = form.querySelector('[data-expected]');
      supplier.value = part.supplier || '';
      due.value = part.expected_on || '';
      form.addEventListener('submit', event => {
        event.preventDefault();
        apply({part:{id:part.id,status:part.status,supplier:supplier.value.trim(),expected_on:due.value}},undefined,'parts');
      });
      row.append(form);
      supplier.focus();
    }
    body.addEventListener('click', event => {
      const action = event.target.closest('[data-rw]');
      if (!action || saving) return;
      const key = action.dataset.rw;
      switch (key) {
        case 'accept': apply({quote_decision:'accepted'},300); break;
        case 'decline': {
          closeModal(id);
          const {id:ticketId,number,year,state_id,updated_at,device_category,model,brand,
            customer_name,quote_amount,total_amount,advance_amount,mobile,phone,workflow} = r;
          RepairFlow.declineQuote({id:ticketId,number,year,state_id,updated_at,device_category,model,brand,
            customer_name,quote_amount,total_amount,advance_amount,mobile,phone,workflow:{outcome:workflow?.outcome}});
          break;
        }
        case 'edit-order': editOrder(action); break;
        case 'activity':
          noteForm.hidden = !noteForm.hidden;
          action.setAttribute('aria-expanded', String(!noteForm.hidden));
          if (!noteForm.hidden) byId('rwNote').focus();
          break;
        case 'start':
        case 'external': apply({},300); break;
        case 'opportunity': apply({opportunity:'done'}); break;
        case 'parent': closeModal(id); open(r.workflow.parent_id); break;
        case 'received':
        case 'ordered': {
          const partId = action.dataset.part;
          const last = key === 'received' && r.workflow.parts.every(p => p.status === 'received' || p.id === partId);
          apply({part:{id:partId,status:key}}, last ? 300 : undefined, 'parts');
          break;
        }
      }
    }, {signal});
    if (focus) {
      const target = focus === 'assignee' ? owner : focus === 'parts' ? body.querySelector('[data-part]') || byId('repairDetailPart') : control(focus);
      if (focus === 'activity') target?.click();
      else target?.focus();
    }
  }

  function render(modal, r, focus) {
    rendered?.abort();
    rendered = new AbortController();
    const {signal} = rendered;
    const en = saIsEn(), ready = r.state_id === 600, parts = r.state_id === 400;
    const total = Math.round(r.total_amount * 100), paid = Math.round(r.advance_amount * 100);
    const notes = [];
    // Some imported records also contain unlock instructions in free-text fields.
    function note(value) {
      if (!value) return '—';
      const masked = BirdeskCore.receiptText(value, r.pin, false, true);
      if (masked === value) return esc(value);
      const index = notes.push({value, masked}) - 1;
      return `<span data-rd-note="${index}">${esc(masked)}</span>`;
    }
    const task = note(r.defect), backup = note(r.backup_data), results = note(r.resolution);
    const delivery = note(r.return_notes), accessories = note(r.accessories);
    const timeline = history(r, en, note);
    const waiting = parts && !r.workflow?.parts?.length && pendingParts(r.history, note);
    const customerType = r.customer_type === 'Azienda' ? (en ? 'Business' : 'Azienda') : (en ? 'Individual' : 'Privato');
    const wa = ready ? r.pickup_notified_at ? (en ? 'WhatsApp reminder' : 'Sollecito WhatsApp') : (en ? 'Notify via WhatsApp' : 'Avvisa via WhatsApp') : 'WhatsApp';
    const draft = r.handover_document === 'B' ? (en ? 'Counter sale' : 'Vendita al banco')
      : r.handover_document === 'I' ? (en ? 'Invoice' : 'Fattura') : '';
    // Older Store versions expose only the WhatsApp pickup confirmation.
    const showContacts = r.pickup_history?.length || (ready && (r.workflow || Array.isArray(r.pickup_history)));
    const button = (cmd, label, style = 'secondary') =>
      `<button type="button" class="btn btn-${style}" id="repairDetail${cmd}" data-rd-action="${cmd}">${label}</button>`;
    const addPart = parts ? button('Part', en ? 'Add part' : 'Aggiungi ricambio') : '';
    const tools = shortcuts(r, note, addPart);
    const canReveal = r.pin || notes.length;
    const placeholder = r.pin ? '••••••' : r.pin_present ? (en ? 'Unavailable' : 'Non disponibile')
      : notes.length ? (en ? 'See notes' : 'Vedi note') : (en ? 'Not recorded' : 'Non registrato');

    byId('repairDetailTitle').textContent = `${en ? 'Ticket' : 'Scheda'} #${r.number}/${r.year}`;
    byId('repairDetailState').innerHTML = `<i style="background:${BirdeskCore.safeColor(r.state_color)}"></i>${esc(saStateName(r.state_id, r.state_name))}`;
    byId('repairDetailContent').innerHTML = `
      <div class="rd-meta">
        <span>${en ? 'Received' : 'Accettata'} ${when(r.created_at)}</span>
        ${r.updated_at && r.updated_at !== r.created_at ? `<span>${en ? 'Updated' : 'Aggiornata'} ${when(r.updated_at)}</span>` : ''}
        ${draft ? `<span>${en ? 'Easyfatt draft' : 'Bozza Easyfatt'} · ${draft}</span>` : ''}
        ${r.epson_receipt ? `<span class="checkout-receipt">${esc(r.epson_receipt)}</span>` : ''}
        ${r.epson_pending ? `<span class="checkout-pending">${en ? 'Check the Epson journal with an administrator' : 'Verifica il giornale Epson con un amministratore'}</span>` : ''}
        ${r.tracking_code ? `<span class="mono" aria-label="${en ? 'Tracking code' : 'Codice di tracciamento'}">${esc(r.tracking_code)}</span>` : ''}
      </div>
      ${tools}
      <div class="rd-grid">
        <section>
          <h4>${en ? 'Device' : 'Apparato'}${r.model ? ' · ' + esc(saCategory(r.device_category)) : ''}</h4>
          <strong>${esc(saDeviceName(r))}</strong>
          ${r.serial ? `<p>${en ? 'Serial number' : 'Seriale'} · <span class="mono">${esc(r.serial)}</span></p>` : ''}
          <p>${en ? 'Accessories' : 'Accessori'} · ${accessories}</p>
        </section>
        <section>
          <h4>${en ? 'Customer' : 'Cliente'} · ${customerType}</h4>
          <strong>${esc(r.customer_name)}</strong>
          <p>${esc([r.mobile, r.phone].filter(Boolean).join(' · '))}</p>
          ${r.email ? `<p>${esc(r.email)}</p>` : ''}
        </section>
        <section class="rd-task">
          <h4>${en ? 'Reported issue and instructions' : 'Difetto e lavoro richiesto'}</h4>
          <p>${task}</p>
          <h4>${en ? 'Data to back up' : 'Dati da salvare'}</h4>
          <p>${backup}</p>
        </section>
        <section>
          <h4>PIN / Password</h4>
          <div class="rd-unlock">
            <b class="mono" id="repairDetailPin" dir="auto">${placeholder}</b>
            ${canReveal ? `<button type="button" id="repairDetailReveal" aria-controls="repairDetailPin" aria-pressed="false" class="btn btn-sm btn-secondary">${en ? 'Show' : 'Mostra'}</button>` : ''}
          </div>
          ${ready || r.pickup_notified_at ? `<h4>${en ? 'Pickup' : 'Ritiro'}</h4><p>${pickupInfo(r)}</p>` : ''}
          ${waiting ? `<h4>${en ? 'Parts awaited' : 'Ricambi in attesa'}</h4><p>${waiting}</p>` : ''}
          ${r.workflow?.parts?.length ? '' : addPart}
        </section>
        ${r.resolution || r.return_notes ? `<section class="rd-wide">
          ${r.resolution ? `<h4>${en ? 'Work performed' : 'Lavori eseguiti'}</h4><p>${results}</p>` : ''}
          ${r.return_notes ? `<h4>${en ? 'Return notes' : 'Note di riconsegna'}</h4><p>${delivery}</p>` : ''}
        </section>` : ''}
      </div>
      <dl class="rd-amounts">
        <div><dt>${en ? 'Quote' : 'Preventivo'}</dt><dd>${BirdeskCore.money(Math.round(r.quote_amount * 100))}</dd></div>
        <div><dt>${en ? 'Total' : 'Totale'}</dt><dd>${BirdeskCore.money(total)}</dd></div>
        <div><dt>${en ? 'Deposit' : 'Acconto'}</dt><dd>${BirdeskCore.money(paid)}</dd></div>
        <div><dt>${paid > total ? (en ? 'Excess deposit' : 'Acconto eccedente') : (en ? 'Balance due' : 'Saldo')}</dt><dd>${BirdeskCore.money(Math.abs(total - paid))}</dd></div>
      </dl>
      ${showContacts ? window.PickupDesk?.detail(r) || '' : ''}
      <section class="rd-history"><h4>${en ? 'Ticket history' : 'Storico lavorazione'}</h4>${timeline}</section>`;

    byId('repairDetailActions').innerHTML = `
      ${r.customer_id ? button('Remote', en ? 'Remote support' : 'Teleassistenza') : ''}
      ${r.state_id === 700 && !r.epson_pending ? button('Warranty',t('Rientro in garanzia','Warranty return')) : ''}
      ${button('Print', en ? 'Preview A4' : 'Anteprima A4')}
      ${ready || r.mobile ? button('WhatsApp', wa, 'whatsapp') : ''}
      ${ready && !r.epson_pending && !r.epson_receipt ? button('Handover', en ? 'Return device' : 'Riconsegna') : ''}
      ${r.epson_pending || r.epson_receipt ? '' : button('Edit', en ? 'Edit' : 'Modifica', 'primary')}`;
    const reveal = byId('repairDetailReveal');
    if (reveal) {
      const show = visible => {
        reveal.setAttribute('aria-pressed', String(visible));
        reveal.textContent = visible ? (en ? 'Hide' : 'Nascondi') : (en ? 'Show' : 'Mostra');
        byId('repairDetailPin').textContent = visible && r.pin ? r.pin : placeholder;
        modal.querySelectorAll('[data-rd-note]').forEach(node => {
          node.textContent = notes[node.dataset.rdNote][visible ? 'value' : 'masked'];
        });
      };
      reveal.addEventListener('click', () => show(reveal.getAttribute('aria-pressed') !== 'true'), {signal});
      window.addEventListener('blur', () => show(false), {signal});
      document.addEventListener('visibilitychange', () => { if (document.hidden) show(false); }, {signal});
    }
    bindShortcuts(modal, r, signal, focus);
    modal.addEventListener('click', event => {
      const command = event.target.closest('[data-rd-action]')?.dataset.rdAction;
      if (!command) return;
      closeModal(id);
      switch (command) {
        case 'Warranty': openWizard(r); break;
        case 'Edit': openEditModal(r.id); break;
        case 'Print': openDoubleReceipt(r.id, true); break;
        case 'WhatsApp': openWhatsAppModal(r.id, ready, true); break;
        case 'Remote': BirdeskWorkspace.fromRecord({ customerId:r.customer_id, customerName:r.customer_name,
          repairId:r.id, repairNumber:r.number + '/' + r.year }); break;
        case 'Part': {
          const {id, number, year, customer_name, device_category, brand, model, state_id, updated_at} = r;
          window.RepairFlow.addPart({id, number, year, customer_name, device_category, brand, model, state_id, updated_at});
          break;
        }
        case 'Handover': {
          // Reuse the list's existing confirmation and revision checks, never skip them.
          const row = allRepairs.find(item => item.id === r.id);
          const target = byId('repairsTableBody').querySelector(`[data-action="handover"][data-id="${CSS.escape(r.id)}"]`);
          if (target && row?.updated_at === r.updated_at) target.click();
          else {
            BirdeskWorkspace.notify(en ? 'Ticket changed. Check the refreshed list.' : 'Scheda modificata. Verifica l’elenco aggiornato.', 'error');
            loadRepairs();
          }
          break;
        }
      }
    }, {signal});
  }

  async function open(repairId, trigger, focus) {
    if (!repairId || !BirdeskAuth.authenticated || BirdeskAuth.capabilities?.mfa_enrollment_required) return;
    if (document.querySelector('.modal-overlay.active')) return;
    const en = saIsEn();
    let modal = byId(id);
    if (!modal) {
      modal = document.createElement('div');
      modal.id = id;
      modal.className = 'modal-overlay';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-labelledby', 'repairDetailTitle');
      byId('workspace').appendChild(modal);
    }
    request = new AbortController();
    const {signal} = request;
    modal.innerHTML = `<div class="modal">
      <div class="modal-header">
        <h3 id="repairDetailTitle">${en ? 'Ticket' : 'Scheda'}</h3>
        <span id="repairDetailState"></span>
        <button type="button" class="modal-close" data-action="close-modal" data-modal="${id}" aria-label="${en ? 'Close' : 'Chiudi'}">×</button>
      </div>
      <div class="modal-body" id="repairDetailContent" role="region" aria-labelledby="repairDetailTitle" tabindex="0">
        <p role="status">${en ? 'Loading ticket…' : 'Caricamento scheda…'}</p>
      </div>
      <div class="modal-footer" id="repairDetailActions"></div>
    </div>`;
    modal.addEventListener('click', event => { if (event.target === modal) closeModal(id); }, {signal});
    window.addEventListener('pagehide', () => closeModal(id), {signal});
    trigger?.focus({preventScroll:true});
    openModal(id);
    try {
      const res = await BirdeskAuth.fetch('/smartassist/api/repairs/' + encodeURIComponent(repairId), {signal}, {quiet:true});
      const repair = await res.json();
      if (signal.aborted) return;
      if (String(repair.id) !== String(repairId)) throw new Error();
      render(modal, repair, focus);
    } catch (error) {
      if (signal.aborted) return;
      const message = error.status === 404 ? (en ? 'Ticket no longer available.' : 'Scheda non più disponibile.')
        : (en ? 'Could not load the ticket. Close and try again.' : 'Impossibile caricare la scheda. Chiudi e riprova.');
      byId('repairDetailContent').innerHTML = `<p role="alert">${message}</p>`;
    }
  }

  return {open, suspend, refreshTeam:() => refreshOwner?.()};
})();
