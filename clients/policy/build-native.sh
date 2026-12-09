#!/usr/bin/env bash
# Source release candidate build. Requires the pinned native bridge and platform SDKs.
set -euo pipefail
platform=${1:-}
edition=${2:-Lite}
mode=${3:-Development}
case "$platform" in linux|android) ;; *) echo 'Usage: build-native.sh linux|android Lite|Technician Development|Production' >&2; exit 2;; esac
case "$edition" in Lite|Technician) ;; *) echo 'Invalid edition' >&2; exit 2;; esac
case "$mode" in Development|Production) ;; *) echo 'Invalid mode' >&2; exit 2;; esac
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
client="$repo/clients/native"
output="$repo/dist/native/${edition,,}/$platform"
mkdir -p "$output"
python3 "$repo/clients/policy/prepare.py" --edition "$edition" --record "$output/deployment.json"
export BIRDESK_EDITION=${edition,,}
privacy_url=https://bisped.net
if [[ -n "${BIRDESK_API_URL:-}" ]]; then privacy_url="${BIRDESK_API_URL%/}/privacy"; fi
features=flutter,hwcodec
if [[ "$edition" == Lite ]]; then features+=,birdesk-lite; fi
if [[ ! -f "$client/src/bridge_generated.rs" || ! -f "$client/flutter/lib/generated_bridge.dart" ]]; then
  echo 'Generate the pinned bridge using .github/workflows/native-windows.yml bridge job first.' >&2
  exit 1
fi
cd "$client"
cp res/icon.png flutter/assets/icon.png
if [[ "$platform" == linux ]]; then
  pkg-config --exists gtk+-3.0 webkit2gtk-4.1 libsoup-3.0
  cargo build --locked --release --lib --features "$features"
  (cd flutter && flutter pub get && flutter build linux --release "--dart-define=BIRDESK_PRIVACY_URL=$privacy_url")
  bundle="$client/flutter/build/linux/x64/release/bundle"
  test -x "$bundle/birdesk"
  mkdir -p "$bundle/share/applications" "$bundle/share/icons/hicolor/256x256/apps"
  cp res/birdesk.desktop "$bundle/share/applications/birdesk.desktop"
  cp res/icon.png "$bundle/share/icons/hicolor/256x256/apps/birdesk.png"
  artifact="$output/birdesk-$edition-linux-x64-release-candidate.tar.gz"
  tar -C "$bundle" -czf "$artifact" .
else
  : "${ANDROID_NDK_HOME:?Set ANDROID_NDK_HOME to the pinned r28c SDK}"
  : "${VCPKG_ROOT:?Set VCPKG_ROOT to the prepared native dependencies}"
  if [[ "$mode" == Production && ! -f flutter/android/key.properties ]]; then
    echo 'Production Android requires a Bisped keystore in flutter/android/key.properties; no debug key fallback.' >&2
    exit 1
  fi
  bash flutter/build_android_deps.sh arm64-v8a
  cargo ndk --platform 24 --target aarch64-linux-android build --locked --release --lib --features "$features"
  jni=flutter/android/app/src/main/jniLibs/arm64-v8a
  mkdir -p "$jni"
  cp target/aarch64-linux-android/release/liblibrustdesk.so "$jni/librustdesk.so"
  cp "$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/sysroot/usr/lib/aarch64-linux-android/libc++_shared.so" "$jni/"
  flutter_mode=debug
  suffix=DEBUG-SIGNED-DEVELOPMENT
  if [[ "$mode" == Production ]]; then flutter_mode=release; suffix=release-candidate; fi
  (cd flutter && flutter pub get && dart run flutter_launcher_icons && flutter build apk "--$flutter_mode" --target-platform android-arm64 --split-per-abi "--dart-define=BIRDESK_PRIVACY_URL=$privacy_url")
  artifact="$output/birdesk-$edition-android-arm64-$suffix.apk"
  cp "flutter/build/app/outputs/flutter-apk/app-arm64-v8a-$flutter_mode.apk" "$artifact"
fi
python3 - "$artifact" "$edition" "$platform" "$mode" <<'PY'
import hashlib,json,sys
from pathlib import Path
artifact=Path(sys.argv[1])
metadata={'file':artifact.name,'edition':sys.argv[2].lower(),'platform':sys.argv[3],'mode':sys.argv[4],
          'sha256':hashlib.sha256(artifact.read_bytes()).hexdigest(),'os_acceptance':'pending','production_released':False}
artifact.with_suffix(artifact.suffix+'.json').write_text(json.dumps(metadata,indent=2)+'\n')
print('Built release candidate; native platform acceptance remains required:',artifact.name)
PY
