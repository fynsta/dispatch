#!/bin/zsh
# Hardens a packaged Dispatch.app and signs it: scripts/harden-mac.sh <app> <signing identity, or - for ad hoc>.
# Electron's fuses come first, as they change the binary and signing seals it: with RunAsNode off, no other program can
# run Dispatch's binary as Node (ELECTRON_RUN_AS_NODE) and inherit its Keychain item and the access macOS gave it;
# NODE_OPTIONS and --inspect are ignored too. electron-packager packs the app into app.asar and records its hash in
# Info.plist, so Dispatch loads nothing but that archive, and only while it matches the hash.
set -euo pipefail
cd "${0:A:h}/.."
app=$1 identity=$2
npx @electron/fuses write --app "$app" \
  RunAsNode=off EnableNodeOptionsEnvironmentVariable=off EnableNodeCliInspectArguments=off EnableCookieEncryption=on \
  OnlyLoadAppFromAsar=on EnableEmbeddedAsarIntegrityValidation=on
# The hardened runtime (--options runtime) lets only what assets/Dispatch.entitlements names do what macOS otherwise
# allows. --deep signs all of Electron's helpers with it; the helpers of our own and the Shortcuts actions then get
# theirs, and the app is sealed again over them. An ad hoc signature has no team ID, so library validation, which loads
# only libraries of the same team, would refuse Electron's own framework: ad hoc, it is switched off in a copy of the
# entitlements.
entitlements=assets/Dispatch.entitlements
if [[ $identity == - ]]; then
  entitlements=$(mktemp -t Dispatch.entitlements)
  cp assets/Dispatch.entitlements "$entitlements"
  /usr/libexec/PlistBuddy -c "Add :com.apple.security.cs.disable-library-validation bool true" "$entitlements"
fi
# --deep misses the libraries in Electron Framework's Versions/A/Libraries (libffmpeg.dylib): left ad hoc, they have no
# team ID and library validation refuses them at launch, so they are signed first, and the framework seals them.
find "$app/Contents/Frameworks" -name '*.dylib' -type f -exec codesign --force --options runtime --sign "$identity" {} +
codesign --force --deep --options runtime --entitlements "$entitlements" --sign "$identity" "$app"
for helper in "$app"/Contents/Resources/dispatch-reminders "$app"/Contents/Resources/dispatch-speech; do
  codesign --force --options runtime --entitlements assets/Helper.entitlements --sign "$identity" "$helper"
done
# Core Spotlight files what a program indexes under the identifier it is signed with: as Dispatch's, Spotlight shows the
# mail as Dispatch's and opens Dispatch for it.
codesign --force --options runtime --identifier com.fynsta.dispatch --sign "$identity" "$app"/Contents/Resources/dispatch-spotlight
# The Shortcuts actions run sandboxed, with entitlements of their own (native/shortcuts/Actions.entitlements).
for extension in "$app"/Contents/Extensions/*.appex(N); do
  codesign --force --options runtime --entitlements native/shortcuts/Actions.entitlements --sign "$identity" "$extension"
done
codesign --force --options runtime --entitlements "$entitlements" --sign "$identity" "$app"
codesign --verify --deep --strict "$app"
