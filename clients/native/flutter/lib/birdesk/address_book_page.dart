import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import '../common.dart';
import '../common/formatter/id_formatter.dart';
import '../models/platform_model.dart';
import 'address_book_store.dart';
import 'birdesk_i18n.dart';
import 'bisped_ui.dart';
import 'manual.dart';
import 'technician_switcher.dart';

enum _AbFilterMode { all, onlineOnly, sortAz }

class BirdeskAddressBookPage extends StatefulWidget {
  const BirdeskAddressBookPage({super.key, this.compact = false});

  final bool compact;

  @override
  State<BirdeskAddressBookPage> createState() => _BirdeskAddressBookPageState();
}

class _BirdeskAddressBookPageState extends State<BirdeskAddressBookPage> {
  final BirdeskAddressBookStore _store = BirdeskAddressBookStore.instance;
  final TextEditingController _searchCtrl = TextEditingController();
  final TextEditingController _nameCtrl = TextEditingController();
  final TextEditingController _idCtrl = TextEditingController();
  final TextEditingController _pwCtrl = TextEditingController();
  final TextEditingController _descCtrl = TextEditingController();

  final Set<String> _collapsedGroups = <String>{};
  _AbFilterMode _filterMode = _AbFilterMode.all;
  String? _selectedContactId;
  bool _creatingNew = false;
  String _selectedGroupId = '';
  int _rightTabIndex = 1; // 0 = Controllo, 1 = Proprietà (Supremo default on edit)
  bool _obscurePw = true;

  @override
  void initState() {
    super.initState();
    _store.addListener(_onStoreChanged);
    _store.init().then((_) {
      if (mounted) _ensureValidSelection();
    });
  }

  @override
  void dispose() {
    _store.removeListener(_onStoreChanged);
    _searchCtrl.dispose();
    _nameCtrl.dispose();
    _idCtrl.dispose();
    _pwCtrl.dispose();
    _descCtrl.dispose();
    super.dispose();
  }

  void _onStoreChanged() {
    if (!mounted) return;
    _ensureValidSelection();
    setState(() {});
  }

  void _ensureValidSelection() {
    if (_creatingNew) return;
    final active = _store.activeContacts;
    if (active.isEmpty) {
      _selectedContactId = null;
      return;
    }
    final found = active.where((c) => c.id == _selectedContactId).firstOrNull;
    if (found == null) {
      _selectContact(active.first, tabIndex: 0);
    }
  }

  void _selectContact(BirdeskContact contact, {int? tabIndex}) {
    setState(() {
      _creatingNew = false;
      _selectedContactId = contact.id;
      _nameCtrl.text = contact.name;
      _idCtrl.text = contact.birdeskId;
      _pwCtrl.text = contact.password;
      _selectedGroupId = contact.groupId;
      _descCtrl.text = contact.description;
      if (tabIndex != null) _rightTabIndex = tabIndex;
    });
  }

  void _startNewContact({String initialGroupId = ''}) {
    setState(() {
      _creatingNew = true;
      _selectedContactId = null;
      _nameCtrl.clear();
      _idCtrl.clear();
      _pwCtrl.clear();
      _selectedGroupId = initialGroupId;
      _descCtrl.clear();
      _rightTabIndex = 1;
    });
  }

  BirdeskContact? get _currentContact {
    if (_creatingNew || _selectedContactId == null) return null;
    return _store.activeContacts.where((c) => c.id == _selectedContactId).firstOrNull;
  }

  Future<void> _saveCurrentContact() async {
    final parsed = parseBirdeskCredentials(_idCtrl.text);
    final rawId = (parsed?.id ?? _idCtrl.text).replaceAll(RegExp(r'\s+'), '');
    final name = _nameCtrl.text.trim();
    if (name.isEmpty || rawId.isEmpty) {
      showToast(BirdeskI18n.tr(
        'Inserisci Nome e Birdesk ID del computer.',
        'Please enter device Name and Birdesk ID.',
      ));
      return;
    }
    final pwd = _pwCtrl.text.isNotEmpty ? _pwCtrl.text : (parsed?.password ?? '');
    final saved = await _store.upsertContact(
      id: _creatingNew ? null : _selectedContactId,
      name: name,
      birdeskId: rawId,
      password: pwd,
      groupId: _selectedGroupId,
      description: _descCtrl.text,
    );
    _selectContact(saved);
    showToast(BirdeskI18n.tr('Contatto salvato.', 'Contact saved.'));
  }

  Future<void> _deleteCurrentContact() async {
    final contact = _currentContact;
    if (contact == null) return;
    final confirmed = await showManualDialog<bool>(
      topic: () => ManualTopic.groups,
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(BirdeskI18n.tr('Elimina contatto', 'Delete contact')),
        content: Text(BirdeskI18n.tr(
          'Rimuovere "${contact.name}" dalla rubrica?',
          'Remove "${contact.name}" from your address book?',
        )),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: Text(BirdeskI18n.tr('Annulla', 'Cancel')),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: BispedPalette.bispedRed),
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(BirdeskI18n.tr('Elimina', 'Delete')),
          ),
        ],
      ),
    );
    if (confirmed == true) {
      await _store.deleteContact(contact.id);
      _creatingNew = false;
      _selectedContactId = null;
      _ensureValidSelection();
    }
  }

  Future<void> _promptGroupDialog({BirdeskGroup? editing}) async {
    final ctrl = TextEditingController(text: editing?.name ?? '');
    final ok = await showManualDialog<bool>(
      topic: () => ManualTopic.groups,
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(editing == null
            ? BirdeskI18n.tr('Nuovo gruppo', 'New group')
            : BirdeskI18n.tr('Rinomina gruppo', 'Rename group')),
        content: TextField(
          controller: ctrl,
          autofocus: true,
          decoration: InputDecoration(
            labelText: BirdeskI18n.tr('Nome gruppo', 'Group name'),
            border: const OutlineInputBorder(),
            isDense: true,
          ),
          onSubmitted: (_) => Navigator.pop(ctx, true),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: Text(BirdeskI18n.tr('Annulla', 'Cancel')),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: BispedPalette.bispedRed),
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(BirdeskI18n.tr('Salva', 'Save')),
          ),
        ],
      ),
    );
    final name = ctrl.text.trim();
    ctrl.dispose();
    if (ok == true && name.isNotEmpty) {
      await _store.upsertGroup(id: editing?.id, name: name);
    }
  }

  Future<void> _openAuthDialog() async {
    final p = BispedPalette.of(context);
    final emailCtrl = TextEditingController();
    final pwCtrl = TextEditingController();
    final nameCtrl = TextEditingController();
    var isRegister = false;
    var busy = false;
    var waitingGoogle = false;
    String? errorMsg;

    await showManualDialog<void>(
      topic: () => ManualTopic.sync,
      context: context,
      barrierDismissible: !busy,
      builder: (dlgCtx) => StatefulBuilder(
        builder: (dlgCtx, setDlgState) => AlertDialog(
          title: Row(
            children: [
              Icon(Icons.cloud_sync_rounded, size: 22, color: p.red),
              const SizedBox(width: 8),
              Expanded(
                child: Text(BirdeskI18n.tr(
                  'Account e Rubrica sincronizzata',
                  'Account & Synced Address Book',
                )),
              ),
            ],
          ),
          content: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 400),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: !isRegister
                          ? FilledButton(
                              style: FilledButton.styleFrom(backgroundColor: p.red),
                              onPressed: () {},
                              child: Text(BirdeskI18n.tr('Accedi', 'Sign in')),
                            )
                          : OutlinedButton(
                              onPressed: busy ? null : () => setDlgState(() => isRegister = false),
                              child: Text(BirdeskI18n.tr('Accedi', 'Sign in')),
                            ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: isRegister
                          ? FilledButton(
                              style: FilledButton.styleFrom(backgroundColor: p.red),
                              onPressed: () {},
                              child: Text(BirdeskI18n.tr('Registrati', 'Create account')),
                            )
                          : OutlinedButton(
                              onPressed: busy ? null : () => setDlgState(() => isRegister = true),
                              child: Text(BirdeskI18n.tr('Registrati', 'Create account')),
                            ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                OutlinedButton.icon(
                  onPressed: busy
                      ? null
                      : () async {
                          setDlgState(() {
                            busy = true;
                            waitingGoogle = true;
                            errorMsg = null;
                          });
                          try {
                            await _store.loginWithGoogleBrowser();
                            if (dlgCtx.mounted) Navigator.pop(dlgCtx);
                          } catch (e) {
                            if (dlgCtx.mounted) {
                              setDlgState(() {
                                busy = false;
                                waitingGoogle = false;
                                errorMsg = e.toString();
                              });
                            }
                          }
                        },
                  icon: const Icon(Icons.open_in_browser_rounded, size: 18),
                  label: Text(
                    waitingGoogle
                        ? BirdeskI18n.tr('Completa l’accesso nel browser…', 'Finish sign-in in browser…')
                        : BirdeskI18n.tr('Continua con Google (browser)', 'Continue with Google (browser)'),
                  ),
                ),
                const SizedBox(height: 12),
                const Divider(),
                const SizedBox(height: 8),
                if (isRegister) ...[
                  TextField(
                    controller: nameCtrl,
                    enabled: !busy,
                    decoration: InputDecoration(
                      labelText: BirdeskI18n.tr('Nome', 'Display name'),
                      border: const OutlineInputBorder(),
                      isDense: true,
                    ),
                  ),
                  const SizedBox(height: 10),
                ],
                TextField(
                  controller: emailCtrl,
                  enabled: !busy,
                  keyboardType: TextInputType.emailAddress,
                  decoration: const InputDecoration(
                    labelText: 'Email',
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: pwCtrl,
                  enabled: !busy,
                  obscureText: true,
                  decoration: InputDecoration(
                    labelText: BirdeskI18n.tr(
                      isRegister ? 'Password (min. 8 caratteri)' : 'Password',
                      isRegister ? 'Password (min. 8 chars)' : 'Password',
                    ),
                    border: const OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
                if (errorMsg != null) ...[
                  const SizedBox(height: 10),
                  Text(errorMsg!, style: TextStyle(fontSize: 12, color: p.red)),
                ],
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () {
                _store.cancelGoogleLogin();
                Navigator.pop(dlgCtx);
              },
              child: Text(BirdeskI18n.tr('Chiudi', 'Close')),
            ),
            FilledButton(
              style: FilledButton.styleFrom(backgroundColor: p.red),
              onPressed: busy
                  ? null
                  : () async {
                      setDlgState(() {
                        busy = true;
                        errorMsg = null;
                      });
                      try {
                        await _store.loginWithEmail(
                          email: emailCtrl.text,
                          password: pwCtrl.text,
                          register: isRegister,
                          displayName: nameCtrl.text,
                        );
                        if (dlgCtx.mounted) Navigator.pop(dlgCtx);
                      } catch (e) {
                        if (dlgCtx.mounted) {
                          setDlgState(() {
                            busy = false;
                            errorMsg = e.toString();
                          });
                        }
                      }
                    },
              child: Text(
                isRegister
                    ? BirdeskI18n.tr('Crea e sincronizza', 'Register & sync')
                    : BirdeskI18n.tr('Accedi e sincronizza', 'Sign in & sync'),
              ),
            ),
          ],
        ),
      ),
    );
    emailCtrl.dispose();
    pwCtrl.dispose();
    nameCtrl.dispose();
  }

  void _connectContact(BirdeskContact contact, {bool isFileTransfer = false}) {
    connect(
      context,
      contact.birdeskId,
      password: contact.password.isEmpty ? null : contact.password,
      isFileTransfer: isFileTransfer,
    );
  }

  Widget _buildAccountStrip(BispedPalette p) {
    final acc = _store.account;
    return Container(
      padding: EdgeInsets.symmetric(
        horizontal: widget.compact ? 10 : 18,
        vertical: widget.compact ? 7 : 10,
      ),
      decoration: BoxDecoration(
        color: p.bg2,
        border: Border(bottom: BorderSide(color: p.border)),
      ),
      child: Row(
        children: [
          Container(
            width: 9,
            height: 9,
            decoration: BoxDecoration(
              color: acc != null ? p.green : p.muted,
              shape: BoxShape.circle,
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              acc != null
                  ? acc.email
                  : _store.localOnly
                      ? BirdeskI18n.tr('Rubrica locale · Server dedicato', 'Local address book · Dedicated server')
                      : BirdeskI18n.tr('Rubrica locale (non connesso al cloud)', 'Local address book (offline)'),
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: p.text),
            ),
          ),
          if (_store.lastError != null)
            Padding(
              padding: const EdgeInsets.only(right: 8),
              child: Tooltip(
                message: _store.lastError!,
                child: Icon(Icons.warning_amber_rounded, size: 16, color: p.amber),
              ),
            ),
          if (acc != null) ...[
            if (_store.isSyncing)
              const Padding(
                padding: EdgeInsets.symmetric(horizontal: 8),
                child: SizedBox(
                  width: 14,
                  height: 14,
                  child: CircularProgressIndicator(strokeWidth: 2),
                ),
              )
            else
              IconButton(
                tooltip: BirdeskI18n.tr('Sincronizza adesso', 'Sync now'),
                visualDensity: VisualDensity.compact,
                icon: Icon(Icons.sync_rounded, size: 17, color: p.text),
                onPressed: _store.syncNow,
              ),
            TextButton(
              onPressed: () {
                final uri = Uri.parse('$kDefaultBirdeskOrigin/account.php?lang=${BirdeskI18n.langCode}');
                launchUrl(uri, mode: LaunchMode.externalApplication);
              },
              child: Text(BirdeskI18n.tr('Profilo', 'Account'), style: const TextStyle(fontSize: 12)),
            ),
            TextButton(
              onPressed: _store.logout,
              child: Text(
                BirdeskI18n.tr('Disconnetti', 'Sign out'),
                style: TextStyle(fontSize: 12, color: p.muted, decoration: TextDecoration.underline),
              ),
            ),
          ] else if (!_store.localOnly)
            FilledButton.icon(
              style: FilledButton.styleFrom(
                backgroundColor: p.red,
                foregroundColor: Colors.white,
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                minimumSize: const Size(0, 30),
              ),
              onPressed: _openAuthDialog,
              icon: const Icon(Icons.cloud_sync_rounded, size: 15),
              label: Text(
                BirdeskI18n.tr('Accedi / Sincronizza', 'Sign in / Sync'),
                style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700),
              ),
            ),
        ],
      ),
    );
  }

  Widget _buildLeftTree(BispedPalette p) {
    final q = _searchCtrl.text.trim().toLowerCase();
    final groups = _store.activeGroups;
    final validGroupIds = groups.map((g) => g.id).toSet();
    var contacts = _store.activeContacts.where((c) {
      if (_filterMode == _AbFilterMode.onlineOnly && !_store.isOnline(c.birdeskId)) {
        return false;
      }
      if (q.isEmpty) return true;
      return c.name.toLowerCase().contains(q) ||
          c.birdeskId.toLowerCase().contains(q) ||
          c.description.toLowerCase().contains(q);
    }).toList();
    if (_filterMode == _AbFilterMode.sortAz) {
      contacts.sort((a, b) => a.name.toLowerCase().compareTo(b.name.toLowerCase()));
    }

    Widget buildContactRow(BirdeskContact c) {
      final selected = !_creatingNew && _selectedContactId == c.id;
      final online = _store.isOnline(c.birdeskId);
      return InkWell(
        onTap: () => _selectContact(c),
        onDoubleTap: () => _connectContact(c),
        borderRadius: BorderRadius.circular(6),
        child: Container(
          padding: const EdgeInsets.fromLTRB(26, 7, 10, 7),
          decoration: BoxDecoration(
            color: selected ? p.redSoft : Colors.transparent,
            borderRadius: BorderRadius.circular(6),
          ),
          child: Row(
            children: [
              Container(
                width: 8,
                height: 8,
                decoration: BoxDecoration(
                  color: online ? p.green : p.red,
                  shape: BoxShape.circle,
                ),
              ),
              const SizedBox(width: 8),
              Icon(Icons.desktop_windows_outlined, size: 16, color: selected ? p.red : p.text),
              const SizedBox(width: 7),
              Expanded(
                child: Text(
                  c.name,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                    color: p.text,
                  ),
                ),
              ),
            ],
          ),
        ),
      );
    }

    Widget buildGroupBlock(BirdeskGroup? group, List<BirdeskContact> items) {
      final key = group?.id ?? '__ungrouped';
      final collapsed = _collapsedGroups.contains(key);
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          InkWell(
            onTap: () => setState(() {
              if (collapsed) {
                _collapsedGroups.remove(key);
              } else {
                _collapsedGroups.add(key);
              }
            }),
            borderRadius: BorderRadius.circular(6),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 6),
              child: Row(
                children: [
                  Icon(
                    collapsed ? Icons.chevron_right_rounded : Icons.expand_more_rounded,
                    size: 18,
                    color: p.muted,
                  ),
                  const SizedBox(width: 4),
                  Icon(Icons.folder_outlined, size: 17, color: p.text),
                  const SizedBox(width: 7),
                  Expanded(
                    child: Text(
                      group?.name ?? BirdeskI18n.tr('Senza gruppo', 'Ungrouped'),
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: p.text),
                    ),
                  ),
                  Text('${items.length}', style: TextStyle(fontSize: 11, color: p.muted)),
                  if (group != null)
                    PopupMenuButton<String>(
                      padding: EdgeInsets.zero,
                      iconSize: 16,
                      icon: Icon(Icons.more_horiz, size: 15, color: p.muted),
                      onSelected: (act) {
                        if (act == 'add') _startNewContact(initialGroupId: group.id);
                        if (act == 'rename') _promptGroupDialog(editing: group);
                        if (act == 'delete') _store.deleteGroup(group.id);
                      },
                      itemBuilder: (_) => [
                        PopupMenuItem(
                          value: 'add',
                          child: Text(BirdeskI18n.tr('Nuovo PC qui', 'Add PC here')),
                        ),
                        PopupMenuItem(
                          value: 'rename',
                          child: Text(BirdeskI18n.tr('Rinomina gruppo', 'Rename group')),
                        ),
                        PopupMenuItem(
                          value: 'delete',
                          child: Text(BirdeskI18n.tr('Elimina gruppo', 'Delete group')),
                        ),
                      ],
                    ),
                ],
              ),
            ),
          ),
          if (!collapsed) ...items.map(buildContactRow),
        ],
      );
    }

    final ungrouped = contacts.where((c) => c.groupId.isEmpty || !validGroupIds.contains(c.groupId)).toList();

    return Container(
      color: p.surfaceAlt,
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(10, 10, 10, 8),
            child: Row(
              children: [
                PopupMenuButton<_AbFilterMode>(
                  tooltip: BirdeskI18n.tr('Filtra / Ordina', 'Filter / Sort'),
                  icon: Icon(Icons.filter_list_rounded, size: 19, color: p.text),
                  onSelected: (m) => setState(() => _filterMode = m),
                  itemBuilder: (_) => [
                    PopupMenuItem(
                      value: _AbFilterMode.all,
                      child: Text(BirdeskI18n.tr('Tutti i contatti', 'All contacts')),
                    ),
                    PopupMenuItem(
                      value: _AbFilterMode.onlineOnly,
                      child: Text(BirdeskI18n.tr('Solo online', 'Online only')),
                    ),
                    PopupMenuItem(
                      value: _AbFilterMode.sortAz,
                      child: Text(BirdeskI18n.tr('Ordina A–Z', 'Sort A–Z')),
                    ),
                  ],
                ),
                Expanded(
                  child: SizedBox(
                    height: 34,
                    child: TextField(
                      controller: _searchCtrl,
                      onChanged: (_) => setState(() {}),
                      style: TextStyle(fontSize: 12.5, color: p.text),
                      decoration: InputDecoration(
                        hintText: BirdeskI18n.tr('Cerca contatti', 'Search contacts'),
                        hintStyle: TextStyle(fontSize: 12, color: p.muted),
                        prefixIcon: Icon(Icons.search_rounded, size: 16, color: p.muted),
                        contentPadding: const EdgeInsets.symmetric(horizontal: 10),
                        filled: true,
                        fillColor: p.surface,
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(18),
                          borderSide: BorderSide(color: p.border),
                        ),
                        enabledBorder: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(18),
                          borderSide: BorderSide(color: p.border),
                        ),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 4),
                IconButton(
                  tooltip: BirdeskI18n.tr('Nuovo gruppo', 'New group'),
                  icon: Icon(Icons.create_new_folder_outlined, size: 19, color: p.text),
                  onPressed: () => _promptGroupDialog(),
                ),
                IconButton(
                  tooltip: BirdeskI18n.tr('Nuovo contatto', 'New contact'),
                  icon: Icon(Icons.add_to_queue_rounded, size: 19, color: p.red),
                  onPressed: () => _startNewContact(),
                ),
              ],
            ),
          ),
          Divider(height: 1, color: p.border),
          Expanded(
            child: ListView(
              padding: const EdgeInsets.all(8),
              children: [
                for (final g in groups) buildGroupBlock(g, contacts.where((c) => c.groupId == g.id).toList()),
                if (ungrouped.isNotEmpty || groups.isEmpty) buildGroupBlock(null, ungrouped),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildRightPane(BispedPalette p) {
    final contact = _currentContact;
    if (!_creatingNew && contact == null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.contacts_outlined, size: 42, color: p.muted),
              const SizedBox(height: 10),
              Text(
                BirdeskI18n.tr('Rubrica Birdesk', 'Birdesk Address Book'),
                style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: p.text),
              ),
              const SizedBox(height: 6),
              Text(
                BirdeskI18n.tr(
                  'Aggiungi i PC dei tuoi clienti per collegarti con un doppio clic.',
                  'Save PCs here to connect with a double click.',
                ),
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 12.5, color: p.muted, height: 1.4),
              ),
              const SizedBox(height: 14),
              FilledButton.icon(
                style: FilledButton.styleFrom(backgroundColor: p.red, foregroundColor: Colors.white),
                onPressed: () => _startNewContact(),
                icon: const Icon(Icons.add_to_queue_rounded, size: 17),
                label: Text(BirdeskI18n.tr('Aggiungi primo PC', 'Add first PC')),
              ),
            ],
          ),
        ),
      );
    }

    final groups = _store.activeGroups;
    final dropdownGroupValue = groups.any((g) => g.id == _selectedGroupId) ? _selectedGroupId : '';

    return Container(
      color: p.surface,
      child: Column(
        children: [
          Row(
            children: [
              Expanded(
                child: InkWell(
                  onTap: _creatingNew ? null : () => setState(() => _rightTabIndex = 0),
                  child: Container(
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    decoration: BoxDecoration(
                      border: Border(
                        bottom: BorderSide(
                          width: 2,
                          color: _rightTabIndex == 0 ? p.red : p.border,
                        ),
                      ),
                    ),
                    alignment: Alignment.center,
                    child: Text(
                      BirdeskI18n.tr('Controllo', 'Control'),
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w700,
                        color: _rightTabIndex == 0 ? p.red : (_creatingNew ? p.muted.withOpacity(0.4) : p.muted),
                      ),
                    ),
                  ),
                ),
              ),
              Expanded(
                child: InkWell(
                  onTap: () => setState(() => _rightTabIndex = 1),
                  child: Container(
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    decoration: BoxDecoration(
                      border: Border(
                        bottom: BorderSide(
                          width: 2,
                          color: _rightTabIndex == 1 ? p.red : p.border,
                        ),
                      ),
                    ),
                    alignment: Alignment.center,
                    child: Text(
                      BirdeskI18n.tr('Proprietà', 'Properties'),
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w700,
                        color: _rightTabIndex == 1 ? p.red : p.muted,
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
          Expanded(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(20),
              child: _rightTabIndex == 0 && contact != null
                  ? _buildControlTab(p, contact)
                  : ManualTarget(
                      _creatingNew ? ManualTopic.contacts : ManualTopic.groups,
                      child: _buildPropertiesTab(
                          p, contact, groups, dropdownGroupValue)),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildControlTab(BispedPalette p, BirdeskContact contact) {
    final online = _store.isOnline(contact.birdeskId);
    final grp = _store.activeGroups.where((g) => g.id == contact.groupId).firstOrNull;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Icon(Icons.desktop_windows_outlined, size: 28, color: p.red),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(contact.name, style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800, color: p.text)),
                  Text(
                    'ID: ${formatID(contact.birdeskId)}${grp != null ? " · ${grp.name}" : ""}',
                    style: TextStyle(fontSize: 12, color: p.muted, fontFamily: 'monospace'),
                  ),
                ],
              ),
            ),
            BispedStatusPill(
              label: online ? 'Online' : 'Offline',
              dotColor: online ? p.green : p.red,
            ),
          ],
        ),
        if (contact.description.isNotEmpty) ...[
          const SizedBox(height: 14),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: p.surfaceAlt,
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: p.border),
            ),
            child: Text(contact.description, style: TextStyle(fontSize: 12.5, color: p.text, height: 1.4)),
          ),
        ],
        const SizedBox(height: 20),
        FilledButton.icon(
          style: FilledButton.styleFrom(
            backgroundColor: p.red,
            foregroundColor: Colors.white,
            padding: const EdgeInsets.symmetric(vertical: 14),
          ),
          onPressed: () => _connectContact(contact),
          icon: const Icon(Icons.play_arrow_rounded, size: 20),
          label: Text(
            BirdeskI18n.tr('Connetti al desktop remoto', 'Connect to remote desktop'),
            style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700),
          ),
        ),
        const SizedBox(height: 10),
        Row(
          children: [
            Expanded(
              child: OutlinedButton.icon(
                onPressed: () => _connectContact(contact, isFileTransfer: true),
                icon: const Icon(Icons.folder_copy_outlined, size: 16),
                label: Text(BirdeskI18n.tr('Trasferisci file', 'File transfer')),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: OutlinedButton.icon(
                onPressed: () {
                  Clipboard.setData(ClipboardData(text: contact.birdeskId));
                  showToast(BirdeskI18n.tr('ID copiato.', 'ID copied.'));
                },
                icon: const Icon(Icons.copy_rounded, size: 16),
                label: Text(BirdeskI18n.tr('Copia ID', 'Copy ID')),
              ),
            ),
            const SizedBox(width: 10),
            FutureBuilder<List<String>>(
              future: bind.mainGetFav(),
              builder: (context, snap) {
                final favs = (snap.data ?? const <String>[]).toList();
                final isFav = favs.contains(contact.birdeskId);
                return OutlinedButton.icon(
                  onPressed: () async {
                    final current = (await bind.mainGetFav()).toList();
                    if (isFav) {
                      current.remove(contact.birdeskId);
                    } else if (!current.contains(contact.birdeskId)) {
                      current.add(contact.birdeskId);
                    }
                    await bind.mainStoreFav(favs: current);
                    await bind.mainLoadFavPeers();
                    if (mounted) setState(() {});
                    showToast(
                      isFav
                          ? BirdeskI18n.tr(
                              'Rimosso dai preferiti.',
                              'Removed from favorites.',
                            )
                          : BirdeskI18n.tr(
                              'Aggiunto ai preferiti.',
                              'Added to favorites.',
                            ),
                    );
                  },
                  icon: Icon(
                    isFav ? Icons.star_rounded : Icons.star_outline_rounded,
                    size: 17,
                    color: isFav ? p.red : null,
                  ),
                  label: Text(
                    isFav
                        ? BirdeskI18n.tr('Nei preferiti', 'Favorited')
                        : BirdeskI18n.tr('Preferiti', 'Favorite'),
                  ),
                );
              },
            ),
          ],
        ),
      ],
    );
  }

  Widget _buildPropertiesTab(
    BispedPalette p,
    BirdeskContact? contact,
    List<BirdeskGroup> groups,
    String dropdownGroupValue,
  ) {
    Widget labeledRow(String label, Widget field) => Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              SizedBox(
                width: 96,
                child: Text(
                  label,
                  style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: p.muted),
                ),
              ),
              Expanded(child: field),
            ],
          ),
        );

    InputDecoration inputDeco(String hint) => InputDecoration(
          hintText: hint,
          isDense: true,
          contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          filled: true,
          fillColor: p.surfaceAlt,
          border: OutlineInputBorder(
            borderRadius: BorderRadius.circular(10),
            borderSide: BorderSide(color: p.border),
          ),
          enabledBorder: OutlineInputBorder(
            borderRadius: BorderRadius.circular(10),
            borderSide: BorderSide(color: p.border),
          ),
        );

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        labeledRow(
          BirdeskI18n.tr('Nome', 'Name'),
          TextField(
            controller: _nameCtrl,
            decoration: inputDeco('ServerStream / PC-Cassa'),
          ),
        ),
        labeledRow(
          'Birdesk ID',
          TextField(
            controller: _idCtrl,
            onChanged: (v) {
              final parsed = parseBirdeskCredentials(v);
              if (parsed != null) {
                _idCtrl.value = TextEditingValue(
                  text: parsed.id,
                  selection: TextSelection.collapsed(offset: parsed.id.length),
                );
                if (parsed.password != null && parsed.password!.isNotEmpty) {
                  _pwCtrl.text = parsed.password!;
                }
              }
            },
            decoration: inputDeco('822014063'),
          ),
        ),
        labeledRow(
          'Password',
          TextField(
            controller: _pwCtrl,
            obscureText: _obscurePw,
            decoration: inputDeco('').copyWith(
              suffixIcon: IconButton(
                icon: Icon(
                  _obscurePw ? Icons.visibility_outlined : Icons.visibility_off_outlined,
                  size: 17,
                ),
                onPressed: () => setState(() => _obscurePw = !_obscurePw),
              ),
            ),
          ),
        ),
        labeledRow(
          BirdeskI18n.tr('Gruppo', 'Group'),
          DropdownButtonFormField<String>(
            value: dropdownGroupValue,
            isDense: true,
            decoration: inputDeco(''),
            items: [
              DropdownMenuItem(
                value: '',
                child: Text(BirdeskI18n.tr('Nessun gruppo', 'No group')),
              ),
              ...groups.map((g) => DropdownMenuItem(value: g.id, child: Text(g.name))),
            ],
            onChanged: (val) => setState(() => _selectedGroupId = val ?? ''),
          ),
        ),
        labeledRow(
          BirdeskI18n.tr('Descrizione', 'Description'),
          TextField(
            controller: _descCtrl,
            minLines: 3,
            maxLines: 5,
            decoration: inputDeco(''),
          ),
        ),
        const SizedBox(height: 12),
        Row(
          children: [
            if (!_creatingNew && contact != null)
              TextButton(
                onPressed: _deleteCurrentContact,
                child: Text(
                  BirdeskI18n.tr('Elimina', 'Delete'),
                  style: TextStyle(color: p.red, fontWeight: FontWeight.w600),
                ),
              ),
            const Spacer(),
            OutlinedButton(
              onPressed: () {
                if (_creatingNew) {
                  _creatingNew = false;
                  _ensureValidSelection();
                  setState(() {});
                } else if (contact != null) {
                  _selectContact(contact);
                }
              },
              child: Text(BirdeskI18n.tr('Annulla', 'Cancel')),
            ),
            const SizedBox(width: 8),
            FilledButton(
              style: FilledButton.styleFrom(backgroundColor: p.red, foregroundColor: Colors.white),
              onPressed: _saveCurrentContact,
              child: Text(BirdeskI18n.tr('Salva', 'Save')),
            ),
          ],
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final p = BispedPalette.of(context);
    return Material(
      color: p.bg,
      child: Column(
        children: [
          _buildAccountStrip(p),
          Expanded(
            child: LayoutBuilder(
              builder: (context, constraints) {
                final leftWidth = (constraints.maxWidth * 0.42).clamp(240.0, 360.0);
                return Row(
                  children: [
                    SizedBox(width: leftWidth, child: _buildLeftTree(p)),
                    VerticalDivider(width: 1, color: p.border),
                    Expanded(child: _buildRightPane(p)),
                  ],
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}
