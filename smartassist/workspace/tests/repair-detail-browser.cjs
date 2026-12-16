// Read-only synthetic tickets. Do not send writes, print or launch external handlers.
'use strict';
const assert = require('node:assert/strict');

module.exports = async function repairDetailBrowser({context, base, check}) {
  const demo = await context.browser().newContext({
    locale:'it-IT', timezoneId:'America/New_York', colorScheme:'dark', viewport:{width:1440, height:1100}
  });
  const page = await demo.newPage();
  const api = '/smartassist/api/repairs', errors = [];
  const row = {
    id:'RD1', number:7051, year:2026, tracking_code:'Z00000UX007051X', state_id:600, state_color:'#1ea66b',
    customer_id:'Demo1', customer_name:'Studio Demo', customer_type:'Azienda', mobile:'00000000', email:'demo@example.test',
    device_category:'Computer', brand:'Notebook', model:'Serie X', serial:'DEMO-SN-2026', accessories:'Alimentatore',
    created_at:'2026-12-10 09:00:00', updated_at:'2026-12-15 10:35:10.000000000',
    quote_amount:110, total_amount:105.50, advance_amount:20.30, pin_present:true,
    backup_data:'Documenti e archivio foto', defect:'Il sistema non si avvia. Salvare i dati prima del ripristino.'
  };
  const secret = 'PIN-TEST-ONLY';
  const items = [{name:'Ripristino sistema operativo',amount_cents:7000,kind:'service'},
    {name:'RAM 16 GB',amount_cents:3550,kind:'part'}];
  const ticket = {...row, pin:secret, resolution:'Sostituito il modulo RAM. Ripristino completato e dati verificati.',
    return_notes:'Restituire anche l’alimentatore.', work_items:items, pickup_token:'demo',
    history:[
      {at:row.updated_at, actor_name:'Tecnico Demo', from_state_id:300, state_id:600, work_items:items, total_cents:10550},
      {at:'2026-12-14 08:15:00', actor_name:'Tecnico Demo', from_state_id:400, state_id:300},
      {at:'2026-12-12 11:15:00', actor_name:'Operatore Demo', from_state_id:300, state_id:400, part_name:'RAM DDR4 16 GB'},
      {at:'2026-12-11 13:15:00', actor_name:'Operatore Demo', from_state_id:100, state_id:300},
      {at:row.created_at, actor_name:'Operatore Demo', from_state_id:null, state_id:100}
    ]
  };
  const old = {...row, id:'RD2', number:7050, state_id:400, total_amount:0, pin_present:false, state_color:'#ee9800'};
  const el = selector => page.locator(selector);
  const number = el('[data-repair-id="RD1"] .ticket-number');
  const dialog = el('#repairDetailModal');
  const clean = async() => {
    await dialog.waitFor({state:'hidden'});
    assert.equal(await dialog.innerHTML(),'');
  };
  const opened = () => el('#repairDetailEdit').waitFor();
  const show = () => el('#repairDetailReveal').click();
  const noSecret = async() => assert.ok(!(await dialog.innerHTML()).includes(secret));
  page.setDefaultTimeout(6000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    if (url.origin !== base || req.method() !== 'GET') {
      errors.push('Unexpected request');
      return route.abort();
    }
    const reply = json => route.fulfill({json});
    if (path === '/birdesk/v1/auth/me') return reply({
      user:{id:'T1',name:'Tecnico Demo',is_admin:false},csrf_token:'synthetic',
      capabilities:{store_mode:'standalone',vps_auth_required:false}
    });
    if (path === '/smartassist/api/meta') return reply({
      shop:{name:'Laboratorio Demo'},states:[100,200,300,400,500,600,700,900].map(id=>({id})),suggestions:{}
    });
    if (path === '/smartassist/api/repair-prices') return reply({revision:1,items:items});
    if (path === api) return route.fulfill({json:[row,old],headers:{'X-Total-Count':'2'}});
    if (path === api + '/RD1') return reply(ticket);
    if (path === api + '/RD2') return reply(old);
    return route.fallback();
  });
  try {
    await check('device cell opens a read-only ticket with Rome history, parts, charges and a masked PIN',async()=>{
      await page.goto(base+'/smartassist/#repairs');
      await el('[data-repair-id="RD1"] td:nth-child(4)').click();
      await opened();
      assert.equal(await dialog.locator('input,select,textarea,[contenteditable]').count(),0);
      assert.equal(await el('#editModal').isVisible(),false);
      await noSecret();
      const contents = await dialog.innerText();
      for (const value of [row.customer_name,row.serial,row.accessories,row.defect,row.backup_data,
        ticket.resolution,ticket.return_notes,'85,20','70,00','35,50','RAM DDR4 16 GB','Operatore Demo']) {
        assert.ok(contents.includes(value),value);
      }
      const history = el('.rd-timeline > li');
      assert.equal(await history.count(),5);
      assert.match(await history.first().innerText(),/Assistenza · Ripristino sistema operativo/);
      assert.match(await history.first().innerText(),/Ricambio · RAM 16 GB/);
      assert.match(await history.first().innerText(),/15\/12\/2026 · 10:35/);
      assert.match(await history.last().innerText(),/10\/12\/2026 · 09:00/);
      if (process.env.BIRDESK_REPAIR_DETAIL_PREVIEW) {
        await page.evaluate(async () => {await document.fonts.ready;});
        await page.screenshot({path:process.env.BIRDESK_REPAIR_DETAIL_PREVIEW,animations:'disabled'});
      }
      await show();
      assert.ok(await el('#repairDetailPin').textContent() === secret);
      await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
      await noSecret();
      await show();
      await page.keyboard.press('Escape');
      await clean();
      assert.ok(await number.evaluate(node=>document.activeElement===node));
    });
    await check('ticket number supports keyboard, confirmation stays separate, and edit is explicit',async()=>{
      await number.press('Enter');
      await opened();
      await el('#repairDetailHandover').click();
      await clean();
      await el('#handoverModal.active').waitFor();
      await page.keyboard.press('Escape');
      await el('[data-repair-id="RD1"] .pin-tag').click();
      await opened();
      await noSecret();
      await el('#repairDetailEdit').click();
      await clean();
      await el('#editModal.active').waitFor();
      assert.equal(await el('#edId').inputValue(),row.id);
      assert.equal(await el('#edPin').getAttribute('type'),'password');
      await page.keyboard.press('Escape');
    });
    await check('counter actions open a receipt preview and a WhatsApp draft without printing or sending',async()=>{
      await number.click();
      await opened();
      await el('#repairDetailPrint').click();
      await clean();
      await el('#doubleReceiptModal.active').waitFor();
      assert.match(await el('#doubleReceiptContent').innerText(),/7051/);
      await page.keyboard.press('Escape');
      await number.click();
      await opened();
      await el('#repairDetailWhatsApp').click();
      await clean();
      await el('#waModal.active').waitFor();
      assert.match(await el('#waMsg').inputValue(),/7051/);
      assert.ok(!(await el('#waMsg').inputValue()).includes(secret));
      await page.keyboard.press('Escape');
    });
    await check('a new wait cycle shows only current parts beside the PIN and retains previous ones in history',async()=>{
      old.history = [
        {at:'2026-12-15 10:00:00',state_id:400,from_state_id:400,part_name:'GPU'},
        {at:'2026-12-14 08:00:00',state_id:400,from_state_id:300,part_name:'CPU'},
        {at:'2026-12-13 08:00:00',state_id:300,from_state_id:400},
        {at:'2026-12-12 08:00:00',state_id:400,from_state_id:300,part_name:'SSD'}
      ];
      await el('[data-repair-id="RD2"] .ticket-number').click();
      await opened();
      assert.match(await el('.rd-grid').innerText(),/CPU · GPU/);
      assert.doesNotMatch(await el('.rd-grid').innerText(),/SSD/);
      assert.match(await el('.rd-timeline').innerText(),/SSD/);
      assert.match(await el('.rd-amounts').innerText(),/Acconto eccedente/);
      await el('#repairDetailPart').click();
      await clean();
      await el('#flowPart').waitFor();
      assert.equal(await el('#flowPart').inputValue(),'');
      await page.keyboard.press('Escape');
      delete old.history;
    });
    await check('closing during a slow lookup cannot replace the next ticket',async()=>{
      const request = new Promise(resolve => {
        page.route('**/smartassist/api/repairs/RD1',route => { resolve(route); },{times:1});
      });
      await number.click();
      await dialog.locator('[role=status]').waitFor();
      const pending = await request;
      await page.keyboard.press('Escape');
      await clean();
      await el('[data-repair-id="RD2"] .ticket-number').click();
      await opened();
      await pending.fulfill({json:ticket});
      assert.match(await el('#repairDetailTitle').innerText(),/7050/);
      assert.equal(await el('#repairDetailReveal').count(),0);
      await page.keyboard.press('Escape');
      await clean();
    });
    await check('older tickets, mobile width and untrusted notes remain readable and logout clears the ticket',async()=>{
      await page.evaluate(()=>BirdeskTheme.set('light'));
      await el('[data-repair-id="RD2"] .ticket-number').click();
      await opened();
      assert.ok(await el('#repairDetailPart').isVisible());
      assert.equal(await el('#repairDetailReveal').count(),0);
      assert.match(await dialog.innerText(),/Nessuna variazione/);
      await dialog.locator('.modal-close').click();
      await clean();
      ticket.defect = 'PIN: '+secret+' <demo-note> '+ 'M'.repeat(200);
      ticket.history[2].part_name = '<demo-part> RAM';
      await page.setViewportSize({width:360,height:720});
      await number.click();
      await opened();
      await noSecret();
      assert.equal(await dialog.locator('demo-note,demo-part').count(),0);
      assert.ok((await dialog.innerText()).includes('<demo-part> RAM'));
      assert.ok(await el('#repairDetailContent').evaluate(node=>node.scrollWidth<=node.clientWidth+1));
      await show();
      assert.ok((await el('.rd-task').textContent()).includes(secret));
      await page.evaluate(()=>BirdeskAuth.showLogin());
      await clean();
      assert.deepEqual(errors,[]);
    });
  } finally { await demo.close(); }
};
