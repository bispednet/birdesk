import 'package:flutter/services.dart';
import 'package:flutter_hbb/common/formatter/id_formatter.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('parseBirdeskCredentials', () {
    test('parses exact multi-line Birdesk Lite clipboard string', () {
      const copied = 'birdesk · ID: 22 733 420\nPassword: dmk69njus4';
      final parsed = parseBirdeskCredentials(copied);
      expect(parsed, isNotNull);
      expect(parsed!.id, '22733420');
      expect(parsed.password, 'dmk69njus4');
    });

    test('parses single-line collapsed string after maxLines:1 TextField paste',
        () {
      const collapsed = 'birdesk · ID: 22 733 420Password: dmk69njus4';
      final parsed = parseBirdeskCredentials(collapsed);
      expect(parsed, isNotNull);
      expect(parsed!.id, '22733420');
      expect(parsed.password, 'dmk69njus4');
    });

    test('parses space-separated ID and password string', () {
      const spaced = 'birdesk · ID: 123 456 789 Password: Secret!99';
      final parsed = parseBirdeskCredentials(spaced);
      expect(parsed, isNotNull);
      expect(parsed!.id, '123456789');
      expect(parsed.password, 'Secret!99');
    });

    test('parses ID-only labeled string without password', () {
      const idOnly = 'ID: 22 733 420';
      final parsed = parseBirdeskCredentials(idOnly);
      expect(parsed, isNotNull);
      expect(parsed!.id, '22733420');
      expect(parsed.password, isNull);
    });

    test('ignores plain numeric IDs', () {
      expect(parseBirdeskCredentials('22 733 420'), isNull);
      expect(parseBirdeskCredentials('22733420'), isNull);
    });
  });

  group('IDTextInputFormatter', () {
    test('extracts clean ID and notifies callback on full paste', () {
      String? capturedId;
      String? capturedPassword;
      final formatter = IDTextInputFormatter(
        onCredentialsPasted: (id, pwd) {
          capturedId = id;
          capturedPassword = pwd;
        },
      );

      final result = formatter.formatEditUpdate(
        const TextEditingValue(text: ''),
        const TextEditingValue(
          text: 'birdesk · ID: 22 733 420Password: dmk69njus4',
          selection: TextSelection.collapsed(offset: 45),
        ),
      );

      expect(result.text, '22 733 420');
      expect(result.selection.baseOffset, '22 733 420'.length);
      expect(capturedId, '22733420');
      expect(capturedPassword, 'dmk69njus4');
    });

    test('formats normal numeric edits as grouped digits', () {
      final formatter = IDTextInputFormatter();
      final result = formatter.formatEditUpdate(
        const TextEditingValue(text: '2273342'),
        const TextEditingValue(
          text: '22733420',
          selection: TextSelection.collapsed(offset: 8),
        ),
      );
      expect(result.text, '22 733 420');
    });
  });
}
