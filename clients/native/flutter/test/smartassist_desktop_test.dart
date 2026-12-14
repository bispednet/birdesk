import 'dart:io';

import 'package:flutter_hbb/birdesk/management_policy.dart';
import 'package:flutter_hbb/birdesk/smartassist_desktop.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  const local = BirdeskManagementPolicy.localStoreUrl;
  const network = 'https://store.example.test/smartassist/';
  late Directory root;
  late File target;
  late List<String> launches;

  setUp(() async {
    root = await Directory.systemTemp.createTemp('birdesk-smartassist-test-');
    target =
        File.fromUri(root.uri.resolve('Birdesk/SmartAssist/SmartAssist.exe'));
    launches = [];
  });
  tearDown(() => root.delete(recursive: true));

  Future<SmartAssistDestination> open(String url,
          {bool hasOverride = true, bool fail = false}) =>
      openWindowsSmartAssist(BirdeskManagementPolicy(url),
          hasOverride: hasOverride,
          findProgramFiles: () => root.path,
          launch: (file) async {
            launches.add(file);
            if (fail) throw const ProcessException('fixture', []);
          });

  test('missing local desktop offers installation without launching a WebView',
      () async {
    for (final url in [
      local,
      'http://localhost:8095/smartassist/',
      'http://[::1]:8095/smartassist/'
    ]) {
      expect(await open(url), SmartAssistDestination.install);
    }
    expect(await open(network), SmartAssistDestination.network);
    expect(launches, isEmpty);
  });

  test('Technician opens only the installed executable even on a second click',
      () async {
    await target.create(recursive: true);
    expect(
        await open(local, hasOverride: false), SmartAssistDestination.desktop);
    expect(await open(local), SmartAssistDestination.desktop);
    expect(launches, [target.path, target.path]);
  });

  test('explicit LAN shop is retained unless the desktop opens that same shop',
      () async {
    await target.create(recursive: true);
    final metadata = File.fromUri(target.parent.uri.resolve('launch.json'));
    for (final body in [
      'invalid',
      '{"url":"$local"}',
      '{"url":"https://other.example.test/smartassist/"}'
    ]) {
      await metadata.writeAsString(body);
      expect(await open(network), SmartAssistDestination.network);
    }
    expect(launches, isEmpty);
    await metadata.writeAsString('{"url":"$network"}');
    expect(await open(network), SmartAssistDestination.desktop);
    expect(launches, [target.path]);
  });

  test('a compiled server default does not replace an installed desktop',
      () async {
    expect(await open(network, hasOverride: false),
        SmartAssistDestination.network);
    await target.create(recursive: true);
    expect(await open(network, hasOverride: false),
        SmartAssistDestination.desktop);
    expect(launches, [target.path]);
  });

  test('failed launch offers repair without falling through to a WebView',
      () async {
    await target.create(recursive: true);
    expect(await open(local, fail: true), SmartAssistDestination.repair);
    expect(launches, [target.path]);
  });
}
