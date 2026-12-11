import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:path/path.dart' as p_path;
import 'package:path_provider/path_provider.dart';

import '../common.dart';
import '../models/platform_model.dart';
import 'birdesk_i18n.dart';
import 'bisped_ui.dart';
import 'technician_switcher.dart';

const String kBirdeskAppVersion = String.fromEnvironment(
  'BIRDESK_APP_VERSION',
  defaultValue: '2.0.0-rc.8',
);

/// Returns > 0 when [candidate] is newer than [current], 0 if equal, < 0 otherwise.
int compareBirdeskVersions(String current, String candidate) {
  final cur = _ParsedSemVer.tryParse(current);
  final cand = _ParsedSemVer.tryParse(candidate);
  if (cur == null || cand == null) return 0;

  for (var i = 0; i < 3; i++) {
    final diff = cand.core[i].compareTo(cur.core[i]);
    if (diff != 0) return diff;
  }

  if (cur.pre.isEmpty && cand.pre.isEmpty) return 0;
  if (cur.pre.isEmpty) return -1; // stable > prerelease
  if (cand.pre.isEmpty) return 1;

  final len = cur.pre.length < cand.pre.length ? cur.pre.length : cand.pre.length;
  for (var i = 0; i < len; i++) {
    final a = cand.pre[i];
    final b = cur.pre[i];
    final na = int.tryParse(a);
    final nb = int.tryParse(b);
    if (na != null && nb != null) {
      if (na != nb) return na.compareTo(nb);
    } else if (na != null) {
      return -1;
    } else if (nb != null) {
      return 1;
    } else {
      final diff = a.compareTo(b);
      if (diff != 0) return diff;
    }
  }
  return cand.pre.length.compareTo(cur.pre.length);
}

class _ParsedSemVer {
  const _ParsedSemVer(this.core, this.pre);
  final List<int> core;
  final List<String> pre;

  static _ParsedSemVer? tryParse(String raw) {
    final cleaned = raw.trim().replaceFirst(RegExp(r'^[vV]'), '');
    if (cleaned.isEmpty) return null;
    final plusIdx = cleaned.indexOf('+');
    final noBuild = plusIdx >= 0 ? cleaned.substring(0, plusIdx) : cleaned;
    final dashIdx = noBuild.indexOf('-');
    final coreStr = dashIdx >= 0 ? noBuild.substring(0, dashIdx) : noBuild;
    final preStr = dashIdx >= 0 ? noBuild.substring(dashIdx + 1) : '';
    final parts = coreStr.split('.');
    if (parts.length != 3) return null;
    final nums = <int>[];
    for (final p in parts) {
      final n = int.tryParse(p);
      if (n == null || n < 0) return null;
      nums.add(n);
    }
    final preParts = preStr.isEmpty ? const <String>[] : preStr.split('.');
    return _ParsedSemVer(nums, preParts);
  }
}

class BirdeskUpdaterController extends ChangeNotifier {
  BirdeskUpdaterController._();
  static final BirdeskUpdaterController instance = BirdeskUpdaterController._();

  bool _loaded = false;
  bool _startupScheduled = false;
  bool _autoCheckUpdates = true;
  bool _checking = false;
  BirdeskReleaseInfo? _availableUpdate;
  String? _latestCheckedVersion;
  String? _lastError;
  DateTime? _lastCheckedAt;

  bool get autoCheckUpdates => _autoCheckUpdates;
  bool get checking => _checking;
  BirdeskReleaseInfo? get availableUpdate => _availableUpdate;
  String? get latestCheckedVersion => _latestCheckedVersion;
  String? get lastError => _lastError;
  DateTime? get lastCheckedAt => _lastCheckedAt;

  Future<void> init() async {
    if (_loaded) return;
    _loaded = true;
    try {
      final dir = await getApplicationSupportDirectory();
      final f = File(p_path.join(dir.path, 'birdesk-updater.json'));
      if (await f.exists()) {
        final raw = jsonDecode(await f.readAsString());
        if (raw is Map<String, dynamic> && raw['auto_check'] is bool) {
          _autoCheckUpdates = raw['auto_check'] as bool;
          notifyListeners();
        }
      }
    } catch (_) {}
  }

  Future<void> setAutoCheckUpdates(bool value) async {
    _autoCheckUpdates = value;
    notifyListeners();
    try {
      final dir = await getApplicationSupportDirectory();
      if (!await dir.exists()) await dir.create(recursive: true);
      final f = File(p_path.join(dir.path, 'birdesk-updater.json'));
      await f.writeAsString(jsonEncode({'auto_check': value}));
    } catch (_) {}
  }

  void scheduleStartupCheck(String edition) {
    if (_startupScheduled) return;
    _startupScheduled = true;
    init().then((_) {
      if (!_autoCheckUpdates) return;
      Timer(const Duration(seconds: 3), () {
        checkForUpdates(edition: edition, silent: true);
      });
    });
  }

  Future<void> checkForUpdates({required String edition, bool silent = false}) async {
    await init();
    if (_checking) return;
    _checking = true;
    if (!silent) _lastError = null;
    notifyListeners();
    try {
      final release = await fetchLatestEditionRelease(edition);
      _latestCheckedVersion = release.version;
      _lastCheckedAt = DateTime.now();
      _availableUpdate = compareBirdeskVersions(kBirdeskAppVersion, release.version) > 0
          ? release
          : null;
      _lastError = null;
    } catch (e) {
      if (!silent) {
        _lastError = e.toString();
      }
    } finally {
      _checking = false;
      notifyListeners();
    }
  }
}

class BirdeskUpdatePanel extends StatefulWidget {
  const BirdeskUpdatePanel({super.key, required this.edition});

  final String edition;

  @override
  State<BirdeskUpdatePanel> createState() => _BirdeskUpdatePanelState();
}

class _BirdeskUpdatePanelState extends State<BirdeskUpdatePanel> {
  final BirdeskUpdaterController _ctrl = BirdeskUpdaterController.instance;

  @override
  void initState() {
    super.initState();
    _ctrl.addListener(_onChanged);
    _ctrl.init();
  }

  @override
  void dispose() {
    _ctrl.removeListener(_onChanged);
    super.dispose();
  }

  void _onChanged() {
    if (mounted) setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    final p = BispedPalette.of(context);
    final avail = _ctrl.availableUpdate;
    final installed = isDesktop && bind.mainIsInstalled();
    final editionName = widget.edition == 'lite' ? 'birdesk Lite' : 'birdesk Technician';

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          BirdeskI18n.tr('Aggiornamento $editionName', 'Update $editionName'),
          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800, color: p.text),
        ),
        const SizedBox(height: 4),
        Text(
          BirdeskI18n.tr(
            'Versione installata: $kBirdeskAppVersion',
            'Installed version: $kBirdeskAppVersion',
          ),
          style: TextStyle(fontSize: 12.5, color: p.muted, fontFamily: 'monospace'),
        ),
        const SizedBox(height: 12),
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: avail != null ? p.redSoft : p.surfaceAlt,
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: avail != null ? p.redBorder : p.border),
          ),
          child: Row(
            children: [
              Icon(
                avail != null ? Icons.system_update_alt_rounded : Icons.verified_outlined,
                size: 20,
                color: avail != null ? p.red : p.green,
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      avail != null
                          ? BirdeskI18n.tr(
                              'Nuova versione disponibile: ${avail.version}',
                              'New version available: ${avail.version}',
                            )
                          : (_ctrl.latestCheckedVersion != null
                              ? BirdeskI18n.tr(
                                  '$editionName è aggiornato all’ultima versione disponibile (${_ctrl.latestCheckedVersion}).',
                                  '$editionName is up to date (${_ctrl.latestCheckedVersion}).',
                                )
                              : BirdeskI18n.tr(
                                  'Controlla se sono disponibili nuovi aggiornamenti su rd.bisped.net.',
                                  'Check rd.bisped.net for newer releases.',
                                )),
                      style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: p.text),
                    ),
                    if (_ctrl.lastError != null) ...[
                      const SizedBox(height: 4),
                      Text(
                        BirdeskI18n.tr(
                          'Errore verifica: ${_ctrl.lastError}',
                          'Check error: ${_ctrl.lastError}',
                        ),
                        style: TextStyle(fontSize: 11, color: p.red),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 10),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          dense: true,
          activeColor: p.red,
          value: _ctrl.autoCheckUpdates,
          onChanged: _ctrl.setAutoCheckUpdates,
          title: Text(
            BirdeskI18n.tr(
              'Controlla aggiornamenti automaticamente all’avvio',
              'Automatically check for updates on startup',
            ),
            style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: p.text),
          ),
          subtitle: Text(
            BirdeskI18n.tr(
              'Verifica da https://rd.bisped.net con controllo integrità SHA-256.',
              'Checks https://rd.bisped.net with SHA-256 verification.',
            ),
            style: TextStyle(fontSize: 11, color: p.muted),
          ),
        ),
        const SizedBox(height: 10),
        Wrap(
          spacing: 10,
          runSpacing: 8,
          children: [
            OutlinedButton.icon(
              onPressed: _ctrl.checking
                  ? null
                  : () => _ctrl.checkForUpdates(edition: widget.edition),
              icon: _ctrl.checking
                  ? const SizedBox(
                      width: 14,
                      height: 14,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.refresh_rounded, size: 17),
              label: Text(BirdeskI18n.tr('Verifica aggiornamenti', 'Check for updates')),
            ),
            if (avail != null)
              FilledButton.icon(
                style: FilledButton.styleFrom(backgroundColor: p.red, foregroundColor: Colors.white),
                onPressed: () => showBirdeskVerifiedInstallDialog(
                  context,
                  edition: widget.edition,
                  isInstalled: installed,
                  preloadedRelease: avail,
                ),
                icon: const Icon(Icons.download_rounded, size: 17),
                label: Text(BirdeskI18n.tr(
                  'Aggiorna alla ${avail.version}',
                  'Update to ${avail.version}',
                )),
              ),
          ],
        ),
      ],
    );
  }
}
