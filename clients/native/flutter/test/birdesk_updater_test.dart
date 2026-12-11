import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_hbb/birdesk/birdesk_updater.dart';
import 'package:flutter_hbb/birdesk/technician_switcher.dart';

void main() {
  test('compareBirdeskVersions orders SemVer and prerelease tags accurately', () {
    expect(compareBirdeskVersions('2.0.0-rc.6', '2.0.0-rc.7'), greaterThan(0));
    expect(compareBirdeskVersions('2.0.0-rc.7', '2.0.0-rc.10'), greaterThan(0));
    expect(compareBirdeskVersions('2.0.0-rc.7', '2.0.0'), greaterThan(0));
    expect(compareBirdeskVersions('2.0.0-rc.7', '2.0.0-rc.7'), 0);
    expect(compareBirdeskVersions('2.0.0-rc.7', '2.0.0-rc.6'), lessThan(0));
    expect(compareBirdeskVersions('2.0.0', '2.0.0-rc.9'), lessThan(0));
    expect(compareBirdeskVersions('invalid', '2.0.0-rc.7'), 0);
  });

  test('parseEditionRelease parses lite and technician separately', () {
    final jsonBody = jsonEncode({
      'editions': {
        'lite': {
          'id': 'win-lite',
          'version': '2.0.0-rc.7',
          'filename': 'birdesk-lite.exe',
          'size_bytes': 24000000,
          'sha256': 'b' * 64,
          'download_url': '../download.php?id=win-lite',
        },
        'technician': {
          'id': 'win-tech',
          'version': '2.0.0-rc.7',
          'filename': 'birdesk-technician.exe',
          'size_bytes': 24100000,
          'sha256': 'c' * 64,
          'download_url': '../download.php?id=win-tech',
        },
      }
    });
    final lite = parseEditionRelease(jsonBody, 'lite');
    final tech = parseEditionRelease(jsonBody, 'technician');
    expect(lite.id, 'win-lite');
    expect(tech.id, 'win-tech');
    expect(lite.downloadUrl, 'https://rd.bisped.net/download.php?id=win-lite');
  });
}
