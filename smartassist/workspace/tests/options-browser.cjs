/* Extra browser-smoke checks. All writes below go to in-memory fixtures.
 * The Win32 handlers are checked as source. No native service or installer runs.
 */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const views = ['repairs', 'customers', 'remote', 'reports'];
const tabs = ['general', 'whatsapp', 'account', 'shop', 'checkout', 'users', 'archive', 'audit'];
const native = file => fs.readFileSync(path.resolve(__dirname, '../../desktop-win', file), 'utf8');
const source = native('main.cpp');

function checkWindowsMenus() {
  const ids = [...native('resource.h').matchAll(/#define\s+(IDM_\w+)\s+(\d+)/g)];
  const actions = {
    FILE_NEW_INTAKE: 'openWizard', FILE_PRINT: 'smartassist-print-receipt', FILE_RELOAD: 'Reload(',
    FILE_LOGOUT: 'window.BirdeskAuth.logout()', FILE_EXIT: 'WM_CLOSE',
    SVC_MANAGER: 'ShowServiceDialog', SVC_RESTART: 'Restart',
    SVC_DATADIR: 'dataDir', HELP_MANUAL: 'manual::open()', HELP_UPDATES: 'updater::check(true)', HELP_ABOUT: 'MessageBoxW',
  };
  for (const name of views) actions['VIEW_' + name.toUpperCase()] = "switchView('" + name + "')";
  for (const name of tabs) actions['OPT_' + name.toUpperCase()] = "openOptionsTab('" + name + "')";
  assert.equal(new Set(ids.map(m => m[2])).size, ids.length);
  assert.deepEqual(ids.map(m => m[1]).sort(), Object.keys(actions).map(k => 'IDM_' + k).sort());
  const items = [...source.matchAll(/AppendMenuW\(\w+, MF_STRING, (IDM_\w+),/g)].map(m => m[1]);
  assert.deepEqual(items.sort(), ids.map(m => m[1]).sort());
  for (const [, id] of ids) {
    const handler = source.split('case ' + id + ':')[1]?.split(/case IDM_|case WM_APP_/)[0] || '';
    assert.ok(handler.includes(actions[id.slice(4)]), id);
  }
  assert.match(source, /MB_YESNO \| MB_ICONWARNING \| MB_DEFBUTTON2\) == IDYES/);
  assert.match(source, /case IDM_SVC_RESTART:\s*if \(ConfirmServiceInterruption\(hwnd, true\)\) RunServiceActionAsync/);
  assert.match(source, /id == IDC_SVC_RESTART \|\| id == IDC_SVC_STOP[^{]*\{[^}]*if \(ConfirmServiceInterruption\(hwnd, restart\)\) \{\s*RunServiceActionAsync/);
  assert.match(source, /case WM_APP_SERVICE_DONE:[\s\S]*?lParam != ERROR_SUCCESS[\s\S]*?else if \(wParam == 1 \|\| wParam == 2\) \{\s*StartReadinessProbe/);
  assert.match(source, /script \+= kReceiptPrintHandler;[\s\S]*?AddScriptToExecuteOnDocumentCreated\(script\.c_str\(\), done\)/);
  assert.match(source, /SetupWebViewHandlers\(\);\s*StartDesktopWorkspace\(\);/);
  assert.ok(source.includes('window.__SMARTASSIST_UPDATES__ = true;'));
  assert.ok(source.includes('updater::check(false)'));
  assert.ok(native('update_workspace.h').includes('window.BirdeskWorkspace?.canInstallUpdate?.() === true'));
  assert.match(source, /EnableMenuItem\([^;]+IDM_FILE_LOGOUT[^;]+g_accountActive && g_appLoaded/);
  assert.match(source, /if \(g_accountActive && IsTrustedSmartAssistOrigin\(g_webview\)\)/);
  assert.match(source, /!CredDeleteW\(kCredTarget, CRED_TYPE_GENERIC, 0\) && GetLastError\(\) != ERROR_NOT_FOUND/);
}

module.exports = async function optionsBrowser({ context, base, check }) {
  const isolated = await context.browser().newContext({ locale: 'it-IT', viewport: { width: 1280, height: 800 } });
  const page = await isolated.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  const el = selector => page.locator(selector);
  const click = selector => el(selector).click();
  const field = name => el('#' + name);
  const users = [
    { id: 'U1', name: 'Operatore demo', is_admin: true, status: 1 },
    { id: 'U2', name: 'Tecnico demo', is_admin: false, status: 1 },
  ];
  let multi = true, rejectMode = false, writes = 0;
  let shop = { name: 'Laboratorio demo', whatsapp_templates:{} };
  let mode = { mode: 'standalone', public_url: 'http://127.0.0.1:8095', http_bind: '127.0.0.1:8095' };
  let admin = true, managed = false, logState = 'items', exports = 0, imports = 0;
  const actions = [];
  const archive = Buffer.from('synthetic browser fixture');
  const stamp = '2026-12-05T10:00:00Z';
  const tab = async (name, native = false) => {
    if (native) await page.evaluate(key => window.BirdeskWorkspace.openOptionsTab(key), name);
    else await click('[data-opt-tab="' + name + '"]');
    await el('[data-opt-pane="' + name + '"]:visible').waitFor();
    assert.equal(await el('[data-opt-pane]:visible').count(), 1);
    assert.equal(await el('[data-opt-tab][aria-selected="true"]').getAttribute('data-opt-tab'), name);
  };
  const open = async () => {
    await page.goto(base + '/smartassist/');
    await el('#repairsTableBody tr').first().waitFor();
  };
  try {
    // Run the actual WebView print handler in Edge, with a stub for the print dialog.
    const handler = source.match(/kReceiptPrintHandler\[\] = LR"js\(([\s\S]*?)\)js"/);
    assert.ok(handler);
    await page.addInitScript({ content: handler[1] });
    await page.addInitScript(() => {
      window.printCount = 0;
      window.print = () => window.printCount++;
      window.__BIRDESK_DESKTOP_APP__ = true;
      window.__BIRDESK_TECHNICIAN__ = true;
      if (location.search === '?legacy') window.__smartassistWA = false;
      window.technicianActions = [];
      window.serviceActions = [];
      window.chrome ??= {};
      window.chrome.webview = new EventTarget();
      window.a4Jobs = [];
      window.helpRequests = [];
      window.chrome.webview.postMessage = raw => {
        if (typeof raw === 'string' && raw.startsWith('smartassist:help:')) {
          window.helpRequests.push(raw);
          return;
        }
        if (typeof raw === 'string' && raw.startsWith('smartassist-wa:')) {
          const [,action,id] = raw.split(':');
          assert.equal(action, 'status');
          queueMicrotask(() => window.chrome.webview.dispatchEvent(new MessageEvent('message',
            {data:{type:'smartassist-wa',action,id,status:'ok',configured:false}})));
          return;
        }
        if (typeof raw === 'string' && raw.startsWith('smartassist-options:')) {
          window.optionKeys = raw.split(':')[1].split(',');
          return;
        }
        if (typeof raw === 'string' && raw.startsWith('smartassist-a4:')) {
          const [,action,id,...printer] = raw.split(':');
          if (action === 'list') {
            window.chrome.webview.dispatchEvent(new MessageEvent('message', {data:{
              type:'smartassist-a4',id,action,status:'ok',printers:['Demo A4', 'Lab: A4 & copie']
            }}));
          } else window.a4Jobs.push({action,id,printer:printer.join(':')});
          return;
        }
        const message = JSON.parse(raw);
        if (message.type === 'technician') window.technicianActions.push(message);
        if (message.type === 'service') window.serviceActions.push(message.action);
      };
    });
    await page.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== base) return route.abort();
      const p = url.pathname;
      const verb = request.method();
      const json = (body, status = 200) => route.fulfill({ json: body, status });
      if (p === '/birdesk/v1/auth/me') {
        return json({
          user: users[admin ? 0 : 1], csrf_token: 'fixture-only',
          capabilities: managed ? { vps_auth_required: true } : { store_mode: mode.mode, vps_auth_required: false },
        });
      }
      if (p === '/smartassist/api/workshop-options') {
        assert.ok(admin);
        assert.equal(verb, 'PUT');
        const body = request.postDataJSON();
        assert.deepEqual(Object.keys(body), ['multi_technician']);
        if (rejectMode) return json({error: 'fixture'}, 409);
        multi = body.multi_technician;
        return json({multi_technician:multi});
      }
      if (p === '/smartassist/api/meta') {
        if (verb === 'POST') { shop = request.postDataJSON(); writes++; }
        return json({ shop, multi_technician:multi, states: [{ id: 100, name: 'Aperta' }], suggestions: {} });
      }
      if (p === '/birdesk/v1/users' && verb === 'GET') return json({ items: users });
      if (p === '/birdesk/v1/users/U2' && verb === 'PATCH') {
        const { email, status, is_admin } = request.postDataJSON();
        Object.assign(users[1], { email, status, is_admin });
        actions.push('edit');
        return json({ ok: true });
      }
      if (p === '/birdesk/v1/users' && verb === 'POST') {
        const { name, email, is_admin } = request.postDataJSON();
        users.push({ id: 'U3', name, email, is_admin, status: 1 });
        actions.push('create');
        return json(users.at(-1));
      }
      if (p === '/birdesk/v1/store/info') return json({ ...mode, stats: { users: users.length, repairs: 125 } });
      if (p === '/birdesk/v1/store/mode' || p === '/birdesk/v1/store/options') {
        mode = { ...mode, ...request.postDataJSON() };
        return json(mode);
      }
      if (p === '/birdesk/v1/store/export') {
        exports++;
        return route.fulfill({ contentType: 'application/octet-stream', body: archive });
      }
      if (p === '/birdesk/v1/store/import-archive') {
        const { archive_base64, replace_users } = request.postDataJSON();
        if (!replace_users && archive_base64 === archive.toString('base64')) imports++;
        return json({ customers_count: 2, repairs_count: 3, rekeyed_pins: 0 });
      }
      if (p === (managed ? '/birdesk/v1/audit' : '/birdesk/v1/audit-events')) {
        if (logState === 'error') return json({ error: 'unavailable' }, 503);
        const row = managed
          ? { at: Date.parse(stamp) / 1000, actor: 'Demo', event: 'shop.updated', subject: 'Demo LAN' }
          : { created: stamp, actor: 'Demo', action: 'user.updated', target: 'Tecnico demo' };
        return json({ items: logState === 'empty' ? [] : [row] });
      }
      if (verb !== 'GET') {
        errors.push('Unexpected fixture write ' + verb + ' ' + p);
        return route.abort();
      }
      return route.continue();
    });

    await check('Win32 menu definitions and handlers match, workspace destinations respond to native calls', async () => {
      checkWindowsMenus();
      await open();
      for (const view of views) {
        await page.evaluate(key => window.BirdeskWorkspace.switchView(key), view);
        await field(view + 'View').waitFor();
        assert.equal(await el('.view-panel:visible').count(), 1);
      }
      assert.deepEqual(await page.evaluate(() => window.optionKeys), tabs);
      for (const name of tabs) await tab(name, true);
      await page.evaluate(() => window.BirdeskWorkspace.switchView('repairs'));
      await page.evaluate(() => window.openWizard());
      await el('#wizardModal.active').waitFor();
      await page.keyboard.press('Escape');
    });

    await check('Windows opens the bundled Technician on demand and returns to the intact repair', async () => {
      const state = name => page.evaluate(state => window.chrome.webview.dispatchEvent(
        new MessageEvent('message',{data:{type:'technician-state',state}})),name);
      const actions = () => page.evaluate(() => window.technicianActions);
      assert.deepEqual(await actions(),[]);
      await click('[data-view="remote"]');
      assert.deepEqual(await actions(),[]);
      await el('#remoteHours #reportForm').waitFor();
      await page.keyboard.press('Alt+r');
      assert.deepEqual(await actions(),[{type:'technician',action:'open',language:'it'}]);
      await state('opening');
      assert.ok(await field('technicianHome').isDisabled());
      await click('#technicianCancel');
      assert.equal((await actions())[1].action,'return');
      await state('returned');
      await click('[data-view="repairs"]');
      await el('#repairsTableBody [data-action="open-remote"]').first().click();
      await field('remoteOriginLabel').waitFor();
      assert.equal((await actions()).length,2);
      const origin=await field('remoteOriginLabel').textContent();
      await field('remoteId').fill('123 456 789');
      await click('#technicianHome');
      await state('embedded');
      await state('returned');
      assert.equal(await field('remoteOriginLabel').textContent(),origin);
      assert.equal(await field('remoteId').inputValue(),'123 456 789');
      assert.deepEqual((await actions())[2],{type:'technician',action:'open',language:'it'});
      await click('#technicianHome');
      await state('other-edition');
      assert.match(await field('technicianState').textContent(),/Lite/);
      assert.ok(await field('technicianHome').isEnabled());
      if (process.env.BIRDESK_INTEGRATION_PREVIEW) {
        await state('returned');
        await page.screenshot({path:process.env.BIRDESK_INTEGRATION_PREVIEW,fullPage:true});
      }
      await click('#returnSource');
      await field('repairsView').waitFor();
    });

    await check('interface zoom fits Full HD, persists, reflows at small widths and leaves printing unscaled', async () => {
      const viewport = page.viewportSize();
      const zoom = field('optZoom');
      const scale = () => page.evaluate(() => Number(getComputedStyle(document.body).zoom));
      const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
      await page.setViewportSize({ width:1920, height:1080 });
      await click('#optionsButton');
      await tab('general');
      assert.equal(await zoom.inputValue(), '100');
      assert.ok((await field('workspaceMain').boundingBox()).width > 1800);
      const normal = (await field('sectionTitle').boundingBox()).height;
      await zoom.press('Home');
      assert.equal(await zoom.getAttribute('aria-valuetext'), '80%');
      await zoom.press('End');
      assert.equal(await field('optZoomValue').textContent(), '150%');
      assert.ok((await field('sectionTitle').boundingBox()).height > normal * 1.4);
      assert.ok(await fits());
      await page.reload();
      await zoom.waitFor();
      assert.equal(await scale(), 1.5);
      await page.setViewportSize({ width:390, height:844 });
      await field('optZoomLimit').waitFor();
      assert.ok(await fits());
      await page.setViewportSize(viewport);
      await field('optZoomLimit').waitFor({ state:'hidden' });
      assert.equal(await zoom.inputValue(), '150');
      await zoom.press('ArrowLeft');
      assert.equal(await zoom.inputValue(), '145');
      await page.emulateMedia({media:'print'});
      assert.equal(await scale(), 1);
      await page.emulateMedia({media:'screen'});
      assert.ok(Math.abs((await scale()) - 1.45) < .001);
      await click('#optZoomReset');
      assert.equal(await scale(), 1);
      assert.equal(await zoom.inputValue(), '100');
      await zoom.press('End');
      await click('[data-view="repairs"]');
      await field('repairsView').waitFor();
    });

    await check('print menu and Ctrl+P require a receipt, print styles show both copies only', async () => {
      const print = () => page.evaluate(() => window.dispatchEvent(new Event('smartassist-print-receipt')));
      await print();
      await field('toast').filter({ hasText: 'Apri una ricevuta' }).waitFor();
      assert.equal(await page.evaluate(() => window.printCount), 0);
      await el('#repairsTableBody [data-action="receipt"]').first().click();
      await el('#doubleReceiptModal.active .receipt-half').first().waitFor();
      await print();
      await page.keyboard.press('Control+p');
      assert.equal(await page.evaluate(() => window.printCount), 2);
      assert.equal(await page.evaluate(() => Number(getComputedStyle(document.body).zoom)), 1.5);
      await page.emulateMedia({ media: 'print' });
      assert.equal(await page.evaluate(() => Number(getComputedStyle(document.body).zoom)), 1);
      assert.equal(await el('#doubleReceiptContent .receipt-half:visible').count(), 2);
      for (const selector of ['#workspaceMain', '.workspace-header', '#doubleReceiptModal .modal-footer', '#doubleReceiptModal .modal-header']) {
        assert.ok(await el(selector).isHidden(), selector);
      }
      const pdf = await page.pdf({format:'A4', preferCSSPageSize:true});
      assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length, 1);
      await page.emulateMedia({ media: 'screen' });
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      await field('doubleReceiptModal').waitFor({ state: 'hidden' });
      assert.equal(await el('#doubleReceiptContent .receipt-half').count(),0);
      await page.keyboard.press('Control+p');
      assert.equal(await page.evaluate(() => window.printCount), 2);
      await click('#optionsButton');
      await click('#optZoomReset');
    });

    await check('quick A4 prints once to the explicitly selected queue, ignores stale replies and preserves filters', async () => {
      assert.equal(await field('optQuickPrint').isChecked(), false);
      await field('optQuickPrint').check();
      await field('optA4Printer').waitFor();
      assert.equal(await field('helpButton').isVisible(), false);
      await field('optA4Printer').focus();
      await page.keyboard.press('F1');
      assert.deepEqual(await page.evaluate(() => window.helpRequests), ['smartassist:help:it:printer']);
      assert.equal(await field('optA4Printer').inputValue(), '');
      await field('optA4Printer').selectOption('Lab: A4 & copie');
      await page.reload();
      await page.waitForFunction(()=>document.getElementById('optA4Printer')?.value==='Lab: A4 & copie');
      await click('[data-view="repairs"]');
      const row = el('#repairsTableBody [data-action="receipt"]').first();
      const reply = (status, stale=false) => page.evaluate(({status,stale}) => {
        const job = window.a4Jobs.at(-1);
        window.chrome.webview.dispatchEvent(new MessageEvent('message', {data:{
          type:'smartassist-a4', id:stale?'old':job.id, action:'print', status
        }}));
      }, {status,stale});
      await field('categoryFilter').selectOption('Computer');
      const initial = await field('categoryFilter').inputValue();
      await row.click();
      await page.waitForFunction(()=>window.a4Jobs.length===1);
      const [job] = await page.evaluate(()=>window.a4Jobs);
      assert.equal(job.printer, 'Lab: A4 & copie');
      assert.equal(await field('doubleReceiptModal').getAttribute('data-a4-request'),job.id);
      assert.equal(await el('#workspace:not([hidden]) #doubleReceiptModal.active #doubleReceiptContent .receipt-half').count(),2);
      assert.equal(await el('#doubleReceiptModal .modal').isVisible(),false);
      await page.keyboard.press('Control+p');
      await page.keyboard.press('Escape');
      await reply('ok',true);
      await page.emulateMedia({media:'print'});
      assert.equal(await el('#doubleReceiptContent .receipt-half:visible').count(),2);
      assert.equal(await field('a4Progress').isVisible(),false);
      const pdf=await page.pdf({format:'A4',preferCSSPageSize:true});
      assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length,1);
      await page.emulateMedia({media:'screen'});
      await field('a4Progress').waitFor();
      await reply('ok');
      await field('doubleReceiptModal').waitFor({state:'hidden'});
      assert.equal(await field('categoryFilter').inputValue(),initial);
      await field('categoryFilter').selectOption('');
      assert.equal(await el('#doubleReceiptContent .receipt-half').count(),0);
      assert.equal(await page.evaluate(()=>window.a4Jobs.length),1);
      assert.equal(await page.evaluate(()=>window.printCount),0);
      await row.click();
      await page.waitForFunction(()=>window.a4Jobs.length===2);
      await reply('error');
      await field('a4Error').filter({hasText:'Controlla la coda'}).waitFor();
      await el('#doubleReceiptModal .modal').waitFor();
      assert.equal(await page.evaluate(()=>window.printCount),0);
      assert.equal(await page.evaluate(()=>window.a4Jobs.length),2);
      await click('[data-bind-click="27"]');
      await click('#optionsButton');
      await field('optQuickPrint').uncheck();
    });

    await check('browser quick mode skips the application preview and closes the receipt after the print dialog', async () => {
      await page.evaluate(()=>{window.__smartassistA4=false;});
      await field('optQuickPrint').check();
      assert.equal(await field('a4PrinterChoice').isHidden(),true);
      await click('[data-view="repairs"]');
      await page.evaluate(()=>{window.print=()=>{
        window.printCount++;
        window.a4Direct=document.querySelector('#doubleReceiptModal.active.a4-quick .receipt-half')!==null;
        window.dispatchEvent(new Event('afterprint'));
      };});
      await el('#repairsTableBody [data-action="receipt"]').first().click();
      await page.waitForFunction(()=>window.printCount===1);
      assert.equal(await page.evaluate(()=>window.a4Direct),true);
      await field('doubleReceiptModal').waitFor({state:'hidden'});
      await click('#optionsButton');
      await field('optQuickPrint').uncheck();
      await page.evaluate(()=>{window.__smartassistA4=true;});
    });

    await check('workshop switch saves independently, restores after errors and stays in sync across reloads', async () => {
      await click('#optionsButton');
      await tab('shop');
      const toggle = field('optMultiTechnician');
      assert.ok(await toggle.isChecked());
      await field('optShopName').fill('Bozza');
      const set = async () => {
        await el('.workshop-switch').click();
        await page.waitForFunction(() => !document.getElementById('optMultiTechnician')?.disabled);
      };
      await set();
      assert.equal(multi, false);
      assert.equal(writes, 0);
      assert.equal(await field('optShopName').inputValue(), 'Bozza');
      await page.reload();
      await tab('shop');
      assert.equal(await toggle.isChecked(), false);
      rejectMode = true;
      await set();
      assert.equal(await toggle.isChecked(), false);
      assert.match(await field('optTeamStatus').textContent(), /non confermata/);
      rejectMode = false;
      await set();
      assert.equal(multi, true);
      assert.ok(await toggle.isChecked());
      await el('[data-opt-tab="shop"]').press('ArrowDown');
      await el('[data-opt-pane="checkout"]:visible').waitFor();
      await el('[data-opt-tab="checkout"]').press('Home');
      await el('[data-opt-pane="general"]:visible').waitFor();
      const size = page.viewportSize();
      for (const width of [1366, 768, 390]) {
        await page.setViewportSize({width,height:768});
        for (const name of ['general','shop','whatsapp']) {
          await tab(name);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name+' @ '+width);
          if (process.env.BIRDESK_OPTIONS_PREVIEW) {
            await page.mouse.move(1,1);
            await page.evaluate(() => scrollTo(0,0));
            await page.screenshot({path: path.join(process.env.BIRDESK_OPTIONS_PREVIEW, name+'-'+width+'.png')});
          }
        }
      }
      if (size) await page.setViewportSize(size);
      await page.evaluate(() => window.BirdeskWorkspace.switchView('repairs'));
    });

    await check('options save preferences and the Unicode shop header across reloads', async () => {
      await click('#optionsButton');
      await tab('general');
      assert.deepEqual(await el('[data-opt-tab]').evaluateAll(nodes => nodes.map(n => n.dataset.optTab)), tabs);
      await field('optLangSelect').selectOption('en');
      await el('[data-opt-tab="general"]').filter({ hasText: 'Workstation' }).waitFor();
      await field('optLangSelect').selectOption('it');
      await field('optThemeSelect').selectOption('dark');
      await field('optPageSizeSelect').selectOption('50');
      await tab('shop');
      await field('optShopName').fill('Laboratorio Città – Prova');
      await field('optShopEmail').fill('demo@example.test');
      await tab('whatsapp');
      await field('optShopSms').fill('Ciao [NOME], il dispositivo è pronto.');
      await click('#shopMessages summary');
      await field('waTpl-estimate').fill('Importo errato [DUE]');
      assert.equal(await field('waTpl-estimate').evaluate(el=>el.checkValidity()),false);
      await field('waTpl-estimate').fill('Preventivo [QUOTE] per [MODEL]');
      await field('waTemplateEvent').selectOption('followup');
      await field('waTpl-followup').fill('Promemoria per [NOME]');
      await click('#shopMessages summary');
      await tab('shop');
      await click('#saveInlineShopBtn');
      await page.waitForFunction(() => document.title.includes('Laboratorio Città'));
      assert.ok(!shop.sms_text);
      assert.deepEqual(shop.whatsapp_templates,{});
      await field('optShopName').fill('Altra bozza');
      await tab('whatsapp');
      await click('#saveShopMessagesBtn');
      await page.waitForFunction(() => !document.getElementById('saveShopMessagesBtn')?.disabled);
      assert.equal(writes, 2);
      await page.reload();
      await tab('shop');
      await field('optShopName').waitFor();
      assert.equal(await field('optShopName').inputValue(), 'Laboratorio Città – Prova');
      assert.equal(await field('optShopEmail').inputValue(), 'demo@example.test');
      await tab('whatsapp');
      assert.equal(await field('optShopSms').inputValue(), 'Ciao [NOME], il dispositivo è pronto.');
      assert.deepEqual(shop.whatsapp_templates,{estimate:'Preventivo [QUOTE] per [MODEL]',followup:'Promemoria per [NOME]'});
      assert.equal(await field('waTpl-followup').inputValue(),'Promemoria per [NOME]');
      assert.equal(await field('optThemeSelect').inputValue(), 'dark');
      assert.equal(await field('optPageSizeSelect').inputValue(), '50');
      assert.equal(await field('optLangSelect').inputValue(), 'it');
    });

    await check('shop users can be edited and created, existing login names are read-only', async () => {
      await tab('users');
      await click('[data-admin-action="edit-user"][data-id="U1"]');
      await el('#userModal.active:visible').waitFor();
      assert.ok(await field('userEditRole').isDisabled());
      assert.ok(await field('userEditStatus').isDisabled());
      await page.keyboard.press('Escape');
      await field('userModal').waitFor({ state: 'hidden' });
      await click('[data-admin-action="edit-user"][data-id="U2"]');
      await field('userNameHelp').waitFor();
      assert.equal(await field('userEditName').isEditable(), false);
      await field('userEditEmail').fill('tecnico@example.test');
      await field('userEditStatus').selectOption('0');
      await click('#userSave');
      await el('#adminUsers tr').filter({ hasText: 'tecnico@example.test' }).locator('.offline').waitFor();
      await click('[data-admin-action="new-user"]');
      await el('#userModal.active:visible').waitFor();
      assert.ok(await field('userEditName').isEditable());
      assert.ok(await field('userNameHelp').isHidden());
      await field('userEditName').fill('Tecnico sintetico');
      await click('#userGenPw');
      assert.equal(await field('userPwCounter').textContent(), '16 / 10');
      assert.ok(await field('userEditPassword').evaluate(input => input.value.length === 16));
      await click('#userTogglePw');
      assert.equal(await field('userEditPassword').getAttribute('type'), 'password');
      await click('#userSave');
      await el('#adminUsers tr').filter({ hasText: 'Tecnico sintetico' }).waitFor();
      assert.deepEqual(actions, ['edit', 'create']);
      await click('[data-admin-action="reset-user-pw"][data-id="U3"]');
      await click('#resetGenPw');
      assert.equal(await field('resetPwCounter').textContent(), '16 / 10');
      assert.ok(await page.evaluate(() => document.querySelector('#resetPwConfirm').value === document.querySelector('#resetPwInput').value));
      await click('#resetToggleConfirm');
      assert.equal(await field('resetPwConfirm').getAttribute('type'), 'text');
      await click('#resetToggleConfirm');
      assert.equal(await field('resetPwConfirm').getAttribute('type'), 'password');
      await page.keyboard.press('Escape');
    });

    await check('account shows status and links to the workshop tab', async () => {
      await tab('account');
      await field('regenerateRecovery').waitFor();
      assert.ok(await field('changePasswordForm').isVisible());
      assert.equal(await el('[data-opt-pane="account"] a[href="/smartassist/track.html"]').count(), 0);
      for (const name of ['currentPassword', 'newPassword', 'confirmPassword']) {
        await click('#' + name + 'Toggle');
        assert.equal(await field(name).getAttribute('type'), 'text');
        await click('#' + name + 'Toggle');
        assert.equal(await field(name).getAttribute('type'), 'password');
      }
      await click('#shopSettingsButton');
      await el('[data-opt-pane="shop"]:visible').waitFor();
      assert.equal(await field('optShopName').inputValue(), shop.name);
      assert.equal(await el('#shopModal.active').count(),0);
    });

    await check('archive uses a synthetic export and a confirmed restore, with mocked LAN and service commands', async () => {
      await tab('archive');
      await click('#desktopSvcDialogBtn');
      page.once('dialog', d => d.dismiss());
      await click('#desktopSvcRestartBtn');
      assert.deepEqual(await page.evaluate(() => window.serviceActions), ['dialog']);
      page.once('dialog', d => d.accept());
      await click('#desktopSvcRestartBtn');
      assert.deepEqual(await page.evaluate(() => window.serviceActions), ['dialog', 'restart']);
      page.removeAllListeners('dialog');
      await field('storeModeSelect').selectOption('network');
      await field('storePublicUrl').fill('http://store.example.test:8095');
      const modeSaved = page.waitForResponse('**/birdesk/v1/store/info');
      await click('#saveModeBtn');
      await modeSaved;
      assert.equal(mode.mode, 'network');
      assert.equal(mode.public_url, 'http://store.example.test:8095');
      await el('#storeArchivePanel h2').filter({ hasText: 'LAN' }).waitFor();
      await field('optRequireMfa').check();
      const optionsSaved = page.waitForResponse('**/birdesk/v1/store/info');
      await click('#saveStoreOptionsBtn');
      await optionsSaved;
      assert.equal(mode.require_mfa, true);
      await field('exportPassphrase').fill('synthetic archive fixture');
      const download = page.waitForEvent('download');
      await click('#exportArchiveBtn');
      const file = await download;
      assert.match(file.suggestedFilename(), /\.bsa$/);
      assert.equal(exports, 1);
      await file.delete();
      await field('importArchiveFile').setInputFiles({ name: 'demo.bsa', mimeType: 'application/octet-stream', buffer: archive });
      await field('importPassphrase').fill('synthetic archive fixture');
      page.once('dialog', dialog => dialog.dismiss());
      await click('#importArchiveBtn');
      assert.equal(imports, 0);
      page.once('dialog', dialog => dialog.accept());
      await click('#importArchiveBtn');
      await field('toast').filter({ hasText: 'Archivio importato' }).waitFor();
      assert.equal(imports, 1);
    });

    await check('activity log handles data, an empty list, a retry, and the managed event format', async () => {
      await tab('audit');
      const cells = el('#auditEventsList tbody td');
      await cells.first().waitFor();
      const localTime = await cells.first().textContent();
      assert.match(localTime, /05\/12\/(20)?26/);
      assert.deepEqual((await cells.allTextContents()).slice(1), ['Demo', 'user.updated', 'Tecnico demo']);
      logState = 'empty';
      await click('#refreshAuditBtn');
      await field('auditEventsList').filter({ hasText: 'Nessuna attività' }).waitFor();
      logState = 'error';
      await click('#refreshAuditBtn');
      await el('#auditEventsList .form-error').waitFor();
      logState = 'items';
      await click('#refreshAuditBtn');
      await cells.first().waitFor();
      managed = true;
      await open();
      await tab('audit', true);
      await cells.first().waitFor();
      const columns = await cells.allTextContents();
      assert.equal(columns[0], localTime);
      assert.deepEqual(columns.slice(1), ['Demo', 'shop.updated', 'Demo LAN']);
    });

    await check('technician options show only personal preferences and the account panel', async () => {
      managed = false;
      admin = false;
      await open();
      await click('#securityButton');
      await click('#accountSecurity');
      await el('[data-opt-pane="account"]:visible').waitFor();
      assert.deepEqual(await el('[data-opt-tab]').evaluateAll(nodes => nodes.map(n => n.dataset.optTab)), ['general', 'whatsapp', 'account']);
      await tab('general');
      assert.ok(await field('inlineShopForm').isHidden());
      assert.equal(await field('optMultiTechnician').count(),0);
      assert.deepEqual(await page.evaluate(() => window.optionKeys), ['general', 'whatsapp', 'account']);
      await tab('whatsapp');
      assert.equal(await field('optShopSms').count(),0);
      assert.equal(await field('waKey').isVisible(),true);
      await page.evaluate(() => window.BirdeskWorkspace.openOptionsTab('shop'));
      await el('[data-opt-pane="general"]:visible').waitFor();
      await tab('account');
      assert.ok(await field('shopSettingsButton').isHidden());
      await page.goto(base + '/smartassist/?legacy#security');
      await el('[data-opt-pane="general"]:visible').waitFor();
      assert.deepEqual(await page.evaluate(() => window.optionKeys), ['general', 'account']);
      assert.deepEqual(errors, []);
    });
  } finally {
    await isolated.close();
  }
};
