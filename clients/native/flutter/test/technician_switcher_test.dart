import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_hbb/birdesk/technician_switcher.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

BirdeskReleaseInfo syntheticRelease(
    [Map<String, dynamic> overrides = const {}]) {
  final body = jsonEncode({
    'editions': {
      'lite': {
        'id': 'win-lite',
        'edition': 'lite',
        'platform': 'windows',
        'architecture': 'x86_64',
        'version': '2.0.0-rc.11',
        'filename': 'birdesk-lite.exe',
        'size_bytes': 3,
        'sha256': computeSha256Hex(utf8.encode('abc')),
        'download_url': '../download.php?id=win-lite',
        'code_signed': false,
        ...overrides,
      },
    },
  });
  return parseEditionRelease(body, 'lite');
}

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
    ]) {
      expect(() => syntheticRelease(fields), throwsFormatException,
          reason: fields.keys.first);
    }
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
  });
}
