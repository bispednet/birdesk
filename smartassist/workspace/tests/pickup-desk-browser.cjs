// Synthetic Store and WebView responses, no network outside the fixture.
'use strict';
const assert = require('node:assert/strict');
module.exports = async function({context,base,check}){
  const isolated = await context.browser().newContext({locale:'it-IT',viewport:{width:1366,height:768}});
  const page=await isolated.newPage(), el=s=>page.locator(s), api='/smartassist/api/repairs';
  page.setDefaultTimeout(6500);
  const errors=[], contacts=[], queries=[];
  let upcoming=false;
  const ticket={id:'Rdesk',number:214,year:2026,customer_name:'Cliente Sintetico',model:'Esempio',
    mobile:'00000000',brand:'Marca Prova',defect:'Riservato',created_at:'2026-03-10',updated_at:'2026-03-10',
    state_id:600,pickup_token:'demo',total_amount:55,advance_amount:20,workflow:{assignee_name:'Test',assignee_id:'T1',outcome:'unrepaired'},
    pickup_history:[],history:[],work_items:[]};
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    window.open=()=>{throw new Error('Unwanted external action');};
    window.__smartassistWA=true;
    window.chrome??={}; const bridge=window.chrome.webview=new EventTarget();
    window.enabled=false;window.tokens=[];
    bridge.postMessage=raw=>{
      if(!raw.startsWith('smartassist-wa:'))return;
      const [,action,id,...args]=raw.split(':');
      if(action==='save')window.enabled=true;
      if(action==='remove')window.enabled=false;
      const data={type:'smartassist-wa',action,id,configured:window.enabled,status:'ok'};
      if(action==='draft'){
        window.tokens.push(args);
        data.text=window.badResponse?'Testo non valido.':'Buongiorno [NOME], [MODEL] (scheda [ID_RPR_NO]) è disponibile per il ritiro. Saldo [DUE]. [SHOP]';
      }
      setTimeout(()=>bridge.dispatchEvent(new MessageEvent('message',{data})),15);
    };
  });
  await page.route('**/*',route=>{
    const req=route.request(), url=new URL(req.url()), path=url.pathname;
    if(url.origin!==base){errors.push('External request');return route.abort();}
    const reply=json=>route.fulfill({json});
    if(path==='/birdesk/v1/auth/me')return reply({user:{id:'T1',name:'Test',is_admin:false},csrf_token:'synthetic',capabilities:{store_mode:'standalone',vps_auth_required:false}});
    // Older Store with no operator list but a ticket assigned to the active user.
    if(path==='/smartassist/api/meta')return reply({shop:{name:'Negozio Demo'},states:[{id:600,name:'Pronto'}],operators:[],suggestions:{}});
    if(path==='/smartassist/api/stats')return reply({open_repairs:4,waiting_parts:2,ready_to_pickup:1,next_alert_in_ms:upcoming?1:undefined,alerts:{pending:1,order:1,external:1,parts:1,followup:upcoming?0:1,second:1,opportunity:1,start:1,reminder:1,work:1,quote:1,review:1}});
    if(path===api){queries.push(Object.fromEntries(url.searchParams));return reply([ticket]);}
    if(path===api+'/Rdesk')return reply(ticket);
    if(path===api+'/Rdesk/pickup-notice'){
      const d=req.postDataJSON();contacts.push(d);
      ticket.pickup_notified_at=ticket.pickup_last_notified_at='2026-03-11T00:00:00Z';
      ticket.pickup_token='fresh'; ticket.pickup_agreed_on=d.agreed_on;
      ticket.pickup_history=[{at:ticket.pickup_notified_at,actor:'Test',channel:'phone',step:'initial',agreed_on:d.agreed_on}];
      return reply({success:true});
    }
    if(req.method()!=='GET'){errors.push('Unexpected write');return route.abort();}
    return route.fallback();
  });
  try {
    await page.goto(base+'/smartassist/');
    await el('tr[data-repair-id="Rdesk"]').waitFor();
    await check('workshop scope and all due queues fit a narrow desktop and a phone',async()=>{
      assert.equal(await el('#jobScope').isVisible(),true);
      await Promise.all([page.waitForResponse(r=>r.url().includes('mine=true')),el('#scopeMine').click()]);
      assert.equal(queries.at(-1).mine,'true');
      await el('[data-repair-alert="followup"]').click();
      await page.waitForFunction(()=>document.querySelector('#scopeAll').getAttribute('aria-pressed')==='true');
      await el('#resetRepairFilters').click();
      for(const width of [1366,390,320]){
        await page.setViewportSize({width,height:890});
        assert.ok(await el('#repairAlerts').evaluate(n=>n.scrollWidth<=n.clientWidth+1&&n.getBoundingClientRect().right<=innerWidth+1));
      }
      await page.setViewportSize({width:1366,height:768});
    });
    await check('elapsed deadline updates the visible desk without a manual refresh',async()=>{
      upcoming=true;
      await page.evaluate(()=>loadStats());
      assert.equal(await el('[data-repair-alert="followup"]').isVisible(),false);
      upcoming=false;
      await el('[data-repair-alert="followup"]').waitFor({timeout:9500});
    });
    await check('localized templates cover pickup, appointment, parts, estimate and explicit outcomes',async()=>{
      const samples=await page.evaluate(()=>{
        const prepare=(patch={},saved='',en=false)=>{
          const r={...allRepairs[0],...patch};
          const fields={NOME:'Cliente',ID_RPR_NO:'12/2026',SHOP:'Demo'};
          const d=PickupDesk.prepare(r,fields,saved,en);
          return d.template.replace(/\[([A-Z_]+)\]/g,(_,key)=>d.values[key]);
        };
        const before=meta.shop.whatsapp_templates;
        const initial=prepare({workflow:{outcome:'repaired'},advance_amount:55},
          'Salve. Stiamo ad informarla che la riparazione Nr. [ID_RPR_NO] è pronta per il ritiro. [SHOP]');
        const results={
          initial, refusal:prepare({workflow:{outcome:'declined'}}),
          irreparable:prepare({workflow:{outcome:'irreparable'}}),
          quote:prepare({state_id:200,quote_amount:89.50}),
          part:prepare({state_id:400},'',true),
          upcoming:prepare({pickup_agreed_on:'2099-12-16'}),
          later:prepare({alert:'second',pickup_notified_at:'2026-01-01'}),
          final:prepare({alert:'reminder',pickup_notified_at:'2026-01-01',pickup_agreed_on:'2099-12-16'})
        };
        meta.shop.whatsapp_templates={followup:'Promemoria [MODEL] · [DUE]',estimate:'Preventivo [QUOTE]'};
        results.followup=prepare({alert:'followup',pickup_notified_at:'2026-01-01'});
        results.custom=prepare({state_id:200,quote_amount:65});
        meta.shop.whatsapp_templates=before;
        return results;
      });
      assert.match(samples.initial,/riparazione è terminata/);
      assert.doesNotMatch(samples.initial,/Saldo|Stiamo ad informarla/);
      assert.match(samples.irreparable,/non è riparabile/);
      assert.match(samples.refusal,/non abbiamo eseguito/);
      assert.doesNotMatch(samples.refusal,/non è riparabile/);
      assert.match(samples.quote,/89,50 €/);
      assert.match(samples.part,/waiting for parts/);
      assert.match(samples.upcoming,/16\/12\/2099/);
      assert.match(samples.later,/quando passerà/);
      assert.match(samples.final,/ultimo sollecito/);
      assert.equal(samples.followup,'Promemoria Marca Prova Esempio · 35,00 €');
      assert.equal(samples.custom,'Preventivo 65,00 €');
    });
    async function settings(){
      await el('#optionsButton').click();
      await el('[data-opt-tab="whatsapp"]').click();
      assert.equal(await el('#shopMessagesForm').count(),0);
      await el('#waKey:enabled').waitFor();
    }
    await check('personal Windows key settings never read the key back or put it in browser storage',async()=>{
      await settings();
      await el('#waKey').fill('x'.repeat(43));
      await el('#waKeySave').click();
      await el('#waKeyRemove').waitFor();
      assert.equal(await el('#waKey').inputValue(),'');
      assert.equal(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]).includes('x'.repeat(43))),false);
      await el('[data-view="repairs"]').click();
    });
    await check('local drafts match outcome and balance, only placeholder names cross the rewriting bridge',async()=>{
      await el('tr [data-action="whatsapp"]').click();
      await el('#waMsg').waitFor();
      const original=await el('#waMsg').inputValue();
      assert.match(original,/non è stato riparato/);
      assert.doesNotMatch(original,/non è riparabile/);
      assert.match(original,/35,00 €/);
      assert.doesNotMatch(original,/Riservato|\[SHOP\]/);
      await el('#waRephrase').click();
      await el('#waUndo').waitFor();
      assert.deepEqual(await page.evaluate(()=>window.tokens),[['it','unrepaired','NOME,ID_RPR_NO,MODEL,DUE,SHOP']]);
      assert.match(await el('#waMsg').inputValue(),/Cliente Sintetico.*Marca Prova Esempio.*214\/2026.*35,00 €.*Negozio Demo/);
      await el('#waUndo').click();
      assert.equal(await el('#waMsg').inputValue(),original);
      await page.evaluate(()=>window.badResponse=true);
      await el('#waRephrase').click();
      await el('#waHint').filter({hasText:'mantenuta'}).waitFor();
      assert.equal(await el('#waMsg').inputValue(),original);
      assert.equal(contacts.length,0);
      await page.keyboard.press('Escape');
    });
    await check('manual phone notification, appointment and contact history never open a chat',async()=>{
      ticket.pickup_agreed_on='2001-01-01';
      await el('tr .ticket-number').click();
      await el('.contact-log summary').click();
      assert.equal(await el('#agreedOn').inputValue(),'');
      await el('#agreedOn').fill('2099-12-15');
      await el('[data-contact="phone"]').click();
      await el('#repairDetailModal').waitFor({state:'hidden'});
      await el('tr .pickup-info').filter({hasText:'15/12/2099'}).waitFor();
      assert.deepEqual(contacts,[{pickup_token:'demo',channel:'phone',agreed_on:'2099-12-15'}]);
      await el('tr .ticket-number').click();
      await el('.contact-log summary').click();
      await el('.contact-log li').filter({hasText:'Telefonata'}).waitFor();
      await el('[data-contact="cancel"]').click();
      await el('#repairDetailModal').waitFor({state:'hidden'});
      assert.deepEqual(contacts[1],{pickup_token:'fresh',channel:'plan',agreed_on:''});
      await settings();
      await el('#waKeyRemove').click();
      await el('#waKeyRemove').waitFor({state:'hidden'});
      assert.equal(await page.evaluate(()=>window.enabled),false);
    });
    assert.deepEqual(errors,[]);
  } finally {await isolated.close();}
};
