#!/bin/bash
# Build Oxpad cho macOS để phát hành ngoài App Store (tải từ oxpad.app):
#   1. bản universal (Apple Silicon + Intel), ký "Developer ID Application" có hardened runtime
#   2. DMG đã ký, có lối tắt Applications để kéo thả
#   3. notarize + staple nếu đã lưu hồ sơ notarytool (bỏ qua nếu chưa có)
#
# Chạy:  scripts/build-mac-release.sh
# Lưu hồ sơ notarize một lần (hỏi mật khẩu riêng cho app, tạo ở account.apple.com):
#   xcrun notarytool store-credentials oxpad-notary --apple-id <email Apple ID> --team-id <TEAM ID>
#
# Biến môi trường (tuỳ chọn):
#   APPLE_SIGNING_IDENTITY  mặc định: chứng chỉ "Developer ID Application" đầu tiên trong keychain
#   NOTARY_PROFILE          tên hồ sơ notarytool, mặc định oxpad-notary
set -euo pipefail
cd "$(dirname "$0")/.."

IDENTITY="${APPLE_SIGNING_IDENTITY:-$(security find-identity -v -p codesigning | sed -n 's/.*"\(Developer ID Application:[^"]*\)".*/\1/p' | head -1)}"
[ -n "$IDENTITY" ] || { echo "Không thấy chứng chỉ Developer ID Application trong keychain." >&2; exit 1; }
PROFILE="${NOTARY_PROFILE:-oxpad-notary}"
NAME=$(node -p "require('./src-tauri/tauri.conf.json').productName")
VERSION=$(node -p "require('./src-tauri/tauri.conf.json').version")

echo "==> Build universal, ký bằng: $IDENTITY"
rustup target add aarch64-apple-darwin x86_64-apple-darwin >/dev/null
APPLE_SIGNING_IDENTITY="$IDENTITY" npx tauri build --target universal-apple-darwin --bundles app

APP="src-tauri/target/universal-apple-darwin/release/bundle/macos/$NAME.app"
OUT="src-tauri/target/release-mac"
DMG="$OUT/${NAME}_${VERSION}_universal.dmg"

echo "==> Kiểm tra chữ ký app"
codesign --verify --strict --deep --verbose=1 "$APP"
SIG=$(codesign -dv "$APP" 2>&1)   # lưu ra biến: grep -q trong ống + pipefail báo lỗi giả
[[ "$SIG" == *"(runtime)"* ]] || { echo "Thiếu hardened runtime: Apple sẽ không notarize." >&2; exit 1; }
echo "kiến trúc: $(lipo -archs "$APP/Contents/MacOS/"*)"

echo "==> Tạo DMG"
# Không dùng bước DMG của Tauri: nó điều khiển Finder bằng AppleScript và hay hết giờ khi thiếu quyền Automation.
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
ditto "$APP" "$STAGE/$NAME.app"
ln -s /Applications "$STAGE/Applications"
mkdir -p "$OUT"
rm -f "$DMG"
hdiutil create -quiet -volname "$NAME" -srcfolder "$STAGE" -fs HFS+ -format UDZO -ov "$DMG"
codesign --sign "$IDENTITY" --timestamp "$DMG"
codesign --verify --verbose=1 "$DMG"

if xcrun notarytool history --keychain-profile "$PROFILE" >/dev/null 2>&1; then
  echo "==> Notarize (vài phút)"
  xcrun notarytool submit "$DMG" --keychain-profile "$PROFILE" --wait
  xcrun stapler staple "$DMG"
  spctl --assess --type open --context context:primary-signature --verbose "$DMG"
else
  echo "==> Bỏ qua notarize: chưa có hồ sơ \"$PROFILE\". Lưu một lần bằng:"
  echo "    xcrun notarytool store-credentials $PROFILE --apple-id <email Apple ID> --team-id <TEAM ID>"
  echo "    rồi chạy lại script này."
fi
echo "==> Xong: $DMG"
