import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import 'address_book_store.dart';
import 'birdesk_i18n.dart';
import 'bisped_ui.dart';
import 'technician_switcher.dart';

/// Shared Birdesk Cloud Account login/sync panel used inside Lite Opzioni and Technician Settings.
class BirdeskAccountPanel extends StatefulWidget {
  const BirdeskAccountPanel({super.key});

  @override
  State<BirdeskAccountPanel> createState() => _BirdeskAccountPanelState();
}

class _BirdeskAccountPanelState extends State<BirdeskAccountPanel> {
  final BirdeskAddressBookStore _store = BirdeskAddressBookStore.instance;
  final TextEditingController _emailCtrl = TextEditingController();
  final TextEditingController _pwCtrl = TextEditingController();
  final TextEditingController _nameCtrl = TextEditingController();

  bool _isRegister = false;
  bool _busy = false;
  bool _waitingGoogle = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _store.addListener(_onChanged);
    _store.init();
  }

  @override
  void dispose() {
    _store.removeListener(_onChanged);
    _emailCtrl.dispose();
    _pwCtrl.dispose();
    _nameCtrl.dispose();
    super.dispose();
  }

  void _onChanged() {
    if (mounted) setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    final p = BispedPalette.of(context);
    final acc = _store.account;
    if (_store.localOnly) {
      return Text(BirdeskI18n.tr(
        'Server dedicato. La rubrica personale resta su questo PC. Per condividerla usa la rubrica del laboratorio in SmartAssist.',
        'Dedicated server. Your personal address book stays on this PC. Use the SmartAssist shop address book to share devices.',
      ));
    }

    if (acc != null) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            BirdeskI18n.tr('Account Birdesk connesso', 'Connected Birdesk Account'),
            style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800, color: p.text),
          ),
          const SizedBox(height: 8),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: p.surfaceAlt,
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: p.green.withOpacity(0.45)),
            ),
            child: Row(
              children: [
                Container(
                  width: 9,
                  height: 9,
                  decoration: BoxDecoration(color: p.green, shape: BoxShape.circle),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(acc.email, style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700, color: p.text)),
                      if (_store.lastSyncAt != null)
                        Text(
                          BirdeskI18n.tr(
                            'Rubrica sincronizzata con Birdesk Cloud',
                            'Address book synced with Birdesk Cloud',
                          ),
                          style: TextStyle(fontSize: 11, color: p.muted),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              OutlinedButton.icon(
                onPressed: _store.isSyncing ? null : _store.syncNow,
                icon: _store.isSyncing
                    ? const SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 2))
                    : const Icon(Icons.sync_rounded, size: 17),
                label: Text(BirdeskI18n.tr('Sincronizza rubrica', 'Sync address book')),
              ),
              OutlinedButton.icon(
                onPressed: () {
                  final uri = Uri.parse('$kDefaultBirdeskOrigin/account.php?lang=${BirdeskI18n.langCode}');
                  launchUrl(uri, mode: LaunchMode.externalApplication);
                },
                icon: const Icon(Icons.manage_accounts_outlined, size: 17),
                label: Text(BirdeskI18n.tr('Profilo e notifiche email', 'Profile & Email Alerts')),
              ),
              TextButton(
                onPressed: _store.logout,
                child: Text(
                  BirdeskI18n.tr('Disconnetti', 'Sign out'),
                  style: TextStyle(color: p.red),
                ),
              ),
            ],
          ),
        ],
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          BirdeskI18n.tr('Accedi a Birdesk Account', 'Sign in to Birdesk Account'),
          style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800, color: p.text),
        ),
        const SizedBox(height: 4),
        Text(
          BirdeskI18n.tr(
            'Collega il tuo account Birdesk Cloud per sincronizzare la rubrica dei PC e ricevere notifiche email di accesso.',
            'Link your Birdesk Cloud account to sync your device address book and receive sign-in email notices.',
          ),
          style: TextStyle(fontSize: 12, color: p.muted, height: 1.35),
        ),
        const SizedBox(height: 12),
        Row(
          children: [
            Expanded(
              child: !_isRegister
                  ? FilledButton(
                      style: FilledButton.styleFrom(backgroundColor: p.red),
                      onPressed: () {},
                      child: Text(BirdeskI18n.tr('Accedi', 'Sign in')),
                    )
                  : OutlinedButton(
                      onPressed: _busy ? null : () => setState(() => _isRegister = false),
                      child: Text(BirdeskI18n.tr('Accedi', 'Sign in')),
                    ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: _isRegister
                  ? FilledButton(
                      style: FilledButton.styleFrom(backgroundColor: p.red),
                      onPressed: () {},
                      child: Text(BirdeskI18n.tr('Registrati', 'Create account')),
                    )
                  : OutlinedButton(
                      onPressed: _busy ? null : () => setState(() => _isRegister = true),
                      child: Text(BirdeskI18n.tr('Registrati', 'Create account')),
                    ),
            ),
          ],
        ),
        const SizedBox(height: 10),
        OutlinedButton.icon(
          onPressed: _busy
              ? null
              : () async {
                  setState(() {
                    _busy = true;
                    _waitingGoogle = true;
                    _error = null;
                  });
                  try {
                    await _store.loginWithGoogleBrowser();
                  } catch (e) {
                    if (mounted) setState(() => _error = e.toString());
                  } finally {
                    if (mounted) {
                      setState(() {
                        _busy = false;
                        _waitingGoogle = false;
                      });
                    }
                  }
                },
          icon: const Icon(Icons.open_in_browser_rounded, size: 18),
          label: Text(
            _waitingGoogle
                ? BirdeskI18n.tr('Completa l’accesso nel browser…', 'Finish sign-in in browser…')
                : BirdeskI18n.tr('Continua con Google (browser)', 'Continue with Google (browser)'),
          ),
        ),
        const SizedBox(height: 10),
        if (_isRegister) ...[
          TextField(
            controller: _nameCtrl,
            enabled: !_busy,
            decoration: InputDecoration(
              labelText: BirdeskI18n.tr('Nome', 'Display name'),
              border: const OutlineInputBorder(),
              isDense: true,
            ),
          ),
          const SizedBox(height: 8),
        ],
        TextField(
          controller: _emailCtrl,
          enabled: !_busy,
          keyboardType: TextInputType.emailAddress,
          decoration: const InputDecoration(
            labelText: 'Email',
            border: OutlineInputBorder(),
            isDense: true,
          ),
        ),
        const SizedBox(height: 8),
        TextField(
          controller: _pwCtrl,
          enabled: !_busy,
          obscureText: true,
          decoration: InputDecoration(
            labelText: BirdeskI18n.tr(
              _isRegister ? 'Password (min. 8 caratteri)' : 'Password',
              _isRegister ? 'Password (min. 8 chars)' : 'Password',
            ),
            border: const OutlineInputBorder(),
            isDense: true,
          ),
        ),
        const SizedBox(height: 10),
        FilledButton(
          style: FilledButton.styleFrom(backgroundColor: p.red, foregroundColor: Colors.white),
          onPressed: _busy
              ? null
              : () async {
                  setState(() {
                    _busy = true;
                    _error = null;
                  });
                  try {
                    await _store.loginWithEmail(
                      email: _emailCtrl.text,
                      password: _pwCtrl.text,
                      register: _isRegister,
                      displayName: _nameCtrl.text,
                    );
                    _pwCtrl.clear();
                  } catch (e) {
                    if (mounted) setState(() => _error = e.toString());
                  } finally {
                    if (mounted) setState(() => _busy = false);
                  }
                },
          child: Text(_isRegister
              ? BirdeskI18n.tr('Crea account e sincronizza', 'Create account & sync')
              : BirdeskI18n.tr('Accedi e sincronizza', 'Sign in & sync')),
        ),
        if (_error != null) ...[
          const SizedBox(height: 8),
          Text(_error!, style: TextStyle(fontSize: 12, color: p.red)),
        ],
      ],
    );
  }
}
