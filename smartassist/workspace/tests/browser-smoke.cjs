/* Browser regression suite against synthetic HTTP fixtures.
 * It verifies UI behaviour, not the Rust API or Windows remote transport.
 * Run: npm run test:browser (set BIRDESK_CHROMIUM_EXECUTABLE for a system binary).
 */
'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const repo = path.resolve(__dirname, '../../..');
const requests = [], checks = [], pageErrors = [];
let session = '', repairCreates = 0, passwordChanges = 0, supportAttempts = 0;
const supportKeys = [];
const token = 'BTR-browser-fixture-token-00000001';
const ticket = n => ({id:'T'+n,number:n,name:'Fixture customer',email:'fixture@example.test',subject:'Fixture request '+n,description:'Synthetic support request for browser verification.',status:'new',priority:'normal',created_at:'2026-12-05T10:00:00Z',comments:[]});
const repair = n => ({id:'R'+n,number:n,year:2026,customer_id:'C1',customer_name:'Fixture customer',customer_type:'Privato',mobile:'00000000',phone:'',email:'fixture@example.test',city:'Fixture',device_category:'Computer',brand:'Fixture',model:'Fixture PC',defect:'Synthetic defect',pin_present:true,pin:'TEST-PIN-ONLY',created_at:'2026-12-05 10:00:00',updated_at:'2026-12-05T10:00:00.000Z',state_id:100,state_name:'Aperta',state_color:'#123456',tracking_code:token,quote_amount:100,total_amount:100,advance_amount:10});
const remoteRequests = [];
const account = () => ({user:{id:'U1',name:session==='lan'?'Tecnico demo':session,is_admin:true},csrf_token:'TEST-CSRF-ONLY',mfa_enrollment_required:session==='mfa',capabilities:{vps_auth_required:session==='managed',store_mode:session==='managed'?undefined:session==='lan'?'network':'standalone',mfa_enrollment_required:session==='mfa'}});
const json = (res, value, status=200, headers={}) => {res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store',...headers});res.end(JSON.stringify(value));};
const mime = {'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const server = http.createServer(async(req,res)=>{
 try {
  const url = new URL(req.url,'http://127.0.0.1'); const p=url.pathname;
  let raw='';for await(const chunk of req)raw+=chunk;
  const body=raw?JSON.parse(raw):{};
  requests.push({path:p,method:req.method,query:url.search,body});
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'self'; form-action 'self'; object-src 'none'; frame-ancestors 'none'");
  res.setHeader('Referrer-Policy','no-referrer');
  if(p==='/birdesk/v1/auth/me')return json(res,session?account():{error:'unauthorized'},session?200:401);
  if(p==='/birdesk/v1/auth/login'){session=body.username;return json(res,account());}
  if(p==='/birdesk/v1/auth/logout'){session='';return json(res,{ok:true});}
  if(p==='/birdesk/v1/auth/password'){passwordChanges++;session='';return json(res,{ok:true,reauthenticate:true});}
  if(p==='/birdesk/v1/mfa/status')return json(res,{enabled:session!=='mfa',required_for_remote:true,recovery_codes_remaining:8});
  if(p==='/birdesk/v1/mfa/enroll/start')return json(res,{secret:'JBSWY3DPEHPK3PXP',expires_in:600});
  if(p==='/birdesk/v1/mfa/enroll/confirm'||p==='/birdesk/v1/mfa/recovery/regenerate')return json(res,{enabled:true,recovery_codes:Array.from({length:8},(_,i)=>'TEST-RECOVERY-'+i)});
  if(p==='/smartassist/api/meta')return json(res,{shop:{name:session==='lan'?'BISPED · Demo':'Fixture shop',address:'Synthetic test address'},states:[{id:100,name:'Aperta'},{id:600,name:'Pronto'}],suggestions:{}});
  if(p==='/smartassist/api/stats')return json(res,{open_repairs:125,waiting_parts:1,ready_to_pickup:2,month_revenue:100});
  if(p==='/smartassist/api/repairs'&&req.method==='POST'){repairCreates++;await new Promise(r=>setTimeout(r,150));return json(res,{id:'R999'});}
  if(p==='/smartassist/api/repairs'){
   const offset=Number(url.searchParams.get('offset'))||0,limit=Number(url.searchParams.get('limit'))||25;
   const items=Array.from({length:Math.min(limit,125-offset)},(_,i)=>{const r=repair(i+offset+1);if(session==='lan')r.customer_name='Officina Demo';delete r.pin;return r;});
   return json(res,items,200,{'X-Total-Count':'125'});
  }
  if(/^\/smartassist\/api\/repairs\/R\d+$/.test(p))return json(res,repair(Number(p.split('/').at(-1).slice(1))));
  if(p==='/smartassist/api/customers/check')return json(res,{exists:false});
  if(p==='/smartassist/api/customers')return json(res,[{id:'C1',name:'Fixture customer',mobile:'00000000',total_repairs:2}]);
  if(p==='/smartassist/api/track')return json(res,{number:1,year:2026,created_at:'2026-12-05',model:'Fixture tracked PC',state_id:600,state_name:'Pronto',due_amount:90,advance_amount:10});
  if(p==='/birdesk/v2/sessions'&&req.method==='POST'){
   if(body.device_id==='987654321')return json(res,{error:'unknown_device'},404);
   const item={id:'S1',state:'requested',technician_id:'U1',actual_seconds:0,...body};
   remoteRequests.push(item);return json(res,item);
  }
  if(p==='/birdesk/v2/sessions')return json(res,{items:remoteRequests,total:remoteRequests.length});
  if(p==='/birdesk/v2/devices')return json(res,{items:[],total:0});
  if(p==='/birdesk/v2/reports')return json(res,{summary:{sessions:0,actual_seconds:0},entries:[],by_customer:[],by_technician:[]});
  if(p==='/birdesk/v1/tickets'){
   const offset=Number(url.searchParams.get('offset'))||0,limit=Number(url.searchParams.get('limit'))||50;
   return json(res,{items:Array.from({length:Math.min(limit,123-offset)},(_,i)=>ticket(offset+i+1)),total:123,limit,offset,has_more:offset+limit<123,open_count:session==='lan'?3:123});
  }
  if(/^\/birdesk\/v1\/tickets\/T\d+$/.test(p))return json(res,ticket(Number(p.split('/').at(-1).slice(1))));
  if(p==='/birdesk/v1/users')return json(res,{items:[{id:'U1',name:'Fixture technician',is_admin:true,status:1}]});
  if(p==='/birdesk/v1/store/info')return json(res,{mode:'standalone',http_bind:'127.0.0.1:8095',public_url:'http://127.0.0.1:8095',stats:{customers:1,repairs:125,users:1}});
  if(p==='/birdesk/v1/config')return json(res,{company:'Fixture shop',support_email:'fixture@example.test',features:{}});
  if(p.startsWith('/birdesk/v1/releases'))return json(res,{items:[]});
  if(p==='/birdesk/v1/support-request'){
   supportAttempts++;supportKeys.push(req.headers['idempotency-key']);
   return json(res,{number:'TEST-1',tracking_token:token});
  }
  if(p==='/birdesk/v1/track')return json(res,ticket(1));
  if(p==='/birdesk/v1/track/comments')return json(res,{ok:true});
  if(p.startsWith('/birdesk/')||p.startsWith('/smartassist/api/'))return json(res,{error:'fixture_route_missing'},404);
  let file;
  if(p.startsWith('/smartassist/assets/')){
   file=path.join(repo,'smartassist/workspace/assets',p.slice('/smartassist/assets/'.length));
   if(!fs.existsSync(file))file=path.join(repo,'branding',p.slice('/smartassist/assets/'.length));
  }else if(p.startsWith('/smartassist/'))file=path.join(repo,'smartassist/workspace',p==='/smartassist/'?'index.html':p.slice('/smartassist/'.length));
  else if(p.startsWith('/brand/')){
   file=path.join(repo,'smartassist/portal/dist',p);if(!fs.existsSync(file))file=path.join(repo,'branding',p.slice('/brand/'.length));
  }else{
   file=path.join(repo,'smartassist/portal/dist',p);
   if(!path.extname(p))file=path.join(repo,'smartassist/portal/dist/index.html');
  }
  file=path.resolve(file);if(!file.startsWith(repo+path.sep)||!fs.existsSync(file)||fs.statSync(file).isDirectory()){res.writeHead(404);res.end();return;}
  res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});fs.createReadStream(file).pipe(res);
 }catch(error){json(res,{error:String(error)},500);}
});
const check=async(name,fn)=>{await fn();checks.push(name);console.log('PASS '+name);};
(async()=>{
 let browser;
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 try {
  const args=process.env.BIRDESK_CHROMIUM_ARGS?JSON.parse(process.env.BIRDESK_CHROMIUM_ARGS):[];
  browser=await chromium.launch({headless:true,executablePath:process.env.BIRDESK_CHROMIUM_EXECUTABLE||undefined,args});
  const context=await browser.newContext({viewport:{width:1440,height:1000},locale:'it-IT'});
  // Intercept the custom scheme before navigation. Never open a native viewer in tests.
  await context.addInitScript(()=>{
   window.viewerLinks=[];
   document.addEventListener('click',event=>{
    const link=event.target.closest('a[href^="birdesk:"]');
    if(link){event.preventDefault();window.viewerLinks.push(link.href);}
   },true);
   document.addEventListener('submit',event=>{
    if(event.target.id==='loginForm'&&document.getElementById('username')?.value==='Fixture technician'){
      window.chrome.webview=new EventTarget();
      window.chrome.webview.postMessage=()=>{};
    }
   },true);
  });
  const page=await context.newPage();page.on('pageerror',error=>pageErrors.push(error.message));
  page.on('dialog',dialog=>dialog.accept());
  const login=async name=>{await page.goto(base+'/smartassist/');await page.locator('#username').fill(name);await page.locator('#password').fill('Browser fixture password');await page.locator('#loginSubmit').click();await page.locator('#workspace').waitFor({state:'visible'});};
  await check('login, repairs pagination and masked PIN',async()=>{
   await login('Fixture technician');await page.locator('#repairsTableBody tr').first().waitFor();
   await page.waitForFunction(()=>document.querySelectorAll('#repairsTableBody tr').length===25);
   assert.ok(!(await page.locator('#repairsTableBody').innerHTML()).includes('TEST-PIN-ONLY'));
   await page.locator('#repairsNextTop').click();await page.waitForFunction(()=>document.querySelector('#repairsTableBody').textContent.includes('#26/'));
   await page.locator('[data-action="edit"][data-id="R26"]').first().click();await page.locator('#editModal.active').waitFor();
   assert.equal(await page.locator('#edPin').getAttribute('type'),'password');assert.equal(await page.locator('#edPin').inputValue(),'TEST-PIN-ONLY');await page.keyboard.press('Escape');
  });
  await check('shop launch from an intervention, Windows feedback, safe paste and exact return',async()=>{
   const before=requests.length;
   await page.locator('#repairsTableBody [data-action="open-remote"][data-repair-id="R26"]').click();
   await page.locator('#remoteOriginLabel').waitFor();
   assert.match(await page.locator('#remoteOriginLabel').textContent(),/Fixture customer · #26\/2026/);
   assert.equal(await page.locator('#sessionCards').count(),0);
   assert.equal(await page.evaluate(()=>document.activeElement.id),'remoteId');
   await page.locator('#remoteId').evaluate(input=>{
    const clip=new DataTransfer();
    clip.setData('text/plain','birdesk · ID: 123 456 789\r\nPassword: synthetic-ignored');
    input.dispatchEvent(new ClipboardEvent('paste',{cancelable:true,bubbles:true,clipboardData:clip}));
   });
   assert.equal(await page.locator('#remoteId').inputValue(),'123456789');
   await page.locator('#connectSubmit').click();
   assert.deepEqual(await page.evaluate(()=>window.viewerLinks),['birdesk://connection/new/123456789']);
   await page.evaluate(()=>window.chrome.webview.dispatchEvent(new MessageEvent('message',{data:{type:'birdesk-launch-result',accepted:false}})));
   assert.match(await page.locator('#launchStatus').textContent(),/Windows non ha aperto/);
   await page.locator('#connectSubmit').click();
   await page.evaluate(()=>window.chrome.webview.dispatchEvent(new MessageEvent('message',{data:{type:'birdesk-launch-result',accepted:true}})));
   assert.match(await page.locator('#launchStatus').textContent(),/Windows ha ricevuto/);
   assert.ok(!(await page.locator('#remoteView').textContent()).includes('synthetic-ignored'));
   assert.ok(!JSON.stringify(requests.slice(before)).includes('synthetic-ignored'));
   assert.equal(requests.slice(before).filter(r=>r.path==='/birdesk/v2/sessions'||r.path==='/birdesk/v2/devices').length,0);
   if(process.env.BIRDESK_REMOTE_PREVIEW)await page.screenshot({path:process.env.BIRDESK_REMOTE_PREVIEW});
   await page.setViewportSize({width:390,height:844});
   assert.ok(await page.locator('#remoteView').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
   await page.setViewportSize({width:1440,height:1000});
   await page.locator('#returnSource').click();
   await page.waitForFunction(()=>document.activeElement?.dataset.repairId==='R26');
   await page.locator('[data-view="customers"]').click();
   await page.locator('#customersTableBody [data-action="open-remote"]').first().click();
   assert.equal(await page.locator('#remoteId').inputValue(),'');
   assert.equal(await page.locator('#remoteOriginLabel').textContent(),'Fixture customer');
   await page.locator('#returnSource').click();
   await page.waitForFunction(()=>document.activeElement?.dataset.customerId==='C1');
   await page.locator('[data-view="repairs"]').click();
  });
  await check('network shops can open a different PC, keep the draft in dark mode and avoid synthetic timers',async()=>{
   const prior=session;session='lan';
   const lan=await context.newPage();lan.on('pageerror',e=>pageErrors.push(e.message));
   const before=requests.length;
   try {
    await lan.setViewportSize({width:1280,height:760});
    await lan.goto(base+'/smartassist/');
    await lan.locator('#repairsTableBody [data-action="open-remote"][data-repair-id="R12"]').click();
    assert.match(await lan.locator('#serverStatus').textContent(),/LAN/);
    await lan.locator('#remoteId').fill('123 456 789');
    await lan.mouse.move(1,1);
    const settleLayout=()=>lan.evaluate(async()=>{
     await document.fonts.ready;
     await Promise.allSettled(document.getAnimations().filter(a=>a instanceof CSSTransition).map(a=>a.finished));
    });
    await settleLayout();
    if(process.env.BIRDESK_LAN_PREVIEW)await lan.screenshot({path:process.env.BIRDESK_LAN_PREVIEW});
    await lan.evaluate(()=>BirdeskTheme.set('dark'));
    await lan.locator('#remoteId').press('Enter');
    await lan.locator('#launchStatus').waitFor();
    assert.match(await lan.locator('#launchStatus').textContent(),/Prosegui in Technician/);
    await settleLayout();
    if(process.env.BIRDESK_DARK_PREVIEW)await lan.screenshot({path:process.env.BIRDESK_DARK_PREVIEW});
    await lan.locator('#resetLaunch').click();
    assert.ok(await lan.locator('#remoteOrigin').isHidden());
    await lan.locator('#remoteId').fill('987654321');
    await lan.evaluate(()=>BirdeskI18n.set('en',true));
    assert.equal(await lan.locator('#remoteId').inputValue(),'987654321');
    await lan.locator('#connectSubmit').click();
    assert.match(await lan.locator('#launchStatus').textContent(),/Continue in Technician/);
    assert.deepEqual(await lan.evaluate(()=>window.viewerLinks),['birdesk://connection/new/123456789','birdesk://connection/new/987654321']);
    assert.ok(!requests.slice(before).some(r=>['/birdesk/v2/sessions','/birdesk/v2/devices'].includes(r.path)));
    await lan.evaluate(()=>{BirdeskI18n.set('it',true);BirdeskTheme.set('light');});
   }finally{session=prior;await lan.close();}
  });
  await check('managed session requires registration, keeps the repair and reopens without another POST',async()=>{
   const prior=session;session='managed';
   const managed=await context.newPage();managed.on('pageerror',e=>pageErrors.push(e.message));
   try{
    await managed.goto(base+'/smartassist/');
    await managed.locator('#repairsTableBody [data-action="open-remote"][data-repair-id="R1"]').click();
    await managed.locator('#remoteId').fill('123 456 789');
    const before=requests.length;
    await managed.locator('#connectSubmit').click();
    await managed.locator('[data-action="session-reopen"]').first().waitFor();
    await managed.locator('[data-action="session-reopen"]').first().click();
    await managed.waitForFunction(()=>window.viewerLinks.length===2);
    const posts=requests.slice(before).filter(r=>r.path==='/birdesk/v2/sessions'&&r.method==='POST');
    assert.equal(posts.length,1);
    assert.deepEqual(posts[0].body,{device_id:'123456789',customer_id:'C1',repair_id:'R1',note:''});
    assert.ok(requests.slice(before).some(r=>r.path==='/birdesk/v1/mfa/status'));
    assert.equal(await managed.locator('.session-time strong').first().textContent(),'00:00:00');
    await managed.locator('#resetLaunch').click();
    await managed.locator('#remoteId').fill('987654321');
    await managed.locator('#connectSubmit').click();
    await managed.waitForFunction(()=>document.querySelector('#toast').classList.contains('error'));
    assert.equal(await managed.evaluate(()=>window.viewerLinks.length),2);
   }finally{session=prior;await managed.close();}
  });
  await check('duplicate intake submits create exactly one ticket and preserve drafts on language changes',async()=>{
   await page.locator('[data-bind-click="0"]').click();await page.locator('#wzName').fill('Browser fixture');await page.locator('#wzMobile').fill('00000000');await page.locator('#wzModel').fill('Fixture PC');await page.locator('#wzDefect').fill('Synthetic failure');
   await page.evaluate(()=>BirdeskI18n.set('en',true));assert.equal(await page.locator('#wzName').inputValue(),'Browser fixture');
   await page.evaluate(()=>{const form=document.querySelector('#wizardForm');form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});
   await page.locator('#doubleReceiptModal.active').waitFor();assert.equal(repairCreates,1);await page.keyboard.press('Escape');
  });
  await check('inbox pages, server search and recovery-code regeneration',async()=>{
   await page.locator('[data-view="tickets"]').click();await page.waitForFunction(()=>document.querySelectorAll('#ticketRows tr').length===50);
   await page.locator('#ticketsNext').click();await page.waitForFunction(()=>document.querySelector('#ticketPageInfo').textContent.startsWith('51'));
   await page.locator('#ticketSearch').fill('Fixture');await page.waitForFunction(()=>document.querySelector('#ticketPageInfo').textContent.startsWith('1–'));
   assert.ok(requests.some(r=>r.path==='/birdesk/v1/tickets'&&r.query.includes('q=Fixture')&&r.query.includes('offset=0')));
   await page.locator('#securityButton').click();await page.locator('[data-opt-tab="account"]').click();
   await page.locator('#regenerateRecovery').waitFor();await page.locator('#disableMfaCode').fill('123456');await page.locator('#regenerateRecovery').click();await page.locator('#recoveryDone').waitFor();
   assert.equal(await page.locator('.recovery-codes code').count(),8);await page.locator('#recoveryDone').click();await page.waitForFunction(()=>!document.body.textContent.includes('TEST-RECOVERY-'));
  });
  await check('password change validates confirmation, signs out and purges private forms',async()=>{
   await page.locator('#currentPassword').fill('Old fixture password');await page.locator('#newPassword').fill('New fixture password');await page.locator('#confirmPassword').fill('Different fixture password');await page.locator('#changePasswordForm button[type="submit"]').click();assert.equal(passwordChanges,0);
   await page.locator('#confirmPassword').fill('New fixture password');await page.locator('#changePasswordForm button[type="submit"]').click();await page.locator('#username').waitFor();assert.equal(passwordChanges,1);assert.equal(await page.locator('#edPin').inputValue(),'');
   assert.equal(await page.evaluate(()=>currentRepair),null);
  });
  await check('offline logout hides records immediately and retry completes server sign-out',async()=>{
   await login('Fixture technician');await page.locator('#repairsTableBody tr').first().waitFor();
   let dropLogout=true;await page.route('**/birdesk/v1/auth/logout',async route=>{if(dropLogout){dropLogout=false;await route.abort('failed');}else await route.continue();});
   await page.locator('#logoutButton').click();await page.locator('#logoutRetry').waitFor();
   assert.ok(await page.locator('#workspace').isHidden());assert.ok(await page.locator('#loginForm').isHidden());
   await page.locator('#logoutRetry').click();await page.locator('#username').waitFor({state:'visible'});assert.equal(session,'');
   await page.unroute('**/birdesk/v1/auth/logout');
  });
  await check('mandatory MFA exposes only enrollment and avoids business API calls',async()=>{
   const before=requests.length;await login('mfa');await page.locator('#enrollMfa').waitFor();
   assert.ok(await page.locator('[data-view="repairs"]').isDisabled());assert.equal(requests.slice(before).filter(r=>r.path.startsWith('/smartassist/api/')||r.path.startsWith('/birdesk/v2/')).length,0);
   await page.locator('#enrollMfa').click();await page.locator('#confirmMfaCode').fill('123456');await page.locator('#confirmMfaForm button').click();await page.locator('#mfaDone').waitFor();assert.equal(await page.locator('.recovery-codes code').count(),8);await page.locator('#mfaDone').click();session='';
  });
  await check('repair tracking uses POST, prevents duplicate lookups, and supports clearing private details',async()=>{
   await page.goto(base+'/smartassist/track.html');await page.locator('#trackInput').fill('TRK-FIXTURE');await page.locator('#trackPhone').fill('00000000');await page.locator('#trackLookup').click();await page.locator('#trackResult').waitFor({state:'visible'});
   const lookup=requests.filter(r=>r.path==='/smartassist/api/track').at(-1);assert.equal(lookup.method,'POST');assert.equal(lookup.query,'');assert.equal(lookup.body.phone,'00000000');
   await page.locator('#clearTracking').click();assert.equal(await page.locator('#resModel').textContent(),'');assert.equal(await page.locator('#trackInput').inputValue(),'');
  });
  await check('support retries after an ambiguous response reuse the idempotency key and track without URL credentials',async()=>{
   let dropResponse=true;await page.route('**/birdesk/v1/support-request',async route=>{if(dropResponse){dropResponse=false;await route.fetch();await route.abort('failed');}else await route.continue();});
   await page.goto(base+'/support?lang=en');await page.locator('[name="name"]').fill('Fixture customer');await page.locator('[name="email"]').fill('fixture@example.test');await page.locator('[name="subject"]').fill('Fixture issue');await page.locator('textarea[name="description"]').fill('Synthetic browser verification request.');await page.locator('[name="consent"]').check();
   await page.evaluate(()=>{const form=document.querySelector('[name="name"]').form;form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});
   await page.locator('.error-state').waitFor();assert.equal(supportAttempts,1);await page.locator('.form-actions button').click();await page.locator('.tracking-secret code').waitFor();assert.equal(supportAttempts,2);assert.equal(supportKeys[0],supportKeys[1]);assert.match(supportKeys[0],/^[a-f0-9-]{36}$/i);
   await page.getByRole('button',{name:'Follow request',exact:true}).click();await page.locator('.tracking-ticket').waitFor();assert.ok(!page.url().includes(token));assert.ok(requests.some(r=>r.path==='/birdesk/v1/track'&&r.method==='POST'&&r.body.token===token));
   await page.getByRole('button',{name:'Leave conversation',exact:true}).click();assert.equal(await page.locator('.tracking-form input').inputValue(),'');
  });
  await check('public pages fit a phone viewport and no runtime exceptions occurred',async()=>{
   await page.setViewportSize({width:390,height:844});for(const route of ['/','/download','/support','/track','/privacy']){await page.goto(base+route+'?lang=en');await page.locator('main').waitFor();assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),route);}
   assert.deepEqual(pageErrors,[]);
  });
  const report={kind:'synthetic-ui-contract-fixtures',browser:await browser.version(),passed:checks.length,checks,page_errors:pageErrors,backend_end_to_end:false,native_remote_transport:false};
  if(process.env.BIRDESK_BROWSER_REPORT)fs.writeFileSync(process.env.BIRDESK_BROWSER_REPORT,JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report,null,2));
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);console.error(JSON.stringify({supportAttempts,pageErrors,lastRequests:requests.slice(-8).map(r=>({method:r.method,path:r.path}))}));process.exitCode=1;});
