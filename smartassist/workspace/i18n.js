/* Bilingual IT/EN internationalization and local UI preferences (no auth secrets stored here). */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BirdeskI18n = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const STORAGE_LANG = 'birdesk-lang';
  const STORAGE_PAGE_SIZE = 'birdesk-page-size';

  const STRINGS = {
    it: {
      page_title: 'birdesk · Area tecnici bisped',
      track_page_title: 'Tracciamento Riparazione - birdesk · bisped',
      skip_to_content: 'Vai al contenuto',
      brand_area: 'AREA TECNICI',
      lang_toggle_label: 'EN',
      lang_toggle_title: 'Passa a Inglese (English)',
      lang_it: 'Italiano',
      lang_en: 'English',
      theme_dark_label: 'Scuro',
      theme_light_label: 'Chiaro',
      theme_to_light: 'Passa al tema chiaro',
      theme_to_dark: 'Passa al tema scuro',

      nav_repairs: 'Interventi',
      nav_customers: 'Clienti',
      nav_tickets: 'Richieste',
      nav_reports: 'Report laboratorio',
      nav_remote: 'Teleassistenza',
      nav_options: 'Opzioni',
      nav_label: 'Area di lavoro',
      nav_account_menu: 'Menu account',
      nav_account_security: 'Account e sicurezza',
      nav_account_logout: 'Esci dall’account',
      nav_logout_hint: 'Disattiva l’accesso automatico su questo PC.',
      nav_logout: 'Esci',
      connecting_store: 'Connessione al gestionale…',
      shop_tagline_default: 'Laboratorio',
      btn_refresh: '↻ Aggiorna',
      btn_refresh_title: 'Aggiorna dati',
      btn_new_intake: '＋ Ingresso apparato',

      kpi_open: 'In Lavorazione / Aperte',
      kpi_waiting: 'In Attesa Ricambi',
      kpi_ready: 'Pronte per Ritiro',
      kpi_revenue: 'Incasso Mese Corrente',
      repair_alerts: 'Avvisi',
      repair_filter_reset: '↺ Azzera filtri',
      repair_no_alerts: 'Nessun avviso',
      repair_alert_clear: 'Annulla filtro',
      alert_pending: 'Da avvisare',
      alert_pending_hint: 'Pronti al ritiro',
      alert_reminder: 'Da sollecitare',
      alert_reminder_hint: 'Dal 90° giorno',
      alert_review: 'Da verificare',
      alert_review_hint: 'Dal 120° giorno',
      alert_start: 'Da avviare',
      alert_work: 'In lavorazione',
      alert_work_hint: 'Da 3 giorni',
      alert_quote: 'Preventivi',
      alert_quote_hint: 'Da 7 giorni',
      alert_parts: 'Ricambi',
      alert_parts_hint: 'Da 15 giorni',
      ed_parts_hint: 'Verifica i ricambi. Riprendi la lavorazione oppure, se hai concluso, scegli «Pronta per ritiro».',

      flt_name: 'Nome cliente',
      flt_name_ph: 'Nome o azienda…',
      flt_phone: 'Numero di telefono',
      flt_phone_ph: 'Cellulare o fisso…',
      flt_search: 'Ricerca rapida',
      flt_search_ph: 'Scheda, modello…',
      flt_search_hint: 'Cerca per numero scheda, dispositivo, marca, difetto, seriale o tracking',
      flt_category: 'Categoria',
      flt_all_categories: 'Tutte le categorie',
      cat_all_pc: 'Tutti i computer',
      cat_desktop: 'PC fisso',
      cat_notebook: 'Notebook',
      cat_other: 'Altro',
      flt_state: 'Stato',
      flt_all_states: 'Tutti gli Stati',
      flt_active_states: 'In lavorazione (escl. chiuse)',
      flt_from: 'Dal',
      flt_to: 'Al',
      btn_reset: '↺ Reset',

      st_100: 'Aperta / In Carico',
      st_200: 'Attesa Preventivo',
      st_300: 'In lavorazione in laboratorio',
      st_400: 'Attesa Ricambi',
      st_500: 'Rientrata da Lab',
      st_600: 'Pronta per Ritiro',
      st_700: 'Chiusa / Riconsegnata',
      st_900: 'Annullata',

      loading_repairs: 'Caricamento assistenze…',
      loading_repairs_rows: 'Caricamento schede in corso...',
      loading_customers: 'Caricamento clienti...',
      show_label: 'Mostra',
      page_size_25: '25 per pagina',
      page_size_50: '50 per pagina',
      page_size_100: '100 per pagina',
      btn_prev: '← Precedente',
      btn_next: 'Successiva →',
      page_single: 'Pagina 1',
      page_of: 'Pagina {page} di {total}',
      no_repairs_found: 'Nessun intervento trovato',
      no_repairs_table: 'Nessuna scheda trovata.',
      repairs_shown: 'Mostrati {from}–{to} di {total} interventi',

      th_ticket: 'N° Scheda',
      th_date: 'Data',
      th_customer_contact: 'Cliente & Recapito',
      th_device: 'Apparato',
      th_defect_backup: 'Difetto & Dati da Salvare',
      th_pin: 'PIN / Password',
      th_balance: 'Saldo',
      th_state: 'Stato',
      th_actions: 'Azioni',

      cust_search_label: 'Cerca clienti',
      cust_search_ph: 'Nome, codice, telefono, email, città, codice fiscale o partita IVA',
      cust_filters: 'Filtri avanzati',
      cust_all: 'Tutti',
      cust_phone: 'Cellulare o fisso',
      cust_repairs: 'Storico laboratorio',
      cust_has_repairs: 'Con interventi',
      cust_no_repairs: 'Senza interventi',
      cust_remote: 'ID Birdesk',
      cust_has_remote: 'Con ID associato',
      cust_no_remote: 'Senza ID associato',
      cust_group: 'Gruppo da verificare',
      cust_group_ph: 'D001 oppure * per tutti',
      cust_group_badge: 'Da verificare · {group}',
      cust_group_error: 'Inserisci un codice come D001 oppure * per tutti i gruppi da verificare.',
      cust_phone_error: 'Inserisci le cifre del cellulare o del telefono fisso.',
      cust_sort: 'Ordina per',
      cust_sort_default: 'Rilevanza e nome',
      cust_sort_name: 'Nome A–Z',
      cust_sort_recent: 'Più recenti',
      cust_sort_repairs: 'Più interventi',
      cust_size: 'Clienti per pagina',
      cust_page: 'Pagina',
      cust_pages: 'di {pages}',
      cust_go: 'Vai',
      cust_shown: '{from}–{to} di {total} clienti',
      cust_one: '1 cliente',
      cust_visible: '{count} clienti in questa pagina',
      cust_load_error: 'Impossibile caricare i clienti. Premi Aggiorna per riprovare.',
      th_cust_code: 'Cod. Cliente',
      th_cust_name: 'Nominativo / Ragione Sociale',
      th_cust_mobile: 'Recapiti',
      th_cust_city: 'Città',
      th_cust_devices: 'Interventi',
      cust_found_count: '{count} clienti trovati',
      no_customers_found: 'Nessun cliente trovato.',
      cust_fixed: 'Fisso:',
      cust_devices_count: '{count} apparati',
      btn_new_customer: '＋ Nuovo cliente',
      btn_edit: 'Modifica',
      btn_hours: 'Ore assistenza',
      btn_history: 'Storico apparati',
      badge_biz: 'AZIENDA / BIZ',
      badge_priv: 'PRIVATO',
      badge_biz_short: 'AZIENDA',

      pin_show: 'Mostra',
      pin_hide: 'Nascondi',
      btn_cancel: 'Annulla',
      btn_close: 'Chiudi',
      btn_save_changes: 'Salva Modifiche',
      btn_delete: '🗑️ Elimina',
      btn_print: '📄 Stampa',
      btn_receipt: '📄 Ricevuta',

      wz_title: '⚡ Ingresso Apparato in Assistenza',
      wz_sec1: '1. Intestatario / Recapito (Obbligatori)',
      wz_privato: '👤 Privato (Retail)',
      wz_azienda: '🏢 Azienda (Business / P.IVA)',
      wz_name_priv: 'Nominativo / Cognome e Nome * (Scrivi per cercare)',
      wz_name_biz: 'Ragione Sociale / Ditta * (Scrivi per cercare)',
      wz_name_ph: 'Inizia a digitare il cognome...',
      wz_mobile: 'Cellulare per WhatsApp / Notifiche *',
      wz_mobile_ph: 'Es. 3331234567',
      wz_email: 'Email Cliente (per invio ricevuta/notifiche)',
      wz_city: 'Città',
      wz_phone: 'Telefono Fisso / Altro',
      wz_optional: 'Opzionale',
      wz_vat: 'Partita IVA / Codice Fiscale Azienda',
      wz_vat_ph: 'P.IVA a 11 cifre...',
      wz_btn_history: '📜 Mostra Storico Apparati',
      wz_history_heading: 'Apparati Portati in Precedenza da questo Cliente:',
      wz_sec2: '2. Apparato in Accettazione & Password',
      wz_macrocat: 'Tipo di apparato *',
      brand_suggestions: 'Mostra marche',
      wz_brand_sel: 'Marca',
      wz_brand_ph: 'Scegli o scrivi la marca',
      wz_model: 'Modello (facoltativo)',
      wz_model_ph: 'Es. Pavilion 15',
      wz_pin_lbl: '🔑 PIN / PASSWORD DI SBLOCCO (Cruciale per i test):',
      wz_pin_ph: 'PIN numerico / Password / Segno grafico...',
      wz_no_pin: 'Senza PIN',
      wz_win_pwd: 'Password Windows',
      wz_pattern_l: 'Segno grafico a L',
      wz_acc_lbl: 'Accessori Consegnati:',
      wz_acc_ph: 'Es. Alimentatore originale, cavo, borsa...',
      wz_sec3: '3. Difetto, Dati da Salvare & Preventivo',
      wz_defect_lbl: 'Difetto / Anomalia Riscontrata * (Click rapido sui guasti più frequenti):',
      wz_defect_ph: 'Descrivi il guasto segnalato dal cliente...',
      wz_backup_lbl: '💾 DATI DA SALVARE / BACKUP RICHIESTO:',
      wz_backup_ph: 'Specificare cosa salvare (es. Foto, Posta, Desktop) oppure Nessun dato...',
      wz_quote: 'Preventivo indicativo (€)',
      wz_advance: 'Acconto Versato (€)',
      wz_serial: 'Numero di serie',
      wz_submit: 'Salva e apri ricevuta',

      ed_title: '⚙️ Gestione Scheda',
      ed_title_item: '⚙️ Scheda #{num}/{year} - {name}',
      ed_state: 'Stato Avanzamento *',
      ed_tracking: 'Codice Tracciamento Cliente',
      ed_customer: 'Cliente',
      ed_cust_type: 'Tipo Cliente',
      ed_mobile: 'Cellulare',
      ed_email: 'Email',
      ed_category: 'Tipo di apparato',
      ed_brand: 'Marca',
      ed_model: 'Modello (facoltativo)',
      ed_pin: 'PIN / Password',
      ed_backup: 'Dati da Salvare / Backup',
      ed_defect: 'Difetto Iniziale',
      ed_resolution: 'Intervento Tecnico Eseguito / Note',
      ed_resolution_ph: 'Componenti sostituiti, test eseguiti...',
      ed_total: 'Totale prima dell’acconto (€)',
      ed_advance: 'Acconto Versato (€)',
      ed_due_lbl: 'Saldo da Incassare al Ritiro:',
      ed_phone: 'Telefono fisso',
      ed_serial: 'Numero di serie',
      ed_accessories: 'Accessori consegnati',
      ed_quote: 'Preventivo (€)',
      ed_return_notes: 'Note di riconsegna',

      printed_defect_hint: 'Il difetto appare sulla ricevuta cliente. Usa i campi dedicati per PIN, password e importi.',
      rcp_title: 'Scheda laboratorio e ricevuta cliente',
      rcp_print_btn: 'Stampa su A4',
      hist_title: '📜 Storico Apparati Cliente',
      hist_title_for: '📜 Storico Apparati di {name}',
      hist_empty: 'Nessun apparato registrato nello storico per questo cliente.',
      hist_total: 'Totale apparati portati in assistenza:',
      hist_use_device: 'Usa questo apparato',
      hist_none: 'Nessuna riparazione precedente registrata.',
      flt_pickup_pending: 'Pronti da avvisare',
      flt_pickup_overdue: 'Non ritirati dal 90° giorno',
      pickup_save: 'Salva e apri WhatsApp',
      pickup_notify: 'Avvisa via WhatsApp',
      pickup_later: 'Più tardi',
      wa_title: 'Messaggio WhatsApp',
      wa_to: 'Numero WhatsApp',
      wa_phone_help: 'Usa il prefisso internazionale per i numeri esteri. Il numero inserito qui vale solo per questo messaggio.',
      wa_msg: 'Messaggio',
      wa_open: 'Apri WhatsApp',
      wa_confirm: 'Confermo l’invio',
      wa_invalid_phone: 'Numero cellulare non valido.',
      shop_title: '⚙️ Dati Intestazione Laboratorio',
      shop_name: 'Nome / Ragione Sociale Negozio',
      shop_tag: 'Sottotitolo / Attività',
      shop_addr: 'Indirizzo Completo',
      shop_vat: 'Partita IVA / Codice Fiscale',
      shop_phone: 'Telefono / WhatsApp Assistenza',
      shop_sms: 'Template Notifica WhatsApp ([NOME], [ID_RPR_NO], [MODEL], [DUE], [SHOP])',
      shop_email: 'Email laboratorio',
      shop_save: 'Salva Dati',
      shop_saved: 'Dati del laboratorio salvati con successo!',

      err_missing_cust: 'Attenzione: Inserisci nominativo e cellulare per identificare e ricontattare il cliente.',
      err_missing_dev: 'Descrivi il difetto segnalato dal cliente.',
      err_create_repair: 'Errore: Impossibile creare la scheda',
      err_server: 'Errore di connessione al server.',
      confirm_delete_repair: 'Eliminare definitivamente questa scheda di riparazione?',
      no_contact: 'Senza recapito',
      backup_flag: '⚠️ Backup',
      pin_present: '🔑 PIN',
      advance_paid: 'Acconto €{amt}',
      existing_cust_banner: '✓ Cliente Già Registrato: {name} ({city}) [{type}] - {count} riparazioni precedenti',
      type_privato: 'Privato',
      type_azienda: 'Azienda / P.IVA',

      // Views & headers

      // Auth & Setup
      auth_boot: 'Apertura area tecnici…',
      auth_username: 'Nome utente',
      auth_password: 'Password',
      auth_2fa_label: 'Codice di verifica',
      auth_2fa_help: 'Usa il codice a 6 cifre dell’app o un codice di recupero.',
      auth_submit: 'Accedi',
      auth_verify_submit: 'Verifica e accedi',
      auth_back_login: 'Torna all’accesso',
      auth_portal_link: 'Portale clienti',
      auth_remember_me: 'Salva le credenziali e accedi all’avvio',
      auth_keep_session: 'Resta connesso su questo dispositivo',
      setup_business: '1. Il negozio',
      setup_business_name: 'Nome o ragione sociale',
      setup_optional: 'Recapiti e dati per le ricevute (facoltativi)',
      setup_tagline: 'Sottotitolo',
      setup_phone: 'Telefono o WhatsApp',
      setup_email: 'Email del negozio',
      setup_vat: 'Partita IVA o codice fiscale',
      setup_address: 'Indirizzo sulle ricevute',
      setup_owner: '2. Account amministratore',
      setup_generate: 'Genera password',
      setup_limit: 'Almeno 10 caratteri, massimo 72 byte',
      setup_partial: 'Account creato. I dati del negozio non sono stati salvati. Verificali in Opzioni → Generale.',
      setup_title: 'Configura SmartAssist',
      setup_p: 'Puoi aggiungere altri tecnici in Opzioni.',
      setup_user: 'Nome utente amministratore',
      setup_pw: 'Password (almeno 10 caratteri, massimo 72 byte)',
      setup_pw2: 'Conferma password',
      setup_submit: 'Crea account',
      setup_pw_mismatch: 'Le due password non coincidono.',
      trk_rate_limited: 'Troppi tentativi. Attendi qualche minuto prima di riprovare.',
      trk_code_label: 'Codice della ricevuta',
      trk_clear: 'Nascondi dati ed esci',
      err_session_expired: 'La sessione è scaduta. Accedi nuovamente.',
      err_same_origin: 'Sono consentite solo richieste allo stesso server.',
      err_prev_session: 'Risposta relativa a una sessione precedente.',
      err_conn_lost: 'Connessione interrotta. L’esito dell’operazione non è confermato: verifica i dati prima di riprovare.',
      err_invalid_login_resp: 'Risposta di accesso non valida.',

      // Core labels
      core_invalid_id: 'Inserisci un ID birdesk valido, senza password o indirizzi web.',
      core_local_id: 'Inserisci solo le 6–16 cifre dell’ID mostrato in Birdesk Lite.',
      sess_requested: 'In apertura',
      sess_active: 'Collegata',
      sess_closed: 'Terminata',
      sess_stopped: 'Terminata',
      sess_expired: 'Scaduta',
      sess_rejected: 'Rifiutata',
      ver_native: 'Verificato dal dispositivo',
      ver_pending: 'In attesa',
      ver_unverified: 'Da verificare',
      ver_manual: 'Registrazione manuale',
      bill_draft: 'Da verificare',
      bill_confirmed: 'Confermato',
      bill_exported: 'Esportato',
      bill_pending: 'Da verificare',
      barcode_aria: 'Codice {code}',

      // Customers modal
      cm_title: 'Anagrafica cliente',
      cm_title_edit: 'Modifica cliente · {id}',
      cm_title_new: 'Nuova anagrafica cliente',
      cm_type: 'Tipo cliente',
      cm_name: 'Nominativo / Ragione sociale',
      cm_mobile: 'Cellulare',
      cm_phone: 'Telefono fisso',
      cm_email: 'Email',
      cm_city: 'Città',
      cm_address: 'Indirizzo',
      cm_cf: 'Codice fiscale',
      cm_vat: 'Partita IVA',
      cm_notes: 'Note per il laboratorio e l’assistenza',
      cm_danea: 'Collega un codice cliente Danea esistente (facoltativo)',
      cm_danea_ph: 'Inserisci solo il codice verificato in Easyfatt',
      cm_danea_help: 'L’ID SmartAssist resta invariato. Un campo vuoto lascia invariato il collegamento Danea esistente.',
      cm_save: 'Salva anagrafica',
      cm_saved: 'Anagrafica salvata.',
      cm_danea_ok: ' Collegamento Danea aggiornato.',
      cm_danea_err: ' Collegamento Danea non salvato: verifica il codice e riprova.',

      // Inbox / Tickets
      tk_heading: 'Richieste dal portale clienti',
      tk_sub: 'Il punto di partenza per le nuove assistenze.',
      tk_f_open: 'Aperte',
      tk_f_all: 'Tutte',
      tk_f_closed: 'Risolte e chiuse',
      tk_col_req: 'Richiesta',
      tk_col_cust: 'Cliente / Contatto',
      tk_col_recv: 'Ricevuta',
      tk_col_prio: 'Priorità',
      tk_col_state: 'Stato',
      tk_loading: 'Caricamento richieste…',
      tk_empty: 'Nessuna richiesta per questo filtro.',
      tk_open_btn: 'Apri richiesta →',
      tk_modal_title: 'Richiesta cliente',
      tk_state_lbl: 'Stato della richiesta',
      tk_state_save: 'Aggiorna stato',
      tk_reply_lbl: 'Aggiungi un aggiornamento',
      tk_reply_ph: 'Descrivi l’attività o il prossimo passaggio…',
      tk_internal: 'Nota interna · visibile solo ai tecnici',
      tk_hint_internal: 'Le note interne restano riservate ai tecnici Bisped.',
      tk_hint_public: 'Questo aggiornamento sarà visibile al cliente nel portale della richiesta.',
      tk_btn_internal: 'Salva aggiornamento',
      tk_btn_public: 'Pubblica risposta al cliente',
      tk_state_updated: 'Stato della richiesta aggiornato.',
      tk_saved_internal: 'Nota interna salvata.',
      tk_saved_public: 'Risposta pubblicata nel portale del cliente.',
      tk_note_int_tag: 'Nota interna',
      tk_note_pub_tag: 'Visibile al cliente',
      tk_st_new: 'Nuova',
      tk_st_in_progress: 'In lavorazione',
      tk_st_waiting_customer: 'In attesa del cliente',
      tk_st_resolved: 'Risolta',
      tk_st_closed: 'Chiusa',
      tk_pr_low: 'Bassa',
      tk_pr_normal: 'Normale',
      tk_pr_high: 'Alta',
      tk_pr_urgent: 'Urgente',

      // Options & Security Panel
      opt_pref_title: 'Preferenze',
      opt_lang_lbl: 'Lingua interfaccia / Language',
      opt_theme_lbl: 'Tema grafico',
      opt_pagesize_lbl: 'Interventi per pagina (predefinito)',
      opt_saved: 'Preferenze salvate.',
      opt_srv_title: 'Opzioni Sicurezza & Relay VPS',
      opt_srv_desc: 'Controlla l’obbligo del secondo fattore (2FA) e gli endpoint opzionali del VPS Relay P2P.',
      opt_require_mfa: 'Richiedi 2FA TOTP obbligatoria al login operatori',
      opt_vps_relay: 'Server VPS Relay P2P (opzionale)',
      opt_vps_key: 'Chiave pubblica VPS Relay (opzionale)',
      opt_srv_save: 'Salva opzioni server',
      opt_srv_saved: 'Opzioni di sicurezza e relay salvate in store.env.',

      // Admin
      adm_users_title: 'Tecnici e accessi',
      adm_users_sub: 'Un account per il gestionale e il client tecnico.',
      adm_new_user: '＋ Nuovo tecnico',
      adm_col_tech: 'Tecnico',
      adm_col_role: 'Ruolo',
      adm_col_status: 'Stato',
      adm_role_admin: 'Amministratore',
      adm_role_tech: 'Tecnico',
      adm_active: 'Attivo',
      adm_disabled: 'Disattivato',
      adm_edit_user: 'Modifica account',
      adm_users_note: 'Gli account disattivati perdono l’accesso. L’amministratore non può rimuovere il proprio accesso amministrativo.',
      adm_modal_new: 'Nuovo account tecnico',
      adm_modal_edit: 'Modifica account tecnico',
      adm_pw_init: 'Password iniziale (almeno 10 caratteri)',
      adm_acc_status: 'Stato account',
      adm_role_help: 'I tecnici Bisped accedono alle anagrafiche e ai propri interventi. Gli amministratori gestiscono gli account e la fatturazione.',
      adm_save_user: 'Salva account',
      adm_user_saved: 'Account tecnico salvato.',

      // Public Track Page
      trk_head: 'Portale Tracciamento Riparazioni',
      trk_title: 'Verifica lo Stato del Tuo Dispositivo',
      trk_lead: 'Inserisci il codice completo che trovi sotto il codice a barre della ricevuta.',
      trk_ph: 'Codice di tracciamento',
      trk_btn: 'Verifica',
      trk_phone_lbl: 'Cellulare registrato (solo per le vecchie ricevute)',
      trk_phone_ph: 'Il numero comunicato al laboratorio',
      trk_phone_help: 'Se il codice da solo non funziona, aggiungi il cellulare indicato alla consegna del dispositivo.',
      trk_ticket_lbl: 'Scheda Riparazione N°',
      trk_device_lbl: 'Dispositivo',
      trk_s1: 'Preso in Carico',
      trk_s2: 'Diagnosi',
      trk_s3: 'In Lavoro',
      trk_s4: 'Pronto Ritiro',
      trk_s5: 'Riconsegnato',
      trk_due_lbl: 'Saldo Residuo da Pagare al Ritiro',
      trk_adv_lbl: 'Acconto già versato: € {amt}',
      trk_inserted_on: 'Inserita il {date}',
      trk_invalid: 'Codice o recapito non valido. Controlla la ricevuta e il cellulare registrato.',
      trk_d100: 'Il dispositivo è stato preso in carico ed è in coda per la diagnosi tecnica iniziale.',
      trk_d200: 'Diagnosi completata. Il laboratorio è in attesa di conferma del preventivo da parte del cliente.',
      trk_d400: 'Lavorazione in corso / Attesa componenti di ricambio originali.',
      trk_d600: 'Ottime notizie! La riparazione è completata con successo ed il dispositivo è pronto per il ritiro in sede.',
      trk_d700: 'Riparazione completata e dispositivo riconsegnato al cliente.',
      trk_d900: 'La riparazione è stata annullata. Per informazioni contatta il laboratorio.',
    },

    en: {
      page_title: 'birdesk · bisped Technician Workspace',
      track_page_title: 'Repair Tracking - birdesk · bisped',
      skip_to_content: 'Skip to content',
      brand_area: 'TECHNICIAN WORKSPACE',
      lang_toggle_label: 'IT',
      lang_toggle_title: 'Switch to Italian (Italiano)',
      lang_it: 'Italiano',
      lang_en: 'English',
      theme_dark_label: 'Dark',
      theme_light_label: 'Light',
      theme_to_light: 'Switch to light theme',
      theme_to_dark: 'Switch to dark theme',

      nav_repairs: 'Interventions',
      nav_customers: 'Customers',
      nav_tickets: 'Requests',
      nav_reports: 'Workshop reports',
      nav_remote: 'Remote support',
      nav_options: 'Options',
      nav_label: 'Workspace navigation',
      nav_account_menu: 'Account menu',
      nav_account_security: 'Account and security',
      nav_account_logout: 'Sign out',
      nav_logout_hint: 'Turns off automatic sign-in on this PC.',
      nav_logout: 'Sign out',
      connecting_store: 'Connecting to store…',
      shop_tagline_default: 'Workshop',
      btn_refresh: '↻ Refresh',
      btn_refresh_title: 'Refresh data',
      btn_new_intake: '＋ Device check-in',

      kpi_open: 'Open / In Progress',
      kpi_waiting: 'Waiting for Parts',
      kpi_ready: 'Ready for Pickup',
      kpi_revenue: 'Current Month Revenue',
      repair_alerts: 'Alerts',
      repair_filter_reset: '↺ Reset filters',
      repair_no_alerts: 'No alerts',
      repair_alert_clear: 'Clear filter',
      alert_pending: 'To notify',
      alert_pending_hint: 'Ready for pickup',
      alert_reminder: 'Reminders',
      alert_reminder_hint: 'From day 90',
      alert_review: 'To review',
      alert_review_hint: 'From day 120',
      alert_start: 'To start',
      alert_work: 'In progress',
      alert_work_hint: '3+ days',
      alert_quote: 'Estimates',
      alert_quote_hint: '7+ days',
      alert_parts: 'Parts',
      alert_parts_hint: '15+ days',
      ed_parts_hint: 'Check the parts. Resume work or, if finished, select “Ready for Pickup”.',

      flt_name: 'Customer name',
      flt_name_ph: 'Name or company…',
      flt_phone: 'Phone number',
      flt_phone_ph: 'Mobile or landline…',
      flt_search: 'Quick search',
      flt_search_ph: 'Ticket, model…',
      flt_search_hint: 'Search by ticket number, device, brand, issue, serial or tracking code',
      flt_category: 'Category',
      flt_all_categories: 'All categories',
      cat_all_pc: 'All computers',
      cat_desktop: 'Desktop PC',
      cat_notebook: 'Laptop',
      cat_other: 'Other',
      flt_state: 'Status',
      flt_all_states: 'All statuses',
      flt_active_states: 'Active only (excl. closed)',
      flt_from: 'From',
      flt_to: 'To',
      btn_reset: '↺ Reset',

      st_100: 'Open / Checked In',
      st_200: 'Awaiting Estimate',
      st_300: 'In progress at the workshop',
      st_400: 'Waiting for Parts',
      st_500: 'Returned from Lab',
      st_600: 'Ready for Pickup',
      st_700: 'Closed / Delivered',
      st_900: 'Cancelled',

      loading_repairs: 'Loading interventions…',
      loading_repairs_rows: 'Loading tickets...',
      loading_customers: 'Loading customers...',
      show_label: 'Show',
      page_size_25: '25 per page',
      page_size_50: '50 per page',
      page_size_100: '100 per page',
      btn_prev: '← Previous',
      btn_next: 'Next →',
      page_single: 'Page 1',
      page_of: 'Page {page} of {total}',
      no_repairs_found: 'No interventions found',
      no_repairs_table: 'No repair tickets found.',
      repairs_shown: 'Showing {from}–{to} of {total} interventions',

      th_ticket: 'Ticket #',
      th_date: 'Date',
      th_customer_contact: 'Customer & Contact',
      th_device: 'Device',
      th_defect_backup: 'Issue & Backup Notes',
      th_pin: 'PIN / Password',
      th_balance: 'Balance',
      th_state: 'Status',
      th_actions: 'Actions',

      cust_search_label: 'Search customers',
      cust_search_ph: 'Name, ID, phone, email, city, tax code or VAT number',
      cust_filters: 'Advanced filters',
      cust_all: 'All',
      cust_phone: 'Mobile or landline',
      cust_repairs: 'Repair history',
      cust_has_repairs: 'With repairs',
      cust_no_repairs: 'Without repairs',
      cust_remote: 'Birdesk ID',
      cust_has_remote: 'With a linked ID',
      cust_no_remote: 'Without a linked ID',
      cust_group: 'Review group',
      cust_group_ph: 'D001 or * for all groups',
      cust_group_badge: 'Review · {group}',
      cust_group_error: 'Enter a code such as D001 or * for all review groups.',
      cust_phone_error: 'Enter the digits of a mobile or landline number.',
      cust_sort: 'Sort by',
      cust_sort_default: 'Relevance and name',
      cust_sort_name: 'Name A–Z',
      cust_sort_recent: 'Most recent',
      cust_sort_repairs: 'Most repairs',
      cust_size: 'Customers per page',
      cust_page: 'Page',
      cust_pages: 'of {pages}',
      cust_go: 'Go',
      cust_shown: '{from}–{to} of {total} customers',
      cust_one: '1 customer',
      cust_visible: '{count} customers on this page',
      cust_load_error: 'Customers could not be loaded. Select Refresh to try again.',
      th_cust_code: 'Cust. ID',
      th_cust_name: 'Name / Company',
      th_cust_mobile: 'Phone numbers',
      th_cust_city: 'City',
      th_cust_devices: 'Repairs',
      cust_found_count: '{count} customers found',
      no_customers_found: 'No customers found.',
      cust_fixed: 'Landline:',
      cust_devices_count: '{count} devices',
      btn_new_customer: '＋ New customer',
      btn_edit: 'Edit',
      btn_hours: 'Support hours',
      btn_history: 'Device history',
      badge_biz: 'BUSINESS',
      badge_priv: 'PRIVATE',
      badge_biz_short: 'BUSINESS',

      pin_show: 'Show',
      pin_hide: 'Hide',
      btn_cancel: 'Cancel',
      btn_close: 'Close',
      btn_save_changes: 'Save Changes',
      btn_delete: '🗑️ Delete',
      btn_print: '📄 Print',
      btn_receipt: '📄 Receipt',

      wz_title: '⚡ Device Intake Check-In',
      wz_sec1: '1. Customer / Contact Details (Required)',
      wz_privato: '👤 Private (Retail)',
      wz_azienda: '🏢 Business (Company / VAT)',
      wz_name_priv: 'Customer Name / Full Name * (Type to search)',
      wz_name_biz: 'Company Name * (Type to search)',
      wz_name_ph: 'Start typing last name or company...',
      wz_mobile: 'Mobile for WhatsApp / Notifications *',
      wz_mobile_ph: 'e.g. +39 333 1234567',
      wz_email: 'Customer Email (for receipts & updates)',
      wz_city: 'City',
      wz_phone: 'Landline / Secondary Phone',
      wz_optional: 'Optional',
      wz_vat: 'VAT / Tax ID',
      wz_vat_ph: 'Company VAT ID...',
      wz_btn_history: '📜 Show Device History',
      wz_history_heading: 'Previously Serviced Devices for this Customer:',
      wz_sec2: '2. Device & Unlock Credentials',
      wz_macrocat: 'Device type *',
      brand_suggestions: 'Show brands',
      wz_brand_sel: 'Brand',
      wz_brand_ph: 'Choose or type a brand',
      wz_model: 'Model (optional)',
      wz_model_ph: 'e.g. Pavilion 15',
      wz_pin_lbl: '🔑 UNLOCK PIN / PASSWORD (Needed for diagnostics):',
      wz_pin_ph: 'Numeric PIN / Password / Pattern...',
      wz_no_pin: 'No PIN',
      wz_win_pwd: 'Windows Password',
      wz_pattern_l: 'L-shaped pattern',
      wz_acc_lbl: 'Included Accessories:',
      wz_acc_ph: 'e.g. Original charger, cable, bag...',
      wz_sec3: '3. Issue Description, Backup & Estimate',
      wz_defect_lbl: 'Reported Issue / Fault * (Quick-pick common faults):',
      wz_defect_ph: 'Describe the fault reported by the customer...',
      wz_backup_lbl: '💾 DATA TO BACK UP / REQUESTED BACKUP:',
      wz_backup_ph: 'Specify what to back up (e.g. Photos, Mail, Desktop) or No data...',
      wz_quote: 'Estimated Quote (€)',
      wz_advance: 'Deposit Paid (€)',
      wz_serial: 'Serial Number',
      wz_submit: 'Save and preview receipt',

      ed_title: '⚙️ Manage Ticket',
      ed_title_item: '⚙️ Ticket #{num}/{year} - {name}',
      ed_state: 'Workflow Status *',
      ed_tracking: 'Customer Tracking Code',
      ed_customer: 'Customer',
      ed_cust_type: 'Customer Type',
      ed_mobile: 'Mobile',
      ed_email: 'Email',
      ed_category: 'Device type',
      ed_brand: 'Brand',
      ed_model: 'Model (optional)',
      ed_pin: 'PIN / Password',
      ed_backup: 'Backup Notes / Data',
      ed_defect: 'Reported Fault',
      ed_resolution: 'Work Performed / Tech Notes',
      ed_resolution_ph: 'Replaced parts, tests run...',
      ed_total: 'Total before deposit (€)',
      ed_advance: 'Deposit Paid (€)',
      ed_due_lbl: 'Balance Due on Pickup:',
      ed_phone: 'Landline',
      ed_serial: 'Serial Number',
      ed_accessories: 'Accessories',
      ed_quote: 'Estimate (€)',
      ed_return_notes: 'Return / Pickup Notes',

      printed_defect_hint: 'The fault description appears on the customer receipt. Use the separate fields for PINs, passwords and prices.',
      rcp_title: 'Workshop sheet and customer receipt',
      rcp_print_btn: 'Print on A4',
      hist_title: '📜 Customer Device History',
      hist_title_for: '📜 Device History for {name}',
      hist_empty: 'No devices recorded in history for this customer.',
      hist_total: 'Total devices checked in:',
      hist_use_device: 'Use this device',
      hist_none: 'No previous repairs found.',
      flt_pickup_pending: 'Ready, waiting for notice',
      flt_pickup_overdue: 'Uncollected from day 90',
      pickup_save: 'Save and open WhatsApp',
      pickup_notify: 'Notify via WhatsApp',
      pickup_later: 'Later',
      wa_title: 'WhatsApp message',
      wa_to: 'WhatsApp number',
      wa_phone_help: 'Include the country code for numbers outside Italy. Changes apply only to this message.',
      wa_msg: 'Message',
      wa_open: 'Open WhatsApp',
      wa_confirm: 'I sent the message',
      wa_invalid_phone: 'Invalid mobile number.',
      shop_title: '⚙️ Shop Header Settings',
      shop_name: 'Shop / Company Name',
      shop_tag: 'Tagline / Subtitle',
      shop_addr: 'Full Street Address',
      shop_vat: 'VAT / Tax Number',
      shop_phone: 'Support Phone / WhatsApp',
      shop_sms: 'WhatsApp Template ([NOME], [ID_RPR_NO], [MODEL], [DUE], [SHOP])',
      shop_email: 'Shop Email',
      shop_save: 'Save Shop Info',
      shop_saved: 'Shop settings saved successfully!',

      err_missing_cust: 'Please enter customer name and mobile phone to identify and contact the customer.',
      err_missing_dev: 'Describe the reported fault.',
      err_create_repair: 'Error: Could not create ticket',
      err_server: 'Server connection error.',
      confirm_delete_repair: 'Permanently delete this repair ticket?',
      no_contact: 'No phone on file',
      backup_flag: '⚠️ Backup',
      pin_present: '🔑 PIN',
      advance_paid: 'Deposit €{amt}',
      existing_cust_banner: '✓ Existing Customer: {name} ({city}) [{type}] - {count} previous repairs',
      type_privato: 'Private',
      type_azienda: 'Business',


      auth_boot: 'Opening technician workspace…',
      auth_username: 'Username',
      auth_password: 'Password',
      auth_2fa_label: 'Verification code',
      auth_2fa_help: 'Enter the 6-digit code from your authenticator app or a recovery code.',
      auth_submit: 'Sign in',
      auth_verify_submit: 'Verify & sign in',
      auth_back_login: 'Back to sign-in',
      auth_portal_link: 'Customer portal',
      auth_remember_me: 'Save credentials and sign in at startup',
      auth_keep_session: 'Stay signed in on this device',
      setup_business: '1. Your shop',
      setup_business_name: 'Shop or company name',
      setup_optional: 'Contact and receipt details (optional)',
      setup_tagline: 'Tagline',
      setup_phone: 'Phone or WhatsApp',
      setup_email: 'Shop email',
      setup_vat: 'VAT or tax ID',
      setup_address: 'Address on receipts',
      setup_owner: '2. Administrator account',
      setup_generate: 'Generate password',
      setup_limit: 'At least 10 characters, up to 72 bytes',
      setup_partial: 'Account created. Shop details were not saved. Check Options → General.',
      setup_title: 'Set up SmartAssist',
      setup_p: 'You can add other technicians in Options.',
      setup_user: 'Administrator username',
      setup_pw: 'Password (at least 10 characters, maximum 72 bytes)',
      setup_pw2: 'Confirm password',
      setup_submit: 'Create account',
      setup_pw_mismatch: 'Passwords do not match.',
      trk_rate_limited: 'Too many attempts. Wait a few minutes before trying again.',
      trk_code_label: 'Receipt tracking code',
      trk_clear: 'Hide details and leave',
      err_session_expired: 'Your session has expired. Please sign in again.',
      err_same_origin: 'Only same-origin server requests are allowed.',
      err_prev_session: 'Response belonged to a previous session.',
      err_conn_lost: 'Connection lost. The operation outcome is unconfirmed: check the records before trying again.',
      err_invalid_login_resp: 'Invalid sign-in server response.',

      core_invalid_id: 'Enter a valid birdesk ID without passwords or URLs.',
      core_local_id: 'Enter only the 6–16 digits of the ID shown in Birdesk Lite.',
      sess_requested: 'Opening',
      sess_active: 'Connected',
      sess_closed: 'Ended',
      sess_stopped: 'Ended',
      sess_expired: 'Expired',
      sess_rejected: 'Rejected',
      ver_native: 'Verified by device',
      ver_pending: 'Pending',
      ver_unverified: 'Unverified',
      ver_manual: 'Manual entry',
      bill_draft: 'Unverified',
      bill_confirmed: 'Confirmed',
      bill_exported: 'Exported',
      bill_pending: 'Pending',
      barcode_aria: 'Code {code}',

      cm_title: 'Customer record',
      cm_title_edit: 'Edit customer · {id}',
      cm_title_new: 'New customer record',
      cm_type: 'Customer type',
      cm_name: 'Full name / Company',
      cm_mobile: 'Mobile',
      cm_phone: 'Landline',
      cm_email: 'Email',
      cm_city: 'City',
      cm_address: 'Street address',
      cm_cf: 'Tax code',
      cm_vat: 'VAT number',
      cm_notes: 'Lab & support notes',
      cm_danea: 'Link existing Danea Easyfatt customer code (optional)',
      cm_danea_ph: 'Enter verified Easyfatt customer code only',
      cm_danea_help: 'SmartAssist customer ID remains unchanged. Leave empty to keep existing link.',
      cm_save: 'Save customer',
      cm_saved: 'Customer record saved.',
      cm_danea_ok: ' Danea link updated.',
      cm_danea_err: ' Danea link failed: verify code and retry.',

      tk_heading: 'Customer Portal Requests',
      tk_sub: 'Starting point for incoming support requests.',
      tk_f_open: 'Open',
      tk_f_all: 'All',
      tk_f_closed: 'Resolved & closed',
      tk_col_req: 'Request',
      tk_col_cust: 'Customer / Contact',
      tk_col_recv: 'Received',
      tk_col_prio: 'Priority',
      tk_col_state: 'Status',
      tk_loading: 'Loading requests…',
      tk_empty: 'No requests matching this filter.',
      tk_open_btn: 'Open request →',
      tk_modal_title: 'Customer request',
      tk_state_lbl: 'Request status',
      tk_state_save: 'Update status',
      tk_reply_lbl: 'Add an update',
      tk_reply_ph: 'Describe work done or next step…',
      tk_internal: 'Internal note · technicians only',
      tk_hint_internal: 'Internal notes stay hidden from the customer.',
      tk_hint_public: 'This update will be visible on the customer tracking portal.',
      tk_btn_internal: 'Save note',
      tk_btn_public: 'Publish reply to customer',
      tk_state_updated: 'Request status updated.',
      tk_saved_internal: 'Internal note saved.',
      tk_saved_public: 'Reply published to customer portal.',
      tk_note_int_tag: 'Internal note',
      tk_note_pub_tag: 'Visible to customer',
      tk_st_new: 'New',
      tk_st_in_progress: 'In progress',
      tk_st_waiting_customer: 'Waiting for customer',
      tk_st_resolved: 'Resolved',
      tk_st_closed: 'Closed',
      tk_pr_low: 'Low',
      tk_pr_normal: 'Normal',
      tk_pr_high: 'High',
      tk_pr_urgent: 'Urgent',

      opt_pref_title: 'Preferences',
      opt_lang_lbl: 'Interface Language / Lingua',
      opt_theme_lbl: 'Color theme',
      opt_pagesize_lbl: 'Interventions per page (default)',
      opt_saved: 'Preferences saved.',
      opt_srv_title: 'Security & VPS Relay Options',
      opt_srv_desc: 'Control mandatory operator 2FA policy and optional P2P VPS Relay endpoint metadata.',
      opt_require_mfa: 'Require TOTP 2FA on operator sign-in',
      opt_vps_relay: 'VPS P2P Relay server (optional)',
      opt_vps_key: 'VPS Relay public key (optional)',
      opt_srv_save: 'Save server options',
      opt_srv_saved: 'Store security & relay options saved to store.env.',

      adm_users_title: 'Technicians & Access',
      adm_users_sub: 'One local account across SmartAssist and the Technician desktop app.',
      adm_new_user: '＋ New technician',
      adm_col_tech: 'Technician',
      adm_col_role: 'Role',
      adm_col_status: 'Status',
      adm_role_admin: 'Administrator',
      adm_role_tech: 'Technician',
      adm_active: 'Active',
      adm_disabled: 'Disabled',
      adm_edit_user: 'Edit account',
      adm_users_note: 'Disabled accounts lose access immediately. Administrators cannot demote themselves.',
      adm_modal_new: 'New technician account',
      adm_modal_edit: 'Edit technician account',
      adm_pw_init: 'Initial password (min 10 characters)',
      adm_acc_status: 'Account status',
      adm_role_help: 'Technicians manage customers and repair tickets. Administrators also manage accounts, mode, archive and billing.',
      adm_save_user: 'Save account',
      adm_user_saved: 'Technician account saved.',

      trk_head: 'Repair Status Portal',
      trk_title: 'Check Your Device Status',
      trk_lead: 'Enter the full code printed below the barcode on your receipt.',
      trk_ph: 'Tracking code',
      trk_btn: 'Check status',
      trk_phone_lbl: 'Registered mobile number (older receipts only)',
      trk_phone_ph: 'Phone number given at drop-off',
      trk_phone_help: 'If the code alone does not work, add the mobile number you gave us when you dropped off your device.',
      trk_ticket_lbl: 'Repair Ticket #',
      trk_device_lbl: 'Device',
      trk_s1: 'Checked In',
      trk_s2: 'Diagnostics',
      trk_s3: 'In Service',
      trk_s4: 'Ready for Pickup',
      trk_s5: 'Delivered',
      trk_due_lbl: 'Remaining Balance Due at Pickup',
      trk_adv_lbl: 'Deposit already paid: € {amt}',
      trk_inserted_on: 'Checked in on {date}',
      trk_invalid: 'Invalid code or mobile number. Verify your receipt and phone.',
      trk_d100: 'Your device has been checked in and is queued for initial diagnostics.',
      trk_d200: 'Diagnostics complete. Waiting for customer approval of the repair estimate.',
      trk_d400: 'Repair in progress / awaiting replacement parts.',
      trk_d600: 'Great news! Repair is complete and your device is ready for pickup.',
      trk_d700: 'Repair completed and device returned to customer.',
      trk_d900: 'This repair has been cancelled. Please contact the service desk for details.',
    },
  };

  const STATE_KEY_BY_ID = {
    100: 'st_100',
    200: 'st_200',
    300: 'st_300',
    400: 'st_400',
    500: 'st_500',
    600: 'st_600',
    700: 'st_700',
    900: 'st_900',
  };

  function normalizeLang(value) {
    return String(value || '').trim().toLowerCase().startsWith('en') ? 'en' : 'it';
  }

  function resolveLang() {
    try {
      const param = new URLSearchParams(root.location?.search || '').get('lang');
      if (param === 'it' || param === 'en') return param;
    } catch { /* ignore */ }
    try {
      const saved = root.localStorage?.getItem(STORAGE_LANG);
      if (saved === 'it' || saved === 'en') return saved;
    } catch { /* ignore */ }
    return normalizeLang(typeof navigator !== 'undefined' ? navigator.language : 'it');
  }

  let current = resolveLang();

  function t(key, vars) {
    const dict = STRINGS[current] || STRINGS.it;
    let out = dict[key] !== undefined ? dict[key] : (STRINGS.it[key] !== undefined ? STRINGS.it[key] : key);
    if (vars && typeof out === 'string') {
      for (const [k, v] of Object.entries(vars)) {
        out = out.replaceAll('{' + k + '}', String(v ?? ''));
      }
    }
    return out;
  }

  function stateName(stateIdOrName, fallbackName) {
    const num = Number(stateIdOrName);
    const key = STATE_KEY_BY_ID[num];
    if (key) return t(key);
    const raw = String(fallbackName || stateIdOrName || '');
    const upper = raw.toUpperCase();
    if (current === 'en') {
      if (upper.includes('APERTA') || upper.includes('CARICO')) return t('st_100');
      if (upper.includes('PREVENTIVO')) return t('st_200');
      if (upper.includes('INVIATA')) return t('st_300');
      if (upper.includes('RICAMBI')) return t('st_400');
      if (upper.includes('RIENTRATA')) return t('st_500');
      if (upper.includes('PRONTA') || upper.includes('RITIRO')) return t('st_600');
      if (upper.includes('CHIUSA') || upper.includes('RICONSEGNATA')) return t('st_700');
      if (upper.includes('ANNULLATA')) return t('st_900');
    }
    return raw;
  }

  function syncToggleButtons() {
    if (typeof document === 'undefined') return;
    document.querySelectorAll('[data-lang-toggle]').forEach((btn) => {
      const lbl = btn.querySelector('[data-lang-label]');
      const title = t('lang_toggle_title');
      btn.setAttribute('title', title);
      btn.setAttribute('aria-label', title);
      if (lbl) lbl.textContent = t('lang_toggle_label');
    });
  }

  function applyDom(container) {
    if (typeof document === 'undefined') return;
    const scope = container || document;
    if (document.documentElement) {
      document.documentElement.lang = current;
    }
    const isTrack = Boolean(document.getElementById('trackInput'));
    document.title = t(isTrack ? 'track_page_title' : 'page_title');

    scope.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key) el.textContent = t(key);
    });
    scope.querySelectorAll('[data-i18n-ph]').forEach((el) => {
      const key = el.getAttribute('data-i18n-ph');
      if (key) el.setAttribute('placeholder', t(key));
    });
    scope.querySelectorAll('[data-i18n-title]').forEach((el) => {
      const key = el.getAttribute('data-i18n-title');
      if (key) el.setAttribute('title', t(key));
    });
    scope.querySelectorAll('[data-i18n-aria]').forEach((el) => {
      const key = el.getAttribute('data-i18n-aria');
      if (key) el.setAttribute('aria-label', t(key));
    });
    const pageSizeSel = scope.querySelector ? scope.querySelector('#pageSizeSelect') : null;
    if (pageSizeSel && pageSizeSel.options) {
      for (const opt of pageSizeSel.options) {
        if (opt.value === '25' || opt.value === '50' || opt.value === '100') {
          opt.textContent = t('page_size_' + opt.value);
        }
      }
    }
    syncToggleButtons();
  }

  function set(lang, persist = true) {
    current = normalizeLang(lang);
    if (persist) {
      try {
        root.localStorage?.setItem(STORAGE_LANG, current);
      } catch { /* ignore */ }
    }
    applyDom();
    root.BirdeskTheme?.sync?.();
    root.BirdeskWorkspace?.refreshLanguage?.();
    if (typeof root.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      root.dispatchEvent(new CustomEvent('birdesk:langchange', { detail: { lang: current } }));
    }
    return current;
  }

  function getDefaultPageSize() {
    try {
      const v = parseInt(root.localStorage?.getItem(STORAGE_PAGE_SIZE) || '', 10);
      if ([25, 50, 100].includes(v)) return v;
    } catch { /* ignore */ }
    return 25;
  }

  function setDefaultPageSize(size) {
    const clean = [25, 50, 100].includes(Number(size)) ? Number(size) : 25;
    try {
      root.localStorage?.setItem(STORAGE_PAGE_SIZE, String(clean));
    } catch { /* ignore */ }
    return clean;
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('click', (ev) => {
      const btn = ev.target && ev.target.closest ? ev.target.closest('[data-lang-toggle]') : null;
      if (btn) set(current === 'it' ? 'en' : 'it', true);
    });
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => applyDom(), { once: true });
    } else {
      applyDom();
    }
  }

  if (typeof root.addEventListener === 'function') {
    root.addEventListener('storage', (ev) => {
      if (ev.key === STORAGE_LANG && (ev.newValue === 'it' || ev.newValue === 'en')) {
        set(ev.newValue, false);
      }
    });
  }

  return {
    get: () => current,
    locale: () => (current === 'en' ? 'en-GB' : 'it-IT'),
    set,
    toggle: () => set(current === 'it' ? 'en' : 'it', true),
    t,
    stateName,
    deviceCategory(value) {
      switch (value) {
        case 'PC fisso': return t('cat_desktop');
        case 'Notebook': return t('cat_notebook');
        case 'Altro': return t('cat_other');
        default: return value || t('trk_device_lbl');
      }
    },
    applyDom,
    syncButtons: syncToggleButtons,
    getDefaultPageSize,
    setDefaultPageSize,
    normalizeLang,
  };
});
