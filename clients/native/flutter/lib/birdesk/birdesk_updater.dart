import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:path/path.dart' as p_path;
import 'package:path_provider/path_provider.dart';

import '../common.dart';
import '../models/platform_model.dart';
import 'birdesk_i18n.dart';
import 'birdesk_version.dart';
import 'bisped_ui.dart';
import 'technician_switcher.dart';

export 'birdesk_version.dart';

Future<Map<String, dynamic>> _readUpdatePreferences(File file) async {
  if (!await file.exists()) return {};
  final preferences = jsonDecode(await file.readAsString());
  if (preferences is! Map<String, dynamic>) {
    throw const FormatException('Invalid Birdesk update preferences.');
  }
  return preferences;
}

Future<void> saveBirdeskUpdatePreference(File file, bool value) async {
  final preferences = await _readUpdatePreferences(file);
  preferences['auto_check'] = value;
  await file.parent.create(recursive: true);
  final temp =
      File('${file.path}.$pid.${DateTime.now().microsecondsSinceEpoch}.tmp');
  await temp.create(exclusive: true);
  try {
    await temp.writeAsString(jsonEncode(preferences), flush: true);
    await temp.rename(file.path);
  } finally {
    if (await temp.exists()) await temp.delete();
  }
}

class BirdeskUpdaterController extends ChangeNotifier {
  BirdeskUpdaterController._();
  static final BirdeskUpdaterController instance = BirdeskUpdaterController._();

  Future<void>? _loading;
  bool _startupScheduled = false;
  bool _autoCheckUpdates = true;
  bool _savingPreference = false;
  bool _preferenceError = false;
  bool _checking = false;
  BirdeskReleaseInfo? _availableUpdate;
  String? _latestCheckedVersion;
  String? _lastError;
  DateTime? _lastCheckedAt;

  bool get autoCheckUpdates => _autoCheckUpdates;
  bool get savingPreference => _savingPreference;
  bool get preferenceError => _preferenceError;
  bool get checking => _checking;
  BirdeskReleaseInfo? get availableUpdate => _availableUpdate;
  String? get latestCheckedVersion => _latestCheckedVersion;
  String? get lastError => _lastError;
  DateTime? get lastCheckedAt => _lastCheckedAt;

  Future<void> init() => _loading ??= _readPreferences();

  Future<File> _preferencesFile() async {
    final dir = await getApplicationSupportDirectory();
    return File(p_path.join(dir.path, 'birdesk-updater.json'));
  }

  Future<void> _readPreferences() async {
    try {
      final raw = await _readUpdatePreferences(await _preferencesFile());
      _autoCheckUpdates = raw['auto_check'] as bool? ?? true;
    } catch (_) {
      _autoCheckUpdates = false;
      _preferenceError = true;
    }
    notifyListeners();
  }

  Future<void> setAutoCheckUpdates(bool value) async {
    await init();
    if (_savingPreference) return;
    final previous = _autoCheckUpdates;
    _savingPreference = true;
    _autoCheckUpdates = value;
    notifyListeners();
    try {
      await saveBirdeskUpdatePreference(await _preferencesFile(), value);
      _preferenceError = false;
    } catch (_) {
      _autoCheckUpdates = previous;
      _preferenceError = true;
    } finally {
      _savingPreference = false;
      notifyListeners();
    }
  }

  void scheduleStartupCheck(String edition) {
    if (_startupScheduled) return;
    _startupScheduled = true;
    init().then((_) {
      if (!_autoCheckUpdates) return;
      Timer(const Duration(seconds: 3), () {
        if (!_autoCheckUpdates || _lastCheckedAt != null) return;
        checkForUpdates(edition: edition, silent: true);
      });
    });
  }

  Future<void> checkForUpdates(
      {required String edition, bool silent = false}) async {
    await init();
    if (_checking) return;
    _checking = true;
    if (!silent) _lastError = null;
    notifyListeners();
    try {
      final release = await fetchLatestEditionRelease(edition);
      _latestCheckedVersion = release.version;
      _lastCheckedAt = DateTime.now();
      _availableUpdate =
          compareBirdeskVersions(kBirdeskAppVersion, release.version) > 0
              ? release
              : null;
      _lastError = null;
    } catch (e) {
      if (!silent) {
        _availableUpdate = null;
        _latestCheckedVersion = null;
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
    final failed = _ctrl.lastError != null;
    final checked = _ctrl.latestCheckedVersion != null;
    final installed = isDesktop && bind.mainIsInstalled();
    final editionName =
        widget.edition == 'lite' ? 'birdesk Lite' : 'birdesk Technician';

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          BirdeskI18n.tr('Aggiornamento $editionName', 'Update $editionName'),
          style: TextStyle(
              fontSize: 16, fontWeight: FontWeight.w800, color: p.text),
        ),
        const SizedBox(height: 4),
        Text(
          BirdeskI18n.tr(
            'Versione in uso: $kBirdeskAppVersion',
            'Running version: $kBirdeskAppVersion',
          ),
          style: TextStyle(
              fontSize: 12.5, color: p.muted, fontFamily: 'monospace'),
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
                failed
                    ? Icons.error_outline
                    : avail != null
                        ? Icons.system_update_alt_rounded
                        : checked
                            ? Icons.verified_outlined
                            : Icons.update,
                size: 20,
                color: failed || avail != null
                    ? p.red
                    : checked
                        ? p.green
                        : p.muted,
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
                                  'Nessun aggiornamento disponibile. Versione pubblicata: ${_ctrl.latestCheckedVersion}.',
                                  'No updates available. Published version: ${_ctrl.latestCheckedVersion}.',
                                )
                              : BirdeskI18n.tr(
                                  'Controlla se sono disponibili nuovi aggiornamenti su rd.bisped.net.',
                                  'Check rd.bisped.net for newer releases.',
                                )),
                      style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w600,
                          color: p.text),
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
          onChanged: _ctrl.savingPreference ? null : _ctrl.setAutoCheckUpdates,
          title: Text(
            BirdeskI18n.tr(
              'Controlla aggiornamenti automaticamente all’avvio',
              'Automatically check for updates on startup',
            ),
            style: TextStyle(
                fontSize: 12.5, fontWeight: FontWeight.w600, color: p.text),
          ),
          subtitle: Text(
            BirdeskI18n.tr(
              'Il controllo consulta rd.bisped.net. Per scaricare e installare serve la tua conferma.',
              'Checks rd.bisped.net. Downloads and installations require your confirmation.',
            ),
            style: TextStyle(fontSize: 11, color: p.muted),
          ),
        ),
        if (_ctrl.preferenceError)
          Text(
            BirdeskI18n.tr(
              'Impossibile leggere o salvare la preferenza in birdesk-updater.json. Puoi comunque verificare gli aggiornamenti manualmente.',
              'Could not read or save birdesk-updater.json. Manual update checks are still available.',
            ),
            style: TextStyle(fontSize: 11, color: p.red),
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
              label: Text(BirdeskI18n.tr(
                  'Verifica aggiornamenti', 'Check for updates')),
            ),
            if (avail != null)
              FilledButton.icon(
                style: FilledButton.styleFrom(
                    backgroundColor: p.red, foregroundColor: Colors.white),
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
