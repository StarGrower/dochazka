#!/bin/bash
# Kontrola PDF v iOS simulátoru (macOS + Xcode): vzorová HTML -> PDF kódem
# expo-print -> změření. Spouští .github/workflows/pdf-check.yml.
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT="$PWD/pdf-check-out"
APP="$OUT/PdfCheck.app"
ID=cz.dochazka.pdfcheck
rm -rf "$OUT" && mkdir -p "$APP"
npx tsc -p scripts/tsconfig.invoice-db.json
PDF_CHECK_DIR="$APP" TEST_DB_DIR="$OUT/db" TZ=Europe/Prague node scripts/run-invoice-db-test.js pdf-check/generate

SRC=node_modules/expo-print/ios
xcrun --sdk iphonesimulator swiftc -swift-version 5 -target "$(uname -m)-apple-ios17.0-simulator" \
  scripts/pdf-check/main.swift "$SRC/ExpoWKPDFRenderer.swift" "$SRC/ExpoWKViewPrintPDFRenderer.swift" -o "$APP/PdfCheck"
cat > "$APP/Info.plist" <<P
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>$ID</string><key>CFBundleExecutable</key><string>PdfCheck</string><key>CFBundleName</key><string>PdfCheck</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>1.0</string><key>CFBundleVersion</key><string>1</string><key>MinimumOSVersion</key><string>17.0</string><key>UILaunchScreen</key><dict/></dict></plist>
P
codesign -s - --force "$APP"

DEVICE="$(xcrun simctl list devices available | grep -m1 -E '^ +iPhone' | grep -oE '[0-9A-F-]{36}')"
xcrun simctl boot "$DEVICE" || true
xcrun simctl bootstatus "$DEVICE" -b
xcrun simctl install "$DEVICE" "$APP"
xcrun simctl launch "$DEVICE" "$ID"
DOCS="$(xcrun simctl get_app_container "$DEVICE" "$ID" data)/Documents"
for _ in $(seq 120); do [ -f "$DOCS/HOTOVO" ] && break; sleep 1; done
mkdir -p "$OUT/pdf" && cp "$DOCS"/*.pdf "$OUT/pdf/"
python3 scripts/pdf-check/measure.py "$OUT/pdf"
