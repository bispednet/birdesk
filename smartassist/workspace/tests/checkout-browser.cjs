// Isolated checkout. The simulated store and WebView2 host never contact
// an actual printer, Windows application, customer archive or remote site.
'use strict';
const assert = require('node:assert/strict');

module.exports = async function checkoutBrowser({context, base, check}) {
  const demo = await context.browser().newContext({locale:'it-IT',colorScheme:'dark',viewport:{width:1366,height:768}});
  const page = await demo.newPage();
  page.setDefaultTimeout(6000);
  const el = selector => page.locator(selector);
  const row = id => el('tr[data-repair-id="'+id+'"]');
  const open = async id => {
    await row(id).locator('[data-action="handover"]').click();
    await el('#handoverModal.active').waitFor();
  };
  const errors = [], writes = [], checks = [], resolves = [], saved = [], downloads = [];
  const preview = async suffix => {
    if (!process.env.BIRDESK_CHECKOUT_PREVIEW) return;
    await el('#toast:not([hidden]) button').evaluateAll(buttons=>buttons.forEach(button=>button.click()));
    await page.evaluate(()=>document.fonts.ready);
    await page.screenshot({path:process.env.BIRDESK_CHECKOUT_PREVIEW+'-'+suffix+'.png',animations:'disabled'});
  };
  const tickets = Array.from({length:10}, (_,i)=>({
    id:'T'+i, number:8001+i, year:2026, customer_id:'C'+i, customer_name:i<3?'Esempio Impianti Srl':'Cliente di prova',
    model:'Notebook 15', device_category:'Computer', customer_type:i<3||i===9?'Azienda':'Privato',
    created_at:'2026-12-10',updated_at:'2026-12-15T09:00:00Z',state_id:600,state_color:'#3870ac',
    total_amount:i===8?0:i===6?105.36:105.35, advance_amount:i===7?10:0
  }));
  const printer = {enabled:false,host:'',operator:1,department:1,serial:''};
  let config = {revision:2,private_document:'none',business_document:'none',epson:printer,
    easyfatt_open:false,vat_code:'',vat_percent:22,restore_review:true,pending:null};
  let admin=true, outcome='ok';
  const xml = '<?xml version="1.0" encoding="UTF-8"?><EasyfattDocuments>Prova € è</EasyfattDocuments>';
  const serial='DEMO0000001';
  page.on('pageerror', e=>errors.push(e.message));
  page.on('download', d=>downloads.push(d.suggestedFilename()));
  await page.addInitScript(()=>{
    window.__BIRDESK_EASYFATT__=true;
    window.chrome ??= {};
    const host=window.chrome.webview=new EventTarget();
    window.nativeCommands=[];
    window.launchResult='opened';
    host.postMessage=data=>{
      if(typeof data!=='string'||!data.startsWith('smartassist:easyfatt:')) return;
      const [, ,action,id='',content]=data.split(':');
      window.nativeCommands.push({action,id,content});
      const status = action==='open'?window.launchResult:'ready';
      host.dispatchEvent(new MessageEvent('message',{data:{type:'easyfatt',id:'unrelated',action,status:'error'}}));
      if(status==='silent') return;
      setTimeout(()=>host.dispatchEvent(new MessageEvent('message',{data:{type:'easyfatt',id,action,status,custom:action==='pick'}})),20);
    };
  });
  const api='/smartassist/api/';
  await page.route('**/*',route=>{
    const req=route.request(), url=new URL(req.url()), path=url.pathname;
    const reply=(json,status=200)=>route.fulfill({json,status});
    if (url.origin!==base) { errors.push('External request'); return route.abort(); }
    const match=tickets.find(t=>path===api+'repairs/'+t.id+'/handover');
    if (req.method()==='POST') {
      const body=req.postDataJSON();
      if (path===api+'epson/check') {
        checks.push(body);
        return reply({ready:true,message:'Stampante pronta.',serial});
      }
      if (path===api+'handover-settings') {
        saved.push(body);
        config={...body,revision:config.revision+1,restore_review:false,pending:null};
        return reply(config);
      }
      if (path===api+'epson/resolve') {
        resolves.push(body);
        const ticket=tickets.find(t=>t.id===config.pending.id);
        ticket.epson_pending=false;
        if(body.issued) {
          ticket.epson_receipt='Epson · '+body.z_number+'-'+body.number;
          ticket.state_id=700;
        }
        config.pending=null;
        return reply({ok:true});
      }
      if (match) {
        writes.push({id:match.id,body});
        if (body.document_type==='E') {
          if (outcome==='rejected') return reply({error:'Stampante in stato Z.'},400);
          if (outcome==='conflict'||outcome==='offline') {
            config.pending={id:match.id,number:match.number,year:match.year,total_cents:body.total_cents,
              payment:body.payment,attempt_id:'try'+match.id,at:'2026-12-15T09:15:00Z'};
            match.epson_pending=true;
            return outcome==='conflict'?reply({error:'Controlla il giornale.'},409):route.abort();
          }
          match.state_id=700;
          match.epson_receipt='Epson · 0001-0010';
          return reply({document_type:'E',receipt:{number:'0010',z_number:'0001',date:'2026-12-15',
            time:'10:15',serial,total_cents:body.total_cents}});
        }
        match.state_id=700;
        match.handover_document=body.document_type;
        return reply({document_type:body.document_type,filename:'Easyfatt-'+match.id+'.xml',xml});
      }
    }
    if(req.method()!=='GET'){errors.push('Unexpected write');return route.abort();}
    if(path==='/birdesk/v1/auth/me')return reply({
      user:{id:'A1',name:'Tecnico demo',is_admin:admin},csrf_token:'synthetic',
      capabilities:{store_mode:'standalone',vps_auth_required:false}
    });
    if(path===api+'meta')return reply({
      shop:{name:'BISP&D · Demo'},states:[100,200,300,400,500,600,700,900].map(id=>({id})),suggestions:{},
      handover:admin?config:{...config,epson:{enabled:config.epson.enabled}}
    });
    if(path===api+'stats')return reply({open_repairs:0,waiting_parts:0,ready_to_pickup:5,month_revenue:0,alerts:{}});
    if(path===api+'repairs')return route.fulfill({json:tickets,headers:{'X-Total-Count':String(tickets.length)}});
    if(path===api+'repairs/T3')return reply({...tickets[3],history:[]});
    return route.fallback();
  });
  try {
    await check('checkout settings verify Epson read-only, require a restore review and keep Easyfatt local',async()=>{
      await page.goto(base+'/smartassist/#repairs');
      await row('T3').waitFor();
      await el('#optionsButton').click();
      await el('#handoverSettings summary').click();
      await el('#handoverPrivate').selectOption('E');
      await el('#handoverBusiness').selectOption('I');
      assert.equal(await el('#handoverBusiness option[value="E"]').count(),0);
      await el('#epsonHost').fill('192.168.22.42');
      await el('#epsonOperator').fill('4');
      await el('#epsonDepartment').fill('3');
      await el('#epsonCheck').click();
      await page.waitForFunction(()=>document.querySelector('#epsonSerial').value.length>0);
      assert.equal(await el('#epsonSerial').inputValue(),serial);
      assert.deepEqual(checks,[{host:'192.168.22.42'}]);
      await el('#handoverVatCode').fill('TEST22');
      await el('#easyfattOpen').check();
      await el('#easyfattPick').click();
      await el('#easyfattReset').click();
      await el('#handoverSettingsSave').click();
      assert.equal(saved.length,0);
      await el('#epsonRestoreConfirmed').check();
      await el('#handoverSettingsSave').click();
      await el('#handoverSettingsFeedback').filter({hasText:'salvate'}).waitFor();
      assert.deepEqual(saved,[{
        revision:2,private_document:'E',business_document:'I',vat_code:'TEST22',vat_percent:22,
        easyfatt_open:true,restore_confirmed:true,epson:{enabled:true,host:'192.168.22.42',operator:4,department:3,serial}
      }]);
      assert.equal(writes.length,0);
      await el('#handoverSettings').evaluate(element=>element.scrollIntoView({block:'start'}));
      await preview('opzioni');
      await el('[data-view="repairs"]').click();
    });

    await check('private receipt requires one explicit payment, rejects Enter and ignores double clicks',async()=>{
      await open('T3');
      assert.equal(await page.evaluate(()=>document.activeElement.id),'handoverModal');
      await page.keyboard.press('Enter');
      assert.equal(await el('#handoverModal.active').isVisible(),true);
      await page.keyboard.press('Shift+Tab');
      assert.equal(await page.evaluate(()=>document.activeElement.id),'handoverCancel');
      await page.keyboard.press('Tab');
      assert.equal(await el('#handoverModal .modal-close').evaluate(button=>button===document.activeElement),true);
      assert.equal(await el('#handoverDocument').inputValue(),'E');
      assert.equal(await el('#handoverConfirm').isVisible(),false);
      await preview('privato');
      await el('#epsonCash').press('Enter');
      await el('#epsonCard').press('Enter');
      assert.equal(await page.evaluate(()=>document.activeElement.id),'epsonCard');
      assert.equal(writes.length,0);
      await el('#handoverDocument').selectOption('I');
      assert.equal(await el('#epsonCash').isVisible(),false);
      await el('#handoverDocument').selectOption('E');
      await el('#epsonCash').evaluate(btn=>{btn.click();btn.click();document.querySelector('#epsonCard').click();});
      await row('T3').locator('.checkout-receipt').waitFor();
      assert.deepEqual(writes,[{id:'T3',body:{document_type:'E',updated_at:tickets[3].updated_at,payment:'cash',total_cents:10535,revision:3}}]);
      assert.equal(await row('T3').locator('[data-action="handover"]').count(),0);
      assert.equal(await row('T3').locator('.repair-state,[data-action="edit"]').count(),0);
      await row('T3').locator('[data-action="detail"]').click();
      await el('#repairDetailContent .checkout-receipt').waitFor();
      assert.equal(await el('#repairDetailEdit').count(),0);
      await page.keyboard.press('Escape');
      for (const id of ['T7','T8']) {
        await open(id);
        assert.equal(await el('#epsonPayment').isVisible(),false);
        assert.equal(await el('#handoverChoice').isVisible(),false);
        await el('#handoverCancel').click();
      }
    });


    await check('business invoice opens exactly once in the desktop host and downloads only on failed launch',async()=>{
      await open('T0');
      assert.equal(await el('#handoverDocument').inputValue(),'I');
      assert.equal(await el('#handoverDocument option[value="E"]').count(),0);
      assert.match(await el('#handoverConfirm').innerText(),/apri fattura/);
      await preview('azienda');
      await el('#handoverConfirm').evaluate(button=>{button.click();button.click();});
      await row('T0').locator('[data-action="handover-download"]').waitFor();
      const commands=await page.evaluate(()=>window.nativeCommands.filter(cmd=>cmd.action==='open'));
      assert.equal(commands.length,1);
      assert.match(commands[0].id,/^[A-Za-z0-9_-]{1,40}$/);
      assert.equal(Buffer.from(commands[0].content,'base64').toString('utf8'),xml);
      assert.deepEqual(downloads,[]);
      assert.equal(writes.length,2);
      assert.equal(writes.at(-1).body.revision,3);
      await page.evaluate(()=>{window.launchResult='missing';});
      await open('T1');
      await Promise.all([page.waitForEvent('download'),el('#handoverConfirm').click()]);
      assert.deepEqual(downloads,['Easyfatt-T1.xml']);
      await page.evaluate(()=>{window.__BIRDESK_EASYFATT__=false;});
      // Reopen after the previous dialog has fully closed. The label must be
      // visible as soon as the new dialog is active, even before its first frame.
      await el('#handoverModal').evaluate(async modal=>{
        await Promise.allSettled(modal.getAnimations({subtree:true}).map(a=>a.finished));
        window.firstInvoiceLabel = new Promise(resolve=>{
          const observer=new MutationObserver(()=>{
            if (!modal.classList.contains('active')) return;
            observer.disconnect();
            resolve(modal.querySelector('#handoverConfirm').innerText);
          });
          observer.observe(modal,{attributes:true,attributeFilter:['class']});
        });
      });
      await open('T2');
      assert.match(await page.evaluate(()=>window.firstInvoiceLabel),/scarica XML/);
      assert.match(await el('#handoverConfirm').innerText(),/scarica XML/);
      await Promise.all([page.waitForEvent('download'),el('#handoverConfirm').click()]);
      assert.deepEqual(downloads,['Easyfatt-T1.xml','Easyfatt-T2.xml']);
      assert.equal(await page.evaluate(()=>window.nativeCommands.filter(cmd=>cmd.action==='open').length),2);
      await page.evaluate(()=>{window.__BIRDESK_EASYFATT__=true;});
    });

    await check('when Easyfatt gives no reply, never launch twice or trigger an automatic download',async()=>{
      await page.evaluate(()=>{
        window.launchResult='silent';
        const timer=window.setTimeout.bind(window);
        window.setTimeout=(fn,ms,...args)=>timer(fn,ms===20000?80:ms,...args);
      });
      await open('T9');
      await el('#handoverConfirm').click();
      await row('T9').locator('[data-action="handover-download"]').waitFor();
      await el('#toast').filter({hasText:'Verifica Easyfatt'}).waitFor();
      assert.equal(await page.evaluate(()=>window.nativeCommands.filter(cmd=>cmd.action==='open').length),3);
      assert.deepEqual(downloads,['Easyfatt-T1.xml','Easyfatt-T2.xml']);
    });

    await check('uncertain printer responses block further receipts until an explicit journal review',async()=>{
      for(const [id,mode,issued] of [['T4','conflict',true],['T5','offline',false]]) {
        outcome=mode;
        const before=writes.length;
        await open(id);
        await el('#epsonCard').click();
        await el('#handoverError').filter({hasText:'Non ripetere'}).waitFor();
        assert.equal(await el('#epsonCash').isVisible(),false);
        assert.equal(await el('#handoverConfirm').isVisible(),false);
        assert.equal(await el('#handoverDocument').isDisabled(),true);
        assert.equal(writes.at(-1).body.payment,'card');
        await el('#handoverCancel').click();
        assert.equal(await row(id).locator('.repair-state,[data-action="edit"]').count(),0);
        assert.equal(await row(id).locator('[data-action="handover"]').count(),0);
        await open('T6');
        assert.equal(await el('#epsonCash').isVisible(),false);
        assert.equal(await el('#handoverConfirm').isVisible(),false);
        assert.match(await el('#handoverError').innerText(),/Emissioni sospese/);
        assert.equal(writes.length,before+1);
        await el('#handoverCancel').click();
        await row(id).locator('[data-action="epson-review"]').click();
        await el('#epsonOutcome').selectOption(issued?'yes':'no');
        assert.equal(await el('#handoverSettingsForm').isVisible(),false);
        if(issued) {
          await el('#epsonNumber').fill('0010');
          await el('#epsonZ').fill('0002');
          await el('#epsonDate').fill('2026-12-15');
        }
        await el('#epsonReviewNote').fill('Verifica giornale');
        const count=resolves.length;
        await el('#epsonResolve').click();
        assert.equal(resolves.length,count);
        await el('#epsonChecked').check();
        if (issued) await preview('verifica');
        await el('#epsonResolve').click();
        await el('#epsonReview').waitFor({state:'hidden'});
        assert.deepEqual(resolves.at(-1),{attempt_id:'try'+id,issued,
          note:'Verifica giornale',number:issued?'0010':'',z_number:issued?'0002':'',date:issued?'2026-12-15':''});
        assert.equal(writes.length,before+1);
        await el('[data-view="repairs"]').click();
        await row(id).locator(issued?'.checkout-receipt':'[data-action="handover"]').waitFor();
      }
    });

    await check('a technician handles cash rounding at the till, can issue after POS approval and cannot configure the till',async()=>{
      admin=false;
      outcome='rejected';
      await page.reload();
      await open('T6');
      assert.equal(await el('#epsonCash').isDisabled(),true);
      assert.match(await el('#epsonCash').innerText(),/Gestisci in cassa/);
      assert.match(await el('#handoverNote').innerText(),/arrotondamento/);
      const before=writes.length;
      await el('#epsonCash').evaluate(button=>button.click());
      assert.equal(writes.length,before);
      await el('#epsonCard').click();
      await el('#handoverError').filter({hasText:'Stampante in stato Z.'}).waitFor();
      await el('#handoverCancel').click();
      outcome='ok';
      await open('T6');
      await page.setViewportSize({width:390,height:844});
      await preview('mobile');
      assert.equal(await el('#handoverModal .modal').evaluate(node=>node.scrollWidth<=node.clientWidth+1),true);
      await el('#epsonCard').click();
      await row('T6').locator('.checkout-receipt').waitFor();
      assert.equal(writes.at(-1).body.payment,'card');
      await el('#optionsButton').click();
      await el('#optLangSelect').waitFor();
      assert.equal(await el('#handoverSettings').count(),0);
      assert.deepEqual(errors,[]);
    });
  } finally { await demo.close(); }
};
