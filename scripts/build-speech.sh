#!/bin/zsh
# Builds dispatch-speech, the helper for Apple's speech recognition (native/speech/main.swift), into dist/helper/ beside
# the other helpers, for Apple silicon and Intel, from macOS 12 on, with its Info.plist linked in; server/helper.ts finds
# it there, and scripts/package.sh puts it in the app.
set -euo pipefail
cd "${0:A:h}/.."
mkdir -p dist/helper
for arch in arm64 x86_64; do
  xcrun swiftc -O -swift-version 5 -target $arch-apple-macos12.0 \
    -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker native/speech/Info.plist \
    -o dist/helper/dispatch-speech-$arch native/speech/main.swift
done
lipo -create -output dist/helper/dispatch-speech dist/helper/dispatch-speech-arm64 dist/helper/dispatch-speech-x86_64
rm dist/helper/dispatch-speech-arm64 dist/helper/dispatch-speech-x86_64
echo dist/helper/dispatch-speech
