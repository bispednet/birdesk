// Context help is tested locally. Capture browser launches and desktop messages
// without opening the real manual, remote desktop, checkout or printer.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async function helpBrowser({context, base, check}) {
  const ui = await context.browser().newContext({locale:'it-IT',viewport:{width:1366,height:850}});
  const page = await ui.newPage();
  const el = selector => page.locator(selector);
  const click = selector => el(selector).click();
  const close = async () => {
    await page.keyboard.press('Escape');
    await el('.modal-overlay.active').waitFor({state:'hidden'});
  };
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(4800);
  const admin = {id:'T',name:'Demo',is_admin:true};
  let screen = 'setup';
  const handover = {revision:1,private_document:'E',business_document:'I',vat_code:'22',vat_percent:22,
    epson:{enabled:true,department:2,parts_department:1,cash_index:1,card_index:2,operator:1,
      host:'127.0.0.1',serial:'DEMO0000001'}};
  const repair = {id:'A',number:42,year:2026,customer_id:'C1',customer_name:'Fixture',device_category:'Notebook',
    customer_type:'Privato',mobile:'00000000',created_at:'2026-12-10',updated_at:'2026-12-10T12:15:00Z',
    total_amount:45,advance_amount:0,workflow:{parts:[],events:[]},state_id:300};
  const ready = {...repair,id:'B',number:43,state_id:600};
  await page.addInitScript(() => {
    window.opened = [];
    window.open = (...args) => window.opened.push(args);
  });
  await page.route('**/*', route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname;
    const reply = (json,status=200) => route.fulfill({json,status});
    if (url.origin !== base) { errors.push('Off-site request'); return route.abort(); }
    if (p === '/birdesk/v1/auth/me') return screen === 'shop'
      ? reply({user:admin,csrf_token:'test',capabilities:{vps_auth_required:false,store_mode:'standalone'}})
      : reply({setup_required:screen==='setup'},401);
    if (p === '/birdesk/v1/auth/login') return reply({mfa_required:true,challenge:'fixture'});
    if (p === '/smartassist/api/epson/departments') return reply({
      serial:handover.epson.serial,ready:true,
      departments:[{id:1,name:'Demo',kind:'service',vat_basis_points:2200,fingerprint:'a'.repeat(64)}]
    });
    if (req.method() !== 'GET') { errors.push('Unexpected write'); return route.abort(); }
    if (p === '/smartassist/api/meta') return reply({shop:{name:'Demo'},suggestions:{},handover,
      states:[100,200,300,400,450,600,700,900].map(id=>({id}))});
    if (p === '/smartassist/api/repairs') return reply([repair,ready]);
    if (p === '/smartassist/api/repairs/A') return reply({...repair,history:[],pickup_history:[]});
    if (/^\/smartassist\/api\/repairs\/[AB]\/work$/.test(p)) return reply({updated_at:repair.updated_at,work_items:[]});
    if (p === '/smartassist/api/repair-prices') return reply({items:[],revision:1});
    if (p === '/birdesk/v2/reports/lab') {
      const summary={opened:1,delivered:1,value_cents:4500,average_cents:4500,stay_seconds:3600,measured:1};
      return reply({period:url.searchParams.get('period'),summary,insights:{},timeline:[summary],by_category:{}});
    }
    return route.continue();
  });
  const manual = lang => lang==='en'?'manual':'manuale';
  const chapters = ['manuale','manual'].map(dir=>fs.readFileSync(
    path.resolve(__dirname,'../../../distribution/bisped-downloads/public',dir,'index.html'),'utf8'));
  async function help(expected, selector, lang='it', native=false) {
    if (selector) {
      await el(selector).waitFor();
      await el(selector).focus();
    }
    for (const book of chapters) assert.ok(book.includes('id="'+expected+'"'),expected);
    if (native) await page.evaluate(()=>window.SmartAssistHelp.open());
    else await page.keyboard.press('F1');
    assert.deepEqual(await page.evaluate(()=>window.opened.splice(0)),native
      ? ['smartassist:help:'+lang+':'+expected]
      : [['https://rd.bisped.net/'+manual(lang)+'/#'+expected,'_blank','noopener,noreferrer']],expected);
  }
  try {
    await check('F1 works before login, during first setup and during the second factor',async()=>{
      await page.goto(base+'/smartassist/');
      await help('setup','#setupShopName');
      screen='login';
      await page.reload();
      await help('login','#username');
      await el('#username').fill('Synthetic');
      await el('#password').fill('FixtureOnly');
      await click('#loginSubmit');
      await help('mfa','#loginCode');
    });
    await check('F1 follows the active intake field and never leaves, submits or discloses a draft',async()=>{
      screen='shop';
      await page.goto(base+'/smartassist/');
      await el('tr[data-repair-id="A"]').waitFor();
      await help('lab-desk');
      await help('lab-barcode','#searchInput');
      assert.equal(await el('#helpButton').textContent(),'Aiuto');
      await click('#helpButton');
      assert.deepEqual(await page.evaluate(()=>window.opened.splice(0)),
        [['https://rd.bisped.net/manuale/#lab-barcode','_blank','noopener,noreferrer']]);
      assert.equal(await page.evaluate(()=>document.activeElement.id),'searchInput');
      await page.setViewportSize({width:390,height:844});
      assert.equal(await el('.workspace-banner').evaluate(n=>n.scrollWidth<=n.clientWidth+1),true);
      await page.setViewportSize({width:1366,height:850});
      await page.keyboard.press('Alt+n');
      await help('lab-intake','#wzName');
      await help('lab-device','#wzBrand');
      await el('#wzPin').fill('demo');
      await help('lab-unlock');
      await el('#wzDefect').fill('Synthetic note');
      await help('lab-fault');
      assert.equal(await el('#wzDefect').inputValue(),'Synthetic note');
      assert.equal(await el('#wzPin').inputValue(),'demo');
      assert.ok(await el('#wzDefect').evaluate(n=>n===document.activeElement));
      await help('lab-estimate','#wzAdvance');
      const consumed = await page.evaluate(()=>[{repeat:true},{altKey:true},{metaKey:true},{ctrlKey:true},{shiftKey:true}].map(extra=>
        !document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'F1',cancelable:true,bubbles:true,...extra}))));
      assert.deepEqual(consumed,[true,false,false,false,false]);
      assert.deepEqual(await page.evaluate(()=>window.opened),[]);
      await close();
    });
    await check('F1 follows repair dialogs, customer records and till payment without issuing a receipt',async()=>{
      const working='tr[data-repair-id="A"] ';
      await click(working+'.ticket-number');
      await el('#repairDetailContent .rd-grid').waitFor();
      await help('lab-detail');
      await click('[data-rw="activity"]');
      await help('lab-activity','#rwNote');
      await close();
      for (const [value,topic] of [['400','lab-order'],['450','lab-external'],['600','lab-outcome']]) {
        await el(working+'.repair-state').selectOption(value);
        await el('#flowSave:enabled').waitFor();
        await help(topic);
        if (value==='600') await help('lab-prices','#flowForm [data-new-line="part"]');
        await close();
      }
      await click('tr[data-repair-id="B"] [data-action="handover"]');
      await help('cash-split','#epsonPartsAmount');
      await click('#epsonSplit [data-all="service"]');
      await help('cash-payment','#epsonCard');
      await close();
      await click('[data-view="customers"]');
      await help('customers','#custSearchInput');
      await click('#custFiltersToggle');
      await help('filters','#custCity');
      await help('customers','#custSearchInput');
      await click('#newCustomerButton');
      await help('customer-add','#customerName');
      await close();
    });
    await check('F1 selects the current options tab, report, hours filter and support context',async()=>{
      await click('#optionsButton');
      await help('workstation','#optZoom');
      for (const [tab,topic] of [['shop','team'],['account','pass-change'],['users','roles'],['archive','backups'],
          ['whatsapp','templates'],['audit','audit'],['checkout','cash-defaults']]) {
        await click('[data-opt-tab="'+tab+'"]');
        await el('[data-opt-pane="'+tab+'"]:visible').waitFor();
        await help(topic);
        if (tab==='shop') {
          await click('#repairPrices summary');
          await help('prices','#repairPrices summary');
          await help('team','#optShopName');
        }
      }
      await help('cash-read','#epsonHost');
      await help('cash-codes','#epsonDepartment');
      await click('#epsonManage');
      await help('cash-departments','[data-dept="1"]');
      await click('[data-dept="1"]');
      await help('cash-change','#epsonDepartmentCancel');
      await page.keyboard.press('Escape');
      await el('#epsonDepartments').waitFor({state:'hidden'});
      await click('[data-view="reports"]');
      await help('report','#labPeriod');
      await click('[data-view="remote"]');
      await help('rd-quick','#remoteId');
      await help('rd-filter','#reportFrom');
    });
    await check('F1 and Windows menu use the selected language and only one channel, with no remote key interception',async()=>{
      await page.evaluate(()=>BirdeskI18n.set('en',false));
      await help('rd-quick','#remoteId','en');
      assert.equal(await el('#helpButton').textContent(),'Help');
      await click('#securityButton');
      await help('pass-change','#accountSecurity','en');
      await page.keyboard.press('Escape');
      await click('#helpButton');
      assert.deepEqual(await page.evaluate(()=>window.opened.splice(0)),
        [['https://rd.bisped.net/manual/#rd-quick','_blank','noopener,noreferrer']]);
      await page.evaluate(()=>{
        window.__smartassistHelp=true;
        window.__BIRDESK_TECHNICIAN__=true;
        window.chrome ??= {};
        window.chrome.webview=new EventTarget();
        window.chrome.webview.postMessage=msg=>window.opened.push(msg);
      });
      await help('rd-quick','#remoteId','en',true);
      await page.keyboard.press('F1');
      assert.deepEqual(await page.evaluate(()=>window.opened.splice(0)),['smartassist:help:en:rd-quick']);
      const captured = await page.evaluate(()=>{
        BirdeskWorkspace.openRemote();
        window.opened.length=0;
        return !document.dispatchEvent(new KeyboardEvent('keydown',{key:'F1',bubbles:true,cancelable:true}));
      });
      assert.equal(captured,false);
      assert.deepEqual(await page.evaluate(()=>window.opened),[]);
      assert.deepEqual(errors,[]);
    });
  } finally { await ui.close(); }
};
