const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const C=require('../core.js');
const root=path.join(__dirname,'..');
const source=file=>readFileSync(path.join(root,file),'utf8');
function dom(){
 const nodes=new Map();
 function node(key){if(!nodes.has(key))nodes.set(key,{value:'',type:'text',required:false,disabled:false,hidden:false,textContent:'',innerHTML:'',style:{},dataset:{},listeners:{},classList:{add(){},remove(){},toggle(){}},addEventListener(e,fn){this.listeners[e]=fn;},replaceChildren(){this.innerHTML='';},append(){},appendChild(){},focus(){},reset(){},setAttribute(){},scrollIntoView(){},querySelector(){return node(key+'-query');},querySelectorAll(){return[];}});return nodes.get(key);}
 return {nodes,node,document:{getElementById:node,querySelector:node,querySelectorAll:()=>[],addEventListener(){},createElement:()=>node('created'),activeElement:node('active')}};
}
function appEnv(handler){
 const d=dom(),calls=[];
 const context={...d,document:d.document,BirdeskCore:C,BirdeskWorkspace:{openModal:id=>calls.push({modal:id}),closeModal:id=>calls.push({close:id}),switchView(){}},BirdeskAuth:{fetch:async(url,options={})=>{calls.push({url,...options});const data=handler?handler(url,options):url.endsWith('/stats')?{}:url.includes('?q=')?[]:{id:'QA-R1',number:1,year:2026,customer_name:'Cliente QA',mobile:'0000000000',device_category:'Computer',total_amount:100,advance_amount:10,quote_amount:100};return{ok:true,json:async()=>data};}},console:{warn(){},error(){}},alert:message=>calls.push({alert:message}),confirm:()=>true,setTimeout,clearTimeout,Option:function(text,value){return{text,value};}};
 context.URLSearchParams=URLSearchParams;
 Object.assign(context,{URL,TextEncoder,atob});
 context.window=context;context.window.open=(url,target,features)=>calls.push({windowUrl:url,target,features});
 vm.createContext(context);vm.runInContext(source('shop-brand.js'),context);vm.runInContext(source('app.js'),context);return{context,calls,...d};
}
function fill(env,fields){for(const [id,value] of Object.entries(fields))env.node(id).value=value;}
const formEvent=()=>({preventDefault(){this.prevented=true;}});

test('native launch accepts only an opaque ID and never credentials or alternate schemes',()=>{
 assert.equal(C.connectionUri(' 123 456 789 '),'birdesk://connection/new/123456789');
 for(const value of ['javascript:alert(1)','x/1234','https://host','1234?password=secret','1234#token','1234@host',''])assert.throws(()=>C.connectionUri(value));
});
test('only explicit local Store modes use the direct viewer',()=>{
 for(const store_mode of ['standalone','network'])assert.ok(C.localStore({vps_auth_required:false,store_mode}));
 for(const caps of [null,{}, {vps_auth_required:false},{vps_auth_required:true,store_mode:'network'}, {vps_auth_required:false,store_mode:'unknown'}])assert.equal(C.localStore(caps),false);
});
test('only the numeric ID is retained from the Lite copy format',()=>{
 const msg='birdesk · ID: 123 456 789\r\nPassword: synthetic-only';
 assert.deepEqual(C.pastedSupportId(msg,true),{id:'123456789',fromLite:true});
 assert.equal(C.pastedSupportId('123 456 789',true).id,'123456789');
 for(const bad of ['123456\nabcdef','123456 abcdef','123456 123456','123456\nPassword: sample','abcdef','12345','12345678901234567',msg+'\nextra'])assert.throws(()=>C.pastedSupportId(bad,true));
 assert.equal(C.supportId('pc-test_1',false),'pc-test_1');
});
test('only reuse the same technician and device while a request is open',()=>{
 const row={device_id:'123456789',technician_id:'u1',state:'requested'};
 const find=(r)=>C.openRequest([r],'u1','123456789');
 assert.equal(find(row),row);
 assert.ok(find({...row,state:'active'}));
 for(const delta of [{state:'closed'},{state:'rejected'},{technician_id:'u2'},{device_id:'987654321'}])assert.equal(find({...row,...delta}),undefined);
});
test('session time is always the server-measured duration, including multiple sessions',()=>{
 assert.equal(C.measuredSeconds({state:'requested',started_at:'2020-01-01',actual_seconds:0}),0);
 assert.equal(C.measuredSeconds({state:'active',actual_seconds:1530}),1530);
 assert.equal(C.duration(1530),'00:25:30');assert.equal(C.duration(90061),'25:01:01');assert.equal(C.duration(-5),'00:00:00');
 assert.equal(C.sessionLabel({state:'requested'}),'In apertura');
});
test('untrusted display data and state colors cannot inject markup or CSS',()=>{
 assert.equal(C.escape('"<svg/onload=1>&'), '&quot;&lt;svg/onload=1&gt;&amp;');
 assert.equal(C.safeColor('#123456'),'#123456');assert.equal(C.safeColor('red;display:none'),'#62656A');
});
test('print credentials are visible by default and the dedicated field stays on the bench sheet',async()=>{
 const sample='Qa+81<&>!';
 const env=appEnv(()=>({customer_name:'Cliente Demo',tracking_code:'BTR-aBc_dEf-09',pin:sample,pin_present:true,defect:'PIN 8132 sostituire SSD',number:5,year:2026}));
 await env.context.openDoubleReceipt('R1');
 const [lab,customer]=env.node('doubleReceiptContent').innerHTML.split('class="receipt-half receipt-customer"');
 assert.ok(lab.includes(C.escape(sample)));
 assert.ok(!customer.includes(C.escape(sample)));
 assert.ok([lab,customer].every(html=>html.includes('PIN 8132 sostituire SSD')));
 assert.equal(C.receiptText('PIN 8132 e acconto 25 €','8132',true),'PIN 8132 e […]');
});
test('only the workshop keeps a customer signature and each copy has the complete compact barcode',async()=>{
 for(const [lang,code] of [['it','Q7HU2TR89VJSVVT'],['en','T0000QA0000123P']]){
   const env=appEnv(()=>({customer_name:'Cliente Demo',tracking_code:code,number:5,year:2026}));
   vm.runInContext("meta.shop={vat:'IT01560250498'}",env.context);
   env.context.BirdeskI18n={get:()=>lang};
   await env.context.openDoubleReceipt('R1');
   const [lab,customer]=env.node('doubleReceiptContent').innerHTML.split('class="cut-line"');
   for(const copy of [lab,customer]){
     assert.ok(copy.includes(C.code39SVG(code)));
     assert.doesNotMatch(copy,/Firma del laboratorio|Received by|RAEE|WEEE/);
   }
   assert.equal((lab.match(/class="doc-signature"/g)||[]).length,1);
   assert.ok(lab.includes(lang==='it'?'Firma del cliente per accettazione':'Customer signature for acceptance'));
   assert.doesNotMatch(customer,/firma|signature/i);
   const terms=customer.match(/class="doc-terms">(.+?)<\/div>/)?.[1];
   assert.match(terms,lang==='it'
     ? /<strong>120 giorni<\/strong>.*90° giorno.*<strong>non riparati e non ritirati<\/strong>.*Smaltimento solo con autorizzazione del proprietario o altro titolo di legge/
     : /<strong>120 days<\/strong>.*day 90.*<strong>unrepaired and uncollected<\/strong>.*Disposal requires the owner’s authorisation or another legal basis/);
   assert.match(terms,/href="https:\/\/bisped\.net\/ritiro".*>bisped\.net\/ritiro<\/a>/);
 }
});
test('earlier case-sensitive tracking codes preserve lower case and include Code 128-B start, checksum and stop',()=>{
 const {context}=appEnv();
 const code='BTR-'+'aBc_09-'.repeat(6)+'Z';
 const svg=context.generateBarcodeSVG(code);
 assert.ok(svg.includes(code));
 assert.equal((svg.match(/<rect x=/g)||[]).length,3*(code.length+2)+4);
 assert.ok(!context.generateBarcodeSVG('<script>').includes('<script>'));
 assert.ok(context.generateBarcodeSVG('TRK-2026-001').includes('doc-legacy'));
});
const maskedReceipt=(value,pin,client)=>C.receiptText(value,pin,client,true);
test('optional privacy mode masks inline credentials and keep the original device description',()=>{
 const item=Object.freeze({defect:'PIN 8132 Qa!0473 sostituire SSD da 512 GB',pin:'8132'});
 for(const client of [false,true]){
   for(const pin of ['',item.pin])assert.equal(maskedReceipt(item.defect,pin,client),'PIN […] sostituire SSD da 512 GB');
   assert.equal(maskedReceipt('Nota “abc.*+” modello QC8132', 'abc.*+',client),'Nota “[…]” modello QC8132');
   assert.equal(maskedReceipt('Accesso 8132 su QC8132',item.pin,client),'Accesso […] su QC8132');
 }
 assert.equal(item.defect,'PIN 8132 Qa!0473 sostituire SSD da 512 GB');
 assert.equal(maskedReceipt(null),'');
});
test('receipt credentials support quotes, adjacent labels and Italian/English phrases',()=>{
 assert.equal(maskedReceipt('Codice di sblocco: 5 1 4 2,PSW: «dato di prova»; scocca'), 'Codice di sblocco: […],PSW: […]; scocca');
 assert.equal(maskedReceipt('Password Wi-Fi = "test only" and PIN: 0082.'), 'Password Wi-Fi = […] and PIN: […].');
 assert.equal(maskedReceipt('Unlock code is demo\nPwd: s!7; backup'), 'Unlock code is […]\nPwd: […]; backup');
 assert.equal(maskedReceipt('PIN di accesso Windows: 4312, password: Q!ab.'), 'PIN di accesso Windows: […], password: […].');
 for (const phrase of ['PC PIN-1903 XPS1510', '6 pin PCIe 8 GB', 'Password non accettata', 'pin piegato', '4-pin ATX', 'SSD 500 GB, 15/01/2026'])assert.equal(maskedReceipt(phrase,'',true),phrase);
});
test('receipt price filtering is confined to the customer copy and explicit amounts',()=>{
 const note='SSD 128 GB, preventivo: € 1.234,56, saldo 250 e ritiro il 16/12';
 assert.equal(C.receiptText(note),note);
 assert.equal(C.receiptText(note,'',true),'SSD 128 GB, […], […] e ritiro il 16/12');
 for(const amount of ['15 EUR','30,60 euro','£25.90','USD 6','deposit: $30','€50','120€','acconto 15','estimate 15.95']){
   assert.equal(C.receiptText('USB 3.0 '+amount+' 512 GB','',true),'USB 3.0 […] 512 GB');
 }
});
test('report filters encode exact customer identity and ignore unexpected keys',()=>{
 assert.equal(C.reportQuery({from:'2026-12-01',to:'2026-12-03',customer_id:'QA/A&B',secret:'no'}),'from=2026-12-01&to=2026-12-03&customer_id=QA%2FA%26B');
});
test('Code 39 has valid start/stop and preserves unsupported case-sensitive tokens as text',()=>{
 const svg=C.code39SVG('TRK-2026-001');assert.match(svg,/<svg /);assert.equal((svg.match(/<rect x=/g)||[]).length,('TRK-2026-001'.length+2)*5);
 const token='BTR-aBc_dEf-09';assert.ok(C.code39SVG(token).includes(token));assert.ok(!C.code39SVG(token).includes('<svg'));
 assert.ok(!C.code39SVG('<script>').includes('<script>'));
});
test('all original SmartAssist fields and workflow entry points remain available',()=>{
 const html=source('index.html'),js=source('app.js');
 for(const id of ['wzName','wzMobile','wzEmail','wzCity','wzPhone','wzVatNo','wzCustomerType','wzDeviceCategory','wzBrand','wzModel','wzPin','wzAccessories','wzDefect','wzBackup','wzQuote','wzAdvance','edId','edState','edTracking','edName','edCustomerType','edMobile','edEmail','edDeviceCategory','edBrand','edModel','edPin','edBackup','edDefect','edResolution','edTotal','edAdvance','edDueDisplay','doubleReceiptContent','custHistoryContent','waPhone','waMsg','shName','shTag','shAddr','shVat','shPhone','shSms'])assert.ok(html.includes('id="'+id+'"'),id);
 for(const name of ['loadMetadata','setCustomerType','setDeviceCategory','renderCategorySpecificChips','initSuggestionChips','onNameInput','selectCustomerFromDropdown','checkCustomer','toggleWizardHistory','usePastDevice','submitWizard','loadStats','loadRepairs','renderRepairsTable','openDoubleReceipt','generateBarcodeSVG','openEditModal','recalcDue','submitEdit','deleteCurrentRepair','openCustomerHistoryModal','loadCustomers','switchView','resetFilters','openWhatsAppModal','sendWhatsApp','openShopModal','saveShop'])assert.match(js,new RegExp('function '+name+'\\('),name);
});
test('production HTML and data templates do not contain executable inline handlers or QA auth',()=>{
 for(const file of ['index.html','track.html','i18n.js','app.js','workspace.js','admin.js','inbox.js','customers.js','backups.js','repair-detail.js','repair-flow.js','checkout.js']){
  const s=source(file);assert.doesNotMatch(s,/\son(?:click|input|change|submit|error|load)=/i,file);
  assert.doesNotMatch(s,/<script(?![^>]*\bsrc=)[^>]*>/i,file);
  assert.doesNotMatch(s,/qa-mock|qa-only-token|window\.fetch\s*=/,file);
 }
 assert.doesNotMatch(source('auth.js'),/(localStorage|sessionStorage)\s*\./);
 assert.doesNotMatch(source('backups.js'),/(localStorage|sessionStorage|indexedDB)\s*\./);
});
test('static event bindings point at preserved controls without eval',()=>{
 const html=source('index.html'),bindings=source('bindings.js');
 for(const m of html.matchAll(/data-bind-(click|input|submit|change)="(\d+)"/g))assert.ok(bindings.includes(`[data-bind-${m[1]}="${m[2]}"]`));
 assert.doesNotMatch(bindings,/eval\(|new Function/);
});
test('wizard submits explicit customer ID plus city, VAT, serial, accessories and money',async()=>{
 const env=appEnv();fill(env,{wzName:'Azienda QA',wzMobile:'0000000000',wzModel:'Computer QA',wzDefect:'Guasto di prova',wzCustomerId:'QA-C01',wzCity:'Città QA',wzVatNo:'00000000000',wzSerial:'SER-QA',wzEmail:'qa@example.test',wzPhone:'0000000001',wzBrand:'Marca QA',wzAccessories:'Alimentatore',wzPin:'PIN-QA',wzBackup:'Dati di prova',wzQuote:'100.50',wzAdvance:'20.25'});
 env.context.setCustomerType('Azienda');await env.context.submitWizard(formEvent());
 const call=env.calls.find(c=>c.method==='POST'),p=JSON.parse(call.body);assert.equal(call.url,'/smartassist/api/repairs');
 assert.equal(p.customer_id,'QA-C01');assert.equal(p.customer_type,'Azienda');assert.equal(p.city,'Città QA');assert.equal(p.vat_no,'00000000000');assert.equal(p.serial,'SER-QA');assert.equal(p.accessories,'Alimentatore');assert.equal(p.quote_amount,100.5);assert.equal(p.advance_amount,20.25);assert.equal(p.total_amount,100.5);
});
test('wizard rejects incomplete records without writing',async()=>{
 const env=appEnv();await env.context.submitWizard(formEvent());assert.equal(env.calls.filter(c=>c.method==='POST').length,0);assert.ok(env.calls.some(c=>c.alert));
});
test('model can be left blank with a device category, but a defect is still required',async()=>{
 const env=appEnv();fill(env,{wzName:'Cliente QA',wzMobile:'00000000',wzBrand:'Marca libera',wzModel:'   '});
 env.context.setDeviceCategory('Notebook');
 await env.context.submitWizard(formEvent());
 assert.equal(env.calls.some(c=>c.method==='POST'),false);
 fill(env,{wzDefect:'Guasto di prova'});await env.context.submitWizard(formEvent());
 const payload=JSON.parse(env.calls.find(c=>c.method==='POST').body);
 assert.equal(payload.model,'');assert.equal(payload.device_category,'Notebook');assert.equal(payload.brand,'Marca libera');
});
test('editing a repair preserves existing fields and exposes serial, accessories, phone and return notes',async()=>{
 const env=appEnv();vm.runInContext("currentRepair = {id:'QA-R1',customer_id:'QA-C01',tracking_code:'TRK-QA',created_at:'2026-12-01',unknown_future_field:'keep',pickup_token:'fixture',pickup_notified_at:null,pickup_last_notified_at:null,pickup_overdue:false};",env.context);
 fill(env,{edId:'QA-R1',edState:'600',edName:'Cliente QA',edCustomerType:'Privato',edMobile:'0000000000',edEmail:'qa@example.test',edPhone:'0000000001',edSerial:'SER-UPDATED',edAccessories:'Borsa',edReturnNotes:'Restituito al banco',edQuote:'150.00',edDeviceCategory:'Computer',edBrand:'Marca QA',edModel:'Modello QA',edPin:'PIN-QA',edBackup:'Backup',edDefect:'Guasto',edResolution:'Riparato',edTotal:'145.25',edAdvance:'20.25'});
 await env.context.submitEdit(formEvent());const call=env.calls.find(c=>c.method==='PUT'),p=JSON.parse(call.body);assert.equal(p.customer_id,'QA-C01');assert.equal(p.tracking_code,'TRK-QA');assert.equal(p.unknown_future_field,'keep');assert.equal(p.return_notes,'Restituito al banco');assert.equal(p.serial,'SER-UPDATED');assert.equal(p.quote_amount,150);assert.equal(p.state_id,600);assert.equal(p.total_amount,145.25);
 assert.ok(!Object.keys(p).some(key=>key.startsWith('pickup_')));
 assert.equal(env.node('pickupNow').dataset.id,'QA-R1');
 assert.equal(env.calls.some(c=>c.method==='POST'||c.windowUrl),false);
});
test('customer selection uses exact identity and all available contact fields',()=>{
 const env=appEnv(()=>({exists:false}));env.context.selectCustomerFromDropdown({id:'QA-C2',name:'Azienda QA',mobile:'0000000000',phone:'0000000001',email:'qa@example.test',city:'Città QA',vat_no:'00000000000',customer_type:'Azienda'});
 assert.equal(env.node('wzCustomerId').value,'QA-C2');assert.equal(env.node('wzCustomerType').value,'Azienda');assert.equal(env.node('wzPhone').value,'0000000001');assert.equal(env.node('wzVatNo').value,'00000000000');
});
test('PIN is absent from the table markup while edit action stays available',()=>{
 const env=appEnv();env.context.renderRepairsTable([{id:'QA-R',number:1,year:2026,pin:'SECRET-QA-NEVER-SHOW',customer_id:'QA-C',customer_name:'<img src=x onerror=alert(1)>',mobile:'0000000000',model:'Computer',device_category:'Computer',defect:'<script>bad</script>',total_amount:10,advance_amount:0,state_color:'red;visibility:hidden',state_name:'APERTA'}]);
 const markup=env.node('repairsTableBody').innerHTML;assert.ok(!markup.includes('SECRET-QA-NEVER-SHOW'));assert.ok(!markup.includes('<img src=x'));assert.ok(!markup.includes('<script>'));assert.ok(markup.includes('data-action="edit"'));assert.ok(!markup.includes('visibility:hidden'));
});
test('deleting requires a user confirmation; cancellation is a no-op',async()=>{
 const env=appEnv();env.context.confirm=()=>false;env.node('edId').value='QA-R';await env.context.deleteCurrentRepair();assert.equal(env.calls.length,0);
 env.context.confirm=()=>true;await env.context.deleteCurrentRepair();assert.ok(env.calls.some(c=>c.method==='DELETE'&&c.url==='/smartassist/api/repairs/QA-R'));
});
test('imported WhatsApp notices use the shop name for pickup only, without modifying metadata',async()=>{
 const legacy='Salve. La riparazione Nr. [ID_RPR_NO] è pronta per il ritiro. [SHOP_FISCAL_DESCR1]';
 const shop={name:'Assistenza & Città',sms_text:legacy};
 const row={number:31,year:2026,state_id:600,pickup_token:'demo',customer_name:'Demo',mobile:'3900000000'};
 const env=appEnv(url=>url.endsWith('/meta')?{shop,states:[]}:row);
 await env.context.loadMetadata();
 env.context.openShopModal();
 assert.equal(env.node('shSms').value,legacy.replace('[SHOP_FISCAL_DESCR1]','[SHOP]'));
 await env.context.openWhatsAppModal('R1',true);
 assert.equal(env.node('waMsg').value,'Salve. La riparazione Nr. 31/2026 è pronta per il ritiro. Assistenza & Città');
 assert.equal(shop.sms_text,legacy);
 assert.equal(env.calls.some(c=>c.method==='POST'||c.windowUrl),false);
 row.state_id=100;
 await env.context.openWhatsAppModal('R1');
 assert.match(env.node('waMsg').value,/31\/2026.*Assistenza & Città/);
 assert.doesNotMatch(env.node('waMsg').value,/pronta per il ritiro|SHOP_FISCAL/);
 shop.sms_text='[ SHOP ] · [shop_fiscal_descr1] · [nome] · [ID_RPR_NO]';
 await env.context.openWhatsAppModal('R1');
 assert.equal(env.node('waMsg').value,'Assistenza & Città · Assistenza & Città · Demo · 31/2026');
 shop.name='';
 shop.sms_text='Avviso. [SHOP_FISCAL_DESCR1]';
 await env.context.openWhatsAppModal('R1');
 assert.equal(env.node('waMsg').value,'Avviso.');
 shop.sms_text='[MODEL]';
 row.model='Computer [Pro]';
 await env.context.openWhatsAppModal('R1');
 env.context.sendWhatsApp();
 const link=env.calls.find(c=>c.windowUrl);
 assert.equal(new URL(link.windowUrl).searchParams.get('text'),'Computer [Pro]');
});
test('WhatsApp opens an encoded draft with no opener; it never sends automatically',()=>{
 const env=appEnv();fill(env,{waPhone:'+390000000000',waMsg:'Nota QA & dettaglio <test>'});env.context.sendWhatsApp();const call=env.calls.find(c=>c.windowUrl);assert.equal(call.windowUrl,'https://wa.me/390000000000?text=Nota%20QA%20%26%20dettaglio%20%3Ctest%3E');assert.equal(call.features,'noopener,noreferrer');
});
test('WhatsApp preserves international prefixes and distinguishes Italian mobile numbers beginning with 39',()=>{
 const {context}=appEnv();
 for(const raw of ['3900000000','+39 390 000 0000','0039 390 000 0000','393900000000']){
  assert.equal(context.normalizeWhatsAppPhone(raw),'393900000000');
 }
 assert.equal(context.normalizeWhatsAppPhone('+44 7700 900000'),'447700900000');
 for(const invalid of ['', '+', '123'])assert.equal(context.normalizeWhatsAppPhone(invalid),'');
});
test('invalid WhatsApp drafts never leave the workspace',()=>{
 for(const [phone,message] of [['123','Avviso'],['+393900000000','   '],['+393900000000','è'.repeat(350)]]){
  const env=appEnv();fill(env,{waPhone:phone,waMsg:message});
  env.context.sendWhatsApp();
  assert.ok(env.node('waFeedback').textContent.trim());
  assert.equal(env.calls.some(c=>c.windowUrl||c.method==='POST'),false);
 }
});
test('public legacy tracking requires full mobile parameter and exposes generic failure',()=>{
 const js=source('track.js'),html=source('track.html');assert.ok(html.includes('id="trackPhone"'));assert.ok(js.includes("JSON.stringify({ code: input, phone })"));assert.ok(js.includes("method: 'POST'"));assert.ok(!js.includes("'?phone='"));assert.ok(js.includes('Codice o recapito non valido'));assert.doesNotMatch(js,/resPin|\.pin\b/);
});
function authEnv(responder){
 const d=dom(),calls=[];const context={document:d.document,Headers,Response,AbortController,console,URL,URLSearchParams,setTimeout,clearTimeout,BirdeskCore:C,BirdeskWorkspace:{start:async()=>{},suspend(){},notify(){}},fetch:async(url,options)=>{calls.push({url,options});return responder(url,options);}};context.window=context;vm.createContext(context);vm.runInContext(source('auth.js'),context);return{...d,calls,context,auth:context.BirdeskAuth};
}
const authResponse=()=>new Response(JSON.stringify({user:{id:'QA-U1',name:'Tecnico QA',is_admin:false},csrf_token:'TEST-CSRF'}),{status:200,headers:{'Content-Type':'application/json'}});
test('authenticated mutations attach in-memory CSRF and same-origin cookies',async()=>{
 const env=authEnv((url)=>url==='/birdesk/v1/auth/me'?authResponse():new Response('{}',{status:200}));await env.auth.boot();await env.auth.request('/smartassist/api/repairs','POST',{model:'QA'});
 const sent=env.calls.at(-1);assert.equal(sent.options.headers.get('X-CSRF-Token'),'TEST-CSRF');assert.equal(sent.options.credentials,'same-origin');assert.equal(sent.options.cache,'no-store');assert.equal(sent.options.headers.get('Content-Type'),'application/json');assert.equal(JSON.parse(sent.options.body).model,'QA');
 assert.doesNotMatch(source('auth.js'),/(localStorage|sessionStorage)\s*\./);
});
test('cross-origin API requests are refused before any network call',async()=>{
 const env=authEnv(()=>authResponse());await assert.rejects(env.auth.fetch('https://outside.example.test/steal'));await assert.rejects(env.auth.fetch('//outside.example.test/steal'));await assert.rejects(env.auth.fetch('/\\outside.example.test/steal'));await assert.rejects(env.auth.fetch('/\noutside.example.test/steal'));assert.equal(env.calls.length,0);
});
test('401 expires the workspace and removes authenticated state',async()=>{
 const env=authEnv(url=>url.includes('/auth/me')?authResponse():new Response('{"error":"unauthorized"}',{status:401}));await env.auth.boot();assert.ok(env.auth.authenticated);await assert.rejects(env.auth.request('/birdesk/v2/devices'));assert.equal(env.auth.authenticated,false);assert.equal(env.auth.user,null);assert.equal(env.node('workspace').hidden,true);
});
test('403 remains visible without erasing a valid account session',async()=>{
 const env=authEnv(url=>url.includes('/auth/me')?authResponse():new Response('{"error":"forbidden"}',{status:403}));await env.auth.boot();await assert.rejects(env.auth.request('/birdesk/v1/users'),/non è autorizzato/);assert.equal(env.auth.authenticated,true);
});
test('responses from a previous login cannot render after logout',async()=>{
 let resolve;const env=authEnv(url=>url.includes('/auth/me')?authResponse():new Promise(r=>resolve=r));await env.auth.boot();const pending=env.auth.request('/birdesk/v2/devices');env.auth.showLogin();resolve(new Response('[]',{status:200}));await assert.rejects(pending,/sessione precedente/);
});
test('MFA challenge carries only challenge and code on second login',async()=>{
 let stage=0;const env=authEnv((url,options)=>{if(url.includes('/auth/me'))return new Response('{}',{status:401});stage++;return stage===1?new Response(JSON.stringify({mfa_required:true,challenge:'QA-CHALLENGE'}),{status:200}):authResponse();});await env.auth.boot();fill(env,{username:'QA',password:'fake-password-for-test'});await env.node('loginForm').listeners.submit(formEvent());assert.equal(env.node('password').value,'');assert.equal(env.node('mfaFields').hidden,false);env.node('loginCode').value='123456';await env.node('loginForm').listeners.submit(formEvent());const body=JSON.parse(env.calls.at(-1).options.body);assert.deepEqual(body,{challenge:'QA-CHALLENGE',code:'123456'});assert.equal(env.auth.authenticated,true);
});

test('billing actions wait for a closed, device-verified, nonzero session',()=>{
 const s={state:'closed',verification:'native',actual_seconds:120,billing_status:'draft'};
 assert.equal(C.canEditBilling(s),true);
 for(const change of [{state:'active'},{state:'requested'},{verification:'pending'},{actual_seconds:0},{billing_status:'confirmed'},{export_id:'QA-export'}])assert.equal(C.canEditBilling({...s,...change}),false);
 assert.equal(C.verificationLabel({verification:'native'}),'Verificato dal dispositivo');assert.equal(C.verificationLabel({verification:'pending'}),'In attesa');
});
test('wizard field labels do not get inherited from other groups',()=>{
 const html=source('index.html');
 for(const [field,label] of [['wzBrand','Marca'],['wzQuote','Preventivo indicativo'],['wzDefect','Difetto / Anomalia'],['wzBackup','DATI DA SALVARE']]){
  const match=html.match(new RegExp('<label[^>]*for="'+field+'"[^>]*>([^<]*)</label>'));
  assert.ok(match,field);assert.ok(match[1].includes(label),field);
 }
 assert.doesNotMatch(html,/for="([^"]+)" for="\1"/);
 for(const field of ['wzPin','edPin'])assert.ok(html.includes('data-target="'+field+'"'));
});

test('interventions page is default, remote and workshop reports have separate views, and repair filters are available',()=>{
 const html=source('index.html'),ws=source('workspace.js');
 const navMatches=[...html.matchAll(/data-view="([^"]+)"[^>]*class="([^"]*)"/g)];
 assert.deepEqual(navMatches.map(m=>m[1]),['repairs','customers','remote','reports']);
 assert.ok(navMatches[0][2].includes('active'));
 assert.ok(!navMatches[3][2].includes('active'));
 assert.match(ws,/let view\s*=\s*'repairs'/);
 assert.match(ws,/\['repairs','customers','remote','reports','security'\]\.includes\(desired\)\s*\?\s*desired\s*:\s*'repairs'/);
 assert.doesNotMatch(ws,/BirdeskInbox\.load\(/);
 for(const id of ['nameFilter','phoneFilter','categoryFilter','dateFromFilter','dateToFilter','pageSizeSelect','repairsPrevTop','repairsNextTop','repairsPrevBottom','repairsNextBottom']){
  assert.ok(html.includes('id="'+id+'"'),id);
 }
 assert.match(html,/<option value="25" selected>25 per pagina<\/option>/);
 assert.match(html,/<option value="50">50 per pagina<\/option>/);
 assert.match(html,/<option value="100">100 per pagina<\/option>/);
});

test('repairs query sends name, phone, limit=25 default, selectable 50/100, and pagination offset',async()=>{
 const d=dom(),calls=[];
 const mockHeader=(n)=>({get:k=>k.toLowerCase()==='x-total-count'?String(n):null});
 const context={...d,document:d.document,URLSearchParams,BirdeskCore:C,BirdeskWorkspace:{openModal(){},closeModal(){},switchView(){}},BirdeskAuth:{fetch:async(url)=>{calls.push(url);return{ok:true,headers:mockHeader(120),json:async()=>[{id:'R1',number:1,year:2026,customer_id:'C1',customer_name:'Mario Rossi',mobile:'3331234567',phone:'0565111222',device_category:'Computer',model:'PC',defect:'Test',total_amount:0,advance_amount:0,state_color:'#3b82f6',state_name:'APERTA'}]};}},console:{warn(){},error(){}},alert(){},confirm:()=>true,setTimeout,clearTimeout,Option:function(t,v){return{text:t,value:v};}};
 context.window=context;vm.createContext(context);vm.runInContext(source('app.js'),context);
 d.node('pageSizeSelect').value='25';
 d.node('nameFilter').value='Mario Rossi';
 d.node('phoneFilter').value='3331234567';
 await context.loadRepairs();
 assert.ok(calls.at(-1).includes('name=Mario+Rossi'));
 assert.ok(calls.at(-1).includes('phone=3331234567'));
 assert.ok(calls.at(-1).includes('limit=25'));
 assert.ok(calls.at(-1).includes('offset=0'));
 context.changeRepairsPage(1);
 await new Promise(r=>setImmediate(r));
 assert.ok(calls.at(-1).includes('limit=25'));
 assert.ok(calls.at(-1).includes('offset=25'));
 d.node('pageSizeSelect').value='50';
 await context.loadRepairs();
 assert.ok(calls.at(-1).includes('limit=50'));
 assert.ok(calls.at(-1).includes('offset=0'));
 d.node('pageSizeSelect').value='100';
 await context.loadRepairs();
 assert.ok(calls.at(-1).includes('limit=100'));
 assert.ok(d.node('repairsTableBody').innerHTML.includes('0565111222'));
 for(const pickup of ['pending','overdue']){
  d.node('stateFilter').value='pickup-'+pickup;
  await context.loadRepairs();
  const query=new URL(calls.at(-1),'https://example.invalid').searchParams;
  assert.equal(query.get('pickup'),pickup);
  assert.equal(query.has('state'),false);
  assert.equal(query.get('offset'),'0');
  assert.equal(query.get('limit'),'100');
  assert.equal(query.get('name'),'Mario Rossi');
  context.changeRepairsPage(1);
  await new Promise(r=>setImmediate(r));
  assert.ok(calls.at(-1).includes('pickup='+pickup));
  assert.ok(calls.at(-1).includes('offset=100'));
 }
});

test('customers use filtered server totals, jump directly to a page and reset every filter',async()=>{
 const env=appEnv(),calls=[];
 env.context.URLSearchParams=URLSearchParams;
 const {context,node}=env;
 const row={id:'DEMO-1',name:'Demo',mobile:'000',total_repairs:4,has_remote:false,duplicate_group:'D001'};
 context.BirdeskAuth.fetch=async url=>{
  calls.push(new URL(url,'http://fixture.test').searchParams);
  return {ok:true,headers:{get:()=> '21406'},json:async()=>[row]};
 };
 node('custPageSize').value='100';
 await context.loadCustomers();
 assert.match(node('custCountLabel').textContent,/21[.]406/);
 assert.equal(node('custJump').max,'215');
 await context.goToCustomerPage(215,'Top');
 assert.equal(calls.at(-1).get('offset'),'21400');
 assert.equal(node('custNextBottom').disabled,true);
 assert.equal(node('custPrevTop').disabled,false);
 fill(env,{custSearchInput:'Demo',custCity:'Città',custPhone:'+39 012345',custEmail:'lab.example',custType:'Azienda',custRepairs:'true',custRemote:'false',custDuplicateGroup:'*',custSort:'recent'});
 await context.loadCustomers();
 assert.deepEqual(Object.fromEntries(calls.at(-1)),{q:'Demo',city:'Città',phone:'+39 012345',email:'lab.example',customer_type:'Azienda',has_repairs:'true',has_remote:'false',duplicate_group:'*',sort:'recent',limit:'100',offset:'0'});
 assert.match(node('customersTableBody').innerHTML,/D001/);
 node('custDuplicateGroup').value='???';
 await context.loadCustomers();
 assert.equal(calls.length,3);
 assert.match(node('custCountLabel').textContent,/D001/);
 context.resetCustomerFilters(false);
 await context.loadCustomers();
 assert.deepEqual(Object.fromEntries(calls.at(-1)),{limit:'100',offset:'0'});
});

test('customer pages ignore stale responses and recover when the last page disappears',async()=>{
 const {context,node}=appEnv();
 context.URLSearchParams=URLSearchParams;
 let stale;
 const answer=(total,items)=>({ok:true,headers:{get:()=>String(total)},json:async()=>items});
 const row={id:'CURRENT',name:'Demo',mobile:'000',total_repairs:0};
 context.BirdeskAuth.fetch=async url=>url.includes('older')?new Promise(r=>stale=r):answer(51,[row]);
 node('custSearchInput').value='older';
 const pending=context.loadCustomers();
 node('custSearchInput').value='current';
 await context.loadCustomers();
 stale(answer(3,[{...row,id:'STALE'}]));await pending;
 assert.match(node('customersTableBody').innerHTML,/CURRENT/);
 assert.doesNotMatch(node('customersTableBody').innerHTML,/STALE/);
 let offsets=[];
 context.BirdeskAuth.fetch=async url=>{
  const offset=new URL(url,'http://fixture.test').searchParams.get('offset');
  offsets.push(offset);return answer(45,offset==='50'?[]:[row]);
 };
 await context.goToCustomerPage(3,'Top');
 assert.deepEqual(offsets,['50','25']);
 assert.equal(node('custJump').value,'2');
 assert.equal(node('custNextTop').disabled,true);
});

test('theme toggle and neutral branding exist across workspace, auth and track without storage in auth.js',()=>{
 const html=source('index.html'),trackHtml=source('track.html'),auth=source('auth.js'),theme=source('theme.js');
 assert.ok(html.includes('/smartassist/theme.js'));
 assert.ok(trackHtml.includes('/smartassist/theme.js'));
 assert.ok(html.includes('data-theme-toggle'));
 assert.ok(trackHtml.includes('data-theme-toggle'));
 assert.ok(auth.includes('data-theme-toggle'));
 assert.ok(auth.includes('/smartassist/assets/smartassist-icon.svg') && html.includes('id="shopBrand"'));
 assert.doesNotMatch(auth+html+trackHtml,/bisped|birdesk-wordmark/i);
 assert.match(theme,/bisped-theme/);
 assert.doesNotMatch(auth.replace(/\/\*[\s\S]*?\*\//g,''),/localStorage|sessionStorage/);
});

test('first-run store setup creates local admin and exposes autonomous capabilities',async()=>{
 let stage=0;
 const env=authEnv((url,options)=>{
  stage++;
  if(url==='/birdesk/v1/auth/me'&&stage===1){
   return new Response(JSON.stringify({error:'setup_required',setup_required:true,capabilities:{vps_auth_required:false,store_mode:'standalone'}}),{status:401,headers:{'Content-Type':'application/json'}});
  }
  if(url==='/birdesk/v1/auth/setup'){
   const payload=JSON.parse(options.body);
   assert.equal(payload.username,'titolare');
   assert.equal(payload.password,'PasswordNegozio1!');
   return new Response(JSON.stringify({authenticated:true,user:{id:'U1',name:'titolare',is_admin:true},csrf_token:'CSRF-SETUP',capabilities:{vps_auth_required:false,store_mode:'standalone'}}),{status:200,headers:{'Content-Type':'application/json'}});
  }
  return new Response('{}',{status:500});
 });
 await env.auth.boot();
 assert.equal(env.auth.authenticated,false);
 assert.equal(env.auth.capabilities.vps_auth_required,false);
 assert.ok(env.node('authScreen').innerHTML.includes('setupForm'));
 fill(env,{setupUser:'titolare',setupPassword:'PasswordNegozio1!',setupPasswordConfirm:'PasswordNegozio1!'});
 await env.node('setupForm').listeners.submit(formEvent());
 assert.equal(env.auth.authenticated,true);
 assert.equal(env.auth.user.name,'titolare');
});

test('store archive and server options controls exist in workspace without unsafe inline code',()=>{
 const ws=source('workspace.js');
 assert.ok(ws.includes('/store/info'));
 assert.ok(ws.includes('/store/export'));
 assert.ok(ws.includes('/store/import-archive'));
 assert.ok(ws.includes('/store/mode'));
 assert.ok(ws.includes('/store/options'));
 assert.doesNotMatch(ws,/\son(?:click|input|change|submit)=|eval\(|new Function/);
});

test('bilingual IT/EN toggles, i18n module, and workspace preferences behave deterministically',()=>{
 const html=source('index.html'),trackHtml=source('track.html'),auth=source('auth.js');
 assert.ok(html.includes('/smartassist/i18n.js'));
 assert.ok(trackHtml.includes('/smartassist/i18n.js'));
 assert.ok(html.includes('data-lang-toggle'));
 assert.ok(trackHtml.includes('data-lang-toggle'));
 assert.ok(auth.includes('data-lang-toggle'));
 assert.ok(html.includes('id="optionsButton"'));
 const i18n=require('../i18n.js');
 assert.equal(i18n.normalizeLang('en-US'),'en');
 assert.equal(i18n.normalizeLang('it-IT'),'it');
 i18n.set('en',false);
 assert.equal(i18n.get(),'en');
 assert.equal(i18n.t('nav_repairs'),'Interventions');
 assert.equal(i18n.stateName(100),'Open / Checked In');
 i18n.set('it',false);
 assert.equal(i18n.get(),'it');
 assert.equal(i18n.t('nav_repairs'),'Interventi');
 assert.equal(i18n.stateName(100),'Aperta / In Carico');
});

test('logout rejects JSON that finishes after headers, including cloned responses', async()=>{
 for(const cloned of [false,true]){
  let body;
  const stream=new ReadableStream({start(controller){body=controller;}});
  const env=authEnv(url=>url.includes('/auth/me')?authResponse():new Response(stream,{headers:{'Content-Type':'application/json'}}));
  await env.auth.boot();
  const response=await env.auth.fetch('/smartassist/api/repairs');
  const pending=(cloned?response.clone():response).json();
  env.auth.showLogin();
  body.enqueue(new TextEncoder().encode('[{"customer_name":"Old operator record"}]'));body.close();
  await assert.rejects(pending,/sessione precedente/);
  assert.equal(env.auth.authenticated,false);
 }
});
test('authenticated fetch refuses redirects and does not send a referrer',async()=>{
 const env=authEnv(()=>authResponse());await env.auth.boot();await env.auth.request('/birdesk/v2/devices');
 assert.equal(env.calls.at(-1).options.redirect,'error');
 assert.equal(env.calls.at(-1).options.referrerPolicy,'no-referrer');
});
test('password policy counts Unicode characters while bounding encoded bytes',()=>{
 assert.equal(C.validPassword('long-test-password'),true);
 assert.equal(C.validPassword('a'.repeat(9)),false);
 assert.equal(C.validPassword('a'.repeat(10)),true);
 assert.equal(C.validPassword('a'.repeat(72)),true);
 assert.equal(C.validPassword('a'.repeat(73)),false);
 assert.equal(C.validPassword('😊'.repeat(10)),true);
 assert.equal(C.validPassword('😊'.repeat(19)),false);
});
test('desktop app mode hides customer portal link and renders remember checkbox cleanly',async()=>{
 const messages=[];
 const d=dom();
 const context={
  document:d.document,
  Headers,Response,AbortController,console,URL,URLSearchParams,setTimeout,clearTimeout,
  BirdeskCore:C,
  BirdeskWorkspace:{start:async()=>{},suspend(){},notify(){}},
  chrome:{webview:{postMessage:m=>messages.push(JSON.parse(m))}},
  fetch:async()=>new Response('{}',{status:401})
 };
 context.window=context;
 vm.createContext(context);
 vm.runInContext(source('auth.js'),context);
 context.BirdeskAuth.showLogin();
 const markup=d.node('authScreen').innerHTML;
 assert.ok(markup.includes('id="loginRemember"'));
 assert.ok(!markup.includes('Portale clienti'));
 assert.doesNotMatch(source('auth.js'),/(localStorage|sessionStorage)/);
});
test('rapid repair form submissions result in one creation request',async()=>{
 let resolve;
 const env=appEnv((url,options)=>options.method==='POST'?new Promise(r=>resolve=r):url.endsWith('/stats')?{}:[]);
 fill(env,{wzName:'Test customer',wzMobile:'00000000',wzModel:'Test device',wzDefect:'Test fault'});
 const first=env.context.submitWizard(formEvent());
 const second=env.context.submitWizard(formEvent());
 assert.equal(env.calls.filter(c=>c.method==='POST').length,1);
 resolve({id:'R-TEST'});await Promise.all([first,second]);
});
test('invalid money never silently becomes zero or negative repair charges',async()=>{
 for(const amount of ['-2','NaN','Infinity','12.345']){
  const env=appEnv();fill(env,{wzName:'Test',wzMobile:'00000000',wzModel:'Test device',wzDefect:'Fault',wzQuote:amount});
  await env.context.submitWizard(formEvent());
  assert.equal(env.calls.filter(c=>c.method==='POST').length,0,amount);
  assert.ok(env.calls.some(c=>c.alert),amount);
 }
});
test('editing different repairs ignores a slower previous detail response',async()=>{
 let resolveOld;
 const record=id=>({id,number:1,year:2026,customer_name:id,mobile:'00000000',model:'Test',defect:'Fault',total_amount:0,advance_amount:0});
 const env=appEnv(url=>url.endsWith('/OLD')?new Promise(r=>resolveOld=r):record('NEW'));
 const old=env.context.openEditModal('OLD');await env.context.openEditModal('NEW');
 resolveOld(record('OLD'));await old;
 assert.equal(env.node('edId').value,'NEW');
});
test('submission guard is re-entrant safe and restores originally disabled controls',()=>{
 const buttons=[{disabled:false},{disabled:true}];
 const form={querySelectorAll:()=>buttons,setAttribute(){},removeAttribute(){}};
 const finish=C.beginSubmission(form);assert.ok(finish);assert.equal(C.beginSubmission(form),null);assert.ok(buttons.every(x=>x.disabled));
 finish();finish();assert.deepEqual(buttons.map(x=>x.disabled),[false,true]);
 assert.ok(C.beginSubmission(form));
});

test('logout immediately hides records while server invalidation is still pending',async()=>{
 let finishLogout;
 const env=authEnv(url=>url.includes('/auth/me')?authResponse():new Promise(r=>finishLogout=r));await env.auth.boot();
 const pending=env.auth.logout();
 assert.equal(env.auth.authenticated,false);assert.equal(env.node('workspace').hidden,true);assert.equal(env.node('loginForm').hidden,true);
 finishLogout(new Response('{}',{status:200}));await pending;
 assert.equal(env.auth.authenticated,false);
});
test('a failed server logout keeps records hidden and exposes an explicit retry',async()=>{
 const env=authEnv(url=>url.includes('/auth/me')?authResponse():Promise.reject(new TypeError('network')));await env.auth.boot();await env.auth.logout();
 assert.equal(env.auth.authenticated,false);assert.equal(env.node('workspace').hidden,true);
 assert.match(env.node('loginError').textContent,/non ha confermato/);
 assert.equal(env.node('created').textContent,'Riprova disconnessione');
});
