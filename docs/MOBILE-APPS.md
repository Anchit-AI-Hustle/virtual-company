# The Venture HQ apps

`mobile/` makes an Android app and an iPhone app. Both are a small shell (Capacitor 8) around the live
https://hq.anchit-tandon.com, so an HQ release reaches the apps without a new app. Only a change inside
`mobile/` needs a new build. The owner installs from https://hq.anchit-tandon.com/get.

- `native.sh android|ios` makes the native project from Capacitor's template, then `prepare-native.py` adds
  what is ours from `native/`. The generated folders are never committed.
- Business uses the same sign-in cookie as the web. It stays in the app and is left out of phone backups.
- `.github/workflows/mobile.yml` builds both, runs them on a phone and a tablet of each kind, and from main
  publishes each to the `mobile-latest` release once its own tests pass. A pull request builds and tests but
  does not publish.
- Tests: `test/live.yaml` runs the shipped app on live HQ and signs in to nothing. The others use a private
  copy of HQ (`test/server.sh`) with an empty database.

## How the owner installs, the same as The Third Eye

- `/get` (and `/install`) shows each phone its own way in, and a computer a code to point the phone at.
- Android: one tap downloads the signed app from the `mobile-latest` release.
- iPhone: "Install on iPhone" is a configuration profile made by `hq/install-profile.mjs`. It adds HQ to the
  home screen as a full-screen web app. The native app file is offered below it, for a computer.

## Limits

- Android: without the four `ANDROID_*` secrets each build has its own key, so the old app must be removed
  before a new one installs. `bash mobile/android-signing.sh`, run once by the owner, fixes that. Done: the key has been in use since 1 January 2027.
- iPhone: the app file is unsigned. A free Apple ID signs it for 7 days. TestFlight or the App Store needs a
  paid Apple Developer account, which needs the owner's approval first.
- "Print or save as PDF" on Offer does nothing inside the apps. Use a browser for it.
- Alerts for new approvals (`business/push.mjs`, `hq/public/alerts.js`, `hq/public/sw.js`): standard web push signed with HQ's own
  key, made on first use and kept in the private database. No account or cost. At most one alert per device every 30 minutes, with
  counts only, never a name. Signing out stops them.
  - Android app: `native/Alerts.java` and `native/AlertService.java` receive them through UnifiedPush's library and Google Play
    services, without a Firebase project. Phones without Google Play services get none.
  - iPhone: needs iOS 16.4 and a home screen icon. Apple documents this for icons added with Share, Add to Home Screen, and says
    nothing about icons from a profile, so the page checks the phone and gives the other route if it has to.
  - The native iPhone app has none: Apple asks for a paid developer account.
