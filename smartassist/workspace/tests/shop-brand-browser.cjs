// Local synthetic shop, no real contacts, external requests or print jobs.
'use strict';
const assert = require('node:assert/strict');

module.exports = async function shopBrandBrowser({context,base,check}) {
  const ui=await context.browser().newContext({locale:'it-IT',viewport:{width:1366,height:850}});
  const page=await ui.newPage();
  const el=selector=>page.locator(selector);
  const errors=[], writes=[];
  let publicPage=false,identityRequests=0;
  const ticket={id:'A',number:42,year:2026,customer_id:'C1',customer_name:'Fixture',device_category:'Notebook',
    customer_type:'Privato',mobile:'00000000',created_at:'2026-12-10',updated_at:'2026-12-10T12:15:00Z',
    workflow:{parts:[],events:[]},state_id:600,pickup_token:'synthetic',tracking_code:'Q7HU2TR89VJSVVT'};
  let shop={name:'Laboratorio demo',vat:'TEST',address:'Via esempio 1',phone:'000000',email:'info@example.test',
    whatsapp_templates:{},sms_text:'[SHOP] [PHONE] [EMAIL] [WEBSITE] [SUPPORT] [TERMS]'};
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(4500);
  await page.addInitScript(()=>{window.open=window.print=()=>{throw new Error('Unexpected launch');};});
  await page.route('**/*',route=>{
    const req=route.request(), url=new URL(req.url()), p=url.pathname;
    const reply=json=>route.fulfill({json});
    if (url.origin!==base) { errors.push('Off-site request'); return route.abort(); }
    if (p==='/smartassist/api/identity') {
      identityRequests++;
      const {name,logo_data_url}=shop;
      if (req.headers().cookie || req.headers().referer || url.search) errors.push('Identity should be anonymous');
      return reply({name,logo_data_url});
    }
    if (publicPage && p==='/birdesk/v1/auth/me') return route.fulfill({status:401,json:{}});
    if (publicPage && p==='/smartassist/api/meta') { errors.push('Unexpected private data request'); return route.abort(); }
    if (p==='/birdesk/v1/auth/me') return reply({user:{id:'T',name:'Demo',is_admin:true},csrf_token:'test',
      capabilities:{vps_auth_required:false,store_mode:'standalone'}});
    if (p==='/smartassist/api/meta') {
      if (req.method()==='POST') {
        const edits=req.postDataJSON();
        writes.push(edits);
        shop={...shop,...edits};
        return reply({updated:true});
      }
      return reply({shop,suggestions:{},states:[100,200,300,400,450,600,700,900].map(id=>({id}))});
    }
    if (req.method()!=='GET') { errors.push('Unexpected write'); return route.abort(); }
    if (p==='/smartassist/api/repairs') return reply([ticket]);
    if (p==='/smartassist/api/repairs/A') return reply(ticket);
    return route.continue();
  });
  const options=async()=>{
    await page.goto(base+'/smartassist/');
    await el('tr[data-repair-id="A"]').waitFor();
    await el('#optionsButton').click();
    await el('[data-opt-tab="shop"]').click();
    await el('#shopLogoPick').waitFor();
  };
  const save=async()=>{
    const saved=page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/smartassist/api/meta'));
    await el('#saveInlineShopBtn').click();
    await saved;
    await page.waitForFunction(()=>!document.getElementById('saveInlineShopBtn').disabled);
  };
  const links={website_url:'https://example.test',support_url:'https://example.test/help',
    terms_url:'https://example.test/terms'};
  const notice=('Prova <a> & altri dati. '.repeat(24)).slice(0,500).trim();
  const modal=async()=>{
    await page.evaluate(()=>openDoubleReceipt('A',true));
    await el('#doubleReceiptModal.active').waitFor();
  };
  const close=async()=>{
    await page.keyboard.press('Escape');
    await el('.modal-overlay.active').waitFor({state:'hidden'});
  };
  try {
    await check('shop branding rejects disguised SVG and insecure links and normalizes a large JPEG',async()=>{
      await options();
      assert.equal(await el('#shopLogoPreview img').count(),0);
      assert.equal(await el('#shop-terms_url').inputValue(),'');
      await el('#shopLogoFile').setInputFiles({name:'invalid.png',mimeType:'image/png',
        buffer:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')});
      await el('#shopLogoHint').filter({hasText:'Scegli un’immagine'}).waitFor();
      assert.equal(await el('#shopLogoPreview img').count(),0);
      const image=await page.evaluate(()=>{
        const canvas=document.createElement('canvas');
        canvas.width=1200;
        canvas.height=650;
        const ctx=canvas.getContext('2d'), frame=ctx.createImageData(1200,650);
        let seed=5;
        for (let i=0;i<frame.data.length;i++) {
          seed=(Math.imul(seed,1664525)+1013904223)>>>0;
          frame.data[i]=i%4===3?255:seed>>>24;
        }
        ctx.putImageData(frame,0,0);
        return canvas.toDataURL('image/jpeg').split(',')[1];
      });
      await el('#shopLogoFile').setInputFiles({name:'fixture.jpg',mimeType:'image/jpeg',buffer:Buffer.from(image,'base64')});
      await el('#shopLogoPreview img').waitFor();
      await el('.shop-brand-links summary').click();
      for (const bad of ['http://example.test','https://foo@example.test/path','https://example.test/a b','https://example.test/a\\b']) {
        await el('#shop-website_url').fill(bad);
        assert.equal(await el('#shop-website_url').evaluate(e=>e.validity.valid),false);
      }
      await el('#saveInlineShopBtn').click();
      assert.equal(writes.length,0);
      for (const [k,v] of Object.entries(links)) await el('#shop-'+k).fill(v);
      await el('#shop-pickup_notice').fill(notice);
      await save();
      assert.ok(shop.logo_data_url.startsWith('data:image/png;base64,'));
      const bytes=Buffer.from(shop.logo_data_url.split(',')[1],'base64');
      assert.ok(bytes.length<=96*1024 && bytes.readUInt32BE(16)<=640 && bytes.readUInt32BE(20)<=320);
      assert.equal(shop.pickup_notice,notice);
      await el('#shopBrand img').waitFor();
    });
    await check('shop links, WhatsApp and both A4 copies use the saved identity after reload',async()=>{
      await options();
      assert.equal(await el('#shopLogoPreview img').count(),1);
      assert.equal(await el('#shopNameHeader a').getAttribute('href'),links.website_url);
      await modal();
      assert.equal(await el('#doubleReceiptContent img.doc-logo').count(),2);
      assert.match(await el('.receipt-customer .doc-head-left').textContent(),/info@example.test · example.test/);
      assert.ok((await el('.doc-terms').textContent()).startsWith(notice));
      assert.equal(await el('.doc-terms a').count(),1);
      assert.equal(await el('.doc-terms a').getAttribute('href'),links.terms_url);
      await page.emulateMedia({media:'print'});
      assert.ok(await page.evaluate(()=>{
        const box=s=>document.querySelector(s).getBoundingClientRect();
        return box('.doc-terms').bottom<=box('.receipt-customer').bottom+1 &&
          box('.receipt-customer').bottom<=box('#doubleReceiptContent').bottom+1 &&
          box('.doc-signature').bottom<=box('.cut-line').top &&
          box('.receipt-customer .doc-head-left').bottom<=box('.receipt-customer .doc-header').bottom+1;
      }));
      const pdf=await page.pdf({format:'A4',preferCSSPageSize:true});
      assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length,1);
      await page.emulateMedia({media:'screen'});
      await close();
      await page.evaluate(()=>openWhatsAppModal('A',true,true));
      await el('#waMsg').waitFor();
      assert.equal(await el('#waMsg').inputValue(),[shop.name,shop.phone,shop.email,...Object.values(links)].join(' '));
      await close();
      await page.evaluate(()=>BirdeskWorkspace.switchView('remote'));
      await el('[data-shop-support]').first().waitFor({state:'attached'});
      assert.equal(await el('[data-shop-support]').first().getAttribute('href'),links.support_url);
    });
    await check('login and tracking display only the public identity, without cookies or a private metadata request',async()=>{
      publicPage=true;
      await ui.addCookies([{url:base,name:'fixture',value:'synthetic'}]);
      for (const [path,selector] of [['/smartassist/','#loginIdentity'],['/smartassist/track.html','#trackIdentity']]) {
        await page.goto(base+path);
        await el(selector+' img.shop-public-logo').waitFor();
        assert.equal(await el(selector+' [data-shop-name]').textContent(),shop.name);
      }
      assert.equal(identityRequests,2);
      assert.deepEqual(errors,[]);
      publicPage=false;
    });
    await check('only the historic VAT inherits the former logo and terms and explicit removal survives restart',async()=>{
      shop={name:'Archivio storico demo',vat:'IT01560250498'};
      await options();
      assert.equal(await el('#shop-terms_url').inputValue(),'https://bisped.net/ritiro');
      assert.equal(await el('#shopLogoPreview img').getAttribute('src'),'/smartassist/assets/bisped-original.svg');
      await save();
      for (const key of ['terms_url','pickup_notice','logo_data_url']) assert.ok(!(key in writes.at(-1)));
      await el('#shopLogoClear').click();
      await el('.shop-brand-links summary').click();
      await el('#shop-terms_url').fill('');
      await el('#shop-pickup_notice').fill('');
      await save();
      for (const key of ['terms_url','pickup_notice','logo_data_url']) assert.equal(writes.at(-1)[key],'');
      await options();
      assert.equal(await el('#shopLogoPreview img, #shopBrand img').count(),0);
      await modal();
      assert.equal(await el('.doc-logo, .doc-terms a').count(),0);
      assert.equal(await el('.doc-header.doc-text-only').count(),2);
      assert.match(await el('.doc-terms').textContent(),/^Conserva questa ricevuta/);
      await close();
      await page.evaluate(()=>BirdeskI18n.set('en'));
      await el('#shopLogoPick').filter({hasText:'Choose logo'}).waitFor();
      await modal();
      assert.match(await el('.doc-terms').textContent(),/^Keep this receipt/);
      assert.deepEqual(errors,[]);
    });
  } finally { await ui.close(); }
};
