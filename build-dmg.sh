#!/bin/bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_NAME="QELORA.app"
APP_DIR="${PROJECT_DIR}/${APP_NAME}"

if [ "${1:-}" = "--rebuild" ] || [ ! -d "${APP_DIR}" ]; then
    "${PROJECT_DIR}/build-app.sh"
fi

VERSION=$(/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "${APP_DIR}/Contents/Info.plist" 2>/dev/null || echo "2.7.3")
DMG_NAME="QELORA-${VERSION}.dmg"
DMG_PATH="${PROJECT_DIR}/${DMG_NAME}"

STAGE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/qelora-dmg.XXXXXX")"
cleanup() {
    rm -rf "${STAGE_DIR}"
}
trap cleanup EXIT

echo "📦 Staging ${APP_NAME} (${VERSION}) for DMG packaging..."
ditto "${APP_DIR}" "${STAGE_DIR}/${APP_NAME}"
ln -s /Applications "${STAGE_DIR}/Applications"

# Strip any extended attributes / quarantine before imaging
xattr -cr "${STAGE_DIR}/${APP_NAME}" 2>/dev/null || true

rm -f "${DMG_PATH}"
echo "💿 Creating compressed ${DMG_NAME}..."
hdiutil create \
    -volname "QELORA ${VERSION}" \
    -srcfolder "${STAGE_DIR}" \
    -ov \
    -format UDZO \
    -imagekey zlib-level=9 \
    "${DMG_PATH}"

echo "🔍 Verifying ${DMG_NAME}..."
hdiutil verify "${DMG_PATH}"

echo "✅ Built ${DMG_PATH}"
ls -lh "${DMG_PATH}"
