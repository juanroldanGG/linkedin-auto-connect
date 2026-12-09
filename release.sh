#!/bin/bash
# Repack, refresh the update manifest, and publish. Run after bumping version in manifest.json.
set -e
cd "$(dirname "$0")"

VERSION=$(node -p "require('./manifest.json').version")
ID=$(cat extension-id.txt)
URL="https://juanroldangg.github.io/linkedin-auto-connect"

mkdir -p build  # gitignored, so a fresh checkout has none
rm -rf build/icons
cp -r manifest.json limits.js content.js background.js popup.html popup.js icons build/
rm -f build.crx
"/c/Program Files/Google/Chrome/Application/chrome.exe" \
  --pack-extension="$(pwd -W)\build" --pack-extension-key="$(pwd -W)\build.pem" --no-message-box
sleep 3
cp build.crx linkedin-auto-connect.crx

cat > updates.xml <<XML
<?xml version="1.0" encoding="UTF-8"?>
<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">
  <app appid="$ID">
    <updatecheck codebase="$URL/linkedin-auto-connect.crx" version="$VERSION" />
  </app>
</gupdate>
XML

git add -A && git commit -m "Release v$VERSION" && git push
echo "Published v$VERSION. Team browsers update within a few hours."
