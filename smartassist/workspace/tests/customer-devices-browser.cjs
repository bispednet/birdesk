// Isolated synthetic address book. No native desktop, shop server or credentials.
'use strict';
const assert = require('node:assert/strict');

module.exports = async function customerDevices({context,base,check}) {
  const page = await context.newPage();
  page.setDefaultTimeout(4500);
  const errors = [], writes = [], rows = [
    {id:'C1',name:'Alpha Demo',customer_type:'Privato',mobile:'00000000'},
    {id:'C2',name:'Beta Demo',customer_type:'Privato',mobile:'00000001'}
  ];
  const links = new Map();
  const el = selector => page.locator(selector);
  const click = selector => el(selector).click();
  const linked = id => [...links.values()].filter(d => d.customer_id === id);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*',async route=>{
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    if(url.origin!==base) return route.abort();
    const reply = (json,status=200) => route.fulfill({json,status});
    if(path==='/birdesk/v1/auth/me')return reply({
      user:{id:'T1',name:'Demo',is_admin:false},csrf_token:'synthetic',
      capabilities:{store_mode:'standalone',vps_auth_required:false}
    });
    if(path==='/smartassist/api/meta')return reply({shop:{name:'Demo'},states:[],suggestions:{}});
    if(path==='/smartassist/api/stats')return reply({});
    if(path==='/smartassist/api/repairs')return reply([]);
    if(path==='/smartassist/api/customers')return route.fulfill({
      json:rows.map(r=>({...r,has_remote:linked(r.id).length>0})),headers:{'X-Total-Count':'2'}
    });
    if(path.startsWith('/smartassist/api/customers/'))return reply(rows.find(r=>path.endsWith('/'+r.id)));
    if(/^\/birdesk\/v2\/customers\/C\d\/devices$/.test(path))return reply(linked(path.split('/')[4]));
    if(path.startsWith('/birdesk/v2/devices/')){
      const id=path.split('/')[4], old=links.get(id);
      if(req.method()==='GET')return reply(old);
      const data=req.postDataJSON();
      writes.push({id,...data});
      if(old?.customer_id && data.customer_id!==old.customer_id && old.revision!==data.expected_revision)
        return reply({error:'changed'},409);
      const link={id,customer_id:data.customer_id,revision:(old?.revision||0)+1,
        customer_name:rows.find(r=>r.id===data.customer_id)?.name};
      links.set(id,link);
      return reply(link);
    }
    if(path==='/birdesk/v2/reports')return reply({summary:{},entries:[],by_customer:[],by_technician:[]});
    if(req.method()!=='GET') { errors.push('Unexpected write'); return route.abort(); }
    return route.fallback();
  });
  try {
    await check('Store device links are explicit, survive navigation and never send the Lite password',async()=>{
      await page.goto(base+'/smartassist/#customers');
      await click('[data-customer-edit="C1"]');
      assert.equal(await el('#customersTableBody [data-action="open-remote"]').count(),0);
      await el('#customerDeviceId').evaluate(input=>{
        const clip=new DataTransfer();
        clip.setData('text/plain','birdesk · ID: 123 456 789\r\nPassword: synthetic-ignore');
        input.dispatchEvent(new ClipboardEvent('paste',{cancelable:true,bubbles:true,clipboardData:clip}));
      });
      assert.equal(await el('#customerDeviceId').inputValue(),'123456789');
      assert.equal(writes.length,0);
      await click('#customerDeviceLinks [data-link-device]');
      await el('#customerDeviceLinks [data-use-device]').waitFor();
      assert.deepEqual(writes,[{id:'123456789',customer_id:'C1'}]);
      await click('#customerRemote');
      await page.waitForFunction(()=>document.querySelector('#remoteId').value==='123456789');
      await el('#remoteId').fill('987654321');
      await click('#launchDeviceLinks [data-link-device]');
      await el('#launchDeviceLinks [data-use-device]').nth(1).waitFor();
      await click('#returnSource');
      await click('#customersTableBody [data-action="open-remote"]');
      await el('#launchDeviceLinks [data-use-device]').nth(1).waitFor();
      assert.equal(await el('#remoteId').inputValue(),'');
      await click('#launchDeviceLinks [data-use-device]:has-text("123456789")');
      assert.equal(await el('#remoteId').inputValue(),'123456789');
      assert.equal(await page.evaluate(()=>window.viewerLinks?.length||0),0);
      await click('#returnSource');
    });
    await check('Store asks before moving or unlinking an ID and keeps other IDs separate',async()=>{
      await click('[data-customer-edit="C2"]');
      await el('#customerDeviceId').fill('123456789');
      page.once('dialog',d=>d.dismiss());
      await click('#customerDeviceLinks [data-link-device]');
      await page.waitForFunction(()=>!document.querySelector('#customerDeviceLinks [data-link-device]').disabled);
      assert.equal(linked('C1').length,2);
      page.once('dialog',d=>d.accept());
      await click('#customerDeviceLinks [data-link-device]');
      await el('#customerDeviceLinks [data-use-device]').waitFor();
      assert.deepEqual(writes.at(-1),{id:'123456789',customer_id:'C2',expected_revision:1});
      page.once('dialog',d=>d.accept());
      await click('#customerDeviceLinks [data-unlink-device]');
      await el('#customerDeviceLinks [data-use-device]').waitFor({state:'detached'});
      assert.deepEqual(writes.at(-1),{id:'123456789',customer_id:null,expected_revision:2});
      assert.equal(linked('C1').length,1);
      assert.equal(linked('C2').length,0);
      assert.deepEqual(errors,[]);
    });
  } finally { await page.close(); }
};
