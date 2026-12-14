// Run a built Store on a fresh synthetic directory, without installing a Windows service.
// Usage: node tests/store-browser.cjs <path to built smartassist-store.exe>
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {once} = require('node:events');
const {createServer} = require('node:net');
const {execFileSync, spawn} = require('node:child_process');
const {chromium} = require('playwright');
const {setTimeout: delay} = require('node:timers/promises');

async function run() {
  const executable = fs.realpathSync(process.argv[2]);
  assert.match(path.basename(executable), /^smartassist-store(\.exe)?$/i);
  const tmp = path.resolve(__dirname, '../../../runtime/tmp');
  fs.mkdirSync(tmp, {recursive:true});
  const data = fs.mkdtempSync(path.join(tmp, 'store-e2e-'));
  const opts = {cwd:data, windowsHide:true, stdio:'ignore',
    env:Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(BIRDESK_|SMARTASSIST_|DATABASE_URL$)/i.test(key)))};
  let child, closed, browser;
  const stop = async () => {
    if (!child) return;
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
    child = null;
  };
  try {
    const host = '127.0.0.1';
    const probe = createServer().listen(0,host);
    await once(probe,'listening');
    const bind = host + ':' + probe.address().port;
    const url = 'http://' + bind;
    await new Promise(resolve => probe.close(resolve));
    execFileSync(executable,['init-standalone',data,'--bind',bind,'--public-url',url,'--wizard-setup'],{...opts,timeout:30000});
    const start = async () => {
      child = spawn(executable,['run',data],opts);
      closed = once(child,'close');
      for (let i=0;i<80;i++) {
        assert.equal(child.exitCode,null);
        const ready = await fetch(url+'/readyz', {signal:AbortSignal.timeout(800),redirect:'error'}).catch(()=>null);
        if(ready?.ok) return;
        await delay(120);
      }
      throw Error('Store readiness timeout');
    };
    await start();
    browser = await chromium.launch({executablePath:process.env.BIRDESK_CHROMIUM_EXECUTABLE,headless:true});
    const page = await browser.newPage({locale:'it-IT',viewport:{width:1298,height:880}});
    page.setDefaultTimeout(7500);
    const ui = s => page.locator(s);
    const errors=[];
    page.on('pageerror',()=>errors.push('pageerror'));
    page.on('response', r=>{
      if(r.status()>=400 && !(r.status()===401 && r.url().endsWith('/auth/me'))) {
        const name = new URL(r.url()).pathname;
        errors.push(r.status()+' '+name);
        console.log('HTTP',r.status(),name);
      }
    });
    await page.context().route('**/*',route=>new URL(route.request().url()).origin===url ? route.continue() : route.abort());
    await page.addInitScript(()=>{
      window.drafts=[];
      window.open=href=>{window.drafts.push(href);return null;};
    });
    const user='operatore-demo', shop='Laboratorio città demo', first=randomUUID(), second=randomUUID();
    const login = async password=>{
      await ui('#username').fill(user);
      await ui('#password').fill(password);
      await ui('#loginSubmit').click();
      await ui('#securityButton').waitFor();
      await ui('[data-view="repairs"]').click();
      await ui('#repairsView').waitFor();
    };
    console.log('Fresh Store wizard');
    await page.goto(url+'/smartassist/');
    await ui('#setupShopName').fill(shop);
    await ui('#setupUser').fill(user);
    assert.equal(await ui('#setupRemember').isChecked(),false);
    await ui('#setupPassword').fill(first);
    await ui('#setupPasswordConfirm').fill(first);
    await ui('#setupSubmit').click();
    await page.waitForFunction(()=>location.hash==='#repairs');
    await ui('#repairsView').waitFor();
    console.log('New synthetic intake and two-part receipt');
    const marker = randomUUID().slice(0,8);
    let printedHeight;
    const checkReceipt = async (hide=false) => {
      await ui('#doubleReceiptModal.active .receipt-half').first().waitFor();
      assert.equal(await ui('#doubleReceiptContent .receipt-half').count(),2);
      const lab=ui('#doubleReceiptContent .receipt-lab');
      const client=ui('#doubleReceiptContent .receipt-customer');
      assert.equal(await lab.locator('.doc-unlock-value').textContent(),hide?'Consulta il PIN in scheda':marker);
      assert.ok(!(await client.textContent()).includes(marker));
      for (const copy of [lab,client]) {
        assert.equal((await copy.textContent()).includes('pin-demo!49'),!hide);
      }
      assert.match(await lab.textContent(),/127[,.]50/);
      assert.match(await client.locator('.doc-terms').textContent(),/120 giorni.*90° giorno.*non riparati e non ritirati.*autorizzazione del proprietario o altro titolo di legge.*bisped\.net\/ritiro/);
      assert.deepEqual(await client.locator('.doc-terms strong').allTextContents(),['120 giorni','non riparati e non ritirati']);
      assert.equal(await client.locator('.doc-terms a').getAttribute('href'),'https://bisped.net/ritiro');
      assert.doesNotMatch(await client.textContent(),/RAEE|firma/i);
      assert.equal(await lab.locator('.doc-signature').textContent(),'Firma del cliente per accettazione');
      assert.doesNotMatch(await lab.textContent(),/Firma del laboratorio/i);
      assert.doesNotMatch(await client.textContent(),/127[,.]50|26[,.]40|€|preventivo|acconto|saldo/i);
      const code=await client.locator('.doc-track .doc-code').first().textContent();
      assert.match(code,/^[A-Z0-9]{15}$/);
      for (const copy of [lab,client]) {
        assert.match(await copy.textContent(),/Controllare la ventola/);
        assert.equal(await copy.locator('.doc-barcode svg text').textContent(),code);
      }
      await page.evaluate(()=>document.fonts.ready);
      await page.emulateMedia({media:'print'});
      const size=await page.evaluate(()=>{
        const box=selector=>document.querySelector('#doubleReceiptContent '+selector).getBoundingClientRect();
        const height=selector=>box(selector).height;
        const a=height('.receipt-lab'),b=height('.receipt-customer');
        const terms=document.querySelector('#doubleReceiptContent .doc-terms');
        const signature=box('.doc-signature');
        return {a,b,notes:height('.notes-lines'),scale:getComputedStyle(document.body).zoom,
          termsFit:terms.scrollHeight<=terms.clientHeight+1 && box('.doc-terms').bottom<=box('.receipt-customer').bottom+1,
          aboveCut:signature.bottom<=box('.cut-line').top,
          clear:signature.left>=box('.receipt-lab .doc-barcode').right && signature.top-box('.notes-lines').bottom>=56};
      });
      const mm=96/25.4;
      assert.ok(size.b<=66*mm && size.notes>=85*mm && size.termsFit);
      assert.ok(size.aboveCut && size.clear);
      assert.equal(Number(size.scale),1);
      if(printedHeight)assert.equal(size.a+size.b,printedHeight);
      printedHeight=size.a+size.b;
      const pdf = await page.pdf({format:'A4', preferCSSPageSize:true});
      assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length,1);
      if(process.env.SMARTASSIST_TEST_PREVIEW==='1') fs.writeFileSync(path.join(tmp,hide?'SmartAssist-A4-private.pdf':'SmartAssist-A4-demo.pdf'),pdf);
      await page.emulateMedia({media:'screen'});
      await page.keyboard.press('Escape');
    };
    await page.keyboard.press('Alt+n');
    await ui('#wzName').fill('Cliente di prova');
    await ui('#wzMobile').fill('0000000000');
    await ui('#wzModel').fill('Computer demo');
    await ui('#wzDefect').fill('Controllare la ventola. Password: pin-demo!49');
    await ui('#wzQuote').fill('127.50');
    await ui('#wzAdvance').fill('26.40');
    await ui('#wzPin').fill(marker);
    await ui('#wizardForm button[type=submit]').click();
    await checkReceipt();
    const tracking=ui('#repairsTableBody .repair-tracking').first();
    await tracking.waitFor();
    const shortCode=await tracking.textContent();
    assert.match(shortCode,/^[A-HJ-NP-Z2-9]{15}$/);
    assert.ok(await tracking.evaluate(e=>e.scrollWidth<=e.clientWidth && getComputedStyle(e).whiteSpace==='nowrap'));
    const status=await page.request.post(url+'/smartassist/api/track',{data:{code:shortCode.toLowerCase(),phone:''}});
    assert.equal(status.status(),200);
    assert.equal((await status.json()).tracking_code,shortCode);
    assert.equal(await ui('[data-view="tickets"]').count(),0);
    for(const name of ['customers','reports','remote','repairs']) {
      console.log('Open view',name);
      await ui('[data-view="'+name+'"]').click();
      await ui('#'+name+'View').waitFor();
      assert.equal(await ui('.view-panel:visible').count(),1);
      if(name==='customers') {
        console.log('Customer directory, explicit device link, no implicit connection');
        const table='#customersTableBody ';
        await ui(table+'[data-customer-edit]').click();
        await ui('#customerDeviceLinks #customerRemote').waitFor();
        assert.equal(await ui(table+'[data-action=open-remote]').count(),0);
        await ui('#customerDeviceId').fill('012 345 678');
        await ui('#customerDeviceLinks [data-link-device]').click();
        await ui('#customerDeviceLinks [data-use-device]').waitFor();
        await ui(table+'[data-action=open-remote]').waitFor({state:'attached'});
        await page.keyboard.press('Escape');
        await ui('#customerEditModal').waitFor({state:'hidden'});
      }
      if(name==='reports') {
        console.log('Lab chart, all three time scales');
        for(const level of ['year','month','day']){
          await ui('[data-lab-level="'+level+'"]').click();
          await ui('#labPlot').waitFor();
          assert.equal(await ui('.lab-table details, details.lab-table').count(),1);
          assert.equal(await ui('details.lab-table tbody tr').count(),level==='year'?12:level==='day'?24:new Date(new Date().getFullYear(),new Date().getMonth()+1,0).getDate());
          await ui('[data-lab-metric="stay"]').click();
          await ui('[data-lab-metric="value"]').click();
          await ui('[data-lab-metric="average"]').click();
          assert.equal(await ui('[data-lab-total="average"] strong').textContent(),'—');
        }
        console.log('Year comparison for the same elapsed months, including the open intake');
        await ui('[data-lab-level="compare"]').click();
        await ui('.lab-comparison').waitFor();
        const month=Number(new Intl.DateTimeFormat('it-IT',{month:'numeric',timeZone:'Europe/Rome'}).format(new Date()));
        await ui('[data-lab-metric="opened"]').click();
        assert.equal(await ui('#labPlot i').count(),month*2);
        assert.equal(await ui('[data-lab-total="opened"] strong').textContent(),'1');
        assert.equal(await ui('[data-lab-total="opened"] .lab-delta').textContent(),'+1');
        await ui('[data-lab-metric="average"]').click();
        assert.equal(await ui('[data-lab-total="average"] .lab-delta').textContent(),'—');
      }
      if(name==='remote'){
        await ui('#remoteIdHelp').waitFor();
        await ui('#remoteHours').waitFor();
        assert.ok(await page.evaluate(()=>document.querySelector('#remoteIdHelp').getBoundingClientRect().bottom<=document.querySelector('#remoteHours').getBoundingClientRect().top));
        console.log('Standalone sessions, simultaneous connections and separate technician time');
        const api=page.context().request;
        const auth=await (await api.get(url+'/birdesk/v1/auth/me')).json();
        const pairing=await api.post(url+'/birdesk/v1/local-time/pair',{
          headers:{Origin:url,'x-csrf-token':auth.csrf_token},data:{}
        });
        assert.equal(pairing.status(),200);
        const {token}=await pairing.json();
        const started=Math.floor(Date.now()/1000)-65;
        const send=async (session_id,device_id,offset,kind,seconds)=>{
          const response=await fetch(url+'/birdesk/v1/local-time/events',{
            method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
            body:JSON.stringify({session_id,device_id,kind,started_at:started+offset,elapsed_ms:seconds*1000})
          });
          assert.equal(response.status,204);
        };
        const a=randomUUID(), b=randomUUID();
        const pc1=(kind,seconds)=>send(a,'012345678',0,kind,seconds);
        const pc2=(kind,seconds)=>send(b,'987654321',20,kind,seconds);
        await Promise.all([pc1('start',0),pc2('start',0)]);
        await Promise.all([pc1('heartbeat',30),pc2('heartbeat',20)]);
        await page.waitForFunction(()=>document.querySelector('#sessionCount')?.textContent==='2');
        await page.waitForFunction(()=>[...document.querySelectorAll('#sessionCards .session-time strong')]
          .map(n=>n.textContent).sort().join(',')==='00:00:20,00:00:30');
        await pc1('end',40);
        await page.waitForFunction(()=>document.querySelector('#sessionCount')?.textContent==='1');
        await pc2('end',40);
        await page.waitForFunction(()=>document.querySelector('#sessionCount')?.textContent==='0');
        await ui('#reportForm').evaluate(form=>form.requestSubmit());
        await page.waitForFunction(()=>document.querySelector('[data-summary=sessions]')?.textContent==='00:01:20'
          && document.querySelector('[data-summary=technicians]')?.textContent==='00:01:00');
        const totals=await (await api.get(url+'/birdesk/v2/reports')).json();
        assert.equal(totals.entries.length,2);
        assert.ok(totals.entries.every(r=>r.state==='closed' && r.actual_seconds===40));
        assert.equal(totals.summary.unassociated_seconds,40);
        assert.equal(totals.summary.billable_minutes,0);
        assert.ok(totals.entries.find(r=>r.device_id==='012345678').customer_id);
      }
    }
    console.log('Set ready for pickup, open a simulated WhatsApp draft and explicitly record the notice');
    const pickups = async filter => {
      const response=await page.context().request.get(url+'/smartassist/api/repairs'+(filter?'?pickup='+filter:''));
      assert.equal(response.status(),200);
      return response.json();
    };
    await ui('#repairsTableBody [data-action="edit"]').last().click();
    await ui('#edState').selectOption('600');
    await ui('#edSaveNotice').click();
    await ui('#waModal.active').waitFor();
    await ui('#waPhone').fill('0039 390 000 0000');
    await ui('#waModal [data-bind-click="33"]').click();
    await ui('#waConfirm').waitFor();
    assert.equal(await page.evaluate(()=>window.drafts.length),1);
    assert.equal((await pickups('pending')).length,1);
    await ui('#waConfirm').click();
    const firstNotice=ui('#repairsTableBody .pickup-first');
    await firstNotice.waitFor();
    const stamp=await firstNotice.getAttribute('datetime');
    assert.ok(Number.isFinite(Date.parse(stamp)));
    assert.equal((await pickups('pending')).length,0);
    assert.equal((await pickups('overdue')).length,0);
    await ui('#securityButton').click();
    await ui('#accountSecurity').click();
    await ui('[data-opt-pane="account"]:visible').waitFor();
    for(const tab of ['general','users','archive','audit','account']){
      console.log('Open tab',tab);
      await ui('[data-opt-tab="'+tab+'"]').click();
      await ui('[data-opt-pane="'+tab+'"]:visible').waitFor();
      if(tab==='general') await page.waitForFunction(value=>document.getElementById('optShopName')?.value===value,shop);
    }
    console.log('Password change and sign in');
    await ui('[data-opt-tab="general"]').click();
    await ui('#optFullscreen').click();
    await page.waitForFunction(()=>Boolean(document.fullscreenElement));
    await ui('#optFullscreen').click();
    await page.waitForFunction(()=>!document.fullscreenElement);
    await ui('#optZoom').press('End');
    await page.waitForFunction(()=>document.querySelector('#optZoomValue').value==='150%');
    assert.equal(await ui('#optPrintCredentials').isChecked(),true);
    await ui('#optPrintCredentials').uncheck();
    await ui('[data-opt-tab="account"]').click();
    await ui('#currentPassword').fill(first);
    await ui('#newPassword').fill(second);
    await ui('#confirmPassword').fill(second);
    await ui('#changePasswordForm button[type=submit]').click();
    await ui('#username').waitFor();
    assert.equal(await ui('#loginRemember').isChecked(),false);
    await login(second);
    await ui('#securityButton').click();
    await ui('#accountLogout').click();
    await ui('#username').waitFor();
    console.log('Restart test process and verify stored settings');
    await stop();
    // Populate only this disposable Store. Exercise the real HTTP count and the last page.
    const {DatabaseSync} = require('node:sqlite');
    const fixture = new DatabaseSync(path.join(data,'smartassist.sqlite3'));
    try {
      fixture.exec(`WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<21404)
        INSERT INTO customers(id,name,mobile,city)
        SELECT printf('fixture-%05d',i),printf('Zeta %05d',i),'',case when i%2=0 then 'Prova' else '' end FROM seq;
        INSERT INTO customer_duplicate_review(customer_id,group_code) VALUES('fixture-00001','D001'),('fixture-00002','D001');`);
    } finally { fixture.close(); }
    await start();
    await page.goto(url+'/smartassist/');
    await login(second);
    console.log('Browse 21405 synthetic customers, filter a review group, verify link survived restart and unlink');
    assert.equal(await page.evaluate(()=>Number(getComputedStyle(document.body).zoom)),1.5);
    await ui('[data-view="customers"]').click();
    await ui('#custPageSize').selectOption('100');
    await page.waitForFunction(()=>document.querySelector('#custJump').max==='215');
    await ui('#custJump').fill('215');
    await ui('#custJump').press('Enter');
    await page.waitForFunction(()=>document.querySelectorAll('#customersTableBody [data-customer-edit]').length===5);
    await ui('#custFiltersToggle').click();
    await ui('#custDuplicateGroup').fill('D001');
    await page.waitForFunction(()=>document.querySelectorAll('#customersTableBody [data-customer-edit]').length===2);
    assert.equal(await ui('#custJump').inputValue(),'1');
    await ui('#custReset').click();
    await ui('#customersTableBody [data-action=open-remote]').click();
    await ui('#launchDeviceLinks [data-use-device]').waitFor();
    await page.waitForFunction(()=>document.querySelector('#remoteId').value.replace(/\s/g,'')==='012345678');
    page.once('dialog',dialog=>dialog.accept());
    await ui('#launchDeviceLinks [data-unlink-device]').click();
    await ui('#launchDeviceLinks [data-unlink-device]').waitFor({state:'detached'});
    await ui('[data-view="customers"]').click();
    await page.waitForFunction(()=>document.querySelector('#customersTableBody').getAttribute('aria-busy')==='false');
    assert.equal(await ui('#customersTableBody [data-action=open-remote]').count(),0);
    await ui('[data-view="repairs"]').click();
    console.log('Pickup notice survived restart');
    await firstNotice.waitFor();
    assert.equal(await firstNotice.getAttribute('datetime'),stamp);
    assert.equal((await pickups())[0].pickup_notified_at,stamp);
    console.log('Reprint synthetic ticket after restarting');
    await ui('#repairsTableBody [data-action="receipt"]').click();
    await checkReceipt(true);
    await ui('#optionsButton').click();
    await ui('[data-opt-tab="general"]').click();
    await page.waitForFunction(value=>document.getElementById('optShopName')?.value===value,shop);
    assert.equal(await ui('#optPrintCredentials').isChecked(),false);
    await ui('#optPrintCredentials').check();
    console.log('Return a device with an advance, prepare one counter sale and one invoice for Easyfatt');
    const api=page.context().request;
    const auth=(await (await api.get(url+'/birdesk/v1/auth/me')).json());
    const headers={Origin:url,'x-csrf-token':auth.csrf_token};
    const repairUrl=url+'/smartassist/api/repairs';
    const metaUrl=url+'/smartassist/api/meta';
    const config=async()=>(await (await api.get(metaUrl)).json()).handover;
    assert.equal((await config()).private_document,'none');
    assert.equal((await config()).business_document,'none');
    await ui('#handoverSettings summary').click();
    await ui('#handoverPrivate').selectOption('B');
    await ui('#handoverBusiness').selectOption('I');
    await ui('#handoverVatCode').fill('TEST22');
    await ui('#handoverVatPercent').fill('22');
    const settingsSaved=page.waitForResponse(r=>r.url().endsWith('/handover-settings')&&r.status()===200);
    await ui('#handoverSettingsSave').click();
    await settingsSaved;
    assert.equal((await config()).private_document,'B');
    const ready=async (type, suffix)=>{
      const resp=await api.post(repairUrl,{headers,data:{
        customer_name:'Demo '+suffix, customer_type:type, model:'PC demo', mobile:'320000000'+suffix,
        state_id:600, total_amount:122.05, defect:'TEST-NO-EXPORT', pin:'TEST-NO-EXPORT',
        vat_no:type==='Azienda'?'12345678901':''
      }});
      assert.equal(resp.status(),201);
      return (await resp.json()).id;
    };
    const existing=(await pickups())[0].id;
    const retail=await ready('Privato',1), company=await ready('Azienda',2);
    await ui('[data-view="repairs"]').click();
    const action=(n,id)=>ui('#repairsTableBody [data-action="'+n+'"][data-id="'+id+'"]');
    const open=async id=>{
      await action('handover',id).click();
      await ui('#handoverModal.active').waitFor();
      await page.waitForFunction(()=>!document.getElementById('handoverConfirm').disabled);
    };
    await open(existing);
    assert.equal(await ui('#handoverDocument').isVisible(),false);
    await ui('#handoverConfirm').click();
    await action('handover',existing).waitFor({state:'detached'});
    const returned=await (await api.get(repairUrl+'/'+existing)).json();
    assert.equal(returned.state_id,700);
    assert.ok(!returned.handover_document);
    const getFile=async button=>{
      const [download]=await Promise.all([page.waitForEvent('download'),button.click()]);
      assert.match(download.suggestedFilename(),/\.xml$/i);
      const xml=fs.readFileSync(await download.path(),'utf8');
      assert.doesNotMatch(xml,/TEST-NO-EXPORT|<Number>|<Payment>/);
      return xml;
    };
    for (const [id,type] of [[retail,'B'],[company,'I']]){
      await open(id);
      assert.equal(await ui('#handoverDocument').inputValue(),type);
      await ui('#handoverDocument').selectOption('none');
      await ui('#handoverCancel').click();
      assert.equal((await (await api.get(repairUrl+'/'+id)).json()).state_id,600);
      await open(id);
      assert.equal(await ui('#handoverDocument').inputValue(),type);
      const xml=await getFile(ui('#handoverConfirm'));
      assert.ok(xml.includes('<DocumentType>'+type+'</DocumentType>'));
      assert.match(xml,/<Total>122\.05<\/Total>/);
      assert.match(xml,/<PricesIncludeVat>true<\/PricesIncludeVat>/);
      if(type==='B')assert.doesNotMatch(xml,/Demo 1|3200000001/);
      if(type==='I'){
        assert.match(xml,/<CustomerName>Demo 2<\/CustomerName>/);
        assert.match(xml,/<CustomerVatCode>12345678901<\/CustomerVatCode>/);
      }
      assert.equal(await getFile(action('handover-download',id)),xml);
      if(process.env.SMARTASSIST_TEST_PREVIEW==='1')fs.writeFileSync(path.join(tmp,'SmartAssist-handover-'+type+'.xml'),xml);
    }
    assert.equal((await pickups()).filter(r=>r.state_id===700).length,3);
    await ui('#logoutButton').click();
    await ui('#username').waitFor();
    assert.deepEqual(errors,[]);
    console.log('PASS Store from setup to second sign-out');
  } finally {
    try { await browser?.close(); } finally {
      await stop();
      if (path.dirname(data)===tmp && path.basename(data).startsWith('store-e2e-'))
        fs.rmSync(data,{recursive:true,maxRetries:3,retryDelay:200});
    }
  }
}

run().catch(error=>{
  console.error('Test failed:', error.name, error.stack?.match(/store-browser\.cjs:\d+:\d+/)?.[0] || 'check executable and test dependencies');
  process.exitCode=1;
});
