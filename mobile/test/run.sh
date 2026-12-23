#!/usr/bin/env bash
# Drives the real apps on an emulator or simulator that is already running.
# run.sh android <shipped apk> <test apk> | run.sh ios <simulator id> <shipped .app> <test .app>
# Pictures go to $OUT. WORK is the folder used by server.sh, with HQ already running.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
app=com.anchittandon.venturehq
platform=$1; shift
mkdir -p "$OUT"
flow() { maestro ${device:+--device "$device"} test --test-output-dir="$OUT" "$here/$1.yaml"; }
if [ "$platform" = android ]; then
  # A newly started emulator often freezes its own home screen and says "Pixel Launcher isn't responding"
  # on top of our app. Let it settle and clear that first. A crash of our app still fails the flow.
  adb shell settings put global hide_error_dialogs 1
  sleep 20
  for _ in $(seq 10); do
    adb shell dumpsys window | grep -q "Application Not Responding" || break
    adb shell am force-stop com.google.android.apps.nexuslauncher; sleep 5
  done
  adb install -r "$1"; flow live; adb uninstall $app
  adb install -r "$2"; adb reverse tcp:8787 tcp:8787
else
  device=$1
  xcrun simctl install "$device" "$2"; flow live; xcrun simctl uninstall "$device" $app
  xcrun simctl keychain "$device" add-root-cert "$WORK/ca.pem"
  xcrun simctl install "$device" "$3"
fi
node --no-warnings "$here/computer.mjs" "$WORK" & computer=$!; trap "kill $computer 2>/dev/null || true" EXIT
flow owner
wait $computer
if [ "$platform" = android ]; then
  adb shell 'cat /sdcard/Download/hq-backup-*.json' > "$WORK/backup.json"
  python3 -c "import json,sys; d=json.load(open(sys.argv[1])); assert d; print('Downloaded copy opens:', len(d), 'parts')" "$WORK/backup.json"
fi
pkill -f 'wrangler.* dev --port 8787' || true; pkill -f workerd || true; sleep 3
flow offline
bash "$here/server.sh" "$WORK"
if [ "$platform" = android ]; then adb reverse tcp:8787 tcp:8787; fi
flow back-online
