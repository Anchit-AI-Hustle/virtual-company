#!/usr/bin/env bash
# Run once on your own computer: bash mobile/android-signing.sh
# Makes one signing key for the Android app and stores it as four GitHub secrets, so that every new
# version installs over the last one. Needs a JDK (keytool) and the GitHub CLI signed in (gh auth login).
# The key stays in ~/.venture-hq-android. Back that folder up: without it, a new version means
# removing the old app first. It must never be committed.
set -euo pipefail
cd "$(dirname "$0")/.."
command -v keytool >/dev/null || { echo "Install a JDK first: brew install openjdk"; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "Sign in to GitHub first: gh auth login"; exit 1; }
dir="$HOME/.venture-hq-android"; key="$dir/venture-hq.keystore"
mkdir -p "$dir"; chmod 700 "$dir"
if [ ! -f "$key" ]; then
  (umask 077; openssl rand -hex 24 > "$dir/password")
  keytool -genkeypair -keystore "$key" -alias venture-hq -keyalg RSA -keysize 4096 -validity 10000 \
    -storepass:file "$dir/password" -keypass:file "$dir/password" -dname "CN=Venture HQ" >/dev/null
fi
base64 < "$key" | tr -d '\n' | gh secret set ANDROID_KEYSTORE_BASE64
tr -d '\n' < "$dir/password" | gh secret set ANDROID_KEYSTORE_PASSWORD
tr -d '\n' < "$dir/password" | gh secret set ANDROID_KEY_PASSWORD
printf venture-hq | gh secret set ANDROID_KEY_ALIAS
echo "Done. The next build is signed with this key. To make one now: gh workflow run mobile.yml"
