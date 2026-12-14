import 'dart:convert';
import 'dart:io';

import 'package:path/path.dart' as path;

import '../native/win32.dart' if (dart.library.html) '../web/win32.dart';
import 'management_policy.dart';

enum SmartAssistDestination { desktop, network, install, repair }

Future<void> _launchDesktop(String executable) async {
  // The installed host owns the single-instance mutex, the logged-in window
  // and the service recovery screen. Pass no session data or URL to it.
  await Process.start(executable, const [],
      workingDirectory: path.dirname(executable),
      mode: ProcessStartMode.detached);
}

Future<bool> _matchesNetworkTarget(
    String folder, BirdeskManagementPolicy policy) async {
  try {
    final metadata = File(path.join(folder, 'launch.json'));
    if (await FileSystemEntity.type(metadata.path, followLinks: false) !=
        FileSystemEntityType.file) return false;
    final config = jsonDecode(await metadata.readAsString());
    if (config is! Map || config['url'] is! String) return false;
    final installed = BirdeskManagementPolicy(config['url'] as String);
    return policy.origin == installed.origin;
  } catch (_) {
    // Unknown host configuration cannot be assumed to match another shop.
    return false;
  }
}

/// Route Windows to the installed application, except for an explicitly
/// selected different shop. Never open a second WebView for local Store.
Future<SmartAssistDestination> openWindowsSmartAssist(
  BirdeskManagementPolicy policy, {
  required bool hasOverride,
  String? Function() findProgramFiles = windowsProgramFilesX64,
  Future<void> Function(String) launch = _launchDesktop,
}) async {
  final local = policy.isDefaultLocalStore;
  try {
    final root = findProgramFiles();
    if (root == null || !path.isAbsolute(root)) {
      return local
          ? SmartAssistDestination.repair
          : SmartAssistDestination.network;
    }
    final vendor = path.join(root, 'Birdesk');
    final folder = path.join(vendor, 'SmartAssist');
    final exe = path.join(folder, 'SmartAssist.exe');
    for (final entry in [vendor, folder, exe]) {
      final type = await FileSystemEntity.type(entry, followLinks: false);
      if (type == FileSystemEntityType.notFound) {
        return local
            ? SmartAssistDestination.install
            : SmartAssistDestination.network;
      }
      if (type !=
          (entry == exe
              ? FileSystemEntityType.file
              : FileSystemEntityType.directory)) {
        return local
            ? SmartAssistDestination.repair
            : SmartAssistDestination.network;
      }
    }
    if (!local && hasOverride && !await _matchesNetworkTarget(folder, policy)) {
      return SmartAssistDestination.network;
    }
    try {
      await launch(exe);
      return SmartAssistDestination.desktop;
    } catch (_) {
      return SmartAssistDestination.repair;
    }
  } catch (_) {
    return local
        ? SmartAssistDestination.repair
        : SmartAssistDestination.network;
  }
}
