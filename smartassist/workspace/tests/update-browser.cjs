// Isolated WebView simulation. Never open a native installer or fetch a package.
'use strict';
const assert = require('node:assert/strict');

module.exports = async function updateBrowser({context, base, check}) {
  const demo = await context.browser().newContext({locale:'it-IT', viewport:{width:1366,height:840}});
  const page = await demo.newPage();
  page.setDefaultTimeout(6000);
  const el = selector => page.locator(selector);
  const panel = el('#desktopUpdate'), action = el('#desktopUpdateAction'), later = el('#desktopUpdateLater');
  const send = (state, extra={}) => page.evaluate(args => window.emitUpdate(...args),[state,extra]);
  const commands = () => page.evaluate(() => window.updateCommands);
  const canInstall = () => page.evaluate(() => window.BirdeskWorkspace.canInstallUpdate());
  const errors = [];
  let signedIn = true, sessions = [], queries = 0, pauseSessionCheck;
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*',async route=>{
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    if (url.origin !== base || req.method() !== 'GET') { errors.push('Unexpected request'); return route.abort(); }
    if (path === '/birdesk/v1/auth/me') return route.fulfill(signedIn ? {json:{
      user:{id:'T1',name:'Tecnico demo',is_admin:true},csrf_token:'synthetic',
      capabilities:{store_mode:'standalone',vps_auth_required:false}
    }} : {status:401,json:{}});
    if (path === '/smartassist/api/meta') return route.fulfill({json:{shop:{name:'Demo'},states:[],suggestions:{}}});
    if (path === '/smartassist/api/stats') return route.fulfill({json:{alerts:{}}});
    if (path === '/smartassist/api/repairs') return route.fulfill({json:[]});
    if (path === '/birdesk/v2/sessions') {
      queries++;
      assert.equal(url.search,'?state=active');
      if (pauseSessionCheck) await pauseSessionCheck;
      return route.fulfill({json:sessions});
    }
    if (path.startsWith('/birdesk/')) return route.fulfill({json:{}});
    return route.fallback();
  });
  await page.addInitScript(()=>{
    window.__BIRDESK_DESKTOP_APP__ = location.search !== '?browser';
    window.__SMARTASSIST_UPDATES__ = location.search !== '?legacy';
    window.updateCommands = [];
    const bridge = new EventTarget();
    bridge.postMessage = message => {
      if (String(message).startsWith('smartassist:update:')) window.updateCommands.push(message);
      if (message === '{"type":"creds-get"}') window.BirdeskAuth.__applySavedCredentials(null);
    };
    window.chrome ??= {};
    Object.defineProperty(window.chrome,'webview',{value:bridge});
    window.emitUpdate = (state,extra) => bridge.dispatchEvent(new MessageEvent('message',{data:{
      type:'smartassist-update',current:'2.0.0-rc.21',version:'2.0.0-rc.22',state,...extra
    }}));
  });
  try {
    await check('desktop updates are silent on startup, can be deferred and require a supported host',async()=>{
      for (const mode of ['?browser','?legacy']) {
        await page.goto(base+'/smartassist/'+mode+'#security');
        await el('#optShopName').waitFor({state:'attached'});
        assert.equal(await el('#optMultiTechnician').count(),0);
        await send('available',{manual:true});
        assert.deepEqual(await commands(),[]);
        assert.equal(await panel.isVisible(),false);
        assert.equal(await el('#checkDesktopUpdate').count(),0);
      }
      await page.goto(base+'/smartassist/#repairs');
      await page.waitForFunction(()=>document.getElementById('userName').textContent==='Tecnico demo');
      assert.deepEqual(await commands(),['smartassist:update:status']);
      for (const state of ['checking','current','error']) {
        await send(state);
        assert.equal(await panel.isVisible(),false);
      }
      await send('ready',{version:'<invalid>'});
      assert.equal(await panel.isVisible(),false);
      await el('#nameFilter').focus();
      await send('available');
      assert.match(await el('#desktopUpdateTitle').innerText(),/2\.0\.0-rc\.22 disponibile/);
      assert.equal(await page.evaluate(()=>document.activeElement.id),'nameFilter');
      await later.click();
      await send('available');
      assert.equal(await panel.isVisible(),false);
      assert.equal((await commands()).at(-1),'smartassist:update:later');
    });
    await check('update checks, verification errors, progress and ready state are separate from installation',async()=>{
      await el('#optionsButton').click();
      await el('#checkDesktopUpdate').click();
      assert.equal((await commands()).at(-1),'smartassist:update:check');
      await send('checking',{manual:true});
      assert.equal(await el('#desktopUpdateProgress').isVisible(),true);
      await send('current',{manual:true});
      assert.match(await el('#desktopUpdateTitle').innerText(),/aggiornato/);
      await send('checking',{manual:false});
      await send('error',{reason:'network',manual:false});
      assert.equal(await panel.isVisible(),false);
      await send('error',{reason:'signature',manual:true});
      assert.match(await el('#desktopUpdateHint').innerText(),/bloccata/);
      assert.equal(await action.innerText(),'Riprova');
      await action.click();
      await send('available',{url:'ignored',path:'ignored'});
      await action.click();
      await send('downloading',{percent:43});
      assert.equal(await el('#desktopUpdateProgress').getAttribute('value'),'43');
      assert.equal(await action.isVisible(),false);
      await send('ready');
      assert.equal(await action.innerText(),'Installa aggiornamento');
      assert.deepEqual((await commands()).slice(-2),['smartassist:update:check','smartassist:update:download']);
      assert.equal(await canInstall(),true);
    });
    await check('open tickets, unsaved settings and active or unverified sessions prevent the update handoff',async()=>{
      await page.evaluate(()=>window.BirdeskWorkspace.openModal('wizardModal'));
      assert.equal(await canInstall(),false);
      await action.evaluate(button=>button.click());
      await page.evaluate(()=>window.BirdeskWorkspace.closeModal('wizardModal'));
      await el('[data-opt-tab="shop"]').click();
      const shop = el('#optShopName'), saved = await shop.inputValue();
      await shop.fill('Bozza');
      await action.click();
      assert.equal(await canInstall(),false);
      assert.match(await el('#desktopUpdateHint').innerText(),/Opzioni/);
      assert.equal(await shop.inputValue(),'Bozza');
      assert.equal(queries,0);
      await shop.fill(saved);
      sessions = [{state:'active',verification:'native'}];
      await action.click();
      await el('#desktopUpdateHint').filter({hasText:'sessioni remote'}).waitFor();
      sessions = {};
      await action.click();
      await el('#desktopUpdateHint').filter({hasText:'Impossibile verificare'}).waitFor();
      assert.equal((await commands()).includes('smartassist:update:install'),false);
      sessions = {items:[]};
      let resume;
      pauseSessionCheck = new Promise(resolve=>{ resume=resolve; });
      await action.click();
      await el('#desktopUpdateHint').filter({hasText:'Controllo sessioni'}).waitFor();
      await page.evaluate(()=>window.BirdeskWorkspace.openModal('wizardModal'));
      resume();
      await el('#desktopUpdateHint').filter({hasText:'finestre aperte'}).waitFor();
      assert.equal((await commands()).includes('smartassist:update:install'),false);
      await page.evaluate(()=>window.BirdeskWorkspace.closeModal('wizardModal'));
      await action.click();
      await page.waitForFunction(()=>window.updateCommands.at(-1)==='smartassist:update:install');
      await send('installing');
      assert.equal(await canInstall(),true);
      await shop.fill('Modifiche durante la conferma');
      assert.equal(await canInstall(),false);
      await shop.fill(saved);
      await send('ready',{reason:'cancelled'});
      assert.match(await el('#desktopUpdateHint').innerText(),/annullata/);
      assert.equal((await commands()).filter(s=>s==='smartassist:update:install').length,1);
      await page.evaluate(()=>window.BirdeskI18n.set('en'));
      assert.equal(await action.innerText(),'Install update');
      await page.setViewportSize({width:420,height:720});
      assert.equal(await panel.evaluate(n=>n.scrollWidth<=n.clientWidth),true);
    });
    await check('manual update on login protects credentials and does not start a session',async()=>{
      signedIn = false;
      await page.goto(base+'/smartassist/');
      await el('#username').waitFor();
      await send('ready');
      assert.equal(await panel.isVisible(),false);
      await send('ready',{manual:true});
      assert.equal(await panel.isVisible(),true);
      assert.equal(await canInstall(),true);
      await el('#username').fill('Tecnico');
      await action.click();
      assert.equal(await canInstall(),false);
      assert.deepEqual(await commands(),['smartassist:update:status']);
      assert.deepEqual(errors,[]);
    });
  } finally { await demo.close(); }
};
