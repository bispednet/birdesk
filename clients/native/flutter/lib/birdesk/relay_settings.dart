import 'dart:io';
import 'package:flutter/material.dart';
import 'birdesk_i18n.dart';
import 'manual.dart';

/// The native process owns the file picker, validation, UAC, and final
/// confirmation. No file name, server or key travels on the command line.
class RelaySettings extends StatelessWidget {
  const RelaySettings({
    super.key,
    required this.managed,
    this.launch,
  });

  final bool managed;
  final Future<void> Function(String operation)? launch;

  static String command({required bool reset, required bool english}) =>
      '--birdesk-relay-${reset ? 'reset' : 'import'}-${english ? 'en' : 'it'}';

  Future<void> _configure(BuildContext context, bool reset) async {
    final operation = command(reset: reset, english: BirdeskI18n.isEnglish);
    try {
      if (launch != null) {
        await launch!(operation);
      } else {
        await Process.start(
          Platform.resolvedExecutable,
          [operation],
          mode: ProcessStartMode.detached,
        );
      }
    } on ProcessException {
      if (!context.mounted) return;
      ScaffoldMessenger.maybeOf(context)?.showSnackBar(SnackBar(
          content: Text(BirdeskI18n.tr(
              'Impossibile aprire la configurazione del server.',
              'Could not open server settings.'))));
    }
  }

  @override
  Widget build(BuildContext context) {
    if (!Platform.isWindows && launch == null) return const SizedBox.shrink();
    return ManualTarget(
      ManualTopic.network,
      child: Padding(
        padding: const EdgeInsets.only(top: 8),
        child: Wrap(
          spacing: 6,
          runSpacing: 4,
          children: [
            OutlinedButton.icon(
              onPressed: () => _configure(context, false),
              icon: const Icon(Icons.file_open_outlined, size: 16),
              label: Text(BirdeskI18n.tr(
                  'Importa profilo server', 'Import server profile')),
            ),
            if (managed)
              TextButton(
                onPressed: () => _configure(context, true),
                child: Text(BirdeskI18n.tr(
                    'Ripristina predefinito', 'Restore default')),
              ),
          ],
        ),
      ),
    );
  }
}
