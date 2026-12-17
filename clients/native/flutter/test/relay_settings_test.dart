import 'dart:io';
import 'package:flutter_hbb/birdesk/address_book_store.dart';
import 'package:flutter/material.dart';
import 'package:flutter_hbb/birdesk/relay_settings.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test(
      'a server change keeps the original address book and cloud login separate',
      () {
    final root = Directory('synthetic');
    final original = BirdeskDirectoryScope('');
    final first = BirdeskDirectoryScope('a' * 64);
    final second = BirdeskDirectoryScope('b' * 64);
    expect(original.directory(root), same(root));
    expect(original.localOnly, isFalse);
    expect(first.localOnly, isTrue);
    expect(first.directory(root).path, isNot(second.directory(root).path));
    expect(first.directory(root).path, isNot(root.path));
    expect(() => BirdeskDirectoryScope('../x'), throwsFormatException);
  });

  test('only fixed local relay actions can reach the native wizard', () {
    for (final en in [false, true]) {
      final lang = en ? 'en' : 'it';
      expect(RelaySettings.command(reset: false, english: en),
          '--birdesk-relay-import-$lang');
      expect(RelaySettings.command(reset: true, english: en),
          '--birdesk-relay-reset-$lang');
    }
  });

  testWidgets(
      'a dedicated network alone offers reset and no file is chosen on launch',
      (tester) async {
    final actions = <String>[];
    Future<void> render(bool managed) => tester.pumpWidget(MaterialApp(
          home: Scaffold(
            body: SizedBox(
              width: 235,
              child: RelaySettings(
                managed: managed,
                launch: (action) async {
                  actions.add(action);
                },
              ),
            ),
          ),
        ));
    await render(false);
    expect(actions, isEmpty);
    expect(find.byType(TextButton), findsNothing);
    await tester.tap(find.byIcon(Icons.file_open_outlined));
    expect(actions.single, startsWith('--birdesk-relay-import-'));
    await render(true);
    await tester.tap(find.byType(TextButton));
    expect(actions.last, startsWith('--birdesk-relay-reset-'));
    expect(actions.length, 2);
    expect(tester.takeException(), isNull);
  });
}
