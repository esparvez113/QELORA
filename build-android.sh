#!/bin/bash
set -euo pipefail

PROJECT_DIR="/Users/parvez/.gemini/antigravity/scratch/SpotifyYTMusic"
ANDROID_DIR="${PROJECT_DIR}/android"
BUILD_DIR="${ANDROID_DIR}/build"
SDK_DIR="${ANDROID_HOME:-/Users/parvez/Library/Android/sdk}"
BUILD_TOOLS="${SDK_DIR}/build-tools/36.0.0"
if [ ! -d "${BUILD_TOOLS}" ]; then
  BUILD_TOOLS="${SDK_DIR}/build-tools/34.0.0"
fi
PLATFORM_JAR="${SDK_DIR}/platforms/android-35/android.jar"
KEYSTORE="${ANDROID_DIR}/qelora-release.keystore"
OUT_APK="${PROJECT_DIR}/QELORA-Android.apk"

if [ ! -f "${PLATFORM_JAR}" ]; then
  PLATFORM_JAR="${SDK_DIR}/platforms/android-34/android.jar"
fi

echo "📱 Building 100% pure native zero-WebView QELORA-Android.apk (API 26–35, universal ABI)..."

# 1. Clean build directory & bundle minimal remote companion asset (app itself is 100% pure native Android!)
rm -rf "${BUILD_DIR}" "${PROJECT_DIR}/Spotytube-Android.apk"
mkdir -p "${BUILD_DIR}/gen" "${BUILD_DIR}/classes" "${BUILD_DIR}/dex" "${BUILD_DIR}/res_compiled"

rm -rf "${ANDROID_DIR}/assets/ui"
mkdir -p "${ANDROID_DIR}/assets/ui/assets/figma"
cp "${PROJECT_DIR}/src/ui/remote.html" "${ANDROID_DIR}/assets/ui/remote.html"
if [ -f "${PROJECT_DIR}/src/ui/assets/figma/art-blue-hour.png" ]; then
  cp "${PROJECT_DIR}/src/ui/assets/figma/art-blue-hour.png" "${ANDROID_DIR}/assets/ui/assets/figma/art-blue-hour.png"
fi

# 2. Compile Android resources with aapt2
echo "📦 Compiling Android resources & adaptive Light/Dark + theme-color icons..."
"${BUILD_TOOLS}/aapt2" compile --dir "${ANDROID_DIR}/res" -o "${BUILD_DIR}/res_compiled/resources.zip"

# 3. Link resources + manifest + assets -> base APK + R.java
echo "🔗 Linking resources for 100% pure native QELORA Android app..."
"${BUILD_TOOLS}/aapt2" link \
  -I "${PLATFORM_JAR}" \
  --manifest "${ANDROID_DIR}/AndroidManifest.xml" \
  -A "${ANDROID_DIR}/assets" \
  --java "${BUILD_DIR}/gen" \
  --min-sdk-version 26 \
  --target-sdk-version 35 \
  --auto-add-overlay \
  -o "${BUILD_DIR}/unaligned.apk" \
  "${BUILD_DIR}/res_compiled/resources.zip"

# 4. Compile ALL pure native Java sources with Google Media3 ExoPlayer + HLS libraries (Java 11 target)
echo "☕ Compiling 100% native QELORA Java sources with Google Media3 ExoPlayer + HLS..."
LIBS_DIR="${ANDROID_DIR}/libs"
LIBS_CP=""
LIB_JARS=()
if [ -d "${LIBS_DIR}" ]; then
  for jar in "${LIBS_DIR}"/*.jar; do
    if [ -f "$jar" ]; then
      LIBS_CP="${LIBS_CP}:${jar}"
      LIB_JARS+=("$jar")
    fi
  done
fi

javac --release 11 \
  -classpath "${PLATFORM_JAR}${LIBS_CP}" \
  -d "${BUILD_DIR}/classes" \
  "${BUILD_DIR}/gen/com/qelora/android/R.java" \
  "${ANDROID_DIR}/src/com/qelora/android/LocalMusicServer.java" \
  "${ANDROID_DIR}/src/com/qelora/android/MusicService.java" \
  "${ANDROID_DIR}/src/com/qelora/android/AmbientAudioEngine.java" \
  "${ANDROID_DIR}/src/com/qelora/android/NativeQrHelper.java" \
  "${ANDROID_DIR}/src/com/qelora/android/NativeQrScannerDialog.java" \
  "${ANDROID_DIR}/src/com/qelora/android/SfIcons.java" \
  "${ANDROID_DIR}/src/com/qelora/android/NativeMediaController.java" \
  "${ANDROID_DIR}/src/com/qelora/android/MainActivity.java"

# 5. Convert app .class files + Media3 ExoPlayer/HLS JARs -> Dalvik/ART classes*.dex via d8 (native API 26+ multidex)
echo "⚡ Generating classes*.dex with Google Media3 ExoPlayer + HLS (min-api 26)..."
CLASS_FILES=()
while IFS= read -r cf; do
  CLASS_FILES+=("$cf")
done < <(find "${BUILD_DIR}/classes" -name "*.class")

"${BUILD_TOOLS}/d8" \
  --release \
  --min-api 26 \
  --lib "${PLATFORM_JAR}" \
  --output "${BUILD_DIR}/dex" \
  "${CLASS_FILES[@]}" \
  "${LIB_JARS[@]}"

# 6. Inject all classes*.dex files uncompressed (-0) into APK archive for fast ART mmap on Android 11–15
for dex in "${BUILD_DIR}/dex"/classes*.dex; do
  cp "$dex" "${BUILD_DIR}/$(basename "$dex")"
done
(cd "${BUILD_DIR}" && zip -q -0 -u unaligned.apk classes*.dex)

# 7. Align APK cleanly on 4-byte boundaries (required for Android 11+ / HyperOS)
echo "📐 Aligning APK..."
"${BUILD_TOOLS}/zipalign" -f -p 4 "${BUILD_DIR}/unaligned.apk" "${BUILD_DIR}/aligned.apk"

# 8. Generate persistent signing keystore if needed & sign with v1 + v2 + v3 schemes
if [ ! -f "${KEYSTORE}" ]; then
  echo "🔐 Creating QELORA Android signing keystore..."
  keytool -genkeypair -v \
    -keystore "${KEYSTORE}" \
    -storetype PKCS12 \
    -alias qelora \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -storepass qelora2026 \
    -keypass qelora2026 \
    -dname "CN=QELORA, OU=Mobile, O=QELORA, L=Local, S=NA, C=US" >/dev/null 2>&1
fi

echo "✍️ Signing APK (v1 + v2 + v3 signatures for universal Android 8–16 compatibility)..."
"${BUILD_TOOLS}/apksigner" sign \
  --ks "${KEYSTORE}" \
  --ks-key-alias qelora \
  --ks-pass pass:qelora2026 \
  --key-pass pass:qelora2026 \
  --v1-signing-enabled true \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --out "${OUT_APK}" \
  "${BUILD_DIR}/aligned.apk"

echo "🔍 Verifying APK signature & badging..."
"${BUILD_TOOLS}/apksigner" verify --verbose "${OUT_APK}" | head -n 12
ls -lh "${OUT_APK}"
echo "✅ Successfully built standalone ${OUT_APK}!"
