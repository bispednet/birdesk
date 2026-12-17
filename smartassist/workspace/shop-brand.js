// Public shop identity. Only local raster image bytes may become a logo.
window.SmartAssistShop = (() => {
  'use strict';
  const png = 'data:image/png;base64,';
  const maxBytes = 96 * 1024;
  const historic = shop => /^(?:IT)?01560250498$/i.test(String(shop.vat || '').trim());

  function link(value) {
    if (typeof value !== 'string' || !/^https:\/\/[^/?#]/i.test(value) ||
        /[\\\s\u0000-\u001f\u007f]/u.test(value) || value.length > 2048) return '';
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' && url.hostname && !url.username && !url.password &&
          !value.split('/')[2].includes('@') && new TextEncoder().encode(value).length <= 2048) return value;
    } catch { /* Invalid links are never rendered. */ }
    return '';
  }

  function logo(shop) {
    const value = shop.logo_data_url;
    if (value == null && historic(shop)) return '/smartassist/assets/bisped-original.svg';
    if (typeof value !== 'string' || !value.startsWith(png+'iVBORw0KGgo') ||
        value.length > png.length + maxBytes * 4 / 3 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value.slice(png.length))) return '';
    try {
      const head = Uint8Array.from(atob(value.slice(png.length, png.length+32)), c=>c.charCodeAt(0));
      const data = new DataView(head.buffer);
      const w=data.getUint32(16), h=data.getUint32(20);
      if (data.getUint32(12)===0x49484452 && w && h && w<=640 && h<=320) return value;
    } catch { /* An incomplete header is not a logo. */ }
    return '';
  }

  function links(shop) {
    const terms = shop.terms_url == null && historic(shop) ? 'https://bisped.net/ritiro' : link(shop.terms_url);
    return {TERMS:terms, WEBSITE:link(shop.website_url), SUPPORT:link(shop.support_url),
      PHONE:shop.phone || '', EMAIL:shop.email || ''};
  }
  function support(shop) {
    document.querySelectorAll('[data-shop-support]').forEach(a => {
      a.href = link(shop?.support_url) || 'https://rd.bisped.net/#downloads';
    });
  }
  // Login and public tracking never load the private configuration.
  async function publicIdentity(host) {
    if (!host) return;
    try {
      const res = await fetch('/smartassist/api/identity', {
        credentials:'omit', cache:'no-store', redirect:'error', referrerPolicy:'no-referrer', mode:'same-origin'
      });
      if (!res.ok) return;
      const shop = await res.json();
      if (!host.isConnected || typeof shop?.name!=='string' || !shop.name.trim()) return;
      host.querySelector('[data-shop-name]').textContent=shop.name;
      const src=logo({logo_data_url:shop.logo_data_url});
      if (src) {
        const img=host.querySelector('img');
        img.src=src;
        img.classList.add('shop-public-logo');
        img.alt='';
      }
    } catch { /* Older servers keep the neutral product heading. */ }
  }
  function render(shop) {
    const brand = document.getElementById('shopBrand'), name = shop.name || 'SmartAssist';
    const src = logo(shop);
    brand.textContent = src ? '' : 'SmartAssist';
    if (src) {
      const img = document.createElement('img');
      img.alt=name;
      img.src=src;
      brand.append(img);
    }
    const header = document.getElementById('shopNameHeader');
    header.textContent = name;
    const site = link(shop.website_url);
    if (site) {
      const a = document.createElement('a');
      a.href=site;
      a.target='_blank';
      a.rel='noopener noreferrer';
      a.textContent=name;
      header.replaceChildren(a);
    }
    const tagline = document.getElementById('shopTaglineHeader');
    tagline.hidden = !shop.tagline;
    tagline.textContent = shop.tagline || '';
    document.title = shop.name ? name+' — SmartAssist' : 'SmartAssist';
    support(shop);
  }

  function legacyNotice(en) {
    return en
      ? '<strong>120 days</strong> after the ready-for-collection notice and following a final reminder on day 90, the workshop will begin the procedures permitted by law for the disposal of <strong>unrepaired and uncollected</strong> items. Disposal requires the owner’s authorisation or another legal basis. Agreed charges remain payable.'
      : 'Trascorsi <strong>120 giorni</strong> dalla comunicazione di disponibilità al ritiro, previo ultimo sollecito al 90° giorno, il laboratorio avvierà le procedure consentite dalla legge per la dismissione dei beni <strong>non riparati e non ritirati</strong>. Smaltimento solo con autorizzazione del proprietario o altro titolo di legge. Restano dovuti i corrispettivi pattuiti.';
  }
  const neutral = en => en ? 'Keep this receipt and bring it with you when you collect the device.'
    : 'Conserva questa ricevuta e presentala al ritiro del dispositivo.';
  const caption = url => url.replace(/^https:\/\//i,'').replace(/\/$/,'');
  function receipt(shop,en) {
    const esc = BirdeskCore.escape;
    const src = logo(shop);
    const {TERMS, WEBSITE} = links(shop);
    const custom = shop.pickup_notice?.trim();
    const notice = historic(shop) && shop.pickup_notice == null ? legacyNotice(en)
      : esc(custom || neutral(en));
    const terms = TERMS ? ' ' + (en ? 'Terms at ' : 'Condizioni su ') +
      `<a href="${esc(TERMS)}" target="_blank" rel="noopener noreferrer">${esc(caption(TERMS))}</a>` : '';
    return {
      image: src ? `<img class="doc-logo" src="${src}" alt="">` : '',
      notice: notice + terms,
      site: caption(WEBSITE)
    };
  }

  async function convert(file,en) {
    const bad = en ? 'Choose a PNG or JPEG image.' : 'Scegli un’immagine PNG o JPEG.';
    if (!file || !['image/png','image/jpeg'].includes(file.type)) throw new Error(bad);
    if (file.size > 10 * 1024 * 1024) throw new Error(en ? 'Select an image up to 10 MB.' : 'Scegli un’immagine fino a 10 MB.');
    const data = new Uint8Array(await file.slice(0,8).arrayBuffer());
    const magic = file.type==='image/png' ? [137,80,78,71,13,10,26,10] : [255,216,255];
    if (!magic.every((byte,i)=>data[i]===byte)) throw new Error(bad);
    let image;
    try {
      image = await createImageBitmap(file);
      const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d');
      let scale=Math.min(1,640/image.width,320/image.height);
      for (let i=0;i<8;i++,scale*=0.75) {
        canvas.width=Math.max(1,Math.floor(image.width*scale));
        canvas.height=Math.max(1,Math.floor(image.height*scale));
        ctx.imageSmoothingQuality='high';
        ctx.drawImage(image,0,0,canvas.width,canvas.height);
        const result=logo({logo_data_url:canvas.toDataURL('image/png')});
        if (result) return result;
      }
    } catch { throw new Error(bad); }
    finally { image?.close(); }
    throw new Error(en?'Use a smaller image.':'Usa un’immagine più piccola.');
  }

  function fields(en) {
    const url = (key,title) => `<div class="form-group">
      <label for="shop-${key}">${title}</label>
      <input id="shop-${key}" type="url" maxlength="2048" placeholder="https://" autocomplete="off"></div>`;
    return `<div class="shop-logo-row">
        <div id="shopLogoPreview"></div>
        <input type="file" id="shopLogoFile" accept="image/png,image/jpeg" hidden>
        <button id="shopLogoPick" type="button" class="btn btn-secondary btn-sm">${en?'Choose logo':'Scegli logo'}</button>
        <button id="shopLogoClear" type="button" class="text-button">${en?'Remove':'Rimuovi'}</button>
        <span class="field-help" role="status" id="shopLogoHint"></span>
      </div>
      <details class="shop-brand-links">
        <summary>${en?'Links and collection notice':'Link e avviso di ritiro'}</summary>
        <div class="options-card-form">
          ${url('website_url',en?'Website':'Sito web')}
          ${url('support_url',en?'Support and downloads':'Assistenza e download')}
          ${url('terms_url',en?'Service terms':'Condizioni di assistenza')}
          <div class="form-group full-width">
            <label for="shop-pickup_notice">${en?'Customer copy · up to 500 characters':'Copia cliente · massimo 500 caratteri'}</label>
            <textarea id="shop-pickup_notice" rows="3" maxlength="500" placeholder="${neutral(en)}"></textarea>
          </div>
        </div>
      </details>`;
  }

  function bind(shop,en) {
    const id = key=>document.getElementById(key);
    const form=id('inlineShopForm');
    if (!form) return;
    const file=id('shopLogoFile'), pick=id('shopLogoPick'), clear=id('shopLogoClear');
    const preview=id('shopLogoPreview'), hint=id('shopLogoHint'), vat=id('optShopVat');
    let draft, busy=false;
    const original = {};
    const current = () => ({...shop, vat:vat.value.trim()});
    const sync = () => {
      const src=logo({...current(),logo_data_url:draft ?? shop.logo_data_url});
      preview.textContent=src?'':(en?'No logo':'Nessun logo');
      if (src) {
        const img=document.createElement('img');
        img.alt='Logo';
        img.src=src;
        preview.append(img);
      }
      clear.hidden=!src;
      hint.textContent=en?'PNG or JPEG · header and A4 receipts':'PNG o JPEG · intestazione e ricevute A4';
      form.toggleAttribute('data-logo-dirty', draft!==undefined);
    };
    sync();
    const values=()=>({
      website_url:shop.website_url || '', support_url:shop.support_url || '',
      terms_url:links(current()).TERMS,
      pickup_notice:shop.pickup_notice ?? (historic(current())?legacyNotice(en).replaceAll(/<\/?strong>/g,''):'')
    });
    function updateDefaults() {
      for (const [k,v] of Object.entries(values())) {
        const node=id('shop-'+k);
        if (original[k]===undefined || node.value===original[k]) {
          node.value=node.defaultValue=original[k]=v;
        }
      }
    }
    updateDefaults();
    vat.addEventListener('input',()=>{updateDefaults();sync();});
    form.querySelectorAll('input[type="url"]').forEach(node=>{
      node.addEventListener('input',()=>node.setCustomValidity(!node.value || link(node.value) ? '' :
        en?'Enter a valid HTTPS address.':'Inserisci un indirizzo HTTPS valido.'));
      node.addEventListener('invalid',()=>{form.querySelector('.shop-brand-links').open=true;});
    });
    pick.onclick=()=>file.click();
    clear.onclick=()=>{draft='';sync();};
    file.onchange=async()=>{
      const selected=file.files[0];
      if (!selected || busy) return;
      file.value='';
      form.setAttribute('data-logo-dirty','');
      busy=true;
      pick.disabled=clear.disabled=true;
      hint.textContent=en?'Preparing logo…':'Preparazione logo…';
      try {
        draft=await convert(selected,en);
        sync();
      } catch (error) {
        hint.textContent=error.message;
      } finally {
        busy=false;
        form.toggleAttribute('data-logo-dirty', draft!==undefined);
        pick.disabled=clear.disabled=false;
      }
    };
    return {
      changes() {
        if (busy) throw new Error(en?'Wait for the logo preview.':'Attendi l’anteprima del logo.');
        const edits={};
        for (const [key,value] of Object.entries(original)) {
          const field=id('shop-'+key);
          if (field.value!==value) edits[key]=field.value.trim();
        }
        if (draft!==undefined) edits.logo_data_url=draft;
        return edits;
      },
      saved(edits) {
        shop={...shop,...edits};
        for (const k of Object.keys(original)) if (k in edits) original[k]=edits[k];
        if (edits.logo_data_url!==undefined && edits.logo_data_url===draft) {
          draft=undefined;
          sync();
        }
      }
    };
  }
  return {render,receipt,support,fields,links,bind,publicIdentity};
})();
