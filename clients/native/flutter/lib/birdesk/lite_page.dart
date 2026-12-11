import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:window_manager/window_manager.dart';
import '../common.dart';
import '../models/platform_model.dart';
import '../mobile/pages/server_page.dart' as mobile;
import 'birdesk_i18n.dart';
import 'bisped_ui.dart';
import 'technician_switcher.dart';

/// The Lite screen uses only native receive/service functions. No remote ID field exists.
class BirdeskLitePage extends StatefulWidget {
  const BirdeskLitePage({super.key});
  @override
  State<BirdeskLitePage> createState() => _BirdeskLitePageState();
}

class _BirdeskLitePageState extends State<BirdeskLitePage>
    with WindowListener, WidgetsBindingObserver {
  Timer? _timer;
  bool _rotateOnReturn = false;
  bool _ready = false, _polling = false, _busy = false, _service = false, _hasFixedPassword = false;
  String _password = '', _error = '', _startup = 'unavailable';
  int _status = 0, _connections = 0;

  @override
  void initState() {
    super.initState();
    if (isDesktop) windowManager.addListener(this);
    WidgetsBinding.instance.addObserver(this);
    if (isAndroid) gFFI.serverModel.checkAndroidPermission();
    gFFI.serverModel.fetchID();
    _open();
    _timer = Timer.periodic(const Duration(seconds: 1), (_) => _refresh());
  }

  Future<void> _open() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _ready = false;
      _password = '';
      _error = '';
    });
    // The local service may still be starting. A displayed password is always an ACKed one.
    for (var attempt = 0; attempt < 8 && mounted; attempt++) {
      try {
        final password = await bind.mainBirdeskOpenAssistance();
        if (!mounted) return;
        setState(() {
          _password = password;
          _ready = true;
          _busy = false;
        });
        await _refresh();
        return;
      } catch (_) {
        await Future<void>.delayed(const Duration(milliseconds: 600));
      }
    }
    if (mounted) {
      setState(() {
        _busy = false;
        _error = BirdeskI18n.tr(
          'Il servizio non risponde. Riprova ad avviare l’assistenza.',
          'The background service is not responding. Try starting assistance again.',
        );
      });
    }
  }

  Future<void> _refresh() async {
    if (_polling || !_ready || !mounted) return;
    _polling = true;
    try {
      await gFFI.serverModel.fetchID();
      if (isAndroid) mobile.checkService();
      final status =
          jsonDecode(await bind.mainGetConnectStatus()) as Map<String, dynamic>;
      final password = await bind.mainBirdeskTemporaryPassword();
      final startup = await bind.mainGetCommon(key: 'birdesk-autostart-state');
      final service = await bind.mainGetCommon(key: 'birdesk-service-running');
      final hasFixed = await bind.mainGetCommon(key: 'local-permanent-password-set');
      if (!mounted) return;
      setState(() {
        _status = (status['status_num'] as num?)?.toInt() ?? 0;
        _connections = isAndroid
            ? gFFI.serverModel.clients
                .where((client) => client.authorized && !client.disconnected)
                .length
            : (status['video_conn_count'] as num?)?.toInt() ?? 0;
        _password = password;
        _startup = startup;
        _service = service == 'true';
        _hasFixedPassword = hasFixed == 'true';
        _error = '';
      });
    } catch (_) {
      if (mounted) {
        setState(() {
          _status = 0;
          _error = BirdeskI18n.tr(
            'Connessione al servizio interrotta. Verifica che birdesk sia in esecuzione.',
            'Connection to service interrupted. Check that birdesk is running.',
          );
        });
      }
    } finally {
      _polling = false;
    }
  }

  Future<void> _changeStartup(bool enabled) async {
    setState(() => _busy = true);
    try {
      await bind.mainBirdeskSetAutostart(enabled: enabled);
      await _refresh();
    } catch (_) {
      if (mounted) {
        setState(() => _error = BirdeskI18n.tr(
              'Windows non ha confermato la modifica. Accetta la richiesta di amministratore e riprova.',
              'Windows did not confirm the change. Approve the administrator prompt and retry.',
            ));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _openFixedPasswordDialog(BuildContext context) async {
    final p = BispedPalette.of(context);
    final pwdCtrl = TextEditingController();
    final confirmCtrl = TextEditingController();
    var obscure = true;
    var saving = false;
    String? validationError;

    await showDialog<void>(
      context: context,
      builder: (dlgCtx) => StatefulBuilder(
        builder: (dlgCtx, setDlgState) => AlertDialog(
          title: Row(
            children: [
              Icon(Icons.lock_outline_rounded, size: 20, color: p.red),
              const SizedBox(width: 8),
              Expanded(
                child: Text(BirdeskI18n.tr(
                  'Password fissa',
                  'Fixed password',
                )),
              ),
            ],
          ),
          content: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 380),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  BirdeskI18n.tr(
                    'Facoltativa: ti permette di accedere sempre con la stessa password quando lasci questo PC acceso.',
                    'Optional: lets a technician connect anytime with a permanent password while this PC is on.',
                  ),
                  style: TextStyle(fontSize: 12, color: p.muted, height: 1.35),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: pwdCtrl,
                  obscureText: obscure,
                  enabled: !saving,
                  decoration: InputDecoration(
                    labelText: BirdeskI18n.tr('Nuova password fissa', 'New fixed password'),
                    border: const OutlineInputBorder(),
                    isDense: true,
                    suffixIcon: IconButton(
                      icon: Icon(
                        obscure ? Icons.visibility_outlined : Icons.visibility_off_outlined,
                        size: 18,
                      ),
                      onPressed: () => setDlgState(() => obscure = !obscure),
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: confirmCtrl,
                  obscureText: obscure,
                  enabled: !saving,
                  decoration: InputDecoration(
                    labelText: BirdeskI18n.tr('Conferma password', 'Confirm password'),
                    border: const OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
                if (validationError != null) ...[
                  const SizedBox(height: 8),
                  Text(
                    validationError!,
                    style: TextStyle(fontSize: 11.5, color: p.red, fontWeight: FontWeight.w600),
                  ),
                ],
              ],
            ),
          ),
          actions: [
            if (_hasFixedPassword)
              TextButton(
                onPressed: saving
                    ? null
                    : () async {
                        setDlgState(() {
                          saving = true;
                          validationError = null;
                        });
                        final ok = await bind.mainSetPermanentPasswordWithResult(password: '');
                        if (!dlgCtx.mounted) return;
                        if (ok) {
                          Navigator.pop(dlgCtx);
                          await _refresh();
                          if (mounted) {
                            ScaffoldMessenger.of(this.context).showSnackBar(
                              SnackBar(
                                content: Text(BirdeskI18n.tr(
                                  'Password fissa rimossa.',
                                  'Fixed password cleared.',
                                )),
                              ),
                            );
                          }
                        } else {
                          setDlgState(() {
                            saving = false;
                            validationError = BirdeskI18n.tr(
                              'Impossibile rimuovere la password fissa ora.',
                              'Could not clear fixed password right now.',
                            );
                          });
                        }
                      },
                child: Text(BirdeskI18n.tr('Rimuovi', 'Clear'), style: TextStyle(color: p.red)),
              ),
            TextButton(
              onPressed: saving ? null : () => Navigator.pop(dlgCtx),
              child: Text(BirdeskI18n.tr('Annulla', 'Cancel')),
            ),
            FilledButton(
              style: FilledButton.styleFrom(backgroundColor: p.red, foregroundColor: Colors.white),
              onPressed: saving
                  ? null
                  : () async {
                      final pwd = pwdCtrl.text.trim();
                      final confirm = confirmCtrl.text.trim();
                      if (pwd.length < 6) {
                        setDlgState(() => validationError = BirdeskI18n.tr(
                              'Inserisci almeno 6 caratteri.',
                              'Enter at least 6 characters.',
                            ));
                        return;
                      }
                      if (pwd != confirm) {
                        setDlgState(() => validationError = BirdeskI18n.tr(
                              'Le due password non coincidono.',
                              'Passwords do not match.',
                            ));
                        return;
                      }
                      setDlgState(() {
                        saving = true;
                        validationError = null;
                      });
                      final ok = await bind.mainSetPermanentPasswordWithResult(password: pwd);
                      if (!dlgCtx.mounted) return;
                      if (ok) {
                        Navigator.pop(dlgCtx);
                        await _refresh();
                        if (mounted) {
                          ScaffoldMessenger.of(this.context).showSnackBar(
                            SnackBar(
                              content: Text(BirdeskI18n.tr(
                                'Password fissa salvata.',
                                'Fixed password saved.',
                              )),
                            ),
                          );
                        }
                      } else {
                        setDlgState(() {
                          saving = false;
                          validationError = BirdeskI18n.tr(
                            'Il servizio non ha confermato il salvataggio.',
                            'Service did not confirm saving the password.',
                          );
                        });
                      }
                    },
              child: Text(BirdeskI18n.tr('Salva', 'Save')),
            ),
          ],
        ),
      ),
    );
    pwdCtrl.dispose();
    confirmCtrl.dispose();
  }

  Future<void> _openOptionsDialog(BuildContext context, bool installed) async {
    final p = BispedPalette.of(context);
    final relayInfo = bind.mainGetCommonSync(key: 'birdesk-relay-server');
    await showDialog<void>(
      context: context,
      builder: (dlgCtx) {
        final curLang = BirdeskI18n.langCode;
        final isDark = BispedPalette.of(dlgCtx).isDark;
        return AlertDialog(
          title: Row(
            children: [
              Icon(Icons.tune_rounded, size: 20, color: p.red),
              const SizedBox(width: 8),
              Text(BirdeskI18n.tr(
                'Opzioni · birdesk Lite',
                'Options · birdesk Lite',
              )),
            ],
          ),
          content: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 400),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  BirdeskI18n.tr('Lingua / Language', 'Language / Lingua'),
                  style: const TextStyle(
                      fontSize: 12, fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 6),
                Row(
                  children: [
                    Expanded(
                      child: curLang == 'it'
                          ? FilledButton(
                              onPressed: () {},
                              child: const Text('Italiano'),
                            )
                          : OutlinedButton(
                              onPressed: () async {
                                Navigator.pop(dlgCtx);
                                await BirdeskI18n.setLanguage('it');
                              },
                              child: const Text('Italiano'),
                            ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: curLang == 'en'
                          ? FilledButton(
                              onPressed: () {},
                              child: const Text('English'),
                            )
                          : OutlinedButton(
                              onPressed: () async {
                                Navigator.pop(dlgCtx);
                                await BirdeskI18n.setLanguage('en');
                              },
                              child: const Text('English'),
                            ),
                    ),
                  ],
                ),
                const SizedBox(height: 14),
                Text(
                  BirdeskI18n.tr('Tema grafico', 'Appearance'),
                  style: const TextStyle(
                      fontSize: 12, fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 6),
                Row(
                  children: [
                    Expanded(
                      child: isDark
                          ? FilledButton.icon(
                              onPressed: () {},
                              icon: const Icon(Icons.dark_mode_outlined,
                                  size: 16),
                              label: Text(BirdeskI18n.tr('Scuro', 'Dark')),
                            )
                          : OutlinedButton.icon(
                              onPressed: () {
                                MyTheme.changeDarkMode(ThemeMode.dark);
                                Navigator.pop(dlgCtx);
                              },
                              icon: const Icon(Icons.dark_mode_outlined,
                                  size: 16),
                              label: Text(BirdeskI18n.tr('Scuro', 'Dark')),
                            ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: !isDark
                          ? FilledButton.icon(
                              onPressed: () {},
                              icon: const Icon(Icons.light_mode_outlined,
                                  size: 16),
                              label: Text(BirdeskI18n.tr('Chiaro', 'Light')),
                            )
                          : OutlinedButton.icon(
                              onPressed: () {
                                MyTheme.changeDarkMode(ThemeMode.light);
                                Navigator.pop(dlgCtx);
                              },
                              icon: const Icon(Icons.light_mode_outlined,
                                  size: 16),
                              label: Text(BirdeskI18n.tr('Chiaro', 'Light')),
                            ),
                    ),
                  ],
                ),
                if (installed && isWindows) ...[
                  const SizedBox(height: 14),
                  SwitchListTile(
                    contentPadding: EdgeInsets.zero,
                    dense: true,
                    title: Text(BirdeskI18n.tr(
                      'Avvia con Windows',
                      'Start with Windows',
                    )),
                    value: _startup == 'automatic',
                    onChanged: _busy ||
                            !['automatic', 'manual', 'disabled']
                                .contains(_startup)
                        ? null
                        : (v) async {
                            Navigator.pop(dlgCtx);
                            await _changeStartup(v);
                          },
                  ),
                ],
                const SizedBox(height: 14),
                Text(
                  BirdeskI18n.tr(
                    'Server di assistenza configurato',
                    'Configured Support Server',
                  ),
                  style: const TextStyle(
                      fontSize: 12, fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 4),
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                  decoration: BoxDecoration(
                    color: p.surfaceAlt,
                    borderRadius: BorderRadius.circular(6),
                    border: Border.all(color: p.border),
                  ),
                  child: Text(
                    relayInfo.isEmpty ? 'Default local / P2P' : relayInfo,
                    style: const TextStyle(
                      fontFamily: 'monospace',
                      fontSize: 11.5,
                    ),
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  BirdeskI18n.tr(
                    'Il server instrada esclusivamente traffico cifrato end-to-end.',
                    'The support server forwards end-to-end encrypted traffic only.',
                  ),
                  style: TextStyle(fontSize: 11, color: p.muted, height: 1.35),
                ),
                const SizedBox(height: 14),
                OutlinedButton.icon(
                  onPressed: () {
                    Navigator.pop(dlgCtx);
                    showSwitchToTechnicianDialog(context, isInstalled: installed);
                  },
                  icon: Icon(Icons.swap_horiz_rounded, size: 17, color: p.red),
                  label: Text(BirdeskI18n.tr(
                    'Passa a birdesk Technician',
                    'Switch to birdesk Technician',
                  )),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dlgCtx),
              child: Text(BirdeskI18n.tr('Chiudi', 'Close')),
            ),
          ],
        );
      },
    );
  }

  @override
  void onWindowClose() {
    _rotateOnReturn = true;
  }

  @override
  void onWindowMinimize() {
    _rotateOnReturn = true;
  }

  @override
  void onWindowFocus() {
    if (_rotateOnReturn && mounted) {
      _rotateOnReturn = false;
      _open();
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (!isAndroid) return;
    if (state == AppLifecycleState.paused) _rotateOnReturn = true;
    if (state == AppLifecycleState.resumed && _rotateOnReturn && mounted) {
      _rotateOnReturn = false;
      _open();
    }
  }

  @override
  void dispose() {
    if (isDesktop) windowManager.removeListener(this);
    WidgetsBinding.instance.removeObserver(this);
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _copyText(String text, String feedback) async {
    await Clipboard.setData(ClipboardData(text: text));
    if (!mounted) return;
    ScaffoldMessenger.of(context).hideCurrentSnackBar();
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(feedback)));
  }

  Widget _buildLeftCredentialsColumn(
      BuildContext context, BispedPalette p, String id, bool installed) {
    final copiedIdMsg = BirdeskI18n.tr('ID copiato.', 'ID copied.');
    final copiedPwdMsg =
        BirdeskI18n.tr('Password copiata.', 'Password copied.');
    return BispedCard(
      topAccentColor: p.red,
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            BirdeskI18n.tr('Questo desktop', 'This desktop'),
            style: TextStyle(
              fontSize: 15,
              fontWeight: FontWeight.w800,
              color: p.text,
            ),
          ),
          const SizedBox(height: 3),
          Text(
            BirdeskI18n.tr(
              'Comunica questi dati al tecnico Bisped.',
              'Share these details with your Bisped technician.',
            ),
            style: TextStyle(fontSize: 11.5, color: p.muted, height: 1.3),
          ),
          const SizedBox(height: 12),
          BispedCredentialBox(
            label: BirdeskI18n.tr('Il tuo ID', 'Your ID'),
            value: id.isEmpty ? '--- --- ---' : id,
            fontSize: 20,
            onDoubleTap:
                id.isNotEmpty ? () => _copyText(id, copiedIdMsg) : null,
            actions: [
              IconButton(
                tooltip: BirdeskI18n.tr('Copia ID', 'Copy ID'),
                visualDensity: VisualDensity.compact,
                icon: Icon(Icons.copy_rounded, size: 17, color: p.muted),
                onPressed:
                    id.isNotEmpty ? () => _copyText(id, copiedIdMsg) : null,
              ),
            ],
          ),
          const SizedBox(height: 10),
          BispedCredentialBox(
            label: BirdeskI18n.tr('Password monouso', 'One-time password'),
            value: _ready ? _password : '••••••••',
            fontSize: 19,
            onDoubleTap:
                _ready ? () => _copyText(_password, copiedPwdMsg) : null,
            actions: [
              IconButton(
                tooltip:
                    BirdeskI18n.tr('Nuova password', 'Regenerate password'),
                visualDensity: VisualDensity.compact,
                icon: Icon(Icons.refresh_rounded, size: 18, color: p.muted),
                onPressed: _busy ? null : _open,
              ),
              IconButton(
                tooltip: BirdeskI18n.tr('Copia password', 'Copy password'),
                visualDensity: VisualDensity.compact,
                icon: Icon(Icons.copy_rounded, size: 17, color: p.muted),
                onPressed:
                    _ready ? () => _copyText(_password, copiedPwdMsg) : null,
              ),
            ],
          ),
          const SizedBox(height: 10),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
            decoration: BoxDecoration(
              color: p.surfaceAlt,
              borderRadius: BorderRadius.circular(8),
              border: Border.all(
                color: _hasFixedPassword ? p.green.withOpacity(0.5) : p.border,
              ),
            ),
            child: Row(
              children: [
                Icon(
                  Icons.lock_outline_rounded,
                  size: 16,
                  color: _hasFixedPassword ? p.green : p.muted,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        BirdeskI18n.tr('Password fissa', 'Fixed password'),
                        style: TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w700,
                          color: p.text,
                        ),
                      ),
                      Text(
                        _hasFixedPassword
                            ? BirdeskI18n.tr('Attiva per accesso diretto', 'Active for direct access')
                            : BirdeskI18n.tr('Non impostata (solo monouso)', 'Not set (one-time only)'),
                        style: TextStyle(
                          fontSize: 10.5,
                          color: _hasFixedPassword ? p.green : p.muted,
                        ),
                      ),
                    ],
                  ),
                ),
                TextButton(
                  style: TextButton.styleFrom(
                    foregroundColor: p.red,
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                    minimumSize: const Size(0, 28),
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  ),
                  onPressed: _ready ? () => _openFixedPasswordDialog(context) : null,
                  child: Text(
                    _hasFixedPassword
                        ? BirdeskI18n.tr('Modifica', 'Edit')
                        : BirdeskI18n.tr('Imposta', 'Set'),
                    style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700),
                  ),
                ),
              ],
            ),
          ),
          if (isDesktop) ...[
            const SizedBox(height: 12),
            _buildDesktopServiceCard(p, installed),
          ],
        ],
      ),
    );
  }

  Widget _buildDesktopServiceCard(BispedPalette p, bool installed) {
    if (!installed && isWindows) {
      return Container(
        padding: const EdgeInsets.all(11),
        decoration: BoxDecoration(
          color: p.surfaceAlt,
          borderRadius: BorderRadius.circular(8),
          border: Border.all(color: p.redBorder),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Icon(Icons.admin_panel_settings_outlined,
                    size: 16, color: p.red),
                const SizedBox(width: 7),
                Expanded(
                  child: Text(
                    BirdeskI18n.tr(
                      'Servizio Windows (UAC)',
                      'Windows Service (UAC)',
                    ),
                    style: TextStyle(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w700,
                      color: p.text,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 4),
            Text(
              BirdeskI18n.tr(
                'Opzionale: permette il supporto su finestre amministratore e schermata di accesso.',
                'Optional: enables remote control inside UAC administrator prompts and login screens.',
              ),
              style: TextStyle(fontSize: 10.5, color: p.muted, height: 1.35),
            ),
            const SizedBox(height: 8),
            SizedBox(
              height: 30,
              child: OutlinedButton(
                style: OutlinedButton.styleFrom(
                  foregroundColor: p.text,
                  side: BorderSide(color: p.redBorder),
                  padding: const EdgeInsets.symmetric(horizontal: 10),
                ),
                onPressed: _busy ? null : () => bind.mainGotoInstall(),
                child: Text(
                  BirdeskI18n.tr('Installa servizio', 'Install service'),
                  style: const TextStyle(
                      fontSize: 11.5, fontWeight: FontWeight.w700),
                ),
              ),
            ),
          ],
        ),
      );
    }
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        color: p.surfaceAlt,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: p.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (installed && isWindows)
            Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        BirdeskI18n.tr(
                            'Avvia con Windows', 'Start with Windows'),
                        style: TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w700,
                          color: p.text,
                        ),
                      ),
                      Text(
                        _startup == 'automatic'
                            ? BirdeskI18n.tr('Pronto anche prima del login.',
                                'Ready even before sign-in.')
                            : BirdeskI18n.tr('Si avvia all’apertura di birdesk.',
                                'Starts when birdesk opens.'),
                        style: TextStyle(fontSize: 10, color: p.muted),
                      ),
                    ],
                  ),
                ),
                Switch.adaptive(
                  activeColor: p.red,
                  value: _startup == 'automatic',
                  onChanged: _busy ||
                          !['automatic', 'manual', 'disabled']
                              .contains(_startup)
                      ? null
                      : _changeStartup,
                ),
              ],
            ),
          Text(
            installed
                ? (_service
                    ? BirdeskI18n.tr(
                        'Servizio attivo · password monouso temporanea.',
                        'Service active · temporary one-time password.')
                    : BirdeskI18n.tr('Servizio installato ma non avviato.',
                        'Service installed but stopped.'))
                : BirdeskI18n.tr('Avvio immediato senza installazione.',
                    'Portable instant launch without installation.'),
            style: TextStyle(fontSize: 10.5, color: p.muted, height: 1.3),
          ),
        ],
      ),
    );
  }

  Widget _buildRightGuidanceColumn(
      BuildContext context, BispedPalette p, String id, bool online, bool installed) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        BispedCard(
          topAccentColor: p.red,
          padding: const EdgeInsets.all(18),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                BirdeskI18n.tr(
                  'ASSISTENZA REMOTA SICURA',
                  'ENCRYPTED REMOTE ASSISTANCE',
                ),
                style: TextStyle(
                  fontSize: 10,
                  fontWeight: FontWeight.w800,
                  letterSpacing: 1.1,
                  color: p.red,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                BirdeskI18n.tr(
                  'Pronto per ricevere supporto.',
                  'Ready to receive support.',
                ),
                style: TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.w800,
                  letterSpacing: -0.3,
                  color: p.text,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                BirdeskI18n.tr(
                  'Condividi ID e password solo durante una sessione concordata con un tecnico Bisped.',
                  'Share your Device ID and temporary password only with your Bisped technician.',
                ),
                style: TextStyle(fontSize: 12, color: p.muted, height: 1.4),
              ),
              const SizedBox(height: 14),
              _stepRow(
                p,
                '1',
                BirdeskI18n.tr(
                  'Copia ID e password con il pulsante qui sotto.',
                  'Copy your Device ID & password with the button below.',
                ),
              ),
              const SizedBox(height: 8),
              _stepRow(
                p,
                '2',
                BirdeskI18n.tr(
                  'Comunica le credenziali al tuo tecnico Bisped.',
                  'Send the temporary credentials to your Bisped technician.',
                ),
              ),
              const SizedBox(height: 8),
              _stepRow(
                p,
                '3',
                BirdeskI18n.tr(
                  'Autorizza la sessione: il controllo resta sempre tuo.',
                  'Approve the session: control stays in your hands.',
                ),
              ),
              const SizedBox(height: 16),
              Row(
                children: [
                  Expanded(
                    child: FilledButton.icon(
                      style: FilledButton.styleFrom(
                        backgroundColor: p.red,
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(vertical: 14),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(8),
                        ),
                      ),
                      onPressed: online
                          ? () => _copyText(
                                'birdesk · ID: $id\nPassword: $_password',
                                BirdeskI18n.tr(
                                  'ID e password copiati. Inviali solo al tecnico Bisped.',
                                  'ID & password copied. Share them with Bisped support only.',
                                ),
                              )
                          : null,
                      icon: const Icon(Icons.copy_rounded, size: 17),
                      label: Text(
                        BirdeskI18n.tr(
                            'Copia ID e password', 'Copy ID & password'),
                        style: const TextStyle(
                            fontSize: 13, fontWeight: FontWeight.w700),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(
                      foregroundColor: p.text,
                      side: BorderSide(color: p.border),
                      padding: const EdgeInsets.symmetric(
                          horizontal: 12, vertical: 14),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(8),
                      ),
                    ),
                    onPressed: _busy ? null : _open,
                    icon: const Icon(Icons.refresh_rounded, size: 16),
                    label: Text(
                      BirdeskI18n.tr('Rigenera', 'Refresh'),
                      style: const TextStyle(fontSize: 12.5),
                    ),
                  ),
                ],
              ),
              if (_error.isNotEmpty) ...[
                const SizedBox(height: 12),
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                  decoration: BoxDecoration(
                    color: p.redSoft,
                    borderRadius: BorderRadius.circular(6),
                    border: Border.all(color: p.redBorder),
                  ),
                  child: Row(
                    children: [
                      Icon(Icons.error_outline, size: 16, color: p.red),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          _error,
                          style: TextStyle(fontSize: 11.5, color: p.text),
                        ),
                      ),
                      if (!_ready && !_busy)
                        TextButton(
                          onPressed: _open,
                          child: Text(BirdeskI18n.tr('Riprova', 'Retry')),
                        ),
                    ],
                  ),
                ),
              ],
            ],
          ),
        ),
        const SizedBox(height: 10),
        BispedCard(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          backgroundColor: p.bg2,
          child: Row(
            children: [
              Icon(Icons.verified_user_outlined, size: 17, color: p.red),
              const SizedBox(width: 9),
              Expanded(
                child: Text(
                  _hasFixedPassword
                      ? BirdeskI18n.tr(
                          'Password fissa attiva per questo PC. Puoi modificarla o rimuoverla in qualsiasi momento dal pannello a sinistra.',
                          'A fixed password is active on this PC. You can change or remove it anytime from the panel on the left.',
                        )
                      : BirdeskI18n.tr(
                          'La password scade automaticamente a fine sessione o alla chiusura. Nessun accesso non autorizzato.',
                          'The session password expires when you close the app or end support. No unattended access.',
                        ),
                  style: TextStyle(fontSize: 11, color: p.muted, height: 1.35),
                ),
              ),
            ],
          ),
        ),
        if (isDesktop) ...[
          const SizedBox(height: 10),
          BispedCard(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            backgroundColor: p.surface,
            child: Row(
              children: [
                Icon(Icons.swap_horiz_rounded, size: 18, color: p.red),
                const SizedBox(width: 9),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        BirdeskI18n.tr('Devi controllare altri PC?', 'Need to control other PCs?'),
                        style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: p.text),
                      ),
                      Text(
                        BirdeskI18n.tr(
                          'Passa a Technician con un clic: rubrica, desktop remoto e SmartAssist.',
                          'Switch to Technician in one click: address book, remote control and SmartAssist.',
                        ),
                        style: TextStyle(fontSize: 10.5, color: p.muted, height: 1.3),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                OutlinedButton(
                  style: OutlinedButton.styleFrom(
                    foregroundColor: p.text,
                    side: BorderSide(color: p.borderStrong),
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                    minimumSize: const Size(0, 32),
                  ),
                  onPressed: () => showSwitchToTechnicianDialog(context, isInstalled: installed),
                  child: Text(
                    BirdeskI18n.tr('Passa a Technician', 'Switch to Technician'),
                    style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700),
                  ),
                ),
              ],
            ),
          ),
        ],
        if (isAndroid) ...[
          const SizedBox(height: 12),
          OutlinedButton.icon(
            onPressed: () => gFFI.serverModel.toggleService(),
            icon: const Icon(Icons.screen_share_outlined),
            label: Text(gFFI.serverModel.isStart
                ? BirdeskI18n.tr('Interrompi condivisione Android',
                    'Stop Android screen sharing')
                : BirdeskI18n.tr('Avvia condivisione Android',
                    'Start Android screen sharing')),
          ),
          const mobile.ConnectionManager(),
          const mobile.PermissionChecker(),
        ],
      ],
    );
  }

  Widget _stepRow(BispedPalette p, String numLabel, String text) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        Container(
          width: 22,
          height: 22,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: p.redSoft,
            borderRadius: BorderRadius.circular(5),
            border: Border.all(color: p.redBorder),
          ),
          child: Text(
            numLabel,
            style: TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w800,
              color: p.isDark ? const Color(0xFFFF7A7E) : p.red,
            ),
          ),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Text(
            text,
            style: TextStyle(fontSize: 12, color: p.text, height: 1.3),
          ),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final p = BispedPalette.of(context);
    final installed = isDesktop && bind.mainIsInstalled();
    final online = _ready &&
        _status > 0 &&
        _error.isEmpty &&
        (!isAndroid || (gFFI.serverModel.isStart && gFFI.serverModel.mediaOk));
    final statusText = !_ready
        ? BirdeskI18n.tr('Preparazione assistenza…', 'Preparing session…')
        : _connections > 0
            ? BirdeskI18n.tr('Tecnico connesso · $_connections',
                'Technician connected · $_connections')
            : online
                ? BirdeskI18n.tr('Pronto a ricevere', 'Ready to connect')
                : BirdeskI18n.tr('In attesa del server', 'Connecting to server');
    final statusColor = _connections > 0
        ? p.red
        : online
            ? p.green
            : p.amber;
    final id = gFFI.serverModel.serverId.text;

    return Material(
      color: p.bg,
      child: SafeArea(
        child: LayoutBuilder(
          builder: (context, constraints) {
            final horizontal = constraints.maxWidth >= 600;
            final headerStrip = Container(
              padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
              decoration: BoxDecoration(
                color: p.bg2,
                border: Border(bottom: BorderSide(color: p.border)),
              ),
              child: BispedBrandHeader(
                editionLabel: 'LITE',
                trailing: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    BispedStatusPill(
                      label: statusText,
                      dotColor: statusColor,
                    ),
                    const SizedBox(width: 8),
                    const BispedLangToggleButton(),
                    const SizedBox(width: 6),
                    const BispedThemeToggleButton(showLabel: false),
                    const SizedBox(width: 6),
                    Tooltip(
                      message: BirdeskI18n.tr('Opzioni', 'Options'),
                      child: InkWell(
                        borderRadius: BorderRadius.circular(6),
                        onTap: () => _openOptionsDialog(context, installed),
                        child: Container(
                          height: 28,
                          padding: const EdgeInsets.symmetric(horizontal: 8),
                          decoration: BoxDecoration(
                            color: p.surface,
                            borderRadius: BorderRadius.circular(6),
                            border: Border.all(color: p.border),
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(Icons.tune_rounded, size: 15, color: p.text),
                              if (horizontal) ...[
                                const SizedBox(width: 5),
                                Text(
                                  BirdeskI18n.tr('Opzioni', 'Options'),
                                  style: TextStyle(
                                    fontSize: 11,
                                    fontWeight: FontWeight.w700,
                                    color: p.text,
                                  ),
                                ),
                              ],
                            ],
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            );

            if (!horizontal) {
              return Column(
                children: [
                  headerStrip,
                  Expanded(
                    child: SingleChildScrollView(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          _buildLeftCredentialsColumn(
                              context, p, id, installed),
                          const SizedBox(height: 14),
                          _buildRightGuidanceColumn(context, p, id, online, installed),
                        ],
                      ),
                    ),
                  ),
                ],
              );
            }

            return Column(
              children: [
                headerStrip,
                Expanded(
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.fromLTRB(18, 16, 18, 16),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        SizedBox(
                          width: 280,
                          child: _buildLeftCredentialsColumn(
                              context, p, id, installed),
                        ),
                        const SizedBox(width: 16),
                        Expanded(
                          child: _buildRightGuidanceColumn(
                              context, p, id, online, installed),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}
