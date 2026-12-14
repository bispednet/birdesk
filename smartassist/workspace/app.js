// SmartAssist workflows — transport, event binding, auth and i18n via birdesk modules.
const saTr = (key, fb, vars) => (typeof window !== 'undefined' && window.BirdeskI18n?.t?.(key, vars)) || fb;
const saLocale = () => (typeof window !== 'undefined' && window.BirdeskI18n?.locale?.()) || 'it-IT';
const saStateName = (idOrName, fb) => (typeof window !== 'undefined' && window.BirdeskI18n?.stateName)
  ? window.BirdeskI18n.stateName(idOrName, fb)
  : (fb || String(idOrName || ''));
const saIsEn = () => typeof window !== 'undefined' && window.BirdeskI18n?.get?.() === 'en';
let meta = { shop: {}, states: [], suggestions: {} };
let allRepairs = [];
let currentRepair = null;
let debounceTimer = null;
let checkCustomerTimer = null;
let nameSearchTimer = null;
let customerLookupVersion = 0;
let currentCustomerType = 'Privato';
let currentDeviceCategory = 'Computer';
let currentPage = 1;
let repairsPageSize = 25;
let repairsTotal = 0;
let repairsQueryVersion = 0;
let lastRepairFilterKey = '';
let detailsVersion = 0;
let customerListVersion = 0;
let customerPage = 1;
let customerPages = 1;
let customerSearchTimer = null;
let lastCustomerFilterKey = '';
let customerFiltersBound = false;
let receiptVersion = 0;
let historyVersion = 0;

let langListenerBound = false;

function suspendSmartAssist() {
  clearTimeout(debounceTimer); clearTimeout(checkCustomerTimer); clearTimeout(nameSearchTimer);
  resetCustomerFilters(true);
  customerLookupVersion++; repairsQueryVersion++; detailsVersion++; customerListVersion++; receiptVersion++; historyVersion++;
  allRepairs = []; currentRepair = null; meta = { shop: {}, states: [], suggestions: {} };
  resetRepairsPagination();
}

function repairAmounts(fields) {
  const amounts = {};
  for (const [key, id] of Object.entries(fields)) {
    const raw = document.getElementById(id).value.trim();
    const value = raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(value) || value < 0 || value > 9999999.99) throw new Error(saIsEn() ? 'Enter a valid, non-negative amount with at most two decimals.' : 'Inserisci un importo valido, non negativo, con al massimo due decimali.');
    const cents = Math.round(value * 100);
    if (Math.abs(value * 100 - cents) > 0.000001) throw new Error(saIsEn() ? 'Amounts can have at most two decimals.' : 'Gli importi possono avere al massimo due decimali.');
    amounts[key] = cents / 100;
  }
  return amounts;
}

async function initializeSmartAssist() {
  const prefSize = typeof window !== 'undefined' && window.BirdeskI18n?.getDefaultPageSize
    ? window.BirdeskI18n.getDefaultPageSize()
    : 25;
  repairsPageSize = prefSize;
  const pageSizeEl = document.getElementById('pageSizeSelect');
  if (pageSizeEl) pageSizeEl.value = String(prefSize);
  const custSize = document.getElementById('custPageSize');
  if (custSize) custSize.value = String(prefSize);
  await loadMetadata();
  setupSearch();
  initSuggestionChips();
  setupDropdownCloser();
  if (!langListenerBound && typeof window !== 'undefined' && window.addEventListener) {
    langListenerBound = true;
    window.addEventListener('birdesk:langchange', () => {
      if (!BirdeskAuth.authenticated || BirdeskAuth.capabilities?.mfa_enrollment_required) return;
      populateRepairStates();
      if (meta.shop?.name) {
        document.getElementById('shopTaglineHeader').textContent =
          meta.shop.tagline || saTr('shop_tagline_default', 'Laboratorio Assistenza e Riparazioni');
      }
      setCustomerType(currentCustomerType);
      renderRepairsTable(allRepairs);
      renderRepairsPagination(allRepairs.length);
      loadCustomers();
    });
  }
}

function populateRepairStates() {
  const edState = document.getElementById('edState');
  if (!edState || !Array.isArray(meta.states)) return;
  const prev = edState.value;
  edState.innerHTML = '';
  meta.states.forEach(s => {
    const option = new Option(saStateName(s.id, s.name), String(s.id));
    edState.appendChild(option);
  });
  if (prev) edState.value = prev;
}

// Load Metadata & Suggestions
async function loadMetadata() {
  try {
    const res = await BirdeskAuth.fetch('/smartassist/api/meta');
    meta = await res.json();

    if (meta.shop && meta.shop.name) {
      document.getElementById('shopNameHeader').textContent = meta.shop.name;
      document.getElementById('shopTaglineHeader').textContent = meta.shop.tagline || saTr('shop_tagline_default', 'Laboratorio Assistenza e Riparazioni');
      document.title = meta.shop.name + ' — SmartAssist';
    } else {
      document.title = 'SmartAssist — Gestionale';
    }

    populateRepairStates();

  } catch (e) {
    console.error('Error loading metadata:', e);
  }
}

// Set Customer Macro-Category (Privato vs Azienda)
function setCustomerType(type) {
  currentCustomerType = type;
  document.getElementById('wzCustomerType').value = type;

  const btnPrivato = document.getElementById('btnCustPrivato');
  const btnAzienda = document.getElementById('btnCustAzienda');
  const lblName = document.getElementById('lblCustomerName');
  const groupVat = document.getElementById('groupVatNo');

  if (type === 'Azienda') {
    btnPrivato.classList.remove('active');
    btnAzienda.classList.add('active');
    lblName.textContent = saTr('wz_name_biz', 'Ragione Sociale / Ditta * (Scrivi per cercare)');
    document.getElementById('wzName').placeholder = saIsEn() ? 'e.g. Acme Ltd / Law Office...' : 'Es. Rossi S.r.l. / Studio Legale...';
    groupVat.style.display = 'flex';
  } else {
    btnPrivato.classList.add('active');
    btnAzienda.classList.remove('active');
    lblName.textContent = saTr('wz_name_priv', 'Nominativo / Cognome e Nome * (Scrivi per cercare)');
    document.getElementById('wzName').placeholder = saTr('wz_name_ph', 'Inizia a digitare il cognome...');
    groupVat.style.display = 'none';
  }
}

// Set Device Macro-Category (Computer, Smartphone, Console, Tablet)
function setDeviceCategory(cat) {
  currentDeviceCategory = cat;
  document.getElementById('wzDeviceCategory').value = cat;

  const cats = ['Computer', 'Smartphone', 'Console', 'Tablet'];
  cats.forEach(c => {
    const btn = document.getElementById('devCat' + c);
    if (btn) {
      btn.classList.toggle('active', c === cat);
    }
  });

  // Re-render Brand, Defect & Accessory chips tailored to this category!
  renderCategorySpecificChips(cat);
}

// Render Category-Specific Suggestion Chips
function renderCategorySpecificChips(cat) {
  const sug = meta.suggestions || {};

  // 1. Brands for this category
  const brandContainer = document.getElementById('brandChips');
  if (brandContainer) {
    const brands = (sug.brands && sug.brands[cat]) ? sug.brands[cat] : [];
    brandContainer.innerHTML = brands.map(b => `
      <button type="button" class="chip" data-action="brand" data-value="${escapeHtml(b)}">${escapeHtml(b)}</button>
    `).join('');
  }

  // 2. Defects for this category
  const defectContainer = document.getElementById('defectChips');
  if (defectContainer) {
    const defects = (sug.defects && sug.defects[cat]) ? sug.defects[cat] : [];
    defectContainer.innerHTML = defects.map(d => `
      <button type="button" class="chip" data-action="defect" data-value="${escapeHtml(d)}">${escapeHtml(d)}</button>
    `).join('');
  }

  // 3. Accessories for this category
  const accContainer = document.getElementById('accessoryChips');
  if (accContainer) {
    const accessories = (sug.accessories && sug.accessories[cat]) ? sug.accessories[cat] : [];
    accContainer.innerHTML = accessories.map(a => `
      <button type="button" class="chip" data-action="accessory" data-value="${escapeHtml(a)}">${escapeHtml(a)}</button>
    `).join('');
  }
}

// Initialize Global Chips
function initSuggestionChips() {
  renderCategorySpecificChips(currentDeviceCategory);

  // Backup Options
  const backupContainer = document.getElementById('backupChips');
  const sug = meta.suggestions || {};
  if (backupContainer && sug.backup_options) {
    backupContainer.innerHTML = sug.backup_options.map(b => `
      <button type="button" class="chip" data-action="backup" data-value="${escapeHtml(b)}">${escapeHtml(b)}</button>
    `).join('');
  }
}

// Chip click helpers
function selectBrandChip(brand) {
  document.getElementById('wzBrand').value = brand;
  document.querySelectorAll('#brandChips .chip').forEach(c => {
    c.classList.toggle('selected', c.textContent === brand);
  });
}

function toggleAccessoryChip(acc) {
  const input = document.getElementById('wzAccessories');
  let current = input.value.trim();
  if (!current) {
    input.value = acc;
  } else if (!current.includes(acc)) {
    input.value = current + ', ' + acc;
  }
}

function setPinChip(pin) {
  document.getElementById('wzPin').value = pin;
}

function selectDefectChip(def) {
  const area = document.getElementById('wzDefect');
  let cur = area.value.trim();
  if (!cur) {
    area.value = def;
  } else if (!cur.includes(def)) {
    area.value = cur + '\n' + def;
  }
}

function selectBackupChip(b) {
  document.getElementById('wzBackup').value = b;
}

// =====================================================================
// LIVE AUTOCOMPLETE BY SURNAME / NAME (DROPDOWN)
// =====================================================================
function onNameInput() {
  customerLookupVersion++;
  clearTimeout(nameSearchTimer); clearTimeout(checkCustomerTimer);
  document.getElementById('wzCustomerId').value = '';
  document.getElementById('wzExistingAlert').style.display = 'none';
  document.getElementById('wzHistoryBox').style.display = 'none';
  const q = document.getElementById('wzName').value.trim();
  const dropdown = document.getElementById('wzNameDropdown');

  if (q.length < 2) {
    dropdown.style.display = 'none';
    return;
  }

  nameSearchTimer = setTimeout(async () => {
    try {
      const res = await BirdeskAuth.fetch(`/smartassist/api/customers?q=${encodeURIComponent(q)}`);
      const custs = await res.json();
      if (q !== document.getElementById('wzName').value.trim()) return;

      if (!custs || custs.length === 0) {
        dropdown.style.display = 'none';
        return;
      }

      dropdown.innerHTML = custs.slice(0, 8).map(c => {
        const typeBadge = c.customer_type === 'Azienda' ? `<span style="background:#8b5cf6; color:var(--text-primary); font-size:10px; padding:1px 5px; border-radius:3px;">${escapeHtml(saTr('badge_biz_short', 'AZIENDA'))}</span>` : '';
        const phone = c.mobile || c.phone || saTr('no_contact', 'Senza recapito');
        const city = c.city || '—';
        const count = c.total_repairs || 0;

        return `
          <button type="button" class="autocomplete-item" data-action="select-customer" data-customer="${escapeHtml(JSON.stringify(c))}">
            <div>
              <strong style="font-size:0.9rem;">${escapeHtml(c.name)}</strong> ${typeBadge}
              <br><small>📞 ${escapeHtml(phone)} • 📍 ${escapeHtml(city)} ${c.email ? `• ✉️ ${escapeHtml(c.email)}` : ''}</small>
            </div>
            <div>
              <span class="badge" style="background:rgba(37,99,235,0.25); color:#2358a5; font-size:10px;">
                ${escapeHtml(saTr('cust_devices_count', `${count} apparati`, { count }))}
              </span>
            </div>
          </button>
        `;
      }).join('');

      dropdown.style.display = 'block';

    } catch (e) {
      console.warn('SmartAssist request failed:', e.message);
    }
  }, 180);
}

function selectCustomerFromDropdown(c) {
  clearTimeout(nameSearchTimer); clearTimeout(checkCustomerTimer);
  document.getElementById('wzCustomerId').value = c.id || '';
  document.getElementById('wzName').value = c.name;
  for (const [field, key] of Object.entries({wzMobile:'mobile',wzPhone:'phone',wzEmail:'email',wzCity:'city',wzVatNo:'vat_no'})) {
    document.getElementById(field).value = c[key] || '';
  }

  if (c.customer_type === 'Azienda') {
    setCustomerType('Azienda');
  } else {
    setCustomerType('Privato');
  }

  document.getElementById('wzNameDropdown').style.display = 'none';

  // Two customers can share a phone. Keep the explicit selection.
  checkCustomer(c.mobile || '', c.name, c);
}

function setupDropdownCloser() {
  document.addEventListener('click', (e) => {
    const dropdown = document.getElementById('wzNameDropdown');
    if (dropdown && !e.target.closest('.autocomplete-wrapper')) {
      dropdown.style.display = 'none';
    }
  });
}

// Live Search in Main Views
function setupSearch() {
  const scheduleRepairs = () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      currentPage = 1;
      loadRepairs();
    }, 200);
  };

  for (const id of ['searchInput', 'nameFilter', 'phoneFilter']) {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', scheduleRepairs);
  }

  for (const id of ['categoryFilter', 'dateFromFilter', 'dateToFilter']) {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', () => {
      currentPage = 1;
      loadRepairs();
    });
  }

  const pageSizeEl = document.getElementById('pageSizeSelect');
  if (pageSizeEl) {
    pageSizeEl.addEventListener('change', () => {
      const nextSize = parseInt(pageSizeEl.value, 10);
      repairsPageSize = [25, 50, 100].includes(nextSize) ? nextSize : 25;
      currentPage = 1;
      loadRepairs();
    });
  }

  for (const [id, delta] of [['repairsPrevTop', -1], ['repairsPrevBottom', -1], ['repairsNextTop', 1], ['repairsNextBottom', 1]]) {
    const btn = document.getElementById(id);
    if (btn) btn.addEventListener('click', () => changeRepairsPage(delta));
  }

  setupCustomerFilters();
}

function resetRepairsPagination() {
  currentPage = 1;
  repairsPageSize = 25;
  repairsTotal = 0;
  lastRepairFilterKey = '';
}

function changeRepairsPage(delta) {
  const totalPages = Math.max(1, Math.ceil(repairsTotal / repairsPageSize));
  const next = Math.min(totalPages, Math.max(1, currentPage + delta));
  if (next === currentPage) return;
  currentPage = next;
  loadRepairs();
}

function repairFilterState() {
  const val = (id) => (document.getElementById(id)?.value || '').trim();
  const sizeVal = parseInt(document.getElementById('pageSizeSelect')?.value || '', 10);
  const limit = [25, 50, 100].includes(sizeVal) ? sizeVal : repairsPageSize;
  return {
    q: val('searchInput'),
    name: val('nameFilter'),
    phone: val('phoneFilter'),
    category: val('categoryFilter'),
    state: val('stateFilter'),
    from: val('dateFromFilter'),
    to: val('dateToFilter'),
    limit
  };
}

function renderRepairsPagination(visibleCount) {
  const total = repairsTotal;
  const totalPages = Math.max(1, Math.ceil(total / repairsPageSize));
  const fromIdx = total === 0 ? 0 : (currentPage - 1) * repairsPageSize + 1;
  const toIdx = total === 0 ? 0 : fromIdx + visibleCount - 1;
  const formattedTotal = new Intl.NumberFormat(saLocale()).format(total);
  const summary = total === 0
    ? saTr('no_repairs_found', 'Nessun intervento trovato')
    : saTr('repairs_shown', `Mostrati ${fromIdx}–${toIdx} di ${formattedTotal} interventi`, { from: fromIdx, to: toIdx, total: formattedTotal });
  const pageText = saTr('page_of', `Pagina ${currentPage} di ${totalPages}`, { page: currentPage, total: totalPages });

  for (const id of ['repairsCountSummary', 'repairsCountSummaryBottom']) {
    const el = document.getElementById(id);
    if (el) el.textContent = summary;
  }
  for (const id of ['repairsPageTop', 'repairsPageBottom']) {
    const el = document.getElementById(id);
    if (el) el.textContent = pageText;
  }
  for (const id of ['repairsPrevTop', 'repairsPrevBottom']) {
    const el = document.getElementById(id);
    if (el) el.disabled = currentPage <= 1;
  }
  for (const id of ['repairsNextTop', 'repairsNextBottom']) {
    const el = document.getElementById(id);
    if (el) el.disabled = currentPage >= totalPages || total === 0;
  }
}

async function loadStats() {
  try {
    const res = await BirdeskAuth.fetch('/smartassist/api/stats');
    const s = await res.json();
    document.getElementById('statOpen').textContent = s.open_repairs;
    document.getElementById('statWaiting').textContent = s.waiting_parts;
    document.getElementById('statReady').textContent = s.ready_to_pickup;
    document.getElementById('statRevenue').textContent = '€ ' + (s.month_revenue || 0).toFixed(2);
  } catch (e) {
    console.warn('SmartAssist request failed:', e.message);
  }
}

async function loadRepairs() {
  const f = repairFilterState();
  repairsPageSize = f.limit;
  const filterKey = JSON.stringify(f);
  if (lastRepairFilterKey && filterKey !== lastRepairFilterKey) {
    currentPage = 1;
  }
  lastRepairFilterKey = filterKey;

  const offset = (currentPage - 1) * repairsPageSize;
  const params = new URLSearchParams();
  if (f.q) params.set('q', f.q);
  if (f.name) params.set('name', f.name);
  if (f.phone) params.set('phone', f.phone);
  if (f.category) params.set('category', f.category);
  if (f.state) params.set('state', f.state);
  if (f.from) params.set('from', f.from);
  if (f.to) params.set('to', f.to);
  params.set('limit', String(repairsPageSize));
  params.set('offset', String(offset));

  const version = ++repairsQueryVersion;
  try {
    const res = await BirdeskAuth.fetch(`/smartassist/api/repairs?${params.toString()}`);
    const results = await res.json();
    if (version !== repairsQueryVersion) return;

    const totalHeader = res.headers?.get?.('X-Total-Count');
    const parsedTotal = totalHeader !== null && totalHeader !== undefined ? parseInt(totalHeader, 10) : NaN;
    repairsTotal = Number.isFinite(parsedTotal) && parsedTotal >= 0 ? parsedTotal : results.length;

    if (currentPage > 1 && results.length === 0 && repairsTotal > 0) {
      currentPage = Math.max(1, Math.ceil(repairsTotal / repairsPageSize));
      return loadRepairs();
    }

    allRepairs = results;
    renderRepairsTable(allRepairs);
    renderRepairsPagination(allRepairs.length);
  } catch (e) {
    console.warn('SmartAssist request failed:', e.message);
  }
}

function getCategoryIcon(cat) {
  switch (cat) {
    case 'Smartphone': return '📱';
    case 'Console': return '🎮';
    case 'Tablet': return '📟';
    default: return '💻';
  }
}

function remoteShortcut(customerId, customerName, repair = null) {
  const label = saTr('nav_remote', saIsEn() ? 'Remote support' : 'Teleassistenza');
  const number = repair?.number ? [repair.number, repair.year].filter(Boolean).join('/') : '';
  const target = [customerName || customerId, number && '#' + number].filter(Boolean).join(' · ');
  const repairAttrs = repair?.id ? ` data-repair-id="${escapeHtml(repair.id)}" data-repair-number="${escapeHtml(number)}"` : '';
  return `<div class="subline"><button type="button" class="text-button" data-action="open-remote" data-customer-id="${escapeHtml(customerId)}" data-customer-name="${escapeHtml(customerName)}"${repairAttrs} aria-label="${escapeHtml(target ? label + ' · ' + target : label)}">${escapeHtml(label)}</button></div>`;
}

function renderRepairsTable(list) {
  const tbody = document.getElementById('repairsTableBody');
  if (!list || list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" style="text-align: center; padding: 2.5rem; color: var(--text-secondary);">${escapeHtml(saTr('no_repairs_table', 'Nessuna scheda trovata.'))}</td></tr>`;
    return;
  }

  tbody.innerHTML = list.map(r => {
    const dateFormatted = escapeHtml(r.created_at ? r.created_at.substring(0, 10) : '');
    const pinTitle = saIsEn() ? 'Open ticket to view unlock PIN' : 'Apri la scheda per visualizzare il PIN';
    const pinBadge = (r.pin_present || r.pin) ? `<button type="button" class="pin-tag" title="${escapeHtml(pinTitle)}" data-action="edit" data-id="${escapeHtml(r.id)}">${escapeHtml(saIsEn() ? '🔒 Present' : '🔒 Presente')}</button>` : '<span style="color:var(--text-muted); font-size:0.75rem;">-</span>';
    const backupTitle = (saIsEn() ? 'Backup data: ' : 'Dati da salvare: ') + (r.backup_data || '');
    const backupBadge = r.backup_data ? `<br><span class="backup-tag" title="${escapeHtml(backupTitle)}">💾 ${escapeHtml(r.backup_data)}</span>` : '';
    const due = (r.total_amount - r.advance_amount).toFixed(2);
    const hasAdvance = r.advance_amount > 0 ? `<br><small style="color:var(--text-muted)">${escapeHtml(saTr('advance_paid', `Acc: €${r.advance_amount.toFixed(2)}`, { amt: r.advance_amount.toFixed(2) }))}</small>` : '';
    const catIcon = getCategoryIcon(r.device_category);
    const custTypeBadge = r.customer_type === 'Azienda' ? '<span style="font-size:9px; background:#7c3aed; color:var(--text-primary); padding:1px 4px; border-radius:3px; margin-left:4px;">BIZ</span>' : '';
    const displayState = saStateName(r.state_id, r.state_name);

    return `
      <tr>
        <td>
          <span class="ticket-number">#${r.number}/${r.year}</span>
          <br><small style="font-size:0.7rem; color:var(--text-muted);">${escapeHtml(r.tracking_code || '')}</small>
        </td>
        <td style="white-space:nowrap; font-size:0.8rem; color:var(--text-secondary);">${dateFormatted}</td>
        <td>
          <strong style="color:var(--text-primary); cursor:pointer;" data-action="history" data-customer-id="${escapeHtml(r.customer_id)}" data-name="${escapeHtml(r.customer_name)}" tabindex="0" role="button">${escapeHtml(r.customer_name)}</strong> ${custTypeBadge}
          ${r.mobile ? `<br><span style="font-family:monospace; font-size:0.78rem; color:#147447;">📞 ${escapeHtml(r.mobile)}</span>` : ''}
          ${r.phone ? `<br><span style="font-family:monospace; font-size:0.74rem; color:var(--text-secondary);">☎️ ${escapeHtml(r.phone)}</span>` : ''}
          ${r.email ? `<br><small style="color:var(--text-secondary); font-size:0.72rem;">✉️ ${escapeHtml(r.email)}</small>` : ''}
          ${r.has_remote ? remoteShortcut(r.customer_id, r.customer_name, r) : ''}
        </td>
        <td>
          <span style="font-size:0.85rem;">${catIcon}</span> <strong style="color:var(--text-primary);">${escapeHtml(r.model || 'Dispositivo')}</strong>
          ${r.brand ? `<br><small style="font-size:0.75rem; color:var(--text-secondary);">${escapeHtml(r.brand)}</small>` : ''}
        </td>
        <td>
          <div style="max-width:260px; font-size:0.8rem; color:var(--text-secondary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" title="${escapeHtml(r.defect)}">
            ${escapeHtml(r.defect)}
          </div>
          ${backupBadge}
        </td>
        <td>${pinBadge}</td>
        <td>
          <strong>€ ${due}</strong>
          ${hasAdvance}
        </td>
        <td>
          <span class="badge" style="background: ${BirdeskCore.safeColor(r.state_color)}25; color: ${BirdeskCore.safeColor(r.state_color)}; border: 1px solid ${BirdeskCore.safeColor(r.state_color)}50;">
            <span class="badge-dot" style="background: ${BirdeskCore.safeColor(r.state_color)};"></span>
            ${escapeHtml(displayState)}
          </span>
        </td>
        <td style="text-align: right;">
          <div style="display:flex; justify-content:flex-end; gap:0.35rem;">
            ${r.mobile ? `<button class="btn btn-whatsapp btn-sm" title="WhatsApp" data-action="whatsapp" data-id="${escapeHtml(r.id)}">💬</button>` : ''}
            <button class="btn btn-secondary btn-sm" title="${escapeHtml(saTr('rcp_title', 'Stampa Ricevuta Doppia A4'))}" data-action="receipt" data-id="${escapeHtml(r.id)}">${escapeHtml(saTr('btn_print', '📄 Stampa'))}</button>
            <button class="btn btn-primary btn-sm" title="${escapeHtml(saTr('ed_title', 'Gestisci Scheda'))}" data-action="edit" data-id="${escapeHtml(r.id)}">✏️</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

// =====================================================================
// WIZARD ACCETTAZIONE RAPIDA (INGRESSO APPARATO)
// =====================================================================
function openWizard() {
  customerLookupVersion++;
  clearTimeout(checkCustomerTimer); clearTimeout(nameSearchTimer);
  document.getElementById('wizardForm').reset();
  document.getElementById('wzPin').type='password';
  document.querySelectorAll('[data-action="reveal-pin"]').forEach(button=>{button.textContent=saTr('pin_show','Mostra');button.setAttribute('aria-pressed','false');});
  document.getElementById('wzCustomerId').value = '';
  document.getElementById('wzCity').value = '';
  document.getElementById('wzExistingAlert').style.display = 'none';
  document.getElementById('wzHistoryBox').style.display = 'none';
  document.getElementById('wzNameDropdown').style.display = 'none';
  setCustomerType('Privato');
  setDeviceCategory('Computer');
  openModal('wizardModal');
  setTimeout(() => document.getElementById('wzName').focus(), 150);
}

function onMobileInput() {
  customerLookupVersion++;
  clearTimeout(checkCustomerTimer);
  document.getElementById('wzCustomerId').value = '';
  const mob = document.getElementById('wzMobile').value.trim();
  if (mob.length >= 6) {
    checkCustomerTimer = setTimeout(() => checkCustomer(mob, ''), 250);
  } else {
    document.getElementById('wzExistingAlert').style.display = 'none';
    document.getElementById('wzHistoryBox').style.display = 'none';
  }
}

async function checkCustomer(mob, name, selected = null) {
  const lookupVersion = ++customerLookupVersion;
  try {
    const url = selected?.id
      ? `/smartassist/api/customers/${encodeURIComponent(selected.id)}/repairs`
      : `/smartassist/api/customers/check?mobile=${encodeURIComponent(mob)}&name=${encodeURIComponent(name)}`;
    const response = await BirdeskAuth.fetch(url);
    const result = await response.json();
    if (lookupVersion !== customerLookupVersion) return;
    const data = selected?.id ? { exists: true, customer: selected, history: result } : result;

    const alertBox = document.getElementById('wzExistingAlert');
    const alertText = document.getElementById('wzExistingText');
    const histBox = document.getElementById('wzHistoryBox');
    const histList = document.getElementById('wzHistoryList');

    if (data.exists && data.customer) {
      const c = data.customer;
      document.getElementById('wzCustomerId').value = c.id || '';
      if (!document.getElementById('wzName').value.trim()) {
        document.getElementById('wzName').value = c.name;
      }
      if (c.email && !document.getElementById('wzEmail').value.trim()) {
        document.getElementById('wzEmail').value = c.email;
      }
      if (c.city && !document.getElementById('wzCity').value.trim()) {
        document.getElementById('wzCity').value = c.city;
      }
      if (c.customer_type === 'Azienda') {
        setCustomerType('Azienda');
      }

      const histCount = data.history ? data.history.length : 0;
      const typeLabel = c.customer_type === 'Azienda' ? saTr('type_azienda', 'Azienda / P.IVA') : saTr('type_privato', 'Privato');
      alertText.textContent = saTr('existing_cust_banner', `✓ Cliente Già Registrato: ${c.name} (${c.city || '—'}) [${typeLabel}] - ${histCount} riparazioni precedenti`, { name: c.name, city: c.city || '—', type: typeLabel, count: histCount });
      alertBox.style.display = 'block';

      if (histCount > 0) {
        histList.innerHTML = data.history.slice(0, 5).map(h => {
          const icon = getCategoryIcon(h.device_category);
          return `
            <div class="history-item">
              <div>
                <span>${icon}</span> <strong style="color:var(--text-primary);">${escapeHtml(h.model)}</strong>
                ${h.brand ? `<span style="color:var(--text-secondary); margin-left:4px;">(${escapeHtml(h.brand)})</span>` : ''}
                <small style="color:var(--text-muted); margin-left:6px;">#${h.number}/${h.year} • ${escapeHtml(h.date ? h.date.substring(0,10) : '')}</small>
                <br><small style="color:var(--text-secondary);">${escapeHtml((h.defect || '').substring(0, 60))}</small>
              </div>
              <button type="button" class="btn btn-secondary btn-sm" data-action="past-device" data-category="${escapeHtml(h.device_category || 'Computer')}" data-brand="${escapeHtml(h.brand)}" data-model="${escapeHtml(h.model)}">
                ${escapeHtml(saTr('hist_use_device', 'Usa questo apparato'))}
              </button>
            </div>
          `;
        }).join('');
      } else {
        histList.innerHTML = `<div style="color:var(--text-muted); font-size:0.8rem;">${escapeHtml(saTr('hist_none', 'Nessuna riparazione precedente registrata.'))}</div>`;
      }
    } else {
      alertBox.style.display = 'none';
      histBox.style.display = 'none';
    }
  } catch (e) {
    console.warn('SmartAssist request failed:', e.message);
  }
}

function toggleWizardHistory() {
  const box = document.getElementById('wzHistoryBox');
  box.style.display = box.style.display === 'none' ? 'block' : 'none';
}

function usePastDevice(cat, brand, model) {
  if (cat) {
    setDeviceCategory(cat);
  }
  document.getElementById('wzBrand').value = brand;
  document.getElementById('wzModel').value = model;
  document.getElementById('wzDefect').focus();
}

async function submitWizard(e) {
  e.preventDefault();

  const name = document.getElementById('wzName').value.trim();
  const mobile = document.getElementById('wzMobile').value.trim();
  const model = document.getElementById('wzModel').value.trim();
  const defect = document.getElementById('wzDefect').value.trim();

  if (!name || !mobile) {
    alert(saTr('err_missing_cust', 'Attenzione: Inserisci nominativo e cellulare per identificare e ricontattare il cliente.'));
    return;
  }
  if (!model || !defect) {
    alert(saTr('err_missing_dev', 'Attenzione: Specificare il modello dell\'apparato e il difetto riscontrato.'));
    return;
  }

  let amounts;
  try { amounts = repairAmounts({ quote_amount: 'wzQuote', advance_amount: 'wzAdvance' }); }
  catch (error) { alert(error.message); return; }
  const finish = BirdeskCore.beginSubmission(document.getElementById('wizardForm'));
  if (!finish) return;
  const payload = {
    customer_name: name,
    customer_id: document.getElementById('wzCustomerId').value || undefined,
    city: document.getElementById('wzCity').value.trim(),
    vat_no: document.getElementById('wzVatNo').value.trim(),
    serial: document.getElementById('wzSerial').value.trim(),
    customer_type: currentCustomerType,
    mobile: mobile,
    email: document.getElementById('wzEmail').value.trim(),
    phone: document.getElementById('wzPhone').value.trim(),
    device_category: currentDeviceCategory,
    brand: document.getElementById('wzBrand').value.trim(),
    model: model,
    accessories: document.getElementById('wzAccessories').value.trim(),
    pin: document.getElementById('wzPin').value.trim(),
    defect: defect,
    backup_data: document.getElementById('wzBackup').value.trim(),
    ...amounts,
    total_amount: amounts.quote_amount,
    state_id: 100
  };

  try {
    const res = await BirdeskAuth.fetch('/smartassist/api/repairs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const err = await res.json();
      alert(saTr('err_create_repair', 'Errore: Impossibile creare la scheda') + (err.error ? ' (' + err.error + ')' : ''));
      return;
    }

    const created = await res.json();
    closeModal('wizardModal');
    await loadRepairs();
    await loadStats();

    // Directly open Double Receipt Print Modal
    openDoubleReceipt(created.id);

  } catch (e) {
    console.warn('SmartAssist request failed:', e.message);
    alert(e.message || saTr('err_server', 'Errore di connessione al server.'));
  } finally { finish(); }
}

// =====================================================================
// DOUBLE RECEIPT A4 PRINTING (RICEVUTA CLIENTE + COPIA LAB DIVISO 2)
// =====================================================================
async function openDoubleReceipt(repairId) {
  const version = ++receiptVersion;
  try {
    const res = await BirdeskAuth.fetch('/smartassist/api/repairs/' + encodeURIComponent(repairId));
    if (!res.ok) return;
    const r = await res.json();
    if (version !== receiptVersion) return;
    const shop = meta.shop || {};
    const due = (r.total_amount - r.advance_amount).toFixed(2);
    const barcodeSVG = generateBarcodeSVG(r.tracking_code || `SA-${r.number}`);
    const dateFormatted = escapeHtml(r.created_at ? r.created_at.substring(0, 10) : '');
    const catLabel = escapeHtml(r.device_category || 'Computer');
    const en = saIsEn();
    const custTypeLabel = r.customer_type === 'Azienda'
      ? (en ? 'BUSINESS' : 'AZIENDA / BUSINESS')
      : (en ? 'PRIVATE / RETAIL' : 'PRIVATO / RETAIL');

    const html = `
      <!-- TOP HALF: CUSTOMER RECEIPT -->
      <div class="receipt-half">
        <div>
          <div class="doc-header">
            <div>
              <div class="doc-title">${escapeHtml(shop.name || 'SmartAssist Lab')}</div>
              <div style="font-size:10px; color:#444;">${escapeHtml(shop.address || '')}</div>
              <div style="font-size:9px; color:#666;">${en ? 'VAT / Tax ID' : 'P.IVA/C.F'}: ${escapeHtml(shop.vat || '')} • ${en ? 'Phone/WhatsApp' : 'Tel/WhatsApp'}: ${escapeHtml(shop.phone || '')}</div>
            </div>
            <div style="text-align:right;">
              <div style="font-size:10px; font-weight:bold; color:#555; text-transform:uppercase;">${en ? 'INTAKE RECEIPT (CUSTOMER COPY)' : 'RICEVUTA DI ACCETTAZIONE (COPIA CLIENTE)'}</div>
              <div class="doc-ticket">${en ? 'TICKET' : 'SCHEDA'} #${r.number}/${r.year}</div>
              <div style="font-size:9px; color:#444;">${en ? 'Date' : 'Data'}: <strong>${dateFormatted}</strong> • [${custTypeLabel}]</div>
            </div>
          </div>

          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
            <div style="font-size:9px; font-family:monospace;">${en ? 'Online Tracking Code' : 'Cod. Tracciamento Online'}: <strong>${escapeHtml(r.tracking_code || '')}</strong></div>
            <div style="transform:scale(0.85); transform-origin:right center;">${barcodeSVG}</div>
          </div>

          <div class="doc-grid">
            <div class="doc-box">
              <div class="doc-box-title">${en ? 'CUSTOMER / CONTACT' : 'INTESTATARIO / CONTATTO'}</div>
              <div style="font-size:12px; font-weight:bold;">${escapeHtml(r.customer_name)}</div>
              <div>${en ? 'Mobile' : 'Cellulare'}: <strong>${escapeHtml(r.mobile)}</strong></div>
              ${r.email ? `<div>Email: ${escapeHtml(r.email)}</div>` : ''}
            </div>

            <div class="doc-box">
              <div class="doc-box-title">${en ? `DEVICE CHECKED IN (${catLabel.toUpperCase()})` : `APPARATO IN ASSISTENZA (${catLabel.toUpperCase()})`}</div>
              <div style="font-size:12px; font-weight:bold;">${escapeHtml(r.model)}</div>
              <div>${en ? 'Brand' : 'Marca'}: ${escapeHtml(r.brand || 'N/A')} ${r.serial ? `• S/N: ${escapeHtml(r.serial)}` : ''}</div>
              <div>${en ? 'Accessories' : 'Accessori'}: <strong>${escapeHtml(r.accessories || (en ? 'Device only' : 'Solo apparato'))}</strong></div>
            </div>
          </div>

          <div class="doc-box" style="margin-bottom:8px;">
            <div class="doc-box-title">${en ? 'REPORTED FAULT / SYMPTOMS' : 'DIFETTO / ANOMALIE DICHIARATE'}</div>
            <div style="font-size:11px; padding:2px 0;">${escapeHtml(r.defect)}</div>
            ${r.backup_data ? `<div style="margin-top:4px; font-size:10px; color:#333;"><strong>${en ? 'Backup Notes' : 'Note Dati / Backup'}:</strong> ${escapeHtml(r.backup_data)}</div>` : ''}
          </div>

          <div style="display:flex; justify-content:space-between; align-items:center; background:#f1f5f9; padding:6px 10px; border-radius:4px; font-size:11px; border:1px solid #cbd5e1;">
            <div>${en ? 'Estimated Quote' : 'Preventivo Indicativo'}: € ${(r.quote_amount || 0).toFixed(2)} | ${en ? 'Deposit Paid' : 'Acconto Versato'}: € ${(r.advance_amount || 0).toFixed(2)}</div>
            <div style="font-size:13px; font-weight:bold;">${en ? 'Balance Due at Pickup' : 'Saldo Dovuto al Ritiro'}: € ${due}</div>
          </div>
        </div>

        <div>
          <div class="doc-terms">
            <strong>${en ? 'Pickup & Privacy Terms' : 'Condizioni di Ritiro & Privacy'}:</strong> ${en
              ? 'Keep this receipt and present it upon pickup. Quoted estimates and requested work are detailed above. Data handling terms are provided in the shop service notice.'
              : 'Conservare questa ricevuta e presentarla per il ritiro. Preventivo e attività richieste sono riportati nella scheda. Il trattamento dei dati e le condizioni del servizio sono descritti nell’informativa consegnata dal laboratorio al cliente.'}
          </div>

          <div class="doc-signatures">
            <div class="doc-sig-line">${en ? 'Customer Signature (Acceptance)' : 'Firma Cliente per Accettazione'}</div>
            <div class="doc-sig-line">${en ? 'Lab Stamp & Intake Signature' : 'Timbro e Firma Ricezione Lab'}</div>
          </div>
        </div>
      </div>

      <!-- SEPARATION CUT LINE -->
      <hr class="cut-line">

      <!-- BOTTOM HALF: LAB BENCH SHEET -->
      <div class="receipt-half">
        <div>
          <div class="doc-header" style="border-bottom:2px solid #000;">
            <div>
              <div style="font-size:12px; font-weight:900; letter-spacing:0.04em;">${en ? `LAB BENCH COPY (${catLabel.toUpperCase()})` : `LABORATORIO - SCHEDA TECNICA BANCO (${catLabel.toUpperCase()})`}</div>
              <div style="font-size:10px; color:#555;">${en ? 'Keep attached to device during service' : "Da allegare all'apparato durante la riparazione"}</div>
            </div>
            <div style="text-align:right;">
              <div class="doc-ticket" style="font-size:20px;">${en ? 'TICKET' : 'SCHEDA'} #${r.number}/${r.year}</div>
              <div style="font-size:9px; color:#444;">${en ? 'Checked in' : 'Accettato il'}: <strong>${dateFormatted}</strong> • [${custTypeLabel}]</div>
            </div>
          </div>

          <div class="doc-box highlight-box" style="margin-bottom:8px; display:flex; justify-content:space-between; align-items:center;">
            <div>
              <div class="doc-box-title" style="color:#000;">${en ? 'CUSTOMER & DIRECT CONTACT' : 'CLIENTE & RECAPITO DIRETTO'}</div>
              <div style="font-size:14px; font-weight:900;">${escapeHtml(r.customer_name)}</div>
              ${r.email ? `<div style="font-size:10px; color:#444;">✉️ ${escapeHtml(r.email)}</div>` : ''}
            </div>
            <div style="font-size:16px; font-weight:900; font-family:monospace; background:#000; color:#fff; padding:3px 8px; border-radius:3px;">
              📞 ${escapeHtml(r.mobile)}
            </div>
          </div>

          <div class="doc-grid">
            <div class="doc-box">
              <div class="doc-box-title">${en ? `DEVICE [${catLabel}] & ACCESSORIES` : `APPARATO [${catLabel}] & ACCESSORI`}</div>
              <div style="font-size:13px; font-weight:bold;">${escapeHtml(r.model)}</div>
              <div>${en ? 'Brand' : 'Marca'}: <strong>${escapeHtml(r.brand || '-')}</strong></div>
              <div style="margin-top:3px;">${en ? 'Accessories' : 'Accessori'}: <strong style="background:#eee; padding:1px 3px;">${escapeHtml(r.accessories || (en ? 'NONE' : 'NESSUNO'))}</strong></div>
            </div>

            <div class="doc-box highlight-box" style="background:#fffbeb; border:2px solid #b45309 !important;">
              <div class="doc-box-title" style="color:#b45309; font-weight:900;">${en ? 'DEVICE UNLOCK' : 'SBLOCCO DISPOSITIVO'}</div>
              <div class="highlight-text" style="color:#b45309 !important; font-size:13px !important;">
                ${r.pin_present || r.pin
                  ? (en ? 'See ticket for PIN' : 'Consulta il PIN in scheda')
                  : (en ? 'No PIN recorded' : 'Nessun PIN registrato')}
              </div>
            </div>
          </div>

          <div class="doc-box" style="background:#f5f3ff; border:2px solid #6d28d9; margin-bottom:8px;">
            <div class="doc-box-title" style="color:#6d28d9; font-weight:900;">${en ? '💾 BACKUP DATA / STORAGE INSTRUCTIONS' : '💾 DATI DA SALVARE / BACKUP RICHIESTO'}</div>
            <div style="font-size:12px; font-weight:bold; color:#4c1d95;">
              ${escapeHtml(r.backup_data || (en ? 'No backup specified / Standard service' : 'Nessun backup specificato / Pulizia normale'))}
            </div>
          </div>

          <div class="doc-box" style="margin-bottom:8px;">
            <div class="doc-box-title">${en ? 'CUSTOMER REPORTED FAULT' : 'DIFETTO / ANOMALIA DICHIARATA DAL CLIENTE'}</div>
            <div style="font-size:11px; font-weight:600;">${escapeHtml(r.defect)}</div>
          </div>

          <div class="notes-lines">
            <strong>${en ? 'BENCH TECH NOTES / WORK DONE / PARTS USED:' : 'NOTE TECNICO / LAVORI ESEGUITI / RICAMBI UTILIZZATI:'}</strong>
          </div>
        </div>

        <div style="display:flex; justify-content:space-between; align-items:center; margin-top:8px; font-size:10px; border-top:1px solid #ddd; padding-top:4px;">
          <div>${en ? 'Estimate' : 'Preventivo'}: € ${(r.quote_amount || 0).toFixed(2)} | ${en ? 'Deposit' : 'Acconto'}: € ${(r.advance_amount || 0).toFixed(2)} | <strong>${en ? 'Balance' : 'Saldo'}: € ${due}</strong></div>
          <div style="transform:scale(0.8); transform-origin:right center;">${barcodeSVG}</div>
        </div>
      </div>
    `;

    document.getElementById('doubleReceiptContent').innerHTML = html;
    openModal('doubleReceiptModal');

  } catch (e) {
    console.warn('SmartAssist request failed:', e.message);
  }
}

// Vector Barcode SVG Generator
function generateBarcodeSVG(text) { return BirdeskCore.code39SVG(text); }

// =====================================================================
// GESTIONE SCHEDA (EDIT MODAL)
// =====================================================================
async function openEditModal(id) {
  const version = ++detailsVersion;
  try {
    const res = await BirdeskAuth.fetch('/smartassist/api/repairs/' + encodeURIComponent(id));
    if (!res.ok) return;
    const r = await res.json();
    if (version !== detailsVersion) return;
    currentRepair = r;

    document.getElementById('editTitle').textContent = saTr('ed_title_item', `⚙️ Scheda #${r.number}/${r.year} - ${r.customer_name}`, { num: r.number, year: r.year, name: r.customer_name });
    document.getElementById('edId').value = r.id;
    document.getElementById('edState').value = r.state_id;
    document.getElementById('edTracking').value = r.tracking_code || '';
    document.getElementById('edName').value = r.customer_name;
    document.getElementById('edCustomerType').value = r.customer_type || 'Privato';
    document.getElementById('edMobile').value = r.mobile;
    document.getElementById('edEmail').value = r.email || '';
    for (const [field, key] of Object.entries({edPhone:'phone', edSerial:'serial', edAccessories:'accessories', edReturnNotes:'return_notes'})) document.getElementById(field).value = r[key] || '';
    document.getElementById('edQuote').value = (r.quote_amount || 0).toFixed(2);
    document.getElementById('edPin').type = 'password';
    document.getElementById('edDeviceCategory').value = r.device_category || 'Computer';
    document.getElementById('edBrand').value = r.brand || '';
    document.getElementById('edModel').value = r.model;
    document.getElementById('edPin').value = r.pin || '';
    document.getElementById('edBackup').value = r.backup_data || '';
    document.getElementById('edDefect').value = r.defect;
    document.getElementById('edResolution').value = r.resolution || '';
    document.getElementById('edTotal').value = (r.total_amount || 0).toFixed(2);
    document.getElementById('edAdvance').value = (r.advance_amount || 0).toFixed(2);

    recalcDue();
    const form = document.getElementById('editForm');
    let remote = document.getElementById('repairRemote');
    if (!remote) {
      remote = document.createElement('button');
      remote.id = 'repairRemote';
      remote.type = 'button';
      remote.className = 'btn btn-secondary btn-sm';
      form.before(remote);
    }
    let edited = false;
    form.oninput = () => { edited = true; };
    const origin = {customerId:r.customer_id, customerName:r.customer_name,
      repairId:r.id, repairNumber:r.number + '/' + r.year};
    remote.hidden = !origin.customerId;
    remote.textContent = saTr('nav_remote', 'Teleassistenza') + ' →';
    remote.onclick = () => {
      if (edited && !confirm(saIsEn() ? 'Leave without saving repair edits?' : 'Passare alla teleassistenza senza salvare le modifiche alla scheda?')) return;
      BirdeskWorkspace.closeModal('editModal');
      BirdeskWorkspace.fromRecord(origin);
    };
    openModal('editModal');
  } catch (e) {
    console.warn('SmartAssist request failed:', e.message);
  }
}

function recalcDue() {
  const tot = parseFloat(document.getElementById('edTotal').value) || 0.0;
  const adv = parseFloat(document.getElementById('edAdvance').value) || 0.0;
  const due = Math.max(0, tot - adv);
  document.getElementById('edDueDisplay').textContent = '€ ' + due.toFixed(2);
}

async function submitEdit(e) {
  e.preventDefault();
  const id = document.getElementById('edId').value;
  const r = currentRepair || {};
  let amounts;
  try { amounts = repairAmounts({ quote_amount: 'edQuote', total_amount: 'edTotal', advance_amount: 'edAdvance' }); }
  catch (error) { alert(error.message); return; }
  const finish = BirdeskCore.beginSubmission(document.getElementById('editForm'));
  if (!finish) return;

  const payload = {
    ...r,
    state_id: parseInt(document.getElementById('edState').value),
    customer_name: document.getElementById('edName').value.trim(),
    customer_type: document.getElementById('edCustomerType').value,
    mobile: document.getElementById('edMobile').value.trim(),
    email: document.getElementById('edEmail').value.trim(),
    phone: document.getElementById('edPhone').value.trim(),
    serial: document.getElementById('edSerial').value.trim(),
    accessories: document.getElementById('edAccessories').value.trim(),
    return_notes: document.getElementById('edReturnNotes').value.trim(),
    device_category: document.getElementById('edDeviceCategory').value,
    brand: document.getElementById('edBrand').value.trim(),
    model: document.getElementById('edModel').value.trim(),
    pin: document.getElementById('edPin').value.trim(),
    backup_data: document.getElementById('edBackup').value.trim(),
    defect: document.getElementById('edDefect').value.trim(),
    resolution: document.getElementById('edResolution').value.trim(),
    ...amounts
  };

  try {
    const res = await BirdeskAuth.fetch('/smartassist/api/repairs/' + encodeURIComponent(id), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (res.ok) {
      closeModal('editModal');
      await loadRepairs();
      await loadStats();
    }
  } catch (e) {
    console.warn('SmartAssist request failed:', e.message);
    if (e.status === 409) alert(saIsEn() ? 'Another operator changed this ticket. Your draft is still open; copy your changes, then reopen the ticket to compare before saving.' : 'Un altro operatore ha modificato la scheda. La tua bozza è ancora aperta: copia le modifiche, poi riapri la scheda per confrontarle prima di salvare.');
  } finally { finish(); }
}

async function deleteCurrentRepair() {
  const id = document.getElementById('edId').value;
  if (!confirm(saTr('confirm_delete_repair', 'Eliminare definitivamente questa scheda di riparazione?'))) return;
  const finish = BirdeskCore.beginSubmission(document.getElementById('editForm'));
  if (!finish) return;
  try {
    const res = await BirdeskAuth.fetch('/smartassist/api/repairs/' + encodeURIComponent(id), { method: 'DELETE' });
    if (res.ok) {
      closeModal('editModal');
      await loadRepairs();
      await loadStats();
    }
  } catch (e) {
    console.warn('SmartAssist request failed:', e.message);
  } finally { finish(); }
}

// =====================================================================
// STORICO APPARATI PER CLIENTE
// =====================================================================
async function openCustomerHistoryModal(customerId, customerName) {
  const version = ++historyVersion;
  try {
    const res = await BirdeskAuth.fetch(`/smartassist/api/customers/${encodeURIComponent(customerId)}/repairs`);
    const history = await res.json();
    if (version !== historyVersion) return;

    document.getElementById('custHistoryTitle').textContent = saTr('hist_title_for', `📜 Storico Apparati di ${customerName}`, { name: customerName });
    const container = document.getElementById('custHistoryContent');

    if (!history || history.length === 0) {
      container.innerHTML = `<div style="text-align:center; padding:2rem; color:var(--text-secondary);">${escapeHtml(saTr('hist_empty', 'Nessun apparato registrato nello storico per questo cliente.'))}</div>`;
    } else {
      container.innerHTML = `
        <div style="margin-bottom:1rem; font-size:0.85rem; color:var(--text-secondary);">
          ${escapeHtml(saTr('hist_total', 'Totale apparati portati in assistenza:'))} <strong>${history.length}</strong>
        </div>
        <div class="table-responsive">
          <table>
            <thead>
              <tr>
                <th>${escapeHtml(saTr('th_ticket', 'Scheda'))}</th>
                <th>${escapeHtml(saTr('th_date', 'Data'))}</th>
                <th>${escapeHtml(saTr('flt_category', 'Tipo'))}</th>
                <th>${escapeHtml(saTr('th_device', 'Apparato'))}</th>
                <th>${escapeHtml(saTr('th_defect_backup', 'Difetto'))}</th>
                <th>${escapeHtml(saTr('th_state', 'Stato'))}</th>
                <th>${escapeHtml(saTr('th_balance', 'Totale'))}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${history.map(h => {
                const icon = getCategoryIcon(h.device_category);
                return `
                  <tr>
                    <td><strong>#${h.number}/${h.year}</strong></td>
                    <td style="white-space:nowrap; color:var(--text-secondary);">${escapeHtml(h.date ? h.date.substring(0,10) : '')}</td>
                    <td><span>${icon}</span> <small>${escapeHtml(h.device_category || 'Computer')}</small></td>
                    <td><strong>${escapeHtml(h.model)}</strong> <small style="color:var(--text-secondary);">${escapeHtml(h.brand || '')}</small></td>
                    <td style="font-size:0.8rem; color:var(--text-secondary); max-width:230px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(h.defect)}</td>
                    <td><span class="badge" style="background:rgba(255,255,255,0.08); color:var(--text-primary);">${escapeHtml(saStateName(h.state_id, h.state_name))}</span></td>
                    <td>€ ${(h.total_amount || 0).toFixed(2)}</td>
                    <td>
                      <button class="btn btn-secondary btn-sm" data-action="history-receipt" data-id="${escapeHtml(h.id)}">${escapeHtml(saTr('btn_receipt', '📄 Ricevuta'))}</button>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    openModal('custHistoryModal');
  } catch (e) {
    console.warn('SmartAssist request failed:', e.message);
  }
}

// =====================================================================
// ANAGRAFICA CLIENTI
// =====================================================================
const customerFields = {
  q: 'custSearchInput', city: 'custCity', email: 'custEmail', phone: 'custPhone',
  customer_type: 'custType', has_repairs: 'custRepairs', has_remote: 'custRemote',
  duplicate_group: 'custDuplicateGroup', sort: 'custSort'
};
const custEl = id => document.getElementById(id);

function setupCustomerFilters() {
  if (customerFiltersBound) return;
  customerFiltersBound = true;
  custEl('custFiltersToggle').addEventListener('click', () => {
    const filters = custEl('custFilters');
    filters.hidden = !filters.hidden;
    custEl('custFiltersToggle').setAttribute('aria-expanded', String(!filters.hidden));
  });
  custEl('custReset').addEventListener('click', () => {
    resetCustomerFilters(false);
    custEl('custSearchInput').focus();
    loadCustomers();
  });
  for (const id of [...Object.values(customerFields), 'custPageSize']) {
    const field = custEl(id);
    const immediate = field.tagName === 'SELECT';
    field.addEventListener(immediate ? 'change' : 'input', () => {
      // Invalidate pending responses immediately, including during the debounce.
      customerListVersion++;
      customerPage = 1;
      clearTimeout(customerSearchTimer);
      if (immediate) loadCustomers();
      else customerSearchTimer = setTimeout(loadCustomers, 230);
    });
  }
  for (const side of ['Top', 'Bottom']) {
    custEl('custPrev' + side).addEventListener('click', () => goToCustomerPage(customerPage - 1, side));
    custEl('custNext' + side).addEventListener('click', () => goToCustomerPage(customerPage + 1, side));
  }
  custEl('custJumpForm').addEventListener('submit', event => {
    event.preventDefault();
    goToCustomerPage(Number(custEl('custJump').value), 'Top');
  });
}

function resetCustomerFilters(suspend) {
  clearTimeout(customerSearchTimer);
  customerPage = customerPages = 1;
  lastCustomerFilterKey = '';
  for (const id of Object.values(customerFields)) custEl(id).value = '';
  custEl('custActiveFilters').hidden = true;
  if (suspend) {
    custEl('custFilters').hidden = true;
    custEl('custFiltersToggle').setAttribute('aria-expanded', 'false');
    custEl('custCountBottom').textContent = custEl('custPageBottom').textContent = custEl('custPageTotal').textContent = '';
    custEl('customersTableBody').setAttribute('aria-busy', 'false');
  }
}

function goToCustomerPage(page, side) {
  if (!Number.isInteger(page) || page < 1 || page > customerPages) return;
  customerPage = page;
  if (side === 'Bottom') custEl('custCountLabel').parentElement.scrollIntoView({ block: 'start' });
  return loadCustomers();
}

function renderCustomerPage(total, limit, count, status = '') {
  const format = n => new Intl.NumberFormat(saLocale()).format(n);
  const start = (customerPage - 1) * limit;
  const known = total !== null;
  customerPages = known ? Math.max(1, Math.ceil(total / limit)) : customerPage + (count === limit ? 1 : 0);
  const range = { from: format(start + 1), to: format(start + count), total: format(total) };
  let summary = status;
  if (!summary) {
    if (!known) summary = saTr('cust_visible', `${count} clienti in questa pagina`, { count });
    else if (!total) summary = saTr('no_customers_found', 'Nessun cliente trovato.');
    else if (total === 1) summary = saTr('cust_one', '1 cliente');
    else summary = saTr('cust_shown', `${range.from}–${range.to} di ${range.total} clienti`, range);
  }
  custEl('custCountLabel').textContent = custEl('custCountBottom').textContent = summary;
  const jump = custEl('custJump');
  jump.max = String(customerPages);
  jump.value = String(customerPage);
  jump.disabled = custEl('custGo').disabled = !!status || customerPages <= 1;
  custEl('custPageTotal').textContent = known && !status ? saTr('cust_pages', `di ${customerPages}`, { pages: customerPages }) : '';
  custEl('custPageBottom').textContent = status ? '' : known
    ? saTr('page_of', `Pagina ${customerPage} di ${customerPages}`, {page: customerPage, total: customerPages})
    : String(customerPage);
  for (const side of ['Top', 'Bottom']) {
    custEl('custPrev' + side).disabled = !!status || customerPage <= 1;
    custEl('custNext' + side).disabled = !!status || customerPage >= customerPages;
  }
}

async function loadCustomers() {
  clearTimeout(customerSearchTimer);
  const version = ++customerListVersion;
  const fields = {};
  for (const [key, id] of Object.entries(customerFields)) {
    const value = custEl(id).value.trim();
    if (value) fields[key] = value;
  }
  const active = Object.keys(fields).filter(key => key !== 'q').length;
  custEl('custActiveFilters').textContent = String(active);
  custEl('custActiveFilters').hidden = !active;
  const size = Number(custEl('custPageSize').value);
  const limit = [25, 50, 100].includes(size) ? size : 25;
  const params = new URLSearchParams({ ...fields, limit: String(limit) });
  if (lastCustomerFilterKey !== params.toString()) customerPage = 1;
  lastCustomerFilterKey = params.toString();
  params.set('offset', String((customerPage - 1) * limit));
  const tbody = custEl('customersTableBody');
  const invalidGroup = fields.duplicate_group && !/^(?:D\d{3}|\*)$/i.test(fields.duplicate_group);
  const invalidPhone = fields.phone && (!/\d/.test(fields.phone) || /[^\d+ ().-]/.test(fields.phone));
  if (invalidGroup || invalidPhone) {
    const hint = invalidGroup
      ? saTr('cust_group_error', 'Inserisci un codice come D001 oppure * per tutti i gruppi da verificare.')
      : saTr('cust_phone_error', 'Inserisci le cifre del cellulare o del telefono fisso.');
    renderCustomerPage(0, limit, 0, hint);
    tbody.replaceChildren();
    tbody.setAttribute('aria-busy', 'false');
    return;
  }
  tbody.setAttribute('aria-busy', 'true');
  renderCustomerPage(null, limit, 0, saTr('loading_customers', 'Caricamento clienti…'));
  try {
    const res = await BirdeskAuth.fetch('/smartassist/api/customers?' + params);
    if (!res.ok) throw new Error('customer-list');
    const custs = await res.json();
    if (version !== customerListVersion) return;
    if (!Array.isArray(custs)) throw new Error('customer-list');
    const header = res.headers?.get?.('X-Total-Count');
    const total = /^\d+$/.test(header) ? Number(header) : null;
    const last = total === null ? customerPage - 1 : Math.max(1, Math.ceil(total / limit));
    if (!custs.length && customerPage > 1 && last < customerPage) {
      customerPage = last;
      return loadCustomers();
    }
    renderCustomerPage(total, limit, custs.length);
    if (!custs.length) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; padding: 2rem;">${escapeHtml(saTr('no_customers_found', 'Nessun cliente trovato.'))}</td></tr>`;
      return;
    }

    tbody.innerHTML = custs.map(c => {
      const typeBadge = c.customer_type === 'Azienda'
        ? `<span class="customer-type company">${escapeHtml(saTr('badge_biz_short', 'AZIENDA'))}</span>`
        : `<span class="customer-type">${escapeHtml(saTr('badge_priv', 'PRIVATO'))}</span>`;

      return `
        <tr>
          <td style="font-family:monospace; color:var(--text-muted);">${escapeHtml(c.id)}
            ${c.duplicate_group ? `<span class="customer-group">${escapeHtml(saTr('cust_group_badge', 'Da verificare · ' + c.duplicate_group, { group: c.duplicate_group }))}</span>` : ''}
          </td>
          <td>
            <strong style="color:var(--text-primary);">${escapeHtml(c.name)}</strong> ${typeBadge}
            ${c.email ? `<br><small style="color:var(--text-secondary);">✉️ ${escapeHtml(c.email)}</small>` : ''}
            ${c.has_remote ? remoteShortcut(c.id, c.name) : ''}
          </td>
          <td>
            ${c.mobile ? `<span class="customer-phone">${escapeHtml(c.mobile)}</span>` : c.phone ? '' : '—'}
            ${c.phone ? `${c.mobile ? '<br>' : ''}<small style="color:var(--text-secondary);">${escapeHtml(saTr('cust_fixed', 'Fisso:'))} ${escapeHtml(c.phone)}</small>` : ''}
          </td>
          <td>${escapeHtml(c.city || '—')}</td>
          <td>
            <span class="customer-repairs">${escapeHtml(String(c.total_repairs ?? 0))}</span>
          </td>
          <td style="text-align: right;">
            <div class="table-actions"><button class="btn btn-secondary btn-sm" data-customer-edit="${escapeHtml(c.id)}">${escapeHtml(saTr('btn_edit', 'Modifica'))}</button><button class="btn btn-secondary btn-sm" data-customer-report="${escapeHtml(c.id)}" data-customer-name="${escapeHtml(c.name)}">${escapeHtml(saTr('btn_hours', 'Ore assistenza'))}</button><button class="btn btn-secondary btn-sm" data-action="history" data-customer-id="${escapeHtml(c.id)}" data-name="${escapeHtml(c.name)}">${escapeHtml(saTr('btn_history', 'Storico apparati'))}</button></div>
          </td>
        </tr>
      `;
    }).join('');
  } catch {
    if (version !== customerListVersion) return;
    tbody.replaceChildren();
    renderCustomerPage(null, limit, 0, saTr('cust_load_error', 'Impossibile caricare i clienti. Premi Aggiorna per riprovare.'));
  } finally {
    if (version === customerListVersion) tbody.setAttribute('aria-busy', 'false');
  }
}

// View switcher
function switchView(view) { BirdeskWorkspace.switchView(view); }

function resetFilters() {
  for (const id of ['searchInput', 'nameFilter', 'phoneFilter', 'categoryFilter', 'stateFilter', 'dateFromFilter', 'dateToFilter']) {
    const el = document.getElementById(id);
    if (el) el.value = '';
  }
  const prefSize = typeof window !== 'undefined' && window.BirdeskI18n?.getDefaultPageSize
    ? window.BirdeskI18n.getDefaultPageSize()
    : 25;
  const pageSizeEl = document.getElementById('pageSizeSelect');
  if (pageSizeEl) pageSizeEl.value = String(prefSize);
  resetRepairsPagination();
  repairsPageSize = prefSize;
  loadRepairs();
}

// =====================================================================
// WHATSAPP RAPIDO
// =====================================================================
async function openWhatsAppModal(repairId) {
  try {
    const res = await BirdeskAuth.fetch('/smartassist/api/repairs/' + encodeURIComponent(repairId));
    if (!res.ok) return;
    const r = await res.json();

    let phone = (r.mobile || r.phone || '').replace(/\D/g, '');
    if (phone.length === 10 && !phone.startsWith('39')) {
      phone = '39' + phone;
    }

    const due = (r.total_amount - r.advance_amount).toFixed(2);
    let tmpl = meta.shop.sms_text || 'Gentile [NOME], la informiamo che la sua riparazione #[ID_RPR_NO] ([MODEL]) è pronta per il ritiro. Saldo dovuto: €[DUE]. [SHOP]';

    let msg = tmpl
      .replace(/\[NOME\]/gi, r.customer_name || 'Cliente')
      .replace(/\[ID_RPR_NO\]/gi, `${r.number}/${r.year}`)
      .replace(/\[MODEL\]/gi, r.model || 'dispositivo')
      .replace(/\[DUE\]/gi, due)
      .replace(/\[SHOP\]/gi, meta.shop.name || '');

    document.getElementById('waPhone').value = '+' + phone;
    document.getElementById('waMsg').value = msg;
    openModal('waModal');
  } catch (e) {
    console.warn('SmartAssist request failed:', e.message);
  }
}

function sendWhatsApp() {
  const phone = document.getElementById('waPhone').value.replace(/\D/g, '');
  const msg = document.getElementById('waMsg').value;
  if (!phone) {
    alert(saTr('wa_invalid_phone', 'Numero cellulare non valido.'));
    return;
  }
  const url = `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`;
  window.open(url, '_blank', 'noopener,noreferrer');
  closeModal('waModal');
}

// Shop Settings Modal
function openShopModal() {
  const s = meta.shop || {};
  document.getElementById('shName').value = s.name || '';
  document.getElementById('shTag').value = s.tagline || '';
  document.getElementById('shAddr').value = s.address || '';
  document.getElementById('shVat').value = s.vat || '';
  document.getElementById('shPhone').value = s.phone || '';
  document.getElementById('shEmail').value = s.email || '';
  document.getElementById('shSms').value = s.sms_text || '';
  openModal('shopModal');
}

async function saveShop(e) {
  e.preventDefault();
  const finish = BirdeskCore.beginSubmission(document.getElementById('shopForm'));
  if (!finish) return;
  const payload = {
    name: document.getElementById('shName').value.trim(),
    tagline: document.getElementById('shTag').value.trim(),
    address: document.getElementById('shAddr').value.trim(),
    vat: document.getElementById('shVat').value.trim(),
    phone: document.getElementById('shPhone').value.trim(),
    email: document.getElementById('shEmail').value.trim(),
    sms_text: document.getElementById('shSms').value.trim()
  };

  try {
    const res = await BirdeskAuth.fetch('/smartassist/api/meta', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (res.ok) {
      closeModal('shopModal');
      await loadMetadata();
      for (const [field, key] of Object.entries({
        Name: 'name', Tag: 'tagline', Addr: 'address', Vat: 'vat', Phone: 'phone', Email: 'email', Sms: 'sms_text'
      })) {
        const control = document.getElementById('optShop' + field);
        if (control) control.value = payload[key];
      }
      BirdeskWorkspace.notify(saTr('shop_saved', 'Dati del laboratorio salvati con successo!'));
    }
  } catch (e) {
    console.warn('SmartAssist request failed:', e.message);
  } finally { finish(); }
}

// Modal helpers
function openModal(id) { BirdeskWorkspace.openModal(id); }
function closeModal(id) { BirdeskWorkspace.closeModal(id); }

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
