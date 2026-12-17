// Workshop queue, collection appointments and local customer drafts.
window.PickupDesk = (() => {
  'use strict';
  const by = id => document.getElementById(id);
  const t = (it,en) => saIsEn() ? en : it;
  const esc = v => escapeHtml(String(v ?? ''));
  const date = d => String(d || '').split('-').reverse().join('/');
  function label(r) {
    if (r.alert === 'followup') return t('Promemoria 48 h','48h reminder');
    if (r.alert === 'second') return t('Promemoria 10 gg','10-day reminder');
    if (r.alert === 'reminder') return t('Ultimo sollecito','Final reminder');
    if (r.pickup_notified_at && Number.isInteger(r.pickup_days)) return t('Scrivi su WhatsApp','Write on WhatsApp');
    return '';
  }
  function row(r) {
    const w = r.workflow;
    if (!w) return '';
    const actions = [];
    function link(focus,text,priority=false) {
      actions.push(`<button type="button" class="desk-action" data-job="${focus}"${priority?' data-priority':''}>${esc(text)}</button>`);
    }
    const parts = w.parts || [];
    if (r.state_id === 400) {
      const needed = parts.find(p=>p.status==='needed');
      const due = parts.filter(p=>p.status==='ordered').sort((a,b)=>(a.expected_on||'9999').localeCompare(b.expected_on||'9999'))[0];
      if (needed) link('parts', needed.legacy ? t('Verifica ordine','Check order') : t('Da ordinare','To order'),true);
      else if (due) link('parts', (r.alert==='parts' ? t('Verifica arrivo','Check arrival') : t('Ordinato','Ordered'))+
        (due.expected_on?' · '+date(due.expected_on):''), r.alert==='parts');
    }
    if (r.state_id===450 && w.external) link('external', w.external.name +
      (w.external.due_on ? ' · '+date(w.external.due_on) : ''),r.alert==='external');
    if (r.alert==='work') link('activity',t('Aggiorna lavoro','Log progress'),true);
    if (w.opportunity==='open' && [600,700].includes(r.state_id)) link('opportunity',t('Nuovo prodotto','New product'),true);
    if (w.warranty && w.warranty!=='none') actions.push(`<span>${t('Garanzia','Warranty')}</span>`);
    const showOwner = r.state_id<700 && multiTechnician(w);
    if (showOwner && !r.epson_receipt && !r.epson_pending && meta.operators?.length) {
      const team = [...meta.operators];
      if (w.assignee_id && !team.some(o=>o.id===w.assignee_id)) {
        team.unshift({id:w.assignee_id,name:w.assignee_name||t('Non attivo','Inactive')});
      }
      const title=t('Tecnico','Technician')+' · #'+r.number+'/'+r.year;
      actions.push(`<select class="desk-owner" aria-label="${esc(title)}" title="${esc(title)}">
        <option value="">${t('Assegna','Assign')}</option>
        ${team.map(o=>`<option value="${esc(o.id)}"${o.id===w.assignee_id?' selected':''}>${esc(o.name)}</option>`).join('')}
      </select>`);
    } else if (showOwner && w.assignee_name) actions.push(`<span>${esc(w.assignee_name)}</span>`);
    return actions.length?`<div class="desk-line">${actions.join('')}</div>`:'';
  }
  function detail(r) {
    const events = r.pickup_history || [], ready = r.state_id===600 && r.pickup_token;
    const today=pickupCalendar.format(Date.now());
    const steps = {initial:t('Primo avviso','First notice'), followup:t('Promemoria 48 h','48h reminder'),
      second:t('Promemoria 10 gg','10-day reminder'), final:t('Ultimo sollecito','Final reminder'),
      appointment:t('Ritiro concordato','Pickup agreed'), cancel:t('Data rimossa','Date cleared'),
      contact:t('Contatto','Contact')};
    const log = events.map(e=>{
      const channel = e.channel==='phone' ? t('Telefonata','Phone') : e.channel==='whatsapp' ? 'WhatsApp' : '';
      return `<li>${[steps[e.step]||steps.contact,channel,date(e.agreed_on)].filter(Boolean).map(esc).join(' · ')}
        <small>${esc(BirdeskCore.dateTime(e.at))} · ${esc(e.actor)}</small></li>`;
    }).join('');
    return `<details class="contact-log" data-ticket="${esc(r.id)}" data-cycle="${esc(r.pickup_token)}">
      <summary>${ready?t('Telefonata e data di ritiro','Phone call and pickup date'):t('Contatti per il ritiro','Pickup contacts')}${events.length?' · '+events.length:''}</summary>
      ${ready ? `<p>${t('Registra la chiamata solo se hai avvisato il cliente.','Record a call only after notifying the customer.')}</p>
      <div class="contact-row">
        <label for="agreedOn">${t('Ritiro concordato','Pickup date')}</label>
        <input id="agreedOn" type="date" min="${today}" value="${r.pickup_agreed_on>=today?esc(r.pickup_agreed_on):''}">
        <button type="button" class="btn btn-secondary btn-sm" data-contact="phone">${t('Avvisato per telefono','Notified by phone')}</button>
        ${r.pickup_notified_at?`<button type="button" class="btn btn-secondary btn-sm" data-contact="plan">${t('Salva data','Save date')}</button>`:''}
        ${r.pickup_agreed_on?`<button class="text-button" type="button" data-contact="cancel">${t('Rimuovi data','Clear date')}</button>`:''}
      </div><div class="contact-error" role="status"></div>` : ''}
      ${log?`<ol>${log}</ol>`:''}</details>`;
  }
  async function record(el) {
    const box = el.closest('.contact-log'), input = box.querySelector('input'), msg=box.querySelector('[role=status]');
    const channel=el.dataset.contact, agreed=channel==='cancel'?'':input.value;
    if(channel!=='cancel' && (!input.checkValidity() || (channel==='plan'&&!agreed))) {
      input.focus(); msg.textContent=t('Scegli una data da oggi in poi.','Choose today or a later date.');return;
    }
    if(box.dataset.saving) return;
    box.dataset.saving='1';
    box.querySelectorAll('button,input').forEach(x=>x.disabled=true);
    const data={pickup_token:box.dataset.cycle,channel:channel==='phone'?'phone':'plan'};
    if(channel!=='phone'||agreed) data.agreed_on=agreed;
    try {
      await BirdeskAuth.fetch('/smartassist/api/repairs/'+encodeURIComponent(box.dataset.ticket)+'/pickup-notice',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(15000)
      });
      if(!box.isConnected||by('workspace').hidden)return;
      closeModal('repairDetailModal');
      BirdeskWorkspace.notify(channel==='phone'?t('Telefonata registrata','Call recorded'):t('Ritiro aggiornato','Pickup updated'));
      await Promise.all([loadRepairs(), loadStats()]);
    } catch (e) {
      msg.textContent=e.status===409?t('Riapri la scheda. Il ritiro è cambiato.','Reopen the ticket. Pickup has changed.'):
        t('Controlla lo storico prima di riprovare.','Check the history before trying again.');
      if(e.status!==409) {
        delete box.dataset.saving;
        box.querySelectorAll('button,input').forEach(x=>x.disabled=false);
      }
    }
  }
  document.addEventListener('click', e=>{
    const button=e.target.closest('button[data-contact],button[data-job]');
    if (!button) return;
    if(button.dataset.contact) return void record(button);
    const id=button.closest('tr[data-repair-id]')?.dataset.repairId;
    if(id) window.RepairDetail.open(id,button,button.dataset.job);
  });

  document.addEventListener('change',async e=>{
    const select=e.target;
    if(!select.matches('.desk-owner')) return;
    const id=select.closest('tr[data-repair-id]')?.dataset.repairId;
    const r=allRepairs.find(item=>item.id===id);
    if(!r?.workflow || select.disabled)return;
    const value=select.value;
    select.disabled=true;
    try {
      if(!await window.RepairFlow.updateWorkflow(r,{assignee_id:value})) select.value=r.workflow.assignee_id||'';
    } finally { select.disabled=false; }
  });

  // All names, numbers, prices and product data are substituted locally.
  function prepare(r, fields, saved, en) {
    const text = (it,eng)=>en?eng:it;
    const ready = r.state_id===600, outcome = r.workflow?.outcome;
    const unrepaired = ['unrepaired','irreparable','declined','uneconomical'].includes(outcome);
    const awaiting = r.state_id===200;
    const reminder = ready && !!r.pickup_notified_at;
    const hasDate = ready && r.pickup_agreed_on && r.pickup_agreed_on>=pickupCalendar.format(Date.now());
    const scenario = !ready ? awaiting && r.quote_amount>0 ? 'estimate' : r.state_id===400 ? 'parts' : 'update'
      : r.alert==='reminder' ? 'final_reminder' : reminder ? 'reminder' : unrepaired ? 'unrepaired' : 'ready';
    const due = ready && Number(r.total_amount)>Number(r.advance_amount||0);
    const device = saDeviceName(r) || text('Dispositivo','Device');
    const formatted = cents => (cents/100).toLocaleString(en?'en-GB':'it-IT',{minimumFractionDigits:2,maximumFractionDigits:2})+' €';
    const values = {...fields, MODEL:device, QUOTE:formatted(Math.round(Number(r.quote_amount||0)*100)),
      DUE:formatted(Math.max(0, Math.round(Number(r.total_amount||0)*100)-Math.round(Number(r.advance_amount||0)*100)))};
    const tokens = ['NOME','ID_RPR_NO','MODEL'];
    if (due) tokens.push('DUE');
    if (scenario==='estimate') tokens.push('QUOTE');
    if (values.SHOP) tokens.push('SHOP');
    const fixedDate=hasDate && scenario!=='final_reminder';
    const event=fixedDate?'appointment':scenario==='reminder' && ['followup','second'].includes(r.alert)?r.alert:scenario;
    const override=meta.shop.whatsapp_templates?.[event];
    if(override)return {scenario,tokens,values,template:override.replaceAll('[DATE]',date(r.pickup_agreed_on)),fixedDate,local:true};
    const legacyDefault = /^Salve\.\s*Stiamo ad informarla che la riparazione Nr\.\s*\[ID_RPR_NO\] è pronta per il ritiro\.\s*\[SHOP\]$/i.test(saved);
    const custom = saved && !legacyDefault && saved!=='La riparazione è pronta per il ritiro.' &&
      !unrepaired && !hasDate && !['no_fault','replaced'].includes(outcome) &&
      ready && (!reminder || !['followup','second','reminder'].includes(r.alert));
    // Keep explicit shop templates on the original first-notice path.
    if (custom) return {scenario,tokens,values,template:saved};
    const greeting=text('Buongiorno [NOME],','Hello [NOME],');
    const ref=text('[MODEL] (scheda [ID_RPR_NO])','[MODEL] (ticket [ID_RPR_NO])');
    let body;
    if(scenario==='estimate') body=text('il preventivo per '+ref+' è di [QUOTE]. Ci conferma se possiamo procedere?',
      'the estimate for '+ref+' is [QUOTE]. May we go ahead?');
    else if(scenario==='parts') body=text('siamo in attesa dei ricambi per '+ref+'. La aggiorneremo appena disponibili.',
      'we are waiting for parts for '+ref+'. We will update you when they arrive.');
    else if(scenario==='update') body=text('ci può ricontattare per la scheda [ID_RPR_NO] ([MODEL])?',
      'please contact us about ticket [ID_RPR_NO] ([MODEL]).');
    else if(scenario==='final_reminder') body=text('ultimo sollecito per il ritiro di '+ref+'. La invitiamo a contattarci per concordare il ritiro.',
      'this is a final reminder to collect '+ref+'. Please contact us to arrange collection.');
    else if(hasDate) body=text('le ricordiamo il ritiro di '+ref+' concordato per il [DATE].',
      'your agreed collection date for '+ref+' is [DATE].');
    else if(scenario==='reminder') body=r.alert==='second'
      ? text(ref+' è ancora in negozio. Può indicarci quando passerà per il ritiro?',ref+' is still at the shop. When can you collect it?')
      : text('le ricordiamo che '+ref+' è disponibile per il ritiro.', 'a reminder that '+ref+' is ready for collection.');
    else {
      const reason={
        unrepaired:text('Il dispositivo non è stato riparato.','The device was not repaired.'),
        irreparable:text('Il dispositivo non è riparabile.','The device cannot be repaired.'),
        repaired:text('La riparazione è terminata.','The repair is complete.'),
        replaced:text('Abbiamo completato la sostituzione.','The replacement is ready.'),
        declined:text('Come concordato, non abbiamo eseguito la riparazione.','As agreed, we have not carried out the repair.'),
        uneconomical:text('La riparazione non è risultata conveniente.','The repair was not cost-effective.'),
        no_fault:text('Durante le verifiche non abbiamo riscontrato il difetto segnalato.','We could not reproduce the reported fault.')
      }[outcome];
      body=text(ref+' è disponibile per il ritiro.',ref+' is ready for collection.')+(reason?' '+reason:'');
    }
    const local = [greeting, body, due?text('Saldo al ritiro [DUE].','Balance due [DUE].'):'','[SHOP]'].filter(Boolean).join(' ');
    return {scenario,tokens,values,template:local.replace('[DATE]',date(r.pickup_agreed_on)),
      local:true, fixedDate};
  }

  // One shared set of optional templates for the shop, separate from personal credentials.
  function templates(shop) {
    if(!shop.whatsapp_templates)return '';
    const events={
      estimate:t('Preventivo','Estimate'),parts:t('Ricambi','Parts'),update:t('Richiesta di contatto','Contact request'),
      unrepaired:t('Ritiro senza riparazione','Collection without repair'),followup:t('Promemoria 48 h','48h reminder'),
      second:t('Promemoria 10 giorni','10-day reminder'),reminder:t('Sollecito manuale','Manual reminder'),
      appointment:t('Ritiro concordato','Agreed pickup'),final_reminder:t('Ultimo sollecito','Final reminder')
    };
    return `<details id="shopMessages" class="full-width wa-settings">
      <summary>${t('Altri messaggi WhatsApp','Other WhatsApp messages')}</summary>
      <p class="field-help">${t('Lascia il testo vuoto per usare la bozza automatica.','Leave blank to use the automatic message.')}</p>
      <select aria-label="${t('Messaggio','Message')}" id="waTemplateEvent">${Object.entries(events).map(([k,name])=>`<option value="${k}">${name}</option>`).join('')}</select>
      ${Object.keys(events).map(k=>{
        const extra=k==='estimate'?'[QUOTE]':k==='appointment'?'[DATE]':'';
        const due=!['estimate','parts','update'].includes(k)?' [DUE]':'';
        return `<div data-event="${k}"${k==='estimate'?'':' hidden'}>
          <label for="waTpl-${k}" class="field-help">[NOME] [MODEL] [ID_RPR_NO] [SHOP] [PHONE] [EMAIL] [WEBSITE] [SUPPORT] [TERMS]${due} ${extra?' · '+extra+' '+t('obbligatorio','required'):''}</label>
          <textarea id="waTpl-${k}" aria-label="${events[k]}" rows="3" maxlength="480" data-due="${!!due}" data-required="${extra}" placeholder="${t('Automatico','Automatic')}">${esc(shop.whatsapp_templates[k])}</textarea>
        </div>`;
      }).join('')}
    </details>`;
  }
  function bindTemplates() {
    const box=by('shopMessages'),select=by('waTemplateEvent');
    if(!box)return;
    const show=()=>box.querySelectorAll('[data-event]').forEach(p=>p.hidden=p.dataset.event!==select.value);
    select.onchange=show;
    for(const field of box.querySelectorAll('textarea')) {
      field.oninput=()=>{
        const s=field.value.trim(),required=field.dataset.required;
        const unknown=s.replace(/\[(?:NOME|MODEL|ID_RPR_NO|SHOP|PHONE|EMAIL|WEBSITE|SUPPORT|TERMS)\]/g,'')
          .replaceAll(field.dataset.due==='true'?'[DUE]':'','').replaceAll(required,'');
        field.setCustomValidity(!s?'':required&&!s.includes(required)?t('Inserisci ','Add ')+required:
          /[\[\]]/.test(unknown)?t('Usa solo i campi indicati.','Use only the fields listed.'):'');
      };
      field.oninvalid=()=>{
        box.open=true;
        select.value=field.parentElement.dataset.event;
        show();
      };
    }
  }
  function readTemplates() {
    const box=by('shopMessages');
    if(!box)return undefined;
    return Object.fromEntries([...box.querySelectorAll('[data-event]')].map(p=>[p.dataset.event,p.querySelector('textarea').value.trim()]).filter(([,v])=>v));
  }

  // Personal to this Windows user. No key is ever read back into JavaScript.
  const native = () => window.__smartassistWA === true && typeof window.chrome?.webview?.postMessage==='function';
  const jobs = new Set();
  function request(action,suffix='') {
    if(!native()) return Promise.resolve({status:'unavailable'});
    const bridge=window.chrome.webview;
    const id=Array.from(crypto.getRandomValues(new Uint32Array(4)),x=>x.toString(16).padStart(8,'0')).join('');
    return new Promise(resolve=>{
      const finish = result=>{
        clearTimeout(timeout); jobs.delete(finish); bridge.removeEventListener('message',onMessage); resolve(result);
      };
      const onMessage=({data})=>{
        if(data?.type==='smartassist-wa' && data.action===action && data.id===id) finish(data);
      };
      const timeout=setTimeout(()=>finish({status:'timeout'}),18000);
      jobs.add(finish);
      bridge.addEventListener('message',onMessage);
      try {bridge.postMessage('smartassist-wa:'+action+':'+id+(suffix?':'+suffix:''));}
      catch {finish({status:'error'});}
      suffix='';
    });
  }
  function options(en) {
    if(!native()) return '';
    return `<details class="wa-settings" id="waSettings">
      <summary>${en?'WhatsApp · Optional writing assistant':'WhatsApp · Assistente di scrittura'}</summary>
      <p class="field-help">${en?'GemRouter receives the message category and placeholder names only when you choose Rephrase. Customer details are added on this PC.':'Con Riformula, GemRouter riceve il tipo di messaggio e i nomi dei campi. SmartAssist aggiunge i dati del cliente su questo PC.'}</p>
      <label for="waKey">${en?'GemRouter API key · Windows user':'Chiave API GemRouter · utente Windows'}</label>
      <div class="pickup-tools"><input id="waKey" disabled type="password" autocomplete="off" spellcheck="false" maxlength="1024" placeholder="${en?'Paste key':'Incolla la chiave'}">
      <button type="button" class="btn btn-secondary btn-sm" id="waKeySave" disabled>${en?'Save key':'Salva chiave'}</button>
      <button type="button" class="text-button" id="waKeyRemove" hidden>${en?'Remove':'Rimuovi'}</button></div>
      <p id="waKeyInfo" class="field-help" role="status"></p></details>`;
  }
  function bindOptions(isCurrent) {
    bindTemplates();
    const box=by('waSettings');
    if(!box)return;
    const key=by('waKey'),save=by('waKeySave'),remove=by('waKeyRemove'),info=by('waKeyInfo');
    const sync=()=>save.disabled=key.disabled||!/^[!-~]{8,1024}$/.test(key.value.trim());
    key.oninput=sync;
    let pending=false;
    async function apply(action) {
      if(pending || (action!=='status' && key.disabled)) return;
      pending=true;
      key.disabled=save.disabled=remove.disabled=true;
      const job=request(action,action==='save'?key.value.trim():'');
      key.value='';
      const res=await job;
      pending=false;
      if(!box.isConnected||!isCurrent()) return;
      key.disabled=remove.disabled=false;
      sync();
      if(res.status==='ok') {
        remove.hidden=!res.configured;
        info.textContent=res.configured?t('Chiave salvata per questo utente Windows.','Key saved for this Windows user.'):t('Bozze locali attive.','Local drafts enabled.');
      } else info.textContent=t('Operazione non riuscita. Riprova.','Operation failed. Try again.');
    }
    save.onclick=()=>apply('save');
    remove.onclick=()=>apply('remove');
    box.ontoggle=()=>{
      if(!box.open){key.value='';key.disabled=true;sync();return;}
      if(!key.value)apply('status');
    };
  }
  function clearDraft() {
    const tools=by('waTools');
    if(tools){tools.replaceChildren();tools.hidden=true;}
  }
  function suspend() {
    if(by('waKey')) by('waKey').value='';
    for(const cancel of [...jobs])cancel({status:'cancelled'});
    clearDraft();
  }
  async function attach(draft, prepared) {
    if(!native() || !prepared || prepared.fixedDate || draft.unresolved.length) return;
    const tools=by('waTools'), editor=by('waMsg');
    const current=()=>draft===whatsAppDraft && !draft.stale && !draft.saving && !draft.opened;
    const status=await request('status');
    if(!current()||status.status!=='ok'||!status.configured) return;
    tools.innerHTML=`<button type="button" class="text-button" id="waRephrase">${t('Riformula','Rephrase')}</button>
      <button type="button" class="text-button" id="waUndo" hidden>${t('Ripristina','Undo')}</button>
      <small role="status" id="waHint"></small>`;
    tools.hidden=false;
    const rewrite=by('waRephrase'),undo=by('waUndo'),hint=by('waHint');
    let original='';
    undo.onclick=()=>{
      if(!current())return;
      editor.value=original; undo.hidden=true; hint.textContent='';resetWhatsAppConfirmation();
    };
    rewrite.onclick=async()=>{
      if(!current()||rewrite.disabled)return;
      const previous=editor.value;
      const {tokens,values,scenario}=prepared;
      rewrite.disabled=true;hint.textContent=t('Preparazione…','Preparing…');
      // Deliberately omit the editable message and every field value.
      const res=await request('draft',[saIsEn()?'en':'it',scenario,tokens.join(',')].join(':'));
      if(!current()||!rewrite.isConnected)return;
      rewrite.disabled=false;
      if(previous!==editor.value){hint.textContent='';return;}
      const text=typeof res.text==='string'?res.text:'';
      const placeholders=[...text.matchAll(/\[([A-Z_]+)\]/g)].map(m=>m[1]);
      if(res.status!=='ok'||!text.trim()||text.length>360||
        placeholders.length!==tokens.length||!tokens.every(k=>placeholders.includes(k))||
        /[\d\[\]<>€$@:/\\]/.test(text.replace(/\[[A-Z_]+\]/g,''))) {
        hint.textContent=res.status==='unauthorized'?t('Controlla la chiave nelle opzioni.','Check the key in settings.'):
          t('Bozza locale mantenuta.','Kept the local draft.');
        return;
      }
      if(undo.hidden)original=previous;
      editor.value=text.replace(/\[([A-Z_]+)\]/g,(_,k)=>values[k]);
      resetWhatsAppConfirmation();
      undo.hidden=false;
      hint.textContent=t('Controlla la bozza prima di inviarla.','Review before sending.');
    };
  }
  return {label,row,detail,prepare,options,templates,readTemplates,bindOptions,attach,suspend,clearDraft};
})();
