#!/bin/bash
set -e

PROJECT_DIR="/Users/parvez/.gemini/antigravity/scratch/SpotifyYTMusic"
APP_NAME="QELORA.app"
APP_DIR="${PROJECT_DIR}/${APP_NAME}"
LEGACY_APP="${PROJECT_DIR}/Spotytube.app"
VENDOR_BIN="${PROJECT_DIR}/vendor/bin"

echo "🔨 Building self-contained ${APP_NAME} for macOS (Apple Silicon)..."

# 1. Clean previous builds
rm -rf "${APP_DIR}" "${LEGACY_APP}"
mkdir -p "${APP_DIR}/Contents/MacOS"
mkdir -p "${APP_DIR}/Contents/Resources/bin"
mkdir -p "${APP_DIR}/Contents/Resources/server"
mkdir -p "${APP_DIR}/Contents/Resources/ui/css"
mkdir -p "${APP_DIR}/Contents/Resources/ui/js"
mkdir -p "${APP_DIR}/Contents/Resources/ui/assets"

# 2. Bundle self-contained standalone runtimes (Node.js, yt-dlp, ffmpeg)
for bin_name in node yt-dlp ffmpeg; do
    if [ ! -x "${VENDOR_BIN}/${bin_name}" ]; then
        echo "❌ Missing self-contained binary: ${VENDOR_BIN}/${bin_name}"
        exit 1
    fi
    cp "${VENDOR_BIN}/${bin_name}" "${APP_DIR}/Contents/Resources/bin/${bin_name}"
    chmod +x "${APP_DIR}/Contents/Resources/bin/${bin_name}"
done

# 3. Copy Server, UI, and Adaptive Apple Music Icons (Light + Dark)
cp "${PROJECT_DIR}/src/server/server.js" "${APP_DIR}/Contents/Resources/server/"
cp -R "${PROJECT_DIR}/src/ui/" "${APP_DIR}/Contents/Resources/ui/"

for icon_file in AppIcon.icns AppIconLight.icns AppIconDark.icns AppIconLight.png AppIconDark.png; do
    if [ -f "${PROJECT_DIR}/src/ui/assets/${icon_file}" ]; then
        cp "${PROJECT_DIR}/src/ui/assets/${icon_file}" "${APP_DIR}/Contents/Resources/${icon_file}"
    fi
done

# 4. Create Info.plist
cat << 'EOF' > "${APP_DIR}/Contents/Info.plist"
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleExecutable</key>
    <string>QELORA</string>
    <key>CFBundleIconFile</key>
    <string>AppIcon</string>
    <key>CFBundleIdentifier</key>
    <string>com.qelora.mac</string>
    <key>CFBundleName</key>
    <string>QELORA</string>
    <key>CFBundleDisplayName</key>
    <string>QELORA</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleShortVersionString</key>
    <string>2.7.3</string>
    <key>CFBundleVersion</key>
    <string>10</string>
    <key>LSMinimumSystemVersion</key>
    <string>14.2</string>
    <key>NSHighResolutionCapable</key>
    <true/>
    <key>NSRequiresAquaSystemAppearance</key>
    <false/>
    <key>NSAudioCaptureUsageDescription</key>
    <string>QELORA Beat Glow listens to your Mac's audio output to animate real-time edge lighting in sync with every beat.</string>
    <key>NSBluetoothAlwaysUsageDescription</key>
    <string>QELORA uses Bluetooth to let your phone discover and remotely control playback.</string>
    <key>NSLocalNetworkUsageDescription</key>
    <string>QELORA uses your local network to pair with your phone for remote playback control.</string>
    <key>NSAppTransportSecurity</key>
    <dict>
        <key>NSAllowsArbitraryLoads</key>
        <true/>
        <key>NSAllowsLocalNetworking</key>
        <true/>
    </dict>
</dict>
</plist>
EOF

# 5. Compile Native Swift Cocoa + WebKit + CoreAudio + CoreBluetooth + Metal + SwiftUI (Beat Glow + Playful Lyrics)
echo "🚀 Compiling native QELORA Swift launcher (Beat Glow + 3-Pass Metal Playful Lyrics)..."
swiftc -O -target arm64-apple-macos14.2 \
    -framework Cocoa -framework WebKit -framework CoreAudio -framework CoreBluetooth \
    -framework Metal -framework MetalKit -framework QuartzCore -framework SwiftUI -framework CoreImage -framework IOKit \
    "${PROJECT_DIR}/src/macos/BeatGlow/BeatListener.swift" \
    "${PROJECT_DIR}/src/macos/BeatGlow/GlowRimMetal.swift" \
    "${PROJECT_DIR}/src/macos/BeatGlow/EdgeGlow.swift" \
    "${PROJECT_DIR}/src/macos/BeatGlow/BeatGlowController.swift" \
    "${PROJECT_DIR}/src/macos/BeatGlow/GlowLightControls.swift" \
    "${PROJECT_DIR}/src/macos/Lyrics/LyricsModels.swift" \
    "${PROJECT_DIR}/src/macos/Lyrics/LyricsMetal.swift" \
    "${PROJECT_DIR}/src/macos/Lyrics/LyricsScene.swift" \
    "${PROJECT_DIR}/src/macos/Lyrics/LyricsPage.swift" \
    "${PROJECT_DIR}/src/macos/AppDelegate.swift" \
    -o "${APP_DIR}/Contents/MacOS/QELORA"

chmod +x "${APP_DIR}/Contents/MacOS/QELORA"

# 6. Strip quarantine & ad-hoc sign entire self-contained bundle
xattr -cr "${APP_DIR}" 2>/dev/null || true
codesign --force --deep --sign - "${APP_DIR}" 2>/dev/null || true
touch "${APP_DIR}" "${APP_DIR}/Contents/Info.plist"

echo "✅ Successfully built self-contained ${APP_DIR}!"
du -sh "${APP_DIR}"
