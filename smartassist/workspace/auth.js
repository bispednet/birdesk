/* One shared server session for the technician workspace and native broker.
 * Session secrets never enter persistent web storage, URLs or the DOM. */
window.BirdeskAuth = (function () {
  'use strict';
  let csrf = null;
  let user = null;
  let capabilities = {};
  let challenge = '';
  let authenticated = false;
  let epoch = 0;
  let loggingOut = false;
  let pendingCreds = null;
  let skipAutoLoginOnce = false;
  let savedCredsResolver = null;

  const isDesktopApp = () => Boolean(window.__BIRDESK_DESKTOP_APP__ || (window.chrome && window.chrome.webview));
  const syncDesktopClass = () => document.documentElement?.classList?.toggle?.('desktop-app', isDesktopApp());
  const postDesktopMessage = payload => {
    try {
      if (window.chrome?.webview?.postMessage) {
        window.chrome.webview.postMessage(JSON.stringify(payload));
      }
    } catch {}
  };
  const lang = () => (typeof window !== 'undefined' && window.BirdeskI18n?.get?.() === 'en') ? 'en' : 'it';
  const tr = (key, fb) => (typeof window !== 'undefined' && window.BirdeskI18n?.t?.(key)) || fb;

  const errorDictionaries = {
    it: {
      invalid_credentials: 'Nome utente o password non corretti.',
      invalid_current_password: 'La password attuale non è corretta.',
      authentication_required: 'Verifica la password attuale e riprova.',
      password_minimum_10: 'La password deve contenere almeno 10 caratteri.',
      password_length_10_72: 'La password deve contenere tra 10 caratteri e 72 byte UTF-8.',
      password_minimum_14: 'La password deve contenere almeno 10 caratteri.',
      password_maximum_72_bytes: 'La password supera il limite di 72 byte UTF-8. Accorciala, soprattutto se contiene emoji.',
      mfa_enrollment_required: 'Completa l’attivazione del secondo fattore prima di accedere ai dati del negozio.',
      unauthorized: 'La sessione è scaduta. Accedi nuovamente.',
      forbidden: 'Il tuo account non è autorizzato a questa operazione.',
      rate_limited: 'Troppe richieste ravvicinate. Attendi qualche minuto.',
      invalid_or_expired_code: 'Codice non valido o scaduto. Prova il codice successivo o un codice di recupero.',
      invalid_code: 'Il codice non è valido. Controlla l’app di autenticazione.',
      invalid_enrollment: 'Configurazione scaduta. Avvia nuovamente la procedura.',
      csrf_failed: 'Verifica della sessione non riuscita. Accedi nuovamente.',
      setup_required: 'Completa la prima configurazione dell’amministratore del negozio.',
      setup_already_completed: 'L’account amministratore iniziale esiste già. Accedi normalmente.',
      password_minimum_8: 'La password deve contenere almeno 8 caratteri.',
      passphrase_minimum_8: 'La passphrase di cifratura archivio deve avere almeno 8 caratteri.',
      archive_invalid_passphrase: 'Passphrase archivio errata oppure file .bsa danneggiato.',
      archive_import_failed: 'Impossibile importare l’archivio selezionato. Verifica il file e riprova.',
      invalid_mode: 'Modalità non valida.',
      invalid_mode_config: 'Indirizzo di rete o URL pubblico non valido per questa modalità.',
      invalid_store_options: 'Opzioni server o relay non valide.',
      not_found: 'Elemento non trovato.',
      conflict: 'Dati modificati o operazione già completata. Aggiorna la vista.',
      unprocessable: 'Controlla i campi del modulo.',
      unavailable: 'Il servizio non è disponibile. Riprova tra poco.',
      unknown: 'Operazione non completata. Controlla i dati e riprova.'
    },
    en: {
      invalid_credentials: 'Incorrect username or password.',
      invalid_current_password: 'The current password is incorrect.',
      authentication_required: 'Check the current password and try again.',
      password_minimum_10: 'Password must be at least 10 characters long.',
      password_length_10_72: 'Password must be between 10 characters and 72 UTF-8 bytes.',
      password_minimum_14: 'Password must be at least 10 characters long.',
      password_maximum_72_bytes: 'Password exceeds 72 UTF-8 bytes. Shorten it, especially when using emoji.',
      mfa_enrollment_required: 'Complete two-factor enrollment before accessing shop records.',
      unauthorized: 'Your session has expired. Please sign in again.',
      forbidden: 'Your account is not authorized to perform this action.',
      rate_limited: 'Too many requests in a short time. Wait a few minutes.',
      invalid_or_expired_code: 'Invalid or expired code. Try the next OTP or a recovery code.',
      invalid_code: 'Invalid code. Check your authenticator app.',
      invalid_enrollment: 'Setup expired. Restart enrollment.',
      csrf_failed: 'Session verification failed. Please sign in again.',
      setup_required: 'Complete first-time shop administrator setup.',
      setup_already_completed: 'Initial administrator account already exists. Sign in normally.',
      password_minimum_8: 'Password must be at least 8 characters long.',
      passphrase_minimum_8: 'Archive passphrase must be at least 8 characters long.',
      archive_invalid_passphrase: 'Wrong passphrase or corrupted .bsa archive.',
      archive_import_failed: 'Could not import selected archive. Verify the file and retry.',
      invalid_mode: 'Invalid operating mode.',
      invalid_mode_config: 'Invalid network bind or public URL for this mode.',
      invalid_store_options: 'Invalid store security or relay options.',
      not_found: 'Item not found.',
      conflict: 'Data modified or already completed. Refresh the view.',
      unprocessable: 'Check the form fields and try again.',
      unavailable: 'Service unavailable right now. Please try again shortly.',
      unknown: 'Operation failed. Check inputs and retry.'
    }
  };

  function message(status, data) {
    const errors = errorDictionaries[lang()];
    const code = typeof data?.detail === 'string' ? data.detail : typeof data?.error === 'string' ? data.error : data?.error?.code || data?.code;
    return errors[code] || ({ 401: errors.unauthorized, 403: errors.forbidden, 404: errors.not_found, 409: errors.conflict, 422: errors.unprocessable, 429: errors.rate_limited })[status] || (status >= 500 ? errors.unavailable : errors.unknown);
  }

  async function securedFetch(url, options = {}, {quiet = false} = {}) {
    if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//') || url.includes('\\') || /[\u0000-\u0020]/.test(url)) throw new Error(tr('err_same_origin', 'Sono consentite solo richieste allo stesso server.'));
    const requestEpoch = epoch, requireSameSession = authenticated;
    const checkSession = () => {
      if (requestEpoch !== epoch || (requireSameSession && !authenticated)) throw new Error(tr('err_prev_session', 'Risposta relativa a una sessione precedente.'));
    };
    const method = (options.method || 'GET').toUpperCase();
    const headers = new Headers(options.headers || {});
    headers.set('Accept', 'application/json');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrf) headers.set('X-CSRF-Token', csrf);
    let response;
    try { response = await window.fetch(url, { ...options, method, headers, credentials: 'same-origin', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer' }); }
    catch (e) {
      checkSession();
      if (e.name === 'AbortError') throw e;
      const error = new Error(tr('err_conn_lost', 'Connessione interrotta. L’esito dell’operazione non è confermato: verifica i dati prima di riprovare.'));
      if (!quiet) window.BirdeskWorkspace?.notify(error.message, 'error');
      throw error;
    }
    checkSession();
    const next = response.headers.get('X-CSRF-Token');
    if (next) csrf = next;
    if (!response.ok) {
      const data = await response.clone().json().catch(() => null);
      checkSession();
      const error = Object.assign(new Error(message(response.status, data)), { status: response.status, data });
      if (response.status === 401 && authenticated) showLogin(tr('err_session_expired', 'La sessione è scaduta. Accedi nuovamente.'));
      if (response.status === 403 && (data?.error === 'mfa_enrollment_required' || data?.detail === 'mfa_enrollment_required')) {
        capabilities.mfa_enrollment_required = true;
        window.BirdeskWorkspace?.requireMfa?.();
      }
      if (!quiet && !url.includes('/auth/')) window.BirdeskWorkspace?.notify(error.message, 'error');
      throw error;
    }
    // Headers may arrive before the full JSON/body. Guard consumption too, so
    // delayed responses cannot restore a previous operator's data after logout.
    const guard = target => new Proxy(target, {
      get(object, property) {
        if (property === 'clone') return () => { checkSession(); return guard(object.clone()); };
        if (['json', 'text', 'blob', 'arrayBuffer', 'formData', 'bytes'].includes(property) && typeof object[property] === 'function') {
          return async (...args) => { checkSession(); const data = await object[property](...args); checkSession(); return data; };
        }
        const value = Reflect.get(object, property, object);
        return typeof value === 'function' ? value.bind(object) : value;
      }
    });
    return guard(response);
  }

  async function request(url, method = 'GET', body, options) {
    const response = await securedFetch(url, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, options);
    return response.status === 204 ? null : response.json();
  }

  function topControlsHtml() {
    const curLang = lang();
    const langBtnLbl = curLang === 'en' ? 'IT' : 'EN';
    return `<div class="auth-top-controls"><button type="button" data-lang-toggle class="lang-toggle-sa" title="${BirdeskCore.escape(tr('lang_toggle_title', 'Passa a Inglese (English)'))}" aria-label="${BirdeskCore.escape(tr('lang_toggle_title', 'Passa a Inglese (English)'))}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg><span data-lang-label>${langBtnLbl}</span></button><button type="button" data-theme-toggle class="theme-toggle-sa auth-theme-toggle" title="Cambia tema" aria-label="Cambia tema"><svg data-icon-sun class="hidden" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 3v2m0 14v2M5.64 5.64l1.41 1.41m9.9 9.9 1.41 1.41M3 12h2m14 0h2M5.64 18.36l1.41-1.41m9.9-9.9 1.41-1.41"/></svg><svg data-icon-moon width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z"/></svg></button></div>`;
  }

  function generateStrongPassword(length = 16) {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%&*';
    const bytes = new Uint8Array(length);
    window.crypto.getRandomValues(bytes);
    let out = '';
    for (let i = 0; i < length; i++) out += alphabet[bytes[i] % alphabet.length];
    return out;
  }

  function syncEye(button, input) {
    const visible = input.type === 'text';
    const action = visible ? tr('pin_hide', 'Nascondi') : tr('pin_show', 'Mostra');
    const label = input.labels?.[0]?.textContent || 'Password';
    button.title = action;
    button.setAttribute('aria-label', action + ' · ' + label);
    button.setAttribute('aria-pressed', String(visible));
  }

  function bindPasswordToggle(btnId, inputId) {
    const input = document.getElementById(inputId);
    if (!input) return;
    let btn = document.getElementById(btnId);
    if (!btn) {
      const row = document.createElement('div');
      row.className = 'password-field';
      input.before(row);
      btn = document.createElement('button');
      btn.type = 'button';
      btn.id = btnId;
      row.append(input, btn);
    }
    btn.className = 'password-eye';
    btn.setAttribute('aria-controls', inputId);
    btn.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="eye-slash" d="M3 3l18 18"/></svg>`;
    syncEye(btn, input);
    btn.addEventListener('click', () => {
      input.type = input.type === 'password' ? 'text' : 'password';
      syncEye(btn, input);
    });
  }

  function maskFields(scope) {
    scope?.querySelectorAll?.('button.password-eye').forEach(button => {
      const input = document.getElementById(button.getAttribute('aria-controls'));
      if (input) { input.type = 'password'; syncEye(button, input); }
    });
  }

  function rememberChoice(id) {
    const key = isDesktopApp() ? 'auth_remember_me' : 'auth_keep_session';
    return `<label class="auth-remember-row" for="${id}"><input id="${id}" type="checkbox" name="remember"><span data-i18n="${key}">${BirdeskCore.escape(tr(key, 'Ricordami su questo dispositivo'))}</span></label>`;
  }

  window.addEventListener?.('birdesk:langchange', () => {
    document.querySelectorAll('button.password-eye').forEach(button => {
      const input = document.getElementById(button.getAttribute('aria-controls'));
      if (input) syncEye(button, input);
    });
  });

  function showLogin(reason = '') {
    if (authenticated && isDesktopApp()) postDesktopMessage({ type: 'session-ended' });
    epoch++; csrf = null; user = null; challenge = ''; authenticated = false;
    syncDesktopClass();
    window.BirdeskWorkspace?.suspend();
    document.getElementById('workspace').hidden = true;
    const isDesktop = isDesktopApp();
    const screen = document.getElementById('authScreen');
    screen.hidden = false;
    screen.innerHTML = `<div class="auth-layout"><div class="auth-story"><div class="auth-brand-wrap"><img class="auth-brand logo-for-light" src="/smartassist/assets/birdesk-wordmark.svg" alt="birdesk"><img class="auth-brand logo-for-dark" src="/smartassist/assets/birdesk-wordmark-dark.svg" alt="birdesk"></div><div><span class="eyebrow" data-i18n="auth_story_eyebrow">SMARTASSIST DESKTOP</span><h1><span data-i18n="auth_story_h1_1">Un posto solo.</span><br><span data-i18n="auth_story_h1_2">Tutto il tuo lavoro.</span></h1><p data-i18n="auth_story_p">Teleassistenza, laboratorio e clienti. Il banco di lavoro dei tecnici Bisped.</p><div class="auth-modules"><span data-i18n="auth_mod1">Connessioni remote</span><span data-i18n="auth_mod2">SmartAssist</span><span data-i18n="auth_mod3">Ore e report</span></div></div><img class="auth-bisped" src="/smartassist/assets/bisped-original.svg" alt="bisped"></div><main class="auth-main">${topControlsHtml()}<div class="auth-form-card"><img class="auth-mobile-logo logo-for-light" src="/smartassist/assets/birdesk-wordmark.svg" alt="birdesk"><img class="auth-mobile-logo logo-for-dark" src="/smartassist/assets/birdesk-wordmark-dark.svg" alt="birdesk"><p class="eyebrow">${isDesktop ? 'SMARTASSIST DESKTOP' : '<span data-i18n="auth_card_eyebrow">AREA RISERVATA</span>'}</p><h2 data-i18n="auth_card_h2">Buon lavoro.</h2><p data-i18n="auth_card_p">Accedi con il tuo account tecnico.</p><form id="loginForm"><div id="credentialFields"><label for="username" data-i18n="auth_username">Nome utente</label><input id="username" name="username" required autocomplete="username"><label for="password" data-i18n="auth_password">Password</label><div class="password-field auth-pw-row"><input id="password" name="password" type="password" required autocomplete="current-password"><button type="button" class="password-eye" id="loginTogglePw">${BirdeskCore.escape(tr('pin_show', 'Mostra'))}</button></div>${rememberChoice('loginRemember')}</div><div id="mfaFields" hidden><label for="loginCode" data-i18n="auth_2fa_label">Codice 2FA (Authenticator o recupero)</label><input id="loginCode" name="code" autocomplete="one-time-code" spellcheck="false" placeholder="000000"><p class="field-help" data-i18n="auth_2fa_help">Inserisci il codice OTP a 6 cifre dall’app Authenticator (es. Google o Microsoft Authenticator) oppure un codice di recupero.</p></div><p id="loginError" class="form-error" role="alert">${BirdeskCore.escape(reason)}</p><button class="btn btn-primary" type="submit" id="loginSubmit"><span data-i18n="auth_submit">Accedi all’area tecnici</span> <span aria-hidden="true">→</span></button><button type="button" class="text-button" id="loginReset" hidden data-i18n="auth_back_login">Torna all’accesso</button></form><p class="auth-footnote"><span data-i18n="auth_footnote">La tua attività segue i permessi assegnati all’account.</span>${isDesktop ? '' : ' <a href="/" data-i18n="auth_portal_link">Portale clienti</a>'}</p></div></main></div>`;
    window.BirdeskI18n?.applyDom?.(screen);
    window.BirdeskTheme?.sync?.();
    bindPasswordToggle('loginTogglePw', 'password');
    document.getElementById('loginForm').addEventListener('submit', login);
    document.getElementById('loginReset').addEventListener('click', () => { pendingCreds = null; showLogin(); });
    document.getElementById('username').focus();
  }

  function applyDesktopCredsAfterAuth() {
    if (!pendingCreds) return;
    const creds = pendingCreds;
    pendingCreds = null;
    if (!isDesktopApp()) return;
    if (creds.remember && creds.username && creds.password) {
      postDesktopMessage({ type: 'creds-save', username: creds.username, password: creds.password });
    } else {
      postDesktopMessage({ type: 'creds-clear' });
    }
  }

  async function login(event) {
    event.preventDefault();
    const finish = BirdeskCore.beginSubmission(document.getElementById('loginForm'));
    if (!finish) return;
    const button = document.getElementById('loginSubmit');
    button.disabled = true;
    document.getElementById('loginError').textContent = '';
    try {
      let payload;
      if (challenge) {
        payload = pendingCreds?.remember
          ? { challenge, code: document.getElementById('loginCode').value.trim(), remember: true }
          : { challenge, code: document.getElementById('loginCode').value.trim() };
      } else {
        const username = document.getElementById('username').value.trim();
        const password = document.getElementById('password').value;
        const remember = Boolean(document.getElementById('loginRemember')?.checked);
        pendingCreds = { username, password, remember };
        payload = remember ? { username, password, remember: true } : { username, password };
      }
      const result = await request('/birdesk/v1/auth/login', 'POST', payload);
      document.getElementById('password').value = '';
      if (result.mfa_required) {
        challenge = result.challenge;
        document.getElementById('credentialFields').hidden = true;
        document.getElementById('username').required = false;
        document.getElementById('password').required = false;
        document.getElementById('mfaFields').hidden = false;
        document.getElementById('loginCode').required = true;
        document.getElementById('loginCode').focus();
        document.getElementById('loginReset').hidden = false;
        button.textContent = tr('auth_verify_submit', 'Verifica e accedi');
      } else {
        applyDesktopCredsAfterAuth();
        await establish(result);
      }
    } catch (e) {
      if (!challenge) pendingCreds = null;
      const field = document.getElementById('loginError'); if (field) field.textContent = e.message;
    }
    finally { finish(); button.disabled = false; }
  }

  function showSetup() {
    epoch++; csrf = null; user = null; challenge = ''; authenticated = false; pendingCreds = null;
    syncDesktopClass();
    window.BirdeskWorkspace?.suspend();
    document.getElementById('workspace').hidden = true;
    const screen = document.getElementById('authScreen');
    screen.hidden = false;
    screen.innerHTML = `<div class="auth-layout"><div class="auth-story"><div class="auth-brand-wrap"><img class="auth-brand logo-for-light" src="/smartassist/assets/birdesk-wordmark.svg" alt="birdesk"><img class="auth-brand logo-for-dark" src="/smartassist/assets/birdesk-wordmark-dark.svg" alt="birdesk"></div><div><span class="eyebrow" data-i18n="setup_story_eyebrow">SMARTASSIST · NEGOZIO LOCALE</span><h1><span data-i18n="setup_story_h1_1">Archivio in negozio.</span><br><span data-i18n="setup_story_h1_2">Zero dipendenze esterne.</span></h1><p data-i18n="setup_story_p">Anagrafiche clienti, schede riparazione e addebiti restano sotto il tuo controllo in modalità PC singolo o Rete LAN.</p><div class="auth-modules"><span data-i18n="setup_mod1">Standalone</span><span data-i18n="setup_mod2">Server di Rete LAN</span><span data-i18n="setup_mod3">Archivio .bsa cifrato</span></div></div><img class="auth-bisped" src="/smartassist/assets/bisped-original.svg" alt="bisped"></div><main class="auth-main auth-main-wide">${topControlsHtml()}<div class="auth-form-card auth-setup-card"><img class="auth-mobile-logo logo-for-light" src="/smartassist/assets/birdesk-wordmark.svg" alt="birdesk"><img class="auth-mobile-logo logo-for-dark" src="/smartassist/assets/birdesk-wordmark-dark.svg" alt="birdesk"><p class="eyebrow" data-i18n="setup_eyebrow">CONFIGURAZIONE INIZIALE GUIDATA</p><h2 data-i18n="setup_h2">Configura il tuo laboratorio.</h2><p data-i18n="setup_p">Inserisci i dati dell’attività e crea l’account titolare per iniziare subito a usare SmartAssist.</p><form id="setupForm">
      <section class="setup-section">
        <h3 data-i18n="setup_business"></h3>
        <div class="setup-grid">
          <div class="full-width"><label for="setupShopName" data-i18n="setup_business_name"></label>
          <input id="setupShopName" name="shop_name" required maxlength="160" autocomplete="organization"></div>
        </div>
        <details class="setup-more"><summary data-i18n="setup_optional"></summary>
          <div class="setup-grid">
            <div><label for="setupShopTagline" data-i18n="setup_tagline"></label><input id="setupShopTagline" name="shop_tagline" maxlength="160"></div>
            <div><label for="setupShopPhone" data-i18n="setup_phone"></label><input id="setupShopPhone" name="shop_phone" type="tel" maxlength="80"></div>
            <div><label for="setupShopEmail" data-i18n="setup_email"></label><input id="setupShopEmail" name="shop_email" type="email" maxlength="200"></div>
            <div><label for="setupShopVat" data-i18n="setup_vat"></label><input id="setupShopVat" name="shop_vat" maxlength="80"></div>
            <div class="full-width"><label for="setupShopAddress" data-i18n="setup_address"></label><input id="setupShopAddress" name="shop_address" maxlength="240"></div>
          </div>
        </details>
      </section>
      <section class="setup-section">
        <h3 data-i18n="setup_owner"></h3>
        <div class="setup-grid">
          <div class="full-width"><label for="setupUser" data-i18n="setup_user"></label><input id="setupUser" name="username" value="admin" required autocomplete="username"></div>
          <div class="full-width">
            <div class="pw-label-row"><label for="setupPassword" data-i18n="auth_password"></label><button type="button" class="text-button" id="setupGenPw" data-i18n="setup_generate"></button></div>
            <input id="setupPassword" name="password" type="password" minlength="10" maxlength="72" required autocomplete="new-password" aria-describedby="setupHint setupPwCounter">
            <div class="pw-label-row pw-help"><span id="setupHint" data-i18n="setup_limit"></span><span id="setupPwCounter" class="pw-counter">0 / 10</span></div>
          </div>
          <div class="full-width">
            <label for="setupPasswordConfirm" data-i18n="setup_pw2"></label>
            <input id="setupPasswordConfirm" name="confirm" type="password" minlength="10" maxlength="72" required autocomplete="new-password" aria-describedby="setupError">
          </div>
        </div>
        ${rememberChoice('setupRemember')}
      </section>
      <p id="setupError" class="form-error" role="alert"></p>
      <button class="btn btn-primary" type="submit" id="setupSubmit"><span data-i18n="setup_submit"></span><span aria-hidden="true">→</span></button>
    </form></div></main></div>`;
    window.BirdeskI18n?.applyDom?.(screen);
    window.BirdeskTheme?.sync?.();
    bindPasswordToggle('setupTogglePw', 'setupPassword');
    bindPasswordToggle('setupToggleConfirm', 'setupPasswordConfirm');
    document.getElementById('setupShopEmail').addEventListener('invalid', event => {
      event.target.closest('details').open = true;
    });
    const pwInput = document.getElementById('setupPassword');
    const pwConfirm = document.getElementById('setupPasswordConfirm');
    const pwCounter = document.getElementById('setupPwCounter');
    const updateCounter = () => {
      const len = Array.from(pwInput.value).length;
      pwCounter.textContent = `${len} / 10`;
      pwCounter.classList.toggle('ok', BirdeskCore.validPassword(pwInput.value));
    };
    pwInput.addEventListener('input', updateCounter);
    document.getElementById('setupGenPw').addEventListener('click', () => {
      const generated = generateStrongPassword(16);
      maskFields(document.getElementById('setupForm'));
      pwInput.value = generated;
      pwConfirm.value = generated;
      document.getElementById('setupError').textContent = '';
      updateCounter();
    });
    document.getElementById('setupForm').addEventListener('submit', completeSetup);
    document.getElementById('setupShopName').focus();
  }

  async function completeSetup(event) {
    event.preventDefault();
    const button = document.getElementById('setupSubmit');
    const errNode = document.getElementById('setupError');
    errNode.textContent = '';
    const shopName = (document.getElementById('setupShopName')?.value || '').trim();
    const shopTagline = (document.getElementById('setupShopTagline')?.value || '').trim();
    const shopPhone = (document.getElementById('setupShopPhone')?.value || '').trim();
    const shopEmail = (document.getElementById('setupShopEmail')?.value || '').trim();
    const shopVat = (document.getElementById('setupShopVat')?.value || '').trim();
    const shopAddress = (document.getElementById('setupShopAddress')?.value || '').trim();
    const username = document.getElementById('setupUser').value.trim();
    const password = document.getElementById('setupPassword').value;
    const confirm = document.getElementById('setupPasswordConfirm').value;
    if (password !== confirm) { errNode.textContent = tr('setup_pw_mismatch', 'Le due password non coincidono.'); document.getElementById('setupPasswordConfirm').focus(); return; }
    if (!BirdeskCore.validPassword(password)) { errNode.textContent = lang() === 'en' ? 'Use at least 10 characters and at most 72 UTF-8 bytes.' : 'Usa almeno 10 caratteri e al massimo 72 byte UTF-8.'; return; }
    const finish = BirdeskCore.beginSubmission(document.getElementById('setupForm'));
    if (!finish) return;
    button.disabled = true;
    try {
      const remember = document.getElementById('setupRemember').checked;
      const result = await request('/birdesk/v1/auth/setup', 'POST', { username, password, email: shopEmail, remember });
      if (isDesktopApp() && remember && result?.user && result.csrf_token) {
        postDesktopMessage({ type: 'creds-save', username, password });
      }
      let shopSaved = false;
      document.getElementById('setupPassword').value = '';
      document.getElementById('setupPasswordConfirm').value = '';
      if (result?.csrf_token && shopName) {
        csrf = result.csrf_token;
        shopSaved = await securedFetch('/smartassist/api/meta', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: shopName,
            tagline: shopTagline,
            address: shopAddress,
            vat: shopVat,
            phone: shopPhone,
            email: shopEmail,
            sms_text: ''
          })
        }).then(() => true, () => false);
      }
      await establish(result);
      if (!shopSaved) window.BirdeskWorkspace?.notify(tr('setup_partial', 'Account creato. Controlla i dati del negozio in Opzioni.'), 'error');
    } catch (e) { errNode.textContent = e.message; }
    finally { finish(); button.disabled = false; }
  }

  function requestDesktopCredentials() {
    if (!isDesktopApp()) return Promise.resolve(null);
    return new Promise(resolve => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) { settled = true; savedCredsResolver = null; resolve(null); }
      }, 1500);
      savedCredsResolver = creds => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          savedCredsResolver = null;
          resolve(creds && creds.username && creds.password ? creds : null);
        }
      };
      postDesktopMessage({ type: 'creds-get' });
    });
  }

  function __applySavedCredentials(creds) {
    if (typeof savedCredsResolver === 'function') {
      savedCredsResolver(creds || null);
    }
  }

  async function establish(result) {
    if (!result?.user || !result?.csrf_token) throw new Error(tr('err_invalid_login_resp', 'Risposta di accesso non valida.'));
    epoch++; user = result.user; csrf = result.csrf_token; capabilities = { ...(result.capabilities || {}), mfa_enrollment_required: Boolean(result.mfa_enrollment_required || result.capabilities?.mfa_enrollment_required) }; challenge = ''; authenticated = true;
    document.getElementById('authScreen').hidden = true;
    document.getElementById('authScreen').replaceChildren();
    document.getElementById('workspace').hidden = false;
    if (isDesktopApp()) postDesktopMessage({ type: 'session-active' });
    await BirdeskWorkspace.start(user);
  }

  async function boot() {
    syncDesktopClass();
    document.getElementById('authScreen').innerHTML = `<div class="auth-loading"><img class="logo-for-light" src="/smartassist/assets/birdesk-wordmark.svg" alt="birdesk"><img class="logo-for-dark" src="/smartassist/assets/birdesk-wordmark-dark.svg" alt="birdesk"><p data-i18n="auth_boot">${BirdeskCore.escape(tr('auth_boot', 'Apertura area tecnici…'))}</p></div>`;
    window.BirdeskI18n?.applyDom?.();
    try { await establish(await request('/birdesk/v1/auth/me')); }
    catch (e) {
      if (e.data?.capabilities) capabilities = e.data.capabilities;
      if (e.status === 401 && e.data?.setup_required) {
        showSetup();
        return;
      }
      if (e.status === 401 && isDesktopApp() && !skipAutoLoginOnce) {
        const saved = await requestDesktopCredentials();
        if (saved) {
          try {
            pendingCreds = { username: saved.username, password: saved.password, remember: true };
            const res = await request('/birdesk/v1/auth/login', 'POST', { username: saved.username, password: saved.password, remember: true });
            if (res.mfa_required) {
              showLogin();
              challenge = res.challenge;
              document.getElementById('credentialFields').hidden = true;
              document.getElementById('username').required = false;
              document.getElementById('password').required = false;
              document.getElementById('mfaFields').hidden = false;
              document.getElementById('loginCode').required = true;
              document.getElementById('loginCode').focus();
              document.getElementById('loginReset').hidden = false;
              const btn = document.getElementById('loginSubmit');
              if (btn) btn.textContent = tr('auth_verify_submit', 'Verifica e accedi');
              return;
            }
            applyDesktopCredsAfterAuth();
            await establish(res);
            return;
          } catch (autoErr) {
            pendingCreds = null;
            if (autoErr.status === 401 || autoErr.status === 403) {
              postDesktopMessage({ type: 'creds-clear' });
            }
          }
        }
      }
      skipAutoLoginOnce = false;
      showLogin(e.status === 401 ? '' : e.message);
    }
  }

  async function logoutWithToken(token) {
    if (loggingOut) return;
    loggingOut = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    const headers = { 'Content-Type': 'application/json', 'Accept': 'application/json' };
    if (token) headers['X-CSRF-Token'] = token;
    // Hide records immediately, even when the network is unavailable. Keep the
    // login form locked until the old cookie has been invalidated server-side.
    showLogin(lang() === 'en' ? 'Signing out of the server…' : 'Disconnessione dal server…');
    const logoutEpoch = epoch;
    document.getElementById('loginForm').hidden = true;
    try {
      const response = await window.fetch('/birdesk/v1/auth/logout', { method: 'POST', headers, body: '{}', credentials: 'same-origin', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', signal: controller.signal });
      if (!response.ok && response.status !== 401) throw new Error('logout_unconfirmed');
      if (epoch === logoutEpoch) showLogin();
    } catch {
      if (epoch !== logoutEpoch) return;
      document.getElementById('loginError').textContent = lang() === 'en'
        ? 'Records are hidden on this screen. The server has not confirmed sign-out. Reconnect and retry before leaving this workstation.'
        : 'I dati sono nascosti su questa schermata. Il server non ha confermato la disconnessione. Ripristina la connessione e riprova prima di lasciare la postazione.';
      const retry = document.createElement('button');
      retry.id = 'logoutRetry'; retry.type = 'button'; retry.className = 'btn btn-primary';
      retry.textContent = lang() === 'en' ? 'Retry sign-out' : 'Riprova disconnessione';
      retry.addEventListener('click', () => { retry.remove(); logoutWithToken(token); });
      // The error belongs to the hidden login form; show it separately without
      // exposing credentials or offering a concurrent login during sign-out.
      const error = document.getElementById('loginError');
      const card = document.querySelector('.auth-form-card');
      card.append(error, retry);
    } finally { clearTimeout(timer); loggingOut = false; }
  }

  async function logout() {
    skipAutoLoginOnce = true;
    pendingCreds = null;
    window.BirdeskWorkspace?.clearLocalTime?.();
    postDesktopMessage({ type: 'creds-clear' });
    return logoutWithToken(csrf);
  }

  return { bindPasswordToggle, maskFields, fetch: securedFetch, request, boot, logout, showLogin, __applySavedCredentials, get user() { return user; }, get capabilities() { return capabilities; }, get authenticated() { return authenticated; } };
})();
