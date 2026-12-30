#!/usr/bin/env bash
# Builds android/build/seoul-dashboard.apk. No Android Studio needed; on Ubuntu/Debian:
#   sudo apt install aapt apksigner zipalign dalvik-exchange default-jdk-headless curl
#   npm install && android/build.sh
set -euo pipefail
cd "$(dirname "$0")"

VERSION_CODE=${VERSION_CODE:-1}
VERSION_NAME=${VERSION_NAME:-1.0.0}
FW_VERSION=14-robolectric-10818077 # the Android 14 framework, as published on Maven Central
FW_SHA1=94b1490a891e9be559aa35c87cd8a0c163f32d83
CACHE=${XDG_CACHE_HOME:-$HOME/.cache}/seoul-dashboard
FW=${ANDROID_JAR:-$CACHE/android-all-$FW_VERSION.jar}
KEYSTORE=${KEYSTORE:-$PWD/release.jks} # keep this file: updates must be signed with the same key
export KS_PASS=${KS_PASS:-seoul-dashboard}

if [ ! -f "$FW" ]; then
  mkdir -p "$CACHE"
  curl -fL -o "$FW.part" "https://repo1.maven.org/maven2/org/robolectric/android-all/$FW_VERSION/android-all-$FW_VERSION.jar"
  echo "$FW_SHA1  $FW.part" | sha1sum -c -
  mv "$FW.part" "$FW"
fi

rm -rf build && mkdir -p build/{gen,classes,res/drawable-nodpi}
npx --yes -p esbuild@0.25.12 -c 'NODE_PATH=$(dirname "$(dirname "$(command -v esbuild)")") node bundle.js build/assets/www'
cp -r res/. build/res/
cp ../assets/icon.png build/res/drawable-nodpi/icon.png

aapt package -f -m -J build/gen -M AndroidManifest.xml -S build/res -A build/assets -I "$FW" \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" -0 woff2 -F build/unaligned.apk
javac -nowarn -Xlint:-options -source 8 -target 8 -encoding UTF-8 -classpath "$FW" -d build/classes \
  $(find java build/gen -name '*.java')
dalvik-exchange --dex --min-sdk-version=26 --output=build/classes.dex build/classes
(cd build && aapt add unaligned.apk classes.dex >/dev/null)
zipalign -f 4 build/unaligned.apk build/aligned.apk

[ -f "$KEYSTORE" ] || keytool -genkeypair -keystore "$KEYSTORE" -storepass "$KS_PASS" -keypass "$KS_PASS" -alias dashboard \
  -keyalg RSA -keysize 3072 -validity 10950 -dname 'CN=Seoul Dashboard'
apksigner sign --ks "$KEYSTORE" --ks-pass env:KS_PASS --min-sdk-version 33 --out build/seoul-dashboard.apk build/aligned.apk
apksigner verify --min-sdk-version 33 build/seoul-dashboard.apk
ls -l build/seoul-dashboard.apk
