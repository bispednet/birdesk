const tr = (key, fb, vars) =>
  (typeof window !== 'undefined' && window.BirdeskI18n?.t?.(key, vars)) || fb;

let lastTrackedData = null;
let lookupVersion = 0, activeLookup = null;

function renderTrackResult() {
  const data = lastTrackedData;
  if (!data) return;

  document.getElementById('resNumber').textContent = '#' + data.number + '/' + data.year;
  document.getElementById('resDate').textContent = tr('trk_inserted_on', 'Inserita il ' + (data.created_at || ''), { date: data.created_at || '' });
  document.getElementById('resModel').textContent = data.model ||
    [window.BirdeskI18n?.deviceCategory?.(data.device_category) || data.device_category || tr('trk_device_lbl','Dispositivo'),data.brand].filter(Boolean).join(' ');
  document.getElementById('resStateName').textContent =
    typeof window !== 'undefined' && window.BirdeskI18n?.stateName
      ? window.BirdeskI18n.stateName(data.state_id, data.state_name)
      : data.state_name;
  document.getElementById('resDue').textContent = '€ ' + (Number(data.due_amount) || 0).toFixed(2);
  document.getElementById('resAdvance').textContent = tr(
    'trk_adv_lbl',
    'Acconto già versato: € ' + (Number(data.advance_amount) || 0).toFixed(2),
    { amt: (Number(data.advance_amount) || 0).toFixed(2) }
  );

  const steps = [1, 2, 3, 4, 5].map((n) => document.getElementById('step' + n));
  steps.forEach((s) => { s.className = 'step-item'; });

  const banner = document.getElementById('statusBanner');
  const desc = document.getElementById('resStatusDesc');
  banner.style.background = '';
  banner.style.borderColor = '';
  desc.textContent = '';

  if (data.state_id === 100) {
    steps[0].classList.add('active');
    banner.style.background = 'rgba(59, 130, 246, 0.15)';
    banner.style.borderColor = '#3b82f6';
    desc.textContent = tr('trk_d100', 'Il dispositivo è stato preso in carico ed è in coda per la diagnosi tecnica iniziale.');
  } else if (data.state_id === 200) {
    steps[0].classList.add('completed');
    steps[1].classList.add('active');
    banner.style.background = 'rgba(245, 158, 11, 0.15)';
    banner.style.borderColor = '#f59e0b';
    desc.textContent = tr('trk_d200', 'Diagnosi completata. Il laboratorio è in attesa di conferma del preventivo da parte del cliente.');
  } else if ([300, 400, 450, 500].includes(data.state_id)) {
    steps[0].classList.add('completed');
    steps[1].classList.add('completed');
    steps[2].classList.add('active');
    banner.style.background = 'rgba(236, 72, 153, 0.15)';
    banner.style.borderColor = '#ec4899';
    desc.textContent = tr('trk_d' + data.state_id, {
      300: 'Lavorazione in corso.', 400: 'In attesa dei ricambi.',
      450: 'Dispositivo presso il laboratorio esterno.', 500: 'Rientrato dal laboratorio esterno.'
    }[data.state_id]);
  } else if (data.state_id === 600) {
    steps[0].classList.add('completed');
    steps[1].classList.add('completed');
    steps[2].classList.add('completed');
    steps[3].classList.add('active');
    banner.style.background = 'rgba(16, 185, 129, 0.15)';
    banner.style.borderColor = '#10b981';
    desc.textContent = tr('trk_d600', 'Il dispositivo è disponibile per il ritiro in negozio.');
  } else if (data.state_id === 700) {
    steps.forEach((s) => s.classList.add('completed'));
    banner.style.background = 'rgba(100, 116, 139, 0.15)';
    banner.style.borderColor = '#64748b';
    desc.textContent = tr('trk_d700', 'Dispositivo riconsegnato al cliente.');
  } else if (data.state_id === 900) {
    desc.textContent = tr('trk_d900', 'La riparazione è stata annullata. Per informazioni contatta il laboratorio.');
    banner.style.borderColor = '#C9000A';
  }
  if ([600, 700].includes(data.state_id)) {
    const outcomes = {
      repaired: 'Dispositivo riparato.', unrepaired: 'Dispositivo non riparato.',
      irreparable: 'Dispositivo non riparabile.',
      declined: 'Preventivo rifiutato.', uneconomical: 'Riparazione non conveniente.',
      no_fault: 'Difetto non riscontrato.', replaced: 'Dispositivo sostituito.'
    };
    if (Object.hasOwn(outcomes, data.outcome)) {
      desc.textContent += ' ' + tr('trk_result_' + data.outcome, outcomes[data.outcome]);
    }
  }
}

async function lookupTracking(event) {
  event?.preventDefault?.();
  const input = document.getElementById('trackInput').value.trim();
  const errBox = document.getElementById('trackError');
  const resBox = document.getElementById('trackResult');
  if (!input) return;
  const phone = document.getElementById('trackPhone').value.trim();
  const fingerprint = JSON.stringify([input, phone]);
  if (activeLookup?.fingerprint === fingerprint) return;
  activeLookup?.controller.abort();
  const version = ++lookupVersion;
  const controller = new AbortController();
  activeLookup = { controller, fingerprint };
  lastTrackedData = null;
  const button = document.getElementById('trackLookup');
  button.disabled = true;
  document.getElementById('trackingForm').setAttribute('aria-busy', 'true');

  errBox.style.display = 'none';
  resBox.style.display = 'none';

  try {
    const res = await fetch('/smartassist/api/track', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' }, body: JSON.stringify({ code: input, phone }), credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', signal: controller.signal });
    if (!res.ok) {
      await res.json().catch(() => null);
      if (version !== lookupVersion) return;
      errBox.textContent = res.status === 429 ? tr('trk_rate_limited', 'Troppi tentativi. Attendi qualche minuto prima di riprovare.') : tr('trk_invalid', 'Codice o recapito non valido. Controlla la ricevuta e il cellulare registrato.');
      errBox.style.display = 'block';
      return;
    }

    const data = await res.json();
    if (version !== lookupVersion) return;
    lastTrackedData = data;
    renderTrackResult();
    resBox.style.display = 'block';
  } catch (error) {
    if (version !== lookupVersion || error.name === 'AbortError') return;
    errBox.textContent = tr('err_server', 'Errore di connessione al server.');
    errBox.style.display = 'block';
  } finally {
    if (version === lookupVersion) {
      activeLookup = null; button.disabled = false;
      document.getElementById('trackingForm').removeAttribute('aria-busy');
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  if (code) {
    document.getElementById('trackInput').value = code;
    // Imported receipt links remain compatible; remove the private code from
    // history before making any request or following external links.
    params.delete('code');
    const search = params.toString();
    window.history.replaceState(null, '', window.location.pathname + (search ? '?' + search : ''));
    // This only starts a lookup. The server decides whether the phone is required.
    if (code.startsWith('BTR-') || /^[A-HJ-NP-Z2-9]{15}$/i.test(code)) lookupTracking();
  }
});

window.addEventListener('birdesk:langchange', () => {
  if (lastTrackedData) renderTrackResult();
});

document.addEventListener('DOMContentLoaded', () => {
  window.SmartAssistShop?.publicIdentity(document.getElementById('trackIdentity'));
  document.getElementById('trackingForm').addEventListener('submit', lookupTracking);
  document.getElementById('clearTracking').addEventListener('click', () => {
    lookupVersion++; activeLookup?.controller.abort(); activeLookup = null; lastTrackedData = null;
    document.getElementById('trackingForm').reset();
    document.getElementById('trackingForm').removeAttribute('aria-busy');
    document.getElementById('trackLookup').disabled = false;
    document.getElementById('trackResult').style.display = 'none';
    document.getElementById('trackError').style.display = 'none';
    for (const id of ['resNumber', 'resDate', 'resModel', 'resStateName', 'resStatusDesc', 'resDue', 'resAdvance']) document.getElementById(id).textContent = '';
    document.getElementById('trackInput').focus();
  });
});
