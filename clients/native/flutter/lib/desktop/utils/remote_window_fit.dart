import 'dart:math' as math;
import 'dart:ui';

/// Computed target outer frame for a desktop remote session window.
class SmartRemoteWindowFit {
  final Rect frame;
  final double fitRatio;
  final bool exceededWorkArea;

  const SmartRemoteWindowFit({
    required this.frame,
    required this.fitRatio,
    required this.exceededWorkArea,
  });
}

/// Computes an outer window frame matching the remote resolution 1:1 (100%)
/// when it fits inside [workArea], or scaled uniformly down (< 100%) with
/// aspect ratio preserved so the entire remote display fits with no scrollbars.
SmartRemoteWindowFit? computeSmartRemoteWindowFrame({
  required int remoteWidth,
  required int remoteHeight,
  required Rect currentWindowFrame,
  required Rect workArea,
  required double chromeWidth,
  required double chromeHeight,
  double displayScaleToFrame = 1.0,
  double minWindowWidth = 300.0,
  double minWindowHeight = 300.0,
}) {
  if (remoteWidth <= 0 ||
      remoteHeight <= 0 ||
      displayScaleToFrame <= 0 ||
      workArea.width <= 0 ||
      workArea.height <= 0) {
    return null;
  }
  if (chromeWidth < -0.1 || chromeHeight < -0.1) {
    return null;
  }
  final safeChromeW = chromeWidth < 0 ? 0.0 : chromeWidth;
  final safeChromeH = chromeHeight < 0 ? 0.0 : chromeHeight;

  final availW = workArea.width - safeChromeW;
  final availH = workArea.height - safeChromeH;
  if (availW < 100.0 || availH < 100.0) {
    return null;
  }

  final canvas100W = remoteWidth * displayScaleToFrame;
  final canvas100H = remoteHeight * displayScaleToFrame;

  final bool exceededWorkArea = canvas100W > availW || canvas100H > availH;
  final double fitRatio = exceededWorkArea
      ? math.min(availW / canvas100W, availH / canvas100H)
      : 1.0;

  if (!fitRatio.isFinite || fitRatio <= 0) {
    return null;
  }

  final double targetCanvasW =
      exceededWorkArea ? (canvas100W * fitRatio).floorToDouble() : canvas100W;
  final double targetCanvasH =
      exceededWorkArea ? (canvas100H * fitRatio).floorToDouble() : canvas100H;

  final double width =
      (targetCanvasW + safeChromeW).clamp(0.0, workArea.width).toDouble();
  final double height =
      (targetCanvasH + safeChromeH).clamp(0.0, workArea.height).toDouble();

  if (width < minWindowWidth || height < minWindowHeight) {
    return null;
  }

  double left = currentWindowFrame.left + (currentWindowFrame.width - width) / 2;
  double top = currentWindowFrame.top + (currentWindowFrame.height - height) / 2;

  if (left < workArea.left) {
    left = workArea.left;
  }
  if (top < workArea.top) {
    top = workArea.top;
  }
  if (left + width > workArea.right) {
    left = workArea.right - width;
  }
  if (top + height > workArea.bottom) {
    top = workArea.bottom - height;
  }

  return SmartRemoteWindowFit(
    frame: Rect.fromLTWH(left, top, width, height),
    fitRatio: fitRatio,
    exceededWorkArea: exceededWorkArea,
  );
}
