# The Venture HQ apps

`mobile/` makes an Android app and an iPhone app. Both are a small shell (Capacitor 8) around the live
https://hq.anchit-tandon.com, so an HQ release reaches the apps without a new app. Only a change inside
`mobile/` needs a new build. The owner installs from https://hq.anchit-tandon.com/get.

- `native.sh android|ios` makes the native project from Capacitor's template, then `prepare-native.py` adds
  what is ours from `native/`. The generated folders are never committed.
- Business uses the same sign-in cookie as the web. It stays in the app and is left out of phone backups.
- `.github/workflows/mobile.yml` builds both, runs them on a phone and a tablet of each kind, and from main
  publishes each to the `mobile-latest` release once its own tests pass. A pull request builds and tests but
  does not publish. The iPhone tests take about 40 minutes, because only GitHub's older Macs are free quickly.
- Tests: `test/live.yaml` runs the shipped app on live HQ and signs in to nothing. The others use a private
  copy of HQ (`test/server.sh`) with an empty database.

## Limits

- Android: without the four `ANDROID_*` secrets each build has its own key, so the old app must be removed
  before a new one installs. `bash mobile/android-signing.sh`, run once by the owner, fixes that.
- iPhone: the app file is unsigned. A free Apple ID signs it for 7 days. TestFlight or the App Store needs a
  paid Apple Developer account, which needs the owner's approval first.
- "Print or save as PDF" on Offer does nothing inside the apps. Use a browser for it.
- No push notifications yet.
