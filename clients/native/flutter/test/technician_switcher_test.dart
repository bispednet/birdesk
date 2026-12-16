import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_hbb/birdesk/birdesk_version.dart';
import 'package:flutter_hbb/birdesk/technician_switcher.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

String syntheticCatalog(Map<String, dynamic> overrides,
    {String edition = 'lite'}) {
  return jsonEncode({
    'editions': {
      edition: {
        'id': 'win-$edition',
        'edition': edition,
        'platform': 'windows',
        'architecture': 'x86_64',
        'version': '2.0.0-rc.11',
        'filename': 'birdesk-lite.exe',
        'size_bytes': 3,
        'sha256': computeSha256Hex(utf8.encode('abc')),
        'download_url': '../download.php?id=win-$edition',
        'code_signed': false,
        ...overrides,
      },
    },
  });
}

BirdeskReleaseInfo syntheticRelease(
        [Map<String, dynamic> overrides = const {}]) =>
    parseEditionRelease(syntheticCatalog(overrides), 'lite');

const github = 'https://github.com/bispednet/birdesk/releases/download/';
const name = 'birdesk-lite-2.0.0-rc.11-windows-x64-release-candidate.exe';
const primary = '${github}v2.0.0-rc.11/$name';
const fallback = 'https://rd.bisped.net/download.php?id=win-lite';
const signed = {
  'filename': name,
  'code_signed': true,
  'channel': 'preview',
  'github_url': primary,
};

void main() {
  test('computeSha256Hex matches NIST vectors', () {
    expect(
      computeSha256Hex(utf8.encode('')),
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(
      computeSha256Hex(utf8.encode('abc')),
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  test('parseLatestTechnicianRelease validates origin and checksum', () {
    final jsonBody = jsonEncode({
      'editions': {
        'technician': {
          'id': 'rel-1',
          'version': '2.0.0-rc.6',
          'filename': 'birdesk-technician.exe',
          'size_bytes': 123456,
          'sha256': 'a' * 64,
          'download_url': '../download.php?id=rel-1',
        }
      }
    });
    final parsed = parseLatestTechnicianRelease(jsonBody);
    expect(parsed.id, 'rel-1');
    expect(parsed.version, '2.0.0-rc.6');
    expect(parsed.downloadUrl, 'https://rd.bisped.net/download.php?id=rel-1');

    final evilJson = jsonEncode({
      'editions': {
        'technician': {
          'id': 'rel-1',
          'version': '2.0.0-rc.6',
          'filename': 'birdesk-technician.exe',
          'size_bytes': 123456,
          'sha256': 'a' * 64,
          'download_url': 'https://evil.example/payload.exe',
        }
      }
    });
    expect(() => parseLatestTechnicianRelease(evilJson), throwsFormatException);
  });

  test('catalog rejects invalid and mismatched releases', () {
    expect(syntheticRelease().codeSigned, isFalse);
    for (final fields in [
      {'edition': 'technician'},
      {'platform': 'linux'},
      {'architecture': 'x86'},
      {'version': '2.0.0-'},
      {'filename': 'bundle.zip'},
      {'size_bytes': 0},
      {'size_bytes': 3.2},
      {'size_bytes': 2147483649},
      {'sha256': 'g' * 64},
      {'download_url': '/download.php?id=win-tech'},
      {'download_url': 'https://rd.bisped.net:444/download.php?id=win-lite'},
      {'download_url': '/other.php?id=win-lite'},
    ]) {
      expect(() => syntheticRelease(fields), throwsFormatException,
          reason: fields.keys.first);
    }
  });

  test('signed previews may advance to stable but stable never selects an RC',
      () {
    expect(birdeskUpdateChannel('2.0.0-rc.10'), 'signed');
    expect(birdeskUpdateChannel('2.0.0'), 'stable');
    final preview = syntheticCatalog(signed);
    final stable = syntheticCatalog({
      'version': '2.0.0',
      'channel': 'stable',
      'code_signed': true,
    });
    for (final channel in ['stable', 'signed']) {
      expect(
          parseEditionRelease(stable, 'lite', updateChannel: channel).version,
          '2.0.0');
      expect(
          () => parseEditionRelease(
              syntheticCatalog({'version': '2.0.0', 'channel': 'stable'}),
              'lite',
              updateChannel: channel),
          throwsFormatException);
      expect(
          () => parseEditionRelease(
              syntheticCatalog({...signed, 'channel': 'stable'}), 'lite',
              updateChannel: channel),
          throwsFormatException);
    }
    expect(() => parseEditionRelease(preview, 'lite', updateChannel: 'stable'),
        throwsFormatException);
    expect(
        parseEditionRelease(preview, 'lite', updateChannel: 'signed').githubUrl,
        primary);
  });

  test(
      'the metadata request goes directly to BISPED and requires a signed release',
      () async {
    const file = 'birdesk-technician-2.0.0-windows-x64.exe';
    const url = '${github}v2.0.0/$file';
    final channel = kBirdeskAppVersion.contains('-rc.') ? 'signed' : 'stable';
    Future<BirdeskReleaseInfo> check(bool signed) => http.runWithClient(
        () => fetchLatestTechnicianRelease(),
        () => MockClient((req) async {
              expect(req.followRedirects, isFalse);
              expect(req.url.toString(),
                  'https://rd.bisped.net/api/latest.php?channel=$channel');
              return http.Response(
                  syntheticCatalog({
                    'channel': 'stable',
                    'code_signed': signed,
                    'version': '2.0.0',
                    'filename': file,
                    'github_url': url,
                  }, edition: 'technician'),
                  200);
            }));
    expect((await check(true)).githubUrl, url);
    await expectLater(check(false), throwsFormatException);
  });

  test('GitHub is optional and pinned to the signed edition, tag and asset',
      () {
    for (final fields in [
      {'github_url': null},
      {'github_url': true},
      {'github_url': '$primary?other=1'},
      {'github_url': primary.replaceFirst('https:', 'http:')},
      {'github_url': primary.replaceFirst('github.com', 'github.com.example')},
      {'github_url': primary.replaceFirst('bispednet', 'other')},
      {'github_url': primary.replaceFirst('v2.0.0', 'v2.1.0')},
      {
        'filename': 'other.exe',
        'github_url': '${github}v2.0.0-rc.11/other.exe'
      },
      {'code_signed': false},
    ]) {
      final release = syntheticRelease({...signed, ...fields});
      expect(release.githubUrl, isNull);
      expect(release.downloadUrl, fallback);
    }
    final tech = parseLatestTechnicianRelease(syntheticCatalog({
      ...signed,
      'filename': name.replaceFirst('lite', 'technician'),
      'github_url': primary.replaceFirst('lite', 'technician'),
    }, edition: 'technician'));
    expect(tech.githubUrl, primary.replaceFirst('lite', 'technician'));
    expect(tech.downloadUrl, endsWith('id=win-technician'));
  });

  group('verified package download', () {
    late Directory temp;
    late File staging;
    setUp(() async {
      temp = await Directory.systemTemp.createTemp('birdesk-updater-test-');
      staging = File.fromUri(temp.uri.resolve('synthetic.part'));
    });
    tearDown(() async {
      if (await staging.exists()) await staging.delete();
      await temp.delete();
    });

    Future<bool> download(
      List<String> chunks, {
      int? length,
      int status = 200,
      bool cancelDuringHash = false,
    }) async {
      var cancelled = false;
      final client = MockClient.streaming((request, _) async {
        expect(request.followRedirects, isFalse);
        final stream = Stream<List<int>>.fromIterable(chunks.map(utf8.encode));
        return http.StreamedResponse(stream, status, contentLength: length);
      });
      try {
        return await downloadBirdeskPackage(
          client,
          syntheticRelease(),
          staging,
          cancelled: () => cancelled,
          onProgress: (received) => expect(received, inInclusiveRange(1, 3)),
          onVerifying: () => cancelled = cancelDuringHash,
        );
      } finally {
        client.close();
      }
    }

    test('accepts a complete chunked response with the right SHA-256',
        () async {
      expect(await download(['a', 'bc']), isTrue);
      expect(await staging.readAsString(), 'abc');
    });

    test('rejects redirects, truncated, oversize and corrupted files',
        () async {
      await expectLater(
          download([], status: 302), throwsA(isA<HttpException>()));
      await expectLater(download(['abc'], length: 4), throwsFormatException);
      await expectLater(download(['ab']), throwsFormatException);
      await expectLater(download(['a', 'bcd']), throwsFormatException);
      await expectLater(download(['abd']), throwsFormatException);
    });

    test('cancelling the final verification suppresses the handoff', () async {
      expect(await download(['abc'], cancelDuringHash: true), isFalse);
    });

    final requests = <String>[];
    final progress = <int>[];
    Future<bool> fromSources(http.StreamedResponse Function(Uri) serve,
        {bool cancelOnVerify = false}) async {
      requests.clear();
      progress.clear();
      var cancelled = false;
      final client = MockClient.streaming((request, _) async {
        expect(request.followRedirects, isFalse);
        requests.add(request.url.toString());
        return serve(request.url);
      });
      try {
        return await downloadBirdeskPackage(
            client, syntheticRelease(signed), staging,
            cancelled: () => cancelled,
            onProgress: progress.add,
            onVerifying: () => cancelled = cancelOnVerify);
      } finally {
        client.close();
      }
    }

    http.StreamedResponse body(String text, {int status = 200}) =>
        http.StreamedResponse(Stream.value(utf8.encode(text)), status);
    http.StreamedResponse redirect(String location) =>
        http.StreamedResponse(const Stream.empty(), 302,
            headers: {'location': location});

    test(
        'GitHub and its HTTPS asset redirects never use the local mirror on success',
        () async {
      const cdn =
          'https://release-assets.githubusercontent.com/path/file?example=1';
      const object = 'https://objects.githubusercontent.com/path/file';
      expect(
          await fromSources((uri) {
            if (uri.toString() == primary) return redirect(cdn);
            if (uri.toString() == cdn) return redirect(object);
            return body('abc');
          }),
          isTrue);
      expect(requests, [primary, cdn, object]);
      expect(await staging.readAsString(), 'abc');
    });

    test('an unsafe or looping redirect falls back without following it',
        () async {
      for (final target in [
        'https://example.test/asset',
        'https://objects.githubusercontent.com.example.test/asset',
        'http://release-assets.githubusercontent.com/asset',
        'https://objects.githubusercontent.com:8443/asset',
        'https://example@objects.githubusercontent.com/asset',
        '../path',
      ]) {
        expect(
            await fromSources((uri) =>
                uri.host == 'github.com' ? redirect(target) : body('abc')),
            isTrue);
        expect(requests, [primary, fallback]);
      }
      const loop = 'https://objects.githubusercontent.com/loop';
      expect(
          await fromSources((uri) =>
              uri.toString() == fallback ? body('abc') : redirect(loop)),
          isTrue);
      expect(requests, [primary, loop, loop, fallback]);
    });

    test(
        'network, length and SHA-256 failures retry the same verified release once',
        () async {
      for (final fail in <http.StreamedResponse Function()>[
        () => throw TimeoutException('Synthetic timeout'),
        () => throw http.ClientException('Synthetic transport failure'),
        () => body('', status: 503),
        () => body('ab'),
        () => body('abcd'),
        () => body('bad'),
      ]) {
        expect(
            await fromSources(
                (uri) => uri.host == 'github.com' ? fail() : body('abc')),
            isTrue);
        expect(requests, [primary, fallback]);
        expect(progress.sublist(progress.length - 2), [0, 3]);
        expect(await staging.readAsString(), 'abc');
      }
    });

    test('neither a bad mirror nor a cancelled download can complete',
        () async {
      await expectLater(fromSources((_) => body('bad')), throwsFormatException);
      expect(requests, [primary, fallback]);
      expect(
          await fromSources((_) => body('abc'), cancelOnVerify: true), isFalse);
      expect(requests, [primary]);
    });
  });
}
