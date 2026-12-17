import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:path/path.dart' as p_path;
import 'package:path_provider/path_provider.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:uuid/uuid.dart';

import '../models/platform_model.dart';
import 'birdesk_i18n.dart';
import 'technician_switcher.dart';

const _uuid = Uuid();

String nowUtcIso() => DateTime.now().toUtc().toIso8601String();

DateTime _parseIsoOrEpoch(String raw) {
  if (raw.trim().isEmpty) return DateTime.fromMillisecondsSinceEpoch(0, isUtc: true);
  return DateTime.tryParse(raw.trim())?.toUtc() ?? DateTime.fromMillisecondsSinceEpoch(0, isUtc: true);
}

class BirdeskGroup {
  BirdeskGroup({
    required this.id,
    required this.name,
    this.sortOrder = 0,
    required this.updatedAt,
    this.deletedAt = '',
  });

  final String id;
  final String name;
  final int sortOrder;
  final String updatedAt;
  final String deletedAt;

  bool get isDeleted => deletedAt.trim().isNotEmpty;

  BirdeskGroup copyWith({
    String? name,
    int? sortOrder,
    String? updatedAt,
    String? deletedAt,
  }) =>
      BirdeskGroup(
        id: id,
        name: name ?? this.name,
        sortOrder: sortOrder ?? this.sortOrder,
        updatedAt: updatedAt ?? this.updatedAt,
        deletedAt: deletedAt ?? this.deletedAt,
      );

  Map<String, dynamic> toJson() => <String, dynamic>{
        'id': id,
        'name': name,
        'sort_order': sortOrder,
        'updated_at': updatedAt,
        'deleted_at': deletedAt,
      };

  factory BirdeskGroup.fromJson(Map<String, dynamic> json) => BirdeskGroup(
        id: (json['id'] ?? '').toString(),
        name: (json['name'] ?? '').toString(),
        sortOrder: (json['sort_order'] as num?)?.toInt() ?? 0,
        updatedAt: (json['updated_at'] ?? '').toString(),
        deletedAt: (json['deleted_at'] ?? '').toString(),
      );
}

class BirdeskContact {
  BirdeskContact({
    required this.id,
    this.groupId = '',
    required this.name,
    required this.birdeskId,
    this.password = '',
    this.description = '',
    required this.updatedAt,
    this.deletedAt = '',
  });

  final String id;
  final String groupId;
  final String name;
  final String birdeskId;
  final String password;
  final String description;
  final String updatedAt;
  final String deletedAt;

  bool get isDeleted => deletedAt.trim().isNotEmpty;

  BirdeskContact copyWith({
    String? groupId,
    String? name,
    String? birdeskId,
    String? password,
    String? description,
    String? updatedAt,
    String? deletedAt,
  }) =>
      BirdeskContact(
        id: id,
        groupId: groupId ?? this.groupId,
        name: name ?? this.name,
        birdeskId: birdeskId ?? this.birdeskId,
        password: password ?? this.password,
        description: description ?? this.description,
        updatedAt: updatedAt ?? this.updatedAt,
        deletedAt: deletedAt ?? this.deletedAt,
      );

  Map<String, dynamic> toJson() => <String, dynamic>{
        'id': id,
        'group_id': groupId,
        'name': name,
        'birdesk_id': birdeskId,
        'password': password,
        'description': description,
        'updated_at': updatedAt,
        'deleted_at': deletedAt,
      };

  factory BirdeskContact.fromJson(Map<String, dynamic> json) => BirdeskContact(
        id: (json['id'] ?? '').toString(),
        groupId: (json['group_id'] ?? '').toString(),
        name: (json['name'] ?? '').toString(),
        birdeskId: (json['birdesk_id'] ?? '').toString().replaceAll(RegExp(r'\s+'), ''),
        password: (json['password'] ?? '').toString(),
        description: (json['description'] ?? '').toString(),
        updatedAt: (json['updated_at'] ?? '').toString(),
        deletedAt: (json['deleted_at'] ?? '').toString(),
      );
}

class BirdeskAccount {
  const BirdeskAccount({
    required this.email,
    required this.displayName,
    required this.token,
    this.origin = kDefaultBirdeskOrigin,
  });

  final String email;
  final String displayName;
  final String token;
  final String origin;

  Map<String, dynamic> toJson() => <String, dynamic>{
        'email': email,
        'display_name': displayName,
        'token': token,
        'origin': origin,
      };

  factory BirdeskAccount.fromJson(Map<String, dynamic> json) => BirdeskAccount(
        email: (json['email'] ?? '').toString(),
        displayName: (json['display_name'] ?? '').toString(),
        token: (json['token'] ?? '').toString(),
        origin: (json['origin'] ?? kDefaultBirdeskOrigin).toString(),
      );
}

class MergedAddressBook {
  const MergedAddressBook(this.groups, this.contacts);
  final List<BirdeskGroup> groups;
  final List<BirdeskContact> contacts;
}

MergedAddressBook mergeAddressBookData(
  List<BirdeskGroup> localGroups,
  List<BirdeskContact> localContacts,
  List<BirdeskGroup> remoteGroups,
  List<BirdeskContact> remoteContacts,
) {
  final groupMap = <String, BirdeskGroup>{for (final g in localGroups) g.id: g};
  for (final r in remoteGroups) {
    final existing = groupMap[r.id];
    if (existing == null || _parseIsoOrEpoch(r.updatedAt).isAfter(_parseIsoOrEpoch(existing.updatedAt))) {
      groupMap[r.id] = r;
    }
  }
  final contactMap = <String, BirdeskContact>{for (final c in localContacts) c.id: c};
  for (final r in remoteContacts) {
    final existing = contactMap[r.id];
    if (existing == null || _parseIsoOrEpoch(r.updatedAt).isAfter(_parseIsoOrEpoch(existing.updatedAt))) {
      contactMap[r.id] = r;
    }
  }
  return MergedAddressBook(groupMap.values.toList(), contactMap.values.toList());
}

// A numeric peer ID only identifies a PC within its own relay network.
// The public address-book service is not partitioned by self-hosted networks.
class BirdeskDirectoryScope {
  BirdeskDirectoryScope(this.fingerprint) {
    if (fingerprint.isNotEmpty &&
        !RegExp(r'^[0-9a-f]{64}$').hasMatch(fingerprint)) {
      throw const FormatException('Invalid Birdesk network identifier');
    }
  }

  final String fingerprint;
  bool get localOnly => fingerprint.isNotEmpty;

  Directory directory(Directory root) => localOnly
      ? Directory(p_path.join(root.path, 'relay', fingerprint))
      : root;
}

class BirdeskAddressBookStore extends ChangeNotifier {
  BirdeskAddressBookStore._();
  static final BirdeskAddressBookStore instance = BirdeskAddressBookStore._();
  late final _scope = BirdeskDirectoryScope(
      bind.mainGetCommonSync(key: 'birdesk-relay-fingerprint'));
  bool get localOnly => _scope.localOnly;

  static const _cbQueryOnlines = 'callback_query_onlines';
  static const _handlerName = 'birdesk_address_book';

  bool _initialized = false;
  bool _syncing = false;
  String? _lastError;
  DateTime? _lastSyncAt;
  BirdeskAccount? _account;
  List<BirdeskGroup> _groups = <BirdeskGroup>[];
  List<BirdeskContact> _contacts = <BirdeskContact>[];
  final Map<String, bool> _onlineStates = <String, bool>{};
  Timer? _onlineTimer;
  HttpServer? _oauthServer;

  bool get isSyncing => _syncing;
  String? get lastError => _lastError;
  DateTime? get lastSyncAt => _lastSyncAt;
  BirdeskAccount? get account => _account;
  bool get isSignedIn => _account != null && _account!.token.isNotEmpty;

  List<BirdeskGroup> get activeGroups {
    final list = _groups.where((g) => !g.isDeleted).toList();
    list.sort((a, b) {
      final byOrder = a.sortOrder.compareTo(b.sortOrder);
      return byOrder != 0 ? byOrder : a.name.toLowerCase().compareTo(b.name.toLowerCase());
    });
    return list;
  }

  List<BirdeskContact> get activeContacts {
    final list = _contacts.where((c) => !c.isDeleted).toList();
    list.sort((a, b) => a.name.toLowerCase().compareTo(b.name.toLowerCase()));
    return list;
  }

  bool isOnline(String birdeskId) {
    final clean = birdeskId.replaceAll(RegExp(r'\s+'), '');
    return _onlineStates[clean] ?? false;
  }

  Future<void> init() async {
    if (_initialized) return;
    _initialized = true;
    await _loadFromDisk();
    platformFFI.registerEventHandler(_cbQueryOnlines, _handlerName, (evt) async {
      _handleOnlineEvent(evt);
    });
    _onlineTimer?.cancel();
    _onlineTimer = Timer.periodic(const Duration(seconds: 15), (_) => refreshOnlineStates());
    unawaited(refreshOnlineStates());
    if (isSignedIn) {
      unawaited(syncNow());
    }
  }

  Future<Directory> _dataDir() async {
    final dir = _scope.directory(await getApplicationSupportDirectory());
    if (!await dir.exists()) {
      await dir.create(recursive: true);
    }
    return dir;
  }

  Future<void> _loadFromDisk() async {
    try {
      final dir = await _dataDir();
      final abFile = File(p_path.join(dir.path, 'birdesk-addressbook.json'));
      if (await abFile.exists()) {
        final raw = jsonDecode(await abFile.readAsString());
        if (raw is Map<String, dynamic>) {
          _groups = ((raw['groups'] as List<dynamic>?) ?? [])
              .whereType<Map<String, dynamic>>()
              .map(BirdeskGroup.fromJson)
              .toList();
          _contacts = ((raw['contacts'] as List<dynamic>?) ?? [])
              .whereType<Map<String, dynamic>>()
              .map(BirdeskContact.fromJson)
              .toList();
        }
      }
      final accFile = File(p_path.join(dir.path, 'birdesk-account.json'));
      if (!localOnly && await accFile.exists()) {
        final rawAcc = jsonDecode(await accFile.readAsString());
        if (rawAcc is Map<String, dynamic>) {
          final parsed = BirdeskAccount.fromJson(rawAcc);
          if (parsed.token.isNotEmpty) {
            _account = parsed;
          }
        }
      }
    } catch (_) {}
    notifyListeners();
  }

  Future<void> _saveAddressBookToDisk() async {
    try {
      final dir = await _dataDir();
      final abFile = File(p_path.join(dir.path, 'birdesk-addressbook.json'));
      await abFile.writeAsString(
        jsonEncode({
          'groups': _groups.map((g) => g.toJson()).toList(),
          'contacts': _contacts.map((c) => c.toJson()).toList(),
        }),
      );
    } catch (_) {}
  }

  Future<void> _saveAccountToDisk() async {
    try {
      final dir = await _dataDir();
      final accFile = File(p_path.join(dir.path, 'birdesk-account.json'));
      if (_account == null) {
        if (await accFile.exists()) await accFile.delete();
      } else {
        await accFile.writeAsString(jsonEncode(_account!.toJson()));
      }
    } catch (_) {}
  }

  void _handleOnlineEvent(Map<String, dynamic> evt) {
    var changed = false;
    final onlines = (evt['onlines'] ?? '').toString().split(',');
    for (final raw in onlines) {
      final id = raw.trim();
      if (id.isNotEmpty && _onlineStates[id] != true) {
        _onlineStates[id] = true;
        changed = true;
      }
    }
    final offlines = (evt['offlines'] ?? '').toString().split(',');
    for (final raw in offlines) {
      final id = raw.trim();
      if (id.isNotEmpty && _onlineStates[id] != false) {
        _onlineStates[id] = false;
        changed = true;
      }
    }
    if (changed) {
      notifyListeners();
    }
  }

  Future<void> refreshOnlineStates() async {
    final ids = activeContacts.map((c) => c.birdeskId).where((id) => id.isNotEmpty).toSet().toList();
    if (ids.isEmpty) return;
    try {
      await bind.queryOnlines(ids: ids);
    } catch (_) {}
  }

  Future<BirdeskGroup> upsertGroup({String? id, required String name}) async {
    final now = nowUtcIso();
    final trimmed = name.trim();
    if (id == null || id.isEmpty) {
      final created = BirdeskGroup(
        id: _uuid.v4(),
        name: trimmed,
        sortOrder: _groups.length,
        updatedAt: now,
      );
      _groups = [..._groups, created];
      await _saveAddressBookToDisk();
      notifyListeners();
      if (isSignedIn) unawaited(syncNow());
      return created;
    }
    BirdeskGroup? updated;
    _groups = _groups.map((g) {
      if (g.id == id) {
        updated = g.copyWith(name: trimmed, updatedAt: now, deletedAt: '');
        return updated!;
      }
      return g;
    }).toList();
    updated ??= BirdeskGroup(id: id, name: trimmed, updatedAt: now);
    await _saveAddressBookToDisk();
    notifyListeners();
    if (isSignedIn) unawaited(syncNow());
    return updated!;
  }

  Future<void> deleteGroup(String groupId) async {
    final now = nowUtcIso();
    _groups = _groups
        .map((g) => g.id == groupId ? g.copyWith(updatedAt: now, deletedAt: now) : g)
        .toList();
    _contacts = _contacts
        .map((c) => c.groupId == groupId ? c.copyWith(groupId: '', updatedAt: now) : c)
        .toList();
    await _saveAddressBookToDisk();
    notifyListeners();
    if (isSignedIn) unawaited(syncNow());
  }

  Future<BirdeskContact> upsertContact({
    String? id,
    required String name,
    required String birdeskId,
    required String password,
    required String groupId,
    required String description,
  }) async {
    final now = nowUtcIso();
    final cleanId = birdeskId.replaceAll(RegExp(r'\s+'), '');
    if (id == null || id.isEmpty) {
      final created = BirdeskContact(
        id: _uuid.v4(),
        groupId: groupId,
        name: name.trim(),
        birdeskId: cleanId,
        password: password,
        description: description.trim(),
        updatedAt: now,
      );
      _contacts = [..._contacts, created];
      await _saveAddressBookToDisk();
      notifyListeners();
      unawaited(refreshOnlineStates());
      if (isSignedIn) unawaited(syncNow());
      return created;
    }
    BirdeskContact? updated;
    _contacts = _contacts.map((c) {
      if (c.id == id) {
        updated = c.copyWith(
          groupId: groupId,
          name: name.trim(),
          birdeskId: cleanId,
          password: password,
          description: description.trim(),
          updatedAt: now,
          deletedAt: '',
        );
        return updated!;
      }
      return c;
    }).toList();
    if (updated == null) {
      updated = BirdeskContact(
        id: id,
        groupId: groupId,
        name: name.trim(),
        birdeskId: cleanId,
        password: password,
        description: description.trim(),
        updatedAt: now,
      );
      _contacts = [..._contacts, updated!];
    }
    await _saveAddressBookToDisk();
    notifyListeners();
    unawaited(refreshOnlineStates());
    if (isSignedIn) unawaited(syncNow());
    return updated!;
  }

  Future<void> deleteContact(String contactId) async {
    final now = nowUtcIso();
    _contacts = _contacts
        .map((c) => c.id == contactId ? c.copyWith(updatedAt: now, deletedAt: now) : c)
        .toList();
    await _saveAddressBookToDisk();
    notifyListeners();
    if (isSignedIn) unawaited(syncNow());
  }

  Future<void> loginWithEmail({
    required String email,
    required String password,
    bool register = false,
    String displayName = '',
  }) async {
    if (localOnly) return;
    final action = register ? 'register' : 'login';
    final uri = Uri.parse('$kDefaultBirdeskOrigin/api/account.php?action=$action');
    final resp = await http
        .post(
          uri,
          headers: const {'Content-Type': 'application/json'},
          body: jsonEncode({
            'email': email.trim(),
            'password': password,
            if (register) 'display_name': displayName.trim(),
            'device_label': Platform.localHostname.isNotEmpty
                ? 'Birdesk Technician (${Platform.localHostname})'
                : 'Birdesk Technician',
            'lang': BirdeskI18n.langCode,
          }),
        )
        .timeout(const Duration(seconds: 20));
    final data = jsonDecode(resp.body);
    if (resp.statusCode >= 300 || data is! Map<String, dynamic> || data['ok'] != true) {
      final code = data is Map<String, dynamic> ? (data['error'] ?? 'HTTP ${resp.statusCode}') : 'HTTP ${resp.statusCode}';
      throw Exception(code.toString());
    }
    final user = data['user'] as Map<String, dynamic>;
    _account = BirdeskAccount(
      email: (user['email'] ?? '').toString(),
      displayName: (user['display_name'] ?? '').toString(),
      token: (data['token'] ?? '').toString(),
    );
    await _saveAccountToDisk();
    notifyListeners();
    await syncNow();
  }

  Future<void> loginWithGoogleBrowser() async {
    if (localOnly) return;
    await cancelGoogleLogin();
    final rng = Random.secure();
    final nonce = List<int>.generate(16, (_) => rng.nextInt(256))
        .map((b) => b.toRadixString(16).padLeft(2, '0'))
        .join();
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    _oauthServer = server;
    final completer = Completer<void>();

    final authUrl = Uri.parse(
      '$kDefaultBirdeskOrigin/login.php?provider=google&desktop_port=${server.port}&desktop_nonce=$nonce&lang=${BirdeskI18n.langCode}',
    );
    if (!await launchUrl(authUrl, mode: LaunchMode.externalApplication)) {
      await server.close(force: true);
      _oauthServer = null;
      throw Exception('browser_launch_failed');
    }

    server.listen((req) async {
      try {
        if (req.uri.path == '/callback') {
          final qNonce = req.uri.queryParameters['nonce'] ?? '';
          final qToken = req.uri.queryParameters['token'] ?? '';
          final qEmail = req.uri.queryParameters['email'] ?? '';
          req.response.statusCode = 200;
          req.response.headers.contentType = ContentType.html;
          if (qNonce == nonce && qToken.isNotEmpty) {
            req.response.write(
              '<!doctype html><html><body style="font-family:system-ui;padding:40px;text-align:center">'
              '<h2>${BirdeskI18n.tr("Accesso completato su Birdesk", "Signed in to Birdesk")}</h2>'
              '<p>${BirdeskI18n.tr("Puoi chiudere questa scheda e tornare su Birdesk Technician.", "You can close this tab and return to Birdesk Technician.")}</p>'
              '</body></html>',
            );
            await req.response.close();
            _account = BirdeskAccount(email: qEmail, displayName: qEmail, token: qToken);
            await _saveAccountToDisk();
            if (!completer.isCompleted) completer.complete();
            return;
          }
          req.response.write('Invalid authentication callback.');
          await req.response.close();
          if (!completer.isCompleted) completer.completeError(Exception('invalid_oauth_callback'));
          return;
        }
        req.response.statusCode = 404;
        await req.response.close();
      } catch (e) {
        if (!completer.isCompleted) completer.completeError(e);
      }
    });

    try {
      await completer.future.timeout(const Duration(minutes: 3));
    } finally {
      await cancelGoogleLogin();
    }
    notifyListeners();
    await syncNow();
  }

  Future<void> cancelGoogleLogin() async {
    final s = _oauthServer;
    _oauthServer = null;
    if (s != null) {
      await s.close(force: true);
    }
  }

  Future<void> logout() async {
    final acc = _account;
    _account = null;
    _lastError = null;
    await _saveAccountToDisk();
    notifyListeners();
    if (acc != null && acc.token.isNotEmpty) {
      try {
        await http
            .post(
              Uri.parse('${acc.origin}/api/account.php?action=logout'),
              headers: {'Authorization': 'Bearer ${acc.token}'},
            )
            .timeout(const Duration(seconds: 8));
      } catch (_) {}
    }
  }

  Future<void> syncNow() async {
    if (localOnly) return;
    final acc = _account;
    if (acc == null || acc.token.isEmpty || _syncing) return;
    _syncing = true;
    _lastError = null;
    notifyListeners();
    try {
      final resp = await http
          .post(
            Uri.parse('${acc.origin}/api/addressbook.php?action=sync'),
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer ${acc.token}',
            },
            body: jsonEncode({
              'groups': _groups.map((g) => g.toJson()).toList(),
              'contacts': _contacts.map((c) => c.toJson()).toList(),
            }),
          )
          .timeout(const Duration(seconds: 20));
      if (resp.statusCode == 401) {
        _account = null;
        await _saveAccountToDisk();
        _lastError = BirdeskI18n.tr(
          'Sessione scaduta: accedi di nuovo.',
          'Session expired: please sign in again.',
        );
        return;
      }
      final data = jsonDecode(resp.body);
      if (resp.statusCode >= 300 || data is! Map<String, dynamic> || data['ok'] != true) {
        throw Exception(data is Map<String, dynamic> ? data['error'] : 'HTTP ${resp.statusCode}');
      }
      final remoteGroups = ((data['groups'] as List<dynamic>?) ?? [])
          .whereType<Map<String, dynamic>>()
          .map(BirdeskGroup.fromJson)
          .toList();
      final remoteContacts = ((data['contacts'] as List<dynamic>?) ?? [])
          .whereType<Map<String, dynamic>>()
          .map(BirdeskContact.fromJson)
          .toList();
      final merged = mergeAddressBookData(_groups, _contacts, remoteGroups, remoteContacts);
      _groups = merged.groups;
      _contacts = merged.contacts;
      _lastSyncAt = DateTime.now();
      await _saveAddressBookToDisk();
      unawaited(refreshOnlineStates());
    } catch (e) {
      _lastError = e.toString();
    } finally {
      _syncing = false;
      notifyListeners();
    }
  }
}
