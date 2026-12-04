#!/bin/bash
# Builds "Study Tracker.app" (native window + Touch ID), installs it in /Applications and turns on the local lock:
# a fresh random token goes into the Keychain (readable by the app only) and its SHA-256 into
# data/secrets/app-token.sha256, so the tracker on 127.0.0.1 only opens through the app.
# Re-running it rebuilds the app and rotates the token. Undo with: scripts/uninstall-app.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/macos"
BUILD="$SRC/build"
NAME="Study Tracker"
BUNDLE_ID="com.example.study-tracker.app"
SERVICE="com.example.study-tracker"
ACCOUNT="app-token"

PORT=$(/usr/bin/python3 -c 'import json,sys;print(json.load(open(sys.argv[1])).get("port",4319))' "$ROOT/config.json" 2>/dev/null || echo 4319)
if [ -w /Applications ]; then DEST_DIR=/Applications; else DEST_DIR="$HOME/Applications"; mkdir -p "$DEST_DIR"; fi
DEST="$DEST_DIR/$NAME.app"

echo "→ Compilation"
rm -rf "$BUILD"; mkdir -p "$BUILD"
# Command Line Tools 16.x ship SwiftBridging twice (module.modulemap + bridging.modulemap), which breaks every
# AppKit build. A VFS overlay hides the duplicate for this compilation only; nothing on the system is changed.
SWIFT_FLAGS=(-O -swift-version 5)
CLT_SWIFT="$(dirname "$(dirname "$(xcrun --find swiftc)")")/include/swift"
if [ -f "$CLT_SWIFT/module.modulemap" ] && [ -f "$CLT_SWIFT/bridging.modulemap" ]; then
  : > "$BUILD/empty.modulemap"
  cat > "$BUILD/vfs.yaml" <<YAML
{ "version": 0, "case-sensitive": "false", "roots": [ { "name": "$CLT_SWIFT", "type": "directory",
  "contents": [ { "name": "module.modulemap", "type": "file", "external-contents": "$BUILD/empty.modulemap" } ] } ] }
YAML
  SWIFT_FLAGS+=(-vfsoverlay "$BUILD/vfs.yaml" -Xcc -ivfsoverlay -Xcc "$BUILD/vfs.yaml")
fi
APP="$BUILD/$NAME.app"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
xcrun swiftc "${SWIFT_FLAGS[@]}" -target "$(uname -m)-apple-macos13.0" \
  -framework AppKit -framework WebKit -framework LocalAuthentication -framework Security \
  "$SRC/main.swift" -o "$APP/Contents/MacOS/StudyTracker"

echo "→ Icône"
xcrun swiftc "${SWIFT_FLAGS[@]}" "$SRC/make-icon.swift" -o "$BUILD/make-icon"
"$BUILD/make-icon" "$BUILD/icon_1024.png"
ICONSET="$BUILD/AppIcon.iconset"; mkdir -p "$ICONSET"
for s in 16 32 128 256 512; do
  sips -z $s $s "$BUILD/icon_1024.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
  d=$((s * 2)); sips -z $d $d "$BUILD/icon_1024.png" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>$NAME</string>
  <key>CFBundleDisplayName</key><string>$NAME</string>
  <key>CFBundleIdentifier</key><string>$BUNDLE_ID</string>
  <key>CFBundleExecutable</key><string>StudyTracker</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>$(date +%Y%m%d%H%M)</string>
  <key>CFBundleDevelopmentRegion</key><string>fr</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.education</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSSupportsAutomaticGraphicsSwitching</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>NSHumanReadableCopyright</key><string>Study Tracker — usage personnel</string>
  <key>StudyTrackerURL</key><string>http://127.0.0.1:$PORT</string>
</dict></plist>
PLIST
xattr -cr "$APP"
codesign --force --sign - --identifier "$BUNDLE_ID" "$APP" >/dev/null

echo "→ Installation dans $DEST_DIR"
osascript -e "tell application id \"$BUNDLE_ID\" to quit" >/dev/null 2>&1 || true
sleep 0.5
rm -rf "$DEST"
ditto "$APP" "$DEST"

echo "→ Jeton (Trousseau + empreinte côté serveur)"
TOKEN="$(openssl rand -base64 48 | tr '+/' '-_' | tr -d '=\n')"
security delete-generic-password -s "$SERVICE" -a "$ACCOUNT" >/dev/null 2>&1 || true
security add-generic-password -s "$SERVICE" -a "$ACCOUNT" -l "Study Tracker (jeton de l’app)" \
  -D "jeton local" -T "$DEST" -w "$TOKEN"
mkdir -p "$ROOT/data/secrets"
umask 077
printf %s "$TOKEN" | shasum -a 256 | cut -d' ' -f1 > "$ROOT/data/secrets/app-token.sha256"
chmod 600 "$ROOT/data/secrets/app-token.sha256"
unset TOKEN

echo "✓ $DEST installée. Le tracker local ne s’ouvre plus que par l’app (Touch ID)."
