import 'package:flutter/material.dart';
import '../common.dart';
import 'birdesk_i18n.dart';

/// Shared Bisped visual tokens and aligned Supremo-style UI primitives for both
/// birdesk Lite and birdesk Technician.
class BispedPalette {
  const BispedPalette({
    required this.isDark,
    required this.bg,
    required this.bg2,
    required this.surface,
    required this.surfaceAlt,
    required this.border,
    required this.borderStrong,
    required this.text,
    required this.muted,
    required this.red,
    required this.redHover,
    required this.redSoft,
    required this.redBorder,
    required this.green,
    required this.amber,
  });

  final bool isDark;
  final Color bg;
  final Color bg2;
  final Color surface;
  final Color surfaceAlt;
  final Color border;
  final Color borderStrong;
  final Color text;
  final Color muted;
  final Color red;
  final Color redHover;
  final Color redSoft;
  final Color redBorder;
  final Color green;
  final Color amber;

  static const Color bispedRed = Color(0xFFD11920);
  static const Color bispedRedHover = Color(0xFFB01419);

  static const BispedPalette dark = BispedPalette(
    isDark: true,
    bg: Color(0xFF0A0A0F),
    bg2: Color(0xFF10101C),
    surface: Color(0xFF1E1E30),
    surfaceAlt: Color(0xFF161626),
    border: Color(0x2BFFFFFF),
    borderStrong: Color(0x45FFFFFF),
    text: Color(0xFFEEEDF0),
    muted: Color(0xFF9090A0),
    red: bispedRed,
    redHover: bispedRedHover,
    redSoft: Color(0x28D11920),
    redBorder: Color(0x70D11920),
    green: Color(0xFF34D399),
    amber: Color(0xFFFBBF24),
  );

  static const BispedPalette light = BispedPalette(
    isDark: false,
    bg: Color(0xFFF4F4F6),
    bg2: Color(0xFFFFFFFF),
    surface: Color(0xFFFFFFFF),
    surfaceAlt: Color(0xFFECECF2),
    border: Color(0x1E000000),
    borderStrong: Color(0x33000000),
    text: Color(0xFF161618),
    muted: Color(0xFF5E5E68),
    red: bispedRed,
    redHover: bispedRedHover,
    redSoft: Color(0x16D11920),
    redBorder: Color(0x55D11920),
    green: Color(0xFF15803D),
    amber: Color(0xFFB45309),
  );

  static BispedPalette of(BuildContext context) {
    return Theme.of(context).brightness == Brightness.dark ? dark : light;
  }
}

class BispedBrandHeader extends StatelessWidget {
  const BispedBrandHeader({
    super.key,
    required this.editionLabel,
    this.subtitle = 'BISPED REMOTE DESKTOP',
    this.trailing,
    this.iconSize = 28,
  });

  final String editionLabel;
  final String subtitle;
  final Widget? trailing;
  final double iconSize;

  @override
  Widget build(BuildContext context) {
    final p = BispedPalette.of(context);
    return Row(
      children: [
        loadIcon(iconSize),
        const SizedBox(width: 10),
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  'birdesk',
                  style: TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w800,
                    letterSpacing: -0.3,
                    color: p.text,
                  ),
                ),
                const SizedBox(width: 8),
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                  decoration: BoxDecoration(
                    color: p.redSoft,
                    border: Border.all(color: p.redBorder),
                    borderRadius: BorderRadius.circular(5),
                  ),
                  child: Text(
                    editionLabel,
                    style: TextStyle(
                      fontSize: 9.5,
                      fontWeight: FontWeight.w800,
                      letterSpacing: 0.9,
                      color: p.isDark ? const Color(0xFFFF7A7E) : p.red,
                    ),
                  ),
                ),
              ],
            ),
            Text(
              subtitle,
              style: TextStyle(
                fontSize: 9,
                fontWeight: FontWeight.w600,
                letterSpacing: 1.2,
                color: p.muted,
              ),
            ),
          ],
        ),
        if (trailing != null) ...[
          const Spacer(),
          trailing!,
        ],
      ],
    );
  }
}

class BispedStatusPill extends StatelessWidget {
  const BispedStatusPill({
    super.key,
    required this.label,
    required this.dotColor,
    this.textColor,
  });

  final String label;
  final Color dotColor;
  final Color? textColor;

  @override
  Widget build(BuildContext context) {
    final p = BispedPalette.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
        color: p.surfaceAlt,
        border: Border.all(color: p.border),
        borderRadius: BorderRadius.circular(6),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 7,
            height: 7,
            decoration: BoxDecoration(
              color: dotColor,
              shape: BoxShape.circle,
            ),
          ),
          const SizedBox(width: 7),
          Flexible(
            child: Text(
              label,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w600,
                color: textColor ?? p.text,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class BispedCard extends StatelessWidget {
  const BispedCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(16),
    this.borderRadius = 10,
    this.topAccentColor,
    this.backgroundColor,
    this.borderColor,
  });

  final Widget child;
  final EdgeInsetsGeometry padding;
  final double borderRadius;
  final Color? topAccentColor;
  final Color? backgroundColor;
  final Color? borderColor;

  @override
  Widget build(BuildContext context) {
    final p = BispedPalette.of(context);
    return Container(
      decoration: BoxDecoration(
        color: backgroundColor ?? p.surface,
        borderRadius: BorderRadius.circular(borderRadius),
        border: Border.all(color: borderColor ?? p.border),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          if (topAccentColor != null)
            Container(height: 2.5, color: topAccentColor),
          Padding(padding: padding, child: child),
        ],
      ),
    );
  }
}

class BispedCredentialBox extends StatelessWidget {
  const BispedCredentialBox({
    super.key,
    required this.label,
    this.controller,
    this.value,
    this.fontSize = 20,
    this.letterSpacing = 0.8,
    this.actions = const [],
    this.onDoubleTap,
  });

  final String label;
  final TextEditingController? controller;
  final String? value;
  final double fontSize;
  final double letterSpacing;
  final List<Widget> actions;
  final VoidCallback? onDoubleTap;

  @override
  Widget build(BuildContext context) {
    final p = BispedPalette.of(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: p.surfaceAlt,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: p.border),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          Container(
            width: 3,
            height: 36,
            decoration: BoxDecoration(
              color: p.red,
              borderRadius: BorderRadius.circular(2),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  label.toUpperCase(),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 10,
                    fontWeight: FontWeight.w700,
                    letterSpacing: 0.7,
                    color: p.muted,
                  ),
                ),
                const SizedBox(height: 2),
                GestureDetector(
                  onDoubleTap: onDoubleTap,
                  child: controller != null
                      ? TextFormField(
                          controller: controller,
                          readOnly: true,
                          decoration: const InputDecoration(
                            isDense: true,
                            filled: false,
                            border: InputBorder.none,
                            enabledBorder: InputBorder.none,
                            focusedBorder: InputBorder.none,
                            contentPadding: EdgeInsets.zero,
                          ),
                          style: TextStyle(
                            fontSize: fontSize,
                            fontWeight: FontWeight.w700,
                            letterSpacing: letterSpacing,
                            color: p.text,
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                        )
                      : SelectableText(
                          value ?? '',
                          maxLines: 1,
                          style: TextStyle(
                            fontSize: fontSize,
                            fontWeight: FontWeight.w700,
                            letterSpacing: letterSpacing,
                            color: p.text,
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                        ),
                ),
              ],
            ),
          ),
          if (actions.isNotEmpty) ...[
            const SizedBox(width: 4),
            Row(mainAxisSize: MainAxisSize.min, children: actions),
          ],
        ],
      ),
    );
  }
}

class BispedThemeToggleButton extends StatelessWidget {
  const BispedThemeToggleButton({super.key, this.showLabel = false});

  final bool showLabel;

  @override
  Widget build(BuildContext context) {
    final p = BispedPalette.of(context);
    final tooltip = p.isDark
        ? BirdeskI18n.tr('Passa al tema chiaro', 'Switch to light theme')
        : BirdeskI18n.tr('Passa al tema scuro', 'Switch to dark theme');
    final icon =
        p.isDark ? Icons.light_mode_outlined : Icons.dark_mode_outlined;
    final label = p.isDark
        ? BirdeskI18n.tr('Chiaro', 'Light')
        : BirdeskI18n.tr('Scuro', 'Dark');
    return Tooltip(
      message: tooltip,
      child: InkWell(
        borderRadius: BorderRadius.circular(6),
        onTap: () => MyTheme.changeDarkMode(
          p.isDark ? ThemeMode.light : ThemeMode.dark,
        ),
        child: Container(
          height: 28,
          padding: EdgeInsets.symmetric(horizontal: showLabel ? 9 : 7),
          decoration: BoxDecoration(
            color: p.surface,
            borderRadius: BorderRadius.circular(6),
            border: Border.all(color: p.border),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(icon, size: 15, color: p.text),
              if (showLabel) ...[
                const SizedBox(width: 5),
                Text(
                  label,
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w700,
                    color: p.text,
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class BispedLangToggleButton extends StatelessWidget {
  const BispedLangToggleButton({super.key, this.showLabel = true});

  final bool showLabel;

  @override
  Widget build(BuildContext context) {
    final p = BispedPalette.of(context);
    final nextCode = BirdeskI18n.isEnglish ? 'IT' : 'EN';
    final tooltip = BirdeskI18n.tr(
      'Passa alla lingua inglese (English)',
      'Switch to Italian (Italiano)',
    );
    return Tooltip(
      message: tooltip,
      child: InkWell(
        borderRadius: BorderRadius.circular(6),
        onTap: () => BirdeskI18n.toggleLanguage(),
        child: Container(
          height: 28,
          padding: EdgeInsets.symmetric(horizontal: showLabel ? 8 : 7),
          decoration: BoxDecoration(
            color: p.surface,
            borderRadius: BorderRadius.circular(6),
            border: Border.all(color: p.border),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.language_rounded, size: 14, color: p.text),
              if (showLabel) ...[
                const SizedBox(width: 5),
                Text(
                  nextCode,
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w700,
                    color: p.text,
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
