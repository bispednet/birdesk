// A4 intake sheets only. Checkout and the fiscal printer use a separate path.
window.SmartAssistPrint = (() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const t = (it, en) => window.BirdeskI18n?.get() === 'en' ? en : it;
  const key = 'smartassist-receipt-a4-v1';
  const modal = () => $('doubleReceiptModal');
  const native = () => window.__smartassistA4 === true &&
    typeof window.chrome?.webview?.postMessage === 'function' &&
    typeof window.chrome.webview.addEventListener === 'function';
  const validName = name => typeof name === 'string' && name.trim() && name.length <= 512 &&
    !/[\x00-\x1f\x7f]/.test(name);
  // A page loaded in a different host must never start silently printing
  // because of a preference saved while only the browser dialog was available.
  function preference() {
    try {
      const config = JSON.parse(localStorage.getItem(key));
      if (config?.enabled === true &&
          (native() ? validName(config.printer) : config.printer === '')) return config;
    } catch { /* No storage. Keep preview enabled. */ }
    return null;
  }

  function options(en) {
    return `<label><input id="optQuickPrint" type="checkbox" aria-describedby="optQuickHelp">
      ${en ? 'Quick A4 printing' : 'Stampa rapida A4'}</label>
      <p class="field-help" id="optQuickHelp">${native() ?
        (en ? 'Print directly when saving an intake or choosing Print in the list.' :
              'Stampa direttamente al salvataggio di un ingresso e con Stampa dall’elenco.') :
        (en ? 'Skip the receipt preview and open the system print dialog.' :
              'Salta l’anteprima della ricevuta e apri la finestra di stampa del sistema.')}</p>
      <div id="a4PrinterChoice" hidden>
        <label for="optA4Printer">${en ? 'A4 printer on this PC' : 'Stampante A4 di questo PC'}</label>
        <div><select id="optA4Printer" aria-describedby="a4PrinterStatus"></select>
          <button type="button" class="btn btn-secondary btn-sm" id="a4Refresh">${en ? 'Refresh' : 'Aggiorna'}</button>
        </div>
        <p id="a4PrinterStatus" class="field-help" role="status"></p>
      </div>`;
  }

  let pending = null, job = null;
  function request(action, printer = '') {
    if (!native() || pending) return Promise.resolve({status:'busy'});
    const bridge = window.chrome.webview;
    const id = Array.from(crypto.getRandomValues(new Uint32Array(4)), x => x.toString(16).padStart(8, '0')).join('');
    return new Promise(resolve => {
      const finish = result => {
        if (pending !== finish) return;
        clearTimeout(timer);
        bridge.removeEventListener('message', receive);
        pending = null;
        resolve(result);
      };
      const receive = ({data}) => {
        if (data?.type === 'smartassist-a4' && data.action === action && data.id === id) finish(data);
      };
      const timer = setTimeout(() => finish({status:'timeout'}), action === 'list' ? 10000 : 60000);
      pending = finish;
      if (action === 'print') modal().dataset.a4Request = id;
      bridge.addEventListener('message', receive);
      try {
        bridge.postMessage('smartassist-a4:' + action + ':' + id + (printer ? ':' + printer : ''));
      } catch { finish({status:'error'}); }
    });
  }

  function bindOptions(stillCurrent) {
    const toggle = $('optQuickPrint'), choice = $('a4PrinterChoice'), list = $('optA4Printer');
    if (!toggle) return;
    const refresh = $('a4Refresh'), status = $('a4PrinterStatus');
    const choose = t('Scegli una stampante A4', 'Choose an A4 printer');
    function restore() {
      toggle.checked = Boolean(preference());
      choice.hidden = !native() || !toggle.checked;
      if (!choice.hidden) load();
    }
    function save(enabled, printer = '') {
      try {
        if (enabled) localStorage.setItem(key, JSON.stringify({enabled:true, printer}));
        else localStorage.removeItem(key);
      } catch {
        restore();
        BirdeskWorkspace.notify(t('Preferenza di stampa non salvata.', 'Printing preference could not be saved.'), 'error');
      }
    }
    async function load() {
      const selected = preference()?.printer;
      refresh.disabled = list.disabled = true;
      status.textContent = t('Ricerca stampanti…', 'Looking for printers…');
      const result = await request('list');
      if (!stillCurrent() || !toggle.isConnected) return;
      refresh.disabled = false;
      const names = result.status === 'ok' && Array.isArray(result.printers)
        ? [...new Set(result.printers.filter(validName))] : [];
      list.replaceChildren(new Option(choose, ''));
      for (const name of names) list.add(new Option(name, name));
      list.disabled = !names.length;
      const found = selected && names.includes(selected);
      if (found) list.value = selected;
      status.textContent = !names.length ? t('Nessuna stampante A4 disponibile.', 'No A4 printer available.')
        : selected && !found ? t('Stampante assente. Scegline un’altra.', 'Printer unavailable. Choose another.')
        : !found ? t('Scegli la stampante per attivare la stampa rapida.', 'Choose a printer to enable quick printing.') : '';
    }
    refresh.onclick = load;
    toggle.onchange = () => {
      choice.hidden = !native() || !toggle.checked;
      if (!choice.hidden) load();
      else save(toggle.checked);
    };
    list.onchange = () => {
      const enabled = toggle.checked && !!validName(list.value);
      status.textContent = enabled ? '' : choose;
      save(enabled, enabled ? list.value : '');
    };
    restore();
  }

  function updateIntakeLabel() {
    const button = document.querySelector('#wizardForm [type="submit"]');
    if (button) button.textContent = preference() ? t('Salva e stampa', 'Save and print')
      : t('Salva e apri ricevuta', 'Save and preview receipt');
  }

  const visible = () => modal()?.classList.contains('active') &&
    !document.getElementById('workspace')?.hidden && $('doubleReceiptContent').querySelectorAll('.receipt-half').length === 2;
  function reset() {
    job = null;
    pending?.({status:'cancelled'});
    const root = modal();
    if (!root) return;
    delete root.dataset.a4Request;
    root.classList.remove('a4-quick');
    $('a4Progress').hidden = $('a4Error').hidden = true;
    $('a4Error').textContent = '';
  }
  function finish(error) {
    reset();
    if (!error) {
      closeModal('doubleReceiptModal');
      return;
    }
    // Never replay an ambiguous native request or redirect it to a default printer.
    $('a4Error').textContent = error;
    $('a4Error').hidden = false;
    modal().querySelector('[data-bind-click="27"]').focus({preventScroll:true});
  }
  const checkQueue = () => t('Invio non confermato. Controlla la coda di stampa prima di riprovare.',
    'Print job unconfirmed. Check the print queue before trying again.');
  function printPreview() {
    if (!visible() || job) return;
    try { window.print(); }
    catch { finish(t('Stampa non disponibile.', 'Printing unavailable.')); }
  }
  // afterprint is also fired on cancellation. Closing the preview is appropriate
  // in both cases. WebView2 direct printing has a separate completion callback.
  window.addEventListener('afterprint', () => {
    if (visible() && !job?.native) finish();
  });

  async function show(previewOnly) {
    const config = !previewOnly && preference();
    if (!config) return openModal('doubleReceiptModal');
    const active = job = {native:!!config.printer};
    modal().classList.add('a4-quick');
    $('a4Progress').textContent = t('Stampa A4…', 'Printing A4…');
    $('a4Progress').hidden = false;
    openModal('doubleReceiptModal', modal());
    try {
      // Print the same DOM and privacy settings as the normal A4 preview.
      const logos = [...$('doubleReceiptContent').querySelectorAll('img')];
      await Promise.all([document.fonts.ready, ...logos.map(img => img.decode())]);
      if (job !== active || !visible()) return;
      if (active.native) {
        const response = await request('print', config.printer);
        if (job !== active || !visible()) return;
        if (response.status === 'ok') finish();
        else if (['busy','unavailable','unsupported'].includes(response.status)) {
          finish(t('Stampa rapida non disponibile. Controlla la stampante A4 nelle opzioni.',
                   'Quick printing unavailable. Check your A4 printer in settings.'));
        } else finish(checkQueue());
      } else {
        window.print();
        // Some embedded browsers suppress the dialog or omit afterprint.
        // Leave an accessible manual preview instead of a blocked screen.
        if (job === active) reset();
      }
    } catch {
      if (job === active) finish(checkQueue());
    }
  }
  return {options, bindOptions, updateIntakeLabel, show, reset, printPreview, busy:() => !!job};
})();
