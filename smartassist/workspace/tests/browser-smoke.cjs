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
const {brands} = require('../../core/schema/suggestions.json');
const repo = path.resolve(__dirname, '../../..');
const requests = [], checks = [], pageErrors = [];
let session = '', repairCreates = 0, passwordChanges = 0, supportAttempts = 0;
const supportKeys = [];
const token = 'BTR-browser-fixture-token-00000001';
const ticket = n => ({id:'T'+n,number:n,name:'Fixture customer',email:'fixture@example.test',subject:'Fixture request '+n,description:'Synthetic support request for browser verification.',status:'new',priority:'normal',created_at:'2026-12-05T10:00:00Z',comments:[]});
const repair = n => ({id:'R'+n,number:n,year:2026,customer_id:'C1',has_remote:true,customer_name:'Fixture customer',customer_type:'Privato',mobile:'00000000',phone:'',email:'fixture@example.test',city:'Fixture',device_category:'Computer',brand:'Fixture',model:'Fixture PC',defect:'Synthetic defect',pin_present:true,pin:'TEST-PIN-ONLY',created_at:'2026-12-05 10:00:00',updated_at:'2026-12-05T10:00:00.000Z',state_id:100,state_name:'Aperta',state_color:'#123456',tracking_code:token,quote_amount:100,total_amount:100,advance_amount:10});
const remoteRequests = [];
const account = () => ({user:{id:'U1',name:session==='lan'?'Tecnico demo':session,is_admin:true},csrf_token:'TEST-CSRF-ONLY',mfa_enrollment_required:session==='mfa',capabilities:{vps_auth_required:session==='managed',store_mode:session==='managed'?undefined:session==='lan'?'network':'standalone',mfa_enrollment_required:session==='mfa'}});
const json = (res, value, status=200, headers={}) => {res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store',...headers});res.end(JSON.stringify(value));};
const mime = {'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
// Isolate mutable demo records from the original smoke scenarios.
function menuFixtures() {
 const customers=[
  {id:'C1',name:'Officina Alfa',customer_type:'Azienda',mobile:'00000000',phone:'00000001',email:'qa@example.test',city:'Città QA',vat_no:'00000000000',total_repairs:2,has_remote:true},
  {id:'C2',name:'Beta Demo',customer_type:'Privato',mobile:'00000000',total_repairs:0}
 ];
 const repairs=Array.from({length:125},(_,i)=>({...repair(i+1),customer_name:customers[0].name,customer_type:customers[0].customer_type}));
 const listRepair=({pin,...row})=>({...row,date:row.created_at});
 const tickets=[ticket(1),{...ticket(2),status:'closed'}];
 const billing={id:'S9',state:'closed',verification:'native',actual_seconds:1800,billing_status:'draft',billable_minutes:30,hourly_rate_cents:5000,customer_id:'C1',customer_name:customers[0].name,technician_name:'Tecnico QA',device_id:'QA-9000',started_at:'2026-12-05T10:00:00Z',ended_at:'2026-12-05T10:30:00Z'};
 const match=(s,q)=>String(s).toLowerCase().includes(q.toLowerCase());
 return (req,res,url,body)=>{
  const p=url.pathname, q=url.searchParams.get('q')||'', method=req.method;
  const send=(data,headers)=>{json(res,data,200,headers);return true;};
  if(p==='/smartassist/api/meta')return send({shop:{name:'Laboratorio demo'},states:[{id:100,name:'Aperta'},{id:600,name:'Pronto'}],suggestions:{brands,defects:{Tablet:['Schermo']},accessories:{Tablet:['Custodia']},backup_options:['Foto']}});
  if(p==='/smartassist/api/repairs'&&method==='GET'){
   const offset=Number(url.searchParams.get('offset'))||0,limit=Number(url.searchParams.get('limit'))||25;
   const rows=repairs.filter(r=>match(r.model,q)&&match(r.customer_name,url.searchParams.get('name')||'')&&match(r.mobile,url.searchParams.get('phone')||''));
   return send(rows.slice(offset,offset+limit).map(listRepair),{'X-Total-Count':String(rows.length)});
  }
  const row=repairs.find(r=>p==='/smartassist/api/repairs/'+r.id);
  if(row){
   if(method==='PUT')Object.assign(row,body);
   if(method==='DELETE')repairs.splice(repairs.indexOf(row),1);
   return send(row);
  }
  if(p==='/smartassist/api/customers/check'){
   const customer=customers.find(c=>c.mobile===url.searchParams.get('mobile'));
   return send({exists:!!customer,customer,history:repairs.filter(r=>r.customer_id===customer?.id).slice(0,2).map(listRepair)});
  }
  if(p==='/smartassist/api/customers'){
   if(method==='POST'){
    const created={...body,id:'C'+(customers.length+1),total_repairs:0};
    customers.push(created);return send(created);
   }
   const offset=Number(url.searchParams.get('offset'))||0,limit=Number(url.searchParams.get('limit'))||25;
   const more=Array.from({length:124},(_,i)=>({id:'P'+i,name:'Test '+i,mobile:'00000000',customer_type:'Privato',city:'Bologna',total_repairs:0,has_remote:false,duplicate_group:i<2?'D001':null}));
   const group=url.searchParams.get('duplicate_group'),linked=url.searchParams.get('has_remote');
   const rows=customers.concat(more).filter(c=>match(c.name,q)&&match(c.city||'',url.searchParams.get('city')||'')&&
     (linked===null||String(!!c.has_remote)===linked)&&(!group||(group==='*'?!!c.duplicate_group:c.duplicate_group===group)));
   return send(rows.slice(offset,offset+limit),{'X-Total-Count':String(rows.length)});
  }
  const customer=customers.find(c=>p==='/smartassist/api/customers/'+c.id);
  if(customer){if(method==='PUT')Object.assign(customer,body);return send(customer);}
  if(p==='/smartassist/api/customers/C1/repairs')return send(repairs.slice(0,2).map(listRepair));
  if(p==='/smartassist/api/customers/C2/repairs')return send([]);
  if(p==='/birdesk/v2/customers/C3/external/danea'&&method==='PUT')return send({ok:true});
  if(p==='/birdesk/v1/tickets'){
   const status=url.searchParams.get('status');
   const open=t=>!['closed','resolved'].includes(t.status);
   const items=tickets.filter(t=>(!status||open(t)===(status==='open'))&&match(t.subject,q));
   return send({items,total:items.length,open_count:tickets.filter(open).length,has_more:false});
  }
  if(p==='/birdesk/v1/tickets/T1/comments'&&method==='POST'){
   tickets[0].comments.push({...body,author:'QA',created_at:'2026-12-05T11:00:00Z'});
   return send({ok:true});
  }
  const selected=tickets.find(t=>p==='/birdesk/v1/tickets/'+t.id);
  if(selected){if(method==='PATCH')selected.status=body.status;return send(selected);}
  if(p==='/birdesk/v2/reports'){
   const visible=!url.searchParams.get('customer_id')||url.searchParams.get('customer_id')===billing.customer_id;
   const confirmed=visible&&billing.billing_status==='confirmed';
   const summary={sessions:visible?1:0,actual_seconds:visible?1800:0,technician_clock_seconds:visible?1800:0,confirmed_sessions:confirmed?1:0,billable_minutes:confirmed?billing.billable_minutes:0,billable_amount_cents:confirmed?Math.round(billing.billable_minutes*billing.hourly_rate_cents/60):0};
   return send({summary,entries:visible?[billing]:[],by_customer:visible?[{...summary,name:billing.customer_name}]:[],by_technician:visible?[{...summary,name:billing.technician_name}]:[]});
  }
  if(p==='/birdesk/v2/sessions/S9/billing'&&method==='PUT')return send(Object.assign(billing,body,{billing_note:body.note}));
  if(p==='/birdesk/v2/sessions/S9/billing/confirm'&&method==='POST')return send(Object.assign(billing,{billing_status:'confirmed'}));
  if(p==='/birdesk/v2/sessions/S9/customer'&&method==='PUT')return send(Object.assign(billing,body,{customer_name:customers.find(c=>c.id===body.customer_id)?.name}));
  if(p==='/birdesk/v2/billing/exports/danea'&&method==='POST'){
   billing.export_id='E1';return send({id:'E1',document_count:1,session_count:1});
  }
  if(p==='/birdesk/v2/reports/export.csv'||p==='/birdesk/v2/billing/exports/E1/xml'){
   const csv=p.endsWith('.csv');
   res.writeHead(200,{'Content-Type':csv?'text/csv':'application/xml','Content-Disposition':'attachment'});
   res.end(csv?'id,minutes\nS9,45\n':'<Demo id="E1"/>');return true;
  }
  return false;
 };
}
const menuRoute=menuFixtures();
const server = http.createServer(async(req,res)=>{
 try {
  const url = new URL(req.url,'http://127.0.0.1'); const p=url.pathname;
  let raw='';for await(const chunk of req)raw+=chunk;
  const body=raw?JSON.parse(raw):{};
  requests.push({path:p,method:req.method,query:url.search,body});
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'self'; form-action 'self'; object-src 'none'; frame-ancestors 'none'");
  res.setHeader('Referrer-Policy','no-referrer');
  if(p==='/birdesk/v1/store/backups'&&req.method==='GET')return json(res,{enabled:true,interval_days:7,local_at:0,external_at:0,days_without_external:0,overdue:false,error:null,busy:false,drive_email:null,google_configured:false,oauth:'none',pending_email:null,local_admin:true,external_kind:null,key_saved:false});
  if(p==='/birdesk/v2/reports/lab'){
   const period=url.searchParams.get('period');
   const compare=url.searchParams.get('compare');
   if(compare){
    const current=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome'}).format(new Date()).slice(0,4);
    const partial=period===current||compare===current;
    const series=year=>{
     const metrics=(n,cents)=>({opened:n*2,delivered:n,value_cents:cents,average_cents:n?Math.round(cents/n):null,measured:n,stay_seconds:n*5400});
     const counts=year==='2024'?[9,11,8,12,17,9,7,5,14,18,16,13]:[7,10,9,5,6,8,6,4,11,13,12,9];
     const euros=year==='2024'?[125,133,98,149,123,136,157,101,169,157,189,159]:[100,112,109,91,97,103,127,83,114,142,134,126];
     const timeline=Array.from({length:12},(_,i)=>{
      const n=(partial&&i>5)||year==='2021'?0:counts[i];
      const amount=year==='2022'?0:euros[i]*100;
      return metrics(n,n*amount);
     });
     const summary=timeline.reduce((a,b)=>metrics(a.delivered+b.delivered,a.value_cents+b.value_cents),metrics(0,0));
     return {period:year,through:year+(partial?'-06-03':'-12-31'),timeline,summary,by_category:{}};
    };
    return json(res,{...series(period),excluded_history:107,comparison:series(compare)});
   }
   const slots=period.length===4?12:period.length===10?24:new Date(Date.UTC(+period.slice(0,4),+period.slice(5,7),0)).getUTCDate();
   const event=n=>period==='2024-03-02'?{opened:n,delivered:0,value_cents:0,measured:0,stay_seconds:0}:
    {opened:n*2,delivered:n,value_cents:n*12500,measured:n,stay_seconds:n*5400};
   const timeline=Array.from({length:slots},(_,i)=>event(period==='2024-03-01'?0:((i*13)%7)));
   const total=timeline.reduce((sum,row)=>sum+(period==='2024-03-02'?row.opened:row.delivered),0);
   return json(res,{period,excluded_history:107,summary:event(total),timeline,by_category:total?{'Tablet <QA>':event(8),Computer:event(total-8)}:{}});
  }
  if(session==='menu-checks'&&menuRoute(req,res,url,body))return;
  if(/^\/birdesk\/v2\/customers\/[A-Za-z0-9]+\/devices$/.test(p)){
   const customer_id=p.split('/')[4];
   return json(res,customer_id==='C1' ? ['123456789','111111111'].map(id=>({id,customer_id,revision:1})) : []);
  }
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
  if(p==='/smartassist/api/customers')return json(res,[{id:'C1',name:'Fixture customer',mobile:'00000000',total_repairs:2,has_remote:true}],200,{'X-Total-Count':'1'});
  if(p==='/smartassist/api/track')return json(res,{number:1,year:2026,created_at:'2026-12-05',model:'Fixture tracked PC',state_id:600,state_name:'Pronto',due_amount:90,advance_amount:10});
  if(p==='/birdesk/v2/sessions'&&req.method==='POST'){
   if(body.device_id==='987654321')return json(res,{error:'unknown_device'},404);
   const item={id:'S1',state:'requested',technician_id:'U1',actual_seconds:0,...body};
   remoteRequests.push(item);return json(res,item);
  }
  if(p==='/birdesk/v2/sessions')return json(res,{items:remoteRequests,total:remoteRequests.length});
  if(p==='/birdesk/v2/devices'){
   const items=session==='managed' ? [
    {id:'123456789',alias:'Banco A',customer_id:'C1',customer_name:'Fixture customer'},
    {id:'222222222',alias:'Banco B',customer_id:'C2',customer_name:'Fixture B'}
   ] : [];
   return json(res,{items,total:items.length});
  }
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
  if(p==='/smartassist/api/identity' && req.method==='GET')return json(res,{name:''});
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
      window.chrome ??= {};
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
   assert.equal(await page.locator('#sessionCards .session-card').count(),0);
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
   assert.ok(requests.slice(before).some(r=>r.path==='/birdesk/v2/sessions'&&r.method==='GET'));
   assert.equal(requests.slice(before).filter(r=>(r.path==='/birdesk/v2/sessions'&&r.method!=='GET')||r.path==='/birdesk/v2/devices'||r.path==='/birdesk/v1/local-time/pair').length,0);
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
    assert.ok(!requests.slice(before).some(r=>(r.path==='/birdesk/v2/sessions'&&r.method!=='GET')||['/birdesk/v2/devices','/birdesk/v1/local-time/pair'].includes(r.path)));
    await lan.evaluate(()=>{BirdeskI18n.set('it',true);BirdeskTheme.set('light');});
   }finally{session=prior;await lan.close();}
  });
  await check('local pairing, two verified clocks, interrupted session, logout and no LAN pairing',async()=>{
   // Intercept the whole desktop origin. Never contact an installed service or open Technician.
   const desktop=await browser.newPage({locale:'it-IT',serviceWorkers:'block'});
   desktop.setDefaultTimeout(7500);
   desktop.on('pageerror',e=>pageErrors.push(e.message));
   const ui=selector=>desktop.locator(selector);
   const origin='http://127.0.0.1:8095',target=origin+'/smartassist/#remote';
   let pairs=0,mode='standalone',closed=false,validCsrf=true;
   const item=(n,seconds,ended=false)=>({
    id:'S'+n,device_id:'1234567'+n,customer_id:'C'+n,customer_name:'Customer '+n,
    technician_id:'T',technician_name:'Demo',verification:'native',actual_seconds:seconds,
    started_at:'2026-12-10T12:00:00Z',state:ended?'closed':'active',billing_status:'pending',
    ended_at:ended?'2026-12-10T12:01:00Z':null,close_reason:ended?'heartbeat_timeout':''
   });
   try {
    await desktop.addInitScript(()=>{
     // First launch without any preloaded flags. Wait for the real host
     // capability reply before attempting the first operator pairing.
     window.chrome ??= {};
     window.chrome.webview=new EventTarget();
     window.pairCount=0;window.clearCount=0;
     window.chrome.webview.postMessage=message=>{
      if(message==='smartassist:capabilities'){
       setTimeout(()=>window.chrome.webview.dispatchEvent(new MessageEvent('message',{
        data:'smartassist:desktop+technician'
       })),30);
      }
      else if(message==='local-time:clear')window.clearCount++;
      else if(message.startsWith('local-time:')){
       window.pairCount++;
       if(message==='local-time:'+'a'.repeat(64)){
        const data=window.pairCount===1?'local-time:error':'local-time:ok';
        window.chrome.webview.dispatchEvent(new MessageEvent('message',{data}));
       }
      }
     };
    });
    await desktop.route('**/*',async route=>{
     const req=route.request(),url=new URL(req.url()),p=url.pathname;
     if(url.origin!==origin)return route.abort();
     const send=json=>route.fulfill({json});
     if(p==='/birdesk/v1/auth/me'||p==='/birdesk/v1/auth/login')return send({
      user:{id:'T',name:'Demo',is_admin:true},csrf_token:'TEST-CSRF-ONLY',
      capabilities:{vps_auth_required:false,store_mode:mode}
     });
     if(p==='/birdesk/v1/auth/logout')return send({});
     if(p==='/birdesk/v1/local-time/pair'){
      pairs++;
      validCsrf=validCsrf&&req.method()==='POST'&&req.headers()['x-csrf-token']==='TEST-CSRF-ONLY';
      return send({token:pairs===3?'invalid':'a'.repeat(64)});
     }
     const entries=closed?[item(1,60,true),item(2,60)]:[item(1,10),item(2,20)];
     if(p==='/birdesk/v2/sessions')return send({items:entries});
     if(p==='/birdesk/v2/reports')return send({summary:{
      sessions:2,actual_seconds:closed?120:30,technician_clock_seconds:closed?60:20
     },entries});
     if(p==='/smartassist/api/meta')return send({shop:{name:'Demo'},states:[],suggestions:{}});
     if(p==='/smartassist/')return route.fulfill({path:path.join(__dirname,'../index.html')});
     if(/^\/smartassist\/[a-z-]+\.(js|css)$/.test(p))return route.fulfill({path:path.join(__dirname,'..',path.basename(p))});
     return route.fulfill({status:404});
    });
    await desktop.goto(target);
    await ui('#localTimeStatus[data-state=error]').waitFor();
    await ui('#technicianHome').waitFor();
    await ui('#localTimeRetry').click();
    await ui('#localTimeStatus[data-state=ok]').waitFor();
    assert.equal(pairs,2);assert.ok(validCsrf);
    const timers=ui('#sessionCards .session-time strong');
    await timers.nth(1).waitFor();
    assert.deepEqual(await timers.allTextContents(),['00:00:10','00:00:20']);
    await ui('[data-summary=sessions]').waitFor();
    assert.equal(await ui('[data-summary=sessions]').textContent(),'00:00:30');
    assert.equal(await ui('[data-summary=technicians]').textContent(),'00:00:20');
    assert.ok(await desktop.evaluate(()=>![document.documentElement.outerHTML,location.href,
      JSON.stringify(localStorage),JSON.stringify(sessionStorage)].some(x=>x.includes('a'.repeat(64)))));
    closed=true;
    await desktop.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await desktop.waitForFunction(()=>document.querySelector('[data-summary=sessions]').textContent==='00:02:00');
    assert.deepEqual(await timers.allTextContents(),['00:01:00']);
    assert.match(await ui('#reportContent').textContent(),/Interrotta, ultima conferma/);
    await ui('#logoutButton').click();
    await ui('#username').waitFor();
    assert.equal(await desktop.evaluate(()=>window.clearCount),1);
    await ui('#username').fill('Demo');await ui('#password').fill('Synthetic fixture');
    await ui('#loginSubmit').click();
    await ui('#localTimeStatus[data-state=error]').waitFor();
    assert.equal(pairs,3);assert.equal(await desktop.evaluate(()=>window.pairCount),2);
    mode='network';
    await desktop.reload();
    await ui('#localTimeStatus[data-state=idle]').waitFor();
    assert.equal(pairs,3);assert.ok(validCsrf);
   }finally{await desktop.close();}
  });
  await check('managed directory preserves the matching repair and asks before changing customer',async()=>{
   const prior=session;session='managed';
   const directory=await context.newPage();directory.on('pageerror',e=>pageErrors.push(e.message));
   try{
    await directory.goto(base+'/smartassist/');
    await directory.locator('#repairsTableBody [data-action="open-remote"][data-repair-id="R1"]').click();
    const use=id=>directory.locator('[data-action="device-connect"][data-id="'+id+'"]').click();
    const note=directory.locator('#connectionNote'),id=directory.locator('#remoteId'),origin=directory.locator('#remoteOrigin');
    await note.fill('Test del banco');
    await use('123456789');
    assert.equal(await id.inputValue(),'123456789');
    assert.equal(await note.inputValue(),'Test del banco');
    assert.ok(await origin.isVisible());
    directory.once('dialog',d=>d.dismiss());
    await use('222222222');
    assert.equal(await id.inputValue(),'123456789');
    assert.ok(await origin.isVisible());
    directory.once('dialog',d=>d.accept());
    await use('222222222');
    assert.equal(await id.inputValue(),'222222222');
    assert.equal(await note.inputValue(),'');
    assert.ok(await origin.isHidden());
    assert.deepEqual(await directory.evaluate(()=>window.viewerLinks),[]);
   }finally{session=prior;await directory.close();}
  });
  await check('managed session requires registration, keeps the repair and reopens without another POST',async()=>{
   const prior=session;session='managed';
   const managed=await context.newPage();managed.on('pageerror',e=>pageErrors.push(e.message));
   try{
    await managed.goto(base+'/smartassist/');
    await managed.locator('#repairsTableBody [data-action="open-remote"][data-repair-id="R1"]').click();
    await managed.locator('[data-action="device-connect"][data-id="123456789"]').click();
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
  // This page uses synthetic responses throughout. Never launch a printer, WhatsApp or a real portal.
  const priorSession=session;session='menu-checks';
  const menus=await context.newPage();
  menus.setDefaultTimeout(7500);
  menus.on('pageerror',error=>pageErrors.push(error.message));
  menus.on('dialog',dialog=>dialog.type()==='confirm'?dialog.accept():dialog.dismiss());
  await menus.addInitScript(()=>{
   window.printCount=0;window.print=()=>window.printCount++;
   window.open=()=>{throw new Error('Unexpected external launch in menu checks');};
  });
  const ui=selector=>menus.locator(selector);
  const recent=(path,method='GET')=>requests.findLast(r=>r.path===path&&r.method===method);
  const query=path=>Object.fromEntries(new URLSearchParams(recent(path).query));
  const repairsApi='/smartassist/api/repairs',customersApi='/smartassist/api/customers';
  const reportApi='/birdesk/v2/reports',ticketsApi='/birdesk/v1/tickets';
  const onResponse=async(path,act,method='GET',match=()=>true)=>{
   const [res]=await Promise.all([menus.waitForResponse(resp=>{
    const url=new URL(resp.url());
    return resp.request().method()===method&&url.pathname===path&&match(url.searchParams);
   }),act()]);
   assert.equal(res.status(),200,path);await res.finished();
  };
  const nav=name=>ui('[data-view="'+name+'"]').click();
  const close=async id=>{await menus.keyboard.press('Escape');await ui('#'+id).waitFor({state:'hidden'});};
  try{
   await menus.goto(base+'/smartassist/');
   await check('repairs menu changes page sizes, searches by fields and resets an empty result',async()=>{
    await ui('tr[data-repair-id="R25"]').waitFor();
    assert.deepEqual(await ui('#categoryFilter option').evaluateAll(options=>options.map(o=>o.value)),
      ['','Computer','PC fisso','Notebook','Smartphone','Tablet','Console','Altro']);
    for(const size of [50,100]){
     await ui('#pageSizeSelect').selectOption(String(size));
     await ui('tr[data-repair-id="R'+size+'"]').waitFor();
     assert.equal(await ui('#repairsTableBody tr').count(),size);
    }
    await ui('#repairsNextBottom').click();await ui('tr[data-repair-id="R125"]').waitFor();
    assert.ok(await ui('#repairsNextTop').isDisabled());
    await ui('#repairsPrevTop').click();await ui('tr[data-repair-id="R1"]').waitFor();
    await ui('#nameFilter').fill('Alfa');await ui('#phoneFilter').fill('0000');
    await ui('#searchInput').fill('Fixture');await ui('#categoryFilter').selectOption('Computer');
    await ui('#stateFilter').selectOption('100');await ui('#dateFromFilter').fill('2026-12-01');
    await onResponse(repairsApi,()=>ui('#dateToFilter').fill('2026-12-12'),'GET',q=>q.get('to')==='2026-12-12');
    assert.deepEqual(query(repairsApi),{q:'Fixture',name:'Alfa',phone:'0000',category:'Computer',state:'100',from:'2026-12-01',to:'2026-12-12',limit:'100',offset:'0'});
    await ui('#searchInput').fill('Missing device');
    await ui('#repairsTableBody td[colspan="9"]').waitFor();
    await ui('[data-bind-click="2"]').click();await ui('tr[data-repair-id="R25"]').waitFor();
    assert.deepEqual(query(repairsApi),{limit:'25',offset:'0'});
   });
   await check('repair history and receipt use the selected customer, WhatsApp opens only a preview',async()=>{
    await ui('#repairsTableBody [data-action="history"]').first().press('Enter');
    await ui('#custHistoryModal.active').waitFor();
    assert.equal(await ui('#custHistoryContent tbody tr').count(),2);
    await ui('[data-action="history-receipt"][data-id="R2"]').click();
    await ui('#doubleReceiptModal.active').waitFor();
    assert.match(await ui('#doubleReceiptContent').textContent(),/2\/2026/);
    assert.equal(await ui('.receipt-lab .doc-unlock-value').textContent(),'TEST-PIN-ONLY');
    assert.doesNotMatch(await ui('.receipt-customer').textContent(),/TEST-PIN-ONLY/);
    await ui('[data-bind-click="28"]').click();assert.equal(await menus.evaluate(()=>window.printCount),1);
    await close('doubleReceiptModal');
    await ui('[data-action="receipt"][data-id="R1"]').click();await ui('#doubleReceiptModal.active').waitFor();
    assert.equal(await ui('.receipt-lab .doc-unlock-value').textContent(),'TEST-PIN-ONLY');
    assert.doesNotMatch(await ui('.receipt-customer').textContent(),/TEST-PIN-ONLY/);
    await ui('[data-bind-click="27"]').click();
    await ui('[data-action="whatsapp"][data-id="R1"]').click();await ui('#waModal.active').waitFor();
    const message=await ui('#waMsg').inputValue();
    assert.match(message,/Officina Alfa.*1\/2026/);
    assert.doesNotMatch(message,/pront[ao] per il ritiro|90[.,]00/i);
    assert.equal(await ui('#waConfirm').isVisible(),false);
    await ui('[data-bind-click="32"]').click();await ui('#waModal').waitFor({state:'hidden'});
   });
   await check('repair editing recalculates the balance, persists values, and deletes only a synthetic row',async()=>{
    await ui('[data-action="edit"][data-id="R2"]').last().click();await ui('#editModal.active').waitFor();
    await ui('#edState').selectOption('600');await ui('#edResolution').fill('Verifica QA');
    await ui('#edTotal').fill('134.50');await ui('#edAdvance').fill('25');
    assert.match(await ui('#edDueDisplay').textContent(),/109\.50/);
    await ui('#editForm [type="submit"]').click();await ui('#editModal').waitFor({state:'hidden'});
    const saved=recent(repairsApi+'/R2','PUT').body;
    assert.equal(saved.customer_id,'C1');assert.equal(saved.state_id,600);assert.equal(saved.total_amount,134.5);
    await ui('[data-action="edit"][data-id="R2"]').last().click();await ui('#editModal.active').waitFor();
    assert.equal(await ui('#edResolution').inputValue(),'Verifica QA');await ui('[data-bind-click="25"]').click();
    await ui('[data-action="edit"][data-id="R3"]').last().click();await ui('#editModal.active').waitFor();
    await ui('[data-bind-click="24"]').click();await ui('tr[data-repair-id="R3"]').waitFor({state:'detached'});
    assert.ok(recent(repairsApi+'/R3','DELETE'));
   });
   await check('new intake selects a customer and prior device, and applies category suggestions',async()=>{
    await menus.keyboard.press('Alt+n');await ui('#wizardModal.active').waitFor();
    await ui('#wzName').fill('Officina');
    await ui('#wzNameDropdown [data-action="select-customer"]').click();
    await ui('[data-bind-click="9"]').click();
    await ui('#wzHistoryList [data-action="past-device"]').first().click();
    assert.equal(await ui('#wzCustomerId').inputValue(),'C1');
    assert.equal(await ui('#wzModel').inputValue(),'Fixture PC');
    assert.equal(await ui('#wzDeviceCategory').inputValue(),'Computer');
    assert.equal(await ui('[data-legacy-category][aria-pressed=true]').textContent(),'Computer');
    for(const cat of ['Smartphone','Console','Tablet']){
     await ui('#devCat'+cat).click();assert.equal(await ui('#wzDeviceCategory').inputValue(),cat);
    }
    await ui('button[aria-controls="wzBrands"]').click();
    await ui('#wzBrands [role=option]').filter({hasText:'Apple'}).click();
    assert.equal(await ui('#wzBrand').inputValue(),'Apple');
    for(const [action,field,value] of [['defect','Defect','Schermo'],['accessory','Accessories','Custodia'],['backup','Backup','Foto']]){
     await ui('#wizardForm [data-action="'+action+'"]').click();assert.equal(await ui('#wz'+field).inputValue(),value);
    }
    await ui('#wzName').fill('Beta');
    await ui('#wzNameDropdown [data-action="select-customer"]').filter({hasText:'Beta'}).click();
    await ui('#wzExistingAlert').waitFor();
    assert.match(await ui('#wzExistingText').textContent(),/Beta Demo/,'two contacts sharing one phone must keep the chosen identity');
    assert.equal(await ui('#wzCustomerId').inputValue(),'C2');
    for(const field of ['Email','Phone','VatNo','City'])assert.equal(await ui('#wz'+field).inputValue(),'',field+' retained from previous customer');
    await ui('[data-bind-click="19"]').click();
   });
   await check('a fresh intake has no customer or city inherited from the previous form',async()=>{
    await ui('[data-bind-click="0"]').click();await ui('#wizardModal.active').waitFor();
    assert.equal(await ui('#wzCustomerId').inputValue(),'');
    assert.equal(await ui('#wzCity').inputValue(),'');
    await close('wizardModal');
   });
   await check('device intake offers category brands, accepts free text and keeps model optional',async()=>{
    await menus.keyboard.press('Alt+n');await ui('#wizardModal.active').waitFor();
    assert.equal(await ui('#wzDeviceCategory').inputValue(),'PC fisso');
    assert.equal(await ui('[data-device-category]').count(),6);
    assert.equal(await ui('#wzModel').getAttribute('required'),null);
    assert.ok(await ui('#wzDefect').evaluate(el=>el.required));
    const input=ui('#wzBrand'), options=ui('#wzBrands [role=option]');
    await input.click();
    assert.deepEqual(await options.allTextContents(),brands['PC fisso']);
    await input.press('Escape');
    assert.equal(await input.getAttribute('aria-expanded'),'false');
    await ui('#devCatNotebook').click();
    await input.evaluate(el=>el.scrollIntoView({block:'center'}));
    await ui('button[aria-controls="wzBrands"]').click();
    assert.deepEqual(await options.allTextContents(),brands.Notebook);
    assert.equal(await ui('#devCatNotebook').getAttribute('aria-pressed'),'true');
    if(process.env.BIRDESK_DEVICE_PREVIEW)await menus.screenshot({path:process.env.BIRDESK_DEVICE_PREVIEW,animations:'disabled'});
    await input.fill('LeNo');
    assert.deepEqual(await options.allTextContents(),['Lenovo']);
    await input.press('ArrowDown');await input.press('Enter');
    assert.equal(await input.inputValue(),'Lenovo');
    assert.ok(await ui('#wzModel').evaluate(el=>el===document.activeElement));
    await ui('#devCatOther').click();
    assert.equal(await input.inputValue(),'Lenovo');
    await input.fill('Marca fuori catalogo');await input.press('Tab');
    assert.equal(await input.inputValue(),'Marca fuori catalogo');
    const originalViewport=menus.viewportSize();
    await menus.setViewportSize({width:390,height:720});
    await input.evaluate(el=>el.scrollIntoView({block:'end'}));
    await input.click();
    const dropdown=await ui('#wzBrands').boundingBox(),field=await input.boundingBox();
    assert.ok(dropdown.y>=0&&dropdown.y+dropdown.height<=field.y,'brand options open above the field near the bottom');
    assert.ok(await ui('.device-category-group').evaluate(el=>el.scrollWidth<=el.clientWidth));
    await input.press('Escape');
    await menus.setViewportSize(originalViewport);
    await close('wizardModal');
   });
   await check('editing keeps the old Computer type until changed and saves an empty model',async()=>{
    await ui('[data-action="edit"][data-id="R5"]').last().click();await ui('#editModal.active').waitFor();
    assert.equal(await ui('#edDeviceCategory').inputValue(),'Computer');
    await ui('#edDeviceCategory').selectOption('Smartphone');
    await ui('button[aria-controls="edBrands"]').click();
    assert.deepEqual(await ui('#edBrands [role=option]').allTextContents(),brands.Smartphone);
    await ui('#edBrand').fill('Marca libera');await ui('#edModel').fill('');
    await ui('#editForm [type="submit"]').click();await ui('#editModal').waitFor({state:'hidden'});
    const saved=recent(repairsApi+'/R5','PUT').body;
    assert.equal(saved.device_category,'Smartphone');assert.equal(saved.brand,'Marca libera');assert.equal(saved.model,'');
    await ui('tr[data-repair-id="R5"]').filter({hasText:'Marca libera'}).waitFor();
    assert.match(await ui('tr[data-repair-id="R5"]').textContent(),/Smartphone/);
   });
   await check('customer directory pages through all rows, jumps to the end and resets combined filters',async()=>{
    await nav('customers');await ui('[data-customer-edit="C2"]').waitFor();
    assert.match(await ui('#custCountLabel').textContent(),/126/);
    await ui('#custPageSize').selectOption('50');
    await ui('[data-customer-edit="P47"]').waitFor();
    await ui('#custNextBottom').click();await ui('[data-customer-edit="P48"]').waitFor();
    assert.equal(query(customersApi).offset,'50');
    await ui('#custJump').fill('3');await ui('#custGo').click();
    await ui('[data-customer-edit="P123"]').waitFor();
    assert.equal(await ui('#customersTableBody tr').count(),26);
    assert.equal(await ui('#custNextTop').isDisabled(),true);
    await ui('#custFiltersToggle').click();
    await ui('#custCity').fill('Bologna');await ui('#custRemote').selectOption('false');
    await ui('#custDuplicateGroup').fill('D001');
    await ui('[data-customer-edit="P2"]').waitFor({state:'detached'});
    await ui('#customersTableBody .customer-group').first().waitFor();
    assert.equal(await ui('#customersTableBody tr').count(),2);
    assert.equal(query(customersApi).offset,'0');
    assert.equal(query(customersApi).has_remote,'false');
    assert.equal(query(customersApi).duplicate_group,'D001');
    await ui('#custReset').click();await ui('[data-customer-edit="C2"]').waitFor();
    assert.equal(query(customersApi).city,undefined);
    await ui('#custFiltersToggle').click();
   });
   await check('customers menu searches, opens history, creates, links and edits a company',async()=>{
    await nav('customers');await ui('[data-customer-edit="C2"]').waitFor();
    const beta=ui('#customersTableBody tr').filter({hasText:'Beta Demo'});
    assert.equal((await beta.locator('td').nth(3).textContent()).trim(),'—');
    await ui('#custSearchInput').fill('Alfa');
    await ui('[data-customer-edit="C2"]').waitFor({state:'detached'});
    assert.equal(query(customersApi).q,'Alfa');
    await ui('#customersTableBody [data-action="history"]').click();await ui('#custHistoryModal.active').waitFor();
    assert.match(await ui('#custHistoryTitle').textContent(),/Officina Alfa/);await close('custHistoryModal');
    await ui('#custSearchInput').fill('');await ui('[data-customer-edit="C2"]').waitFor();
    await ui('#newCustomerButton').click();await ui('#customerEditModal.active').waitFor();
    await ui('#customerType').selectOption('Azienda');await ui('#customerName').fill('Città QA & Figli');
    await ui('#customerMobile').fill('00000003');await ui('#customerDaneaCode').fill('DEMO-3');
    await ui('#customerSave').click();await ui('[data-customer-edit="C3"]').waitFor();
    assert.equal(recent(customersApi,'POST').body.customer_type,'Azienda');
    assert.equal(recent('/birdesk/v2/customers/C3/external/danea','PUT').body.code,'DEMO-3');
    await ui('[data-customer-edit="C3"]').click();await ui('#customerEditModal.active').waitFor();
    assert.equal(await ui('#customerName').inputValue(),'Città QA & Figli');
    await ui('#customerCity').fill('Città nuova');await ui('#customerSave').click();
    await ui('#customersTableBody tr').filter({hasText:'Città nuova'}).waitFor();
    assert.equal(recent(customersApi+'/C3','PUT').body.id,'C3');
   });
   await check('workshop reports replace tickets, split days and hours, and keep remote billing in its own view',async()=>{
    assert.equal(await ui('[data-view="tickets"]').count(),0);
    assert.ok(!recent(ticketsApi));
    await nav('reports');
    await ui('#labPlot').waitFor();
    assert.equal(await ui('#reportsView #reportForm').count(),0);
    assert.equal(await ui('#remoteView #reportForm').count(),1);
    assert.match(await ui('.lab-history').textContent(),/107/);
    await ui('[data-lab-level="year"]').click();
    await ui('#labPlot [data-lab-slot="11"]').waitFor();
    await ui('#labPeriod').fill('2024');
    await ui('#labPeriod').press('Tab');
    await ui('.lab-chart h2').filter({hasText:'2024'}).waitFor();
    assert.equal(await ui('#labPlot button').count(),12);
    assert.match(await ui('.lab-categories').textContent(),/Tablet <QA>/);
    assert.match(await ui('.lab-metrics').textContent(),/1 h 30 min/);
    await ui('[data-lab-metric="value"]').click();
    assert.equal(await ui('#labPlot i').count(),12);
    await ui('[data-lab-metric="average"]').click();
    assert.match(await ui('[data-lab-total="average"] strong').textContent(),/125,00/);
    assert.match(await ui('[data-lab-slot="1"]').getAttribute('title'),/125,00/);
    assert.match(await ui('[data-lab-slot="0"]').getAttribute('title'),/—/);
    assert.match(await ui('.lab-categories').textContent(),/Valore medio/);
    await ui('[data-lab-metric="stay"]').click();
    await ui('[data-lab-slot="1"]').click();
    await ui('[data-lab-slot="28"]').waitFor();
    assert.equal(query(reportApi+'/lab').period,'2024-02');
    assert.equal(await ui('#labPlot button').count(),29);
    await ui('[data-lab-slot="28"]').click();
    await ui('#labPlot [data-lab-slot="23"]:disabled').waitFor();
    assert.equal(query(reportApi+'/lab').period,'2024-02-29');
    assert.equal(await ui('#labPlot button').count(),24);
    await ui('[data-lab-step="1"]').click();
    await ui('.lab-empty').filter({hasText:'Nessuna attività'}).waitFor();
    assert.equal(query(reportApi+'/lab').period,'2024-03-01');
    await ui('[data-lab-step="1"]').click();
    await ui('[data-lab-metric="value"]').click();
    await ui('.lab-empty').filter({hasText:'Nessuna consegna'}).waitFor();
    await ui('#labToday').click();
    await ui('[data-lab-level="month"]').click();await ui('#labPlot').waitFor();
    await ui('[data-lab-metric="jobs"]').click();
    if(process.env.BIRDESK_LAB_PREVIEW)await menus.screenshot({path:process.env.BIRDESK_LAB_PREVIEW,fullPage:true});
    await menus.setViewportSize({width:390,height:844});
    assert.ok(await ui('#reportsView').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    await menus.setViewportSize({width:1440,height:1000});
   });
   await check('workshop year comparison, partial periods, counts, amounts, weighted average and zero reference',async()=>{
    await ui('[data-lab-level="compare"]').click();
    await ui('.lab-comparison').filter({hasText:'Anno in corso'}).waitFor();
    assert.equal(await ui('#labPlot button').count(),6);
    const choose=async(id,value)=>{
     await ui(id).selectOption(value);
     await ui('#labPlot').waitFor();
    };
    await choose('#labPeriod','2024');
    await choose('#labCompareYear','2023');
    assert.deepEqual(query(reportApi+'/lab'),{period:'2024',compare:'2023'});
    assert.equal(await ui('#labPlot i').count(),24);
    assert.match(await ui('.lab-comparison').textContent(),/Anni solari completi/);
    for (const key of ['opened','delivered','value','average']){
     await ui('[data-lab-metric="'+key+'"]').click();
     assert.equal(await ui('#labPlot i').count(),24);
     assert.equal(await ui('#labTable tbody tr').count(),12);
    }
    await ui('#labPlot button').first().click();
    assert.match(await ui('#labHint').textContent(),/2024.*125,00.*2023.*100,00/);
    assert.match(await ui('#labTable tbody tr').first().textContent(),/[+]25,00.*[+]25%/);
    assert.match(await ui('[data-lab-total="average"] strong').textContent(),/146,49/);
    assert.match(await ui('[data-lab-total="average"] .lab-delta').textContent(),/[+]30,51/);
    assert.match(await ui('[data-lab-total="delivered"] .lab-delta').textContent(),/[+]39.*[+]39%/);
    assert.match(await ui('.lab-history').textContent(),/107/);
    await ui('[data-lang-toggle]:visible').first().click();
    await ui('.lab-chart h2').filter({hasText:'Monthly comparison'}).waitFor();
    assert.equal(await ui('[data-lab-metric="average"]').getAttribute('aria-pressed'),'true');
    await ui('[data-lang-toggle]:visible').first().click();
    await ui('.lab-chart h2').filter({hasText:'Confronto mensile'}).waitFor();
    if(process.env.BIRDESK_LAB_COMPARISON_PREVIEW)await menus.screenshot({path:process.env.BIRDESK_LAB_COMPARISON_PREVIEW,fullPage:true,animations:'disabled',style:'.toast{display:none}'});
    await ui('[data-theme-toggle]:visible').first().click();
    await menus.setViewportSize({width:390,height:844});
    assert.ok(await ui('#reportsView').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    if(process.env.BIRDESK_LAB_COMPACT_PREVIEW)await menus.screenshot({path:process.env.BIRDESK_LAB_COMPACT_PREVIEW,fullPage:true,animations:'disabled',style:'.toast{display:none}'});
    await menus.setViewportSize({width:1440,height:1000});
    await ui('[data-theme-toggle]:visible').first().click();
    await ui('#labSwap').click();
    await ui('.lab-comparison h2').filter({hasText:'2023 rispetto al 2024'}).waitFor();
    assert.match(await ui('[data-lab-total="average"] .lab-delta').textContent(),/-30,51/);
    await choose('#labCompareYear','2022');
    assert.doesNotMatch(await ui('[data-lab-total="average"] .lab-delta').textContent(),/%|NaN|Infinity|—/);
    await choose('#labCompareYear','2021');
    assert.equal(await ui('[data-lab-total="average"] .lab-delta').textContent(),'—');
    await ui('#labToday').click();
    await ui('.lab-comparison').filter({hasText:'Anno in corso'}).waitFor();
    await ui('[data-lab-level="month"]').click();await ui('#labPlot').waitFor();
    assert.equal(query(reportApi+'/lab').compare,undefined);
   });
   await check('customer hours, reporting period, picker, empty results and session assignment',async()=>{
    await nav('customers');await ui('[data-customer-report="C1"]').click();
    await ui('#reportContent [data-action="billing-edit"]').waitFor();
    assert.equal(query(reportApi).customer_id,'C1');
    assert.equal(await ui('#reportCustomerButton').textContent(),'Officina Alfa');
    await ui('#reportFrom').fill('2026-12-01');await ui('#reportTo').fill('2026-12-12');
    await onResponse(reportApi,()=>ui('#reportForm [type="submit"]').click());
    assert.deepEqual(query(reportApi),{from:'2026-12-01',to:'2026-12-12',customer_id:'C1'});
    assert.equal(await ui('.report-breakdowns .breakdown').count(),2);
    assert.match(await ui('.report-detail').textContent(),/00:30:00/);
    await ui('#reportCustomerButton').click();
    await ui('#customerPickerSearch').fill('Beta');
    await ui('#customerPickerResults [data-action="choose-customer"]').filter({hasText:'Officina'}).waitFor({state:'detached'});
    await ui('#customerPickerResults [data-action="choose-customer"]').filter({hasText:'Beta Demo'}).click();
    await ui('.report-detail tbody td[colspan]').waitFor();
    assert.equal(query(reportApi).customer_id,'C2');
    await ui('#reportCustomerButton').click();await ui('#remoteCustomerModal [data-action="unassociated"]').click();
    await ui('[data-action="billing-edit"]').waitFor();assert.equal(query(reportApi).customer_id,undefined);
    await ui('#reportContent [data-action="session-customer"]').click();
    await ui('#customerPickerResults [data-action="choose-customer"]').filter({hasText:'Beta Demo'}).click();
    await ui('.report-detail tbody tr').filter({hasText:'Beta Demo'}).waitFor();
    assert.equal(recent('/birdesk/v2/sessions/S9/customer','PUT').body.customer_id,'C2');
   });
   await check('report billing separates measured time from confirmed time and offers CSV and XML downloads',async()=>{
    const download=async(selector,extension)=>{
     const [file]=await Promise.all([menus.waitForEvent('download'),ui(selector).click()]);
     assert.equal(path.extname(file.suggestedFilename()),extension);
     assert.equal(new URL(file.url()).origin,base);
     assert.equal(await file.failure(),null);await file.delete();
    };
    await nav('remote');await ui('[data-action="billing-edit"]').click();await ui('#billingModal.active').waitFor();
    assert.match(await ui('#billingSummary').textContent(),/Beta Demo.*00:30:00/);
    await ui('#billMinutes').fill('45');await ui('#billRate').fill('60.50');await ui('#billNote').fill('Diagnosi demo');
    await ui('#billingForm [type="submit"]').click();await ui('.report-detail .report-note').filter({hasText:'Diagnosi demo'}).waitFor();
    assert.deepEqual(recent('/birdesk/v2/sessions/S9/billing','PUT').body,{billable_minutes:45,hourly_rate_cents:6050,note:'Diagnosi demo'});
    assert.equal(await ui('[data-billing-session]').count(),0);
    await ui('[data-action="billing-confirm"]').click();await ui('[data-billing-session="S9"]').waitFor();
    assert.match(await ui('.report-detail').textContent(),/00:30:00.*45 min/);
    await download('#exportReport','.csv');
    assert.equal(query(reportApi+'/export.csv').from,'2026-12-01');
    await ui('[data-billing-session="S9"]').check();await ui('[data-admin-action="danea-export"]').click();
    await ui('#daneaModal.active').waitFor();await ui('#daneaDocumentType').selectOption('G');
    await ui('#daneaVatCode').fill('TEST');await ui('#daneaDocumentDate').fill('2026-12-12');
    await download('#daneaCreate','.xml');
    const body=recent('/birdesk/v2/billing/exports/danea','POST').body;
    assert.deepEqual(body.session_ids,['S9']);assert.equal(body.include_billing_notes,false);
    await download('[data-admin-action="download-danea"]','.xml');
    assert.equal(await ui('[data-billing-session]').count(),0);
   });
  }finally{session=priorSession;await menus.close();}
  await require('./pickup-browser.cjs')({context,base,check});
  await require('./alerts-browser.cjs')({context,base,check});
  await require('./repair-detail-browser.cjs')({context,base,check});
  await require('./repair-flow-browser.cjs')({context,base,check});
  await require('./repair-work-browser.cjs')({context,base,check});
  await require('./pickup-desk-browser.cjs')({context,base,check});
  await require('./lab-insights-browser.cjs')({context,base,check});
  await require('./checkout-browser.cjs')({context,base,check});
  await require('./update-browser.cjs')({context,base,check});
  await require('./customer-devices-browser.cjs')({context,base,check});
  await require('./access-browser.cjs')({context,base,check});
  await require('./options-browser.cjs')({context,base,check});
  await require('./help-browser.cjs')({context,base,check});
  await require('./shop-brand-browser.cjs')({context,base,check});
  await require('./backups-browser.cjs')({context,base,check});
  await check('duplicate intake submits create exactly one ticket and preserve drafts on language changes',async()=>{
   await page.locator('[data-bind-click="0"]').click();await page.locator('#wzName').fill('Browser fixture');await page.locator('#wzMobile').fill('00000000');
   await page.locator('#devCatNotebook').click();await page.locator('#wzBrand').fill('Fixture');await page.locator('#wzDefect').fill('Synthetic failure');
   await page.evaluate(()=>BirdeskI18n.set('en',true));assert.equal(await page.locator('#wzName').inputValue(),'Browser fixture');
   assert.match(await page.locator('#devCatNotebook').textContent(),/Laptop/);
   assert.match(await page.locator('label[for=wzModel]').textContent(),/optional/);
   await page.evaluate(()=>{const form=document.querySelector('#wizardForm');form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});
   await page.locator('#doubleReceiptModal.active').waitFor();assert.equal(repairCreates,1);await page.keyboard.press('Escape');
   const intake=recent('/smartassist/api/repairs','POST').body;
   assert.equal(intake.device_category,'Notebook');assert.equal(intake.model,'');assert.equal(intake.brand,'Fixture');
  });
  await check('requests stay hidden and recovery-code regeneration remains available',async()=>{
   assert.equal(await page.locator('[data-view="tickets"]').count(),0);
   assert.ok(!requests.some(r=>r.path==='/birdesk/v1/tickets'));
   await page.locator('#securityButton').click();await page.locator('#accountSecurity').click();
   assert.equal(await page.locator('[data-opt-tab="account"]').getAttribute('aria-selected'),'true');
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
  await check('account menu works with mouse and keyboard and clears remembered desktop login on sign-out',async()=>{
   const desktop=await browser.newPage({locale:'it-IT',viewport:{width:1366,height:768},serviceWorkers:'block'});
   desktop.setDefaultTimeout(6500);
   desktop.on('pageerror',error=>pageErrors.push(error.message));
   const ui=s=>desktop.locator(s);
   const trigger=ui('#securityButton'),menu=ui('#accountMenu'),logout=ui('#accountLogout');
   const active=()=>desktop.evaluate(()=>document.activeElement.id);
   const events=[];
   let remembered=true;
   try {
    // Keep only the remembered flag in the simulated native host, never in web storage.
    await desktop.exposeFunction('fixtureHost',type=>{
     events.push(type);
     if(type==='creds-clear')remembered=false;
     return remembered;
    });
    await desktop.addInitScript(()=>{
     window.chrome ??= {};
     window.chrome.webview=new EventTarget();
     window.__BIRDESK_DESKTOP_APP__=true;
     window.chrome.webview.postMessage=async raw=>{
      if(!raw.startsWith('{'))return;
      const {type}=JSON.parse(raw);
      const saved=await window.fixtureHost(type);
      if(type==='creds-get')window.BirdeskAuth.__applySavedCredentials(saved?{username:'admin',password:'Synthetic fixture'}:null);
     };
    });
    const before=requests.length;
    await desktop.goto(base+'/smartassist/');
    await ui('#repairsTableBody tr').first().waitFor();
    assert.equal(await ui('#userName').textContent(),'admin');
    assert.equal(session,'admin');
    assert.equal(await trigger.getAttribute('aria-expanded'),'false');
    await ui('#userName').click();
    assert.equal(await trigger.getAttribute('aria-expanded'),'true');
    assert.equal(await active(),'accountSecurity');
    assert.ok(await ui('#accountLogoutHint').isVisible());
    await desktop.keyboard.press('ArrowDown');assert.equal(await active(),'accountLogout');
    await desktop.keyboard.press('Escape');assert.equal(await active(),'securityButton');
    assert.ok(await menu.isHidden());
    await trigger.press('ArrowUp');assert.equal(await active(),'accountLogout');
    await desktop.keyboard.press('Home');assert.equal(await active(),'accountSecurity');
    await desktop.keyboard.press('End');assert.equal(await active(),'accountLogout');
    await desktop.keyboard.press('Tab');assert.ok(await menu.isHidden());
    await trigger.click();await trigger.click();assert.ok(await menu.isHidden());
    await trigger.click();await ui('#sectionTitle').click();assert.ok(await menu.isHidden());
    await trigger.press('Enter');await desktop.keyboard.press('Enter');
    await ui('[data-opt-pane="account"]:visible').waitFor();
    assert.equal(await ui('[data-opt-tab="account"]').getAttribute('aria-selected'),'true');
    await desktop.evaluate(()=>{BirdeskI18n.set('en');BirdeskTheme.set('light')});
    for (const width of [1366,960,390,320]) {
     await desktop.setViewportSize({width,height:700});
     await trigger.click();
     const rect=await menu.boundingBox();
     assert.ok(rect && rect.x>=0 && rect.x+rect.width<=width,'account menu fits '+width);
     assert.equal(await ui('#accountLogoutLabel').textContent(),'Sign out');
     await desktop.keyboard.press('Escape');
    }
    await trigger.click();await logout.click();
    await ui('#username').waitFor();
    assert.ok(await menu.isHidden());
    assert.equal(await trigger.getAttribute('aria-expanded'),'false');
    assert.equal(session,'');
    assert.equal(remembered,false);
    await desktop.reload();
    await ui('#username').waitFor();
    assert.ok(await ui('#workspace').isHidden());
    assert.ok(!await ui('#loginRemember').isChecked());
    assert.deepEqual(events.filter(x=>x.startsWith('creds-')),['creds-get','creds-save','creds-clear','creds-get']);
    assert.deepEqual(events.filter(x=>x.startsWith('session-')),['session-active','session-ended']);
    const calls=name=>requests.slice(before).filter(r=>r.path==='/birdesk/v1/auth/'+name);
    assert.equal(calls('login').length,1);assert.equal(calls('logout').length,1);
    assert.equal(calls('login')[0].body.remember,true);
   } finally {await desktop.close();}
  });
  await check('mandatory MFA exposes only enrollment and avoids business API calls',async()=>{
   const before=requests.length;await login('mfa');await page.locator('#enrollMfa').waitFor();
   await page.locator('#securityButton').click();
   assert.ok(await page.locator('#accountLogout').isVisible());
   await page.locator('#accountSecurity').click();
   assert.ok(await page.locator('#enrollMfa').isVisible());
   assert.ok(await page.locator('[data-view="repairs"]').isDisabled());
   const calls=requests.slice(before).filter(r=>r.path.startsWith('/smartassist/api/')||r.path.startsWith('/birdesk/v2/'));
   assert.ok(calls.every(r=>r.path==='/smartassist/api/identity' && r.method==='GET' && !r.query));
   await page.locator('#enrollMfa').click();await page.locator('#confirmMfaCode').fill('123456');await page.locator('#confirmMfaForm button').click();await page.locator('#mfaDone').waitFor();assert.equal(await page.locator('.recovery-codes code').count(),8);await page.locator('#mfaDone').click();session='';
  });
  await check('repair tracking uses POST, prevents duplicate lookups, and supports clearing private details',async()=>{
   await page.goto(base+'/smartassist/track.html');await page.locator('#trackInput').fill('TRK-FIXTURE');await page.locator('#trackPhone').fill('00000000');await page.locator('#trackLookup').click();await page.locator('#trackResult').waitFor({state:'visible'});
   const lookup=requests.filter(r=>r.path==='/smartassist/api/track').at(-1);assert.equal(lookup.method,'POST');assert.equal(lookup.query,'');assert.equal(lookup.body.phone,'00000000');
   const descriptions=await page.evaluate(()=>{
    BirdeskI18n.set('it',false);
    return [[300],[400],[450],[500],[600,'unrepaired'],[600,'irreparable'],[700,'declined']].map(([state_id,outcome])=>{
     Object.assign(lastTrackedData,{state_id,outcome});renderTrackResult();
     return document.getElementById('resStatusDesc').textContent;
    });
   });
   assert.match(descriptions[0],/Lavorazione/);assert.match(descriptions[1],/ricambi/);
   assert.match(descriptions[2],/presso il laboratorio esterno/);assert.match(descriptions[3],/Rientrato/);
   assert.match(descriptions[4],/non riparato/);assert.match(descriptions[5],/non riparabile/);
   assert.match(descriptions[6],/rifiutato/);assert.doesNotMatch(descriptions.join(' '),/con successo/);
   await page.locator('#clearTracking').click();assert.equal(await page.locator('#resModel').textContent(),'');assert.equal(await page.locator('#trackInput').inputValue(),'');
  });
  await check('compact receipt link looks up once, clears URL and leaves legacy numbers for phone entry',async()=>{
   const trackRequests=()=>requests.filter(r=>r.path==='/smartassist/api/track');
   const n=trackRequests().length,code='AJ2KM8D7XPR9WZ4';
   await page.goto(base+'/smartassist/track.html?code='+code);
   await page.locator('#trackResult').waitFor({state:'visible'});
   assert.equal(trackRequests().length,n+1);
   assert.equal(trackRequests().at(-1).body.code,code);
   assert.equal(trackRequests().at(-1).body.phone,'');
   assert.equal(trackRequests().at(-1).query,'');
   assert.ok(!page.url().includes(code));
   await page.goto(base+'/smartassist/track.html?code=U1234DEM000123T');
   assert.equal(await page.locator('#trackInput').inputValue(),'U1234DEM000123T');
   assert.equal(trackRequests().length,n+1);
   assert.ok(!page.url().includes('code='));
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
