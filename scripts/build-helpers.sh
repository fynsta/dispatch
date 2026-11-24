#!/bin/zsh
# Builds Dispatch's helpers (native/<name>/main.swift) into dist/helper/dispatch-<name>, for Apple silicon and Intel:
# server/platform.ts finds them there, and scripts/package.sh puts them in the app. Those that answer JSON are built with
# native/helper.swift; dispatch-keychain-test is the keychain's for the tests, which looks in a keychain file of its own.
set -euo pipefail
cd "${0:A:h}/.."
mkdir -p dist/helper

# build <output> <macOS version> <swiftc's other arguments…>
build() {
  local out=$1 macos=$2
  shift 2
  for arch in arm64 x86_64; do
    xcrun swiftc -O -swift-version 5 -target $arch-apple-macos$macos "$@" -o dist/helper/$out-$arch
  done
  lipo -create -output dist/helper/$out dist/helper/$out-arm64 dist/helper/$out-x86_64
  rm dist/helper/$out-arm64 dist/helper/$out-x86_64
}

build dispatch-reminders 12 native/helper.swift native/reminders/main.swift
build dispatch-keychain 12 native/helper.swift native/keychain/main.swift
build dispatch-keychain-test 12 -D TESTING native/helper.swift native/keychain/main.swift
build dispatch-spotlight 13 native/helper.swift native/spotlight/main.swift
build dispatch-translate 12 -parse-as-library -Xlinker -weak_framework -Xlinker Translation native/helper.swift native/translate/main.swift
# The speech helper links its Info.plist in: macOS stops a program that asks for speech recognition without one.
build dispatch-speech 12.0 -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker native/speech/Info.plist native/speech/main.swift
