import 'package:desktop_multi_window/desktop_multi_window.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import '../common.dart' show DesktopType, showToast;
import '../consts.dart' show kMainWindowId;
import '../models/peer_tab_model.dart' show PeerTabIndex;
import 'birdesk_i18n.dart';

/// Only public article IDs are allowed. Never derive a link from a peer, a
/// window title, a form field or the address of the shop's Store.
enum ManualTopic {
  lite('rd-lite'),
  password('rd-otp'),
  switchEdition('rd-switch'),
  connect('rd-connect'),
  recent('rd-recent'),
  contacts('rd-personal'),
  groups('rd-groups'),
  sync('rd-sync'),
  bridge('rd-bridge'),
  console('rd-console'),
  setup('rd-setup'),
  fixed('rd-fixed'),
  recover('rd-recover'),
  update('rd-update'),
  toolbar('rd-toolbar'),
  general('rd-general'),
  network('rd-network'),
  printer('rd-printer'),
  display('rd-display'),
  scale('rd-scale'),
  quality('rd-quality'),
  permissions('rd-permissions'),
  keyboard('rd-keyboard'),
  revoke('rd-revoke');

  const ManualTopic(this.slug);
  final String slug;

  Uri uri({required bool english}) => Uri(
        scheme: 'https',
        host: 'rd.bisped.net',
        path: english ? '/manual/' : '/manuale/',
        fragment: slug,
      );

  static ManualTopic liteOption(int section) => switch (section) {
        0 => setup,
        1 => sync,
        2 => switchEdition,
        3 => update,
        4 => network,
        _ => lite,
      };

  static ManualTopic workstation(int tab, {required bool hasPeers}) {
    if (tab == PeerTabIndex.ab.index) return contacts;
    if (tab == PeerTabIndex.fav.index || hasPeers) return recent;
    return connect;
  }

  Future<bool> launch() async {
    try {
      return await launchUrl(uri(english: BirdeskI18n.isEnglish),
          mode: LaunchMode.externalApplication);
    } catch (_) {
      return false;
    }
  }

  Future<void> open() async {
    if (!await launch()) _showLink();
  }

  // Only the main Windows engine registers url_launcher. Send a fixed
  // local command to that engine, with no URL, peer or session arguments.
  static const sessionHelpCommand = 'birdesk_open_session_manual';

  static Future<void> openSessionHelp() async {
    try {
      final opened = await DesktopMultiWindow.invokeMethod(
          kMainWindowId, sessionHelpCommand);
      if (opened == true) return;
    } catch (_) {
      // The main engine may have closed while the menu was visible.
    }
    toolbar._showLink();
  }

  void _showLink() {
    final link = uri(english: BirdeskI18n.isEnglish);
    showToast(BirdeskI18n.tr(
      'Impossibile aprire il manuale. Apri $link nel browser.',
      'Could not open the manual. Open $link in your browser.',
    ));
  }
}

/// A focused field can refine the active page without registering another
/// keyboard handler. Dialogs can change topic while the same route is open.
class ManualTarget extends StatelessWidget {
  const ManualTarget(this.topic, {super.key, required this.child});
  final ManualTopic topic;
  final Widget child;

  static final _dialogs = <Object, ValueGetter<ManualTopic>>{};

  static Future<T> during<T>(
      ValueGetter<ManualTopic> topic, Future<T> Function() action) async {
    final token = Object();
    _dialogs[token] = topic;
    try {
      return await action();
    } finally {
      _dialogs.remove(token);
    }
  }

  static ManualTopic resolve(ValueGetter<ManualTopic> page) {
    final field = FocusManager.instance.primaryFocus?.context
        ?.findAncestorWidgetOfExactType<ManualTarget>();
    return field?.topic ?? (_dialogs.isEmpty ? page() : _dialogs.values.last());
  }

  @override
  Widget build(BuildContext context) => child;
}

Future<T?> showManualDialog<T>({
  required ValueGetter<ManualTopic> topic,
  required BuildContext context,
  required WidgetBuilder builder,
  bool barrierDismissible = true,
}) =>
    ManualTarget.during(
      topic,
      () => showDialog<T>(
        context: context,
        builder: builder,
        barrierDismissible: barrierDismissible,
      ),
    );

/// Mounted above the navigator of the local desktop window only.
class ManualShortcut extends StatelessWidget {
  const ManualShortcut({
    super.key,
    required this.window,
    required this.onOpen,
    required this.child,
  });
  final DesktopType? window;
  final VoidCallback onOpen;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    if (window != DesktopType.main) return child;
    return CallbackShortcuts(
      bindings: {
        const SingleActivator(LogicalKeyboardKey.f1, includeRepeats: false):
            onOpen,
      },
      child: child,
    );
  }
}

class BirdeskHelpMenu extends StatelessWidget {
  const BirdeskHelpMenu({
    super.key,
    required this.lite,
    required this.current,
    required this.english,
    required this.onOpen,
  });
  final bool lite;
  final ValueGetter<ManualTopic> current;
  final bool english;
  final ValueChanged<ManualTopic> onOpen;

  @override
  Widget build(BuildContext context) {
    final help = english ? 'Help' : 'Aiuto';
    return PopupMenuButton<ManualTopic>(
      tooltip: '$help · F1',
      position: PopupMenuPosition.under,
      onSelected: onOpen,
      itemBuilder: (_) {
        final topic = current();
        final quickLinks = <ManualTopic, String>{
          if (lite) ...{
            ManualTopic.lite:
                english ? 'Receive support' : 'Ricevere assistenza',
            ManualTopic.password:
                english ? 'One-time password' : 'Password monouso',
            ManualTopic.switchEdition:
                english ? 'Switch to Technician' : 'Passa a Technician',
          } else ...{
            ManualTopic.connect:
                english ? 'Connect to a PC' : 'Collegarsi a un PC',
            ManualTopic.contacts: english ? 'Address Book' : 'Rubrica',
            ManualTopic.console: 'SmartAssist',
          },
          ManualTopic.setup:
              english ? 'Unattended access' : 'Accesso non presidiato',
          ManualTopic.update: english ? 'Updates' : 'Aggiornamenti',
        }..remove(topic);
        return [
          PopupMenuItem(
            value: topic,
            child: Row(children: [
              Text(english ? 'Manual' : 'Manuale'),
              const Spacer(),
              const Text('F1'),
            ]),
          ),
          const PopupMenuDivider(),
          for (final entry in quickLinks.entries)
            PopupMenuItem(value: entry.key, child: Text(entry.value)),
        ];
      },
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          const Icon(Icons.help_outline_rounded, size: 16),
          if (MediaQuery.sizeOf(context).width >= 780) ...[
            const SizedBox(width: 5),
            Text(help, style: const TextStyle(fontSize: 12)),
          ],
        ]),
      ),
    );
  }
}
