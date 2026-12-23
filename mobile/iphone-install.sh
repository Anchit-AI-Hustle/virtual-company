#!/usr/bin/env bash
# Puts the full app on an iPhone connected to this Mac by cable, with a free Apple ID:
#   bash mobile/iphone-install.sh [TEAM_ID]
# Once before: add your Apple ID in Xcode > Settings > Accounts, and turn on Developer Mode on the
# iPhone (Settings > Privacy & Security). A free Apple ID's signature lasts 7 days; run this again to renew it.
set -euo pipefail
cd "$(dirname "$0")"
command -v xcodebuild >/dev/null || { echo "Install Xcode from the App Store first."; exit 1; }
command -v npm >/dev/null || { echo "Install Node first: brew install node"; exit 1; }
team=${1:-$(security find-certificate -c "Apple Development" -p 2>/dev/null | openssl x509 -noout -subject 2>/dev/null | sed -n 's/.*OU *= *\([A-Z0-9]\{10\}\).*/\1/p' | head -1)}
[ -n "$team" ] || { echo "No Apple ID found for signing. Add it in Xcode > Settings > Accounts, select it, then Manage Certificates > + > Apple Development, and run this again."; exit 1; }
list=$(mktemp); trap 'rm -f "$list"' EXIT
xcrun devicectl list devices --json-output "$list" >/dev/null
read -r device udid < <(python3 - "$list" <<'PY'
import json, sys
for d in json.load(open(sys.argv[1]))["result"]["devices"]:
    if d.get("hardwareProperties", {}).get("platform") == "iOS" and d.get("connectionProperties", {}).get("pairingState") == "paired":
        print(d["identifier"], d["hardwareProperties"]["udid"]); break
PY
) || true
[ -n "${device:-}" ] || { echo "No iPhone found. Connect it by cable, unlock it, tap Trust, and run this again."; exit 1; }
# A free Apple ID cannot use an app name another team has registered, so this one is its own.
app="com.anchittandon.venturehq.$(printf %s "$team" | tr '[:upper:]' '[:lower:]')"
npm ci --silent --no-audit --no-fund
bash native.sh ios
echo "Building. The first time takes a few minutes."
mkdir -p out
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release -destination "platform=iOS,id=$udid" -derivedDataPath ios/build \
  -allowProvisioningUpdates -allowProvisioningDeviceRegistration CODE_SIGN_STYLE=Automatic DEVELOPMENT_TEAM="$team" PRODUCT_BUNDLE_IDENTIFIER="$app" build > out/iphone-build.log 2>&1 \
  || { grep "error:" out/iphone-build.log | sort -u | head; echo "Full log: mobile/out/iphone-build.log"; exit 1; }
xcrun devicectl device install app --device "$device" ios/build/Build/Products/Release-iphoneos/App.app
echo "Installed. The first time, on the iPhone: Settings > General > VPN & Device Management > your Apple ID > Trust."
