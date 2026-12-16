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
  const printer = {enabled:false,host:'',operator:1,department:1,serial:'',parts_department:0,cash_index:0,card_index:0};
  const summary = new Map([
    ['T3', [
      {name:'Montaggio',amount_cents:3000,kind:'service'},
      {name:'Diagnosi',amount_cents:0},
      {name:'SSD',amount_cents:7535,kind:'part'}
    ]],
    ['T4', [{name:'Voce precedente',amount_cents:10535}]]
  ]);
  let stale=false;
  let config = {revision:2,private_document:'none',business_document:'none',epson:printer,
    easyfatt_open:false,vat_code:'',vat_percent:22,restore_review:true,pending:null};
  let admin=true, outcome='ok';
  const xml = '<?xml version="1.0" encoding="UTF-8"?><EasyfattDocuments>Prova € è</EasyfattDocuments>';
  const serial='DEMO0000001';
  const departmentReads=[], departmentWrites=[];
  const departmentKey=id=>String(id).padStart(64,'0');
  let departmentMode='open', secondType='part';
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
      if (path===api+'epson/departments') {
        departmentReads.push(body);
        const departments=Array.from({length:10},(_,i)=>{
          const id=i+body.department_start;
          return {
            id,name:({1:'VENDITA',2:'ASSISTENZA',3:'Rep. 3',4:'Esente',5:'Beni <A>',7:'Vendita articoli'})[id]||'',
            vat_group:id===4?10:1,vat_basis_points:id===4?null:id===3?400:2200,
            kind:id===2?secondType:id===3?'service':'part', fingerprint:id===5?'':departmentKey(id),
            issue:[3,7].includes(id)?'In uso in SmartAssist.':''
          };
        });
        return reply({serial:departmentMode==='mismatch'?'DEMO0000002':serial,ready:departmentMode!=='open',
          message:'Giornata aperta. Modifica i reparti dopo la chiusura giornaliera, prima del primo documento.',
          read_warning:departmentMode==='partial'?'Verifica incompleta.':'',
          departments,next_department:body.department_start===1?11:null});
      }
      if (path===api+'epson/departments/change') {
        departmentWrites.push(body);
        if (departmentMode==='lost') return route.abort();
        if (departmentMode==='unexpected') return reply({serial,department:3,kind:'service',verified:true});
        secondType=body.kind;
        return reply({serial,department:body.department,kind:secondType,verified:true});
      }
      if (path===api+'epson/check') {
        checks.push(body);
        if (body.host === '192.168.22.43') return reply({ready:true,serial,read_warning:'Lettura parziale.'});
        if (body.department_start === 11) return reply({ready:true,serial,departments:[
          {id:14,name:'Altre vendite',kind:'part',vat_group:2,vat_basis_points:null}
        ],next_department:null});
        return reply({ready:true,message:'Stampante pronta.',serial,
          departments:[
            {id:1,name:'VENDITA',kind:'part',vat_group:1,vat_basis_points:2200},
            {id:2,name:'ASSISTENZA',kind:secondType,vat_group:1,vat_basis_points:2200},
            {id:3,name:'Laboratorio',kind:'service',vat_group:1,vat_basis_points:2200},
            {id:7,name:'Vendita articoli',kind:'part',vat_group:1,vat_basis_points:2200}
          ],next_department:11,
          cash_methods:[{id:2,name:'Contanti'}],card_methods:[{id:2,name:'Carta'},{id:4,name:'Bancomat'}]});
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
      handover:admin?config:{...config,epson:{...config.epson,host:'',serial:''}}
    });
    if(path===api+'stats')return reply({open_repairs:0,waiting_parts:0,ready_to_pickup:5,month_revenue:0,alerts:{}});
    if(path===api+'repairs')return route.fulfill({json:tickets,headers:{'X-Total-Count':String(tickets.length)}});
    const work=tickets.find(t=>path===api+'repairs/'+t.id+'/work');
    if(work)return reply({updated_at:stale?'other_revision':work.updated_at,work_items:summary.get(work.id)||[]});
    if(path===api+'repairs/T3')return reply({...tickets[3],history:[]});
    return route.fallback();
  });
  try {
    await check('old Epson settings with only one department block the receipt and link to checkout options',async()=>{
      const original=config;
      config={...config,private_document:'E',restore_review:false,epson:{enabled:true,host:'192.168.22.42',serial:'',operator:1,department:1}};
      await page.goto(base+'/smartassist/#repairs');
      await open('T3');
      assert.equal(await el('#epsonPayment').isVisible(),false);
      assert.equal(await el('#handoverConfirm').isVisible(),false);
      await el('#handoverReview').click();
      await el('#epsonMigration').waitFor();
      assert.equal(await el('#epsonManage').isVisible(),false);
      assert.equal(await el('#epsonPartsDepartment').inputValue(),'');
      assert.equal(await el('#epsonCashIndex').inputValue(),'');
      assert.equal(await el('#epsonCardIndex').inputValue(),'');
      assert.equal(writes.length+checks.length+saved.length,0);
      config=original;
    });

    await check('checkout settings read Epson codes by page, require a restore review and keep Easyfatt local',async()=>{
      await page.goto(base+'/smartassist/?setup#repairs');
      await row('T3').waitFor();
      await el('#optionsButton').click();
      await el('#handoverSettings summary').click();
      await el('#handoverPrivate').selectOption('E');
      await el('#handoverBusiness').selectOption('I');
      assert.equal(await el('#handoverBusiness option[value="E"]').count(),0);
      assert.equal(await el('#epsonDepartment').inputValue(),'');
      assert.equal(await el('#epsonOperator').inputValue(),'');
      assert.equal(await el('#epsonEnforceDepartmentKind').isChecked(),true);
      assert.equal(await el('#epsonKindNotice').isVisible(),false);
      await el('#epsonHost').fill('192.168.22.42');
      await el('#epsonOperator').fill('4');
      await el('#epsonCheck').click();
      await page.waitForFunction(()=>document.querySelector('#epsonSerial').value.length>0);
      assert.equal(await el('#epsonSerial').inputValue(),serial);
      assert.equal(await el('#epsonManage').isVisible(),false);
      assert.deepEqual(checks,[{host:'192.168.22.42'}]);
      assert.equal(await el('#epsonDepartment').inputValue(),'');
      assert.equal(await el('#epsonPartsDepartment').inputValue(),'');
      assert.equal(await el('#epsonCardIndex').inputValue(),'');
      assert.equal(await el('#epsonDepartmentOptions option[value="7"]').count(),0);
      assert.equal(await el('#epsonPartsDepartmentOptions option[value="3"]').count(),0);
      assert.match(await el('#epsonDepartmentOptions option[value="3"]').innerText(),/Laboratorio.*22%/);
      await el('#epsonDepartmentOptions').selectOption('3');
      await el('#epsonPartsDepartment').fill('3');
      assert.equal(await el('#epsonPartsDepartment').evaluate(input=>input.checkValidity()),false);
      await el('#epsonMore').click();
      await el('#epsonMore').waitFor({state:'hidden'});
      assert.deepEqual(checks.at(-1),{host:'192.168.22.42',department_start:11});
      assert.equal(await el('#epsonPartsDepartmentOptions option').count(),5);
      assert.equal(await el('#epsonDepartment').inputValue(),'3');
      await el('#epsonPartsDepartmentOptions').selectOption('14');
      await el('#epsonCardIndexOptions').selectOption('4');
      await el('#epsonCashIndexOptions').selectOption('0');
      assert.equal(await el('#epsonCashIndex').inputValue(),'0');
      assert.equal(await el('#epsonCashIndex').evaluate(field => field.checkValidity()),true);
      await el('#epsonCashIndexOptions').selectOption('2');
      await el('#epsonHost').fill('192.168.22.43');
      assert.equal(await el('#epsonSerial').inputValue(),'');
      assert.equal(await el('#epsonPartsDepartmentOptions').isVisible(),false);
      assert.equal(await el('#epsonCardIndex').inputValue(),'');
      await el('#epsonCheck').click();
      await el('#epsonStatus').filter({hasText:'Lettura parziale'}).waitFor();
      await el('#epsonHost').fill('192.168.22.42');
      await el('#epsonCheck').click();
      await el('#epsonDepartmentOptions').selectOption('3');
      await el('#epsonPartsDepartmentOptions').selectOption('7');
      await el('#epsonCashIndex').fill('2');
      await el('#epsonCardIndexOptions').selectOption('4');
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
        easyfatt_open:true,restore_confirmed:true,epson:{enabled:true,host:'192.168.22.42',operator:4,
          department:3,parts_department:7,enforce_department_kind:true,cash_index:2,card_index:4,serial}
      }]);
      assert.equal(writes.length,0);
      await el('#handoverSettings').evaluate(element=>element.scrollIntoView({block:'start'}));
      await preview('opzioni');
    });

    await check('department readings use only saved settings and stay read-only with day open, incomplete data or a different till',async()=>{
      await el('#epsonOperator').fill('2');
      assert.equal(await el('#epsonManage').isDisabled(),true);
      await el('#epsonOperator').fill('4');
      await el('#epsonManage').click();
      await el('#epsonDepartments .checkout-warning').filter({hasText:'Giornata aperta'}).waitFor();
      assert.deepEqual(departmentReads,[{revision:3,department_start:1}]);
      assert.equal(await el('#epsonDepartments tbody tr').count(),10);
      assert.equal(await el('#epsonDepartments [data-dept]').count(),0);
      assert.match(await el('#epsonDepartments').innerText(),/Gruppo 10/);
      await preview('giornata-aperta');
      departmentMode='mismatch';
      await el('#epsonDepartmentsReload').click();
      await el('#epsonDepartments [role="alert"]').waitFor();
      assert.equal(await el('#epsonDepartments tbody tr').count(),0);
      departmentMode='partial';
      await el('#epsonDepartmentsReload').click();
      await el('#epsonDepartments .checkout-warning').filter({hasText:'Verifica incompleta'}).waitFor();
      assert.equal(await el('#epsonDepartments [data-dept]').count(),0);
      await page.keyboard.press('Escape');
      await el('#epsonDepartments').waitFor({state:'hidden'});
      assert.equal(departmentWrites.length,0);
    });

    await check('department selection shows the exact change before any write, cancel and Enter never submit',async()=>{
      departmentMode='ready';
      await el('#epsonManage').click();
      await el('#epsonDepartmentsNext').click();
      await el('[data-dept="11"]').waitFor();
      assert.deepEqual(departmentReads.at(-1),{revision:3,department_start:11});
      assert.equal(await el('#epsonDepartmentsNext').isDisabled(),true);
      await el('#epsonDepartmentsPrev').click();
      await el('[data-dept="2"]').waitFor();
      for (const id of [3,5,7]) assert.equal(await el('[data-dept="'+id+'"]').count(),0);
      assert.match(await el('#epsonDepartments').innerText(),/Beni <A>/);
      await preview('reparti');
      await el('[data-dept="2"]').click();
      await page.keyboard.press('Enter');
      const info=await el('#epsonDepartments').innerText();
      for (const text of [serial,'2 · ASSISTENZA','Beni → Servizi','IVA invariata · 22%']) assert.ok(info.includes(text),text);
      await preview('conferma');
      await el('#epsonDepartmentCancel').click();
      await page.setViewportSize({width:360,height:720});
      await preview('reparti-mobile');
      for (const selector of ['#epsonDepartments','#epsonDepartmentsBody']) {
        assert.ok(await el(selector).evaluate(node=>node.scrollWidth<=node.clientWidth+1));
      }
      await el('[data-dept="2"]').click();
      await preview('conferma-mobile');
      await page.keyboard.press('Escape');
      await el('#epsonDepartments').waitFor({state:'hidden'});
      await page.setViewportSize({width:1366,height:768});
      assert.equal(departmentWrites.length,0);
      assert.equal(saved.length,1);
    });

    await check('uncertain department results must be re-read, verified changes refresh the menus without remapping a till',async()=>{
      await el('#epsonManage').click();
      const confirm=()=>el('#epsonDepartmentConfirm').evaluate(button=>{button.click();button.click();});
      for(const mode of ['lost','unexpected']){
        departmentMode=mode;
        const before=departmentWrites.length;
        await el('[data-dept="2"]').click();
        await confirm();
        await el('#epsonDepartments [role="alert"]').filter({hasText:'Modifica non confermata'}).waitFor();
        assert.equal(departmentWrites.length,before+1);
        assert.equal(await el('#epsonDepartmentConfirm').count(),0);
        assert.equal(await el('#epsonDepartmentOptions option[value="3"]').count(),0);
        await el('#epsonDepartmentsReload').click();
      }
      departmentMode='ready';
      await el('[data-dept="2"]').click();
      await confirm();
      await el('#epsonDepartmentRefresh').waitFor();
      assert.equal(departmentWrites.length,3);
      assert.deepEqual(departmentWrites.at(-1),{department:2,kind:'service',revision:3,fingerprint:departmentKey(2),confirmed:true});
      await el('#epsonDepartmentRefresh').click();
      await el('#epsonStatus').filter({hasText:'Stampante pronta'}).waitFor();
      assert.equal(await el('#epsonDepartmentOptions option[value="2"]').count(),1);
      assert.equal(await el('#epsonPartsDepartmentOptions option[value="2"]').count(),0);
      assert.equal(await el('#epsonDepartment').inputValue(),'3');
      assert.equal(saved.length,1);
      assert.equal(writes.length,0);
      await el('[data-view="repairs"]').click();
    });

    await check('stale or mismatched work details cannot be treated as a manual amount',async()=>{
      stale=true;
      await row('T3').locator('[data-action="handover"]').click();
      await el('#toast').filter({hasText:'Lavori modificati'}).waitFor();
      await page.waitForFunction(()=>!document.querySelector('[data-repair-id="T3"] [data-action="handover"]')?.disabled);
      assert.equal(await el('#handoverModal').isVisible(),false);
      assert.equal(writes.length,0);
      stale=false;
    });

    await check('private receipt requires one explicit payment, rejects Enter and ignores double clicks',async()=>{
      await open('T3');
      assert.equal(await el('#epsonSplit .checkout-kind-notice').count(),0);
      assert.equal(await page.evaluate(()=>document.activeElement.id),'handoverModal');
      await page.keyboard.press('Enter');
      assert.equal(await el('#handoverModal.active').isVisible(),true);
      await page.keyboard.press('Shift+Tab');
      assert.equal(await page.evaluate(()=>document.activeElement.id),'handoverCancel');
      await page.keyboard.press('Tab');
      assert.equal(await el('#handoverModal .modal-close').evaluate(button=>button===document.activeElement),true);
      assert.equal(await el('#handoverDocument').inputValue(),'E');
      assert.equal(await el('#handoverConfirm').isVisible(),false);
      assert.equal(await el('#epsonSplit select').count(),2);
      assert.match(await el('#epsonSplit [data-service]').innerText(),/30[,.]00/);
      assert.match(await el('#epsonSplit [data-parts]').innerText(),/75[,.]35/);
      await el('#epsonSplit select').first().selectOption('part');
      assert.match(await el('#epsonSplit [data-parts]').innerText(),/105[,.]35/);
      await el('#epsonSplit select').first().selectOption('service');
      assert.match(await el('#epsonCard').innerText(),/Bancomat/);
      await preview('privato');
      await el('#epsonCash').press('Enter');
      await el('#epsonCard').press('Enter');
      assert.equal(await page.evaluate(()=>document.activeElement.id),'epsonCard');
      assert.equal(writes.length,0);
      await el('#handoverDocument').selectOption('I');
      assert.equal(await el('#epsonCash').isVisible(),false);
      assert.equal(await el('#epsonSplit').isVisible(),false);
      await el('#handoverDocument').selectOption('E');
      await el('#epsonCash').evaluate(btn=>{btn.click();btn.click();document.querySelector('#epsonCard').click();});
      await row('T3').locator('.checkout-receipt').waitFor();
      assert.deepEqual(writes,[{id:'T3',body:{document_type:'E',updated_at:tickets[3].updated_at,payment:'cash',total_cents:10535,revision:3,line_kinds:['service','part']}}]);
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
        assert.equal(await el('#epsonCard').isDisabled(),true);
        assert.equal(await el('#epsonCash').isDisabled(),true);
        if (id==='T4') {
          await el('#epsonSplit select').selectOption('part');
        } else {
          await el('#epsonPartsAmount').fill('105,36');
          assert.equal(await el('#epsonCard').isDisabled(),true);
          await el('#epsonPartsAmount').fill('12,354');
          assert.equal(await el('#epsonCash').isDisabled(),true);
          await el('#epsonPartsAmount').fill('25,35');
          assert.match(await el('#epsonSplit [data-service]').innerText(),/80[,.]00/);
          await preview('misto');
        }
        await el('#epsonCard').click();
        await el('#handoverError').filter({hasText:'Non ripetere'}).waitFor();
        assert.equal(await el('#epsonCash').isVisible(),false);
        assert.equal(await el('#handoverConfirm').isVisible(),false);
        assert.equal(await el('#handoverDocument').isDisabled(),true);
        assert.equal(writes.at(-1).body.payment,'card');
        if (id==='T4') assert.deepEqual(writes.at(-1).body.line_kinds,['part']);
        else assert.equal(writes.at(-1).body.parts_cents,2535);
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
      await el('#epsonSplit [data-all="part"]').click();
      assert.equal(await el('#epsonCash').isDisabled(),true);
      assert.match(await el('#epsonCash').innerText(),/Gestisci in cassa/);
      assert.match(await el('#handoverNote').innerText(),/arrotondamento/);
      const before=writes.length;
      await el('#epsonCash').evaluate(button=>button.click());
      assert.equal(writes.length,before);
      await el('#epsonCard').click();
      await el('#handoverError').filter({hasText:'Stampante in stato Z.'}).waitFor();
      assert.equal(writes.at(-1).body.parts_cents,10536);
      await el('#handoverCancel').click();
      outcome='ok';
      await open('T6');
      await page.setViewportSize({width:390,height:844});
      await el('#epsonSplit [data-all="service"]').click();
      await preview('mobile');
      assert.equal(await el('#handoverModal .modal').evaluate(node=>node.scrollWidth<=node.clientWidth+1),true);
      await el('#epsonCard').click();
      await row('T6').locator('.checkout-receipt').waitFor();
      assert.equal(writes.at(-1).body.payment,'card');
      assert.equal(writes.at(-1).body.parts_cents,0);
      await el('#optionsButton').click();
      await el('#optLangSelect').waitFor();
      assert.equal(await el('#handoverSettings').count(),0);
      assert.deepEqual(errors,[]);
    });

    await check('manual department mapping keeps distinct codes, shows actual Epson types and never programs the till',async()=>{
      admin=true;
      secondType='part';
      await page.setViewportSize({width:1920,height:1080});
      await page.goto(base+'/smartassist/?manual#repairs');
      await row('T5').waitFor();
      await el('#optionsButton').click();
      await el('#handoverSettings summary').click();
      await el('#epsonCheck').click();
      await el('#epsonStatus').filter({hasText:'Stampante pronta'}).waitFor();
      const before=saved.length, changes=departmentWrites.length, receipts=writes.length;
      const toggle=el('#epsonEnforceDepartmentKind'), labour=el('#epsonDepartment'), parts=el('#epsonPartsDepartment');
      const valid=field=>field.evaluate(node=>node.checkValidity());
      await parts.fill('1');
      await labour.fill('2');
      assert.equal(await valid(labour),false);
      assert.equal(await el('#epsonDepartmentOptions option[value="2"]').count(),0);
      await toggle.uncheck();
      assert.equal(await valid(labour),true);
      assert.equal(await el('#epsonDepartmentOptions').inputValue(),'2');
      assert.match(await el('#epsonDepartmentOptions option[value="2"]').innerText(),/Beni.*ASSISTENZA.*22%/);
      assert.match(await el('#epsonKindNotice').innerText(),/manodopera.*beni.*2/);
      await el('#epsonPartsDepartmentOptions').selectOption('3');
      assert.match(await el('#epsonKindNotice').innerText(),/ricambi.*servizi.*3/);
      await parts.fill('2');
      assert.equal(await valid(parts),false);
      await el('#handoverSettingsSave').click();
      assert.equal(saved.length,before);
      await parts.fill('1');
      await toggle.check();
      assert.equal(await valid(labour),false);
      assert.equal(await el('#epsonKindNotice').isVisible(),false);
      assert.equal(await el('#epsonDepartmentOptions option[value="2"]').count(),0);
      await toggle.uncheck();
      await el('#epsonMore').click();
      await el('#epsonMore').waitFor({state:'hidden'});
      assert.equal(await el('#epsonDepartmentOptions option[value="14"]').count(),1);
      await el('#handoverSettingsSave').click();
      await el('#handoverSettingsFeedback').filter({hasText:'salvate'}).waitFor();
      assert.equal(saved.length,before+1);
      assert.equal(saved.at(-1).epson.enforce_department_kind,false);
      assert.equal(saved.at(-1).epson.department,2);
      assert.equal(saved.at(-1).epson.parts_department,1);
      assert.equal(departmentWrites.length,changes);
      assert.equal(writes.length,receipts);
      assert.equal(await valid(labour),true);
      await el('#handoverSettings').evaluate(element=>element.scrollIntoView({block:'start'}));
      await preview('reparti-manuali');
    });

    await check('manual mode survives reload, shows department numbers at checkout and can be switched back on',async()=>{
      await page.goto(base+'/smartassist/?manual-reload#repairs');
      await open('T5');
      const warning=el('#epsonSplit .checkout-kind-notice');
      assert.match(await warning.innerText(),/Assistenza 2.*Ricambi 1/);
      await el('#epsonPartsAmount').fill('25,35');
      assert.equal(await el('#epsonCash').isDisabled(),false);
      await preview('riconsegna-manuale');
      await el('#handoverDocument').selectOption('I');
      assert.equal(await warning.isVisible(),false);
      await el('#handoverCancel').click();
      await el('#optionsButton').click();
      await el('#handoverSettings summary').click();
      assert.equal(await el('#epsonEnforceDepartmentKind').isChecked(),false);
      assert.equal(await el('#epsonDepartment').inputValue(),'2');
      await el('#epsonCheck').click();
      await el('#epsonStatus').filter({hasText:'Stampante pronta'}).waitFor();
      await page.setViewportSize({width:390,height:844});
      await el('#epsonEnforceDepartmentKind').scrollIntoViewIfNeeded();
      assert.ok(await el('#epsonConfig').evaluate(node=>node.scrollWidth<=node.clientWidth+1));
      await preview('reparti-manuali-mobile');
      await el('#epsonEnforceDepartmentKind').check();
      await el('#epsonDepartmentOptions').selectOption('3');
      await el('#handoverSettingsSave').click();
      await el('#handoverSettingsFeedback').filter({hasText:'salvate'}).waitFor();
      assert.equal(saved.at(-1).epson.enforce_department_kind,true);
      assert.deepEqual(errors,[]);
    });
  } finally { await demo.close(); }
};
