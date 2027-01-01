"""Puts our own code, name, icon and signing into the freshly generated native project.
Run by native.sh. Standard library only. HQ_TEST_CA (a certificate file) makes an Android test
build trust the local copy of HQ; it never goes into a release build.
"""
import json, os, pathlib, plistlib, re, shutil, sys

root = pathlib.Path(__file__).resolve().parent
native = root / "native"
build = os.environ.get("GITHUB_RUN_NUMBER", "1")


def change(path, *swaps):
    text = path.read_text()
    for old, new in swaps:
        if old not in text:
            raise SystemExit(f"{path.name}: expected {old!r}, Capacitor's template has changed")
        text = text.replace(old, new)
    path.write_text(text)


def retry_link(page):
    url = os.environ.get("HQ_SERVER_URL")
    if url:
        change(page, ("https://hq.anchit-tandon.com/", url))


def android():
    app = root / "android/app"
    retry_link(app / "src/main/assets/public/index.html")
    res = app / "src/main/res"
    for name in ("MainActivity", "Alerts", "AlertService"):
        shutil.copy(native / f"{name}.java", app / f"src/main/java/com/anchittandon/venturehq/{name}.java")
    # Android 10 and later, so an export can be saved to Downloads without asking for storage access.
    change(root / "android/variables.gradle", ("minSdkVersion = 24", "minSdkVersion = 29"))
    # The sign-in must not travel to another phone inside a Google backup.
    change(app / "src/main/AndroidManifest.xml", ('android:allowBackup="true"', 'android:allowBackup="false"'),
        ("    </application>", '''        <service android:name=".AlertService" android:exported="false">
            <intent-filter><action android:name="org.unifiedpush.android.connector.PUSH_EVENT" /></intent-filter>
        </service>
    </application>'''),
        ('<uses-permission android:name="android.permission.INTERNET" />', '<uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />'))
    # Alerts are standard web push. UnifiedPush's library receives them through Google Play services
    # with HQ's own key, so there is no Firebase project or account. It needs the Android build of tink.
    change(app / "build.gradle", ("    implementation project(':capacitor-android')\n", '''    implementation project(':capacitor-android')
    implementation "androidx.webkit:webkit:$androidxWebkitVersion"
    implementation "org.unifiedpush.android:connector:3.3.6"
    implementation "org.unifiedpush.android:embedded-fcm-distributor:3.1.0"
'''), ("dependencies {\n", '''configurations.configureEach {
    resolutionStrategy.dependencySubstitution {
        substitute module("com.google.crypto.tink:tink") using module("com.google.crypto.tink:tink-android:1.24.0")
    }
}

dependencies {
'''))
    # One fixed key (docs/MOBILE-APPS.md), so each version installs over the last. Without it Gradle
    # leaves the release unsigned.
    change(app / "build.gradle", ("versionCode 1\n", f"versionCode {int(build)}\n"), ("    buildTypes {\n        release {\n", """    signingConfigs {
        release {
            storeFile file(System.getenv("ANDROID_KEYSTORE_PATH") ?: "none.keystore")
            storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
            keyAlias System.getenv("ANDROID_KEY_ALIAS")
            keyPassword System.getenv("ANDROID_KEY_PASSWORD")
        }
    }
    buildTypes {
        release {
            if (System.getenv("ANDROID_KEYSTORE_PATH")) signingConfig signingConfigs.release
"""))
    for old in res.glob("mipmap-*/*"):
        old.unlink()
    for old in res.glob("drawable*/splash.png"):
        old.unlink()
    shutil.copy(native / "ic_mark.xml", res / "drawable/ic_mark.xml")
    shutil.copy(native / "ic_alert.xml", res / "drawable/ic_alert.xml")
    (res / "values/ic_launcher_background.xml").write_text('<resources><color name="ink">#14213D</color></resources>\n')
    icon = '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android"><background android:drawable="@color/ink"/><foreground android:drawable="@drawable/ic_mark"/><monochrome android:drawable="@drawable/ic_mark"/></adaptive-icon>\n'
    (res / "mipmap-anydpi-v26").mkdir(exist_ok=True)
    for name in ("ic_launcher", "ic_launcher_round"):
        (res / f"mipmap-anydpi-v26/{name}.xml").write_text(icon)
    change(res / "values/styles.xml", ('<item name="android:background">@drawable/splash</item>', '<item name="windowSplashScreenBackground">@color/ink</item>\n        <item name="windowSplashScreenAnimatedIcon">@drawable/ic_mark</item>'))
    ca = os.environ.get("HQ_TEST_CA")
    if ca:
        for folder in ("raw", "xml"):
            (res / folder).mkdir(exist_ok=True)
        shutil.copy(ca, res / "raw/test_ca.pem")
        (res / "xml/network.xml").write_text('<network-security-config><debug-overrides><trust-anchors><certificates src="@raw/test_ca"/></trust-anchors></debug-overrides></network-security-config>\n')
        change(app / "src/main/AndroidManifest.xml", ("<application\n", '<application\n        android:networkSecurityConfig="@xml/network"\n'))


def ios():
    app = root / "ios/App/App"
    retry_link(app / "public/index.html")
    shutil.copy(native / "SceneDelegate.swift", app / "SceneDelegate.swift")
    info = plistlib.loads((app / "Info.plist").read_bytes())
    info["CFBundleDisplayName"] = "Venture HQ"
    info["CFBundleVersion"] = build
    info["ITSAppUsesNonExemptEncryption"] = False
    (app / "Info.plist").write_bytes(plistlib.dumps(info))
    icons = app / "Assets.xcassets/AppIcon.appiconset"
    shutil.rmtree(icons)
    icons.mkdir()
    shutil.copy(native / "icon-1024.png", icons / "icon.png")
    (icons / "Contents.json").write_text(json.dumps({"images": [{"filename": "icon.png", "idiom": "universal", "platform": "ios", "size": "1024x1024"}], "info": {"author": "xcode", "version": 1}}))
    # A plain dark blue start screen, the same colour the app opens on.
    board = app / "Base.lproj/LaunchScreen.storyboard"
    text, n = re.subn(r"<imageView key=\"view\".*?</imageView>", '<view key="view" contentMode="scaleToFill" id="snD-IY-ifK"><rect key="frame" x="0.0" y="0.0" width="375" height="667"/><autoresizingMask key="autoresizingMask" widthSizable="YES" heightSizable="YES"/><color key="backgroundColor" red="0.078431" green="0.129412" blue="0.239216" alpha="1" colorSpace="custom" customColorSpace="sRGB"/></view>', board.read_text(), flags=re.S)
    if n != 1:
        raise SystemExit("LaunchScreen.storyboard: Capacitor's template has changed")
    board.write_text(re.sub(r"<image name=\"Splash\"[^>]*/>", "", text))
    shutil.rmtree(app / "Assets.xcassets/Splash.imageset")


{"android": android, "ios": ios}[sys.argv[1]]()
