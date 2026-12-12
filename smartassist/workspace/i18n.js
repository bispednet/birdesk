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
      nav_reports: 'Report e ore',
      nav_remote: 'Teleassistenza',
      nav_options: 'Opzioni',
      nav_label: 'Area di lavoro',
      nav_logout: 'Esci',
      connecting_store: 'Connessione al gestionale…',
      shop_tagline_default: 'Assistenza, in un unico posto.',
      btn_refresh: '↻ Aggiorna',
      btn_refresh_title: 'Aggiorna dati',
      btn_new_intake: '＋ Ingresso apparato',

      kpi_open: 'In Lavorazione / Aperte',
      kpi_waiting: 'In Attesa Ricambi',
      kpi_ready: 'Pronte per Ritiro',
      kpi_revenue: 'Incasso Mese Corrente',

      flt_name: 'Nome cliente',
      flt_name_ph: 'Cognome, nome o azienda…',
      flt_phone: 'Numero di telefono',
      flt_phone_ph: 'Cellulare o fisso…',
      flt_search: 'Ricerca rapida',
      flt_search_ph: 'N° scheda, dispositivo, marca, difetto, seriale o tracking…',
      flt_category: 'Categoria',
      flt_all_categories: 'Tutte le categorie',
      cat_tablet: 'Tablet / Altro',
      flt_state: 'Stato',
      flt_all_states: 'Tutti gli Stati',
      flt_active_states: 'In lavorazione (escl. chiuse)',
      flt_from: 'Dal',
      flt_to: 'Al',
      btn_reset: '↺ Reset',

      st_100: 'Aperta / In Carico',
      st_200: 'Attesa Preventivo',
      st_300: 'Inviata a Lab',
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

      cust_search_ph: 'Cerca cliente per nominativo, cellulare, città...',
      th_cust_code: 'Cod. Cliente',
      th_cust_name: 'Nominativo / Ragione Sociale',
      th_cust_mobile: 'Cellulare Diretto',
      th_cust_city: 'Città',
      th_cust_devices: 'Apparati Portati',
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
      wz_macrocat: 'Macrocategoria dispositivo *',
      wz_brand_quick: 'Marche · scelta rapida',
      wz_brand_sel: 'Marca selezionata',
      wz_brand_ph: 'Marca (es. Apple, Samsung, HP...)',
      wz_model: 'Modello Apparato *',
      wz_model_ph: 'Es. iPhone 13, Pavilion 15, Galaxy S22...',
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
      wz_submit: '✅ Salva & Genera Ricevuta Doppia',

      ed_title: '⚙️ Gestione Scheda',
      ed_title_item: '⚙️ Scheda #{num}/{year} - {name}',
      ed_state: 'Stato Avanzamento *',
      ed_tracking: 'Codice Tracciamento Cliente',
      ed_customer: 'Cliente',
      ed_cust_type: 'Tipo Cliente',
      ed_mobile: 'Cellulare',
      ed_email: 'Email',
      ed_category: 'Macrocategoria Dispositivo',
      ed_brand: 'Marca',
      ed_model: 'Modello',
      ed_pin: 'PIN / Password',
      ed_backup: 'Dati da Salvare / Backup',
      ed_defect: 'Difetto Iniziale',
      ed_resolution: 'Intervento Tecnico Eseguito / Note',
      ed_resolution_ph: 'Componenti sostituiti, test eseguiti...',
      ed_total: 'Importo Totale Saldo (€)',
      ed_advance: 'Acconto Versato (€)',
      ed_due_lbl: 'Saldo da Incassare al Ritiro:',
      ed_phone: 'Telefono fisso',
      ed_serial: 'Numero di serie',
      ed_accessories: 'Accessori consegnati',
      ed_quote: 'Preventivo (€)',
      ed_return_notes: 'Note di riconsegna',

      rcp_title: '📄 Stampa Ricevuta Doppia (A4 Diviso 2)',
      rcp_print_btn: '🖨️ Stampa Foglio A4 (Cliente + Laboratorio)',
      hist_title: '📜 Storico Apparati Cliente',
      hist_title_for: '📜 Storico Apparati di {name}',
      hist_empty: 'Nessun apparato registrato nello storico per questo cliente.',
      hist_total: 'Totale apparati portati in assistenza:',
      hist_use_device: 'Usa questo apparato',
      hist_none: 'Nessuna riparazione precedente registrata.',
      wa_title: '💬 Notifica WhatsApp',
      wa_to: 'Destinatario:',
      wa_msg: 'Messaggio:',
      wa_open: 'Apri WhatsApp con il messaggio',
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
      err_missing_dev: 'Attenzione: Specificare il modello dell\'apparato e il difetto riscontrato.',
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
      vw_repairs_eyebrow: 'SMARTASSIST · INTERVENTI',
      vw_repairs_title: 'Elenco assistenze.',
      vw_repairs_desc: 'Dalla più recente alle precedenti. Cerca per nome, telefono, dispositivo o stato.',
      vw_customers_eyebrow: 'SMARTASSIST · ANAGRAFICHE',
      vw_customers_title: 'I clienti, con la loro storia.',
      vw_customers_desc: 'Gli stessi clienti per laboratorio e teleassistenza, senza doppie anagrafiche.',
      vw_tickets_eyebrow: 'RICHIESTE DAL PORTALE',
      vw_tickets_title: 'Ogni richiesta, al posto giusto.',
      vw_tickets_desc: 'Segui le richieste dei clienti e condividi gli aggiornamenti con la squadra.',
      vw_reports_eyebrow: 'ATTIVITÀ E FATTURAZIONE',
      vw_reports_title: 'Il tempo diventa chiaro.',
      vw_reports_desc: 'Ore misurate, clienti e tecnici. Addebiti verificabili prima della fatturazione.',
      vw_remote_eyebrow: 'BISPED REMOTE DESKTOP',
      vw_remote_title: 'Teleassistenza.',
      vw_remote_desc: 'Connettiti alle postazioni dei clienti e controlla le sessioni remote.',
      vw_security_eyebrow: 'OPZIONI, ACCOUNT E ARCHIVIO',
      vw_security_title: 'Opzioni e impostazioni.',
      vw_security_desc: 'Lingua, tema, preferenze del gestionale, archivio del negozio (.bsa) e sicurezza.',

      // Auth & Setup
      auth_boot: 'Apertura area tecnici…',
      auth_story_eyebrow: 'BISPED REMOTE DESKTOP',
      auth_story_h1_1: 'Un posto solo.',
      auth_story_h1_2: 'Tutto il tuo lavoro.',
      auth_story_p: 'Teleassistenza, laboratorio e clienti. Il banco di lavoro dei tecnici Bisped.',
      auth_mod1: 'Connessioni remote',
      auth_mod2: 'SmartAssist',
      auth_mod3: 'Ore e report',
      auth_card_eyebrow: 'AREA RISERVATA',
      auth_card_h2: 'Buon lavoro.',
      auth_card_p: 'Accedi con il tuo account tecnico.',
      auth_username: 'Nome utente',
      auth_password: 'Password',
      auth_2fa_label: 'Codice 2FA (Authenticator o recupero)',
      auth_2fa_help: 'Inserisci il codice OTP a 6 cifre dall’app Authenticator (es. Google o Microsoft Authenticator) oppure un codice di recupero.',
      auth_submit: 'Accedi all’area tecnici',
      auth_verify_submit: 'Verifica e accedi',
      auth_back_login: 'Torna all’accesso',
      auth_footnote: 'La tua attività segue i permessi assegnati all’account.',
      auth_portal_link: 'Portale clienti',
      auth_remember_me: 'Ricorda credenziali e accedi automaticamente all’avvio',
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
      setup_story_eyebrow: 'SMARTASSIST · NEGOZIO LOCALE',
      setup_story_h1_1: 'Archivio in negozio.',
      setup_story_h1_2: 'Zero dipendenze esterne.',
      setup_story_p: 'Anagrafiche clienti, schede riparazione e addebiti restano sotto il tuo controllo in modalità PC singolo o Rete LAN.',
      setup_mod1: 'Standalone',
      setup_mod2: 'Server di Rete LAN',
      setup_mod3: 'Archivio .bsa cifrato',
      setup_eyebrow: 'PRIMA CONFIGURAZIONE',
      setup_h2: 'Configura SmartAssist',
      setup_p: 'Indica il nome del negozio e crea il primo account. Potrai aggiungere gli altri tecnici in Opzioni.',
      setup_user: 'Nome utente amministratore',
      setup_pw: 'Password (almeno 10 caratteri, massimo 72 byte)',
      setup_pw2: 'Conferma password',
      setup_submit: 'Attiva gestionale SmartAssist',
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
      opt_pref_title: 'Preferenze di utilizzo',
      opt_pref_desc: 'Imposta lingua dell’interfaccia, tema visivo e numero predefinito di interventi per pagina.',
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
      trk_lead: 'Inserisci il codice di tracciamento o il numero di scheda indicato sulla ricevuta rilasciata dal laboratorio.',
      trk_ph: 'Es: TRK-2026-5623 oppure 5623',
      trk_btn: 'Verifica',
      trk_phone_lbl: 'Cellulare registrato (necessario per le ricevute precedenti)',
      trk_phone_ph: 'Il numero comunicato al laboratorio',
      trk_phone_help: 'Inserisci il codice completo della ricevuta. I vecchi codici TRK richiedono anche il cellulare associato alla scheda.',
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
      nav_reports: 'Reports & hours',
      nav_remote: 'Remote support',
      nav_options: 'Options',
      nav_label: 'Workspace navigation',
      nav_logout: 'Sign out',
      connecting_store: 'Connecting to store…',
      shop_tagline_default: 'Assistance, in one place.',
      btn_refresh: '↻ Refresh',
      btn_refresh_title: 'Refresh data',
      btn_new_intake: '＋ Device check-in',

      kpi_open: 'Open / In Progress',
      kpi_waiting: 'Waiting for Parts',
      kpi_ready: 'Ready for Pickup',
      kpi_revenue: 'Current Month Revenue',

      flt_name: 'Customer name',
      flt_name_ph: 'Last name, first name or company…',
      flt_phone: 'Phone number',
      flt_phone_ph: 'Mobile or landline…',
      flt_search: 'Quick search',
      flt_search_ph: 'Ticket #, device, brand, defect, serial or tracking…',
      flt_category: 'Category',
      flt_all_categories: 'All categories',
      cat_tablet: 'Tablet / Other',
      flt_state: 'Status',
      flt_all_states: 'All statuses',
      flt_active_states: 'Active only (excl. closed)',
      flt_from: 'From',
      flt_to: 'To',
      btn_reset: '↺ Reset',

      st_100: 'Open / Checked In',
      st_200: 'Awaiting Estimate',
      st_300: 'Sent to Lab',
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

      cust_search_ph: 'Search customer by name, mobile, city...',
      th_cust_code: 'Cust. ID',
      th_cust_name: 'Name / Company',
      th_cust_mobile: 'Mobile Phone',
      th_cust_city: 'City',
      th_cust_devices: 'Devices Serviced',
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
      wz_macrocat: 'Device category *',
      wz_brand_quick: 'Brands · quick pick',
      wz_brand_sel: 'Selected brand',
      wz_brand_ph: 'Brand (e.g. Apple, Samsung, HP...)',
      wz_model: 'Device Model *',
      wz_model_ph: 'e.g. iPhone 13, Pavilion 15, Galaxy S22...',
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
      wz_submit: '✅ Save & Generate Dual Receipt',

      ed_title: '⚙️ Manage Ticket',
      ed_title_item: '⚙️ Ticket #{num}/{year} - {name}',
      ed_state: 'Workflow Status *',
      ed_tracking: 'Customer Tracking Code',
      ed_customer: 'Customer',
      ed_cust_type: 'Customer Type',
      ed_mobile: 'Mobile',
      ed_email: 'Email',
      ed_category: 'Device Category',
      ed_brand: 'Brand',
      ed_model: 'Model',
      ed_pin: 'PIN / Password',
      ed_backup: 'Backup Notes / Data',
      ed_defect: 'Reported Fault',
      ed_resolution: 'Work Performed / Tech Notes',
      ed_resolution_ph: 'Replaced parts, tests run...',
      ed_total: 'Final Total Amount (€)',
      ed_advance: 'Deposit Paid (€)',
      ed_due_lbl: 'Balance Due on Pickup:',
      ed_phone: 'Landline',
      ed_serial: 'Serial Number',
      ed_accessories: 'Accessories',
      ed_quote: 'Estimate (€)',
      ed_return_notes: 'Return / Pickup Notes',

      rcp_title: '📄 Print Dual A4 Receipt (Customer + Lab)',
      rcp_print_btn: '🖨️ Print A4 Sheet (Customer + Lab)',
      hist_title: '📜 Customer Device History',
      hist_title_for: '📜 Device History for {name}',
      hist_empty: 'No devices recorded in history for this customer.',
      hist_total: 'Total devices checked in:',
      hist_use_device: 'Use this device',
      hist_none: 'No previous repairs found.',
      wa_title: '💬 WhatsApp Notification',
      wa_to: 'Recipient:',
      wa_msg: 'Message:',
      wa_open: 'Open WhatsApp with message',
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
      err_missing_dev: 'Please specify the device model and reported fault.',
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

      vw_repairs_eyebrow: 'SMARTASSIST · INTERVENTIONS',
      vw_repairs_title: 'Interventions list.',
      vw_repairs_desc: 'Newest repairs first. Filter by customer name, phone, device or status.',
      vw_customers_eyebrow: 'SMARTASSIST · DIRECTORY',
      vw_customers_title: 'Customers & history.',
      vw_customers_desc: 'Shared directory across bench repairs and remote sessions with zero duplicates.',
      vw_tickets_eyebrow: 'PORTAL INBOX',
      vw_tickets_title: 'Every request in place.',
      vw_tickets_desc: 'Follow customer web requests and publish status updates with your team.',
      vw_reports_eyebrow: 'TIME & BILLING',
      vw_reports_title: 'Clear billable hours.',
      vw_reports_desc: 'Verified session durations by customer and technician before invoicing.',
      vw_remote_eyebrow: 'BISPED REMOTE DESKTOP',
      vw_remote_title: 'Remote support.',
      vw_remote_desc: 'Connect to client endpoints and monitor live remote sessions.',
      vw_security_eyebrow: 'OPTIONS, ACCOUNT & ARCHIVE',
      vw_security_title: 'Options & settings.',
      vw_security_desc: 'Language, theme, workspace defaults, local store archive (.bsa) and security.',

      auth_boot: 'Opening technician workspace…',
      auth_story_eyebrow: 'BISPED REMOTE DESKTOP',
      auth_story_h1_1: 'One workspace.',
      auth_story_h1_2: 'All of your work.',
      auth_story_p: 'Remote desktop, bench repairs and customer care. Built for Bisped technicians.',
      auth_mod1: 'Remote sessions',
      auth_mod2: 'SmartAssist',
      auth_mod3: 'Hours & reports',
      auth_card_eyebrow: 'RESTRICTED AREA',
      auth_card_h2: 'Welcome back.',
      auth_card_p: 'Sign in with your technician account.',
      auth_username: 'Username',
      auth_password: 'Password',
      auth_2fa_label: '2FA Code (Authenticator or recovery)',
      auth_2fa_help: 'Enter the 6-digit OTP code from your authenticator app or one of your recovery codes.',
      auth_submit: 'Sign in to workspace',
      auth_verify_submit: 'Verify & sign in',
      auth_back_login: 'Back to sign-in',
      auth_footnote: 'Actions follow your account permissions.',
      auth_portal_link: 'Customer portal',
      auth_remember_me: 'Remember credentials and sign in automatically at startup',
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
      setup_story_eyebrow: 'SMARTASSIST · LOCAL SHOP',
      setup_story_h1_1: 'Local shop archive.',
      setup_story_h1_2: 'Zero cloud lock-in.',
      setup_story_p: 'Customer records, repairs and billing remain strictly under your control in Standalone or LAN Server mode.',
      setup_mod1: 'Standalone',
      setup_mod2: 'LAN Network Server',
      setup_mod3: 'Encrypted .bsa archive',
      setup_eyebrow: 'FIRST-TIME SETUP',
      setup_h2: 'Set up SmartAssist',
      setup_p: 'Enter the shop name and create your first account. You can add other technicians in Options.',
      setup_user: 'Administrator username',
      setup_pw: 'Password (at least 10 characters, maximum 72 bytes)',
      setup_pw2: 'Confirm password',
      setup_submit: 'Activate SmartAssist workspace',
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

      opt_pref_title: 'Workspace Preferences',
      opt_pref_desc: 'Configure interface language, visual theme and default interventions page size.',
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
      trk_lead: 'Enter the tracking code or ticket number printed on your drop-off receipt.',
      trk_ph: 'e.g. TRK-2026-5623 or 5623',
      trk_btn: 'Check status',
      trk_phone_lbl: 'Registered mobile number (required for legacy TRK codes)',
      trk_phone_ph: 'Phone number given at drop-off',
      trk_phone_help: 'Enter your full receipt tracking token. Legacy TRK codes also require your registered mobile number.',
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
    applyDom,
    syncButtons: syncToggleButtons,
    getDefaultPageSize,
    setDefaultPageSize,
    normalizeLang,
  };
});
