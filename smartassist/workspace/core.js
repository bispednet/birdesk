/* Shared, deterministic presentation helpers. No browser storage. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BirdeskCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const i18n = () => (typeof globalThis !== 'undefined' ? globalThis.BirdeskI18n : null);
  const loc = () => i18n()?.locale?.() || 'it-IT';
  const tr = (key, fb, vars) => i18n()?.t?.(key, vars) || fb;
  function escape(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]));
  }
  // Only for free text on the two receipt copies. Keep the saved fields intact
  // and escape the result at the HTML boundary, after masking and before display.
  const hidden = '[…]';
  const credentialName = /(?<![\p{L}\d_])(?:pin|pass(?:word|code)|psw|pwd|pw|codice\s+(?:di\s+)?(?:accesso|sblocco)|unlock\s+code)(?=\s|[:=#]|\d)/u;
  const qualifier = /(?:\s+(?:(?:di|del|per|for)\s+)?(?:windows|bios|wi-?fi|accesso|sblocco|dispositivo|telefono|pc|admin|utente|email|sim)\b){0,2}/;
  const separator = /\s*(?:(?:[:=#-]|è(?=\s)|is\b)\s*)?/;
  const receiptLabel = new RegExp('(' + credentialName.source + qualifier.source + separator.source + ')', 'giu');
  const receiptValue = /^(?:"[^"\r\n]*"|'[^'\r\n]*'|“[^”\r\n]*”|«[^»\r\n]*»|\d(?:[ \t]\d){3,11}(?!\d)|\S+)/u;
  const prose = /^(?:non|not|da|di|del|della|per|to|is|e|and|con|with|dimenticat[ao]|forgotten|piegat[oi]|bent|rotto|broken|connector|cpu|pcie|atx)\b/i;
  // A second mixed password is sometimes written next to a numeric PIN.
  // Avoid swallowing an ordinary model name like XPS1510 after the PIN.
  const adjacentPassword = /^[ \t]+(?=\S*[a-z])(?=\S*\d)(?=\S*[!@$%&*#?])\S+/i;
  function maskAfterLabel(label, tail) {
    const token = receiptValue.exec(tail)?.[0];
    if (!token || (!/[:=#-]|\s(?:is|è)\s*$/i.test(label) && prose.test(token))) return tail;
    let length = token.length;
    if (/^pin/i.test(label) && (/^\d+$/.test(token) || token === hidden)) {
      length += adjacentPassword.exec(tail.slice(length))?.[0].length || 0;
    }
    const punctuation = /[,;.]$/.test(tail[length - 1]) ? tail[length - 1] : '';
    return hidden + punctuation + tail.slice(length);
  }
  // Match explicit prices only. Model numbers, capacity, serials and dates
  // must remain useful when there is no currency sign or amount label.
  const amount = /\d+(?:[ \u00a0]\d{3}){0,3}(?:[.,]\d+){0,4}(?!\d|\s*(?:gb|tb|mb|w|hz)\b)/.source;
  const currency = /(?:[€$£]|(?:eur(?:o)?|usd|gbp)(?![a-z]))/.source;
  const priceLabel = /\b(?:preventivo|acconto|anticipo|saldo|totale|prezzo|importo|costo|estimate|quote|deposit|balance|total|price|cost)\b\s*[:=]?/.source;
  // Match "€ 15" before "15 €", e.g. in “USB 3.0 € 15”.
  const labelledPrice = new RegExp(
    '(?:' + priceLabel + '(?:\\s*' + currency + ')?|[€$£]|(?<!\\p{L})' + currency + ')\\s*' + amount +
    '(?:\\s*' + currency + ')?', 'giu');
  const trailingCurrency = new RegExp('(?<!\\d[.,]?)' + amount + '\\s*' + currency, 'giu');
  function maskReceiptCredentials(text, pin) {
    const known = String(pin ?? '').trim();
    if (known) {
      text = text.replaceAll(known, (match, pos) => {
        const adjacent = (text[pos - 1] || '') + (text[pos + match.length] || '');
        return /[\p{L}\d_]/u.test(adjacent) ? match : hidden;
      });
    }
    // Process adjacent labels independently even if separated by just a comma.
    const parts = text.split(receiptLabel);
    for (let i = 1; i < parts.length; i += 2) parts[i + 1] = maskAfterLabel(parts[i], parts[i + 1]);
    return parts.join('');
  }
  function receiptText(value, pin = '', customerCopy = false, hideCredentials = false) {
    let text = String(value ?? '');
    if (hideCredentials) text = maskReceiptCredentials(text, pin);
    return customerCopy ? text.replace(labelledPrice, hidden).replace(trailingCurrency, hidden) : text;
  }
  function safeColor(value) { return /^#[a-fA-F0-9]{6}$/.test(value || '') ? value : '#62656A'; }
  function duration(seconds) {
    const n = Math.max(0, Math.floor(Number(seconds) || 0));
    return `${String(Math.floor(n / 3600)).padStart(2, '0')}:${String(Math.floor(n / 60) % 60).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
  }
  function hours(seconds) { return new Intl.NumberFormat(loc(), { maximumFractionDigits: 2 }).format((Number(seconds) || 0) / 3600) + ' h'; }
  function money(cents) { return new Intl.NumberFormat(loc(), { style: 'currency', currency: 'EUR' }).format((Number(cents) || 0) / 100); }
  function dateTime(value) {
    if (!value) return '—';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat(loc(), { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Rome' }).format(date);
  }
  function normalizeId(value) {
    const raw = String(value || '').trim();
    const id = /^\d{1,3}(?:[ \u00a0]\d{3})+$/.test(raw) ? raw.replace(/[ \u00a0]/g, '') : raw;
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(id)) throw new Error(tr('core_invalid_id', 'Inserisci un ID birdesk valido, senza password o indirizzi web.'));
    return id;
  }
  function localStore(caps) {
    return caps?.vps_auth_required === false && ['standalone', 'network'].includes(caps.store_mode);
  }
  function supportId(value, local) {
    const id = normalizeId(value);
    if (local && !/^\d{6,16}$/.test(id)) {
      throw new Error(tr('core_local_id', 'Inserisci solo le 6–16 cifre dell’ID mostrato in Birdesk Lite.'));
    }
    return id;
  }
  function pastedSupportId(value, local) {
    // Lite copies a labelled two-line message. Only the ID may enter the form.
    const raw = String(value || '').trim();
    const lite = /^birdesk · ID: ([0-9 \u00a0]+)\r?\nPassword: [^\r\n]+$/i.exec(raw);
    return { id: supportId(lite ? lite[1] : raw, local), fromLite: Boolean(lite) };
  }
  function openRequest(rows, technician, device) {
    return rows.find(s => technician && s.technician_id === technician && s.device_id === device &&
      (s.state === 'requested' || s.state === 'active'));
  }
  function connectionUri(id) { return 'birdesk://connection/new/' + encodeURIComponent(normalizeId(id)); }
  function isAdmin(user) { return Boolean(user && (user.is_admin === true || user.role === 'admin')); }
  // Only transport-confirmed time is shown. No client wall-clock starts at deep-link click.
  function measuredSeconds(session) { return Math.max(0, Number(session.actual_seconds) || 0); }
  function sessionLabel(session) {
    return ({
      requested: tr('sess_requested', 'In apertura'),
      active: tr('sess_active', 'Collegata'),
      closed: tr('sess_closed', 'Terminata'),
      stopped: tr('sess_stopped', 'Terminata'),
      expired: tr('sess_expired', 'Scaduta'),
      rejected: tr('sess_rejected', 'Rifiutata'),
    })[session.state] || session.state || tr('bill_pending', 'Da verificare');
  }
  function verificationLabel(session) {
    return ({
      native: tr('ver_native', 'Verificato dal dispositivo'),
      pending: tr('ver_pending', 'In attesa'),
      unverified: tr('ver_unverified', 'Da verificare'),
      manual: tr('ver_manual', 'Registrazione manuale'),
    })[session.verification] || tr('ver_unverified', 'Da verificare');
  }
  function billingLabel(value) {
    return ({
      draft: tr('bill_draft', 'Da verificare'),
      confirmed: tr('bill_confirmed', 'Confermato'),
      exported: tr('bill_exported', 'Esportato'),
      pending: tr('bill_pending', 'Da verificare'),
    })[value] || value || tr('bill_pending', 'Da verificare');
  }
  function canEditBilling(session) { return session.state === 'closed' && session.verification === 'native' && measuredSeconds(session) > 0 && !['confirmed','exported'].includes(session.billing_status) && !session.export_id; }
  function reportQuery(values) {
    const p = new URLSearchParams();
    for (const key of ['from', 'to', 'customer_id', 'technician_id']) if (values[key]) p.set(key, values[key]);
    return p.toString();
  }
  // One mutation per form, including keyboard/programmatic submits. Restores
  // previously disabled buttons rather than inadvertently enabling them.
  const pendingForms = new WeakSet();
  function beginSubmission(form) {
    if (!form || pendingForms.has(form)) return null;
    pendingForms.add(form);
    const buttons = [...form.querySelectorAll('button[type="submit"],input[type="submit"]')];
    const disabled = buttons.map(button => button.disabled);
    form.setAttribute('aria-busy', 'true');
    buttons.forEach(button => { button.disabled = true; });
    let finished = false;
    return () => {
      if (finished) return;
      finished = true;
      pendingForms.delete(form);
      form.removeAttribute?.('aria-busy');
      buttons.forEach((button, index) => { button.disabled = disabled[index]; });
    };
  }
  function validPassword(value) {
    return typeof value === 'string' && [...value].length >= 10 && new TextEncoder().encode(value).length <= 72;
  }
  // ISO/IEC 16388 Code 39 widths: 9 alternating bar/space elements, 3 wide.
  // Full ASCII escaping is deliberately not attempted; unsupported values retain a text label.
  const code39 = {
    '0':'nnnwwnwnn','1':'wnnwnnnnw','2':'nnwwnnnnw','3':'wnwwnnnnn','4':'nnnwwnnnw',
    '5':'wnnwwnnnn','6':'nnwwwnnnn','7':'nnnwnnwnw','8':'wnnwnnwnn','9':'nnwwnnwnn',
    'A':'wnnnnwnnw','B':'nnwnnwnnw','C':'wnwnnwnnn','D':'nnnnwwnnw','E':'wnnnwwnnn',
    'F':'nnwnwwnnn','G':'nnnnnwwnw','H':'wnnnnwwnn','I':'nnwnnwwnn','J':'nnnnwwwnn',
    'K':'wnnnnnnww','L':'nnwnnnnww','M':'wnwnnnnwn','N':'nnnnwnnww','O':'wnnnwnnwn',
    'P':'nnwnwnnwn','Q':'nnnnnnwww','R':'wnnnnnwwn','S':'nnwnnnwwn','T':'nnnnwnwwn',
    'U':'wwnnnnnnw','V':'nwwnnnnnw','W':'wwwnnnnnn','X':'nwnnwnnnw','Y':'wwnnwnnnn',
    'Z':'nwwnwnnnn','-':'nwnnnnwnw','.':'wwnnnnwnn',' ':'nwwnnnwnn','$':'nwnwnwnnn',
    '/':'nwnwnnnwn','+':'nwnnnwnwn','%':'nnnwnwnwn','*':'nwnnwnwnn'
  };
  function code39SVG(input) {
    const text = String(input ?? '');
    if (!text || text.length > 64 || [...text].some(c => !code39[c] || c === '*')) return `<span class="tracking-text">${escape(input)}</span>`;
    const bars = []; let x = 12;
    for (const c of '*' + text + '*') {
      [...code39[c]].forEach((w, index) => {
        const width = w === 'w' ? 3 : 1;
        if (index % 2 === 0) bars.push(`<rect x="${x}" y="2" width="${width}" height="30" fill="#000"/>`);
        x += width;
      });
      x += 1;
    }
    const width = x + 12;
    const aria = tr('barcode_aria', `Codice ${text}`, { code: text });
    return `<svg role="img" aria-label="${escape(aria)}" width="${width}" height="46" viewBox="0 0 ${width} 46" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#fff"/>${bars.join('')}<text x="${width / 2}" y="43" font-family="monospace" font-size="9" text-anchor="middle" fill="#000">${escape(text)}</text></svg>`;
  }
  return { escape, receiptText, safeColor, duration, hours, money, dateTime, normalizeId, supportId, pastedSupportId, openRequest, localStore, connectionUri, isAdmin, measuredSeconds, sessionLabel, verificationLabel, billingLabel, canEditBilling, reportQuery, beginSubmission, validPassword, code39SVG };
});
