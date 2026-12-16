// Synthetic queues only. Abort every write and external request.
'use strict';
const assert = require('node:assert/strict');

module.exports = async function alertsBrowser({context, base, check}) {
  // Keep the simulated midnight and a non-Italian workstation clock local to this test.
  const demo = await context.browser().newContext({locale:'it-IT',timezoneId:'America/New_York',viewport:{width:1440,height:940}});
  const page = await demo.newPage();
  await page.clock.install({time:new Date('2026-12-14T22:55:00Z')});
  page.setDefaultTimeout(6000);
  const el = selector => page.locator(selector);
  const button = key => el('[data-repair-alert="'+key+'"]');
  const api = '/smartassist/api/repairs';
  const errors = [], queries = [], tickets = [];
  const states = {start:100,quote:200,work:300,parts:400,pending:600,reminder:600,review:600};
  const counts = {start:31,quote:2,work:6,parts:3,pending:4,reminder:2,review:1};
  const sample = [
    ['Laboratorio Demo','Notebook','Controllo alimentazione'],
    ['Officina Esempio','PC desktop','Sostituzione SSD'],
    ['Studio Demo','Tablet','Schermo danneggiato']
  ];
  for (const [alert,total] of Object.entries(counts)) {
    for (let i=0;i<total;i++) {
      const n = tickets.length+1, [name,model,defect] = sample[i%sample.length];
      const state_days = {start:33-i,work:8-i,quote:8-i,parts:17-i,pending:4-i,reminder:91-i,review:120}[alert];
      const since = new Date(Date.parse('2026-12-14')-state_days*86400000).toISOString().slice(0,10);
      const notice = ['review','reminder'].includes(alert) ? since+'T10:00:00Z' : '';
      tickets.push({
        id:'R'+n, number:7000+n, year:2026, created_at:since, customer_id:'C'+n,
        customer_name:name+' '+n, mobile:'3000000000', model, defect, device_category:'Computer',
        total_amount:50,advance_amount:0,state_id:states[alert],state_color:'#367fbd',
        state_days,state_since:since,state_since_approximate:n===1,alert,
        pickup_days:notice ? state_days : 0,pickup_token:'demo-'+n,pickup_notified_at:notice,
        pickup_last_notified_at:alert==='review' ? '2026-11-14T10:00:00Z' : notice
      });
    }
  }
  const preview = async suffix => {
    if (!process.env.BIRDESK_ALERTS_PREVIEW) return;
    await page.evaluate(async()=>{ await document.fonts.ready; window.scrollTo(0,0); });
    await page.screenshot({path:process.env.BIRDESK_ALERTS_PREVIEW+'-'+suffix+'.png',animations:'disabled'});
  };
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(()=>{ window.open=()=>{ window.unexpectedDraft=true; }; });
  await page.route('**/*',route=>{
    const req=route.request(), url=new URL(req.url()), path=url.pathname;
    if(url.origin!==base || req.method()!=='GET') { errors.push('Unexpected request');return route.abort(); }
    const reply = json => route.fulfill({json});
    if(path==='/birdesk/v1/auth/me')return reply({
      user:{id:'T1',name:'Tecnico demo',is_admin:false},csrf_token:'synthetic',
      capabilities:{store_mode:'standalone',vps_auth_required:false}
    });
    if(path==='/smartassist/api/meta')return reply({shop:{name:'BISP&D · Demo'},states:[100,200,300,400,500,600].map(id=>({id})),suggestions:{}});
    if(path==='/smartassist/api/stats')return reply({
      open_repairs:counts.start+counts.quote+counts.work,waiting_parts:counts.parts,
      ready_to_pickup:counts.pending+counts.reminder+counts.review,month_revenue:825,alerts:counts
    });
    if(path===api) {
      const q=Object.fromEntries(url.searchParams);
      queries.push(q);
      const matches=tickets.filter(t=>(!q.alert||t.alert===q.alert) && (!q.state||String(t.state_id)===q.state) &&
        (!q.name||t.customer_name.includes(q.name)) && (!q.pickup||t.pickup_days>=90));
      return route.fulfill({json:matches.slice(+q.offset,+q.offset + +q.limit),headers:{'X-Total-Count':String(matches.length)}});
    }
    const ticket=tickets.find(t=>path===api+'/'+t.id);
    if(ticket)return reply(ticket);
    return route.fallback();
  });
  const rows = el('#repairsTableBody tr');
  const waitRows = n => page.waitForFunction(count=>document.querySelectorAll('#repairsTableBody .ticket-number').length===count,n);
  const choose = async key=>{
    await button(key).click();
    await el('#repairsTableBody [data-action="edit"][data-id="'+tickets.find(t=>t.alert===key).id+'"]').waitFor();
    assert.equal(await button(key).getAttribute('aria-pressed'),'true');
    assert.equal(await el('#stateFilter').inputValue(),'alert-'+key);
    assert.deepEqual(queries.at(-1),{alert:key,limit:'25',offset:'0'});
  };
  try {
    await check('global alerts replace previous searches and keep the server total through paging and refinements',async()=>{
      await page.goto(base+'/smartassist/#repairs');
      await button('review').waitFor();
      await waitRows(25);
      assert.equal(await el('[data-repair-alert]:visible').count(),7);
      assert.equal(await button('start').locator('b').textContent(),'31');
      await page.setViewportSize({width:1440,height:940});
      await preview('home');
      await el('#repairsNextTop').click();
      await waitRows(tickets.length-25);
      await el('#nameFilter').fill('Assente');
      await choose('start');
      await waitRows(25);
      assert.equal(await el('#nameFilter').inputValue(),'');
      assert.match(await rows.first().innerText(),/Da almeno 33 giorni/);
      await el('#repairsNextBottom').click();
      await waitRows(6);
      assert.deepEqual(queries.at(-1),{alert:'start',limit:'25',offset:'25'});
      assert.match(await el('#repairsCountSummary').textContent(),/26.31.*31/);
      await el('#nameFilter').fill('Officina');
      await waitRows(10);
      assert.deepEqual(queries.at(-1),{alert:'start',name:'Officina',limit:'25',offset:'0'});
      assert.equal(await button('start').locator('b').textContent(),'31');
      await el('#clearRepairAlert').click();
      await waitRows(16);
      assert.equal(await el('#stateFilter').inputValue(),'');
      assert.equal(await el('#clearRepairAlert').isVisible(),false);
      await choose('work');
      assert.match(await rows.first().innerText(),/In lavorazione in laboratorio/i);
      await choose('quote');
      await choose('parts');
      await preview('ricambi');
      assert.equal(await rows.first().getByRole('combobox',{name:/Cambia stato/}).inputValue(),'400');
      await rows.first().getByRole('button',{name:/Modifica #/}).click();
      await el('#editModal.active').waitFor();
      await page.waitForFunction(()=>document.activeElement?.id==='edState');
      assert.equal(await el('#edState').inputValue(),'400');
      assert.match(await el('#edPartsHint').innerText(),/Riprendi la lavorazione.*Pronta per ritiro/);
      await preview('cambia-stato');
      await el('#edState').selectOption('300');
      assert.equal(await el('#edPartsHint').isVisible(),false);
      const before = queries.length;
      await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
      await page.clock.fastForward(250);
      assert.equal(queries.length,before);
      assert.equal(await el('#edState').inputValue(),'300');
      await page.keyboard.press('Escape');
      assert.equal(tickets.find(t=>t.alert==='parts').state_id,400);
    });
    await check('returning to the app and Rome midnight refresh counts and the selected queue',async()=>{
      const parts=tickets.filter(t=>t.alert==='parts');
      parts[0].state_days++;
      await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
      await el('.repair-state-age:text-is("Da 18 giorni")').waitFor();
      assert.deepEqual(queries.at(-1),{alert:'parts',limit:'25',offset:'0'});
      // The United States calendar day is unchanged. Only the Rome day has changed.
      parts.at(-1).alert='';
      counts.parts--;
      await page.clock.fastForward(600000);
      await waitRows(2);
      await el('[data-repair-alert="parts"] b:text-is("2")').waitFor();
      assert.deepEqual(queries.at(-1),{alert:'parts',limit:'25',offset:'0'});
    });
    await check('pickup queues open the right actions and a 120-day review remains manual',async()=>{
      await choose('pending');
      assert.match(await rows.first().innerText(),/Avvisa via WhatsApp/);
      await choose('reminder');
      assert.match(await rows.last().innerText(),/Ultimo sollecito da inviare/);
      await preview('sollecito');
      await choose('review');
      assert.match(await rows.first().innerText(),/Verifica pratica[\s\S]*autorizzazioni/);
      await el('#stateFilter').selectOption('pickup-overdue');
      await waitRows(3);
      assert.deepEqual(queries.at(-1),{pickup:'overdue',limit:'25',offset:'0'});
      assert.equal(await el('[data-repair-alert][aria-pressed="true"]').count(),0);
      assert.equal(await page.evaluate(()=>!!window.unexpectedDraft),false);
      await choose('pending');
      await el('[data-bind-click="2"]').click();
      await waitRows(25);
      assert.equal(await el('#clearRepairAlert').isVisible(),false);
    });
    await check('alert controls fit light, dark, English, mobile and 150% zoom, including an exhausted queue',async()=>{
      await choose('review');
      await el('[data-theme-toggle]:visible').first().click();
      await preview('verifica');
      await page.evaluate(()=>BirdeskI18n.set('en',false));
      await page.waitForFunction(()=>document.querySelector('#repairAlertOption').textContent.includes('To review'));
      for (const [width,zoom,label] of [[1366,1.5,'zoom'],[390,1,'mobile'],[320,1,'small']]) {
        await page.setViewportSize({width,height:930});
        await page.evaluate(value=>window.dispatchEvent(new StorageEvent('storage',{key:'smartassist-zoom',newValue:String(value*100)})),zoom);
        await page.waitForFunction(value=>Number(getComputedStyle(document.body).zoom)===value,zoom);
        assert.ok(await el('#repairAlerts').evaluate(node=>{
          const fits = element => element.scrollWidth<=element.clientWidth+1 && element.getBoundingClientRect().right<=innerWidth+1;
          return fits(node) && [...node.querySelectorAll('button')].every(fits);
        }),label);
        if(width!==320)await preview(label);
      }
      tickets.length=0;
      for(const key of Object.keys(counts))counts[key]=0;
      await el('#refreshWorkspace').click();
      await waitRows(0);
      await page.waitForFunction(()=>document.querySelectorAll('#repairAlerts [data-repair-alert]:not([hidden])').length===1);
      await el('#clearRepairAlert').click();
      await el('#repairAlerts').waitFor({state:'hidden'});
      assert.equal(await el('#stateFilter').inputValue(),'');
      assert.deepEqual(errors,[]);
    });
  } finally { await demo.close(); }
};
