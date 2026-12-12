import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_hbb/birdesk/unattended_access_panel.dart';
import 'package:flutter_hbb/generated_bridge.dart';
import 'package:flutter_hbb/models/platform_model.dart';
import 'package:flutter_test/flutter_test.dart';

class _Receiver extends Fake implements RustdeskImpl {
  String state = 'active';
  bool running = true;
  bool pending = false;
  bool failWrite = false;
  int writes = 0;
  int startupChanges = 0;

  @override
  String mainGetLocalOption({required String key, dynamic hint}) => 'it';

  @override
  bool mainIsInstalled({dynamic hint}) => true;

  @override
  Future<String> mainGetCommon({required String key, dynamic hint}) async {
    switch (key) {
      case 'birdesk-autostart-state':
        return 'automatic';
      case 'birdesk-service-running':
        return running.toString();
      case 'birdesk-fixed-state':
        return running ? state : 'unavailable';
      case 'birdesk-security-sync-pending':
        return pending.toString();
      case 'birdesk-retry-security-sync':
        pending = false;
        return 'false';
      default:
        throw StateError('Unexpected operation');
    }
  }

  @override
  Future<bool> mainSetPermanentPasswordWithResult(
      {required String password, dynamic hint}) async {
    writes++;
    if (failWrite) throw StateError('Receiver unavailable');
    state = password.isEmpty ? 'unset' : 'active';
    return true;
  }

  @override
  Future<void> mainBirdeskSetAutostart(
      {required bool enabled, dynamic hint}) async {
    startupChanges++;
    running = enabled;
  }
}

Future<void> _showPanel(WidgetTester tester, _Receiver receiver) async {
  platformFFI.setBindingForTesting(receiver);
  await tester.pumpWidget(const MaterialApp(
      home: Scaffold(
    body: SingleChildScrollView(
        child: SizedBox(width: 410, child: BirdeskUnattendedAccessPanel())),
  )));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('changing and clearing leave automatic startup alone',
      (tester) async {
    final receiver = _Receiver();
    await _showPanel(tester, receiver);
    for (final field in [0, 1]) {
      await tester.enterText(
          find.byType(TextField).at(field), 'synthetic-example');
    }
    await tester.tap(find.text('Salva password fissa'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Password fissa salvata.'), findsOneWidget);
    expect(find.text('synthetic-example'), findsNothing);
    await tester.tap(find.text('Rimuovi password fissa'));
    await tester.pumpAndSettle();
    expect(find.text('Nessuna password fissa'), findsOneWidget);
    expect(find.text('Rimuovi password fissa'), findsNothing);
    expect(receiver.writes, 2);
    expect(receiver.startupChanges, 0);
  });

  testWidgets('a failed removal leaves the controls usable', (tester) async {
    final receiver = _Receiver()..failWrite = true;
    await _showPanel(tester, receiver);
    await tester.tap(find.text('Rimuovi password fissa'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Rimozione non confermata.'), findsOneWidget);
    expect(find.text('Password fissa attiva'), findsOneWidget);
    receiver.failWrite = false;
    await tester.tap(find.text('Rimuovi password fissa'));
    await tester.pumpAndSettle();
    expect(find.text('Nessuna password fissa'), findsOneWidget);
    expect(receiver.writes, 2);
  });

  testWidgets('retrying local synchronization does not repeat the write',
      (tester) async {
    final receiver = _Receiver();
    await _showPanel(tester, receiver);
    receiver.pending = true;
    await tester.tap(find.text('Rimuovi password fissa'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Modifica confermata dal ricevitore.'),
        findsOneWidget);
    await tester.ensureVisible(find.text('Riprova sincronizzazione'));
    await tester.tap(find.text('Riprova sincronizzazione'));
    await tester.pumpAndSettle();
    expect(find.text('Profilo locale sincronizzato.'), findsOneWidget);
    expect(receiver.writes, 1);
  });

  testWidgets('stopped service needs explicit repair before modification',
      (tester) async {
    final receiver = _Receiver()..running = false;
    await _showPanel(tester, receiver);
    expect(find.text('Password non verificata'), findsOneWidget);
    expect(find.byType(TextField), findsNothing);
    await tester.tap(find.text('Avvia e ripara con avvio automatico'));
    await tester.pumpAndSettle();
    expect(find.text('Password fissa attiva'), findsOneWidget);
    expect(receiver.startupChanges, 1);
    expect(receiver.writes, 0);
  }, skip: !Platform.isWindows);

  testWidgets(
      'portable copy alongside registered copy gives directions instead of editing',
      (tester) async {
    final receiver = _Receiver()..state = 'other-copy';
    await _showPanel(tester, receiver);
    expect(find.textContaining('Chiudi la copia portatile'), findsOneWidget);
    expect(find.byType(TextField), findsNothing);
    expect(find.byType(SwitchListTile), findsNothing);
  });
}
