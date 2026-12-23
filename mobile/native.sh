#!/usr/bin/env bash
# Makes the native project from scratch: bash native.sh android | ios
# The generated android/ and ios/ folders are never committed; native/ holds everything of ours.
set -euo pipefail
cd "$(dirname "$0")"
platform=$1
rm -rf "$platform"
if [ "$platform" = ios ]; then npx cap add ios --packagemanager SPM; else npx cap add android; fi
npx cap sync "$platform"
python3 prepare-native.py "$platform"
