import 'package:flutter_hbb/birdesk/access_state.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('receiver state distinguishes missing, stopped and unverified',
      () async {
    for (final startup in ['manual', 'disabled', 'missing-service']) {
      final state = await AccessState.read(
          installed: true,
          query: (key) async {
            if (key == 'birdesk-autostart-state') return startup;
            if (key == 'birdesk-fixed-state') throw StateError('offline');
            return 'false';
          });
      expect(state.canChange, isFalse);
      expect(state.canToggle, isTrue);
      expect(state.password, FixedPasswordState.unknown);
    }
    expect(FixedPasswordState.parse('unexpected'), FixedPasswordState.unknown);
  });

  test('a portable copy cannot manage a different installation', () async {
    final state = await AccessState.read(
        installed: true,
        query: (key) async {
          if (key == 'birdesk-fixed-state') return 'other-copy';
          if (key == 'birdesk-autostart-state') return 'automatic';
          return 'true';
        });
    expect(state.otherCopy, isTrue);
    expect(state.canChange, isFalse);
    expect(state.canToggle, isFalse);
  });

  test('change needs an ACK even when a fixed password already exists', () {
    const state = AccessState(
        password: FixedPasswordState.active,
        installed: true,
        running: true,
        startup: 'manual');
    expect(state.check(accepted: false, removing: false),
        PasswordResult.unconfirmed);
    expect(state.check(accepted: true, removing: false), PasswordResult.saved);
    expect(state.check(accepted: true, removing: true),
        PasswordResult.unconfirmed);
  });

  test('removal requires both ACK and explicit unset state', () {
    for (final password in FixedPasswordState.values) {
      final state = AccessState(password: password);
      expect(state.check(accepted: false, removing: true),
          PasswordResult.unconfirmed);
      expect(
          state.check(accepted: true, removing: true),
          password == FixedPasswordState.unset
              ? PasswordResult.removed
              : PasswordResult.unconfirmed);
    }
  });

  test('local sync is independent of the host ACK, retry reads only', () async {
    final calls = <String>[];
    Future<String> query(String key) async {
      calls.add(key);
      return switch (key) {
        'birdesk-fixed-state' => 'unset',
        'birdesk-service-running' || 'birdesk-security-sync-pending' => 'true',
        'birdesk-autostart-state' => 'automatic',
        'birdesk-retry-security-sync' => 'false',
        _ => throw StateError('unexpected query')
      };
    }

    final initial = await AccessState.read(installed: true, query: query);
    expect(initial.check(accepted: true, removing: true),
        PasswordResult.pendingSync);
    final synced =
        await AccessState.read(installed: true, query: query, retrySync: true);
    expect(synced.syncPending, isFalse);
    expect(
        calls.where((k) => k == 'birdesk-retry-security-sync'), hasLength(1));
  });

  test('disabled authentication does not appear active in Technician', () {
    const state = AccessState(password: FixedPasswordState.inactive);
    expect(
        state.check(accepted: true, removing: false), PasswordResult.inactive);
    expect(state.password.canRemove, isTrue);
    expect(FixedPasswordState.managed.canChange, isFalse);
    expect(FixedPasswordState.preset.canChange, isFalse);
  });

  test('portable access state does not depend on Windows service checks',
      () async {
    final state = await AccessState.read(
        installed: false,
        query: (key) async {
          if (key == 'birdesk-fixed-state') return 'unset';
          if (key == 'birdesk-security-sync-pending') return 'false';
          throw StateError('service unavailable');
        });
    expect(state.canChange, isTrue);
    expect(state.canToggle, isFalse);
  });

  test('a delayed poll cannot overwrite a regenerated or hidden code', () {
    final code = TemporaryPassword();
    final poll = code.revision;
    expect(code.accept(poll, 'fixture-a'), isTrue);
    final next = code.invalidate();
    expect(code.available, isFalse);
    expect(code.accept(next, 'fixture-b'), isTrue);
    expect(code.accept(poll, 'fixture-a'), isFalse);
    expect(code.value, 'fixture-b');
    code.invalidate();
    expect(code.accept(next, 'fixture-b'), isFalse);
    expect(code.available, isFalse);
    expect(code.accept(code.revision, ''), isFalse);
  });
}
