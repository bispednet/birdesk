// Isolated workshop scenarios. No real records, printing or external connections.
'use strict';
const assert = require('node:assert/strict');

module.exports = async function repairWorkBrowser({context, base, check}) {
  const demo = await context.browser().newContext({locale:'it-IT',colorScheme:'dark',viewport:{width:1366,height:768}});
  const page = await demo.newPage();
  page.setDefaultTimeout(6000);
  const api = '/smartassist/api/repairs', el = selector => page.locator(selector);
  const staff = [{id:'T1',name:'Tecnico Uno'},{id:'T2',name:'Tecnico Due'}];
  const ticket = {id:'D1',number:1101,year:2026,customer_id:'C1',customer_type:'Privato',customer_name:'Cliente Demo',
    device_category:'Notebook',brand:'Demo',serial:'SER-DEMO',mobile:'00000000',defect:'Problema sintetico',
    updated_at:'2026-12-10T09:00:00Z',created_at:'2026-12-10',state_id:300,total_amount:0,advance_amount:0,alert:'work',
    workflow:{parts:[],events:[],warranty:'none',opportunity:'none'}};
  const old = {...ticket,id:'D2',number:1100,state_id:700,total_amount:120,advance_amount:20,quote_amount:90,alert:'',
    epson_receipt:'TEST',workflow:{opportunity:'open',outcome:'repaired',parts:[],events:[]}};
  const rows = [ticket,old],changes=[],creates=[],errors=[];
  const queries=[];
  let multi, metaReads=0;
  const state = el('tr[data-repair-id="D1"] .repair-state');
  const details = el('#repairDetailContent');
  const owner = el('#rwOwner');
  const press = async key => el('[data-rw="'+key+'"]').first().click();
  const snapshot = async name => {
    await el('#toast:not([hidden]) button').evaluateAll(buttons=>buttons.forEach(button=>button.click()));
    if (process.env.BIRDESK_WORK_PREVIEW) await page.screenshot({
      path:process.env.BIRDESK_WORK_PREVIEW+'-'+name+'.png',animations:'disabled'
    });
  };
  const open = async (id='D1') => {
    await el('tr[data-repair-id="'+id+'"] .ticket-number').click();
    await el('#repairDetailContent .rd-grid').waitFor();
  };
  const close = async () => {
    await page.keyboard.press('Escape');
    await el('.modal-overlay.active').waitFor({state:'hidden'});
  };
  async function waitState(id) {
    await el('tr[data-repair-id="D1"] .row-status[data-status="'+id+'"]').waitFor();
  }
  page.on('pageerror',err=>errors.push(err.message));
  await page.addInitScript(()=>{ window.open=window.print=()=>{throw new Error('Unexpected external action');}; });
  await page.route('**/*',route=>{
    const request=route.request(),url=new URL(request.url()),path=url.pathname,method=request.method();
    const reply = (json,status=200)=>route.fulfill({json,status});
    if (url.origin!==base) {errors.push('External request');return route.abort();}
    if (path==='/birdesk/v1/auth/me') return reply({user:{...staff[0],is_admin:false},csrf_token:'synthetic',
      capabilities:{store_mode:'standalone',vps_auth_required:false}});
    if (path==='/smartassist/api/meta') {
      metaReads++;
      return reply({shop:{name:'Demo'},states:[100,200,300,400,450,500,600,700,900].map(id=>({id})),
        multi_technician:multi,operators:multi===false?[]:staff,suggestions:{}});
    }
    if (path==='/smartassist/api/stats') return reply({alerts:{},open_repairs:1,multi_technician:multi});
    if (path===api && method==='GET') {
      const filters=Object.fromEntries(url.searchParams);
      queries.push(filters);
      return reply(filters.mine==='true'?rows.filter(r=>r.workflow.assignee_id===staff[0].id):rows);
    }
    if (path===api && method==='POST') {
      const body=request.postDataJSON();
      creates.push(body);
      rows.push({...ticket,...body,id:'D3',number:1102});
      return reply({id:'D3'});
    }
    if (path==='/smartassist/api/customers/C1/repairs') return reply([old,ticket]);
    if (path==='/smartassist/api/customers') return reply([{id:'C1',name:ticket.customer_name,
      mobile:ticket.mobile,customer_type:ticket.customer_type}]);
    if (path==='/smartassist/api/repair-prices') return reply({items:[],revision:1});
    const row=rows.find(item=>path===api+'/'+item.id);
    if (path===api+'/D1/work') return reply({updated_at:ticket.updated_at,work_items:[]});
    if (row && method==='GET') return reply({...row,pin:'SYNTHETIC-ONLY',return_notes:'Note demo',history:[],pickup_agreed_on:'',pickup_history:[]});
    if (!row || method!=='PUT') {
      if (method!=='GET') {errors.push('Unexpected request');return route.abort();}
      return route.fallback();
    }
    const data=request.postDataJSON();
    if (data.updated_at!==row.updated_at) return reply({error:'revision'},409);
    changes.push(data);
    const {part,activity,...rest}=data.workflow || {};
    if (data.state_id) row.state_id=data.state_id;
    row.alert=row.state_id===300?'work':'';
    row.updated_at='2026-12-10T10:'+String(changes.length).padStart(2,'0')+':00Z';
    const w=row.workflow;
    Object.assign(w,rest);
    if (rest.assignee_id) {
      w.assignee_name=staff.find(member=>member.id===rest.assignee_id).name;
      w.events.unshift({action:'assigned',at:row.updated_at,actor_name:staff[0].name,detail:w.assignee_name});
    }
    if (part?.id) Object.assign(w.parts.find(p=>p.id===part.id),part);
    else if (part || data.part_name) w.parts.push({id:'P'+w.parts.length,status:'needed',name:data.part_name,...part});
    if (activity) w.events.unshift({action:'activity',at:row.updated_at,actor_name:staff[0].name,detail:activity});
    return reply(row);
  });
  try {
    await page.goto(base+'/smartassist/');
    await state.waitFor();
    await check('assigning work and logging activity send revisioned patches without private fields',async()=>{
      assert.equal(await state.locator('option[value="500"]').count(),0);
      await el('[data-repair-id="D1"] .desk-owner').selectOption('T2');
      await page.waitForFunction(()=>document.querySelector('.desk-owner option[selected]')?.value==='T2');
      assert.equal(await el('#repairDetailModal').isVisible(),false);
      assert.deepEqual(changes[0],{updated_at:'2026-12-10T09:00:00Z',workflow:{assignee_id:'T2'}});
      await el('[data-repair-id="D1"] [data-job=activity]').click();
      await owner.waitFor();
      assert.equal(await owner.inputValue(),'T2');
      await page.waitForFunction(()=>document.activeElement?.id==='rwNote');
      await el('#rwNote').fill('Test RAM <demo>');
      await el('#rwNote').press('Enter');
      await details.locator('.rd-timeline').filter({hasText:'Test RAM <demo>'}).waitFor();
      assert.equal(await details.locator('demo').count(),0);
      assert.equal(changes[1].workflow.activity,'Test RAM <demo>');
      await close();
    });
    await check('single technician mode removes only the personal filter and keeps work and history intact',async()=>{
      // The first assignment used a legacy Store which returned operators without a mode.
      assert.equal(await el('#jobScope').isVisible(),true);
      multi=true;
      await page.evaluate(()=>loadMetadata());
      await el('#categoryFilter').selectOption('Notebook');
      await el('#scopeMine').click();
      await state.waitFor({state:'detached'});
      assert.equal(queries.at(-1).mine,'true');
      const before=metaReads;
      multi=false;
      await page.evaluate(()=>loadStats());
      await state.waitFor();
      assert.equal(metaReads,before+1);
      assert.equal(queries.at(-1).mine,undefined);
      assert.equal(queries.at(-1).category,'Notebook');
      assert.equal(await el('#jobScope').isVisible(),false);
      assert.equal(await el('.desk-owner').count(),0);
      assert.doesNotMatch(await el('#repairsTableBody').textContent(),/Tecnico Due/);
      await el('[data-repair-id="D1"] [data-job=activity]').click();
      await el('#rwNote').fill('Appunto in corso');
      assert.equal(await owner.count(),0);
      assert.doesNotMatch(await details.locator('.rw-toolbar').textContent(),/Tecnico Due/);
      assert.match(await details.locator('.rd-timeline').textContent(),/Tecnico Due/);
      multi=true;
      await page.evaluate(()=>loadStats());
      assert.equal(await owner.inputValue(),'T2');
      assert.equal(await el('.desk-owner').inputValue(),'T2');
      assert.equal(await el('#scopeAll').getAttribute('aria-pressed'),'true');
      await page.evaluate(()=>loadStats());
      assert.equal(metaReads,before+2);
      multi=false;
      await page.evaluate(()=>loadMetadata());
      assert.equal(await owner.count(),0);
      assert.equal(await el('#rwNote').inputValue(),'Appunto in corso');
      assert.equal(changes.length,2);
      await close();
      multi=true;
      await page.evaluate(()=>loadMetadata());
      await el('#scopeMine').waitFor();
      assert.equal(await el('#categoryFilter').inputValue(),'Notebook');
      await el('#categoryFilter').selectOption('');
    });
    await check('two independent part orders resume work only after the last arrival',async()=>{
      await state.selectOption('400');
      await el('#flowPart').fill('RAM 16 GB');
      await el('#flowWork [data-ordered]').check();
      await el('#flowWork [data-expected]').fill('2026-12-20');
      await el('#flowWork [data-supplier]').fill('Fornitore demo');
      await snapshot('ricambio');
      await el('#flowSave').click();await waitState(400);
      assert.deepEqual(changes.at(-1).workflow.part,{name:'RAM 16 GB',status:'ordered',supplier:'Fornitore demo',expected_on:'2026-12-20'});
      await open();await el('#repairDetailPart').click();
      await el('#flowPart').fill('SSD');await el('#flowSave').click();
      await el('#repairFlowModal').waitFor({state:'hidden'});
      await el('[data-repair-id="D1"] [data-job=parts]').click();
      await el('.rw-piece').first().waitFor();
      await snapshot('ordini');
      await press('ordered');
      await el('[data-rw=ordered]').waitFor({state:'detached'});
      assert.deepEqual(changes.at(-1).workflow.part,{id:'P1',status:'ordered'});
      await el('.rw-part-name').filter({hasText:'SSD'}).click();
      await el('.rw-piece [data-supplier]').fill('Secondo fornitore');
      await el('.rw-piece [data-expected]').fill('2026-12-24');
      await el('.rw-piece form button').click();
      await el('.rw-piece').filter({hasText:'Secondo fornitore'}).waitFor();
      assert.deepEqual(changes.at(-1).workflow.part,{id:'P1',status:'ordered',supplier:'Secondo fornitore',expected_on:'2026-12-24'});
      await press('received');
      await el('[data-rw=received][data-part="P0"]').waitFor({state:'detached'});
      assert.equal(ticket.state_id,400);
      await press('received');await waitState(300);
      await el('#repairDetailModal').waitFor({state:'hidden'});
      assert.equal(changes.at(-1).state_id,300);
      assert.deepEqual(changes.at(-1).workflow.part,{id:'P1',status:'received'});
    });
    await check('external workshop stores its cost separately and records a one-click return',async()=>{
      await state.selectOption('450');
      await el('#flowWork [data-lab]').fill('Laboratorio Demo');
      await el('#flowWork [data-due]').fill('2026-12-23');
      await el('#flowWork [data-reference]').fill('RMA-TEST');
      await el('#flowWork [data-cost]').fill('12,50');
      await snapshot('esterno');
      await el('#flowSave').click();await waitState(450);
      const patch=changes.at(-1);
      assert.equal(patch.total_amount,undefined);
      assert.deepEqual(patch.workflow.external,{name:'Laboratorio Demo',due_on:'2026-12-23',reference:'RMA-TEST',cost_cents:1250});
      await el('tr[data-repair-id="D1"] [data-action=edit]').click();
      assert.equal(await el('#edWork [data-reference]').inputValue(),'RMA-TEST');
      await el('#edWork [data-due]').fill('2026-12-24');
      await el('#editForm [type=submit]').click();
      await el('#editModal').waitFor({state:'hidden'});
      const edited=changes.at(-1);
      assert.deepEqual(edited.workflow,{external:{...patch.workflow.external,due_on:'2026-12-24'}});
      assert.equal(edited.pickup_history,undefined);
      assert.equal(edited.pickup_agreed_on,undefined);
      await page.setViewportSize({width:360,height:720});
      await open();
      assert.ok(await details.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await press('external');await waitState(300);
      await el('#repairDetailModal').waitFor({state:'hidden'});
      assert.deepEqual(Object.keys(changes.at(-1)).sort(),['state_id','updated_at']);
      await page.setViewportSize({width:1366,height:768});
    });
    await check('accepted quote starts the job and rejected quote requires explicit charges',async()=>{
      ticket.quote_amount=ticket.total_amount=115;
      await state.selectOption('200');await waitState(200);
      await open();await snapshot('preventivo');await press('accept');await waitState(300);
      await el('#repairDetailModal').waitFor({state:'hidden'});
      assert.deepEqual(changes.at(-1).workflow,{quote_decision:'accepted'});
      await state.selectOption('200');await waitState(200);
      await el('tr[data-repair-id="D1"] [data-action=edit]').click();
      await el('#edState').selectOption('600');
      await el('#edWork [data-outcome]').selectOption('declined');
      assert.equal(Number(await el('#edTotal').inputValue()),0);
      await el('#edTotal').fill('12');
      assert.equal(Number(await el('#edTotal').inputValue()),12);
      await close();
      await open();await press('decline');
      await el('#flowWork [data-outcome]').waitFor();
      assert.equal(await el('#flowWork [data-outcome]').inputValue(),'declined');
      assert.doesNotMatch(await el('#flowTotal').textContent(),/115/);
      const count=changes.length;
      await el('#flowSave').click();
      assert.ok(await el('#flowError').textContent());
      assert.equal(changes.length,count);
      await el('#flowWork [data-opportunity]').check();
      await el('#flowWork [data-free]').click();
      await snapshot('esito');
      await el('#flowSave').click();await waitState(600);
      assert.deepEqual(changes.at(-1).workflow,{quote_decision:'declined',outcome:'declined',opportunity:'open'});
      assert.equal(changes.at(-1).total_amount,0);
    });
    await check('opportunity completion after return never makes an invoice or a receipt',async()=>{
      await open('D2');await press('opportunity');
      await el('#repairDetailModal').waitFor({state:'hidden'});
      assert.deepEqual(changes.at(-1).workflow,{opportunity:'done'});
      assert.equal(changes.at(-1).state_id,undefined);
    });
    await check('warranty return creates a linked ticket without copying unlock details, fault or previous charges',async()=>{
      await open('D2');await el('#repairDetailWarranty').click();
      await el('#wizardModal.active').waitFor();
      assert.equal(await el('#wzWarranty').inputValue(),'shop');
      assert.equal(await el('#wzParentLabel').textContent(),'#1100/2026');
      assert.equal(await el('#wzSerial').inputValue(),'SER-DEMO');
      assert.equal(await el('#wzPin').inputValue(),'');
      assert.equal(await el('#wzDefect').inputValue(),'');
      await el('#wzDefect').fill('Nuovo problema');
      await el('#wizardForm [type="submit"]').click();
      await el('#doubleReceiptModal.active').waitFor();
      assert.equal(creates.length,1);
      assert.deepEqual(creates[0].workflow,{warranty:'shop',parent_id:'D2'});
      assert.equal(creates[0].customer_id,'C1');assert.equal(creates[0].pin,'');
      for (const key of ['quote_amount','total_amount','advance_amount']) assert.equal(creates[0][key],0);
      await close();
      await el('[data-repair-id="D2"] [data-action="history"]').click();
      await el('#custHistoryContent [data-warranty-id="D2"]').click();
      await el('#wzParent').waitFor();
      await el('#wzUnlink').click();
      assert.equal(await el('#wzWarranty').inputValue(),'none');
      assert.equal(await el('#wzParent').isVisible(),false);
      await close();
      await page.keyboard.press('Alt+n');
      await el('#wzName').fill('Cliente');
      await el('#wzNameDropdown [data-action="select-customer"]').click();
      await el('#wzExistingAlert [data-bind-click="9"]').click();
      await el('#wzHistoryList [data-warranty-id="D2"]').click();
      await el('#wzParent').waitFor();
      assert.equal(await el('#wzWarranty').inputValue(),'shop');
      await el('#wzName').fill('Altro cliente');
      assert.equal(await el('#wzParent').isVisible(),false);
      assert.equal(await el('#wzWarranty').inputValue(),'none');
      await close();
      assert.deepEqual(errors,[]);
    });
  } finally { await demo.close(); }
};
