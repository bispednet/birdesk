// SmartAssist workflows — transport, event binding, auth and i18n via birdesk modules.
const saTr = (key, fb, vars) => (typeof window !== 'undefined' && window.BirdeskI18n?.t?.(key, vars)) || fb;
const saLocale = () => (typeof window !== 'undefined' && window.BirdeskI18n?.locale?.()) || 'it-IT';
const saStateName = (idOrName, fb) => (typeof window !== 'undefined' && window.BirdeskI18n?.stateName)
  ? window.BirdeskI18n.stateName(idOrName, fb)
  : (fb || String(idOrName || ''));
const saIsEn = () => typeof window !== 'undefined' && window.BirdeskI18n?.get?.() === 'en';
const saCategory = value => window.BirdeskI18n?.deviceCategory?.(value) || value || 'Dispositivo';
const saDeviceName = r => r.model ? [r.brand, r.model].filter(Boolean).join(' ')
  : [saCategory(r.device_category), r.brand].filter(Boolean).join(' ');
let meta = { shop: {}, states: [], suggestions: {} };
let allRepairs = [];
let currentRepair = null;
let debounceTimer = null;
let checkCustomerTimer = null;
let nameSearchTimer = null;
let customerLookupVersion = 0;
let currentCustomerType = 'Privato';
let currentDeviceCategory = 'PC fisso';
let currentPage = 1;
let repairsPageSize = 25;
let repairsTotal = 0;
let repairsQueryVersion = 0;
let repairStatsVersion = 0;
let metadataVersion = 0;
let legacyAssignment = false;
let repairAlertCounts = {};
let nextRepairAlert = Infinity;
let mineOnly = false;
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
let whatsAppDraft = null;
let whatsappVersion = 0;

let langListenerBound = false;

function suspendSmartAssist() {
  nextRepairAlert = Infinity;
  mineOnly = false;
  metadataVersion++;
  legacyAssignment = false;
  window.PickupDesk?.suspend();
  window.SmartAssistPrint?.reset();
  window.RepairDetail?.suspend();
  window.RepairFlow?.suspend();
  clearTimeout(debounceTimer); clearTimeout(checkCustomerTimer); clearTimeout(nameSearchTimer);
  clearWhatsAppDraft(true);
  dismissPickupPrompt();
  document.getElementById('edPickupInfo').replaceChildren();
  resetCustomerFilters(true);
  customerLookupVersion++; repairsQueryVersion++; detailsVersion++; customerListVersion++; receiptVersion++; historyVersion++;
  repairStatsVersion++;
  repairAlertCounts = {};
  document.getElementById('stateFilter').value = '';
  allRepairs = []; currentRepair = null; meta = { shop: {}, states: [], suggestions: {} };
  renderRepairAlerts();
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
    if (s.id === 500 && currentRepair?.state_id !== 500) return;
    if (currentRepair?.state_id === 450 && ![300,450].includes(s.id)) return;
    const option = new Option(saStateName(s.id, s.name), String(s.id));
    edState.appendChild(option);
  });
  if (prev) edState.value = prev;
}

// Old stores omit the flag. Keep the scope available even if a filtered page
// is empty. An explicit setting always takes precedence over past assignments.
function multiTechnician(workflow) {
  if (typeof meta.multi_technician === 'boolean') return meta.multi_technician;
  return !!(meta.operators?.length || legacyAssignment || workflow?.assignee_id || workflow?.assignee_name);
}

function renderRepairScope() {
  const enabled = multiTechnician();
  if (!enabled) mineOnly = false;
  document.getElementById('jobScope').hidden = !enabled;
  document.getElementById('scopeAll')?.setAttribute('aria-pressed',String(!mineOnly));
  document.getElementById('scopeMine')?.setAttribute('aria-pressed',String(mineOnly));
}

// Load Metadata & Suggestions
async function loadMetadata() {
  const version = ++metadataVersion;
  try {
    const res = await BirdeskAuth.fetch('/smartassist/api/meta');
    const next = await res.json();
    if (version !== metadataVersion) return;
    const wasMine = mineOnly, wasTeam = multiTechnician(), previous = meta.operators;
    meta = next;
    window.BirdeskWorkspace?.syncWorkshopMode?.();
    if (typeof meta.multi_technician === 'boolean') legacyAssignment = false;
    renderRepairScope();

    if (meta.shop && meta.shop.name) {
      document.getElementById('shopNameHeader').textContent = meta.shop.name;
      document.getElementById('shopTaglineHeader').textContent = meta.shop.tagline || saTr('shop_tagline_default', 'Laboratorio Assistenza e Riparazioni');
      document.title = meta.shop.name + ' — SmartAssist';
    } else {
      document.title = 'SmartAssist — Gestionale';
    }

    populateRepairStates();
    if (wasTeam !== multiTechnician() || JSON.stringify(previous) !== JSON.stringify(meta.operators)) {
      if (allRepairs.length) renderRepairsTable(allRepairs);
      window.RepairDetail?.refreshTeam?.();
    }
    // Drop just the technician filter. A pending "mine" response must not
    // replace the full queue after a shop switches back to single mode.
    if (wasMine && !mineOnly) {
      currentPage = 1;
      await loadRepairs();
    }
    return true;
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

function setDeviceCategory(cat) {
  currentDeviceCategory = cat;
  document.getElementById('wzDeviceCategory').value = cat;
  // Reusing an old device must not turn a generic Computer into a desktop.
  const group = document.querySelector('.device-category-group');
  group.querySelectorAll('[data-legacy-category]').forEach(button => button.remove());
  if (!Array.from(group.querySelectorAll('[data-device-category]')).some(b => b.dataset.deviceCategory === cat)) {
    const extra = document.createElement('button');
    extra.type = 'button';
    extra.className = 'device-cat-btn';
    extra.dataset.legacyCategory = '';
    extra.dataset.deviceCategory = cat;
    extra.textContent = cat;
    group.append(extra);
  }
  for (const button of group.querySelectorAll('[data-device-category]')) {
    const selected = button.dataset.deviceCategory === cat;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', String(selected));
  }
  renderCategorySpecificChips(cat);
}

// Both forms accept free text. Suggestions are looked up when the operator
// opens the list so a category change never replaces an existing brand.
function bindBrandPicker(prefix) {
  const input = document.getElementById(prefix + 'Brand');
  const category = document.getElementById(prefix + 'DeviceCategory');
  const list = document.getElementById(prefix + 'Brands');
  const toggle = input.parentElement.querySelector('button');
  let active = -1;
  function close() {
    active = -1;
    list.hidden = true;
    list.replaceChildren();
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }
  function show(query = '') {
    close();
    const brands = meta.suggestions?.brands?.[category.value];
    if (!Array.isArray(brands)) return;
    const match = query.trim().toLowerCase();
    for (const brand of brands) {
      if (typeof brand !== 'string' || !brand.toLowerCase().includes(match)) continue;
      const option = document.createElement('div');
      option.id = list.id + '-' + list.childElementCount;
      option.setAttribute('role','option');
      option.setAttribute('aria-selected','false');
      option.textContent = brand;
      list.append(option);
    }
    if (!list.childElementCount) return;
    list.hidden = false;
    // Both forms scroll inside a modal with a sticky header. Keep the menu
    // on screen even when the input is near the bottom at a high zoom.
    const modal = input.closest('.modal');
    const rect = input.getBoundingClientRect();
    const scale = rect.height / input.offsetHeight || 1;
    const above = (rect.top - modal.querySelector('.modal-header').getBoundingClientRect().bottom) / scale;
    const below = (modal.getBoundingClientRect().bottom - rect.bottom) / scale;
    // Keep the selected category visible if at least four rows fit below.
    const opensAbove = above > below && below < 160;
    list.style.setProperty('--brand-room', Math.max(0, (opensAbove ? above : below) - 8) + 'px');
    list.classList.toggle('above', opensAbove);
    list.scrollTop = 0;
    input.setAttribute('aria-expanded', 'true');
  }
  function choose(option) {
    input.value = option.textContent;
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.dispatchEvent(new Event('change',{bubbles:true}));
    close();
  }
  toggle.addEventListener('mousedown', event => event.preventDefault());
  toggle.addEventListener('click', () => {
    input.focus();
    if (list.hidden) show(); else close();
  });
  input.addEventListener('click', () => show());
  input.addEventListener('input', () => show(input.value));
  input.addEventListener('blur', close);
  list.addEventListener('mousedown', event => event.preventDefault());
  list.addEventListener('click', event => {
    if (event.target.matches('[role="option"]')) choose(event.target);
  });
  input.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (active >= 0) choose(list.children[active]);
      document.getElementById(prefix + 'Model').focus();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (list.hidden) show();
      const count = list.childElementCount;
      if (!count) return;
      event.preventDefault();
      if (active >= 0) list.children[active].setAttribute('aria-selected','false');
      active = event.key === 'ArrowDown' ? (active + 1) % count : (active <= 0 ? count : active) - 1;
      const option = list.children[active];
      option.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', option.id);
      option.scrollIntoView({block:'nearest'});
    }
  });
}

// Render Category-Specific Suggestion Chips
function renderCategorySpecificChips(cat) {
  const sug = meta.suggestions || {};

  const defectContainer = document.getElementById('defectChips');
  if (defectContainer) {
    const defects = (sug.defects && sug.defects[cat]) ? sug.defects[cat] : [];
    defectContainer.innerHTML = defects.map(d => `
      <button type="button" class="chip" data-action="defect" data-value="${escapeHtml(d)}">${escapeHtml(d)}</button>
    `).join('');
  }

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
  unlinkWarranty();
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
  if (document.getElementById('wzCustomerId').value !== c.id) unlinkWarranty();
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

  for (const button of document.querySelectorAll('[data-repair-alert]')) {
    button.addEventListener('click', () => selectRepairAlert(button.dataset.repairAlert));
  }
  document.getElementById('clearRepairAlert').addEventListener('click', () => selectRepairAlert(''));
  for (const id of ['scopeAll','scopeMine']) {
    document.getElementById(id).onclick = () => {
      if (!multiTechnician() || mineOnly === (id === 'scopeMine')) return;
      mineOnly = id === 'scopeMine';
      currentPage = 1;
      loadRepairs();
    };
  }
  setupCustomerFilters();
}

// A global count opens the entire queue, even after a search or a page change.
// The state selector owns the filter so choosing another state always replaces it.
async function selectRepairAlert(key) {
  clearTimeout(debounceTimer);
  const state = document.getElementById('stateFilter');
  const priorButton = document.querySelector('#repairAlerts [aria-pressed="true"]');
  const selecting = key && state.value !== 'alert-' + key;
  if (selecting) {
    clearRepairFilters();
    const option = document.getElementById('repairAlertOption');
    option.hidden = false;
    option.value = 'alert-' + key;
    state.value = option.value;
  } else {
    state.value = '';
  }
  currentPage = 1;
  const loaded = loadRepairs();
  if (!selecting) {
    (priorButton && !priorButton.hidden ? priorButton : state).focus({preventScroll:true});
    return;
  }
  await loaded;
  if (state.value !== 'alert-' + key) return;
  const first = document.querySelector('#repairsTableBody tr');
  if (first && first.getBoundingClientRect().top > window.innerHeight - 80) {
    first.scrollIntoView({block:'nearest',inline:'nearest'});
  }
}

function renderRepairAlerts() {
  renderRepairScope();
  const state = document.getElementById('stateFilter').value;
  const option = document.getElementById('repairAlertOption');
  let visible = false, active = false;
  for (const button of document.querySelectorAll('[data-repair-alert]')) {
    const key = button.dataset.repairAlert;
    const count = repairAlertCounts[key];
    const selected = state === 'alert-' + key;
    const total = Number.isSafeInteger(count) && count > 0 ? count : 0;
    button.hidden = !selected && !total;
    button.setAttribute('aria-pressed', String(selected));
    button.querySelector('b').textContent = total.toLocaleString(saLocale());
    if (!button.hidden) visible = true;
    if (selected) {
      active = true;
      option.textContent = button.querySelector('span').textContent + ' · ' + button.querySelector('small').textContent;
    }
  }
  option.hidden = !active;
  document.getElementById('clearRepairAlert').hidden = !active;
  document.getElementById('repairAlerts').hidden = !visible;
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
    mine: mineOnly && multiTechnician(),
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
  const option = document.getElementById('repairAlertOption');
  const queue = option && !option.hidden ? option.textContent + ' · ' : '';
  const summary = queue + (total === 0
    ? saTr('no_repairs_found', 'Nessun intervento trovato')
    : total === 1 ? (saIsEn() ? '1 repair' : '1 intervento')
    : saTr('repairs_shown', `Mostrati ${fromIdx}–${toIdx} di ${formattedTotal} interventi`, { from: fromIdx, to: toIdx, total: formattedTotal }));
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
  const version = ++repairStatsVersion;
  try {
    const res = await BirdeskAuth.fetch('/smartassist/api/stats');
    const s = await res.json();
    if (version !== repairStatsVersion) return;
    repairAlertCounts = s.alerts || {};
    nextRepairAlert = s.next_alert_in_ms > 0 ? Date.now() + s.next_alert_in_ms : Infinity;
    renderRepairAlerts();
    document.getElementById('statOpen').textContent = s.open_repairs;
    document.getElementById('statWaiting').textContent = s.waiting_parts;
    document.getElementById('statReady').textContent = s.ready_to_pickup;
    document.getElementById('statRevenue').textContent = '€ ' + (s.month_revenue || 0).toFixed(2);
    if (typeof s.multi_technician === 'boolean' && s.multi_technician !== meta.multi_technician) {
      await loadMetadata();
    }
  } catch (e) {
    console.warn('SmartAssist request failed:', e.message);
  }
}

async function loadRepairs() {
  dismissPickupPrompt();
  renderRepairAlerts();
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
  if (f.mine) params.set('mine', 'true');
  if (f.state.startsWith('alert-')) params.set('alert', f.state.slice(6));
  else if (f.state === 'pickup-overdue' || f.state === 'pickup-pending') params.set('pickup', f.state.slice(7));
  else if (f.state) params.set('state', f.state);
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

    if (currentPage > 1 && results.length === 0) {
      currentPage = Math.max(1, Math.ceil(repairsTotal / repairsPageSize));
      if (repairsTotal > 0) return loadRepairs();
    }

    allRepairs = results;
    if (typeof meta.multi_technician !== 'boolean' && !legacyAssignment &&
        results.some(r => r.workflow?.assignee_id || r.workflow?.assignee_name)) {
      legacyAssignment = true;
      renderRepairScope();
    }
    renderRepairsTable(allRepairs);
    renderRepairsPagination(allRepairs.length);
  } catch (e) {
    console.warn('SmartAssist request failed:', e.message);
  }
}

function getCategoryIcon(cat) {
  switch (cat) {
    case 'PC fisso': return '🖥️';
    case 'Altro': return '🔧';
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

// Compare Rome calendar dates, including across daylight saving changes.
const pickupCalendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' });
function pickupDay(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? NaN : Date.parse(pickupCalendar.format(date)) / 86400000;
}

function pickupInfo(r) {
  const en = saIsEn();
  const first = r.pickup_notified_at, last = r.pickup_last_notified_at;
  if (!first) return en ? 'Waiting for first notice' : 'Da avvisare';
  const firstDay = pickupDay(first);
  // Use the same clock as the server's alert counts. Older stores omit pickup_days.
  const serverDays = Number.isInteger(r.pickup_days);
  const days = serverDays ? r.pickup_days : pickupDay(Date.now()) - firstDay;
  const reminderDay = last ? pickupDay(last) - firstDay : NaN;
  const finalReminder = reminderDay >= 90 && reminderDay <= days &&
    (serverDays ? r.alert !== 'reminder' : Date.parse(last) <= Date.now());
  const time = (when, name) => `<time class="${name}" datetime="${escapeHtml(when)}">${escapeHtml(BirdeskCore.dateTime(when))}</time>`;
  const lines = [`${en ? 'First notice' : 'Primo avviso'} ${time(first, 'pickup-first')}`];
  if (r.pickup_agreed_on) {
    const when = r.pickup_agreed_on.split('-').reverse().join('/');
    lines.push(`<strong>${en ? 'Agreed pickup' : 'Ritiro concordato'} · ${escapeHtml(when)}</strong>`);
  }
  if (last && last !== first) {
    if (finalReminder) lines.push(en ? 'Final reminder recorded' : 'Ultimo sollecito registrato');
    const label = finalReminder ? (en ? 'Latest message' : 'Ultimo messaggio') : (en ? 'Latest contact' : 'Ultimo contatto');
    lines.push(`${label} ${time(last, 'pickup-last')}`);
  }
  if (days >= 90 && !finalReminder) {
    lines.push(`<strong class="pickup-overdue">${en ? 'Final reminder due' : 'Ultimo sollecito da inviare'}</strong>`);
  } else if (days >= 120 && finalReminder) {
    lines.push(`<strong class="pickup-overdue">${en ? 'Review case' : 'Verifica pratica'}</strong>`);
    lines.push(en
      ? 'Before acting, check that the item is unrepaired and verify the required authorisations.'
      : 'Prima di procedere, verifica che il bene non sia stato riparato e controlla le autorizzazioni.');
  }
  return lines.join('<br>');
}

function updatePickupEditor() {
  const state = document.getElementById('edState');
  const ready = state.value === '600';
  const parts = currentRepair?.alert === 'parts' && state.value === '400';
  document.getElementById('edPartsHint').hidden = !parts;
  state.setAttribute('aria-describedby', parts ? 'edPartsHint' : ready ? 'edPickupInfo' : '');
  const info = document.getElementById('edPickupInfo');
  document.getElementById('edSaveNotice').hidden = !ready;
  info.hidden = !ready;
  info.innerHTML = ready && currentRepair ? pickupInfo(currentRepair) : '';
}

function dismissPickupPrompt() {
  document.getElementById('pickupPrompt').hidden = true;
  document.getElementById('pickupTicket').textContent = '';
  document.getElementById('pickupNow').removeAttribute?.('data-id');
}

function showPickupPrompt(r) {
  const prompt = document.getElementById('pickupPrompt');
  const ticket = `#${r.number}/${r.year} · ${r.customer_name}`;
  document.getElementById('pickupTicket').textContent = `${ticket} · ${saIsEn() ? 'Ready for pickup' : 'Pronto per il ritiro'}`;
  document.getElementById('pickupNow').dataset.id = r.id;
  prompt.hidden = false;
  prompt.scrollIntoView({ block: 'nearest' });
}

function renderRepairsTable(list) {
  const tbody = document.getElementById('repairsTableBody');
  if (!list || list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" style="text-align: center; padding: 2.5rem; color: var(--text-secondary);">${escapeHtml(saTr('no_repairs_table', 'Nessuna scheda trovata.'))}</td></tr>`;
    return;
  }

  const queue = document.getElementById('stateFilter').value;
  const editLabel = saTr('btn_edit', 'Modifica');
  tbody.innerHTML = list.map(r => {
    const dateFormatted = escapeHtml(r.created_at ? r.created_at.substring(0, 10) : '');
    const pinTitle = saIsEn() ? 'Open ticket to view unlock PIN' : 'Apri la scheda per visualizzare il PIN';
    const pinBadge = (r.pin_present || r.pin) ? `<button type="button" class="pin-tag" title="${escapeHtml(pinTitle)}" data-action="detail" data-id="${escapeHtml(r.id)}">${escapeHtml(saIsEn() ? '🔒 Present' : '🔒 Presente')}</button>` : '<span style="color:var(--text-muted); font-size:0.75rem;">-</span>';
    const defect = BirdeskCore.receiptText(r.defect, '', false, true);
    const backup = BirdeskCore.receiptText(r.backup_data, '', false, true);
    const backupTitle = (saIsEn() ? 'Backup data: ' : 'Dati da salvare: ') + backup;
    const backupBadge = backup ? `<br><span class="backup-tag" title="${escapeHtml(backupTitle)}">💾 ${escapeHtml(backup)}</span>` : '';
    const due = (r.total_amount - r.advance_amount).toFixed(2);
    const hasAdvance = r.advance_amount > 0 ? `<br><small style="color:var(--text-muted)">${escapeHtml(saTr('advance_paid', `Acc: €${r.advance_amount.toFixed(2)}`, { amt: r.advance_amount.toFixed(2) }))}</small>` : '';
    const catIcon = getCategoryIcon(r.device_category);
    const custTypeBadge = r.customer_type === 'Azienda' ? '<span style="font-size:9px; background:#7c3aed; color:var(--text-primary); padding:1px 4px; border-radius:3px; margin-left:4px;">BIZ</span>' : '';
    const displayState = saStateName(r.state_id, r.state_name);
    const ready = r.state_id === 600;
    const focusState = !ready && r.alert && queue === 'alert-' + r.alert;
    const stateAge = !ready && r.alert && Number.isInteger(r.state_days) && r.state_days > 0
      ? (saIsEn()
        ? `${r.state_since_approximate ? 'At least ' : ''}${r.state_days} days in this status`
        : `Da ${r.state_since_approximate ? 'almeno ' : ''}${r.state_days} giorni`)
      : '';
    const noticeLabel = window.PickupDesk?.label(r) || (r.pickup_notified_at ? (saIsEn() ? 'Send reminder' : 'Invia sollecito') : saTr('pickup_notify', 'Avvisa via WhatsApp'));

    return `
      <tr data-repair-id="${escapeHtml(r.id)}">
        <td>
          <button type="button" class="ticket-number" data-action="detail" data-id="${escapeHtml(r.id)}" title="${saIsEn() ? 'View ticket' : 'Consulta scheda'}">#${r.number}/${r.year}</button>
          <br><small class="repair-tracking mono" title="${escapeHtml(r.tracking_code || '')}">${escapeHtml(r.tracking_code || '')}</small>
        </td>
        <td style="white-space:nowrap; font-size:0.8rem; color:var(--text-secondary);">${dateFormatted}</td>
        <td>
          <strong style="color:var(--text-primary); cursor:pointer;" data-action="history" data-customer-id="${escapeHtml(r.customer_id)}" data-name="${escapeHtml(r.customer_name)}" tabindex="0" role="button">${escapeHtml(r.customer_name)}</strong> ${custTypeBadge}
          ${r.mobile ? `<br><span class="repair-mobile">📞 ${escapeHtml(r.mobile)}</span>` : ''}
          ${r.phone ? `<br><span style="font-family:monospace; font-size:0.74rem; color:var(--text-secondary);">☎️ ${escapeHtml(r.phone)}</span>` : ''}
          ${r.email ? `<br><small style="color:var(--text-secondary); font-size:0.72rem;">✉️ ${escapeHtml(r.email)}</small>` : ''}
          ${r.has_remote ? remoteShortcut(r.customer_id, r.customer_name, r) : ''}
          ${ready ? `<button type="button" class="btn btn-whatsapp btn-sm pickup-action" data-action="whatsapp" data-pickup="true" data-id="${escapeHtml(r.id)}">${escapeHtml(noticeLabel)}</button>` : ''}
        </td>
        <td>
          <span style="font-size:0.85rem;">${catIcon}</span> <strong style="color:var(--text-primary);">${escapeHtml(r.model || saCategory(r.device_category))}</strong>
          ${r.brand ? `<br><small style="font-size:0.75rem; color:var(--text-secondary);">${escapeHtml(r.brand)}</small>` : ''}
        </td>
        <td>
          <div style="max-width:260px; font-size:0.8rem; color:var(--text-secondary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" title="${escapeHtml(defect)}">
            ${escapeHtml(defect)}
          </div>
          ${backupBadge}
        </td>
        <td>${pinBadge}</td>
        <td>
          <strong>€ ${due}</strong>
          ${hasAdvance}
        </td>
        <td>
          ${window.RepairFlow?.selector(r) || escapeHtml(displayState)}
          ${window.PickupDesk?.row(r) || ''}
          ${r.epson_receipt ? `<div class="checkout-receipt">${escapeHtml(r.epson_receipt)}</div>` : ''}
          ${r.epson_pending ? `<div class="checkout-pending">${saIsEn() ? 'Receipt to check' : 'Scontrino da verificare'}</div>` : ''}
          ${ready ? `<div class="pickup-info">${pickupInfo(r)}</div>` : ''}
          ${stateAge ? `<div class="repair-state-age">${stateAge}</div>` : ''}
        </td>
        <td style="text-align: right;">
          ${r.epson_pending ? `<button type="button" class="btn btn-secondary btn-sm handover-action" data-action="epson-review">${saIsEn() ? 'Check receipt' : 'Verifica in cassa'}</button>` : ''}
          ${ready && !r.epson_pending && !r.epson_receipt ? `<button type="button" class="btn btn-primary btn-sm handover-action" data-action="handover" data-id="${escapeHtml(r.id)}">${saIsEn() ? 'Return device' : 'Riconsegna'}</button>` : ''}
          ${['B','I'].includes(r.handover_document) ? `<button type="button" class="btn btn-secondary btn-sm handover-action" data-action="handover-download" data-id="${escapeHtml(r.id)}" title="${saIsEn() ? 'Download the existing Easyfatt document' : 'Recupera il documento Easyfatt già preparato'}">${saIsEn() ? 'Download XML' : 'Scarica XML'}</button>` : ''}
          <div style="display:flex; justify-content:flex-end; gap:0.35rem;">
            ${!ready && r.mobile ? `<button class="btn btn-whatsapp btn-sm" title="WhatsApp" data-action="whatsapp" data-id="${escapeHtml(r.id)}">💬</button>` : ''}
            <button class="btn btn-secondary btn-sm" title="${escapeHtml(saTr('rcp_title', 'Stampa Ricevuta Doppia A4'))}" data-action="receipt" data-id="${escapeHtml(r.id)}">${escapeHtml(saTr('btn_print', '📄 Stampa'))}</button>
            ${r.epson_pending || r.epson_receipt ? '' : `<button type="button" class="btn ${ready ? 'btn-secondary' : 'btn-primary'} btn-sm" title="${escapeHtml(editLabel)}" aria-label="${escapeHtml(editLabel)} #${r.number}/${r.year}" data-action="edit" data-id="${escapeHtml(r.id)}" data-focus-state="${!!focusState}">✏️</button>`}
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

// =====================================================================
// WIZARD ACCETTAZIONE RAPIDA (INGRESSO APPARATO)
// =====================================================================
function openWizard(previous = null) {
  customerLookupVersion++;
  clearTimeout(checkCustomerTimer); clearTimeout(nameSearchTimer);
  document.getElementById('wizardForm').reset();
  unlinkWarranty();
  window.SmartAssistPrint?.updateIntakeLabel();
  document.getElementById('wzPin').type='password';
  document.querySelectorAll('[data-action="reveal-pin"]').forEach(button=>{button.textContent=saTr('pin_show','Mostra');button.setAttribute('aria-pressed','false');});
  document.getElementById('wzCustomerId').value = '';
  document.getElementById('wzCity').value = '';
  document.getElementById('wzExistingAlert').style.display = 'none';
  document.getElementById('wzHistoryBox').style.display = 'none';
  document.getElementById('wzNameDropdown').style.display = 'none';
  setCustomerType('Privato');
  setDeviceCategory('PC fisso');
  if (previous?.id) {
    setCustomerType(previous.customer_type || 'Privato');
    for (const [field,key] of Object.entries({wzCustomerId:'customer_id',wzName:'customer_name',wzMobile:'mobile',
      wzPhone:'phone',wzEmail:'email',wzCity:'city',wzVatNo:'vat_no'})) {
      document.getElementById(field).value = previous[key] || '';
    }
    linkWarranty(previous);
  }
  openModal('wizardModal', document.getElementById(previous?.id ? 'wzDefect' : 'wzName'));
}

function unlinkWarranty() {
  const parent = document.getElementById('wzParent');
  if (parent.dataset.id) document.getElementById('wzWarranty').value = 'none';
  delete parent.dataset.id;
  document.getElementById('wzParentLabel').textContent = '';
  parent.hidden = true;
}

function linkWarranty(r) {
  // Only identify the device. Never copy previous unlock details, tasks or charges.
  setDeviceCategory(r.device_category || 'Computer');
  for (const [field,key] of Object.entries({wzBrand:'brand',wzModel:'model',wzSerial:'serial'})) {
    document.getElementById(field).value = r[key] || '';
  }
  document.getElementById('wzWarranty').value = 'shop';
  const parent = document.getElementById('wzParent');
  parent.dataset.id = r.id;
  document.getElementById('wzParentLabel').textContent = '#' + r.number + '/' + r.year;
  parent.hidden = false;
  document.getElementById('wzHistoryBox').style.display = 'none';
}

function warrantyButton(r) {
  return r.state_id === 700 && !r.epson_pending
    ? `<button type="button" class="btn btn-secondary btn-sm" data-warranty-id="${escapeHtml(r.id)}">${saIsEn() ? 'Warranty return' : 'Rientro in garanzia'}</button>`
    : '';
}

async function warrantyFromHistory(event) {
  const button = event.target.closest('[data-warranty-id]');
  if (!button || button.disabled) return;
  const inWizard = !!button.closest('#wizardForm');
  const modal = button.closest('.modal-overlay');
  const version = inWizard ? customerLookupVersion : historyVersion;
  const id = button.dataset.warrantyId;
  button.disabled = true;
  try {
    const r = await BirdeskAuth.request('/smartassist/api/repairs/' + encodeURIComponent(id), 'GET');
    if (!button.isConnected || !modal.classList.contains('active') ||
        version !== (inWizard ? customerLookupVersion : historyVersion)) return;
    if (r.id !== id || r.state_id !== 700 || r.epson_pending ||
        (inWizard && r.customer_id !== document.getElementById('wzCustomerId').value)) {
      BirdeskWorkspace.notify(saIsEn() ? 'Ticket changed. Refresh the history.' : 'Scheda modificata. Aggiorna lo storico.', 'error');
      return;
    }
    if (inWizard) {
      linkWarranty(r);
      document.getElementById('wzDefect').focus();
    } else {
      closeModal('custHistoryModal');
      openWizard(r);
    }
  } catch (error) {
    if (modal.classList.contains('active')) BirdeskWorkspace.notify(error.message, 'error');
  } finally { button.disabled = false; }
}

function onMobileInput() {
  unlinkWarranty();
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
                <span>${icon}</span> <strong style="color:var(--text-primary);">${escapeHtml(h.model || saCategory(h.device_category))}</strong>
                ${h.brand ? `<span style="color:var(--text-secondary); margin-left:4px;">(${escapeHtml(h.brand)})</span>` : ''}
                <small style="color:var(--text-muted); margin-left:6px;">#${h.number}/${h.year} • ${escapeHtml(h.date ? h.date.substring(0,10) : '')}</small>
                <br><small style="color:var(--text-secondary);">${escapeHtml((h.defect || '').substring(0, 60))}</small>
              </div>
              <button type="button" class="btn btn-secondary btn-sm" data-action="past-device" data-category="${escapeHtml(h.device_category || 'Computer')}" data-brand="${escapeHtml(h.brand)}" data-model="${escapeHtml(h.model)}">
                ${escapeHtml(saTr('hist_use_device', 'Usa questo apparato'))}
              </button>
              ${warrantyButton(h)}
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
  unlinkWarranty();
  document.getElementById('wzSerial').value = '';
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
  if (!defect) {
    alert(saTr('err_missing_dev', 'Descrivi il difetto segnalato dal cliente.'));
    document.getElementById('wzDefect').focus();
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
  const warranty = document.getElementById('wzWarranty').value;
  if (warranty && warranty !== 'none') {
    const parent_id = document.getElementById('wzParent').dataset.id;
    payload.workflow = {warranty, ...(parent_id ? {parent_id} : {})};
  }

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

    // The intake is committed. A printing error must never resubmit the ticket.
    openDoubleReceipt(created.id);

  } catch (e) {
    console.warn('SmartAssist request failed:', e.message);
    alert(e.message || saTr('err_server', 'Errore di connessione al server.'));
  } finally { finish(); }
}

// =====================================================================
// A4 INTAKE RECEIPT. The workshop copy stays attached to the device.
// Store only the preference, never a device credential. It is local to the
// current desktop or browser profile, like the other display preferences.
const printPrivacyKey = 'smartassist-hide-print-secrets';
function hidePrintedCredentials() {
  try { return window.localStorage.getItem(printPrivacyKey) === '1'; }
  catch { return false; }
}
function setHidePrintedCredentials(hide) {
  try {
    if (hide) window.localStorage.setItem(printPrivacyKey, '1');
    else window.localStorage.removeItem(printPrivacyKey);
    return hidePrintedCredentials() === hide;
  } catch { return false; }
}

async function openDoubleReceipt(repairId, previewOnly = false) {
  if (window.SmartAssistPrint?.busy()) return;
  const version = ++receiptVersion;
  try {
    const res = await BirdeskAuth.fetch('/smartassist/api/repairs/' + encodeURIComponent(repairId));
    if (!res.ok) throw new Error('receipt');
    const r = await res.json();
    if (version !== receiptVersion) return;
    const shop = meta.shop || {};
    const en = saIsEn();
    const hideCredentials = hidePrintedCredentials();
    const text = (value, customer = false) => escapeHtml(BirdeskCore.receiptText(value, r.pin || '', customer, hideCredentials));
    // Never print a partial password that could be mistaken for a valid one.
    const unlock = !hideCredentials && r.pin ? escapeHtml(r.pin) :
      (r.pin_present || r.pin) ? (en ? 'See ticket for PIN' : 'Consulta il PIN in scheda') :
        (en ? 'No PIN recorded' : 'Nessun PIN registrato');
    const logo = '<img class="doc-logo" src="/smartassist/assets/bisped-original.svg" alt="BISP&amp;D" width="439" height="97">';
    const ticket = `${en ? 'Ticket' : 'Scheda'} #${escapeHtml(String(r.number))}/${escapeHtml(String(r.year))}`;
    const date = escapeHtml(String(r.created_at || '').slice(0, 10).replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3/$2/$1'));
    const type = r.customer_type === 'Azienda' ? (en ? 'Business' : 'Azienda') : (en ? 'Private' : 'Privato');
    const code = String(r.tracking_code || `SA-${r.number}`);
    const barcode = generateBarcodeSVG(code);
    const money = n => BirdeskCore.money(Math.round(Number(n || 0) * 100));
    const due = Math.round(Number(r.total_amount || 0) * 100) - Math.round(Number(r.advance_amount || 0) * 100);
    const terms = en
      ? '<strong>120 days</strong> after the ready-for-collection notice and following a final reminder on day 90, the workshop will begin the procedures permitted by law for the disposal of <strong>unrepaired and uncollected</strong> items. Disposal requires the owner’s authorisation or another legal basis. Agreed charges remain payable. Terms at'
      : 'Trascorsi <strong>120 giorni</strong> dalla comunicazione di disponibilità al ritiro, previo ultimo sollecito al 90° giorno, il laboratorio avvierà le procedure consentite dalla legge per la dismissione dei beni <strong>non riparati e non ritirati</strong>. Smaltimento solo con autorizzazione del proprietario o altro titolo di legge. Restano dovuti i corrispettivi pattuiti. Condizioni su';
    const termsLink = 'bisped.net/ritiro';
    const ticketHeader = `<div class="doc-number">
      <div class="doc-ticket">${ticket}</div>
      <div class="doc-date">${en ? 'Checked in' : 'Accettato il'} ${date} · ${type}</div>
    </div>`;
    const device = customer => `<div class="doc-box doc-device">
      <div class="doc-label">${en ? 'Device' : 'Apparato'}${r.model ? ' · ' + text(saCategory(r.device_category), customer) : ''}</div>
      <strong class="doc-main">${text(saDeviceName(r), customer)}</strong>
      ${r.serial ? `<div class="doc-single">S/N ${text(r.serial, customer)}</div>` : ''}
      <div class="doc-single">${en ? 'Accessories' : 'Accessori'} · <b>${text(r.accessories || (en ? 'Device only' : 'Solo apparato'), customer)}</b></div>
    </div>`;
    const issue = customer => `<div class="doc-box doc-fault">
      <div class="doc-label">${en ? 'Reported fault' : 'Difetto dichiarato dal cliente'}</div>
      <div class="doc-wrap">${text(r.defect || '—', customer)}</div>
    </div>`;
    document.getElementById('doubleReceiptContent').innerHTML = `
      <section class="receipt-half receipt-lab">
        <div class="doc-header">
          ${logo}
          <div class="doc-head-left">
            <div class="doc-title">${en ? 'Workshop' : 'Laboratorio'}</div>
            <div class="doc-subtitle">${en ? 'Bench sheet · Keep with the device' : 'Scheda tecnica da allegare all’apparato'}</div>
          </div>
          ${ticketHeader}
        </div>
        <div class="doc-box doc-contact">
          <div>
            <div class="doc-label">${en ? 'Customer' : 'Cliente'}</div>
            <strong class="doc-main">${text(r.customer_name)}</strong>
            ${r.email ? `<div class="doc-single">${text(r.email)}</div>` : ''}
          </div>
          <strong class="doc-phone">${text(r.mobile || r.phone || '—')}</strong>
        </div>
        <div class="doc-grid">
          ${device(false)}
          <div class="doc-box doc-unlock">
            <div class="doc-label">${en ? 'Device unlock' : 'Sblocco dispositivo'}</div>
            <strong class="doc-unlock-value${!hideCredentials && r.pin?.length > 32 ? ' long' : ''}" dir="auto">${unlock}</strong>
          </div>
        </div>
        <div class="doc-box doc-backup">
          <div class="doc-label">${en ? 'Data to back up' : 'Dati da salvare / backup richiesto'}</div>
          <div class="doc-wrap">${text(r.backup_data || (en ? 'No backup specified' : 'Nessun backup specificato'))}</div>
        </div>
        ${issue(false)}
        <div class="notes-lines">
          <div class="doc-label">${en ? 'Technician notes · work performed · parts used' : 'Note del tecnico · lavori eseguiti · ricambi utilizzati'}</div>
        </div>
        <div class="doc-footer">
          <div class="doc-totals">
            <div>${en ? 'Estimate' : 'Preventivo'} <b>${money(r.quote_amount)}</b></div>
            <div>${en ? 'Total' : 'Totale'} <b>${money(r.total_amount)}</b></div>
            <div>${en ? 'Deposit' : 'Acconto'} <b>${money(r.advance_amount)}</b></div>
            <div>${en ? 'Balance' : 'Saldo'} <b>${BirdeskCore.money(due)}</b></div>
          </div>
          ${barcode}
          <div class="doc-signature">${en ? 'Customer signature for acceptance' : 'Firma del cliente per accettazione'}</div>
        </div>
      </section>
      <div class="cut-line" aria-hidden="true"><span>✂ ${en ? 'Customer copy' : 'Copia cliente'}</span></div>
      <section class="receipt-half receipt-customer">
        <div class="doc-header">
          ${logo}
          <div class="doc-head-left">
            <div class="doc-shop">${text(shop.name || 'BISP&D', true)}</div>
            ${shop.address ? `<div class="doc-single">${text(shop.address, true)}</div>` : ''}
            <div class="doc-single">${[
              shop.vat && `${en ? 'VAT' : 'P. IVA'} ${text(shop.vat, true)}`,
              shop.phone && `${en ? 'Phone' : 'Tel.'} ${text(shop.phone, true)}`
            ].filter(Boolean).join(' · ')}</div>
          </div>
          <div class="doc-customer-ticket">
            <div class="doc-label">${en ? 'Intake receipt' : 'Ricevuta di accettazione'}</div>
            ${ticketHeader}
          </div>
        </div>
        <div class="doc-track">
          <div>
            <div class="doc-label">${en ? 'Tracking code' : 'Codice di tracciamento'}</div>
            <div class="doc-code">${escapeHtml(code)}</div>
          </div>
          ${barcode}
        </div>
        <div class="doc-grid">
          <div class="doc-box">
            <div class="doc-label">${en ? 'Customer' : 'Intestatario / contatto'}</div>
            <strong class="doc-main">${text(r.customer_name, true)}</strong>
            <div class="doc-single">${text(r.mobile || r.phone || '—', true)}</div>
            ${r.email ? `<div class="doc-single">${text(r.email, true)}</div>` : ''}
          </div>
          ${device(true)}
        </div>
        ${issue(true)}
        <div class="doc-terms">${terms} <a href="https://${termsLink}" target="_blank" rel="noopener noreferrer">${termsLink}</a></div>
      </section>`;
    if (window.SmartAssistPrint) window.SmartAssistPrint.show(previewOnly);
    else openModal('doubleReceiptModal');
  } catch (e) {
    if (version === receiptVersion) BirdeskWorkspace.notify(saIsEn()
      ? 'Could not open the receipt. Try Print again from the list.'
      : 'Ricevuta non disponibile. Riprova con Stampa dall’elenco.', 'error');
  }
}

// Both imported and newly assigned compact codes fit Code 39. Use Code
// 128-B for older case-sensitive tokens without changing the printed value.
const code128Patterns = (
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 ' +
  '221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
  '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 ' +
  '212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
  '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 ' +
  '231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
  '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 ' +
  '112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 ' +
  '214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
  '114131 311141 411131 211412 211214 211232 2331112'
).split(' ');

function generateBarcodeSVG(code) {
  if (/^[A-Z0-9 .$/+%-]{1,18}$/.test(code) || !/^[ -~]{1,64}$/.test(code))
    return `<div class="doc-barcode doc-legacy">${BirdeskCore.code39SVG(code)}</div>`;
  const values = Array.from(code, c => c.charCodeAt(0) - 32);
  const checksum = values.reduce((sum, v, i) => sum + v * (i + 1), 104) % 103;
  const bars = [];
  let x = 12;
  for (const value of [104, ...values, checksum, 106]) {
    const pattern = code128Patterns[value];
    for (let i = 0; i < pattern.length; i++) {
      if (!(i % 2)) bars.push(`<rect x="${x}" width="${pattern[i]}" height="44"/>`);
      x += Number(pattern[i]);
    }
  }
  return `<div class="doc-barcode"><svg role="img" aria-label="${escapeHtml(code)}" xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 ${x + 12} 44" preserveAspectRatio="none" fill="#000">${bars.join('')}</svg>
    <div class="doc-code">${escapeHtml(code)}</div></div>`;
}

// =====================================================================
// GESTIONE SCHEDA (EDIT MODAL)
// =====================================================================
async function openEditModal(id, focusState = false) {
  const version = ++detailsVersion;
  try {
    const res = await BirdeskAuth.fetch('/smartassist/api/repairs/' + encodeURIComponent(id));
    if (!res.ok) return;
    const r = await res.json();
    if (version !== detailsVersion) return;
    if (r.epson_pending || r.epson_receipt) {
      BirdeskWorkspace.notify(saIsEn() ? 'Epson receipt. Check the ticket at the till.' : 'Operazione Epson. Verifica la scheda in cassa.', 'error');
      await loadRepairs();
      return;
    }
    currentRepair = r;

    document.getElementById('editTitle').textContent = saTr('ed_title_item', `⚙️ Scheda #${r.number}/${r.year} - ${r.customer_name}`, { num: r.number, year: r.year, name: r.customer_name });
    document.getElementById('edId').value = r.id;
    populateRepairStates();
    document.getElementById('edState').value = r.state_id;
    updatePickupEditor();
    document.getElementById('edTracking').value = r.tracking_code || '';
    document.getElementById('edName').value = r.customer_name;
    document.getElementById('edCustomerType').value = r.customer_type || 'Privato';
    document.getElementById('edMobile').value = r.mobile || '';
    document.getElementById('edMobile').required = !!r.mobile?.trim();
    document.getElementById('edEmail').value = r.email || '';
    for (const [field, key] of Object.entries({edPhone:'phone', edSerial:'serial', edAccessories:'accessories', edReturnNotes:'return_notes'})) document.getElementById(field).value = r[key] || '';
    document.getElementById('edQuote').value = (r.quote_amount || 0).toFixed(2);
    document.getElementById('edPin').type = 'password';
    const category = document.getElementById('edDeviceCategory');
    const original = r.device_category || 'Computer';
    category.querySelectorAll('[data-legacy-category]').forEach(option => option.remove());
    category.value = original;
    if (!category.value) {
      const legacy = new Option(original, original, false, true);
      legacy.dataset.legacyCategory = '';
      category.append(legacy);
    }
    document.getElementById('edBrand').value = r.brand || '';
    document.getElementById('edModel').value = r.model || '';
    document.getElementById('edPin').value = r.pin || '';
    document.getElementById('edBackup').value = r.backup_data || '';
    document.getElementById('edDefect').value = r.defect;
    document.getElementById('edResolution').value = r.resolution || '';
    document.getElementById('edTotal').value = (r.total_amount || 0).toFixed(2);
    document.getElementById('edAdvance').value = (r.advance_amount || 0).toFixed(2);
    window.RepairFlow?.prepareEdit(r);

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
    openModal('editModal', focusState ? document.getElementById('edState') : null);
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

async function submitEdit(e, openNotice = false) {
  e.preventDefault();
  const id = document.getElementById('edId').value;
  const r = currentRepair || {};
  if (r.epson_receipt || r.epson_pending) return;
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
  // Only the explicit pickup confirmation can write a notice.
  delete payload.pickup_notified_at;
  delete payload.pickup_last_notified_at;
  delete payload.pickup_agreed_on;
  delete payload.pickup_overdue;
  delete payload.pickup_token;
  delete payload.pickup_days;
  delete payload.alert;
  delete payload.state_days;
  delete payload.state_since;
  delete payload.state_since_approximate;
  delete payload.handover_document;
  delete payload.epson_receipt;
  delete payload.epson_pending;
  delete payload.history;
  delete payload.work_items;
  delete payload.workflow;
  delete payload.pickup_history;
  try { Object.assign(payload, window.RepairFlow?.editFields()); }
  catch (error) { finish(); alert(error.message); return; }
  const checkout = payload.state_id === 700 && r.state_id !== 700 && window.RepairFlow?.usesCheckout(payload);
  // Keep the repair ready for collection until the operator confirms the document.
  if (checkout) payload.state_id = 600;

  try {
    const res = await BirdeskAuth.fetch('/smartassist/api/repairs/' + encodeURIComponent(id), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (res.ok) {
      const active = currentRepair === r;
      if (active) closeModal('editModal');
      const refresh = Promise.all([loadRepairs(), loadStats()]);
      if (active && payload.state_id === 600 && !checkout) {
        if (openNotice) await openWhatsAppModal(id, true);
        else if (r.state_id !== 600) showPickupPrompt(payload);
      }
      await refresh;
      if (active && checkout) await window.RepairFlow.continueCheckout(await res.json());
    }
  } catch (e) {
    console.warn('SmartAssist request failed:', e.message);
    if (e.status === 409) alert(saIsEn() ? 'Another operator changed this ticket. Your draft is still open; copy your changes, then reopen the ticket to compare before saving.' : 'Un altro operatore ha modificato la scheda. La tua bozza è ancora aperta: copia le modifiche, poi riapri la scheda per confrontarle prima di salvare.');
  } finally { finish(); }
}

async function deleteCurrentRepair() {
  if (currentRepair?.epson_receipt || currentRepair?.epson_pending) return;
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
                    <td><span>${icon}</span> <small>${escapeHtml(saCategory(h.device_category))}</small></td>
                    <td><strong>${escapeHtml(h.model || h.brand || '')}</strong>${h.model && h.brand ? ' <small style="color:var(--text-secondary);">' + escapeHtml(h.brand) + '</small>' : ''}</td>
                    <td style="font-size:0.8rem; color:var(--text-secondary); max-width:230px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(h.defect)}</td>
                    <td><span class="badge" style="background:rgba(255,255,255,0.08); color:var(--text-primary);">${escapeHtml(saStateName(h.state_id, h.state_name))}</span></td>
                    <td>€ ${(h.total_amount || 0).toFixed(2)}</td>
                    <td>
                      <button class="btn btn-secondary btn-sm" data-action="history-receipt" data-id="${escapeHtml(h.id)}">${escapeHtml(saTr('btn_receipt', '📄 Ricevuta'))}</button>
                      ${warrantyButton(h)}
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

function clearRepairFilters() {
  mineOnly = false;
  clearTimeout(debounceTimer);
  for (const id of ['searchInput', 'nameFilter', 'phoneFilter', 'categoryFilter', 'stateFilter', 'dateFromFilter', 'dateToFilter']) {
    const el = document.getElementById(id);
    if (el) el.value = '';
  }
}

function resetFilters() {
  clearRepairFilters();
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
// Imported SMS templates used the first line of the shop's fiscal heading.
// Present the current token in the editor without rewriting stored templates.
function normalizeWhatsAppTemplate(text) {
  return String(text || '').replace(/\[\s*SHOP_FISCAL_DESCR1\s*\]/gi, '[SHOP]');
}

// Explicit +/00 prefixes take precedence. Italian mobiles starting with 39
// still need the country code when entered as a ten-digit national number.
function normalizeWhatsAppPhone(value) {
  let phone = String(value || '').trim().replace(/[\s().-]/g, '');
  if (/^(?:\+|00)/.test(phone)) phone = phone.replace(/^(?:\+|00)/, '');
  else if (/^(?:3\d{8,9}|0[1-9]\d{4,9})$/.test(phone)) phone = '39' + phone;
  else if (!/^39(?:3\d{8,9}|0[1-9]\d{4,9})$/.test(phone)) return '';
  return /^[1-9]\d{6,14}$/.test(phone) ? phone : '';
}

function waFeedback(message, error = false) {
  const box = document.getElementById('waFeedback');
  box.textContent = message;
  box.classList.toggle('error', error);
}

function clearWhatsAppDraft(force = false) {
  if (whatsAppDraft?.saving && !force) return false;
  window.PickupDesk?.clearDraft();
  whatsappVersion++;
  whatsAppDraft = null;
  for (const id of ['waPhone', 'waMsg']) {
    const field = document.getElementById(id);
    field.value = '';
    field.disabled = false;
  }
  for (const id of ['waOpen', 'waConfirm']) document.getElementById(id).disabled = false;
  document.getElementById('waConfirm').hidden = true;
  document.getElementById('waNotice').hidden = true;
  document.getElementById('waNotice').replaceChildren();
  document.getElementById('waTicket').textContent = '';
  waFeedback('');
  return true;
}

function resetWhatsAppConfirmation() {
  const draft = whatsAppDraft;
  if (!draft || draft.saving || draft.stale) return;
  draft.opened = false;
  document.getElementById('waOpen').textContent = saTr('wa_open', 'Apri WhatsApp');
  document.getElementById('waConfirm').hidden = true;
  waFeedback(!draft.ready ? '' : saIsEn()
    ? 'After sending in WhatsApp, confirm here to record the date.'
    : 'Dopo l’invio su WhatsApp conferma qui per registrare la data.');
}

function whatsAppLaunchFailed() {
  if (whatsAppDraft?.saving || whatsAppDraft?.stale) return;
  resetWhatsAppConfirmation();
  waFeedback(saIsEn() ? 'Could not open WhatsApp. Check the number and try again.' : 'Impossibile aprire WhatsApp. Controlla il numero e riprova.', true);
}

async function openWhatsAppModal(repairId, expectReady = false, preview = false) {
  if (!clearWhatsAppDraft()) return;
  const version = whatsappVersion;
  const en = saIsEn();
  try {
    const res = await BirdeskAuth.fetch('/smartassist/api/repairs/' + encodeURIComponent(repairId));
    const r = await res.json();
    if (version !== whatsappVersion) return;
    const ready = r.state_id === 600;
    if ((expectReady && !ready) || (ready && !r.pickup_token)) {
      BirdeskWorkspace.notify(en ? 'Check the current ticket status before sending a pickup notice.' : 'Verifica lo stato aggiornato della scheda prima di inviare l’avviso di ritiro.', 'error');
      loadRepairs();
      return;
    }
    const mobile = (r.mobile || '').trim() || (r.phone || '').trim();
    const phone = normalizeWhatsAppPhone(mobile);
    const ticket = `${r.number}/${r.year}`;
    const fields = {
      NOME: r.customer_name || (en ? 'Customer' : 'Cliente'),
      ID_RPR_NO: ticket,
      MODEL: r.model || saDeviceName(r),
      DUE: Math.max(0, (r.total_amount || 0) - (r.advance_amount || 0))
        .toLocaleString(en ? 'en-GB' : 'it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false }),
      SHOP: (meta.shop.name || '').trim()
    };
    const pickupTemplate = en
      ? 'Dear [NOME], your device [MODEL] (#[ID_RPR_NO]) is ready for collection. Balance due €[DUE]. [SHOP]'
      : 'Gentile [NOME], la informiamo che la sua riparazione #[ID_RPR_NO] ([MODEL]) è pronta per il ritiro. Saldo dovuto €[DUE]. [SHOP]';
    const generalTemplate = en
      ? 'Hello [NOME], we are contacting you about ticket #[ID_RPR_NO] ([MODEL]). [SHOP]'
      : 'Buongiorno [NOME], la contattiamo per la scheda #[ID_RPR_NO] ([MODEL]). [SHOP]';
    // Both the seed and imported pickup notices must stay off tickets in progress.
    const savedTemplate = normalizeWhatsAppTemplate(meta.shop.sms_text).trim();
    const fallback = !ready && /\b(?:pront[ao] per il ritiro|ready for (?:collection|pickup))\b/i.test(savedTemplate)
      ? generalTemplate : savedTemplate || (ready ? pickupTemplate : generalTemplate);
    const prepared = window.PickupDesk?.prepare(r, fields, savedTemplate, en);
    if (prepared?.local) Object.assign(fields,prepared.values);
    const template = prepared?.template || fallback;
    // Only the template supplies fields. Brackets in a customer's name or
    // model (e.g. "PC [Pro]") are ordinary data and must not block a draft.
    const unresolved = [];
    const message = template.replace(/\[\s*([A-Z][A-Z0-9_]*)\s*\]/gi, (token, key) => {
      const name = key.toUpperCase();
      if (Object.hasOwn(fields, name)) return fields[name];
      unresolved.push(token);
      return token;
    }).trim();
    const reminder = ready && !!r.pickup_notified_at;
    whatsAppDraft = { id: repairId, ready, token: r.pickup_token, reminder, unresolved };
    document.getElementById('waTicket').textContent = `#${ticket} · ${fields.NOME}`;
    document.getElementById('waPhone').value = phone ? '+' + phone : mobile;
    document.getElementById('waMsg').value = message;
    window.PickupDesk?.attach(whatsAppDraft, prepared);
    const notice = document.getElementById('waNotice');
    notice.hidden = !ready;
    if (ready) notice.innerHTML = pickupInfo(r) + (!r.pickup_notified_at ? '' : en
      ? '<br>Count 90 and 120 days from the first notice. Reminders do not reset either deadline.'
      : '<br>I 90 e 120 giorni decorrono dal primo avviso. I solleciti non spostano le scadenze.');
    resetWhatsAppConfirmation();
    openModal('waModal');
    // The operator has explicitly requested a pickup message. In the Windows
    // host, take a valid mobile straight to the editable chat draft. A
    // missing/landline contact still requires review in the dialog.
    if (!preview && expectReady && ready && phone && r.mobile?.trim() && !phone.startsWith('390') &&
        window.__BIRDESK_DESKTOP_APP__ === true && window.chrome?.webview?.postMessage) {
      sendWhatsApp();
    }
  } catch {
    // BirdeskAuth already reports authorization or connection errors.
  }
}

function sendWhatsApp() {
  const draft = whatsAppDraft;
  if (draft?.saving || draft?.stale) return;
  resetWhatsAppConfirmation();
  const phone = normalizeWhatsAppPhone(document.getElementById('waPhone').value);
  const msg = document.getElementById('waMsg').value;
  if (!phone) {
    waFeedback(saTr('wa_invalid_phone', 'Numero cellulare non valido.'), true);
    document.getElementById('waPhone').focus();
    return;
  }
  if (!msg.trim()) {
    waFeedback(saIsEn() ? 'Enter a message.' : 'Inserisci un messaggio.', true);
    document.getElementById('waMsg').focus();
    return;
  }
  // Hold an unresolved template in the editable preview, including on Windows.
  const field = draft?.unresolved.find(token => msg.includes(token));
  if (field) {
    waFeedback(saIsEn() ? `Replace or remove ${field} before opening WhatsApp.` : `Sostituisci o rimuovi ${field} prima di aprire WhatsApp.`, true);
    const editor = document.getElementById('waMsg');
    editor.focus();
    editor.setSelectionRange?.(msg.indexOf(field), msg.indexOf(field) + field.length);
    return;
  }
  const url = `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`;
  if (url.length > 2000) {
    waFeedback(saIsEn() ? 'Shorten the message and try again.' : 'Riduci il testo del messaggio e riprova.', true);
    return;
  }
  try {
    if (window.__BIRDESK_DESKTOP_APP__ === true && window.chrome?.webview?.postMessage) {
      window.chrome.webview.postMessage(JSON.stringify({ type: 'open-external', url }));
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  } catch {
    whatsAppLaunchFailed();
    return;
  }
  if (!draft?.ready) {
    closeModal('waModal');
    return;
  }
  // With noopener, window.open can return null even when successful. An
  // explicit operator confirmation is the only signal recorded by the API.
  draft.opened = true;
  window.PickupDesk?.clearDraft();
  document.getElementById('waOpen').textContent = saIsEn() ? 'Reopen WhatsApp' : 'Riapri WhatsApp';
  document.getElementById('waConfirm').hidden = false;
  waFeedback(saIsEn() ? 'Confirm after sending in WhatsApp.' : 'Conferma dopo aver inviato il messaggio su WhatsApp.');
}

async function confirmPickupNotice() {
  const draft = whatsAppDraft;
  if (!draft?.ready || !draft.token || !draft.opened || draft.saving || draft.stale) return;
  const en = saIsEn();
  draft.saving = true;
  const controls = ['waPhone', 'waMsg', 'waOpen', 'waConfirm'].map(id => document.getElementById(id));
  controls.forEach(control => { control.disabled = true; });
  waFeedback(en ? 'Saving notice…' : 'Registrazione avviso…');
  try {
    const response = await BirdeskAuth.fetch('/smartassist/api/repairs/' + encodeURIComponent(draft.id) + '/pickup-notice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pickup_token: draft.token }),
      signal: globalThis.AbortSignal?.timeout?.(15000)
    });
    const data = await response.json();
    if (draft !== whatsAppDraft) return;
    const date = data.pickup_last_notified_at || data.pickup_notified_at;
    if (!date) throw new Error('Missing notice date');
    draft.saving = false;
    closeModal('waModal');
    const label = draft.reminder ? (en ? 'Reminder recorded' : 'Sollecito registrato') : (en ? 'Notice recorded' : 'Avviso registrato');
    BirdeskWorkspace.notify(`${label} · ${BirdeskCore.dateTime(date)}`);
    await Promise.all([loadRepairs(), loadStats()]);
  } catch (error) {
    if (draft !== whatsAppDraft) return;
    draft.saving = false;
    if (error.status === 409 || error.status === 404) {
      draft.stale = true;
      document.getElementById('waConfirm').hidden = true;
      waFeedback(en ? 'This ticket has changed. Close this window and check its notice history before trying again.' : 'La scheda è cambiata. Chiudi questa finestra e verifica gli avvisi registrati prima di riprovare.', true);
    } else {
      controls.forEach(control => { control.disabled = false; });
      waFeedback(en ? 'Save not confirmed. Check the ticket or retry confirmation without sending the message again.' : 'Registrazione non confermata. Controlla la scheda o riprova la conferma senza inviare di nuovo il messaggio.', true);
    }
    await Promise.all([loadRepairs(), loadStats()]);
  }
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
  document.getElementById('shSms').value = normalizeWhatsAppTemplate(s.sms_text);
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
function openModal(id, focusTarget) { BirdeskWorkspace.openModal(id, focusTarget); }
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
