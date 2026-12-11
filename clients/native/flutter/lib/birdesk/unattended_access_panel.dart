import 'package:flutter/material.dart';

import '../common.dart';
import '../models/platform_model.dart';
import 'birdesk_i18n.dart';
import 'bisped_ui.dart';

/// Unified "Accesso non presidiato" panel connecting Fixed Password + Windows Service (UAC) + Autostart.
class BirdeskUnattendedAccessPanel extends StatefulWidget {
  const BirdeskUnattendedAccessPanel({super.key, this.onChanged});

  final VoidCallback? onChanged;

  @override
  State<BirdeskUnattendedAccessPanel> createState() =>
      _BirdeskUnattendedAccessPanelState();
}

class _BirdeskUnattendedAccessPanelState
    extends State<BirdeskUnattendedAccessPanel> {
  final TextEditingController _pwCtrl = TextEditingController();
  final TextEditingController _confirmCtrl = TextEditingController();

  bool _hasFixedPassword = false;
  bool _installed = false;
  bool _serviceRunning = false;
  String _startup = 'unavailable';
  bool _installServiceWithPassword = true;
  bool _obscure = true;
  bool _busy = false;
  String? _feedback;
  bool _feedbackError = false;

  @override
  void initState() {
    super.initState();
    _reload();
  }

  @override
  void dispose() {
    _pwCtrl.dispose();
    _confirmCtrl.dispose();
    super.dispose();
  }

  Future<void> _reload() async {
    final installed = isDesktop && bind.mainIsInstalled();
    String startup = 'unavailable';
    bool running = false;
    bool hasFixed = false;
    try {
      startup = await bind.mainGetCommon(key: 'birdesk-autostart-state');
      running = (await bind.mainGetCommon(key: 'birdesk-service-running')) == 'true';
      hasFixed = (await bind.mainGetCommon(key: 'local-permanent-password-set')) == 'true';
    } catch (_) {}
    if (!mounted) return;
    setState(() {
      _installed = installed;
      _startup = startup;
      _serviceRunning = running;
      _hasFixedPassword = hasFixed;
      _installServiceWithPassword =
          !installed || !running || startup == 'automatic';
    });
  }

  Future<void> _repairAndStartService() async {
    setState(() {
      _busy = true;
      _feedback = null;
    });
    try {
      await bind.mainBirdeskSetAutostart(enabled: true);
      await _reload();
      widget.onChanged?.call();
      if (!mounted) return;
      setState(() {
        _feedbackError = !_serviceRunning;
        _feedback = _serviceRunning
            ? BirdeskI18n.tr(
                'Servizio Windows avviato e impostato all’accensione.',
                'Windows service started and enabled at boot.',
              )
            : BirdeskI18n.tr(
                'Il servizio non risulta ancora attivo. Conferma la richiesta amministratore e riprova.',
                'Service is still not active. Approve the administrator prompt and retry.',
              );
      });
    } catch (_) {
      await _reload();
      if (!mounted) return;
      setState(() {
        _feedbackError = true;
        _feedback = BirdeskI18n.tr(
          'Windows non ha avviato il servizio. Accetta la richiesta amministratore e riprova.',
          'Windows could not start the service. Approve the administrator prompt and retry.',
        );
      });
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _saveUnattended() async {
    final pwd = _pwCtrl.text.trim();
    final confirm = _confirmCtrl.text.trim();
    if (pwd.length < 6) {
      setState(() {
        _feedbackError = true;
        _feedback = BirdeskI18n.tr(
          'Inserisci una password fissa di almeno 6 caratteri.',
          'Enter a fixed password with at least 6 characters.',
        );
      });
      return;
    }
    if (pwd != confirm) {
      setState(() {
        _feedbackError = true;
        _feedback = BirdeskI18n.tr(
          'Le due password non coincidono.',
          'Passwords do not match.',
        );
      });
      return;
    }

    setState(() {
      _busy = true;
      _feedback = null;
    });
    try {
      final ok = await bind.mainSetPermanentPasswordWithResult(password: pwd);
      if (!ok) {
        if (!mounted) return;
        setState(() {
          _busy = false;
          _feedbackError = true;
          _feedback = BirdeskI18n.tr(
            'Il servizio non ha confermato il salvataggio della password fissa.',
            'Service did not confirm saving the fixed password.',
          );
        });
        return;
      }

      bool serviceRequested = isWindows && _installServiceWithPassword;
      bool needsInstallWizard = false;
      bool serviceActivateError = false;
      if (serviceRequested) {
        if (!bind.mainIsInstalled()) {
          needsInstallWizard = true;
          bind.mainGotoInstall();
        } else {
          try {
            await bind.mainBirdeskSetAutostart(enabled: true);
          } catch (_) {
            serviceActivateError = true;
          }
        }
      }

      _pwCtrl.clear();
      _confirmCtrl.clear();
      await _reload();
      widget.onChanged?.call();
      if (!mounted) return;
      setState(() {
        _busy = false;
        _feedbackError = serviceActivateError ||
            (serviceRequested && !needsInstallWizard && !_serviceRunning);
        if (needsInstallWizard) {
          _feedback = BirdeskI18n.tr(
            'Password fissa salvata. Conferma la finestra di installazione per completare il servizio Windows.',
            'Fixed password saved. Approve the Windows installer prompt to complete system service setup.',
          );
        } else if (serviceActivateError ||
            (serviceRequested && !_serviceRunning)) {
          _feedback = BirdeskI18n.tr(
            'Password fissa salvata, ma il servizio Windows è fermo. Premi "Avvia e ripara servizio Windows" e accetta il permesso amministratore.',
            'Fixed password saved, but the Windows service is stopped. Click "Start & repair Windows service" and approve the administrator prompt.',
          );
        } else {
          _feedback = BirdeskI18n.tr(
            'Accesso non presidiato attivo.',
            'Unattended access active.',
          );
        }
      });
    } finally {
      if (mounted && _busy) setState(() => _busy = false);
    }
  }

  Future<void> _clearFixedPassword() async {
    setState(() {
      _busy = true;
      _feedback = null;
    });
    final ok = await bind.mainSetPermanentPasswordWithResult(password: '');
    await _reload();
    widget.onChanged?.call();
    if (!mounted) return;
    setState(() {
      _busy = false;
      _feedbackError = !ok;
      _feedback = ok
          ? BirdeskI18n.tr(
              'Password fissa rimossa: resta attiva solo la password monouso.',
              'Fixed password cleared: one-time password only.',
            )
          : BirdeskI18n.tr(
              'Impossibile rimuovere la password fissa ora.',
              'Could not clear fixed password right now.',
            );
    });
  }

  Future<void> _toggleAutostart(bool enabled) async {
    setState(() => _busy = true);
    try {
      await bind.mainBirdeskSetAutostart(enabled: enabled);
      await _reload();
      widget.onChanged?.call();
    } catch (_) {
      if (mounted) {
        setState(() {
          _feedbackError = true;
          _feedback = BirdeskI18n.tr(
            'Windows non ha confermato la modifica. Accetta la richiesta amministratore e riprova.',
            'Windows did not confirm the change. Approve administrator prompt and retry.',
          );
        });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = BispedPalette.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          BirdeskI18n.tr(
            'Accesso non presidiato (Password fissa + Servizio)',
            'Unattended Access (Fixed Password + Service)',
          ),
          style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800, color: p.text),
        ),
        const SizedBox(height: 4),
        Text(
          BirdeskI18n.tr(
            'Imposta una password fissa per collegarti sempre a questo PC senza conferma. Su Windows installa anche il servizio di sistema per accedere su schermata di blocco e finestre amministratore (UAC).',
            'Set a fixed password for direct access anytime. On Windows this links directly with the Windows system service so UAC prompts and the lock screen remain reachable.',
          ),
          style: TextStyle(fontSize: 12, color: p.muted, height: 1.35),
        ),
        const SizedBox(height: 10),
        Wrap(
          spacing: 8,
          runSpacing: 6,
          children: [
            BispedStatusPill(
              label: _hasFixedPassword
                  ? BirdeskI18n.tr('Password fissa attiva', 'Fixed password active')
                  : BirdeskI18n.tr('Solo password monouso', 'One-time password only'),
              dotColor: _hasFixedPassword ? p.green : p.muted,
            ),
            if (isWindows)
              BispedStatusPill(
                label: _installed
                    ? (_serviceRunning
                        ? BirdeskI18n.tr('Servizio Windows attivo', 'Windows service active')
                        : (_startup == 'missing-service'
                            ? BirdeskI18n.tr('Servizio Windows mancante', 'Windows service missing')
                            : BirdeskI18n.tr('Servizio installato (fermo)', 'Service installed (stopped)')))
                    : BirdeskI18n.tr('Servizio non installato', 'Service not installed'),
                dotColor: _installed && _serviceRunning ? p.green : p.amber,
              ),
          ],
        ),
        const SizedBox(height: 14),
        TextField(
          controller: _pwCtrl,
          obscureText: _obscure,
          enabled: !_busy,
          decoration: InputDecoration(
            labelText: BirdeskI18n.tr(
              _hasFixedPassword ? 'Nuova password fissa (min. 6 caratteri)' : 'Password fissa (min. 6 caratteri)',
              _hasFixedPassword ? 'New fixed password (min. 6 chars)' : 'Fixed password (min. 6 chars)',
            ),
            border: const OutlineInputBorder(),
            isDense: true,
            suffixIcon: IconButton(
              icon: Icon(
                _obscure ? Icons.visibility_outlined : Icons.visibility_off_outlined,
                size: 18,
              ),
              onPressed: () => setState(() => _obscure = !_obscure),
            ),
          ),
        ),
        const SizedBox(height: 10),
        TextField(
          controller: _confirmCtrl,
          obscureText: _obscure,
          enabled: !_busy,
          decoration: InputDecoration(
            labelText: BirdeskI18n.tr('Conferma password fissa', 'Confirm fixed password'),
            border: const OutlineInputBorder(),
            isDense: true,
          ),
        ),
        if (isWindows) ...[
          const SizedBox(height: 8),
          CheckboxListTile(
            contentPadding: EdgeInsets.zero,
            dense: true,
            activeColor: p.red,
            value: _installServiceWithPassword,
            onChanged: _busy
                ? null
                : (v) => setState(() => _installServiceWithPassword = v ?? true),
            title: Text(
              _installed
                  ? BirdeskI18n.tr(
                      'Avvia automaticamente servizio Windows all’accensione',
                      'Automatically start Windows service at boot',
                    )
                  : BirdeskI18n.tr(
                      'Installa anche il servizio Windows (consigliato per accesso non presidiato)',
                      'Also install Windows system service (recommended for unattended access)',
                    ),
              style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: p.text),
            ),
          ),
          if (_installed)
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              dense: true,
              activeColor: p.red,
              value: _startup == 'automatic',
              onChanged: _busy ||
                      !['automatic', 'manual', 'disabled', 'missing-service']
                          .contains(_startup)
                  ? null
                  : _toggleAutostart,
              title: Text(
                BirdeskI18n.tr('Avvia Birdesk con Windows', 'Start Birdesk with Windows'),
                style: TextStyle(fontSize: 12, color: p.text),
              ),
            ),
        ],
        const SizedBox(height: 10),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            FilledButton.icon(
              style: FilledButton.styleFrom(backgroundColor: p.red, foregroundColor: Colors.white),
              onPressed: _busy ? null : _saveUnattended,
              icon: const Icon(Icons.lock_outline_rounded, size: 17),
              label: Text(BirdeskI18n.tr(
                'Salva e attiva accesso non presidiato',
                'Save & Enable Unattended Access',
              )),
            ),
            if (isWindows && _installed && !_serviceRunning)
              OutlinedButton.icon(
                onPressed: _busy ? null : _repairAndStartService,
                icon: const Icon(Icons.play_circle_outline_rounded, size: 17),
                label: Text(BirdeskI18n.tr(
                  'Avvia e ripara servizio Windows',
                  'Start & repair Windows service',
                )),
              ),
            if (_hasFixedPassword)
              OutlinedButton(
                onPressed: _busy ? null : _clearFixedPassword,
                child: Text(
                  BirdeskI18n.tr('Rimuovi password fissa', 'Clear fixed password'),
                  style: TextStyle(color: p.red),
                ),
              ),
            if (isWindows && !_installed)
              OutlinedButton.icon(
                onPressed: _busy
                    ? null
                    : () {
                        bind.mainGotoInstall();
                      },
                icon: const Icon(Icons.admin_panel_settings_outlined, size: 17),
                label: Text(BirdeskI18n.tr('Solo installa servizio', 'Install service only')),
              ),
          ],
        ),
        if (_feedback != null) ...[
          const SizedBox(height: 10),
          Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: _feedbackError ? p.redSoft : p.green.withOpacity(0.12),
              borderRadius: BorderRadius.circular(8),
              border: Border.all(
                color: _feedbackError ? p.redBorder : p.green.withOpacity(0.4),
              ),
            ),
            child: Text(_feedback!, style: TextStyle(fontSize: 12, color: p.text)),
          ),
        ],
      ],
    );
  }
}
