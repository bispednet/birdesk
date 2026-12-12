/// Read-only state reported by the receiver. An IPC error must never look
/// like a successful removal or an invitation to overwrite an existing value.
enum FixedPasswordState {
  unknown,
  unset,
  active,
  inactive,
  invalid,
  managed,
  preset,
  otherCopy;

  static FixedPasswordState parse(String value) => switch (value) {
        'unset' => unset,
        'active' => active,
        'inactive' => inactive,
        'invalid' => invalid,
        'managed' => managed,
        'preset' => preset,
        'other-copy' => otherCopy,
        _ => unknown,
      };

  bool get configured => this == active || this == inactive;
  bool get canRemove => configured || this == invalid;
  bool get canChange => canRemove || this == unset;
}

enum PasswordResult { saved, removed, inactive, pendingSync, unconfirmed }

class AccessState {
  final FixedPasswordState password;
  final bool installed;
  final bool running;
  final String startup;
  final bool syncPending;

  const AccessState({
    this.password = FixedPasswordState.unknown,
    this.installed = false,
    this.running = false,
    this.startup = 'unavailable',
    this.syncPending = false,
  });

  bool get canChange => password.canChange && (!installed || running);
  bool get otherCopy => password == FixedPasswordState.otherCopy;
  bool get canToggle =>
      installed &&
      !otherCopy &&
      const ['automatic', 'manual', 'disabled', 'missing-service']
          .contains(startup);

  PasswordResult check({required bool accepted, required bool removing}) {
    // A set -> set change cannot be inferred by reading a boolean afterwards.
    if (!accepted ||
        !canChange ||
        (removing
            ? password != FixedPasswordState.unset
            : !password.configured)) {
      return PasswordResult.unconfirmed;
    }
    if (syncPending) return PasswordResult.pendingSync;
    if (removing) return PasswordResult.removed;
    if (password == FixedPasswordState.inactive) return PasswordResult.inactive;
    return PasswordResult.saved;
  }

  static Future<AccessState> read({
    required bool installed,
    required Future<String> Function(String) query,
    bool retrySync = false,
  }) async {
    Future<String> safe(String key) async {
      try {
        return await query(key);
      } catch (_) {
        return 'unavailable';
      }
    }

    final startup =
        installed ? await safe('birdesk-autostart-state') : 'not-installed';
    final running =
        installed && await safe('birdesk-service-running') == 'true';
    final password =
        FixedPasswordState.parse(await safe('birdesk-fixed-state'));
    final pending = await safe(retrySync && password.canChange
        ? 'birdesk-retry-security-sync'
        : 'birdesk-security-sync-pending');
    return AccessState(
      installed: installed,
      running: running,
      startup: startup,
      password: password,
      syncPending: pending != 'false',
    );
  }
}

/// An old poll may finish after a click on Regenerate or a window close.
class TemporaryPassword {
  int _revision = 0;
  String _value = '';
  String get value => _value;
  int get revision => _revision;
  bool get available => _value.isNotEmpty;

  int invalidate() {
    _value = '';
    return ++_revision;
  }

  bool accept(int revision, String value) {
    if (_revision != revision || value.isEmpty) return false;
    _value = value;
    return true;
  }
}
