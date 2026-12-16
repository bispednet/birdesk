// Read-only ticket. Keep the PIN out of the DOM until the operator reveals it.
window.RepairDetail = (() => {
  'use strict';
  const id = 'repairDetailModal';
  const byId = key => document.getElementById(key);
  const esc = value => BirdeskCore.escape(value);
  let request;

  function suspend() {
    request?.abort();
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
    if (!repair.history?.length) {
      return `<p class="muted">${en ? 'No changes recorded.' : 'Nessuna variazione registrata.'}</p>`;
    }
    // The store returns newest first, including entries at the same local time.
    return `<ol class="rd-timeline">${repair.history.map(event => {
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

  function render(modal, r, signal) {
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
    const waiting = parts && pendingParts(r.history, note);
    const canReveal = r.pin || notes.length;
    const placeholder = r.pin ? '••••••' : r.pin_present ? (en ? 'Unavailable' : 'Non disponibile')
      : notes.length ? (en ? 'See notes' : 'Vedi note') : (en ? 'Not recorded' : 'Non registrato');
    const customerType = r.customer_type === 'Azienda' ? (en ? 'Business' : 'Azienda') : (en ? 'Individual' : 'Privato');
    const wa = ready ? r.pickup_notified_at ? (en ? 'WhatsApp reminder' : 'Sollecito WhatsApp') : (en ? 'Notify via WhatsApp' : 'Avvisa via WhatsApp') : 'WhatsApp';
    const draft = r.handover_document === 'B' ? (en ? 'Counter sale' : 'Vendita al banco')
      : r.handover_document === 'I' ? (en ? 'Invoice' : 'Fattura') : '';
    const button = (cmd, label, style = 'secondary') =>
      `<button type="button" class="btn btn-${style}" id="repairDetail${cmd}" data-rd-action="${cmd}">${label}</button>`;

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
          ${parts ? button('Part', en ? 'Add part' : 'Aggiungi ricambio') : ''}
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
      <section class="rd-history"><h4>${en ? 'Ticket history' : 'Storico lavorazione'}</h4>${timeline}</section>`;

    byId('repairDetailActions').innerHTML = `
      ${r.customer_id ? button('Remote', en ? 'Remote support' : 'Teleassistenza') : ''}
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
    modal.addEventListener('click', event => {
      const command = event.target.closest('[data-rd-action]')?.dataset.rdAction;
      if (!command) return;
      closeModal(id);
      switch (command) {
        case 'Edit': openEditModal(r.id); break;
        case 'Print': openDoubleReceipt(r.id, true); break;
        case 'WhatsApp': openWhatsAppModal(r.id, ready); break;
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

  async function open(repairId, trigger) {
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
      render(modal, repair, signal);
    } catch (error) {
      if (signal.aborted) return;
      const message = error.status === 404 ? (en ? 'Ticket no longer available.' : 'Scheda non più disponibile.')
        : (en ? 'Could not load the ticket. Close and try again.' : 'Impossibile caricare la scheda. Chiudi e riprova.');
      byId('repairDetailContent').innerHTML = `<p role="alert">${message}</p>`;
    }
  }

  return {open, suspend};
})();
