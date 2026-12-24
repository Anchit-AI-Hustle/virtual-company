#!/usr/bin/env bash
set -euo pipefail

APP_NAME="${APP_NAME:-VentureHQ}"
IOS_DIR="$(cd "$(dirname "$0")/ios" && pwd)"

echo "Checking Xcode command line tools..."
if ! command -v xcodebuild >/dev/null 2>&1; then
  echo "Error: Xcode is not installed or xcode-select is not configured."
  exit 1
fi

echo "Checking for connected iPhone..."
DEVICE_ID=$(xcrun xctrace list devices 2>/dev/null | grep -E "iPhone" | grep -v "Simulator" | head -n 1 | grep -oE "[A-F0-9-]{25,}" || true)

if [ -z "$DEVICE_ID" ]; then
  echo "Error: No connected iPhone detected. Connect via USB, unlock it, and tap 'Trust'."
  exit 1
fi

echo "Found device: $DEVICE_ID"
echo "Opening Xcode project so you can select your Apple ID Signing Team:"
echo "  1. Select the '$APP_NAME' target."
echo "  2. Signing & Capabilities -> Team -> choose your Apple ID / Developer Team."
echo "  3. Press Run (Cmd + R) targeting your iPhone."

open "$IOS_DIR/$APP_NAME.xcodeproj"
