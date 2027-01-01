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
# The download itself. On an iPhone the share sheet belongs to iOS, so the test tool cannot see into it:
# check the file the app offers there, and keep a picture of the sheet.
saved=
for _ in $(seq 60); do
  if [ "$platform" = android ]; then
    adb shell 'cat /sdcard/Download/hq-backup-*.json' > "$WORK/backup.json" 2>/dev/null || true
  else
    find "$(xcrun simctl get_app_container "$device" $app data)/tmp" -name 'hq-backup-*.json' -exec cp {} "$WORK/backup.json" \;
  fi
  if python3 -c "import json,sys; d=json.load(open(sys.argv[1])); assert d; print('Downloaded copy opens:', len(d), 'parts')" "$WORK/backup.json" 2>/dev/null; then saved=1; break; fi
  sleep 5
done
sleep 10
if [ "$platform" = android ]; then adb exec-out screencap -p > "$OUT/download.png"; else xcrun simctl io "$device" screenshot "$OUT/download.png"; fi
[ -n "$saved" ] || { echo "The export was not saved"; exit 1; }
flow after-download
if [ "$platform" = android ]; then
  sql() { (cd "$here/../.." && npx --yes wrangler@4.177.0 d1 execute virtual-company-business --local --persist-to "$WORK/state" --command "$1" > /dev/null); }
  arrived() { for _ in $(seq 84); do adb shell dumpsys notification --noredact | grep -q "$1" && { echo "Alert shown: $1"; return 0; }; sleep 5; done; echo "No alert: $1"; adb logcat -d | grep -iE "UP-FCMD|FirebaseReceiver|UnifiedPush|GCM" | tail -40; tail -30 "$WORK/server.log"; return 1; }
  flow alerts
  arrived "Alerts are on"
  # Closed the way Android closes an app to save memory. HQ's clock looks for new approvals every 5 minutes.
  adb shell am kill $app; sleep 3
  ! adb shell pidof $app || { echo "The app is still running"; exit 1; }
  sql "INSERT INTO approvals (id, kind, ref_table, ref_id, title, snapshot) VALUES ('ap-apptest', 'integration', 'tests', 'x', 'App test offer', 'Only for the app test')"
  arrived "1 thing to approve"
  (sleep 15; adb shell cmd statusbar expand-notifications) &
  flow alert-tap
  sql "UPDATE approvals SET status = 'withdrawn' WHERE id = 'ap-apptest'"
fi
pkill -f 'wrangler.* dev --port 8787' || true; pkill -f workerd || true; sleep 3
flow offline
bash "$here/server.sh" "$WORK"
if [ "$platform" = android ]; then adb reverse tcp:8787 tcp:8787; fi
flow back-online || { tail -40 "$WORK/server.log"; exit 1; }
