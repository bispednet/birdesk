const String kBirdeskAppVersion = String.fromEnvironment(
  'BIRDESK_APP_VERSION',
  defaultValue: '2.0.0-rc.10',
);

bool isBirdeskVersion(String value) => _ParsedSemVer.tryParse(value) != null;

/// Returns > 0 when [candidate] is newer than [current], 0 if equal, < 0 otherwise.
int compareBirdeskVersions(String current, String candidate) {
  final cur = _ParsedSemVer.tryParse(current);
  final cand = _ParsedSemVer.tryParse(candidate);
  if (cur == null || cand == null) return 0;

  for (var i = 0; i < 3; i++) {
    final diff = cand.core[i].compareTo(cur.core[i]);
    if (diff != 0) return diff;
  }

  if (cur.pre.isEmpty && cand.pre.isEmpty) return 0;
  if (cur.pre.isEmpty) return -1; // stable > prerelease
  if (cand.pre.isEmpty) return 1;

  final len =
      cur.pre.length < cand.pre.length ? cur.pre.length : cand.pre.length;
  for (var i = 0; i < len; i++) {
    final a = cand.pre[i];
    final b = cur.pre[i];
    final na = a.startsWith('-') ? null : BigInt.tryParse(a, radix: 10);
    final nb = b.startsWith('-') ? null : BigInt.tryParse(b, radix: 10);
    if (na != null && nb != null) {
      if (na != nb) return na.compareTo(nb);
    } else if (na != null) {
      return -1;
    } else if (nb != null) {
      return 1;
    } else {
      final diff = a.compareTo(b);
      if (diff != 0) return diff;
    }
  }
  return cand.pre.length.compareTo(cur.pre.length);
}

class _ParsedSemVer {
  const _ParsedSemVer(this.core, this.pre);
  final List<int> core;
  final List<String> pre;

  static _ParsedSemVer? tryParse(String raw) {
    final cleaned = raw.trim().replaceFirst(RegExp(r'^[vV]'), '');
    if (!RegExp(r'^\d+\.\d+\.\d+'
            r'(?:-[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?'
            r'(?:\+[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?$')
        .hasMatch(cleaned)) return null;
    final plusIdx = cleaned.indexOf('+');
    final noBuild = plusIdx >= 0 ? cleaned.substring(0, plusIdx) : cleaned;
    final dashIdx = noBuild.indexOf('-');
    final coreStr = dashIdx >= 0 ? noBuild.substring(0, dashIdx) : noBuild;
    final preStr = dashIdx >= 0 ? noBuild.substring(dashIdx + 1) : '';
    final parts = coreStr.split('.');
    final nums = <int>[];
    for (final p in parts) {
      final n = int.tryParse(p);
      if (n == null || p != n.toString()) return null;
      nums.add(n);
    }
    final preParts = preStr.isEmpty ? const <String>[] : preStr.split('.');
    if (preParts.any((part) => RegExp(r'^0\d+$').hasMatch(part))) return null;
    return _ParsedSemVer(nums, preParts);
  }
}
