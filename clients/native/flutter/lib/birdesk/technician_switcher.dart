import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:path/path.dart' as p_path;
import 'package:url_launcher/url_launcher.dart';
import 'birdesk_i18n.dart';
import 'bisped_ui.dart';

const String kDefaultBirdeskOrigin = 'https://rd.bisped.net';

class BirdeskReleaseInfo {
  const BirdeskReleaseInfo({
    required this.id,
    required this.version,
    required this.filename,
    required this.sizeBytes,
    required this.sha256,
    required this.downloadUrl,
  });

  final String id;
  final String version;
  final String filename;
  final int sizeBytes;
  final String sha256;
  final String downloadUrl;
}

class _Sha256Sink {
  static const List<int> _k = <int>[
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];

  final Uint32List _h = Uint32List.fromList(<int>[
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  final Uint8List _buffer = Uint8List(64);
  final Uint32List _w = Uint32List(64);
  int _bufferLen = 0;
  int _totalBytes = 0;

  static int _rotr(int x, int n) => ((x & 0xffffffff) >>> n) | ((x << (32 - n)) & 0xffffffff);

  void add(List<int> data) {
    var offset = 0;
    while (offset < data.length) {
      final take = (64 - _bufferLen) < (data.length - offset) ? (64 - _bufferLen) : (data.length - offset);
      _buffer.setRange(_bufferLen, _bufferLen + take, data, offset);
      _bufferLen += take;
      offset += take;
      _totalBytes += take;
      if (_bufferLen == 64) {
        _compress(_buffer, 0);
        _bufferLen = 0;
      }
    }
  }

  String digestHex() {
    final bitLenHi = (_totalBytes * 8) ~/ 0x100000000;
    final bitLenLo = (_totalBytes * 8) & 0xffffffff;
    final padLen = _bufferLen < 56 ? (56 - _bufferLen) : (120 - _bufferLen);
    final tail = Uint8List(padLen + 8);
    tail[0] = 0x80;
    final bd = ByteData.sublistView(tail);
    bd.setUint32(padLen, bitLenHi, Endian.big);
    bd.setUint32(padLen + 4, bitLenLo, Endian.big);
    add(tail);

    final sb = StringBuffer();
    for (final v in _h) {
      sb.write(v.toRadixString(16).padLeft(8, '0'));
    }
    return sb.toString();
  }

  void _compress(Uint8List chunk, int offset) {
    final bd = ByteData.sublistView(chunk, offset, offset + 64);
    for (var i = 0; i < 16; i++) {
      _w[i] = bd.getUint32(i * 4, Endian.big);
    }
    for (var i = 16; i < 64; i++) {
      final w15 = _w[i - 15];
      final w2 = _w[i - 2];
      final s0 = _rotr(w15, 7) ^ _rotr(w15, 18) ^ (w15 >>> 3);
      final s1 = _rotr(w2, 17) ^ _rotr(w2, 19) ^ (w2 >>> 10);
      _w[i] = (_w[i - 16] + s0 + _w[i - 7] + s1) & 0xffffffff;
    }

    var a = _h[0], b = _h[1], c = _h[2], d = _h[3];
    var e = _h[4], f = _h[5], g = _h[6], h = _h[7];

    for (var i = 0; i < 64; i++) {
      final s1 = _rotr(e, 6) ^ _rotr(e, 11) ^ _rotr(e, 25);
      final ch = (e & f) ^ ((~e) & g);
      final temp1 = (h + s1 + ch + _k[i] + _w[i]) & 0xffffffff;
      final s0 = _rotr(a, 2) ^ _rotr(a, 13) ^ _rotr(a, 22);
      final maj = (a & b) ^ (a & c) ^ (b & c);
      final temp2 = (s0 + maj) & 0xffffffff;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) & 0xffffffff;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) & 0xffffffff;
    }

    _h[0] = (_h[0] + a) & 0xffffffff;
    _h[1] = (_h[1] + b) & 0xffffffff;
    _h[2] = (_h[2] + c) & 0xffffffff;
    _h[3] = (_h[3] + d) & 0xffffffff;
    _h[4] = (_h[4] + e) & 0xffffffff;
    _h[5] = (_h[5] + f) & 0xffffffff;
    _h[6] = (_h[6] + g) & 0xffffffff;
    _h[7] = (_h[7] + h) & 0xffffffff;
  }
}

String computeSha256Hex(List<int> bytes) {
  final sink = _Sha256Sink()..add(bytes);
  return sink.digestHex();
}

Future<String> computeFileSha256Hex(File file) async {
  final sink = _Sha256Sink();
  await for (final chunk in file.openRead()) {
    sink.add(chunk);
  }
  return sink.digestHex();
}

BirdeskReleaseInfo parseEditionRelease(
  String jsonBody,
  String edition, {
  String origin = kDefaultBirdeskOrigin,
}) {
  final decoded = jsonDecode(jsonBody);
  if (decoded is! Map<String, dynamic>) {
    throw const FormatException('Invalid release manifest JSON.');
  }
  final editions = decoded['editions'];
  if (editions is! Map<String, dynamic> || editions[edition] is! Map<String, dynamic>) {
    throw FormatException('Edition "$edition" download is not published on the server.');
  }
  final item = editions[edition] as Map<String, dynamic>;
  final id = (item['id'] ?? '').toString().trim();
  final version = (item['version'] ?? '').toString().trim();
  final filename = (item['filename'] ?? '').toString().trim();
  final sizeBytes = (item['size_bytes'] as num?)?.toInt() ?? 0;
  final sha256 = (item['sha256'] ?? '').toString().trim().toLowerCase();
  final rawUrl = (item['download_url'] ?? '').toString().trim();
  if (id.isEmpty || sha256.length != 64 || rawUrl.isEmpty) {
    throw const FormatException('Incomplete release metadata.');
  }
  final base = Uri.parse(origin);
  final resolved = base.resolve(rawUrl);
  if (resolved.scheme != 'https' || resolved.host != base.host) {
    throw const FormatException('Untrusted download origin.');
  }
  return BirdeskReleaseInfo(
    id: id,
    version: version,
    filename: filename.isEmpty ? 'birdesk-$edition.exe' : filename,
    sizeBytes: sizeBytes,
    sha256: sha256,
    downloadUrl: resolved.toString(),
  );
}

BirdeskReleaseInfo parseLatestTechnicianRelease(
  String jsonBody, {
  String origin = kDefaultBirdeskOrigin,
}) =>
    parseEditionRelease(jsonBody, 'technician', origin: origin);

Future<BirdeskReleaseInfo> fetchLatestEditionRelease(
  String edition, {
  String origin = kDefaultBirdeskOrigin,
}) async {
  final uri = Uri.parse('$origin/api/latest.php');
  final response = await http.get(uri).timeout(const Duration(seconds: 20));
  if (response.statusCode != 200) {
    throw HttpException('HTTP ${response.statusCode}', uri: uri);
  }
  return parseEditionRelease(response.body, edition, origin: origin);
}

Future<BirdeskReleaseInfo> fetchLatestTechnicianRelease({
  String origin = kDefaultBirdeskOrigin,
}) =>
    fetchLatestEditionRelease('technician', origin: origin);

String _psSingleQuote(String value) {
  if (value.contains('\r') || value.contains('\n') || value.contains('\x00')) {
    throw const FormatException('Unsafe path characters');
  }
  return "'${value.replaceAll("'", "''")}'";
}

Future<void> showSwitchToTechnicianDialog(
  BuildContext context, {
  required bool isInstalled,
}) =>
    showBirdeskVerifiedInstallDialog(
      context,
      edition: 'technician',
      isInstalled: isInstalled,
    );

Future<void> showBirdeskVerifiedInstallDialog(
  BuildContext context, {
  required String edition,
  required bool isInstalled,
  BirdeskReleaseInfo? preloadedRelease,
}) async {
  if (!Platform.isWindows) {
    final uri = Uri.parse('$kDefaultBirdeskOrigin/#downloads');
    await launchUrl(uri, mode: LaunchMode.externalApplication);
    return;
  }

  await showDialog<void>(
    context: context,
    barrierDismissible: false,
    builder: (dlgCtx) => _VerifiedInstallDialog(
      edition: edition,
      isInstalled: isInstalled,
      preloadedRelease: preloadedRelease,
    ),
  );
}

class _VerifiedInstallDialog extends StatefulWidget {
  const _VerifiedInstallDialog({
    required this.edition,
    required this.isInstalled,
    this.preloadedRelease,
  });
  final String edition;
  final bool isInstalled;
  final BirdeskReleaseInfo? preloadedRelease;

  @override
  State<_VerifiedInstallDialog> createState() => _VerifiedInstallDialogState();
}

class _VerifiedInstallDialogState extends State<_VerifiedInstallDialog> {
  late bool _installOnPc;
  bool _loadingMeta = true;
  bool _downloading = false;
  bool _cancelled = false;
  double? _progress;
  int _receivedBytes = 0;
  BirdeskReleaseInfo? _release;
  String? _error;
  String? _statusNote;

  String get _editionLabel => widget.edition == 'lite' ? 'birdesk Lite' : 'birdesk Technician';

  @override
  void initState() {
    super.initState();
    _installOnPc = widget.isInstalled;
    if (widget.preloadedRelease != null) {
      _release = widget.preloadedRelease;
      _loadingMeta = false;
    } else {
      _loadMetadata();
    }
  }

  Future<void> _loadMetadata() async {
    setState(() {
      _loadingMeta = true;
      _error = null;
    });
    try {
      final info = await fetchLatestEditionRelease(widget.edition);
      if (!mounted) return;
      setState(() {
        _release = info;
        _loadingMeta = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loadingMeta = false;
        _error = BirdeskI18n.tr(
          'Impossibile verificare $_editionLabel su rd.bisped.net ($e).',
          'Could not check $_editionLabel release on rd.bisped.net ($e).',
        );
      });
    }
  }

  Future<void> _startSwitch() async {
    final rel = _release;
    if (rel == null || _downloading) return;
    _cancelled = false;
    setState(() {
      _downloading = true;
      _error = null;
      _receivedBytes = 0;
      _progress = 0;
      _statusNote = BirdeskI18n.tr(
        'Scaricamento di $_editionLabel ${rel.version}…',
        'Downloading $_editionLabel ${rel.version}…',
      );
    });

    final client = http.Client();
    File? tempFile;
    try {
      final request = http.Request('GET', Uri.parse(rel.downloadUrl));
      final streamed = await client.send(request).timeout(const Duration(seconds: 30));
      if (streamed.statusCode != 200) {
        throw HttpException('HTTP ${streamed.statusCode}');
      }
      final total = streamed.contentLength ?? rel.sizeBytes;
      final safeName = p_path.basename(rel.filename).replaceAll(RegExp(r'[^A-Za-z0-9._-]'), '_');
      tempFile = File(p_path.join(
        Directory.systemTemp.path,
        'birdesk-${widget.edition}-${DateTime.now().millisecondsSinceEpoch}-$safeName',
      ));
      final sink = tempFile.openWrite();
      try {
        await for (final chunk in streamed.stream) {
          if (_cancelled) {
            await sink.close();
            await _safeDelete(tempFile);
            return;
          }
          sink.add(chunk);
          _receivedBytes += chunk.length;
          if (mounted) {
            setState(() {
              _progress = total > 0 ? (_receivedBytes / total).clamp(0.0, 1.0) : null;
            });
          }
        }
        await sink.flush();
      } finally {
        await sink.close();
      }

      if (!mounted || _cancelled) {
        await _safeDelete(tempFile);
        return;
      }

      setState(() {
        _progress = null;
        _statusNote = BirdeskI18n.tr(
          'Verifica integrità SHA-256 in corso…',
          'Verifying SHA-256 integrity…',
        );
      });

      final actualSha = await computeFileSha256Hex(tempFile);
      if (actualSha.toLowerCase() != rel.sha256.toLowerCase()) {
        await _safeDelete(tempFile);
        throw FormatException(
          BirdeskI18n.tr(
            'Controllo integrità non riuscito: il file scaricato non corrisponde.',
            'Integrity check failed: downloaded file checksum mismatch.',
          ),
        );
      }

      setState(() {
        _statusNote = BirdeskI18n.tr(
          'Avvio di $_editionLabel…',
          'Starting $_editionLabel…',
        );
      });

      if (_installOnPc) {
        final pf = Platform.environment['ProgramFiles'] ?? r'C:\Program Files';
        final installedExe = p_path.join(pf, 'birdesk', 'birdesk.exe');
        final script = "& ${_psSingleQuote(tempFile.path)} --silent-install; "
            "Start-Sleep -Seconds 2; "
            "if (Test-Path -LiteralPath ${_psSingleQuote(installedExe)}) { "
            "Start-Process -FilePath ${_psSingleQuote(installedExe)} "
            "}; "
            "Remove-Item -LiteralPath ${_psSingleQuote(tempFile.path)} -Force -ErrorAction SilentlyContinue";
        await Process.start(
          'powershell.exe',
          ['-NoLogo', '-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-Command', script],
          mode: ProcessStartMode.detached,
        );
      } else {
        final localAppData = Platform.environment['LOCALAPPDATA'] ?? Directory.systemTemp.path;
        final targetDir = Directory(p_path.join(localAppData, 'Birdesk'));
        if (!await targetDir.exists()) {
          await targetDir.create(recursive: true);
        }
        final targetPath = p_path.join(targetDir.path, 'birdesk-${widget.edition}.exe');
        await tempFile.copy(targetPath);
        await _safeDelete(tempFile);
        await Process.start(
          targetPath,
          const [],
          workingDirectory: targetDir.path,
          mode: ProcessStartMode.detached,
        );
      }

      exit(0);
    } catch (e) {
      await _safeDelete(tempFile);
      if (!mounted) return;
      setState(() {
        _downloading = false;
        _statusNote = null;
        _error = e.toString();
      });
    } finally {
      client.close();
    }
  }

  Future<void> _safeDelete(File? f) async {
    if (f == null) return;
    try {
      if (await f.exists()) {
        await f.delete();
      }
    } catch (_) {}
  }

  String _formatMb(int bytes) => (bytes / (1024 * 1024)).toStringAsFixed(1);

  @override
  Widget build(BuildContext context) {
    final p = BispedPalette.of(context);
    final rel = _release;
    final isUpdate = widget.preloadedRelease != null;
    return AlertDialog(
      title: Row(
        children: [
          Icon(isUpdate ? Icons.system_update_alt_rounded : Icons.swap_horiz_rounded, size: 22, color: p.red),
          const SizedBox(width: 8),
          Expanded(
            child: Text(isUpdate
                ? BirdeskI18n.tr('Aggiorna $_editionLabel', 'Update $_editionLabel')
                : BirdeskI18n.tr('Passa a $_editionLabel', 'Switch to $_editionLabel')),
          ),
        ],
      ),
      content: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 440),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              isUpdate
                  ? BirdeskI18n.tr(
                      'Scarica e installa la nuova versione ufficiale da rd.bisped.net mantenendo ID, password e rubrica.',
                      'Download and install the latest official release from rd.bisped.net while keeping your ID, passwords and address book.',
                    )
                  : BirdeskI18n.tr(
                      'Passa subito alla versione Technician completa (controllo remoto, Rubrica sincronizzata e SmartAssist) senza disinstallare manualmente: il tuo ID e l’eventuale password fissa restano salvati.',
                      'Switch seamlessly to the full Technician edition (outbound remote control, synced Address Book and SmartAssist) without manual uninstall: your Device ID and fixed password stay preserved.',
                    ),
              style: TextStyle(fontSize: 12.5, color: p.muted, height: 1.4),
            ),
            const SizedBox(height: 14),
            if (_loadingMeta)
              Row(
                children: [
                  const SizedBox(
                    width: 16,
                    height: 16,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  ),
                  const SizedBox(width: 10),
                  Text(BirdeskI18n.tr('Verifica versione in corso…', 'Checking latest release…')),
                ],
              ),
            if (rel != null && !_loadingMeta) ...[
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: p.surfaceAlt,
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: p.border),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      '$_editionLabel · v${rel.version}',
                      style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: p.text),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      'Windows x64 · ${_formatMb(rel.sizeBytes)} MB · SHA-256 ${rel.sha256.substring(0, 12)}…',
                      style: TextStyle(fontSize: 11, color: p.muted, fontFamily: 'monospace'),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 10),
              CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                dense: true,
                activeColor: p.red,
                value: _installOnPc,
                onChanged: _downloading ? null : (v) => setState(() => _installOnPc = v ?? false),
                title: Text(
                  BirdeskI18n.tr(
                    'Installa sul PC (mantiene il servizio Windows)',
                    'Install on this PC (keeps Windows service)',
                  ),
                  style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: p.text),
                ),
                subtitle: Text(
                  _installOnPc
                      ? BirdeskI18n.tr(
                          'Aggiorna l’installazione in C:\\Program Files\\birdesk.',
                          'Updates installation in C:\\Program Files\\birdesk.',
                        )
                      : BirdeskI18n.tr(
                          'Avvia la nuova versione in modalità portatile.',
                          'Launches the new version in standalone mode.',
                        ),
                  style: TextStyle(fontSize: 11, color: p.muted),
                ),
              ),
            ],
            if (_downloading) ...[
              const SizedBox(height: 10),
              LinearProgressIndicator(value: _progress, color: p.red),
              const SizedBox(height: 6),
              Text(
                '${_statusNote ?? ""} ${rel != null && _receivedBytes > 0 ? "(${_formatMb(_receivedBytes)} / ${_formatMb(rel.sizeBytes)} MB)" : ""}',
                style: TextStyle(fontSize: 11.5, color: p.muted),
              ),
            ],
            if (_error != null) ...[
              const SizedBox(height: 10),
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: p.redSoft,
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: p.redBorder),
                ),
                child: Text(_error!, style: TextStyle(fontSize: 11.5, color: p.text)),
              ),
            ],
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () {
            _cancelled = true;
            Navigator.pop(context);
          },
          child: Text(BirdeskI18n.tr('Annulla', 'Cancel')),
        ),
        if (!_loadingMeta && rel == null)
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: p.red, foregroundColor: Colors.white),
            onPressed: _loadMetadata,
            child: Text(BirdeskI18n.tr('Riprova', 'Retry')),
          ),
        if (rel != null)
          FilledButton.icon(
            style: FilledButton.styleFrom(backgroundColor: p.red, foregroundColor: Colors.white),
            onPressed: _downloading ? null : _startSwitch,
            icon: const Icon(Icons.download_rounded, size: 17),
            label: Text(isUpdate
                ? BirdeskI18n.tr('Aggiorna ora', 'Update now')
                : BirdeskI18n.tr('Passa a Technician', 'Switch to Technician')),
          ),
      ],
    );
  }
}
