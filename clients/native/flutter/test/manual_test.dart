import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_hbb/birdesk/manual.dart';
import 'package:flutter_hbb/common.dart' show DesktopType;
import 'package:flutter_hbb/desktop/pages/desktop_setting_page.dart';
import 'package:flutter_hbb/models/peer_tab_model.dart' show PeerTabIndex;
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('links use only the public guide, language and a static chapter', () {
    for (final topic in ManualTopic.values) {
      expect(topic.slug, matches(RegExp(r'^rd-[a-z]+$')));
      expect(topic.uri(english: false).toString(),
          'https://rd.bisped.net/manuale/#${topic.slug}');
      expect(topic.uri(english: true).toString(),
          'https://rd.bisped.net/manual/#${topic.slug}');
    }
  });

  test('Lite options and Technician peer tabs select relevant chapters', () {
    expect(List.generate(5, ManualTopic.liteOption), [
      ManualTopic.setup,
      ManualTopic.sync,
      ManualTopic.switchEdition,
      ManualTopic.update,
        ManualTopic.network,
    ]);
    ManualTopic peers(PeerTabIndex tab, bool populated) =>
        ManualTopic.workstation(tab.index, hasPeers: populated);
    expect(peers(PeerTabIndex.recent, false), ManualTopic.connect);
    expect(peers(PeerTabIndex.recent, true), ManualTopic.recent);
    expect(peers(PeerTabIndex.fav, false), ManualTopic.recent);
    expect(peers(PeerTabIndex.ab, true), ManualTopic.contacts);
  });

  test('every Technician settings section has a dedicated chapter', () {
    expect(SettingsTabKey.values.map(DesktopSettingPage.topicFor), [
      ManualTopic.general,
      ManualTopic.setup,
      ManualTopic.network,
      ManualTopic.display,
      ManualTopic.sync,
      ManualTopic.printer,
      ManualTopic.update,
    ]);
  });

  testWidgets('F1 works on a local page and ignores modifiers and repeats',
      (tester) async {
    var opens = 0;
    await tester.pumpWidget(MaterialApp(
      builder: (_, child) => ManualShortcut(
        window: DesktopType.main,
        onOpen: () => opens++,
        child: child!,
      ),
      home: const Scaffold(),
    ));
    await tester.pumpAndSettle();
    await tester.sendKeyDownEvent(LogicalKeyboardKey.f1);
    await tester.sendKeyRepeatEvent(LogicalKeyboardKey.f1);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.f1);
    await tester.sendKeyDownEvent(LogicalKeyboardKey.controlLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.f1);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.controlLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.f2);
    expect(opens, 1);
  });

  testWidgets('session windows leave F1 to the existing keyboard path',
      (tester) async {
    for (final window
        in DesktopType.values.where((w) => w != DesktopType.main)) {
      var opens = 0;
      var forwarded = 0;
      await tester.pumpWidget(MaterialApp(
        builder: (_, child) => CallbackShortcuts(
          bindings: {
            const SingleActivator(LogicalKeyboardKey.f1): () => forwarded++
          },
          child: ManualShortcut(
            window: window,
            onOpen: () => opens++,
            child: child!,
          ),
        ),
        home: const Scaffold(),
      ));
      await tester.pumpAndSettle();
      await tester.sendKeyEvent(LogicalKeyboardKey.f1);
      expect(opens, 0, reason: window.name);
      expect(forwarded, 1, reason: window.name);
    }
  });

  testWidgets('the session action sends only a fixed local command',
      (tester) async {
    const channel = MethodChannel('mixin.one/flutter_multi_window_channel');
    final messenger = tester.binding.defaultBinaryMessenger;
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return true;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    await ManualTopic.openSessionHelp();
    expect(calls.single.method, 'birdesk_open_session_manual');
    expect(calls.single.arguments, {'targetWindowId': 0, 'arguments': null});
  });

  testWidgets('keyboard access to Help on a narrow embedded desktop',
      (tester) async {
    final opened = <ManualTopic>[];
    await tester.binding.setSurfaceSize(const Size(610, 415));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(MaterialApp(
      builder: (_, child) => ManualShortcut(
        window: DesktopType.main,
        onOpen: () => opened.add(ManualTopic.recent),
        child: child!,
      ),
      home: Scaffold(
        body: BirdeskHelpMenu(
          lite: false,
          english: false,
          current: () => ManualTopic.recent,
          onOpen: opened.add,
        ),
      ),
    ));
    await tester.pumpAndSettle();
    expect(find.byTooltip('Aiuto · F1'), findsOneWidget);
    await tester.sendKeyEvent(LogicalKeyboardKey.f1);
    await tester.sendKeyEvent(LogicalKeyboardKey.tab);
    await tester.pumpAndSettle();
    await tester.sendKeyEvent(LogicalKeyboardKey.enter);
    await tester.pumpAndSettle();
    expect(find.text('Manuale'), findsOneWidget);
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowDown);
    await tester.pumpAndSettle();
    await tester.sendKeyEvent(LogicalKeyboardKey.enter);
    await tester.pumpAndSettle();
    expect(opened, [ManualTopic.recent, ManualTopic.recent]);
  });

  testWidgets('F1 follows the focused field and the current dialog section',
      (tester) async {
    final opened = <ManualTopic>[];
    var section = 0;
    await tester.pumpWidget(MaterialApp(
      builder: (_, child) => ManualShortcut(
        window: DesktopType.main,
        onOpen: () => opened.add(ManualTarget.resolve(() => ManualTopic.lite)),
        child: child!,
      ),
      home: const Scaffold(
        body:
            ManualTarget(ManualTopic.fixed, child: TextField(autofocus: true)),
      ),
    ));
    await tester.pumpAndSettle();
    await tester.sendKeyEvent(LogicalKeyboardKey.f1);
    final closed = showManualDialog<void>(
      topic: () => ManualTopic.liteOption(section),
      context: tester.element(find.byType(Scaffold)),
      builder: (_) => const AlertDialog(content: Text('Options')),
    );
    await tester.pumpAndSettle();
    await tester.sendKeyEvent(LogicalKeyboardKey.f1);
    section = 3;
    await tester.sendKeyEvent(LogicalKeyboardKey.f1);
    Navigator.pop(tester.element(find.byType(AlertDialog)));
    await tester.pumpAndSettle();
    await closed;
    await tester.sendKeyEvent(LogicalKeyboardKey.f1);
    expect(opened, [
      ManualTopic.fixed,
      ManualTopic.setup,
      ManualTopic.update,
      ManualTopic.fixed,
    ]);
  });

  for (final lite in [true, false]) {
    for (final english in [true, false]) {
      testWidgets('help menu for lite=$lite english=$english', (tester) async {
        final opened = <ManualTopic>[];
        final topic = lite ? ManualTopic.lite : ManualTopic.recent;
        await tester.pumpWidget(MaterialApp(
          home: Scaffold(
            body: BirdeskHelpMenu(
              lite: lite,
              english: english,
              current: () => topic,
              onOpen: opened.add,
            ),
          ),
        ));
        await tester.tap(find.text(english ? 'Help' : 'Aiuto'));
        await tester.pumpAndSettle();
        expect(find.text('F1'), findsOneWidget);
        expect(find.text('SmartAssist'), lite ? findsNothing : findsOneWidget);
        await tester.tap(find.text(english ? 'Manual' : 'Manuale'));
        await tester.pumpAndSettle();
        expect(opened, [topic]);
      });
    }
  }
}
