import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_hbb/birdesk/birdesk_updater.dart';
import 'package:flutter_hbb/birdesk/technician_switcher.dart';

void main() {
  test('saving update preferences keeps other fields and rejects damaged JSON',
      () async {
    final directory =
        await Directory.systemTemp.createTemp('birdesk-pref-test-');
    final file = File.fromUri(directory.uri.resolve('birdesk-updater.json'));
    try {
      await saveBirdeskUpdatePreference(file, false);
      expect(jsonDecode(await file.readAsString()), {'auto_check': false});
      await file.writeAsString('{"auto_check": false, "other": 37}');
      await saveBirdeskUpdatePreference(file, true);
      expect(jsonDecode(await file.readAsString()),
          {'auto_check': true, 'other': 37});
      await file.writeAsString('{"invalid":');
      await expectLater(
          saveBirdeskUpdatePreference(file, false), throwsFormatException);
      expect(await file.readAsString(), '{"invalid":');
    } finally {
      if (await file.exists()) await file.delete();
      await directory.delete();
    }
  });

  test('compareBirdeskVersions orders SemVer and prerelease tags accurately',
      () {
    expect(compareBirdeskVersions('2.0.0-rc.6', '2.0.0-rc.7'), greaterThan(0));
    expect(compareBirdeskVersions('2.0.0-rc.7', '2.0.0-rc.10'), greaterThan(0));
    expect(compareBirdeskVersions('2.0.0-rc.7', '2.0.0'), greaterThan(0));
    expect(compareBirdeskVersions('2.0.0-rc.7', '2.0.0-rc.7'), 0);
    expect(compareBirdeskVersions('2.0.0-rc.7', '2.0.0-rc.6'), lessThan(0));
    expect(compareBirdeskVersions('2.0.0', '2.0.0-rc.9'), lessThan(0));
    expect(compareBirdeskVersions('2.0.0+build.2', 'v2.0.0+build.5'), 0);
    expect(compareBirdeskVersions('invalid', '2.0.0-rc.7'), 0);
  });

  test('malformed versions never trigger an update', () {
    for (final version in [
      '2.0.1-',
      '2.0.1-rc..4',
      '2.0.1-rc.04',
      '2.0.1+',
      '0x3.0.0',
      '02.0.1',
      r'2.0.1+$'
    ]) {
      expect(isBirdeskVersion(version), isFalse, reason: version);
      expect(compareBirdeskVersions('2.0.0', version), 0);
    }
  });

  test('an installed copy upgrades in place and first install needs consent',
      () {
    final runningInstalled = isRegisteredBirdeskCopy(
        r'D:\Programmi e app\Birdesk\birdesk.exe',
        r'd:\Programmi e app\birdesk');
    expect(runningInstalled, isTrue);
    expect(
        isRegisteredBirdeskCopy(
            r'\\?\D:\Apps\Birdesk\birdesk.exe', r'D:\Apps\Birdesk'),
        isTrue);
    expect(
        birdeskUpdateMode(
                installOnPc: true,
                installed: true,
                runningInstalled: runningInstalled)
            .arguments,
        ['--update']);
    expect(
        birdeskUpdateMode(
                installOnPc: false,
                installed: true,
                runningInstalled: runningInstalled)
            .arguments,
        isEmpty);
    expect(
        birdeskUpdateMode(
                installOnPc: true, installed: false, runningInstalled: false)
            .arguments,
        ['--install']);
    expect(
        birdeskUpdateMode(
                installOnPc: false, installed: false, runningInstalled: false)
            .arguments,
        isEmpty);
  });

  test('portable packages cannot overwrite a separate installed edition', () {
    const root = r'C:\Users\Test\AppData\Local';
    const extracted = r'C:\Users\Test\AppData\Local\birdesk\birdesk.exe';
    final registered = isRegisteredBirdeskCopy(extracted, r'D:\Apps\Birdesk');
    expect(registered, isFalse);
    expect(
        () => birdeskUpdateMode(
            installOnPc: true, installed: true, runningInstalled: registered),
        throwsStateError);
    expect(
        birdeskUpdateMode(
            installOnPc: false, installed: true, runningInstalled: registered),
        BirdeskUpdateMode.portable);
    expect(birdeskPortablePath(root, 'lite'),
        r'C:\Users\Test\AppData\Local\Birdesk-Downloads\birdesk-lite.exe');
    expect(birdeskPortablePath(root, 'technician'),
        isNot(birdeskPortablePath(root, 'lite')));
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
