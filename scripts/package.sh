#!/bin/zsh
# Builds Dispatch.app and installs it in ~/Applications. With --share it carries oauth.json in its Resources, so it
# signs in with Google and Microsoft wherever it goes, and stays in dist/app for scripts/share-mac.sh to zip.
set -euo pipefail
cd "${0:A:h}/.."
npm run build
# Apple's Reminders come through EventKit, by native/reminders.swift, which goes into the app's Resources; Info.plist
# says why Dispatch asks for them, which macOS shows when it asks. native/keychain.swift, the helper for S/MIME keys in
# the Keychain, native/spotlight.swift, which puts mail in Spotlight, and native/translate.swift, Apple's translation,
# are built with it.
npm run helper
# Dispatch's actions in Shortcuts, an App Intents extension, which goes into the app's Contents/Extensions.
scripts/build-shortcuts.sh
# Dictation's helper for Apple's speech recognition, and whisper.cpp's server where vendor/whisper/ has one.
scripts/build-speech.sh
whisper=()
[[ -x vendor/whisper/whisper-server ]] && whisper=(--extra-resource=vendor/whisper)
# The notifications' sounds (server/tones.ts), loose in Resources, where macOS looks for them by name.
sounds=(ui/public/sounds/*.wav(N))
sounds=(${sounds/#/--extra-resource=})
share=()
if [[ ${1:-} == --share ]]; then
  oauth=~/Library/Application\ Support/Dispatch/oauth.json
  [[ -f $oauth ]] || { echo "No $oauth: Google and Microsoft sign-in need it (see the README)." >&2; exit 1; }
  mkdir -p dist/share
  cp "$oauth" dist/share/oauth.json
  share=(--extra-resource=dist/share/oauth.json)
fi
# --icon also finds assets/Dispatch.icon beside the .icns, the Liquid Glass icon macOS 26 draws; the .icns stays
# for older systems.
# --protocol lists Dispatch as an app that opens mailto: links (CFBundleURLTypes); it becomes the default only from ⌘K.
# dispatch: links are Dispatch's own, for Shortcuts, Raycast and scripts.
# The app holds main.ts and its desktop/ modules, the server and its modules, the extensions that come with it, the menu bar's icons from assets/, and of dist/ only the UI: the helpers go in as Resources, and the rest
# are builds and zips. What else is in the checkout (demos/ with its videos, the docs, tests, and the caches in
# node_modules/, as Vite's and Vitest's) stays out, as electron-packager would take it all.
npx electron-packager . Dispatch \
  --platform=darwin --arch="$(uname -m)" --out=dist/app --overwrite \
  --app-bundle-id=com.fynsta.dispatch --icon=assets/Dispatch.icns \
  --protocol=mailto --protocol-name='Mail link' \
  --protocol=dispatch --protocol-name='Dispatch link' \
  --extra-resource=dist/helper/dispatch-reminders --extra-resource=dist/helper/dispatch-keychain --extra-resource=dist/helper/dispatch-spotlight --extra-resource=dist/helper/dispatch-translate --extra-resource=dist/helper/dispatch-speech "${whisper[@]}" "${sounds[@]}" "${share[@]}" \
  --extend-info=assets/Info.plist \
  --ignore='^/(?!(main\.ts|desktop|package\.json|server|extensions|dist|node_modules|assets)($|/))' --ignore='^/dist/(?!ui($|/))' \
  --ignore='^/assets/(?!Tray[^/]*Template[^/]*\.png$)' \
  --ignore='^/node_modules/\.' --ignore='^/(server|desktop|extensions)/.*\.(test|d)\.ts$'
app="dist/app/Dispatch-darwin-$(uname -m)/Dispatch.app"
mkdir -p "$app/Contents/Extensions"
cp -R native/shortcuts/build/DispatchActions.appex "$app/Contents/Extensions/"
# The Keychain hands "Dispatch Safe Storage" only to apps in the item's partition. An app signed with
# an Apple-issued certificate is placed by its team ID, which every build shares. Any other signature,
# self-signed or ad hoc, is placed by its code hash, which changes with every build, so macOS asks again
# and "Always Allow" lasts until the next one. Xcode makes a free Apple Development certificate under
# Settings → Accounts → Manage Certificates. harden-mac.sh flips Electron's fuses and signs with the hardened runtime.
identity=$(security find-identity -v -p codesigning |
  awk '/"(Apple Development|Developer ID Application): / && !id { id = $2 } END { print id }')
if [[ -n $identity ]]; then
  scripts/harden-mac.sh "$app" "$identity"
else
  echo "No Apple Development certificate; signing ad hoc, so macOS will ask for the keychain again." >&2
  scripts/harden-mac.sh "$app" -
fi
if (( $#share )); then
  echo "$PWD/$app"
  exit
fi
rm -rf ~/Applications/Dispatch.app
cp -R "$app" ~/Applications/
echo ~/Applications/Dispatch.app
