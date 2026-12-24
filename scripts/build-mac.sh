#!/bin/zsh
set -euo pipefail
cd "${0:A:h}/.."
exec 3>&1 1>&2

oauth_file() {
  local file
  for file in vendor/oauth.json ~/Library/Application\ Support/Dispatch/oauth.json; do
    [[ -f $file ]] && { echo $file; return; }
  done
  echo "No vendor/oauth.json or oauth.json in Application Support: Google and Microsoft sign-in need it (see the README)." >&2
  return 1
}

prune_languages() {
  local app=$1 kept lproj
  kept=$(node -p "require('./package.json').build.electronLanguages.map((l) => l.replace(/-US$/, '').replace('-', '_')).join('|')")
  for lproj in "$app"/Contents/Resources/*.lproj "$app"/Contents/Frameworks/Electron\ Framework.framework/Versions/A/Resources/*.lproj; do
    [[ ${lproj:t} =~ "^($kept)(_(FEMININE|MASCULINE|NEUTER))?\.lproj$" ]] || rm -rf "$lproj"
  done
}

signing_identity() {
  security find-identity -v -p codesigning |
    awk '/"(Apple Development|Developer ID Application): / && !id { id = $2 } END { print id }'
}

npm run build
scripts/build-helpers.sh
scripts/build-shortcuts.sh
resources=(dist/helper/dispatch-{reminders,keychain,spotlight,translate,speech} ui/public/sounds/*.wav(N) "$(oauth_file)")
[[ -x vendor/whisper/whisper-server ]] && resources+=(vendor/whisper)
npx electron-packager . Dispatch \
  --platform=darwin --arch="$(uname -m)" --out=dist/app --overwrite \
  --app-bundle-id=com.fynsta.dispatch --icon=assets/Dispatch.icns \
  --protocol=mailto --protocol-name='Mail link' \
  --protocol=dispatch --protocol-name='Dispatch link' \
  --protocol=webcal --protocol-name='Calendar link' \
  --protocol=webcals --protocol-name='Secure calendar link' \
  "${resources[@]/#/--extra-resource=}" \
  --extend-info=assets/Info.plist \
  --ignore='^/(?!(package\.json|extensions|dist|assets)($|/))' --ignore='^/dist/(?!(ui|main|cli)($|/))' \
  --ignore='^/assets/(?!Tray[^/]*Template[^/]*\.png$)' \
  --ignore='^/extensions/.*\.(test|d)\.ts$'
app="dist/app/Dispatch-darwin-$(uname -m)/Dispatch.app"
prune_languages "$app"
mkdir -p "$app/Contents/Extensions"
cp -R native/shortcuts/build/DispatchActions.appex "$app/Contents/Extensions/"
# Any signature but an Apple-issued one is placed in the Keychain item's partition by code hash, which changes every build, so macOS asks again.
identity=$(signing_identity)
if [[ -z $identity ]]; then
  echo "No Apple Development certificate; signing ad hoc, so macOS will ask for the keychain again." >&2
  identity=-
fi
scripts/harden-mac.sh "$app" "$identity"
echo "$PWD/$app" >&3
