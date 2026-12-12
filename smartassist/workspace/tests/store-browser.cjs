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
    await page.route('**/*',route=>new URL(route.request().url()).origin===url ? route.continue() : route.abort());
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
    await ui('#repairsView').waitFor();
    console.log('New synthetic intake and two-part receipt');
    const marker = randomUUID().slice(0,8);
    const checkReceipt = async () => {
      await ui('#doubleReceiptModal.active .receipt-half').first().waitFor();
      assert.equal(await ui('#doubleReceiptContent .receipt-half').count(),2);
      assert.ok(!(await ui('#doubleReceiptContent').innerHTML()).includes(marker));
      assert.match(await ui('#doubleReceiptContent').textContent(),/Consulta il PIN in scheda/);
      const pdf = await page.pdf({format:'A4', preferCSSPageSize:true});
      assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length,1);
      await page.keyboard.press('Escape');
    };
    await page.keyboard.press('Alt+n');
    await ui('#wzName').fill('Cliente di prova');
    await ui('#wzMobile').fill('0000000000');
    await ui('#wzModel').fill('Computer demo');
    await ui('#wzDefect').fill('Prova di stampa');
    await ui('#wzPin').fill(marker);
    await ui('#wizardForm button[type=submit]').click();
    await checkReceipt();
    for(const name of ['customers','tickets','reports','remote','repairs']) {
      console.log('Open view',name);
      await ui('[data-view="'+name+'"]').click();
      await ui('#'+name+'View').waitFor();
      assert.equal(await ui('.view-panel:visible').count(),1);
    }
    await ui('#securityButton').click();
    for(const tab of ['general','users','archive','audit','account']){
      console.log('Open tab',tab);
      await ui('[data-opt-tab="'+tab+'"]').click();
      await ui('[data-opt-pane="'+tab+'"]:visible').waitFor();
      if(tab==='general') await page.waitForFunction(value=>document.getElementById('optShopName')?.value===value,shop);
    }
    console.log('Password change and sign in');
    await ui('#currentPassword').fill(first);
    await ui('#newPassword').fill(second);
    await ui('#confirmPassword').fill(second);
    await ui('#changePasswordForm button[type=submit]').click();
    await ui('#username').waitFor();
    assert.equal(await ui('#loginRemember').isChecked(),false);
    await login(second);
    await ui('#logoutButton').click();
    await ui('#username').waitFor();
    console.log('Restart test process and verify stored settings');
    await stop();
    await start();
    await page.goto(url+'/smartassist/');
    await login(second);
    console.log('Reprint synthetic ticket after restarting');
    await ui('#repairsTableBody [data-action="receipt"]').click();
    await checkReceipt();
    await ui('#securityButton').click();
    await ui('[data-opt-tab="general"]').click();
    await page.waitForFunction(value=>document.getElementById('optShopName')?.value===value,shop);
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
