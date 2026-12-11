import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

class IDTextEditingController extends TextEditingController {
  IDTextEditingController({String? text}) : super(text: text);

  String get id => trimID(value.text);

  set id(String newID) => text = formatID(newID);
}

class BirdeskPastedCredentials {
  final String id;
  final String? password;

  const BirdeskPastedCredentials(this.id, this.password);
}

final _birdeskIdFieldRegex = RegExp(
  r'(?:^|[\s·•|,:-])id\s*[:=]\s*([0-9][0-9\s]{5,18}?)(?=\s*(?:password|pass|pwd)\s*[:=]|[\r\n]|$)',
  caseSensitive: false,
);
final _birdeskPasswordFieldRegex = RegExp(
  r'(?:password|pass|pwd)\s*[:=]\s*(\S+)',
  caseSensitive: false,
);

BirdeskPastedCredentials? parseBirdeskCredentials(String input) {
  final idMatch = _birdeskIdFieldRegex.firstMatch(input);
  if (idMatch == null) {
    return null;
  }
  final cleanId = trimID(idMatch.group(1)!);
  if (cleanId.length < 6 || int.tryParse(cleanId) == null) {
    return null;
  }
  final passwordMatch = _birdeskPasswordFieldRegex.firstMatch(input);
  final rawPassword = passwordMatch?.group(1)?.trim();
  final password =
      (rawPassword != null && rawPassword.isNotEmpty) ? rawPassword : null;
  return BirdeskPastedCredentials(cleanId, password);
}

class IDTextInputFormatter extends TextInputFormatter {
  IDTextInputFormatter({this.onCredentialsPasted});

  final void Function(String id, String password)? onCredentialsPasted;

  @override
  TextEditingValue formatEditUpdate(
      TextEditingValue oldValue, TextEditingValue newValue) {
    if (newValue.text.isEmpty) {
      return newValue.copyWith(text: '');
    }
    final parsed = parseBirdeskCredentials(newValue.text);
    if (parsed != null) {
      if (parsed.password != null && parsed.password!.isNotEmpty) {
        onCredentialsPasted?.call(parsed.id, parsed.password!);
      }
      final formatted = formatID(parsed.id);
      return TextEditingValue(
        text: formatted,
        selection: TextSelection.collapsed(offset: formatted.length),
      );
    }
    if (newValue.text.compareTo(oldValue.text) == 0) {
      return newValue;
    } else {
      int selectionIndexFromTheRight =
          newValue.text.length - newValue.selection.extentOffset;
      String newID = formatID(newValue.text);
      return TextEditingValue(
        text: newID,
        selection: TextSelection.collapsed(
          offset: (newID.length - selectionIndexFromTheRight)
              .clamp(0, newID.length),
        ),
        // https://github.com/flutter/flutter/issues/78066#issuecomment-797869906
        composing: newValue.composing,
      );
    }
  }
}

// Pasted IDs can carry a trailing newline or tab (e.g. copied from a
// spreadsheet cell) or non-breaking spaces, so strip all whitespace, not only
// plain spaces.
final _whitespace = RegExp(r'\s');

String formatID(String id) {
  String id2 = id.replaceAll(_whitespace, '');
  String suffix = '';
  if (id2.endsWith(r'\r') || id2.endsWith(r'/r')) {
    suffix = id2.substring(id2.length - 2, id2.length);
    id2 = id2.substring(0, id2.length - 2);
  }
  if (int.tryParse(id2) == null) return id;
  String newID = '';
  if (id2.length <= 3) {
    newID = id2;
  } else {
    var n = id2.length;
    var a = n % 3 != 0 ? n % 3 : 3;
    newID = id2.substring(0, a);
    for (var i = a; i < n; i += 3) {
      newID += " ${id2.substring(i, i + 3)}";
    }
  }
  return newID + suffix;
}

String trimID(String id) {
  return id.replaceAll(_whitespace, '');
}
