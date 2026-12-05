import '../native/flutter/lib/birdesk/management_policy.dart';

void main() {
  final policy =
      BirdeskManagementPolicy('https://support.bisped.net/smartassist/');
  for (final url in [
    'https://support.bisped.net/smartassist/',
    'https://support.bisped.net/smartassist/#repairs',
    'https://support.bisped.net/',
  ]) {
    if (!policy.permitsPage(url))
      throw StateError('Same-origin navigation rejected: $url');
  }
  for (final url in [
    'http://support.bisped.net/smartassist/',
    'https://user@support.bisped.net/smartassist/',
    'https://support.bisped.net:8443/smartassist/',
    'https://outside.example.test/smartassist/',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'birdesk://connection/new/123456789',
  ]) {
    if (policy.permitsPage(url))
      throw StateError('Unsafe navigation permitted: $url');
  }
  if (policy.connectionId('birdesk://connection/new/123456789') !=
      '123456789') {
    throw StateError('Numeric launch rejected');
  }
  for (final url in [
    'birdesk://connection/new/123456789?password=secret',
    'birdesk://connection/new/123456789#token',
    'birdesk://connection/new/12345',
    'birdesk://connection/new/alpha123',
    'birdesk://other/new/123456789',
  ]) {
    if (policy.connectionId(url) != null)
      throw StateError('Unsafe launch permitted: $url');
  }

  // Local Standalone and LAN HTTP store origins must be accepted cleanly.
  for (final url in [
    'http://127.0.0.1:8095/smartassist/',
    'http://localhost:8095/smartassist/',
    'http://[::1]:8095/smartassist/',
    'http://192.168.1.50:8095/smartassist/',
    'http://10.0.0.12:8095/smartassist/',
    'http://172.16.10.2:8095/smartassist/',
    'http://172.31.255.4:8095/smartassist/',
    'http://officina.local:8095/smartassist/',
  ]) {
    final local = BirdeskManagementPolicy(url);
    if (!local.permitsPage(url)) {
      throw StateError('Valid local/LAN SmartAssist URL rejected: $url');
    }
    if (local.permitsPage('https://other.example/')) {
      throw StateError('Cross-origin permitted from local policy: $url');
    }
  }

  // Plain HTTP for non-LAN/public internet hosts must remain rejected.
  for (final bad in [
    'http://support.bisped.net/smartassist/',
    'http://8.8.8.8:8095/smartassist/',
    'http://172.15.0.1:8095/smartassist/',
    'http://172.32.0.1:8095/smartassist/',
    'http://192.167.1.1:8095/smartassist/',
    'http://127.0.0.1:8095/wrong/',
    'http://user:pass@127.0.0.1:8095/smartassist/',
    'file:///C:/smartassist/',
  ]) {
    var rejected = false;
    try {
      BirdeskManagementPolicy(bad);
    } on ArgumentError {
      rejected = true;
    }
    if (!rejected) throw StateError('Invalid configuration accepted: $bad');
  }

  if (BirdeskManagementPolicy.normalizeInputUrl('http://192.168.1.50:8095') !=
      'http://192.168.1.50:8095/smartassist/') {
    throw StateError('normalizeInputUrl failed for bare origin');
  }
  if (BirdeskManagementPolicy.normalizeInputUrl(
          'https://smartassist.local:8443/smartassist') !=
      'https://smartassist.local:8443/smartassist/') {
    throw StateError('normalizeInputUrl failed for /smartassist');
  }
  if (policy.exportFilename(
          'https://support.bisped.net/birdesk/v2/reports/export.csv') !=
      'birdesk-assistenza.csv') {
    throw StateError('Authorized export rejected');
  }
  if (policy.exportFilename(
          'https://outside.example.test/birdesk/v2/reports/export.csv') !=
      null) {
    throw StateError('Cross-origin export permitted');
  }
}
