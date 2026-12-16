#!/bin/bash
# Kontrola šifrování přenosu Swift <-> Node (macOS + Xcode).
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
swiftc -swift-version 5 modules/dochazka-native/ios/TransferCrypto.swift scripts/transfer-check/main.swift -o "$OUT/transfer-check"
npx tsc -p scripts/tsconfig.invoice-db.json
node node_modules/.cache/dochazka-invoice-db/scripts/transfer-check/check.js "$OUT/transfer-check" "$OUT"
