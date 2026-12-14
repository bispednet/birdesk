// All tickets, notices and drafts are synthetic. No external messaging is allowed.
'use strict';
const assert = require('node:assert/strict');

module.exports = async function pickupBrowser({context, base, check}) {
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const api = '/smartassist/api/repairs';
  const old = '2026-03-01T22:17:00Z', now = '2026-06-03T08:42:00Z';
  const ticket = (n, state_id) => ({
    id:'R'+n, number:n, year:2026, created_at:'2026-02-20T08:00:00Z',
    customer_id:'C'+n, customer_name:'Prova '+n, mobile:'3900000000',
    device_category:'Computer', model:'PC '+n, defect:'Prova', total_amount:80,
    advance_amount:10, state_id, pickup_token:'cycle-'+n, pickup_overdue:false
  });
  const rows = [ticket(1,100), {...ticket(2,600), mobile:''},
    {...ticket(3,600), pickup_notified_at:old, pickup_last_notified_at:old, pickup_overdue:true}];
  const errors = [], notices = [], queries = [];
  const shop = {name:'Demo',sms_text:'[NOME] · #[ID_RPR_NO] · [MODEL] · [SHOP]'};
  const el = selector => page.locator(selector);
  const click = selector => el(selector).click();
  const wa = id => '#repairsTableBody [data-action="whatsapp"][data-id="'+id+'"]';
  const edit = id => el('#repairsTableBody [data-action="edit"][data-id="'+id+'"]').last().click();
  const openDraft = () => click('#waModal [data-bind-click="33"]');
  const cancel = () => click('#waModal [data-bind-click="32"]');
  const filter = value => el('#stateFilter').selectOption('pickup-'+value);
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    window.chrome ??= {};
    window.chrome.webview = new EventTarget();
    window.chrome.webview.postMessage = () => {};
    window.drafts = [];
    window.open = (url, target, features) => {
      window.drafts.push({url, target, features});
      return null; // Opening a draft with noopener provides no delivery confirmation.
    };
  });
  await page.route('**/*', route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    if(url.origin !== base) { errors.push('External request'); return route.abort(); }
    const reply = (json,status=200) => route.fulfill({json,status});
    if(path==='/birdesk/v1/auth/me')return reply({
      user:{id:'T1',name:'Operatore demo',is_admin:false},csrf_token:'synthetic',
      capabilities:{store_mode:'standalone',vps_auth_required:false}
    });
    if(path==='/smartassist/api/meta')return reply({
      shop,
      states:[{id:100,name:'Aperta'},{id:600,name:'Pronta per ritiro'}],suggestions:{}
    });
    if(path==='/smartassist/api/stats')return reply({alerts:{
      pending:rows.filter(r=>r.state_id===600 && !r.pickup_notified_at).length,
      reminder:rows.filter(r=>r.pickup_overdue && r.pickup_notified_at===r.pickup_last_notified_at).length
    }});
    if(path===api && req.method()==='GET'){
      const q = Object.fromEntries(url.searchParams);
      queries.push(q);
      const matches = rows.filter(r => q.pickup==='pending' ? r.state_id===600 && !r.pickup_notified_at :
        q.pickup==='overdue' ? r.pickup_overdue : true);
      return route.fulfill({json:matches,headers:{'X-Total-Count':String(matches.length)}});
    }
    const row = rows.find(r=>path===api+'/'+r.id);
    if(row && req.method()==='GET')return reply(row);
    if(row && req.method()==='PUT'){
      row.state_id=req.postDataJSON().state_id;
      return reply(row);
    }
    const pickup = rows.find(r=>path===api+'/'+r.id+'/pickup-notice');
    if(pickup && req.method()==='POST'){
      const data = req.postDataJSON();
      notices.push({id:pickup.id,data});
      if(data.pickup_token!==pickup.pickup_token)return reply({error:'changed'},409);
      pickup.pickup_notified_at ||= now;
      pickup.pickup_last_notified_at=now;
      pickup.pickup_token+='-next';
      return reply(pickup);
    }
    if(req.method()!=='GET'){errors.push('Unexpected write');return route.abort();}
    return route.fallback();
  });
  try {
    await check('ready for pickup offers a draft, cancellation never records an alert and confirmation sends only the cycle token',async()=>{
      await page.goto(base+'/smartassist/#repairs');
      await edit('R1');
      await el('#edState').selectOption('600');
      await click('#editForm [type="submit"]');
      await click('#pickupPrompt #pickupNow');
      await el('#waModal.active').waitFor();
      assert.equal(rows[0].state_id,600);
      await el('[data-repair-alert="pending"] b:text-is("2")').waitFor();
      assert.equal(await el('#waMsg').inputValue(),'Prova 1 · #1/2026 · PC 1 · Demo');
      assert.equal(await el('#waConfirm').isVisible(),false);
      assert.equal(await page.evaluate(()=>window.drafts.length),0);
      await el('#waMsg').fill('È pronto & verificato');
      await openDraft();
      await el('#waConfirm').waitFor();
      const draft = await page.evaluate(()=>window.drafts[0]);
      assert.equal(draft.target,'_blank');
      assert.equal(draft.features,'noopener,noreferrer');
      assert.equal(new URL(draft.url).origin,'https://wa.me');
      assert.equal(new URL(draft.url).pathname,'/393900000000');
      assert.equal(new URL(draft.url).searchParams.get('text'),'È pronto & verificato');
      await page.evaluate(()=>window.chrome.webview.dispatchEvent(
        new MessageEvent('message',{data:{type:'whatsapp-launch-failed'}})));
      assert.equal(await el('#waConfirm').isVisible(),false);
      assert.ok((await el('#waFeedback').textContent()).trim());
      await cancel();
      await el('#waModal').waitFor({state:'hidden'});
      assert.equal(await el('#waMsg').inputValue(),'');
      assert.equal(await el('#waPhone').inputValue(),'');
      await click(wa('R1'));
      await el('#waModal.active').waitFor();
      assert.equal(await el('#waConfirm').isVisible(),false);
      await openDraft();
      await el('#waMsg').fill('Nuova bozza di prova');
      assert.equal(await el('#waConfirm').isVisible(),false);
      await openDraft();
      await cancel();
      await click(wa('R1'));
      await openDraft();
      assert.equal(notices.length,0);
      await click('#waConfirm');
      await el('#waModal').waitFor({state:'hidden'});
      await el('#repairsTableBody .pickup-first[datetime="'+now+'"]').waitFor();
      await el('[data-repair-alert="pending"] b:text-is("1")').waitFor();
      assert.deepEqual(notices,[{id:'R1',data:{pickup_token:'cycle-1'}}]);
      await edit('R1');
      await el('#edPickupInfo .pickup-first[datetime="'+now+'"]').waitFor();
      await page.keyboard.press('Escape');
    });
    await check('overdue filter uses server dates and keeps the original pickup date after a reminder',async()=>{
      await filter('overdue');
      await el(wa('R1')).waitFor({state:'detached'});
      assert.deepEqual(queries.at(-1),{pickup:'overdue',limit:'25',offset:'0'});
      assert.equal(await el('#repairsTableBody tr').count(),1);
      await el('[data-repair-alert="reminder"]').waitFor();
      assert.match(await el(wa('R3')).textContent(),/sollecito/i);
      await click(wa('R3'));
      await el('#waModal.active').waitFor();
      assert.match(await el('#waNotice').textContent(),/90 e 120 giorni decorrono dal primo avviso/);
      await openDraft();
      await click('#waConfirm');
      await el('#repairsTableBody .pickup-last[datetime="'+now+'"]').waitFor();
      await el('[data-repair-alert="reminder"]').waitFor({state:'hidden'});
      assert.equal(await el('#repairsTableBody .pickup-first').getAttribute('datetime'),old);
      assert.equal(queries.at(-1).pickup,'overdue');
      assert.deepEqual(notices[1],{id:'R3',data:{pickup_token:'cycle-3'}});
    });
    await check('pending filter allows entering a missing phone, refuses stale notices and resets to all repairs',async()=>{
      await filter('pending');
      await el(wa('R2')).waitFor();
      assert.deepEqual(queries.at(-1),{pickup:'pending',limit:'25',offset:'0'});
      assert.equal(await el('#repairsTableBody tr').count(),1);
      await edit('R2');
      await click('#edSaveNotice');
      await el('#waModal.active').waitFor();
      assert.equal(await el('#waPhone').inputValue(),'');
      await el('#waPhone').fill('0039 390 000 0000');
      await openDraft();
      assert.equal(new URL(await page.evaluate(()=>window.drafts.at(-1).url)).pathname,'/393900000000');
      rows[1].pickup_token='changed-on-another-workstation';
      await Promise.all([
        page.waitForResponse(r=>r.url().endsWith('/R2/pickup-notice') && r.status()===409),
        click('#waConfirm')
      ]);
      await el('#waModal.active #waFeedback.error').waitFor();
      assert.equal(await el('#waOpen').isDisabled(),true);
      assert.equal(await el('#waConfirm').isVisible(),false);
      assert.ok((await el('#waFeedback').textContent()).trim());
      assert.equal(notices.length,3);
      assert.equal(rows[1].pickup_notified_at,undefined);
      await cancel();
      await click('[data-bind-click="2"]');
      await el(wa('R1')).waitFor();
      assert.deepEqual(queries.at(-1),{limit:'25',offset:'0'});
      assert.deepEqual(errors,[]);
    });
    await check('Rome calendar days 90 and 120 guide manual pickup follow-up without sending or changing the filter', async()=>{
      const before = await page.evaluate(()=>window.drafts.length);
      const info = (at, last=old, first=old) => page.evaluate(({at,last,first})=>{
        const now = Date.now;
        try {
          Date.now = () => Date.parse(at);
          return pickupInfo({pickup_notified_at:first,pickup_last_notified_at:last,pickup_overdue:false});
        } finally { Date.now = now; }
      }, {at,last,first});
      // 1 March in Rome, then midnight at the start of 30 May and 29 June (CEST).
      const early = '2026-05-29T21:59:59.999Z', day90 = '2026-05-29T22:00:00Z';
      const day120 = '2026-06-28T22:00:00Z';
      assert.doesNotMatch(await info(early),/da inviare|Verifica pratica/);
      assert.match(await info(day90),/Ultimo sollecito da inviare/);
      assert.match(await info(day90,day90),/Ultimo sollecito registrato/);
      assert.doesNotMatch(await info('2026-06-28T21:59:59.999Z',day90),/Verifica pratica/);
      for (const last of [old,early]) {
        const pending = await info(day120,last);
        assert.match(pending,/Ultimo sollecito da inviare/);
        assert.doesNotMatch(pending,/Verifica pratica/);
      }
      assert.match(await info(day120,day90),/Verifica pratica.*non sia stato riparato.*autorizzazioni/);
      await page.evaluate(()=>BirdeskI18n.set('en',false));
      try {
        // 2 August in Rome, crossing back into standard time (CET).
        const start = '2026-08-01T22:30:00Z', reminder = '2026-10-30T23:00:00Z';
        assert.doesNotMatch(await info('2026-10-30T22:59:59Z',start,start),/Final reminder due/);
        assert.match(await info(reminder,start,start),/Final reminder due/);
        assert.match(await info('2026-11-29T23:00:00Z',reminder,start),/Review case.*unrepaired.*authorisations/);
        await click(wa('R3'));
        await el('#waModal.active').waitFor();
        assert.match(await el('#waNotice').textContent(),/90 and 120 days from the first notice/);
        await cancel();
      } finally { await page.evaluate(()=>BirdeskI18n.set('it',false)); }
      assert.equal(await page.evaluate(()=>window.drafts.length),before);
      assert.equal(notices.length,3);
      assert.deepEqual(errors,[]);
    });
    await check('Windows sends one editable pickup draft directly to the host and never assumes it was sent',async()=>{
      shop.sms_text='La riparazione Nr. [ID_RPR_NO] è pronta per il ritiro. [SHOP_FISCAL_DESCR1]';
      await page.evaluate(()=>loadMetadata());
      await page.evaluate(()=>{
        window.__BIRDESK_DESKTOP_APP__=true;
        window.desktopDrafts=[];
        window.chrome.webview.postMessage=raw=>{
          const message=JSON.parse(raw);
          if(message.type==='open-external')window.desktopDrafts.push(message.url);
        };
      });
      await click(wa('R1'));
      await el('#waConfirm').waitFor();
      const links=await page.evaluate(()=>window.desktopDrafts);
      assert.equal(links.length,1);
      const draft=new URL(links[0]);
      assert.equal(draft.origin,'https://wa.me');
      assert.equal(draft.pathname,'/393900000000');
      assert.equal(draft.searchParams.get('text'),'La riparazione Nr. 1/2026 è pronta per il ritiro. Demo');
      assert.equal(notices.length,3);
      await cancel();
      await click(wa('R2'));
      await el('#waModal.active').waitFor();
      assert.equal(await el('#waConfirm').isVisible(),false);
      assert.equal(await page.evaluate(()=>window.desktopDrafts.length),1);
      await cancel();
      assert.equal(notices.length,3);
      assert.deepEqual(errors,[]);
    });
    await check('unsupported WhatsApp fields stay in the preview until corrected',async()=>{
      shop.sms_text='Scheda [ID_RPR_NO] · [SHOP_UNKNOWN]';
      await page.evaluate(()=>loadMetadata());
      await click(wa('R1'));
      await el('#waModal.active #waFeedback.error').waitFor();
      assert.match(await el('#waFeedback').textContent(),/SHOP_UNKNOWN/);
      assert.equal(await el('#waConfirm').isVisible(),false);
      await openDraft();
      assert.equal(await page.evaluate(()=>window.desktopDrafts.length),1);
      await el('#waMsg').fill('Scheda 1/2026 · Demo');
      await openDraft();
      await el('#waConfirm').waitFor();
      const links=await page.evaluate(()=>window.desktopDrafts);
      assert.equal(links.length,2);
      assert.equal(new URL(links.at(-1)).searchParams.get('text'),'Scheda 1/2026 · Demo');
      await cancel();
      assert.equal(notices.length,3);
      assert.deepEqual(errors,[]);
    });
  } finally { await page.close(); }
};
