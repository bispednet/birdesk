import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../common.dart';
import '../models/platform_model.dart';
import 'access_state.dart';
import 'birdesk_i18n.dart';
import 'bisped_ui.dart';
import 'manual.dart';

class BirdeskUnattendedAccessPanel extends StatefulWidget {
  const BirdeskUnattendedAccessPanel({super.key, this.onChanged});

  final VoidCallback? onChanged;

  @override
  State<BirdeskUnattendedAccessPanel> createState() =>
      _BirdeskUnattendedAccessPanelState();
}

class _BirdeskUnattendedAccessPanelState
    extends State<BirdeskUnattendedAccessPanel> {
  final _pwCtrl = TextEditingController();
  final _confirmCtrl = TextEditingController();
  final _tr = BirdeskI18n.tr;
  AccessState _state = const AccessState();
  bool _obscure = true;
  bool _busy = true;
  bool _loading = true;
  String? _feedback;
  bool _feedbackError = false;

  @override
  void initState() {
    super.initState();
    _refresh();
  }

  @override
  void dispose() {
    _pwCtrl.dispose();
    _confirmCtrl.dispose();
    super.dispose();
  }

  Future<void> _read({bool retrySync = false}) async {
    final state = await AccessState.read(
      installed: isWindows && bind.mainIsInstalled(),
      query: (key) => bind.mainGetCommon(key: key),
      retrySync: retrySync,
    );
    if (!mounted) return;
    setState(() {
      _state = state;
      _loading = false;
    });
  }

  void _message(String message, {bool error = true}) {
    if (!mounted) return;
    setState(() {
      _feedback = message;
      _feedbackError = error;
    });
  }

  Future<void> _run(Future<void> Function() action) async {
    setState(() {
      _busy = true;
      _feedback = null;
    });
    try {
      await action();
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _state = const AccessState();
      });
      _message(_tr('Stato non verificato. Aggiorna prima di riprovare.',
          'State unknown. Refresh before trying again.'));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _refresh() => _run(() async {
        final retry = _state.syncPending;
        await _read(retrySync: retry);
        if (!mounted) return;
        if (retry && !_state.syncPending) {
          _message(
              _tr('Profilo locale sincronizzato.',
                  'Local profile synchronized.'),
              error: false);
        }
        widget.onChanged?.call();
      });

  Future<void> _changePassword({bool remove = false}) async {
    if (_busy || !_state.canChange) return;
    final password = remove ? '' : _pwCtrl.text;
    if (!remove && (password.trim() != password || password.runes.length < 6)) {
      _message(_tr('Usa almeno 6 caratteri, senza spazi iniziali o finali.',
          'Use at least 6 characters without leading or trailing spaces.'));
      return;
    }
    if (!remove && password != _confirmCtrl.text) {
      _message(
          _tr('Le due password non coincidono.', 'Passwords do not match.'));
      return;
    }
    await _run(() async {
      bool accepted = false;
      try {
        accepted =
            await bind.mainSetPermanentPasswordWithResult(password: password);
      } catch (_) {
        // A lost ACK is ambiguous. Read state once, without resending the secret.
      }
      if (!mounted) return;
      _pwCtrl.clear();
      _confirmCtrl.clear();
      _obscure = true;
      await _read();
      if (!mounted) return;
      widget.onChanged?.call();
      switch (_state.check(accepted: accepted, removing: remove)) {
        case PasswordResult.saved:
          _message(
              _tr('Password fissa salvata. Avvio di Windows invariato.',
                  'Fixed password saved. Windows startup is unchanged.'),
              error: false);
        case PasswordResult.removed:
          _message(
              _tr('Password fissa rimossa. Le sessioni già aperte restano connesse.',
                  'Fixed password removed. Existing sessions stay connected.'),
              error: false);
        case PasswordResult.inactive:
          _message(_tr(
              'Password salvata. Verifica il metodo di autenticazione e le connessioni in ingresso nelle impostazioni di sicurezza.',
              'Password saved. Check authentication and incoming connections in Security settings.'));
        case PasswordResult.pendingSync:
          _message(_tr(
              'Modifica confermata dal ricevitore. Sincronizza il profilo locale prima di disinstallare.',
              'Receiver confirmed the change. Sync your local profile before uninstalling.'));
        case PasswordResult.unconfirmed:
          _message(remove
              ? _tr(
                  'Rimozione non confermata. Considera ancora valida la password precedente e verifica lo stato.',
                  'Removal unconfirmed. Treat the previous password as valid and check the status.')
              : _tr(
                  'Modifica non confermata. Verifica lo stato del servizio e i permessi di scrittura del profilo.',
                  'Change unconfirmed. Check service status and profile write permissions.'));
      }
    });
  }

  Future<void> _toggleAutostart(bool enabled) => _run(() async {
        bool failed = false;
        try {
          await bind.mainBirdeskSetAutostart(enabled: enabled);
        } catch (_) {
          failed = true;
        }
        if (!mounted) return;
        await _read();
        // A running Windows service can still be initializing its receiver.
        for (var i = 0;
            i < 5 &&
                mounted &&
                enabled &&
                !failed &&
                _state.running &&
                _state.password == FixedPasswordState.unknown;
            i++) {
          await Future<void>.delayed(const Duration(milliseconds: 450));
          if (mounted) await _read();
        }
        if (!mounted) return;
        widget.onChanged?.call();
        if (failed ||
            (enabled
                ? !_state.running || _state.startup != 'automatic'
                : _state.startup != 'manual')) {
          _message(_tr(
              'Operazione non completata. Verifica il servizio e la richiesta di amministratore di Windows.',
              'Operation incomplete. Check the service and Windows administrator prompt.'));
        } else if (enabled && _state.password == FixedPasswordState.unknown) {
          _message(_tr(
              'Servizio avviato. Il ricevitore non risponde ancora. Aggiorna lo stato tra qualche secondo.',
              'Service started. The receiver is still unavailable. Refresh in a few seconds.'));
        } else {
          _message(
              enabled
                  ? _tr('Servizio avviato con avvio automatico.',
                      'Service started and enabled at boot.')
                  : _tr(
                      'Avvio manuale. Un servizio già in esecuzione resta attivo.',
                      'Manual startup. A running service stays active.'),
              error: false);
        }
      });

  Future<void> _openInstalledApps() => _run(() async {
        try {
          if (await launchUrl(Uri.parse('ms-settings:appsfeatures'),
              mode: LaunchMode.externalApplication)) return;
        } catch (_) {}
        _message(_tr(
            'Apri Impostazioni di Windows › App › App installate e cerca Birdesk.',
            'Open Windows Settings › Apps › Installed apps and search for Birdesk.'));
      });

  String get _passwordLabel => switch (_state.password) {
        FixedPasswordState.active =>
          _tr('Password fissa attiva', 'Fixed password active'),
        FixedPasswordState.unset =>
          _tr('Nessuna password fissa', 'No fixed password'),
        FixedPasswordState.inactive => _tr(
            'Password salvata, uso limitato', 'Password saved, use restricted'),
        FixedPasswordState.invalid =>
          _tr('Password fissa illeggibile', 'Unreadable fixed password'),
        FixedPasswordState.preset =>
          _tr('Password preconfigurata', 'Preset password'),
        FixedPasswordState.managed =>
          _tr('Modifica disabilitata', 'Changes disabled'),
        FixedPasswordState.otherCopy => _tr('Copia portatile', 'Portable copy'),
        FixedPasswordState.unknown =>
          _tr('Password non verificata', 'Password unverified'),
      };

  String get _serviceLabel {
    if (!_state.installed) return _tr('Modalità portatile', 'Portable mode');
    if (_state.running) {
      return _tr('Servizio Windows attivo', 'Windows service running');
    }
    if (_state.startup == 'missing-service') {
      return _tr('Servizio mancante', 'Service missing');
    }
    if (_state.startup == 'unavailable') {
      return _tr('Servizio non verificato', 'Service unverified');
    }
    return _tr('Servizio Windows fermo', 'Windows service stopped');
  }

  @override
  Widget build(BuildContext context) {
    final p = BispedPalette.of(context);
    final small = TextStyle(fontSize: 12, color: p.muted, height: 1.4);
    if (_loading) return const LinearProgressIndicator();
    final editable = !_busy && _state.canChange;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Wrap(
          spacing: 8,
          runSpacing: 8,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            BispedStatusPill(
                label: _passwordLabel,
                dotColor: _state.password == FixedPasswordState.active
                    ? p.green
                    : _state.password == FixedPasswordState.unset
                        ? p.muted
                        : p.amber),
            if (isWindows)
              BispedStatusPill(
                  label: _serviceLabel,
                  dotColor: _state.running ? p.green : p.amber),
            IconButton(
                icon: const Icon(Icons.refresh_rounded, size: 18),
                tooltip: _tr('Aggiorna stato', 'Refresh status'),
                onPressed: _busy ? null : _refresh),
          ]),
      if (_busy) const LinearProgressIndicator(),
      const SizedBox(height: 8),
      if (_state.otherCopy)
        Text(
            _tr('Birdesk è già installato su questo PC. Chiudi la copia portatile e apri Birdesk dal menu Start o dall’area di notifica per gestire il servizio e la password.',
                'Birdesk is already installed. Close the portable copy and open Birdesk from Start or the system tray to manage its service and password.'),
            style: small)
      else ...[
        if (_state.canChange) ...[
          Text(
              _tr('La password fissa permette nuovi accessi senza condividere ogni volta il codice monouso. Scegline una diversa per ogni PC.',
                  'A fixed password allows future connections without sharing a new one-time code. Choose a different one for each PC.'),
              style: small),
          const SizedBox(height: 12),
          ManualTarget(
            ManualTopic.fixed,
            child: TextField(
              controller: _pwCtrl,
              obscureText: _obscure,
              enabled: editable,
              autocorrect: false,
              enableSuggestions: false,
              decoration: InputDecoration(
                labelText: _state.password.canRemove
                    ? _tr('Nuova password fissa', 'New fixed password')
                    : _tr('Password fissa', 'Fixed password'),
                border: const OutlineInputBorder(),
                isDense: true,
                suffixIcon: IconButton(
                    icon: Icon(
                        _obscure
                            ? Icons.visibility_outlined
                            : Icons.visibility_off_outlined,
                        size: 18),
                    onPressed: () => setState(() => _obscure = !_obscure)),
              ),
            ),
          ),
          const SizedBox(height: 10),
          ManualTarget(
            ManualTopic.fixed,
            child: TextField(
              controller: _confirmCtrl,
              obscureText: _obscure,
              enabled: editable,
              autocorrect: false,
              enableSuggestions: false,
              decoration: InputDecoration(
                  labelText:
                      _tr('Conferma password fissa', 'Confirm fixed password'),
                  border: const OutlineInputBorder(),
                  isDense: true),
            ),
          ),
          const SizedBox(height: 10),
          Wrap(spacing: 8, runSpacing: 8, children: [
            FilledButton.icon(
                style: FilledButton.styleFrom(
                    backgroundColor: p.red, foregroundColor: Colors.white),
                icon: const Icon(Icons.lock_outline_rounded, size: 17),
                label: Text(_tr('Salva password fissa', 'Save fixed password')),
                onPressed: editable ? () => _changePassword() : null),
            if (_state.password.canRemove)
              ManualTarget(
                ManualTopic.revoke,
                child: OutlinedButton(
                  onPressed:
                      editable ? () => _changePassword(remove: true) : null,
                  child: Text(
                      _tr('Rimuovi password fissa', 'Remove fixed password'),
                      style: TextStyle(color: p.red)),
                ),
              ),
          ]),
        ] else if (_state.password == FixedPasswordState.unknown)
          Text(
              _tr('Il ricevitore non risponde. Verifica che il servizio sia attivo, poi aggiorna lo stato prima di modificare la password.',
                  'Receiver unavailable. Check the service and refresh the status before changing the password.'),
              style: small),
        if (_state.syncPending) ...[
          const SizedBox(height: 6),
          Text(
              _tr('Sincronizzazione del profilo locale incompleta.',
                  'Local profile sync incomplete.'),
              style: small),
          TextButton(
              onPressed: _busy ? null : _refresh,
              child: Text(_tr('Riprova sincronizzazione', 'Retry sync'))),
        ],
        if (isWindows) ...[
          const Divider(height: 24),
          if (!_state.installed) ...[
            Text(
                _tr('Per ricevere assistenza dopo il riavvio, installa Birdesk e il servizio. La procedura chiude questa finestra. Controlla ID e password fissa nella copia installata.',
                    'To receive support after a restart, install Birdesk and its service. Setup closes this window. Check the ID and fixed password in the installed copy.'),
                style: small),
            OutlinedButton.icon(
                onPressed: _busy ? null : () => bind.mainGotoInstall(),
                icon: const Icon(Icons.admin_panel_settings_outlined, size: 17),
                label: Text(_tr('Installa Birdesk e il servizio',
                    'Install Birdesk and service'))),
          ] else ...[
            SwitchListTile(
                contentPadding: EdgeInsets.zero,
                dense: true,
                activeColor: p.red,
                value: _state.startup == 'automatic',
                onChanged: _busy || !_state.canToggle ? null : _toggleAutostart,
                title: Text(_tr('Avvia il servizio con Windows',
                    'Start service with Windows')),
                subtitle: Text(
                    _tr('Disattivando scegli l’avvio manuale. La password resta valida.',
                        'Turning this off selects manual startup. The password stays valid.'),
                    style: small)),
            if (!_state.running && _state.canToggle)
              OutlinedButton.icon(
                  onPressed: _busy ? null : () => _toggleAutostart(true),
                  icon: const Icon(Icons.play_circle_outline_rounded, size: 17),
                  label: Text(_tr('Avvia e ripara con avvio automatico',
                      'Repair and start automatically'))),
            const SizedBox(height: 6),
            Text(
                _tr('La disinstallazione conserva i profili. Rimuovi prima la password fissa e verifica la conferma.',
                    'Uninstalling keeps profiles. Remove the fixed password first and check the confirmation.'),
                style: small),
            TextButton.icon(
                onPressed: _busy ? null : _openInstalledApps,
                icon: const Icon(Icons.open_in_new, size: 16),
                label: Text(_tr('Disinstalla da App installate',
                    'Uninstall from Installed apps'))),
          ],
        ],
      ],
      if (_feedback != null) ...[
        const SizedBox(height: 8),
        Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
                color: _feedbackError ? p.redSoft : p.green.withOpacity(0.12),
                borderRadius: BorderRadius.circular(8)),
            child: Text(_feedback!, style: small.copyWith(color: p.text))),
      ],
    ]);
  }
}
