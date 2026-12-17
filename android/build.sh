#!/usr/bin/env bash
# Builds build/pocketmocap.apk: the web app (web/, with web/vendor) packed into a small Java WebView shell.
# No Gradle/Android Studio needed — just the classic command-line tools:
#   apt-get install -y openjdk-17-jdk-headless aapt dalvik-exchange zipalign apksigner android-sdk-platform-23
# Signing: $KEYSTORE (default ~/.android/debug.keystore, created if missing), $KS_PASS, $KS_ALIAS.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/build/android"
APK="$ROOT/build/pocketmocap.apk"
ANDROID_JAR="${ANDROID_JAR:-$(ls /usr/lib/android-sdk/platforms/android-*/android.jar 2>/dev/null | sort -V | tail -1)}"
DX="${DX:-$(command -v dalvik-exchange || command -v dx)}"
KEYSTORE="${KEYSTORE:-$HOME/.android/debug.keystore}"
KS_PASS="${KS_PASS:-android}"
KS_ALIAS="${KS_ALIAS:-androiddebugkey}"

for tool in aapt javac zipalign apksigner; do command -v "$tool" >/dev/null || { echo "missing: $tool"; exit 1; }; done
[ -f "$ANDROID_JAR" ] || { echo "missing android.jar (apt-get install android-sdk-platform-23, or set ANDROID_JAR)"; exit 1; }
[ -n "$DX" ] || { echo "missing dx (apt-get install dalvik-exchange, or set DX)"; exit 1; }

# The web app's third-party files (three.js, MediaPipe runtime and pose models).
[ -f "$ROOT/web/vendor/models/pose_landmarker_full.task" ] || (cd "$ROOT" && npm install && npm run vendor)

rm -rf "$OUT" && mkdir -p "$OUT/assets" "$OUT/classes"
cp -r "$ROOT/web" "$OUT/assets/web"

echo "== compile Java"
javac -source 8 -target 8 -bootclasspath "$ANDROID_JAR" -Xlint:-options -encoding UTF-8 \
  -d "$OUT/classes" $(find "$ROOT/android/src" -name '*.java')
"$DX" --dex --min-sdk-version=24 --output="$OUT/classes.dex" "$OUT/classes"

echo "== package"
# Models and WebAssembly stay uncompressed so they load straight from the APK.
aapt package -f -M "$ROOT/android/AndroidManifest.xml" -S "$ROOT/android/res" -A "$OUT/assets" \
  -I "$ANDROID_JAR" -F "$OUT/unsigned.apk" -0 task -0 wasm -0 png
(cd "$OUT" && aapt add unsigned.apk classes.dex >/dev/null)
zipalign -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"

echo "== sign"
if [ ! -f "$KEYSTORE" ]; then
  mkdir -p "$(dirname "$KEYSTORE")"
  keytool -genkeypair -keystore "$KEYSTORE" -storepass "$KS_PASS" -keypass "$KS_PASS" -alias "$KS_ALIAS" \
    -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US" >/dev/null
fi
mkdir -p "$(dirname "$APK")"
apksigner sign --ks "$KEYSTORE" --ks-pass "pass:$KS_PASS" --ks-key-alias "$KS_ALIAS" --out "$APK" "$OUT/aligned.apk"
apksigner verify "$APK"
echo "built $APK ($(du -h "$APK" | cut -f1))"
