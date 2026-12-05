const tr = (key, fb, vars) =>
  (typeof window !== 'undefined' && window.BirdeskI18n?.t?.(key, vars)) || fb;

let lastTrackedData = null;

function renderTrackResult() {
  const data = lastTrackedData;
  if (!data) return;

  document.getElementById('resNumber').textContent = '#' + data.number + '/' + data.year;
  document.getElementById('resDate').textContent = tr('trk_inserted_on', 'Inserita il ' + (data.created_at || ''), { date: data.created_at || '' });
  document.getElementById('resModel').textContent = data.model || 'Dispositivo';
  document.getElementById('resStateName').textContent =
    typeof window !== 'undefined' && window.BirdeskI18n?.stateName
      ? window.BirdeskI18n.stateName(data.state_id, data.state_name)
      : data.state_name;
  document.getElementById('resDue').textContent = '€ ' + (data.due_amount || 0).toFixed(2);
  document.getElementById('resAdvance').textContent = tr(
    'trk_adv_lbl',
    'Acconto già versato: € ' + (data.advance_amount || 0).toFixed(2),
    { amt: (data.advance_amount || 0).toFixed(2) }
  );

  const steps = [1, 2, 3, 4, 5].map((n) => document.getElementById('step' + n));
  steps.forEach((s) => { s.className = 'step-item'; });

  const banner = document.getElementById('statusBanner');
  const desc = document.getElementById('resStatusDesc');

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
  } else if (data.state_id === 300 || data.state_id === 400 || data.state_id === 500) {
    steps[0].classList.add('completed');
    steps[1].classList.add('completed');
    steps[2].classList.add('active');
    banner.style.background = 'rgba(236, 72, 153, 0.15)';
    banner.style.borderColor = '#ec4899';
    desc.textContent = tr('trk_d400', 'Lavorazione in corso / Attesa componenti di ricambio originali.');
  } else if (data.state_id === 600) {
    steps[0].classList.add('completed');
    steps[1].classList.add('completed');
    steps[2].classList.add('completed');
    steps[3].classList.add('active');
    banner.style.background = 'rgba(16, 185, 129, 0.15)';
    banner.style.borderColor = '#10b981';
    desc.textContent = tr('trk_d600', 'Ottime notizie! La riparazione è completata con successo ed il dispositivo è pronto per il ritiro in sede.');
  } else if (data.state_id === 700) {
    steps.forEach((s) => s.classList.add('completed'));
    banner.style.background = 'rgba(100, 116, 139, 0.15)';
    banner.style.borderColor = '#64748b';
    desc.textContent = tr('trk_d700', 'Riparazione completata e dispositivo riconsegnato al cliente.');
  } else if (data.state_id === 900) {
    desc.textContent = tr('trk_d900', 'La riparazione è stata annullata. Per informazioni contatta il laboratorio.');
    banner.style.borderColor = '#C9000A';
  }
}

async function lookupTracking() {
  const input = document.getElementById('trackInput').value.trim();
  const errBox = document.getElementById('trackError');
  const resBox = document.getElementById('trackResult');
  if (!input) return;

  errBox.style.display = 'none';
  resBox.style.display = 'none';

  try {
    const res = await fetch('/smartassist/api/track/' + encodeURIComponent(input) + '?phone=' + encodeURIComponent(document.getElementById('trackPhone').value.trim()), { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok) {
      await res.json().catch(() => null);
      errBox.textContent = tr('trk_invalid', 'Codice o recapito non valido. Controlla la ricevuta e il cellulare registrato.');
      errBox.style.display = 'block';
      return;
    }

    lastTrackedData = await res.json();
    renderTrackResult();
    resBox.style.display = 'block';
  } catch {
    errBox.textContent = tr('err_server', 'Errore di connessione al server.');
    errBox.style.display = 'block';
  }
}

window.addEventListener('DOMContentLoaded', () => {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  if (code) {
    document.getElementById('trackInput').value = code;
    lookupTracking();
  }
});

window.addEventListener('birdesk:langchange', () => {
  if (lastTrackedData) renderTrackResult();
});

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('trackLookup').addEventListener('click', lookupTracking);
  document.getElementById('trackInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') lookupTracking();
  });
});
