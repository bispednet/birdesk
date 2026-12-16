import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:path/path.dart' as p_path;
import 'package:url_launcher/url_launcher.dart';
import '../models/platform_model.dart';
import 'birdesk_i18n.dart';
import 'birdesk_version.dart';
import 'bisped_ui.dart';

const String kDefaultBirdeskOrigin = 'https://rd.bisped.net';

class BirdeskReleaseInfo {
  const BirdeskReleaseInfo({
    required this.id,
    required this.edition,
    required this.version,
    required this.filename,
    required this.sizeBytes,
    required this.sha256,
    required this.downloadUrl,
    required this.codeSigned,
    String? githubUrl,
  }) : _githubUrl = githubUrl;

  final String id;
  final String edition;
  final String version;
  final String filename;
  final int sizeBytes;
  final String sha256;
  final String downloadUrl;
  final bool codeSigned;
  final String? _githubUrl;

  // The catalogue can enable the exact published asset, never a custom URL.
  String? get githubUrl {
    if (!codeSigned ||
        _githubUrl == null ||
        !const ['lite', 'technician'].contains(edition) ||
        !_releaseVersion.hasMatch(version)) {
      return null;
    }
    final stem = 'birdesk-$edition-$version-windows-x64';
    if (filename != '$stem-release-candidate.exe' &&
        (version.contains('-') || filename != '$stem.exe')) {
      return null;
    }
    final expected = 'https://github.com/bispednet/birdesk/releases/download/'
        'v$version/$filename';
    return _githubUrl == expected ? expected : null;
  }
}

final _releaseVersion = RegExp(r'^\d+\.\d+\.\d+(?:-rc\.\d+)?$');

String birdeskUpdateChannel(String version) =>
    version.contains('-rc.') && _releaseVersion.hasMatch(version)
        ? 'signed'
        : 'stable';

class _Sha256Sink {
  static const List<int> _k = <int>[
    0x428a2f98,
    0x71374491,
    0xb5c0fbcf,
    0xe9b5dba5,
    0x3956c25b,
    0x59f111f1,
    0x923f82a4,
    0xab1c5ed5,
    0xd807aa98,
    0x12835b01,
    0x243185be,
    0x550c7dc3,
    0x72be5d74,
    0x80deb1fe,
    0x9bdc06a7,
    0xc19bf174,
    0xe49b69c1,
    0xefbe4786,
    0x0fc19dc6,
    0x240ca1cc,
    0x2de92c6f,
    0x4a7484aa,
    0x5cb0a9dc,
    0x76f988da,
    0x983e5152,
    0xa831c66d,
    0xb00327c8,
    0xbf597fc7,
    0xc6e00bf3,
    0xd5a79147,
    0x06ca6351,
    0x14292967,
    0x27b70a85,
    0x2e1b2138,
    0x4d2c6dfc,
    0x53380d13,
    0x650a7354,
    0x766a0abb,
    0x81c2c92e,
    0x92722c85,
    0xa2bfe8a1,
    0xa81a664b,
    0xc24b8b70,
    0xc76c51a3,
    0xd192e819,
    0xd6990624,
    0xf40e3585,
    0x106aa070,
    0x19a4c116,
    0x1e376c08,
    0x2748774c,
    0x34b0bcb5,
    0x391c0cb3,
    0x4ed8aa4a,
    0x5b9cca4f,
    0x682e6ff3,
    0x748f82ee,
    0x78a5636f,
    0x84c87814,
    0x8cc70208,
    0x90befffa,
    0xa4506ceb,
    0xbef9a3f7,
    0xc67178f2,
  ];

  final Uint32List _h = Uint32List.fromList(<int>[
    0x6a09e667,
    0xbb67ae85,
    0x3c6ef372,
    0xa54ff53a,
    0x510e527f,
    0x9b05688c,
    0x1f83d9ab,
    0x5be0cd19,
  ]);
  final Uint8List _buffer = Uint8List(64);
  final Uint32List _w = Uint32List(64);
  int _bufferLen = 0;
  int _totalBytes = 0;

  static int _rotr(int x, int n) =>
      ((x & 0xffffffff) >>> n) | ((x << (32 - n)) & 0xffffffff);

  void add(List<int> data) {
    var offset = 0;
    while (offset < data.length) {
      final take = (64 - _bufferLen) < (data.length - offset)
          ? (64 - _bufferLen)
          : (data.length - offset);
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
  String? updateChannel,
}) {
  final decoded = jsonDecode(jsonBody);
  if (decoded is! Map<String, dynamic>) {
    throw const FormatException('Invalid release manifest JSON.');
  }
  final editions = decoded['editions'];
  if (editions is! Map<String, dynamic> ||
      editions[edition] is! Map<String, dynamic>) {
    throw FormatException(
        'Edition "$edition" download is not published on the server.');
  }
  final item = editions[edition] as Map<String, dynamic>;
  final id = (item['id'] ?? '').toString().trim();
  final version = (item['version'] ?? '').toString().trim();
  final filename = (item['filename'] ?? '').toString().trim();
  final sizeBytes = item['size_bytes'];
  final sha256 = (item['sha256'] ?? '').toString().trim().toLowerCase();
  final rawUrl = (item['download_url'] ?? '').toString().trim();
  final signed = item['code_signed'] == true;
  if (updateChannel != null) {
    final preview = version.contains('-');
    if (!signed ||
        !_releaseVersion.hasMatch(version) ||
        item['channel'] != (preview ? 'preview' : 'stable') ||
        (preview && updateChannel != 'signed')) {
      throw const FormatException('Incompatible Birdesk update channel.');
    }
  }
  if (!const ['lite', 'technician'].contains(edition) ||
      (item['edition'] ?? edition) != edition ||
      (item['platform'] ?? 'windows') != 'windows' ||
      (item['architecture'] ?? 'x86_64') != 'x86_64') {
    throw const FormatException('Incompatible Birdesk release.');
  }
  if (id.isEmpty ||
      !isBirdeskVersion(version) ||
      !filename.toLowerCase().endsWith('.exe') ||
      sizeBytes is! int ||
      sizeBytes < 1 ||
      sizeBytes > 2147483648 ||
      !RegExp(r'^[a-f0-9]{64}$').hasMatch(sha256) ||
      rawUrl.isEmpty) {
    throw const FormatException('Incomplete release metadata.');
  }
  final base = Uri.parse(origin);
  final resolved = base.resolve(rawUrl);
  if (resolved.scheme != 'https' ||
      resolved.userInfo.isNotEmpty ||
      resolved.origin != base.origin ||
      resolved.path != '/download.php' ||
      resolved.hasFragment ||
      resolved.queryParameters['id'] != id) {
    throw const FormatException('Untrusted download origin.');
  }
  return BirdeskReleaseInfo(
    id: id,
    edition: edition,
    version: version,
    filename: filename,
    sizeBytes: sizeBytes,
    sha256: sha256,
    downloadUrl: resolved.toString(),
    codeSigned: signed,
    githubUrl: item['github_url'] is String ? item['github_url'] : null,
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
  final channel = birdeskUpdateChannel(kBirdeskAppVersion);
  final uri = Uri.parse('$origin/api/latest.php?channel=$channel');
  final client = http.Client();
  try {
    final request = http.Request('GET', uri)..followRedirects = false;
    final response = await client
        .send(request)
        .then(http.Response.fromStream)
        .timeout(const Duration(seconds: 20));
    if (response.statusCode != 200) {
      throw HttpException('HTTP ${response.statusCode}', uri: uri);
    }
    return parseEditionRelease(response.body, edition,
        origin: origin, updateChannel: channel);
  } finally {
    client.close();
  }
}

Future<BirdeskReleaseInfo> fetchLatestTechnicianRelease({
  String origin = kDefaultBirdeskOrigin,
}) =>
    fetchLatestEditionRelease('technician', origin: origin);

enum BirdeskUpdateMode {
  portable([]),
  install(['--install']),
  update(['--update']);

  const BirdeskUpdateMode(this.arguments);
  final List<String> arguments;
}

// mainIsInstalled checks whether a registered copy exists anywhere on the PC.
// Never use a portable client's version to replace another installed edition.
bool isRegisteredBirdeskCopy(String executable, String installDirectory) {
  final path = p_path.windows;
  String localPath(String value) =>
      value.startsWith(r'\\?\') ? value.substring(4) : value;
  final directory = localPath(installDirectory);
  return path.isAbsolute(directory) &&
      path.equals(localPath(executable), path.join(directory, 'birdesk.exe'));
}

BirdeskUpdateMode birdeskUpdateMode({
  required bool installOnPc,
  required bool installed,
  required bool runningInstalled,
}) {
  if (!installOnPc) return BirdeskUpdateMode.portable;
  if (!installed) return BirdeskUpdateMode.install;
  if (!runningInstalled) {
    throw StateError('Open the installed Birdesk app to update it.');
  }
  return BirdeskUpdateMode.update;
}

String birdeskPortablePath(String localAppData, String edition) {
  // The launcher clears LOCALAPPDATA\birdesk before unpacking a new build.
  return p_path.windows
      .join(localAppData, 'Birdesk-Downloads', 'birdesk-$edition.exe');
}

/// Writes only to staging. The caller publishes this file after verification.
Future<bool> downloadBirdeskPackage(
  http.Client client,
  BirdeskReleaseInfo release,
  File staging, {
  required bool Function() cancelled,
  required void Function(int received) onProgress,
  required void Function() onVerifying,
}) async {
  Future<bool> attempt(String url, {required bool github}) async {
    final timeout = Duration(seconds: github ? 12 : 30);
    final response = await _openPackage(client, Uri.parse(url),
        github: github,
        timeout: timeout,
        expected: release.sizeBytes,
        cancelled: cancelled);
    if (response == null) return false;
    return _writeAndVerifyPackage(response, release, staging,
        timeout: timeout,
        cancelled: cancelled,
        onProgress: onProgress,
        onVerifying: onVerifying);
  }

  final primary = release.githubUrl;
  if (primary != null) {
    try {
      return await attempt(primary, github: true);
    } on FileSystemException {
      rethrow;
    } on Exception {
      // Transport failures can contain a signed redirect URL. Never display it.
      if (cancelled()) return false;
      onProgress(0);
    }
  }
  return attempt(release.downloadUrl, github: false);
}

Future<http.StreamedResponse?> _openPackage(
  http.Client client,
  Uri uri, {
  required bool github,
  required Duration timeout,
  required int expected,
  required bool Function() cancelled,
}) async {
  for (var hop = 0; hop <= 2; hop++) {
    if (cancelled()) return null;
    final request = http.Request('GET', uri)..followRedirects = false;
    final response = await client.send(request).timeout(timeout);
    final status = response.statusCode;
    if (status == 200 &&
        !cancelled() &&
        (response.contentLength == null ||
            response.contentLength == expected)) {
      return response;
    }
    await response.stream.listen(null).cancel();
    if (cancelled()) return null;
    if (status == 200) throw const FormatException('Unexpected download size.');
    if (!github || !const [302, 303, 307].contains(status)) {
      throw HttpException('HTTP $status');
    }
    final next = Uri.tryParse(response.headers['location'] ?? '');
    if (next == null ||
        next.scheme != 'https' ||
        next.userInfo.isNotEmpty ||
        next.port != 443 ||
        next.hasFragment ||
        !const [
          'release-assets.githubusercontent.com',
          'objects.githubusercontent.com'
        ].contains(next.host)) {
      throw const FormatException('Untrusted download redirect.');
    }
    uri = next;
  }
  throw const HttpException('Too many download redirects.');
}

Future<bool> _writeAndVerifyPackage(
  http.StreamedResponse response,
  BirdeskReleaseInfo release,
  File staging, {
  required Duration timeout,
  required bool Function() cancelled,
  required void Function(int received) onProgress,
  required void Function() onVerifying,
}) async {
  final expected = release.sizeBytes;
  var received = 0;
  // Truncate any partial or rejected primary before writing the fallback.
  final output = await staging.open(mode: FileMode.write);
  try {
    await for (final chunk in response.stream.timeout(timeout)) {
      if (cancelled()) return false;
      received += chunk.length;
      if (received > expected) {
        throw const FormatException('Unexpected download size.');
      }
      await output.writeFrom(chunk);
      if (cancelled()) return false;
      onProgress(received);
    }
    await output.flush();
  } finally {
    await output.close();
  }
  if (cancelled()) return false;
  if (received != expected) {
    throw const FormatException('Incomplete download.');
  }
  onVerifying();
  final actual = await computeFileSha256Hex(staging);
  if (cancelled()) return false;
  if (actual != release.sha256) {
    throw FormatException(BirdeskI18n.tr(
      'Controllo SHA-256 non riuscito. Il file scaricato non corrisponde.',
      'SHA-256 verification failed. The downloaded file does not match.',
    ));
  }
  return true;
}

Future<void> _launchAfterExit(File package, BirdeskUpdateMode mode) async {
  // The portable EXE needs the old UI to release the extracted files before
  // unpacking. Wait only for this process. Paths are data, never script text.
  const script = r'''
$previous = Get-Process -Id $env:BIRDESK_PREVIOUS_PID -ErrorAction SilentlyContinue
if ($previous -and !$previous.WaitForExit(15000)) { exit 1 }
[System.Diagnostics.Process]::Start($env:BIRDESK_PACKAGE, [string]$env:BIRDESK_ACTION)
''';
  await Process.start(
    'powershell.exe',
    [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle',
      'Hidden',
      '-Command',
      script
    ],
    workingDirectory: package.parent.path,
    environment: {
      'BIRDESK_PREVIOUS_PID': pid.toString(),
      'BIRDESK_PACKAGE': package.path,
      'BIRDESK_ACTION': mode.arguments.join(' '),
    },
    mode: ProcessStartMode.detached,
  );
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
  late final String _installDirectory;
  late final bool _runningInstalled;
  bool _loadingMeta = true;
  bool _downloading = false;
  bool _launching = false;
  bool _cancelled = false;
  http.Client? _client;
  double? _progress;
  int _receivedBytes = 0;
  BirdeskReleaseInfo? _release;
  String? _error;
  String? _statusNote;

  String get _editionLabel =>
      widget.edition == 'lite' ? 'birdesk Lite' : 'birdesk Technician';

  String get _portablePath => birdeskPortablePath(
      Platform.environment['LOCALAPPDATA'] ?? Directory.systemTemp.path,
      widget.edition);

  BirdeskUpdateMode get _mode => birdeskUpdateMode(
        installOnPc: _installOnPc,
        installed: widget.isInstalled,
        runningInstalled: _runningInstalled,
      );

  @override
  void initState() {
    super.initState();
    _installDirectory = bind.installInstallPath();
    _runningInstalled = widget.isInstalled &&
        isRegisteredBirdeskCopy(Platform.resolvedExecutable, _installDirectory);
    _installOnPc = _runningInstalled;
    if (widget.preloadedRelease != null) {
      _release = widget.preloadedRelease;
      _loadingMeta = false;
    } else {
      _loadMetadata();
    }
  }

  @override
  void dispose() {
    _cancelled = true;
    _client?.close();
    super.dispose();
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
    _client = client;
    File? staging;
    try {
      final comparison =
          compareBirdeskVersions(kBirdeskAppVersion, rel.version);
      if (!rel.codeSigned ||
          rel.edition != widget.edition ||
          comparison < 0 ||
          (widget.preloadedRelease != null && comparison == 0)) {
        throw FormatException(BirdeskI18n.tr(
          'Edizione o versione incompatibile. Ricontrolla gli aggiornamenti.',
          'Incompatible edition or version. Check for updates again.',
        ));
      }

      final mode = _mode;
      final installedUpdate = mode == BirdeskUpdateMode.update;
      final directory =
          installedUpdate ? Directory.systemTemp : File(_portablePath).parent;
      await directory.create(recursive: true);
      final suffix = installedUpdate ? 'exe' : 'part';
      final stamp = DateTime.now().microsecondsSinceEpoch;
      final file = File(p_path.join(
          directory.path, 'birdesk-${rel.edition}-$pid-$stamp.$suffix'));
      await file.create(exclusive: true);
      staging = file;
      if (_cancelled || !mounted) return;
      final verified = await downloadBirdeskPackage(
        client,
        rel,
        file,
        cancelled: () => _cancelled || !mounted,
        onProgress: (received) => setState(() {
          if (received == 0) {
            _statusNote = BirdeskI18n.tr(
                'Nuovo tentativo di download…', 'Retrying download…');
          }
          _receivedBytes = received;
          _progress = received / rel.sizeBytes;
        }),
        onVerifying: () => setState(() {
          _progress = null;
          _statusNote = BirdeskI18n.tr(
            'Verifica integrità SHA-256 in corso…',
            'Verifying SHA-256 integrity…',
          );
        }),
      );
      if (!verified || !mounted || _cancelled) return;
      if (mode != BirdeskUpdateMode.portable &&
          (widget.isInstalled != bind.mainIsInstalled() ||
              !p_path.windows
                  .equals(_installDirectory, bind.installInstallPath()))) {
        throw StateError(BirdeskI18n.tr(
          'L’installazione è cambiata. Riapri Birdesk prima di continuare.',
          'The installation has changed. Reopen Birdesk before continuing.',
        ));
      }
      setState(() {
        _launching = true;
        _statusNote = BirdeskI18n.tr(
          'Avvio di $_editionLabel…',
          'Starting $_editionLabel…',
        );
      });

      if (installedUpdate) {
        // The native updater detects the running UI, stops it and restores it
        // after copying. Exiting here would leave it with no window to restore.
        final wrapper = await Process.start(file.path, mode.arguments,
            mode: ProcessStartMode.inheritStdio);
        final exitCode = await wrapper.exitCode;
        if (exitCode != 0) {
          throw ProcessException(
              file.path,
              mode.arguments,
              BirdeskI18n.tr(
                'Impossibile avviare l’aggiornamento. Chiudi le copie portatili e riprova.',
                'Could not start the update. Close portable copies and try again.',
              ),
              exitCode);
        }
        // The wrapper has launched the updater. Only the native updater knows
        // the actual result, including whether the user accepted Windows UAC.
        if (mounted) Navigator.of(context).pop();
        return;
      }

      // Publish a verified file in the same directory without copying over a
      // previous working portable EXE during an interrupted download.
      final package = await file.rename(_portablePath);
      staging = null;
      await _launchAfterExit(package, mode);
      exit(0);
    } catch (e) {
      if (!mounted || _cancelled) return;
      setState(() {
        _downloading = false;
        _launching = false;
        _statusNote = null;
        _error = e.toString();
      });
    } finally {
      client.close();
      _client = null;
      await _safeDelete(staging);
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

  String _targetDescription() {
    switch (_mode) {
      case BirdeskUpdateMode.update:
        return BirdeskI18n.tr(
          'Sostituisce i file in $_installDirectory senza reinstallare il servizio o importare un altro profilo. La password temporanea può cambiare.',
          'Replaces files in $_installDirectory without reinstalling the service or importing another profile. The temporary password may change.',
        );
      case BirdeskUpdateMode.install:
        return BirdeskI18n.tr(
          'Apre la procedura di installazione sul PC. Verifica le opzioni e conferma in Windows.',
          'Opens setup on this PC. Review the options and confirm in Windows.',
        );
      case BirdeskUpdateMode.portable:
        return BirdeskI18n.tr(
          'Avvia $_portablePath. Le copie in altre cartelle restano invariate.',
          'Starts $_portablePath. Copies in other folders stay unchanged.',
        );
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = BispedPalette.of(context);
    final rel = _release;
    final isUpdate = widget.preloadedRelease != null;
    final otherInstalled = widget.isInstalled && !_runningInstalled;
    return PopScope(
      canPop: !_downloading,
      child: AlertDialog(
        scrollable: true,
        title: Row(
          children: [
            Icon(
                isUpdate
                    ? Icons.system_update_alt_rounded
                    : Icons.swap_horiz_rounded,
                size: 22,
                color: p.red),
            const SizedBox(width: 8),
            Expanded(
              child: Text(isUpdate
                  ? BirdeskI18n.tr(
                      'Aggiorna $_editionLabel', 'Update $_editionLabel')
                  : BirdeskI18n.tr(
                      'Passa a $_editionLabel', 'Switch to $_editionLabel')),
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
                BirdeskI18n.tr(
                  'Termina le sessioni e i trasferimenti. Birdesk si chiuderà dopo il download.',
                  'Finish your sessions and file transfers. Birdesk will close after the download.',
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
                    Text(BirdeskI18n.tr('Verifica versione in corso…',
                        'Checking latest release…')),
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
                        style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w700,
                            color: p.text),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        'Windows x64 · ${_formatMb(rel.sizeBytes)} MB · SHA-256 ${rel.sha256.substring(0, 12)}…',
                        style: TextStyle(
                            fontSize: 11,
                            color: p.muted,
                            fontFamily: 'monospace'),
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
                  onChanged: _downloading || otherInstalled
                      ? null
                      : (v) => setState(() => _installOnPc = v ?? false),
                  title: Text(
                    widget.isInstalled
                        ? BirdeskI18n.tr('Aggiorna la copia installata',
                            'Update the installed copy')
                        : BirdeskI18n.tr(
                            'Installa sul PC', 'Install on this PC'),
                    style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: p.text),
                  ),
                  subtitle: Text(
                    _targetDescription(),
                    style: TextStyle(fontSize: 11, color: p.muted),
                  ),
                ),
                if (otherInstalled)
                  Text(
                    BirdeskI18n.tr(
                      'Stai usando una copia portatile. Per aggiornare il servizio, apri Birdesk da $_installDirectory.',
                      'This is a portable copy. To update the service, open Birdesk from $_installDirectory.',
                    ),
                    style: TextStyle(fontSize: 12, color: p.text),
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
                  child: Text(_error!,
                      style: TextStyle(fontSize: 11.5, color: p.text)),
                ),
              ],
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: _launching
                ? null
                : () {
                    _cancelled = true;
                    _client?.close();
                    Navigator.pop(context);
                  },
            child: Text(BirdeskI18n.tr('Annulla', 'Cancel')),
          ),
          if (!_loadingMeta && rel == null)
            FilledButton(
              style: FilledButton.styleFrom(
                  backgroundColor: p.red, foregroundColor: Colors.white),
              onPressed: _loadMetadata,
              child: Text(BirdeskI18n.tr('Riprova', 'Retry')),
            ),
          if (rel != null)
            FilledButton.icon(
              style: FilledButton.styleFrom(
                  backgroundColor: p.red, foregroundColor: Colors.white),
              onPressed: _downloading ? null : _startSwitch,
              icon: const Icon(Icons.download_rounded, size: 17),
              label: Text(isUpdate
                  ? BirdeskI18n.tr('Aggiorna ora', 'Update now')
                  : BirdeskI18n.tr(
                      'Passa a Technician', 'Switch to Technician')),
            ),
        ],
      ),
    );
  }
}
