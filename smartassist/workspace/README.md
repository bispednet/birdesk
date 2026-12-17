# SmartAssist technician workspace

This directory contains the Italian and English operator interface served at `/smartassist/`. It runs in a browser and in the Windows SmartAssist desktop host. Birdesk Technician can also display the management page. The customer repair tracker lives at `/smartassist/track.html`.

The coordinated Windows build includes the matching Technician portable. An isolated Store development build can reuse a pinned Technician version. Remote Support displays the connection form, device links and time reports. Use the embedded console button or Alt+R to open the full Flutter home. Browser clients keep their local protocol handler.

RC23 adds the shop directory (Ctrl+K in Remote Support) and an admin-only automatic backup panel in Archive. The Store schedules weekly snapshots, keeps eight encrypted local copies and verifies the selected external copy separately. The optional Google integration stays hidden unless explicitly provisioned. See [the shop guide](../../docs/BACKUP-SMARTASSIST.md).

For operational procedures see the [Italian shop manual](../../docs/MANUALE.md). The [API guide](../../docs/API.md), [build guide](../../docs/BUILD.md) and [acceptance plan](../../docs/COLLAUDO.md) cover the corresponding service contracts and deployment checks.

## Laboratorio RC28 in sviluppo

- [Scheda](repair-detail.js) e [cambio stato](repair-flow.js) condividono la revisione `updated_at`. Con la gestione multi-tecnico attiva, il [servizio](../core/src/workflow.rs) assegna le schede libere a chi inizia il lavoro e registra le variazioni. Il filtro **Le mie** usa `mine=true`. Dallo storico si può collegare un nuovo intervento in garanzia alla scheda già riconsegnata dello stesso cliente.
- Il cliente può accettare o rifiutare il preventivo. Il tecnico registra la risposta dalla scheda. I ricambi hanno stati distinti per richiesta, ordine e ricezione. Il laboratorio esterno richiede la data di rientro e torna in lavorazione alla restituzione. Il [report](../core/src/lab.rs) aggrega tempi ed esiti sulle riconsegne del periodo.
- [Avvisi](../core/src/alerts.rs) calcola i contatori globali prima della paginazione. [Ritiri](pickup-desk.js) mostra lo storico dei contatti. L’appuntamento sospende i richiami a 48 ore e 10 giorni fino alla data concordata inclusa. Dal giorno 90 resta necessario il sollecito scritto per la verifica dal giorno 120.
- Le bozze WhatsApp funzionano localmente. Su Windows [Riformula](../desktop-win/whatsapp_drafts.h) interroga GemRouter solo su richiesta. Il client passa al modulo nativo lingua, scenario e nomi dei campi. I valori vengono inseriti dopo la convalida della risposta. Il testo resta modificabile fino all’apertura della chat. Le istruzioni per il banco sono nel [manuale](../../docs/MANUALE.md#rivedere-una-bozza-whatsapp).
- Dal dettaglio scheda si può controllare l’anteprima WhatsApp anche su Windows. Il comando rapido di ritiro apre direttamente la chat con un cellulare valido. L’operatore invia in WhatsApp e registra l’invio in SmartAssist. Le telefonate e gli appuntamenti usano lo stesso token di revisione del ritiro. I solleciti conservano la data del primo avviso. Uscire dallo stato 600 conclude il ciclo.

Per i controlli usa [le prove dei ritiri](tests/pickup-desk-browser.cjs), [dei report](tests/lab-insights-browser.cjs) e [del modulo Windows](../desktop-win/tests/whatsapp_drafts_test.cpp). Mantieni simulati messaggi, servizio esterno e credenziali.

## Runtime and source map

[Store](../store/build.rs) and [Birdesk Server](../../infra/server/build.rs) stage the reviewed files through [embed_assets.rs](../../build-support/embed_assets.rs). Each binary embeds its own copy at build time. Add a new top-level browser file to `RUNTIME_FILES` and reference it from the correct HTML page. Keep dependencies, test output and shop records out of the embedded runtime.

| Area | Source | Responsibility |
| --- | --- | --- |
| Navigation and dialogs | [index.html](index.html), [workspace.js](workspace.js), [bindings.js](bindings.js) | Open Interventions by default, select a view from the URL fragment, route actions, manage modal focus and restore the originating row. |
| Shared presentation | [core.js](core.js), [i18n.js](i18n.js), [theme.js](theme.js) | Input normalization, localized labels, amounts and durations, form submission guards, language, theme and page-size preferences. |
| Layout | [style.css](style.css), [workspace.css](workspace.css), [assets](assets/) | Shared styles, workspace layouts, print rules, fonts and product assets. |
| First run and sign-in | [auth.js](auth.js) | Store setup, login, second-factor challenges, session changes, desktop integration and sign-out. |
| Repairs and customers | [app.js](app.js), [customers.js](customers.js) | Search, intake, repair updates, history, customer records, dual A4 receipt, WhatsApp preview and entry points for remote support. |
| Workshop workflow | [repair-detail.js](repair-detail.js), [repair-flow.js](repair-flow.js), [workshop.rs](../core/src/workshop.rs) | Read-only ticket, operator timeline, inline state changes, parts, completion prices, shared price list and deposit review before handover. |
| Workshop reports | [workspace.js](workspace.js), [lab.rs](../core/src/lab.rs) | Time buckets, delivery value, average per delivery, annual comparison, turnaround and device categories. Historical entries stay outside the totals until reopened. The requests tab is hidden in this release. |
| Remote support and time | [workspace.js](workspace.js), [core.js](core.js) | Store launch, managed device directory, session status, report filters, measured time and billing drafts. |
| Administration | [admin.js](admin.js), [workspace.js](workspace.js) | Technician accounts, store preferences, second factors, archive transfer, service actions, activity log and Easyfatt export. |
| Customer tracking | [track.html](track.html), [track.js](track.js), [track.css](track.css) | Receipt lookup, repair progress and clearing the displayed result. |
| Windows desktop | [main.cpp](../desktop-win/main.cpp) | WebView2, File, Management, Options, Service and Help menus, Windows credential storage, app launch feedback and version checks. |
| Technician host | [management_page.dart](../../clients/native/flutter/lib/birdesk/management_page.dart), [management_policy.dart](../../clients/native/flutter/lib/birdesk/management_policy.dart) | Handle requests from the embedded management page inside the technician client. |

## Behaviour by deployment

| Host | Operator workflow | Recording and reports |
| --- | --- | --- |
| SmartAssist Store, standalone | Open the local desktop app. A new shop creates its administrator in the setup form. | Desktop sign-in pairs the Windows user with the standalone Store. Technician rc.13 reports successful desktop logins, elapsed seconds and disconnects even when launched independently. |
| SmartAssist Store, network | Each workstation opens the shop URL. Technician must be installed on the workstation launching support. | The workstations share the Store service. Direct launches do not register sessions or supply measured time. |
| Integrated Birdesk Server | Sign in with an assigned account and use a registered device. | A managed request links the device, technician and optional customer or repair. The server supplies confirmed time. |
| Relay only | No workspace is served by this profile. | Adding a separate relay to Store does not enable integrated accounting. |

The browser uses `/smartassist/api` for shop records and tracking, `/birdesk/v1` for authentication, tickets and administration, and `/birdesk/v2` for managed devices, sessions, reports and billing. The public support portal has its own [frontend package](../portal/package.json). Deploying a Store instance does not link it to a separate portal inbox.

### Account and shop settings

- **Workstation** controls theme, language, zoom, list size (25, 50 or 100), A4 printing and PIN visibility. On Windows you can also check for updates.
- **WhatsApp** lets Windows users configure their personal writing assistant. Only administrators edit shared templates. **Account and security** covers passwords and two-factor authentication. Browser technicians see only **Workstation** and **Account and security**.
- Administrators also have **Workshop**, **Checkout and invoices**, **Users**, **Archive and service** and **Activity log**. Verify shop details in **Workshop** before printing. Set repair prices there too.
- Only administrators can switch **Workshop → Multiple technicians** on or off for the entire shop. Until a choice is saved, Store enables it when at least two accounts are active. Turning it off hides assignments and **Mine** and keeps past assignments and history.
- In rc.10, remembering access is opt-in during setup and login. The desktop host can save credentials through Windows for automatic sign-in. In Store the browser option requests a longer session. The integrated server applies its configured session lifetime. The visibility button affects a single password field, including confirmations. Generated setup passwords stay masked until requested.
- Mandatory second-factor enrollment restricts navigation until the operator configures the authenticator, saves the recovery codes and signs in again. Password changes require signing in again on every device. Use the workspace sign-out action to leave an account before another operator takes over. Closing the desktop window alone may leave a remembered sign-in.
- Administrators manage users and the activity log. Store administrators can export encrypted `.bsa` files, restore shop data and optionally replace local accounts. Restoring overwrites current records. The web upload limit is 90 MiB. Keep a separate [full backup](../../docs/MANUTENZIONE.md).
- Store network changes require a service restart. The desktop Service menu opens the status dialog, service controls and data directory. Help checks for available versions and can open the download page. The installer is a separate step.

### Remote launch and return

1. **Alt + R** opens Remote Support. Opening support from a customer or repair row also captures the source view and record. The operator supplies the device ID before launching. In Windows Store the [desktop host](../desktop-win/technician_workspace.h) asks the compatible [Technician main window](../../clients/native/flutter/windows/runner/technician_dock.h) to join the workspace. Its child windows and active sessions stay separate. The [Technician button](../../clients/native/flutter/lib/birdesk/smartassist_desktop.dart) launches the installed SmartAssist host without arguments and honors explicitly configured alternate network origins.
2. `core.js` recognizes the standard two-line Lite clipboard message and extracts only the numeric ID. Store accepts 6–16 digits. The launch uses `birdesk://connection/new/<id>`. Password entry happens in Technician.
3. `localStore()` selects direct launch only for explicit `standalone` or `network` Store capabilities with `vps_auth_required` set to false. A failed managed request remains an error. Store polls active sessions on the Remote Support view and never submits a managed request on launch.
4. The managed flow checks applicable second-factor requirements and looks for the same operator’s pending or active request for the device. It reuses a compatible request or asks the operator to resolve differences. New requests are saved before launching. A failed optional directory association remains visible. In a draft, choosing a directory device for the same customer keeps the repair and note. Changing customers requires confirmation before discarding that context.
5. The Windows host reports whether the operating system accepted the launch. The browser may ask for permission to open an external app. Neither event confirms a connected desktop. Measured time comes from the server. Closing the accounting record leaves the actual connection open.
6. **Reopen Technician** retries the handoff. **New connection** clears the form and origin. Returning to the source view restores focus to the matching row where possible. End remote access in Technician.

### Records and visibility

- Brand and model are optional. Use the category keys in `meta.suggestions` to suggest brands, faults and accessories. Free text is accepted. Keep legacy `Computer` records intact. The **All computers** filter includes those records, desktops and laptops.
- Keep `updated_at` from the last read when editing a repair. On a conflict, preserve the draft and compare it with the latest version. A failed or interrupted submission can require rechecking the list before trying again.

The return action closes a ready ticket and can prepare an Easyfatt XML counter sale or invoice. An administrator configures the defaults per customer type. Both start off. The download can be recovered without creating another document. Payment, import and fiscal issue stay at the cash desk.

**Quick A4 printing** is off by default. This local preference skips the preview on intake and when printing from the list. The Windows host needs an explicitly selected A4 queue for direct printing. The browser keeps the system dialog. **Preview A4** remains available from repair details. Completing or cancelling the dialog returns to the list. On error the preview stays open. Check the queue before retrying an unconfirmed job. The app never retries automatically. Fiscal checkout is separate.

SmartAssist prints the unlock field on the workshop copy by default. Both copies include the fault description. Use the dedicated unlock field. The **Workstation** preference can hide the unlock field and mask recognized secrets in free text. Inspect both copies before printing. The customer copy omits the amount fields. Interface zoom (80–150%) and full screen (F11) leave the A4 layout unchanged.

The tracker sends a JSON POST with the receipt code and, for legacy receipts, the associated phone number. The desktop hides the customer tracking link on a local HTTP connection.
- Ticket comments default to internal. Changing status and publishing a customer-visible response are separate actions.
- In integrated reports, measured seconds and billable minutes are separate values. Administrators confirm eligible charges before CSV or Easyfatt export. The XML export groups selected rows by customer.
- Keep event wiring in JavaScript. The test suite checks the absence of inline handlers and browser storage access in `auth.js`. Language, page size and theme preferences belong to the presentation helpers.

## Verification

Run the following commands at the repository root with the project environment active. On Windows first load `runtime/toolchains/activate-env.ps1` in PowerShell. On Linux first run `source scripts/host-env.sh`.

```sh
npm --prefix smartassist/workspace run check
npm --prefix smartassist/workspace test
```

The browser suite uses synthetic HTTP responses and intercepts the custom URI. Build the public portal for its support and tracking scenarios. Install locked packages in a dedicated development checkout if they are missing.

```sh
npm --prefix smartassist/portal ci --ignore-scripts
npm --prefix smartassist/portal run build
npm --prefix smartassist/workspace ci --ignore-scripts
npm --prefix smartassist/workspace run test:browser
```

Use a preinstalled Chromium through `BIRDESK_CHROMIUM_EXECUTABLE` or an existing Playwright Chromium installation. Optional `BIRDESK_CHROMIUM_ARGS` takes a JSON array. Point `BIRDESK_BROWSER_REPORT` at a JSON file under `runtime/` to retain the synthetic report. Use `BIRDESK_REMOTE_PREVIEW`, `BIRDESK_LAN_PREVIEW` and `BIRDESK_DARK_PREVIEW` for screenshots of the corresponding fixtures.

The fixtures cover standalone and LAN launch, managed registration and reopening, desktop feedback, record navigation, form submissions, ticket search, authentication and public pages. Validate the Rust API separately. Before distribution, use dedicated Windows test PCs and synthetic shop records to check setup, account changes, service restarts, actual Technician windows, concurrent connections, disconnection and time reporting for the selected deployment.

### Real Store process on loopback

After building the Store package, use a trusted, freshly compiled Store executable from the runtime payload. Run this from the repository root with Playwright and Edge available.

```powershell
node smartassist/workspace/tests/store-browser.cjs <path-to-built-smartassist-store.exe>
```

The test starts a standalone process on a temporary local port. It creates a new directory under `runtime/tmp`, uses the setup wizard, creates a synthetic repair, checks a two-part A4 receipt, visits all five views and five settings panes, changes the temporary user's password, signs out and signs in again. It restarts its own child process, checks the shop details and reprints the receipt in memory. It removes its temporary directory on exit. This test runs without installing a Windows service or starting a remote desktop.
