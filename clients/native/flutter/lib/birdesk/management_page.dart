import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:file_picker/file_picker.dart';
import 'package:http/http.dart' as http;
import 'package:desktop_webview_window/desktop_webview_window.dart';
import 'package:flutter/material.dart';
import 'package:path/path.dart' as path;
import 'package:path_provider/path_provider.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:webview_flutter/webview_flutter.dart';
import '../common.dart';
import 'birdesk_i18n.dart';
import '../desktop/pages/desktop_setting_page.dart';
import '../models/platform_model.dart';
import '../mobile/pages/home_page.dart';
import 'management_policy.dart';
import 'manual.dart';
import 'smartassist_desktop.dart';
import 'technician_switcher.dart' show kDefaultBirdeskOrigin;

Webview? _managementWindow;
Uri? _managementOrigin;
bool _openingManagement = false;
String? _webDataPath;

Future<void> closeBirdeskManagement() async {
  _managementWindow?.close();
  _managementWindow = null;
  try {
    if (Platform.isAndroid) {
      await WebViewCookieManager().clearCookies();
    } else if (_webDataPath != null) {
      await WebviewWindow.clearAll(userDataFolderWindows: _webDataPath!);
    }
  } catch (_) {
    // Native logout revokes authentication; a cache error must not prevent logout.
  }
}

bool _downloading = false;

Future<void> _exportFile(BuildContext context, String url, String name) async {
  if (_downloading) return;
  _downloading = true;
  final client = http.Client();
  Directory? staging;
  try {
    final policy = _policy();
    final token = _nativeToken();
    if (policy.exportFilename(url) != name || token.isEmpty)
      throw StateError('Authentication required');
    final request = http.Request('GET', Uri.parse(url))
      ..followRedirects = false;
    request.headers['Authorization'] = 'Bearer $token';
    final response =
        await client.send(request).timeout(const Duration(seconds: 20));
    if (response.statusCode != 200 ||
        (response.contentLength ?? 0) > 25 * 1024 * 1024)
      throw StateError('Export unavailable');
    final data = BytesBuilder(copy: false);
    await for (final chunk
        in response.stream.timeout(const Duration(seconds: 20))) {
      if (data.length + chunk.length > 25 * 1024 * 1024)
        throw StateError('Export too large');
      data.add(chunk);
    }
    if (Platform.isAndroid) {
      final support = await getApplicationSupportDirectory();
      final tempDir = await Directory(path.join(support.path, 'birdesk'))
          .create(recursive: true)
          .then((dir) => dir.createTemp('export-'));
      staging = tempDir;
      final source = File(path.join(tempDir.path, name));
      await source.writeAsBytes(data.takeBytes(), flush: true);
      gFFI.ffiModel.beginAndroidDocumentPicker();
      try {
        final saved = await gFFI
            .invokeMethodWithResult<bool>('export_file', {'path': source.path});
        if (saved == true && context.mounted)
          _message(
              context,
              BirdeskI18n.tr(
                'File salvato nella destinazione scelta.',
                'File saved to the selected destination.',
              ));
      } finally {
        gFFI.ffiModel.endAndroidDocumentPicker();
      }
    } else {
      final destination = await FilePicker.platform.saveFile(
          dialogTitle:
              BirdeskI18n.tr('Esporta da birdesk', 'Export from birdesk'),
          fileName: name,
          type: FileType.custom,
          allowedExtensions: [name.endsWith('.csv') ? 'csv' : 'xml']);
      if (destination != null) {
        await File(destination).writeAsBytes(data.takeBytes(), flush: true);
        if (context.mounted)
          _message(
              context,
              BirdeskI18n.tr(
                'File salvato nella destinazione scelta.',
                'File saved to the selected destination.',
              ));
      }
    }
  } catch (_) {
    if (context.mounted)
      _message(
          context,
          BirdeskI18n.tr(
            'Esportazione non riuscita. Verifica accesso, permessi e connessione.',
            'Export failed. Verify sign-in status, folder permissions, and network connection.',
          ));
  } finally {
    client.close();
    if (staging != null) {
      try {
        await staging.delete(recursive: true);
      } catch (_) {}
    }
    _downloading = false;
  }
}

String _nativeToken() => bind.mainGetLocalOption(key: 'access_token');
bool _isVpsRelayOnly() =>
    bind.mainGetCommonSync(key: 'birdesk-vps-relay-only') == 'true';
BirdeskManagementPolicy _policy() => BirdeskManagementPolicy(
    bind.mainGetCommonSync(key: 'birdesk-management-url'));

bool _shouldUseVpsSso(BirdeskManagementPolicy policy, String token) {
  if (_isVpsRelayOnly() || token.isEmpty) return false;
  final rawApi = bind.mainGetCommonSync(key: 'birdesk-api-server').trim();
  if (rawApi.isEmpty) return false;
  final apiUri = Uri.tryParse(rawApi);
  if (apiUri == null) return false;
  return apiUri.scheme == policy.origin.scheme &&
      apiUri.host.toLowerCase() == policy.origin.host.toLowerCase() &&
      apiUri.port == policy.origin.port;
}

Future<bool> _probeStoreReachable(Uri origin) async {
  final client = http.Client();
  try {
    final request = http.Request('GET', origin.resolve('/healthz'))
      ..followRedirects = false;
    final resp = await client.send(request).timeout(const Duration(seconds: 3));
    if (resp.statusCode != 200) return false;
    final body = await resp.stream.bytesToString().timeout(const Duration(seconds: 3));
    final status = jsonDecode(body);
    return status is Map && status['ok'] == true &&
        (status['service'] == 'smartassist-store' || status['runtime'] == 'rust-monolith');
  } catch (_) {
    return false;
  } finally {
    client.close();
  }
}

void _message(BuildContext context, String message) {
  showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
              title: const Text('birdesk · SmartAssist'),
              content: Text(message),
              actions: [
                TextButton(
                    onPressed: () => Navigator.pop(context),
                    child: Text(BirdeskI18n.tr('Chiudi', 'Close')))
              ]));
}

/// Probe reachability of a normalized SmartAssist Store `/healthz` endpoint.
Future<bool> probeSmartAssistEndpoint(String rawUrl) async {
  try {
    final normalized = BirdeskManagementPolicy.normalizeInputUrl(rawUrl);
    final policy = BirdeskManagementPolicy(normalized);
    return await _probeStoreReachable(policy.origin);
  } catch (_) {
    return false;
  }
}

/// Clear stored SmartAssist WebView session data (cookies/cache) on desktop.
Future<bool> clearBirdeskWebViewSession() async {
  _managementWindow?.close();
  _managementWindow = null;
  if (_webDataPath == null) {
    try {
      final support = await getApplicationSupportDirectory();
      _webDataPath = path.join(support.path, 'birdesk', 'SmartAssist-WebView');
    } catch (_) {
      return false;
    }
  }
  final dir = Directory(_webDataPath!);
  if (!await dir.exists()) return false;
  try {
    await dir.delete(recursive: true);
    return true;
  } catch (_) {
    return false;
  }
}

Future<bool> _showDesktopHelp(BuildContext context,
    {required bool repair}) async {
  final tr = BirdeskI18n.tr;
  final download = Uri.parse('$kDefaultBirdeskOrigin/#downloads');
  return await showDialog<bool>(
        context: context,
        builder: (dialog) => AlertDialog(
          scrollable: true,
          title: Text(repair
              ? tr('SmartAssist non si apre', 'SmartAssist could not open')
              : tr('Installa SmartAssist', 'Install SmartAssist')),
          content: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 430),
            child: Text(
              repair
                  ? tr(
                      'Apri SmartAssist dal menu Start di Windows. Se il servizio è fermo, scegli “Avvia servizio SmartAssist”. Se l’app non parte, ripeti il setup della stessa installazione.\n\nSe il gestionale è su un altro PC, scegli Configura LAN.',
                      'Open SmartAssist from the Windows Start menu. If the service is stopped, choose “Start SmartAssist service”. If the app does not open, rerun setup on this PC.\n\nIf another PC hosts the workspace, choose Configure LAN.',
                    )
                  : tr(
                      '1. Scarica SmartAssist per Windows.\n2. Eseguilo sul PC che ospita l’archivio e completa la configurazione.\n3. Torna qui e premi Riprova.\n\nSe il negozio usa già un server, scegli Configura LAN per aprire lo stesso archivio.',
                      '1. Download SmartAssist for Windows.\n2. Run setup on the PC hosting your records and complete the wizard.\n3. Return here and select Retry.\n\nIf the shop already has a server, choose Configure LAN to use the same records.',
                    ),
              style: const TextStyle(height: 1.45),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialog, false),
              child: Text(tr('Chiudi', 'Close')),
            ),
            if (!bind.isDisableAccount())
              TextButton(
                onPressed: () {
                  Navigator.pop(dialog, false);
                  DesktopSettingPage.switch2page(SettingsTabKey.account);
                },
                child: Text(tr('Configura LAN', 'Configure LAN')),
              ),
            OutlinedButton(
              onPressed: () => Navigator.pop(dialog, true),
              child: Text(tr('Riprova', 'Retry')),
            ),
            ElevatedButton.icon(
              icon: const Icon(Icons.open_in_new, size: 16),
              label: Text(tr('Scarica SmartAssist', 'Download SmartAssist')),
              onPressed: () async {
                try {
                  if (await launchUrl(download,
                      mode: LaunchMode.externalApplication)) return;
                } catch (_) {}
                if (dialog.mounted) {
                  _message(
                      dialog,
                      tr('Apri $download nel browser.',
                          'Open $download in your browser.'));
                }
              },
            ),
          ],
        ),
      ) ??
      false;
}

Future<void> openBirdeskManagement(BuildContext context) async {
  if (bind.isIncomingOnly() || _openingManagement) return;
  _openingManagement = true;
  try {
    await ManualTarget.during(
        () => ManualTopic.bridge, () => _openManagement(context));
  } finally {
    _openingManagement = false;
  }
}

Future<void> _openManagement(BuildContext context) async {
  late final BirdeskManagementPolicy policy;
  try {
    policy = _policy();
  } catch (_) {
    if (context.mounted) {
      _message(
          context,
          BirdeskI18n.tr(
            'Indirizzo SmartAssist non valido. Controlla Impostazioni → SmartAssist.',
            'Invalid SmartAssist URL. Check Settings → SmartAssist.',
          ));
    }
    return;
  }

  final hasLocalOverride =
      bind.mainGetLocalOption(key: 'birdesk-smartassist-url').trim().isNotEmpty;
  if (Platform.isWindows) {
    while (context.mounted) {
      final destination =
          await openWindowsSmartAssist(policy, hasOverride: hasLocalOverride);
      if (!context.mounted || destination == SmartAssistDestination.desktop)
        return;
      if (destination == SmartAssistDestination.network) break;
      final retry = await _showDesktopHelp(context,
          repair: destination == SmartAssistDestination.repair);
      if (!retry) return;
    }
    if (!context.mounted) return;
    final existing = _managementWindow;
    if (existing != null && _managementOrigin == policy.origin) {
      try {
        await existing.bringToForeground();
        return;
      } catch (_) {
        // The WebView may close while Windows processes the focus request.
      }
    }
  }
  if (!context.mounted) return;
  final token = _nativeToken();
  if (!_isVpsRelayOnly() && token.isEmpty && !hasLocalOverride) {
    await showDialog<void>(
      context: context,
      builder: (dialogCtx) => AlertDialog(
        title: Text(BirdeskI18n.tr(
          'Accesso richiesto · SmartAssist',
          'Sign-in required · SmartAssist',
        )),
        content: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 420),
          child: Text(
            BirdeskI18n.tr(
              'Per aprire SmartAssist devi accedere al tuo account tecnico birdesk:\n\n'
              '1. Apri Impostazioni → Account (premi "Vai ad Account" qui sotto).\n'
              '2. Inserisci nome utente e password del tuo account tecnico.\n'
              '3. Inserisci il codice a 6 cifre dalla tua app Authenticator '
              '(Google o Microsoft Authenticator) oppure un codice di recupero.\n\n'
              'Poi clicca nuovamente su SmartAssist in alto.',
              'To open SmartAssist, sign in with your birdesk technician account:\n\n'
              '1. Open Settings → Account (tap "Go to Account" below).\n'
              '2. Enter your technician username and password.\n'
              '3. Enter your 6-digit Authenticator OTP code or a recovery code.\n\n'
              'Then click SmartAssist at the top again.',
            ),
            style: const TextStyle(height: 1.45),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogCtx),
            child: Text(BirdeskI18n.tr('Chiudi', 'Close')),
          ),
          if (isDesktop)
            ElevatedButton(
              onPressed: () {
                Navigator.pop(dialogCtx);
                DesktopSettingPage.switch2page(SettingsTabKey.account);
              },
              child: Text(BirdeskI18n.tr('Vai ad Account', 'Go to Account')),
            ),
        ],
      ),
    );
    return;
  }

  final useVpsSso = _shouldUseVpsSso(policy, token);
  if (!useVpsSso && !await _probeStoreReachable(policy.origin)) {
    if (!context.mounted) return;
    var openAnyway = false;
    await showDialog<void>(
      context: context,
      builder: (dialogCtx) => AlertDialog(
        title: Text(BirdeskI18n.tr(
          'SmartAssist non raggiungibile',
          'SmartAssist unreachable',
        )),
        content: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 460),
          child: Text(
            BirdeskI18n.tr(
              'Impossibile contattare il gestionale all’indirizzo:\n${policy.origin}\n\n'
              '• Modalità locale (PC singolo): verifica che il servizio SmartAssist sia avviato su questo PC.\n'
              '• Modalità rete LAN: verifica che il server aziendale sia acceso e l’indirizzo corretto.',
              'Unable to reach SmartAssist at:\n${policy.origin}\n\n'
              '• Local mode (single PC): ensure the SmartAssist service is running on this PC.\n'
              '• LAN mode: check that your shop server is online and the URL is correct.',
            ),
            style: const TextStyle(height: 1.45),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogCtx),
            child: Text(BirdeskI18n.tr('Chiudi', 'Close')),
          ),
          if (isDesktop && !bind.isDisableAccount())
            TextButton(
              onPressed: () {
                Navigator.pop(dialogCtx);
                DesktopSettingPage.switch2page(SettingsTabKey.account);
              },
              child: Text(BirdeskI18n.tr(
                'Configura connessione',
                'Configure connection',
              )),
            ),
          ElevatedButton(
            onPressed: () {
              openAnyway = true;
              Navigator.pop(dialogCtx);
            },
            child: Text(BirdeskI18n.tr('Apri comunque', 'Open anyway')),
          ),
        ],
      ),
    );
    if (!openAnyway) return;
  }

  if (Platform.isAndroid) {
    if (!context.mounted) return;
    Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => const Scaffold(
            appBar: null, body: SafeArea(child: BirdeskManagementPage()))));
    return;
  }
  if (!Platform.isWindows && !Platform.isLinux) {
    if (context.mounted) {
      _message(
          context,
          BirdeskI18n.tr(
            'Il gestionale integrato è previsto per Windows, Linux e Android. Questa piattaforma non è stata abilitata.',
            'Embedded SmartAssist is available on Windows, Linux and Android.',
          ));
    }
    return;
  }
  if (!context.mounted) return;
  try {
    if (!await WebviewWindow.isWebviewAvailable()) {
      if (context.mounted)
        _message(
            context,
            BirdeskI18n.tr(
              'Per aprire SmartAssist dentro birdesk serve Microsoft Edge WebView2 Runtime. Installalo e riapri il gestionale.',
              'Microsoft Edge WebView2 Runtime is required to display SmartAssist inside birdesk.',
            ));
      return;
    }
    final support = await getApplicationSupportDirectory();
    _webDataPath = path.join(support.path, 'birdesk', 'SmartAssist-WebView');
    await Directory(_webDataPath!).create(recursive: true);
    _managementWindow?.close();
    final webview = await WebviewWindow.create(
        configuration: CreateConfiguration(
            title: 'birdesk · SmartAssist',
            windowWidth: 1320,
            windowHeight: 880,
            userDataFolderWindows: _webDataPath!));
    _managementWindow = webview;
    _managementOrigin = policy.origin;
    webview.onClose.then((_) {
      if (identical(_managementWindow, webview)) _managementWindow = null;
    });
    webview.setOnUrlRequestCallback((url) {
      if (useVpsSso) {
        final export = policy.exportFilename(url);
        if (export != null) {
          _exportFile(context, url, export);
          return false;
        }
      }
      final id = policy.connectionId(url);
      if (id != null && context.mounted) {
        connect(context, id);
        return false;
      }
      return policy.permitsPage(url);
    });
    if (useVpsSso) {
      // Only the OS webview receives this header. No token reaches page JavaScript or a launch URL.
      await webview.launchAuthenticated(policy.sso.toString(), token);
    } else {
      webview.launch(policy.origin.toString());
    }
  } catch (_) {
    if (context.mounted)
      _message(
          context,
          BirdeskI18n.tr(
            'Non è stato possibile aprire il gestionale integrato. Verifica rete, certificato HTTPS e componenti WebView del sistema.',
            'Could not launch embedded SmartAssist. Verify network reachability, HTTPS certificate and WebView runtime.',
          ));
  }
}

class BirdeskManagementPage extends StatelessWidget implements PageShape {
  const BirdeskManagementPage({super.key});
  @override
  String get title => 'SmartAssist';
  @override
  Widget get icon => const Icon(Icons.workspaces_outline);
  @override
  List<Widget> get appBarActions => const [];
  @override
  Widget build(BuildContext context) => const _AndroidManagement();
}

class _AndroidManagement extends StatefulWidget {
  const _AndroidManagement();
  @override
  State<_AndroidManagement> createState() => _AndroidManagementState();
}

class _AndroidManagementState extends State<_AndroidManagement> {
  WebViewController? _controller;
  String _error = '';
  @override
  void initState() {
    super.initState();
    _open();
  }

  Future<void> _open() async {
    if (!Platform.isAndroid || bind.isIncomingOnly()) return;
    final token = _nativeToken();
    final policy = _policy();
    final useVpsSso = _shouldUseVpsSso(policy, token);
    final hasLocalOverride =
        bind.mainGetLocalOption(key: 'birdesk-smartassist-url').trim().isNotEmpty;
    if (!_isVpsRelayOnly() && token.isEmpty && !hasLocalOverride) {
      setState(() => _error = BirdeskI18n.tr(
            'Accedi prima con il tuo account tecnico birdesk.',
            'Sign in with your birdesk technician account first.',
          ));
      return;
    }
    try {
      final controller = WebViewController();
      await controller.setJavaScriptMode(JavaScriptMode.unrestricted);
      await controller.setNavigationDelegate(
          NavigationDelegate(onNavigationRequest: (request) {
        if (useVpsSso) {
          final export = policy.exportFilename(request.url);
          if (export != null) {
            _exportFile(context, request.url, export);
            return NavigationDecision.prevent;
          }
        }
        final id = policy.connectionId(request.url);
        if (id != null) {
          if (mounted) connect(context, id);
          return NavigationDecision.prevent;
        }
        return policy.permitsPage(request.url)
            ? NavigationDecision.navigate
            : NavigationDecision.prevent;
      }, onWebResourceError: (error) {
        if (error.isForMainFrame == true && mounted)
          setState(() => _error = BirdeskI18n.tr(
                'SmartAssist non è raggiungibile (${policy.origin}). Verifica la connessione e riprova.',
                'SmartAssist unreachable (${policy.origin}). Verify connection and retry.',
              ));
      }));
      if (useVpsSso) {
        await controller
            .loadRequest(policy.sso, headers: {'Authorization': 'Bearer $token'});
      } else {
        await controller.loadRequest(policy.origin);
      }
      if (mounted)
        setState(() {
          _controller = controller;
          _error = '';
        });
    } catch (_) {
      if (mounted)
        setState(() => _error = BirdeskI18n.tr(
              'Impossibile inizializzare Android System WebView.',
              'Failed to initialize Android System WebView.',
            ));
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_error.isNotEmpty)
      return Center(
          child: Padding(
              padding: const EdgeInsets.all(24),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                Text(_error, textAlign: TextAlign.center),
                TextButton(
                    onPressed: _open,
                    child: Text(BirdeskI18n.tr('Riprova', 'Retry')))
              ])));
    return _controller == null
        ? const Center(child: CircularProgressIndicator())
        : WebViewWidget(controller: _controller!);
  }
}
