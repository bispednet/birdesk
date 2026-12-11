import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_hbb/birdesk/address_book_store.dart';

void main() {
  test('mergeAddressBookData applies Last-Write-Wins cleanly', () {
    final localGroups = [
      BirdeskGroup(id: 'g1', name: 'Local Old', updatedAt: '2026-12-10T10:00:00Z'),
      BirdeskGroup(id: 'g2', name: 'Local New', updatedAt: '2026-12-11T12:00:00Z'),
    ];
    final remoteGroups = [
      BirdeskGroup(id: 'g1', name: 'Remote Newer', updatedAt: '2026-12-11T10:00:00Z'),
      BirdeskGroup(id: 'g2', name: 'Remote Stale', updatedAt: '2026-12-09T10:00:00Z'),
      BirdeskGroup(id: 'g3', name: 'Remote Only', updatedAt: '2026-12-11T08:00:00Z'),
    ];
    final localContacts = [
      BirdeskContact(id: 'c1', groupId: 'g1', name: 'PC1', birdeskId: '111222333', updatedAt: '2026-12-11T15:00:00Z'),
    ];
    final remoteContacts = [
      BirdeskContact(id: 'c1', groupId: 'g1', name: 'PC1 Old', birdeskId: '111222333', updatedAt: '2026-12-10T15:00:00Z'),
      BirdeskContact(id: 'c2', groupId: 'g3', name: 'PC2', birdeskId: '444555666', updatedAt: '2026-12-11T09:00:00Z'),
    ];

    final merged = mergeAddressBookData(localGroups, localContacts, remoteGroups, remoteContacts);
    final groupsById = {for (final g in merged.groups) g.id: g};
    final contactsById = {for (final c in merged.contacts) c.id: c};

    expect(groupsById['g1']!.name, 'Remote Newer');
    expect(groupsById['g2']!.name, 'Local New');
    expect(groupsById['g3']!.name, 'Remote Only');
    expect(contactsById['c1']!.name, 'PC1');
    expect(contactsById['c2']!.name, 'PC2');
  });
}
