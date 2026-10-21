#!/bin/zsh
# Builds Inbox.app into ~/Applications.
set -euo pipefail
cd "${0:A:h}/.."
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
swift build -c release
app=~/Applications/Inbox.app
rm -rf "$app"
mkdir -p "$app/Contents/MacOS"
cp .build/release/Inbox "$app/Contents/MacOS/"
cp Info.plist "$app/Contents/"
codesign --force --sign - "$app"
echo "$app"
