import 'dart:ui';

import 'package:flutter_hbb/desktop/utils/remote_window_fit.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  const work1440 = Rect.fromLTWH(0, 0, 2560, 1400);
  const work1080 = Rect.fromLTWH(0, 0, 1920, 1040);
  const currentWnd = Rect.fromLTWH(200, 120, 1280, 760);

  test('1920x1200 remote fits 100% (1:1) inside 2560x1400 work area', () {
    final fit = computeSmartRemoteWindowFrame(
      remoteWidth: 1920,
      remoteHeight: 1200,
      currentWindowFrame: currentWnd,
      workArea: work1440,
      chromeWidth: 18,
      chromeHeight: 56,
    );
    expect(fit, isNotNull);
    expect(fit!.exceededWorkArea, isFalse);
    expect(fit.fitRatio, 1.0);
    expect(fit.frame.width - 18, 1920);
    expect(fit.frame.height - 56, 1200);
    expect(work1440.contains(fit.frame.topLeft), isTrue);
    expect(work1440.contains(fit.frame.bottomRight), isTrue);
  });

  test('1920x1200 remote scales down uniformly on 1920x1040 local work area',
      () {
    final fit = computeSmartRemoteWindowFrame(
      remoteWidth: 1920,
      remoteHeight: 1200,
      currentWindowFrame: currentWnd,
      workArea: work1080,
      chromeWidth: 18,
      chromeHeight: 56,
    );
    expect(fit, isNotNull);
    expect(fit!.exceededWorkArea, isTrue);
    expect(fit.fitRatio, lessThan(1.0));
    final canvasW = fit.frame.width - 18;
    final canvasH = fit.frame.height - 56;
    expect(canvasW / canvasH, closeTo(1920 / 1200, 0.01));
    expect(fit.frame.width, lessThanOrEqualTo(work1080.width));
    expect(fit.frame.height, lessThanOrEqualTo(work1080.height));
  });

  test('2560x1440 remote scales down inside 1920x1040 work area preserving 16:9',
      () {
    final fit = computeSmartRemoteWindowFrame(
      remoteWidth: 2560,
      remoteHeight: 1440,
      currentWindowFrame: currentWnd,
      workArea: work1080,
      chromeWidth: 18,
      chromeHeight: 56,
    );
    expect(fit, isNotNull);
    expect(fit!.exceededWorkArea, isTrue);
    expect(fit.fitRatio, lessThan(1.0));
    final canvasW = fit.frame.width - 18;
    final canvasH = fit.frame.height - 56;
    expect(canvasW / canvasH, closeTo(16 / 9, 0.01));
    expect(fit.frame.right, lessThanOrEqualTo(work1080.right));
    expect(fit.frame.bottom, lessThanOrEqualTo(work1080.bottom));
  });

  test('1366x768 remote shrinks window to exact 1:1 on 1920x1040 local', () {
    final fit = computeSmartRemoteWindowFrame(
      remoteWidth: 1366,
      remoteHeight: 768,
      currentWindowFrame: currentWnd,
      workArea: work1080,
      chromeWidth: 18,
      chromeHeight: 56,
    );
    expect(fit, isNotNull);
    expect(fit!.exceededWorkArea, isFalse);
    expect(fit.fitRatio, 1.0);
    expect(fit.frame.width - 18, 1366);
    expect(fit.frame.height - 56, 768);
  });

  test('HiDPI Windows 125% fits 1:1 physical pixels when within workArea', () {
    final fit = computeSmartRemoteWindowFrame(
      remoteWidth: 1920,
      remoteHeight: 1200,
      currentWindowFrame: const Rect.fromLTWH(100, 50, 1280, 760),
      workArea: work1440,
      chromeWidth: 18 * 1.25,
      chromeHeight: 56 * 1.25,
      displayScaleToFrame: 1.0,
    );
    expect(fit, isNotNull);
    expect(fit!.exceededWorkArea, isFalse);
    expect(fit.fitRatio, 1.0);
    expect(fit.frame.width - 18 * 1.25, 1920);
    expect(fit.frame.height - 56 * 1.25, 1200);
  });

  test('clamps frame inside offset secondary monitor work area', () {
    const secondary = Rect.fromLTWH(1920, 0, 1920, 1040);
    final fit = computeSmartRemoteWindowFrame(
      remoteWidth: 1920,
      remoteHeight: 1200,
      currentWindowFrame: const Rect.fromLTWH(2000, 100, 1280, 760),
      workArea: secondary,
      chromeWidth: 18,
      chromeHeight: 56,
    );
    expect(fit, isNotNull);
    expect(fit!.frame.left, greaterThanOrEqualTo(secondary.left));
    expect(fit.frame.top, greaterThanOrEqualTo(secondary.top));
    expect(fit.frame.right, lessThanOrEqualTo(secondary.right));
    expect(fit.frame.bottom, lessThanOrEqualTo(secondary.bottom));
  });
}
