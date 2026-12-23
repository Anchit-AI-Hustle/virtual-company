#!/usr/bin/env bash
# Prints small copies of the test pictures into the job log as base64, one line each: "PICTURE name data".
# Agent sessions can read job logs but cannot download GitHub's artifacts. pictures.sh <folder>
set -uo pipefail
small=$(mktemp -d)
command -v sips >/dev/null || command -v convert >/dev/null || sudo apt-get install -qqy imagemagick >/dev/null 2>&1
find "$1" -name '*.png' | sort | while read -r f; do
  name=$(echo "${f#"$1"/}" | tr '/ ' '__')
  if command -v sips >/dev/null; then sips -Z 900 -s format jpeg -s formatOptions 60 "$f" --out "$small/p.jpg" >/dev/null 2>&1
  else convert "$f" -resize 900x900 -quality 60 "$small/p.jpg"; fi
  echo "PICTURE $name $(base64 < "$small/p.jpg" | tr -d '\n')"
done
