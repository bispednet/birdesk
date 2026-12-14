class BirdeskManagementPolicy {
  static const localStoreUrl = 'http://127.0.0.1:8095/smartassist/';

  BirdeskManagementPolicy(String configuredUrl)
      : origin = Uri.parse(configuredUrl) {
    final validScheme = origin.scheme == 'https' ||
        (origin.scheme == 'http' && isLocalOrLanHost(origin.host));
    if (!validScheme ||
        origin.host.isEmpty ||
        origin.userInfo.isNotEmpty ||
        origin.hasQuery ||
        origin.hasFragment ||
        origin.path != '/smartassist/') {
      throw ArgumentError(
          'SmartAssist richiede HTTPS o un host locale/LAN valido');
    }
  }

  final Uri origin;

  bool get isDefaultLocalStore =>
      origin.scheme == 'http' &&
      origin.port == 8095 &&
      const {'localhost', '127.0.0.1', '::1'}.contains(origin.host);

  /// Returns true strictly for loopback hosts, `.local` mDNS names, and RFC1918 LAN IPs.
  static bool isLocalOrLanHost(String rawHost) {
    final host = rawHost.trim().toLowerCase();
    if (host.isEmpty) return false;
    if (host == 'localhost' ||
        host == '127.0.0.1' ||
        host == '::1' ||
        host == '[::1]') {
      return true;
    }
    if (host.endsWith('.local') && host.length > '.local'.length) {
      return true;
    }
    final parts = host.split('.');
    if (parts.length != 4) return false;
    final octets = <int>[];
    for (final p in parts) {
      final n = int.tryParse(p);
      if (n == null || n < 0 || n > 255) return false;
      octets.add(n);
    }
    if (octets[0] == 10) return true;
    if (octets[0] == 192 && octets[1] == 168) return true;
    if (octets[0] == 172 && octets[1] >= 16 && octets[1] <= 31) return true;
    return false;
  }

  /// Normalize user-entered store URL (`http://192.168.1.50:8095`) to `/smartassist/`.
  static String normalizeInputUrl(String raw) {
    var trimmed = raw.trim();
    if (trimmed.isEmpty) return '';
    while (trimmed.endsWith('/')) {
      trimmed = trimmed.substring(0, trimmed.length - 1);
    }
    if (!trimmed.endsWith('/smartassist')) {
      trimmed = '$trimmed/smartassist';
    }
    return '$trimmed/';
  }

  bool permitsPage(String value) {
    final uri = Uri.tryParse(value);
    return uri != null &&
        uri.scheme == origin.scheme &&
        uri.userInfo.isEmpty &&
        uri.host.toLowerCase() == origin.host.toLowerCase() &&
        uri.port == origin.port;
  }

  String? connectionId(String value) {
    if (!RegExp(r'^birdesk://connection/new/[0-9]{6,16}$').hasMatch(value))
      return null;
    final uri = Uri.tryParse(value);
    if (uri == null ||
        uri.scheme != 'birdesk' ||
        uri.host != 'connection' ||
        uri.userInfo.isNotEmpty ||
        uri.hasPort ||
        uri.hasQuery ||
        uri.hasFragment ||
        uri.pathSegments.length != 2 ||
        uri.pathSegments.first != 'new') return null;
    final id = uri.pathSegments.last;
    return RegExp(r'^[0-9]{6,16}$').hasMatch(id) ? id : null;
  }

  String? exportFilename(String value) {
    if (!permitsPage(value)) return null;
    final uri = Uri.parse(value);
    if (uri.path == '/birdesk/v2/reports/export.csv')
      return 'birdesk-assistenza.csv';
    final match =
        RegExp(r'^/birdesk/v2/billing/exports/([A-Za-z0-9_-]{1,80})/xml$')
            .firstMatch(uri.path);
    return match == null ? null : 'birdesk-danea-${match.group(1)}.xml';
  }

  Uri get sso => origin.resolve('/birdesk/v1/auth/native-session');
}
