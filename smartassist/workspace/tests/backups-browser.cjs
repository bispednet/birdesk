// Synthetic backup status and binary fixtures. Never send requests to Google.
'use strict';
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
module.exports = async function backupBrowser({context, base, check}) {
  const isolated = await context.browser().newContext({locale:'it-IT',viewport:{width:1366,height:840}});
  const page = await isolated.newPage();
  page.setDefaultTimeout(6000);
  const el = selector => page.locator(selector);
  const click = selector => el(selector).click();
  const refresh = () => page.evaluate(() => BirdeskBackups.refresh());
  const open = () => page.goto(base+'/smartassist/');
  const idle = () => page.waitForFunction(() => !document.querySelector('#backupControls')?.disabled);
  const errors = [], actions = [];
  const stamp = 1797177600;
  let admin = true, managed = false, mfa = false, reads = 0, invalidUrl = false;
  const state = {enabled:true, interval_days:7, local_at:stamp, external_at:0, days_without_external:9,
    overdue:true, error:null, busy:false, drive_email:null, google_configured:false, oauth:'none',
    pending_email:null, local_admin:true, external_kind:null, key_saved:false,
    usb_supported:true, usb_paired:false, usb_present:false, usb_pending:false, usb_options:[{id:'disk-a',label:'E:'}]};
  const bsa = Buffer.from('BIRDESK_BSA_V1\0\0synthetic backup');
  const hash = createHash('sha256').update(bsa).digest('hex');
  const shot = async name => {
    if (!process.env.SMARTASSIST_PREVIEWS) return;
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({path:path.join(process.env.SMARTASSIST_PREVIEWS, name+'.png')});
  };
  page.on('pageerror', err => errors.push(err.message));
  await page.addInitScript(() => {
    window.openedDrive = 0;
    document.addEventListener('click', event => {
      if (event.target.id === 'backupOAuthLink') { event.preventDefault(); window.openedDrive++; }
    }, true);
  });
  await isolated.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== base) { errors.push('Unexpected outbound request'); return route.abort(); }
    const send = (json, status=200) => route.fulfill({status, json});
    if (url.pathname === '/birdesk/v1/auth/me') {
      return send({user:{id:'A1',name:'Demo',is_admin:admin},csrf_token:'test-only',
        capabilities:{store_mode:'standalone',vps_auth_required:managed,mfa_enrollment_required:mfa},mfa_enrollment_required:mfa});
    }
    if (url.pathname === '/birdesk/v1/mfa/status') return send({enabled:!mfa});
    if (url.pathname !== '/birdesk/v1/store/backups') return route.continue();
    if (req.method() === 'GET') { reads++; return send(state); }
    assert.equal(req.method(), 'POST');
    assert.equal(req.headers()['x-csrf-token'],'test-only');
    const data = req.postDataJSON();
    actions.push(data.action);
    switch (data.action) {
      case 'run': state.busy=true; break;
      case 'settings':
        assert.equal(data.interval_days,1); assert.equal(data.enabled,true);
        state.interval_days = data.interval_days; break;
      case 'key': assert.equal(data.password,'test-password'); return send({key:'fixture-test-key'});
      case 'key_saved': state.key_saved=true; break;
      case 'usb_pair':
        assert.deepEqual(data,{action:'usb_pair',id:'disk-a',password:'test-password'});
        Object.assign(state,{usb_paired:true,usb_pending:true,usb_present:false});
        break;
      case 'usb_unpair':
        assert.deepEqual(data,{action:'usb_unpair',password:'test-password'});
        Object.assign(state,{usb_paired:false,usb_pending:false,usb_present:false});
        break;
      case 'copy': return route.fulfill({body:bsa,contentType:'application/octet-stream'});
      case 'verify':
        assert.deepEqual(Object.keys(data).sort(),['action','external_confirmed','sha256']);
        assert.equal(data.external_confirmed,true);
        if(data.sha256 !== hash) return send({error:'backup_mismatch'},400);
        Object.assign(state,{overdue:false,external_kind:'manual',external_at:stamp}); break;
      case 'connect':
        assert.equal(data.password,'test-password');
        assert.equal(state.google_configured,true);
        assert.equal(data.client,undefined);
        Object.assign(state,{google_configured:true,oauth:'pending'});
        return send({url:invalidUrl?'https://accounts.google.com.example.invalid/o/oauth2/v2/auth?client_id=synthetic':'https://accounts.google.com/o/oauth2/v2/auth?state='+'x'.repeat(650)});
      case 'cancel': state.oauth='none'; break;
      case 'confirm':
        assert.equal(state.oauth,'ready');
        Object.assign(state,{drive_email:state.pending_email,oauth:'none',pending_email:null}); break;
      case 'disconnect': assert.equal(data.password,'test-password'); state.drive_email=null; break;
      default: errors.push('Unexpected backup action'); return send({},400);
    }
    return send({ok:true});
  });
  try {
    await check('overdue backup notice routes to Archive, preserves form drafts and follows service status', async () => {
      await open();
      await el('#backupOpen').waitFor();
      assert.match(await el('#backupNoticeText').textContent(), /9 giorni/);
      await click('#backupOpen');
      await el('#backupRun').waitFor();
      assert.equal(await el('#backupPeriod').inputValue(), '7');
      await shot('backup-panel');
      await el('#backupPeriod').selectOption('1');
      await refresh();
      assert.equal(await el('#backupPeriod').inputValue(),'1');
      await click('#backupSave'); await idle();
      assert.equal(state.interval_days,1);
      await click('#backupRun'); await idle();
      assert.equal(await el('#backupRun').isDisabled(),true);
      state.busy = false;
      await page.waitForFunction(() => !document.getElementById('backupRun').disabled);
      assert.equal(await el('#backupNotice').isVisible(),false);
    });
    await check('recovery key is downloaded only on reauthentication and needs a separate acknowledgement', async () => {
      await click('#backupUsb > summary');
      assert.equal(await el('#backupDrive').isVisible(),false);
      assert.equal(await el('#backupPair').isVisible(),false);
      assert.equal(await el('#backupVerify').isVisible(),false);
      await click('#backupKey summary');
      await el('#backupKeyPassword').fill('test-password');
      await refresh();
      assert.equal(await el('#backupKeyPassword').inputValue(),'test-password');
      const [download] = await Promise.all([page.waitForEvent('download'), click('#backupKeyForm button[type=submit]')]);
      assert.equal(fs.readFileSync(await download.path(),'utf8'),'fixture-test-key');
      assert.equal(state.key_saved,false);
      assert.equal(await el('#backupKeyPassword').inputValue(),'');
      assert.equal(await page.evaluate(()=>[document.body.innerText,JSON.stringify(localStorage),JSON.stringify(sessionStorage)].join('').includes('fixture-test-key')),false);
      await click('#backupKeySaved'); await idle();
      assert.equal(state.key_saved,true);
      assert.equal(await el('#backupDrive').isVisible(),false);
      assert.equal(await el('#backupPair').isVisible(),true);
    });
    await check('USB pairing requires confirmation, keeps the selected drive, reacts to removal and waits for verification', async () => {
      assert.equal(await el('#backupDevice').inputValue(),'');
      await el('#backupDevice').selectOption('disk-a');
      await el('#backupPairPassword').fill('test-password');
      state.usb_options.unshift({id:'disk-b',label:'F:'});
      await refresh();
      assert.equal(await el('#backupDevice').inputValue(),'disk-a');
      assert.equal(await el('#backupPairPassword').inputValue(),'test-password');
      state.usb_options.pop();
      await refresh();
      assert.equal(await el('#backupDevice').inputValue(),'');
      assert.equal(await el('#backupPairPassword').inputValue(),'');
      state.usb_options.push({id:'disk-a',label:'E:'});
      await refresh(); await el('#backupDevice').selectOption('disk-a');
      await shot('backup-usb');
      await el('#backupPairPassword').fill('test-password');
      page.once('dialog',d=>d.dismiss());
      await click('#backupPair button[type=submit]');
      assert.ok(!actions.includes('usb_pair'));
      page.once('dialog',d=>{assert.match(d.message(),/E:/);return d.accept();});
      await click('#backupPair button[type=submit]'); await idle();
      assert.equal(state.usb_paired,true);
      assert.equal(state.external_at,0);
      assert.match(await el('#backupUsbStatus').textContent(),/attesa/);
      await click('[data-view="repairs"]');
      assert.match(await el('#backupNoticeText').textContent(), /unità USB/);
      await click('#backupOpen');
      await click('#backupUsb > summary');
      Object.assign(state,{usb_present:true,usb_pending:false,error:'usb'});
      await refresh();
      await page.waitForFunction(()=>document.querySelector('#backupWarning').textContent.includes('USB non riuscita'));
      assert.match(await el('#backupWarning').textContent(),/USB non riuscita/);
      Object.assign(state,{error:null,overdue:false,external_kind:'usb',external_at:stamp});
      await refresh();
      assert.match(await el('#backupExternalLabel').textContent(),/USB/);
      await click('#backupUnpairOptions summary');
      await el('#backupUnpairPassword').fill('test-password');
      page.once('dialog',d=>d.accept());
      await click('#backupUnpair button[type=submit]'); await idle();
      assert.equal(state.usb_paired,false);
      assert.equal(state.external_at,stamp);
      Object.assign(state,{usb_supported:false,overdue:true,external_at:0,external_kind:null});
      await refresh();
      assert.equal(await el('#backupUsbAuto').isVisible(),false);
    });
    await check('USB download alone never counts as backup, only user-confirmed SHA-256 verification counts', async () => {
      const [download] = await Promise.all([page.waitForEvent('download'),click('#backupCopy')]);
      assert.deepEqual(fs.readFileSync(await download.path()), bsa);
      assert.ok(state.overdue);
      const verify = '#backupVerify button';
      const choose = buffer => el('#backupArchive').setInputFiles({name:'fixture.bsa',mimeType:'application/octet-stream',buffer});
      await choose(Buffer.concat([bsa,Buffer.from('bad')]));
      await click(verify); assert.ok(!actions.includes('verify'));
      await el('#backupExternalConfirm').check(); await click(verify); await idle();
      assert.equal(state.external_at,0);
      assert.match(await el('#backupFeedback').textContent(), /non confermata/);
      await choose(bsa); assert.equal(await el('#backupExternalConfirm').isChecked(),false);
      await el('#backupExternalConfirm').check(); await click(verify); await idle();
      assert.equal(state.external_at,stamp);
      await click('[data-view="repairs"]');
      assert.equal(await el('#backupNotice').isVisible(),false);
    });
    await check('Google consent rejects a lookalike origin and needs explicit confirmation of the chosen account', async () => {
      await page.evaluate(()=>BirdeskWorkspace.openOptionsTab('archive'));
      assert.equal(await el('#backupDrive').isVisible(),false);
      state.google_configured=true;
      await refresh();
      await click('#backupDrive summary');
      const connect = async () => {
        await el('#backupConnectPassword').fill('test-password');
        await click('#backupConnect button[type=submit]'); await idle();
      };
      invalidUrl=true;
      assert.equal(await el('#backupClient').count(),0);
      await connect();
      assert.equal(await page.evaluate(()=>window.openedDrive),0);
      assert.equal(await el('#backupOAuthLink').getAttribute('href'),null);
      await click('#backupCancel'); await idle();
      invalidUrl=false;
      await connect();
      assert.equal(await page.evaluate(()=>window.openedDrive),1);
      assert.equal(await el('#backupOAuthLink').getAttribute('target'),'_blank');
      assert.equal(await el('#backupOAuthLink').isVisible(),true);
      assert.equal(await el('#backupConfirm').isVisible(),false);
      const selected='demo@example.invalid';
      Object.assign(state,{oauth:'ready',pending_email:selected});
      await el('#backupConfirm').waitFor();
      assert.ok((await el('#backupDriveInfo').textContent()).includes(selected));
      assert.ok(!actions.includes('confirm'));
      await click('#backupConfirm'); await idle();
      assert.equal(state.drive_email,selected);
      await el('#backupDisconnectPassword').fill('test-password');
      await click('#backupDisconnect button[type=submit]'); await idle();
      assert.equal(state.drive_email,null);
    });
    await check('LAN admin, mobile layout, language and access limits on protected and managed accounts', async () => {
      Object.assign(state,{local_admin:false,error:'usb',usb_supported:true,google_configured:false});
      await refresh();
      assert.equal(await el('#backupKey').isVisible(),false);
      assert.equal(await el('#backupDrive').isVisible(),false);
      await page.evaluate(()=>BirdeskI18n.set('en',true));
      await el('#backupPanel').getByText('Automatic backup',{exact:true}).waitFor();
      assert.match(await el('#backupWarning').textContent(), /USB backup failed/);
      await page.setViewportSize({width:390,height:844});
      await click('#backupUsb > summary');
      assert.equal(await el('#backupUsbAuto').isVisible(),false);
      await shot('backup-mobile');
      assert.ok(await el('#backupPanel').evaluate(node=>node.scrollWidth<=node.clientWidth+1));
      await page.setViewportSize({width:1366,height:840});
      const before = reads;
      for(const identity of ['operator','managed','mfa']){
        admin=identity !== 'operator';managed=identity==='managed';mfa=identity==='mfa';
        await open();
        await el(mfa?'#enrollMfa':'#repairsTableBody tr:first-child').first().waitFor();
        await page.evaluate(()=>BirdeskWorkspace.openOptionsTab('archive'));
        assert.equal(await el('#backupPanel').count(),0);
        assert.equal(await el('#backupNotice').isVisible(),false);
      }
      assert.equal(reads,before);
      assert.deepEqual(errors,[]);
    });
  } finally { await isolated.close(); }
};
