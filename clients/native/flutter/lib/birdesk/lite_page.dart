import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:window_manager/window_manager.dart';
import '../common.dart';
import '../models/platform_model.dart';
import '../mobile/pages/server_page.dart' as mobile;
import 'access_state.dart';
import 'account_panel.dart';
import 'birdesk_i18n.dart';
import 'birdesk_updater.dart';
import 'bisped_ui.dart';
import 'manual.dart';
import 'relay_settings.dart';
import 'technician_switcher.dart';
import 'unattended_access_panel.dart';

/// The Lite screen uses only native receive/service functions. No remote ID field exists.
class BirdeskLitePage extends StatefulWidget {
  const BirdeskLitePage({super.key});
  @override
  State<BirdeskLitePage> createState() => _BirdeskLitePageState();
}

class _BirdeskLitePageState extends State<BirdeskLitePage>
    with WindowListener, WidgetsBindingObserver {
  final BirdeskUpdaterController _updater = BirdeskUpdaterController.instance;
  Timer? _timer;
  bool _rotateOnReturn = false;
  bool _opened = false;
  final _temporary = TemporaryPassword();
  bool _polling = false,
      _busy = false,
      _service = false;
  FixedPasswordState _fixed = FixedPasswordState.unknown;
  bool get _hasFixedPassword => _fixed == FixedPasswordState.active;
  bool get _ready => _temporary.available;
  String get _password => _temporary.value;
  String _error = '';
  int _status = 0, _connections = 0;

  @override
  void initState() {
    super.initState();
    if (isDesktop) windowManager.addListener(this);
    WidgetsBinding.instance.addObserver(this);
    if (isAndroid) gFFI.serverModel.checkAndroidPermission();
    gFFI.serverModel.fetchID();
    _updater.addListener(_onUpdaterChanged);
    _updater.scheduleStartupCheck('lite');
    _open();
    _timer = Timer.periodic(const Duration(seconds: 1), (_) => _refresh());
  }

  void _onUpdaterChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _open() async {
    if (_busy) return;
    final revision = _temporary.invalidate();
    setState(() {
      _busy = true;
      _opened = false;
      _error = '';
      _status = 0;
      _connections = 0;
    });
    // The local service may still be starting. A displayed password is always an ACKed one.
    for (var attempt = 0; attempt < 8 && mounted; attempt++) {
      if (revision != _temporary.revision) return;
      try {
        final password = await bind.mainBirdeskOpenAssistance();
        if (!mounted || revision != _temporary.revision) return;
        if (!_temporary.accept(revision, password)) throw StateError('Empty code');
        setState(() {
          _opened = true;
          _busy = false;
        });
        await _refresh();
        return;
      } catch (_) {
        await Future<void>.delayed(const Duration(milliseconds: 600));
      }
    }
    if (mounted && revision == _temporary.revision) {
      setState(() {
        _busy = false;
        _fixed = FixedPasswordState.unknown;
        _error = BirdeskI18n.tr(
          'Il servizio non risponde. Riprova ad avviare l’assistenza.',
          'The background service is not responding. Try starting assistance again.',
        );
      });
    }
  }

  Future<void> _refresh() async {
    if (_polling || !_opened || _busy || _rotateOnReturn || !mounted) return;
    final revision = _temporary.revision;
    _polling = true;
    try {
      await gFFI.serverModel.fetchID();
      if (isAndroid) mobile.checkService();
      final status =
          jsonDecode(await bind.mainGetConnectStatus()) as Map<String, dynamic>;
      final service = await bind.mainGetCommon(key: 'birdesk-service-running');
      final fixed = FixedPasswordState.parse(
          await bind.mainGetCommon(key: 'birdesk-fixed-state'));
      final password = await bind.mainBirdeskTemporaryPassword();
      if (!mounted || revision != _temporary.revision) return;
      if (!_temporary.accept(revision, password)) throw StateError('Empty code');
      setState(() {
        _status = (status['status_num'] as num?)?.toInt() ?? 0;
        _connections = isAndroid
            ? gFFI.serverModel.clients
                .where((client) => client.authorized && !client.disconnected)
                .length
            : (status['video_conn_count'] as num?)?.toInt() ?? 0;
        _service = service == 'true';
        _fixed = fixed;
        _error = '';
      });
    } catch (_) {
      if (mounted && revision == _temporary.revision) {
        setState(() {
          _temporary.invalidate();
          _status = 0;
          _connections = 0;
          _fixed = FixedPasswordState.unknown;
          _service = false;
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

  Future<void> _openOptionsDialog(BuildContext context, bool installed,
      {int initialSection = 0}) async {
    final p = BispedPalette.of(context);
    final relayInfo = bind.mainGetCommonSync(key: 'birdesk-relay-server');
    var section = initialSection;

    await showManualDialog<void>(
      topic: () => ManualTopic.liteOption(section),
      context: context,
      builder: (dlgCtx) => StatefulBuilder(
        builder: (dlgCtx, setDlgState) {
          final curLang = BirdeskI18n.langCode;
          final isDark = BispedPalette.of(dlgCtx).isDark;

          Widget navItem(int idx, IconData icon, String label) {
            final selected = section == idx;
            return InkWell(
              onTap: () => setDlgState(() => section = idx),
              borderRadius: BorderRadius.circular(6),
              child: Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
                decoration: BoxDecoration(
                  color: selected ? p.redSoft : Colors.transparent,
                  borderRadius: BorderRadius.circular(6),
                ),
                child: Row(
                  children: [
                    Icon(icon, size: 17, color: selected ? p.red : p.muted),
                    const SizedBox(width: 9),
                    Expanded(
                      child: Text(
                        label,
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight:
                              selected ? FontWeight.w700 : FontWeight.w500,
                          color: selected ? p.red : p.text,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            );
          }

          Widget buildBody() {
            switch (section) {
              case 0:
                return BirdeskUnattendedAccessPanel(
                    onChanged: () => _opened ? _refresh() : _open());
              case 1:
                return const BirdeskAccountPanel();
              case 2:
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      BirdeskI18n.tr(
                        'Passa a birdesk Technician',
                        'Switch to birdesk Technician',
                      ),
                      style: TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w800,
                          color: p.text),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      BirdeskI18n.tr(
                        'Technician permette di controllare altri computer, usare la Rubrica sincronizzata e aprire SmartAssist. Dopo il passaggio verifica ID e accesso non presidiato.',
                        'Technician lets you control other computers and use the synced address book and SmartAssist. Check the ID and unattended access after switching.',
                      ),
                      style:
                          TextStyle(fontSize: 12.5, color: p.muted, height: 1.4),
                    ),
                    const SizedBox(height: 16),
                    FilledButton.icon(
                      style: FilledButton.styleFrom(
                        backgroundColor: p.red,
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(vertical: 12),
                      ),
                      onPressed: () {
                        Navigator.pop(dlgCtx);
                        showSwitchToTechnicianDialog(context,
                            isInstalled: installed);
                      },
                      icon: const Icon(Icons.swap_horiz_rounded, size: 18),
                      label: Text(BirdeskI18n.tr(
                        'Passa a Technician ora',
                        'Switch to Technician now',
                      )),
                    ),
                  ],
                );
              case 3:
                return const BirdeskUpdatePanel(edition: 'lite');
              default:
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      BirdeskI18n.tr('Impostazioni generali', 'General settings'),
                      style: TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w800,
                          color: p.text),
                    ),
                    const SizedBox(height: 12),
                    Text(
                      BirdeskI18n.tr(
                          'Lingua / Language', 'Language / Lingua'),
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
                                    await BirdeskI18n.setLanguage('it');
                                    setDlgState(() {});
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
                                    await BirdeskI18n.setLanguage('en');
                                    setDlgState(() {});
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
                                  label:
                                      Text(BirdeskI18n.tr('Scuro', 'Dark')),
                                )
                              : OutlinedButton.icon(
                                  onPressed: () {
                                    MyTheme.changeDarkMode(ThemeMode.dark);
                                    setDlgState(() {});
                                  },
                                  icon: const Icon(Icons.dark_mode_outlined,
                                      size: 16),
                                  label:
                                      Text(BirdeskI18n.tr('Scuro', 'Dark')),
                                ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: !isDark
                              ? FilledButton.icon(
                                  onPressed: () {},
                                  icon: const Icon(Icons.light_mode_outlined,
                                      size: 16),
                                  label:
                                      Text(BirdeskI18n.tr('Chiaro', 'Light')),
                                )
                              : OutlinedButton.icon(
                                  onPressed: () {
                                    MyTheme.changeDarkMode(ThemeMode.light);
                                    setDlgState(() {});
                                  },
                                  icon: const Icon(Icons.light_mode_outlined,
                                      size: 16),
                                  label:
                                      Text(BirdeskI18n.tr('Chiaro', 'Light')),
                                ),
                        ),
                      ],
                    ),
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
                      padding: const EdgeInsets.symmetric(
                          horizontal: 10, vertical: 8),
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
                    RelaySettings(
                      managed: bind.mainGetCommonSync(key: 'birdesk-relay-fingerprint').isNotEmpty,
                    ),
                  ],
                );
            }
          }

          return AlertDialog(
            contentPadding: EdgeInsets.zero,
            titlePadding: const EdgeInsets.fromLTRB(20, 16, 20, 12),
            title: Row(
              children: [
                Icon(Icons.tune_rounded, size: 20, color: p.red),
                const SizedBox(width: 8),
                Text(BirdeskI18n.tr(
                    'Opzioni · birdesk Lite', 'Options · birdesk Lite')),
              ],
            ),
            content: SizedBox(
              width: 630,
              height: 420,
              child: Container(
                decoration: BoxDecoration(
                  border: Border(
                    top: BorderSide(color: p.border),
                    bottom: BorderSide(color: p.border),
                  ),
                ),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Container(
                      width: 190,
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: p.surfaceAlt,
                        border: Border(right: BorderSide(color: p.border)),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          navItem(
                            0,
                            Icons.lock_outline_rounded,
                            BirdeskI18n.tr(
                                'Accesso non presidiato', 'Unattended access'),
                          ),
                          navItem(
                            1,
                            Icons.person_outline_rounded,
                            'Account',
                          ),
                          navItem(
                            2,
                            Icons.swap_horiz_rounded,
                            BirdeskI18n.tr(
                                'Passa a Technician', 'Switch to Technician'),
                          ),
                          navItem(
                            3,
                            Icons.system_update_alt_rounded,
                            BirdeskI18n.tr('Aggiornamento', 'Update'),
                          ),
                          navItem(
                            4,
                            Icons.settings_outlined,
                            BirdeskI18n.tr('Generali', 'General'),
                          ),
                        ],
                      ),
                    ),
                    Expanded(
                      child: SingleChildScrollView(
                        padding: const EdgeInsets.all(18),
                        child: buildBody(),
                      ),
                    ),
                  ],
                ),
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
      ),
    );
  }

  @override
  void onWindowClose() {
    if (!mounted || _rotateOnReturn) return;
    _rotateOnReturn = true;
    setState(() {
      _temporary.invalidate();
      _opened = false;
      _busy = false;
    });
    // Closing to the tray leaves the receiver alive. Request rotation now,
    // and require a fresh acknowledged code when the window is reopened.
    unawaited(bind.mainUpdateTemporaryPassword().catchError((_) {}));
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
    _updater.removeListener(_onUpdaterChanged);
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
    final unattendedActive = _hasFixedPassword && (!isWindows || (installed && _service));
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
              'Comunica questi dati al tecnico che hai contattato.',
              'Share these details with the technician you contacted.',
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
          const SizedBox(height: 12),
          InkWell(
            borderRadius: BorderRadius.circular(8),
            onTap: () => _openOptionsDialog(context, installed, initialSection: 0),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
              decoration: BoxDecoration(
                color: p.surfaceAlt,
                borderRadius: BorderRadius.circular(8),
                border: Border.all(
                  color: unattendedActive ? p.green.withOpacity(0.45) : p.border,
                ),
              ),
              child: Row(
                children: [
                  Container(
                    width: 8,
                    height: 8,
                    decoration: BoxDecoration(
                      color: _hasFixedPassword
                          ? (unattendedActive ? p.green : p.amber)
                          : (_service ? p.green : p.muted),
                      shape: BoxShape.circle,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      !_fixed.canChange || _fixed == FixedPasswordState.invalid ||
                          _fixed == FixedPasswordState.inactive
                          ? BirdeskI18n.tr(
                              'Verifica password e servizio in Opzioni',
                              'Check password and service in Options')
                          : _hasFixedPassword
                          ? (isWindows && installed && !_service
                              ? BirdeskI18n.tr(
                                  'Servizio Windows fermo · Clicca per avviare in Opzioni',
                                  'Windows service stopped · Click to start in Options',
                                )
                              : BirdeskI18n.tr(
                                  installed
                                      ? 'Accesso non presidiato attivo'
                                      : 'Password fissa attiva (installa servizio in Opzioni)',
                                  installed
                                      ? 'Unattended access active'
                                      : 'Fixed password active (service optional)',
                                ))
                          : BirdeskI18n.tr(
                              'Supporto su richiesta · Configura in Opzioni',
                              'On-demand support · Configure in Options',
                            ),
                      style: TextStyle(fontSize: 11, color: p.text, fontWeight: FontWeight.w600),
                    ),
                  ),
                  Icon(Icons.chevron_right_rounded, size: 16, color: p.muted),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildRightGuidanceColumn(
      BuildContext context, BispedPalette p, String id, bool online, bool installed) {
    final availUpdate = _updater.availableUpdate;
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
                  'Condividi ID e password solo per una sessione che hai richiesto.',
                  'Only share your ID and temporary password for a session you requested.',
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
                  'Comunica i dati al tecnico che hai contattato.',
                  'Give the temporary details to the technician you contacted.',
                ),
              ),
              const SizedBox(height: 8),
              _stepRow(
                p,
                '3',
                BirdeskI18n.tr(
                  'Il tecnico può collegarsi con il codice, senza un’altra conferma.',
                  'The technician can connect with the code without further approval.',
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
                      onPressed: online && id.isNotEmpty
                          ? () => _copyText(
                                'birdesk · ID: $id\nPassword: $_password',
                                BirdeskI18n.tr(
                                  'ID e password copiati. Inviali solo al tecnico che hai contattato.',
                                  'ID and password copied. Share them only with the technician you contacted.',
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
                          'Password fissa attiva per questo PC. Gestiscila in qualsiasi momento da Opzioni.',
                          'A fixed password is active on this PC. Manage it anytime in Options.',
                        )
                      : BirdeskI18n.tr(
                          'Il codice cambia all’accesso e alla riapertura. Per invalidarlo subito premi Rigenera. Ridurre a icona non lo cambia.',
                          'The code changes on connection and reopening. Select Refresh to replace it now. Minimizing keeps the same code.',
                        ),
                  style: TextStyle(fontSize: 11, color: p.muted, height: 1.35),
                ),
              ),
            ],
          ),
        ),
        if (availUpdate != null) ...[
          const SizedBox(height: 10),
          BispedCard(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
            backgroundColor: p.redSoft,
            borderColor: p.redBorder,
            child: Row(
              children: [
                Icon(Icons.system_update_alt_rounded, size: 17, color: p.red),
                const SizedBox(width: 9),
                Expanded(
                  child: Text(
                    BirdeskI18n.tr(
                      'Nuova versione ${availUpdate.version} disponibile.',
                      'New version ${availUpdate.version} available.',
                    ),
                    style: TextStyle(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w700,
                        color: p.text),
                  ),
                ),
                FilledButton(
                  style: FilledButton.styleFrom(
                    backgroundColor: p.red,
                    foregroundColor: Colors.white,
                    padding:
                        const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                    minimumSize: const Size(0, 28),
                  ),
                  onPressed: () => showBirdeskVerifiedInstallDialog(
                    context,
                    edition: 'lite',
                    isInstalled: installed,
                    preloadedRelease: availUpdate,
                  ),
                  child: Text(
                    BirdeskI18n.tr('Aggiorna', 'Update'),
                    style: const TextStyle(fontSize: 11.5),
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
    final statusText = !_ready && _error.isNotEmpty
        ? BirdeskI18n.tr('Ricevitore non disponibile', 'Receiver unavailable')
        : !_ready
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
                    if (!isDesktop) ...[
                      const BispedLangToggleButton(),
                      const SizedBox(width: 6),
                      const BispedThemeToggleButton(showLabel: false),
                      const SizedBox(width: 6),
                    ],
                    Tooltip(
                      message: BirdeskI18n.tr('Opzioni', 'Options'),
                      child: InkWell(
                        borderRadius: BorderRadius.circular(6),
                        onTap: () => _openOptionsDialog(context, installed),
                        child: Container(
                          height: 28,
                          padding: const EdgeInsets.symmetric(horizontal: 10),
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
                          _buildRightGuidanceColumn(
                              context, p, id, online, installed),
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
