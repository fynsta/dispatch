#!/bin/zsh
set -euo pipefail
cd "${0:A:h}/.."
mkdir -p dist/helper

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
# macOS stops a program that asks for speech recognition without a linked Info.plist.
build dispatch-speech 12.0 -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker native/speech/Info.plist native/helper.swift native/speech/main.swift
