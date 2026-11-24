#!/bin/zsh
set -euo pipefail
cd "${0:A:h}/.."
app=$1 identity=$2
npx @electron/fuses write --app "$app" \
  RunAsNode=off EnableNodeOptionsEnvironmentVariable=off EnableNodeCliInspectArguments=off EnableCookieEncryption=on \
  OnlyLoadAppFromAsar=on EnableEmbeddedAsarIntegrityValidation=on
# Ad hoc has no team ID, so library validation would refuse Electron's own framework: it is switched off in a copy of the entitlements.
entitlements=assets/Dispatch.entitlements
if [[ $identity == - ]]; then
  entitlements=$(mktemp -t Dispatch.entitlements)
  cp assets/Dispatch.entitlements "$entitlements"
  /usr/libexec/PlistBuddy -c "Add :com.apple.security.cs.disable-library-validation bool true" "$entitlements"
fi
# --deep misses libffmpeg.dylib in Electron Framework's Libraries: left ad hoc, library validation refuses it at launch.
find "$app/Contents/Frameworks" -name '*.dylib' -type f -exec codesign --force --options runtime --sign "$identity" {} +
codesign --force --deep --options runtime --entitlements "$entitlements" --sign "$identity" "$app"
for helper in "$app"/Contents/Resources/dispatch-reminders "$app"/Contents/Resources/dispatch-speech; do
  codesign --force --options runtime --entitlements assets/Helper.entitlements --sign "$identity" "$helper"
done
# Core Spotlight files what a program indexes under the identifier it is signed with.
codesign --force --options runtime --identifier com.fynsta.dispatch --sign "$identity" "$app"/Contents/Resources/dispatch-spotlight
for extension in "$app"/Contents/Extensions/*.appex(N); do
  codesign --force --options runtime --entitlements native/shortcuts/Actions.entitlements --sign "$identity" "$extension"
done
codesign --force --options runtime --entitlements "$entitlements" --sign "$identity" "$app"
codesign --verify --deep --strict "$app"
