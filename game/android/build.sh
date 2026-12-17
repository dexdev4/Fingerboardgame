#!/usr/bin/env bash
# Builds build/unlit-fallows.apk: the game (game/web, with game/web/vendor) packed into a small
# Java WebView shell. Same classic command-line tools as the PocketMocap build:
#   apt-get install -y openjdk-17-jdk-headless aapt dalvik-exchange zipalign apksigner android-sdk-platform-23
# Signing: $KEYSTORE (default ~/.android/debug.keystore, created if missing), $KS_PASS, $KS_ALIAS.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SRC="$ROOT/game/android"
OUT="$ROOT/build/game-android"
APK="$ROOT/build/unlit-fallows.apk"
ANDROID_JAR="${ANDROID_JAR:-$(ls /usr/lib/android-sdk/platforms/android-*/android.jar 2>/dev/null | sort -V | tail -1)}"
DX="${DX:-$(command -v dalvik-exchange || command -v dx)}"
KEYSTORE="${KEYSTORE:-$HOME/.android/debug.keystore}"
KS_PASS="${KS_PASS:-android}"
KS_ALIAS="${KS_ALIAS:-androiddebugkey}"

for tool in aapt javac zipalign apksigner; do command -v "$tool" >/dev/null || { echo "missing: $tool"; exit 1; }; done
[ -f "$ANDROID_JAR" ] || { echo "missing android.jar (apt-get install android-sdk-platform-23, or set ANDROID_JAR)"; exit 1; }
[ -n "$DX" ] || { echo "missing dx (apt-get install dalvik-exchange, or set DX)"; exit 1; }

[ -f "$ROOT/game/web/vendor/three/three.module.js" ] || (cd "$ROOT" && npm install && node game/tools/vendor.mjs)

rm -rf "$OUT" && mkdir -p "$OUT/assets" "$OUT/classes"
cp -r "$ROOT/game/web" "$OUT/assets/web"
# Development-only files stay out of the app.
rm -rf "$OUT/assets/web/assets/characters/draft" "$OUT/assets/web/preview.html" "$OUT/assets/web/js/preview.js" \
       "$OUT/assets/web/stage-test.html" "$OUT/assets/web/anim-test.html" "$OUT/assets/web/js/dev"
# The test puppet stands in for any cast member or enemy whose model is not baked yet
# (makeFigure's fallback), so it only leaves the app once every CAST and ENEMIES key has its own .glb.
missing=0
for key in $(cat "$ROOT/game/web/js/chars/cast.js" "$ROOT/game/web/js/chars/enemies.js" 2>/dev/null | grep -oE 'key: "[a-z0-9_-]+"' | cut -d'"' -f2); do
  [ -f "$ROOT/game/web/assets/characters/$key.glb" ] || { echo "note: no $key.glb yet, the test puppet stands in"; missing=1; }
done
[ "$missing" = 1 ] || rm -f "$OUT/assets/web/assets/characters/dummy.glb"

echo "== compile Java"
javac -source 8 -target 8 -bootclasspath "$ANDROID_JAR" -Xlint:-options -encoding UTF-8 \
  -d "$OUT/classes" $(find "$SRC/src" -name '*.java')
"$DX" --dex --min-sdk-version=24 --output="$OUT/classes.dex" "$OUT/classes"

echo "== package"
aapt package -f -M "$SRC/AndroidManifest.xml" -S "$SRC/res" -A "$OUT/assets" \
  -I "$ANDROID_JAR" -F "$OUT/unsigned.apk" -0 glb -0 png -0 webp -0 ogg -0 mp3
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
