import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_hbb/birdesk/technician_switcher.dart';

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
}
