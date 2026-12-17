// Isolated workshop queue. No real tickets, native apps or external requests.
'use strict';
const assert = require('node:assert/strict');

module.exports = async function repairFlowBrowser({context, base, check}) {
  const demo = await context.browser().newContext({locale:'it-IT',colorScheme:'dark',viewport:{width:1600,height:960}});
  const page = await demo.newPage();
  page.setDefaultTimeout(6000);
  const api = '/smartassist/api/repairs';
  const el = selector => page.locator(selector);
  const state = id => el('tr[data-repair-id="'+id+'"] select.repair-state');
  const price = name => el('#flowWork button[data-price]').filter({hasText:name});
  const lines = el('#flowWork .work-row');
  const errors = [], writes = [], queries = [], summaries = [];
  const prices = {revision:1,items:[
    {name:'Ripristino sistema operativo',amount_cents:7000,kind:'service'},
    {name:'Rimozione virus',amount_cents:6500},
    {name:'Backup dati',amount_cents:3500},
    {name:'Installazione software',amount_cents:2500},
    {name:'Pulizia interna',amount_cents:4000},
    {name:'Montaggio ricambio',amount_cents:3000},
    {name:'Diagnosi',amount_cents:1200}
  ]};
  const samples = [
    ['Laboratorio Demo','Notebook','Sistema operativo da ripristinare'],
    ['Studio Esempio','PC desktop','Avvio lento'],
    ['Officina Demo','Tablet','Schermo da sostituire']
  ];
  const rows = Array.from({length:26},(_,i)=>{
    const [customer_name,model,defect] = samples[i%samples.length];
    return {
      id:'R'+(i+1),number:8001+i,year:2026,customer_id:'C'+(i+1),customer_name,model,defect,
      mobile:'3000000000',device_category:'Computer',customer_type:'Privato',
      created_at:'2026-12-10',updated_at:'2026-12-10T09:00:00Z',
      state_id:i===1?300:100,state_color:'#3870ac',alert:i===0?'start':'',
      total_amount:i===1?35:0,advance_amount:i===1?10:0
    };
  });
  const work = new Map([['R2',[{...prices.items[2]}]]]);
  const preview = async suffix => {
    if (!process.env.BIRDESK_FLOW_PREVIEW) return;
    await el('#toast:not([hidden]) button').evaluateAll(buttons=>buttons.forEach(button=>button.click()));
    await page.evaluate(()=>document.fonts.ready);
    await page.screenshot({path:process.env.BIRDESK_FLOW_PREVIEW+'-'+suffix+'.png',animations:'disabled'});
  };
  page.on('pageerror', e=>errors.push(e.message));
  await page.addInitScript(()=>{ window.open=()=>{ window.unexpectedDraft=true; }; });
  await page.route('**/*', route=>{
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    const method = request.method();
    const reply = (json,status=200) => route.fulfill({json,status});
    if (url.origin!==base) { errors.push('External request'); return route.abort(); }
    if (path==='/smartassist/api/repair-prices' && method==='GET') return reply(prices);
    if (path==='/smartassist/api/repair-prices' && method==='PUT') {
      const {revision,items} = request.postDataJSON();
      if (revision!==prices.revision) return reply({error:'conflict'},409);
      prices.revision++;
      prices.items=items;
      return reply(prices);
    }
    const row = rows.find(r=>path===api+'/'+r.id);
    if (row && method==='PUT') {
      const data = request.postDataJSON();
      writes.push({id:row.id,data});
      if (data.updated_at!==row.updated_at) return reply({error:'conflict'},409);
      row.updated_at='2026-12-15T10:0'+writes.length+':00Z';
      row.state_id=data.state_id;
      row.alert=row.state_id===600?'pending':'';
      if (data.work_items) {
        row.total_amount=data.total_amount;
        work.set(row.id,data.work_items);
      }
      return reply(row);
    }
    if (method!=='GET') { errors.push('Unexpected write'); return route.abort(); }
    if (path==='/birdesk/v1/auth/me') return reply({
      user:{id:'T1',name:'Tecnico demo',is_admin:false},csrf_token:'synthetic',
      capabilities:{store_mode:'standalone',vps_auth_required:false}
    });
    if (path==='/smartassist/api/meta') return reply({
      shop:{name:'BISP&D · Demo'},states:[100,200,300,400,500,600,700,900].map(id=>({id})),suggestions:{}
    });
    if (path==='/smartassist/api/stats') {
      const count = test => rows.filter(test).length;
      return reply({
        open_repairs:count(r=>r.state_id<400),waiting_parts:count(r=>r.state_id===400),
        ready_to_pickup:count(r=>r.state_id===600),month_revenue:0,
        alerts:{start:count(r=>r.alert==='start'),pending:count(r=>r.alert==='pending')}
      });
    }
    if (path===api) {
      const q = Object.fromEntries(url.searchParams);
      queries.push(q);
      const matches = rows.filter(r=>(!q.alert||r.alert===q.alert) && (!q.name||r.customer_name.includes(q.name)));
      return route.fulfill({json:matches.slice(+q.offset,+q.offset + +q.limit),headers:{'X-Total-Count':String(matches.length)}});
    }
    const ticket=rows.find(r=>path===api+'/'+r.id+'/work');
    if (ticket) {
      summaries.push(ticket.id);
      return reply({updated_at:ticket.updated_at,work_items:work.get(ticket.id)||[]});
    }
    if (row) { errors.push('Quick status change loaded full ticket'); return reply(row); }
    return route.fallback();
  });
  const waitWrite = id => page.waitForResponse(r=>new URL(r.url()).pathname===api+'/'+id && r.request().method()==='PUT');
  const change = async (id,next,submit) => {
    const [response] = await Promise.all([waitWrite(id),submit()]);
    assert.equal(response.status(),200);
    await el('#repairFlowModal.active').waitFor({state:'hidden'});
    await page.waitForFunction(({id,next})=>{
      const select = document.querySelector('tr[data-repair-id="'+id+'"] select.repair-state');
      return select?.value===next && !select.disabled;
    },{id,next});
  };
  try {
    await check('reset is right of alerts and clears page, alert selection and all seven filters',async()=>{
      await page.goto(base+'/smartassist/#repairs');
      await state('R1').waitFor();
      const reset = el('#resetRepairFilters');
      const alert = el('[data-repair-alert="start"]');
      await alert.waitFor();
      const a=await alert.boundingBox(), b=await reset.boundingBox(), bar=await el('.repair-filter-tools').boundingBox();
      assert.ok(b.x>a.x+a.width && Math.abs(b.y+b.height/2-a.y-a.height/2)<4);
      assert.ok(Math.abs(b.x+b.width-bar.x-bar.width)<4);
      await preview('elenco');
      await el('#repairsNextTop').click();
      await state('R26').waitFor();
      await reset.click();
      await state('R1').waitFor();
      assert.deepEqual(queries.at(-1),{limit:'25',offset:'0'});
      await alert.click();
      await state('R2').waitFor({state:'detached'});
      const filters = {nameFilter:'Laboratorio',phoneFilter:'300',searchInput:'Note',dateFromFilter:'2026-12-01',dateToFilter:'2026-12-15'};
      for (const [id,value] of Object.entries(filters)) await el('#'+id).fill(value);
      await el('#categoryFilter').selectOption('Computer');
      assert.equal(await el('#stateFilter').inputValue(),'alert-start');
      await reset.click();
      await state('R2').waitFor();
      for (const id of [...Object.keys(filters),'categoryFilter','stateFilter']) assert.equal(await el('#'+id).inputValue(),'');
      assert.equal(await alert.getAttribute('aria-pressed'),'false');
      assert.deepEqual(queries.at(-1),{limit:'25',offset:'0'});
    });
    await check('inline start writes only revision and status, reset remains visible with no alerts',async()=>{
      const updated_at = rows[0].updated_at;
      await change('R1','300',()=>state('R1').selectOption('300'));
      await el('#repairAlerts').waitFor({state:'hidden'});
      assert.ok(await el('#resetRepairFilters').isVisible());
      assert.deepEqual(writes,[{id:'R1',data:{updated_at,state_id:300}}]);
      assert.equal(await el('.modal-overlay.active').count(),0);
    });
    await check('waiting for parts requires a name, cancellation reverts the select and double submit saves once',async()=>{
      const updated_at=rows[0].updated_at;
      await state('R1').selectOption('400');
      const part=el('#repairFlowModal.active #flowPart');
      await part.fill('  ');
      await el('#flowSave').evaluate(button=>button.click());
      assert.ok(await part.isVisible());
      await part.fill('Ricambio da scartare');
      await el('#flowCancel').click();
      assert.equal(await state('R1').inputValue(),'300');
      assert.equal(writes.length,1);
      await state('R1').selectOption('400');
      await part.waitFor();
      assert.equal(await part.inputValue(),'');
      await part.fill('RAM DDR5 16 GB');
      await preview('ricambi');
      await change('R1','400',()=>el('#flowSave').evaluate(button=>{button.click();button.click();}));
      assert.equal(writes.length,2);
      assert.deepEqual(writes.at(-1),{id:'R1',data:{updated_at,state_id:400,part_name:'RAM DDR5 16 GB'}});
    });
    await check('quick completion totals editable lines in cents, fits a small screen and keeps handover explicit',async()=>{
      const updated_at=rows[0].updated_at;
      await state('R1').selectOption('600');
      await price('Ripristino sistema operativo').click();
      assert.equal(await price('Ripristino sistema operativo').isDisabled(),true);
      await price('Rimozione virus').click();
      await lines.last().locator('.work-remove').click();
      await price('Backup dati').click();
      assert.equal(await lines.count(),2);
      assert.equal(await lines.first().locator('.work-kind').inputValue(),'service');
      assert.equal(await lines.last().locator('.work-kind').inputValue(),'');
      await lines.last().locator('.work-kind').selectOption('service');
      await el('#flowWork [data-new-line="part"]').click();
      assert.equal(await lines.last().locator('.work-kind').inputValue(),'part');
      await lines.last().locator('.work-name').fill('RAM 16 GB');
      await lines.last().locator('.work-amount').fill('40');
      assert.match(await el('#flowDue').innerText(),/145[,.]00/);
      await lines.last().locator('.work-remove').click();
      assert.match(await el('#flowDue').innerText(),/105[,.]00/);
      await preview('lavori');
      await lines.last().locator('.work-name').fill('Backup foto');
      await lines.last().locator('.work-amount').fill('34,55');
      await lines.last().locator('.work-amount').blur();
      assert.match(await el('#flowDue').innerText(),/104[,.]55/);
      for (const width of [390,1366]) {
        await page.setViewportSize({width,height:768});
        for (const [control,minWidth] of [[lines.last().locator('.work-amount'),56],[lines.last().locator('.work-name'),64],[el('#flowSave'),44]]) {
          await control.scrollIntoViewIfNeeded();
          const box=await control.boundingBox();
          assert.ok(box && box.width>=minWidth && box.x>=-1 && box.x+box.width<=width+1,
            control+' at '+width+'px: '+JSON.stringify(box));
        }
        if (width===390) await preview('mobile');
      }
      await lines.last().locator('.work-amount').fill('34,555');
      await el('#flowSave').click();
      await el('#flowError').waitFor();
      assert.ok((await el('#flowError').innerText()).trim());
      assert.equal(writes.length,2);
      await lines.last().locator('.work-amount').fill('34,55');
      await change('R1','600',()=>el('#flowSave').click());
      await el('tr[data-repair-id="R1"] [data-action="handover"]').waitFor();
      assert.equal(writes.length,3);
      assert.deepEqual(writes.at(-1),{id:'R1',data:{updated_at,state_id:600,total_amount:104.55,work_items:[
        {name:'Ripristino sistema operativo',amount_cents:7000,kind:'service'},{name:'Backup foto',amount_cents:3455,kind:'service'}
      ]}});
      assert.equal(prices.revision,1);
      assert.equal(prices.items[2].amount_cents,3500);
      assert.equal(await page.evaluate(()=>!!window.unexpectedDraft),false);
    });
    await check('a previous breakdown and deposit are reused, conflicting save keeps the draft for review',async()=>{
      await state('R2').selectOption('600');
      await lines.first().locator('.work-name').waitFor();
      assert.equal(await lines.first().locator('.work-name').inputValue(),'Backup dati');
      await price('Rimozione virus').click();
      assert.equal(await lines.count(),2);
      assert.match(await el('#flowDue').innerText(),/90[,.]00/);
      await lines.last().locator('.work-name').fill('Pulizia e aggiornamento');
      rows[1].updated_at='2026-12-15T10:54:00Z';
      const [response] = await Promise.all([waitWrite('R2'),el('#flowSave').click()]);
      assert.equal(response.status(),409);
      await el('#repairFlowModal.active #flowError').waitFor();
      assert.ok((await el('#flowError').innerText()).trim());
      assert.equal(await lines.last().locator('.work-name').inputValue(),'Pulizia e aggiornamento');
      assert.equal(rows[1].state_id,300);
      assert.equal(rows[1].total_amount,35);
      assert.equal(writes.length,4);
      assert.ok(summaries.includes('R1') && summaries.includes('R2'));
      await el('#flowCancel').click();
    });
    await check('closing a ready ticket reuses its lines and stops at handover until explicitly confirmed',async()=>{
      await state('R1').selectOption('700');
      await el('#repairFlowModal.active #flowWork .work-row').last().waitFor();
      assert.equal(await lines.count(),2);
      assert.equal(await lines.last().locator('.work-name').inputValue(),'Backup foto');
      assert.equal(await el('#flowWork [data-outcome]').inputValue(),'');
      assert.equal(await lines.last().locator('.work-kind').inputValue(),'service');
      assert.match(await el('#flowDue').innerText(),/104[,.]55/);
      await el('#flowSave').click();
      await el('#handoverModal.active').waitFor();
      assert.match(await el('#handoverSummary').innerText(),/104[,.]55/);
      await el('#handoverCancel').click();
      assert.equal(await state('R1').inputValue(),'600');
      assert.equal(writes.length,4);
    });
    await check('direct closure requires explicit confirmation even for a free job and never issues a receipt',async()=>{
      const updated_at=rows[2].updated_at;
      await state('R3').selectOption('700');
      await el('#repairFlowModal.active #flowSave').click();
      await el('#flowError').waitFor();
      assert.equal(writes.length,4);
      assert.equal(rows[2].state_id,100);
      await el('#flowWork [data-free]').click();
      await change('R3','700',()=>el('#flowSave').click());
      assert.deepEqual(writes.at(-1),{id:'R3',data:{
        updated_at,state_id:700,total_amount:0,work_items:[{name:'Senza addebito',amount_cents:0}]
      }});
      assert.equal(writes.length,5);
      assert.equal(await page.evaluate(()=>!!window.unexpectedDraft),false);
      assert.deepEqual(errors,[]);
    });
  } finally { await demo.close(); }
};
