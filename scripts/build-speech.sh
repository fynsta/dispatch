#!/bin/zsh
# Builds dispatch-speech, the helper for Apple's speech recognition (native/speech/main.swift), into native/speech/build/,
# for Apple silicon and Intel, from macOS 12 on, with its Info.plist linked in; server/voice/voice.js finds it there, and
# scripts/package.sh puts it in the app.
set -euo pipefail
cd "${0:A:h}/.."
mkdir -p native/speech/build
for arch in arm64 x86_64; do
  xcrun swiftc -O -swift-version 5 -target $arch-apple-macos12.0 \
    -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker native/speech/Info.plist \
    -o native/speech/build/dispatch-speech-$arch native/speech/main.swift
done
lipo -create -output native/speech/build/dispatch-speech native/speech/build/dispatch-speech-arm64 native/speech/build/dispatch-speech-x86_64
rm native/speech/build/dispatch-speech-arm64 native/speech/build/dispatch-speech-x86_64
echo native/speech/build/dispatch-speech
