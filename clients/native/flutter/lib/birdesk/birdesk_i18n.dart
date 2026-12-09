import '../common.dart';
import '../consts.dart';
import '../models/platform_model.dart';

/// Bilingual IT/EN helper backed by the persisted `kCommConfKeyLang` option.
class BirdeskI18n {
  const BirdeskI18n._();

  static String get langCode {
    try {
      final saved =
          bind.mainGetLocalOption(key: kCommConfKeyLang).trim().toLowerCase();
      if (saved == 'en' || saved.startsWith('en_') || saved.startsWith('en-')) {
        return 'en';
      }
      if (saved == 'it' || saved.startsWith('it_') || saved.startsWith('it-')) {
        return 'it';
      }
      if (saved.isNotEmpty) return 'en';
    } catch (_) {
      // Fallback when binding is unavailable in unit tests.
    }
    return localeName.trim().toLowerCase().split(RegExp(r'[-_.]')).first == 'it' ? 'it' : 'en';
  }

  static bool get isEnglish => langCode == 'en';

  static String tr(String it, String en) => isEnglish ? en : it;

  static Future<void> setLanguage(String code) async {
    final normalized = code.trim().toLowerCase() == 'it' ? 'it' : 'en';
    await bind.mainSetLocalOption(key: kCommConfKeyLang, value: normalized);
    if (isWeb) {
      reloadCurrentWindow();
    } else {
      await reloadAllWindows();
      bind.mainChangeLanguage(lang: normalized);
    }
  }

  static Future<void> toggleLanguage() async {
    await setLanguage(isEnglish ? 'it' : 'en');
  }
}
