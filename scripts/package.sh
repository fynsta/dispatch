#!/bin/zsh
set -euo pipefail
cd "${0:A:h}/.."
npm run build
scripts/build-helpers.sh
scripts/build-shortcuts.sh
whisper=()
[[ -x vendor/whisper/whisper-server ]] && whisper=(--extra-resource=vendor/whisper)
sounds=(ui/public/sounds/*.wav(N))
sounds=(${sounds/#/--extra-resource=})
share=()
if [[ ${1:-} == --share ]]; then
  source scripts/oauth.sh
  mkdir -p dist/share
  cp "$oauth" dist/share/oauth.json
  share=(--extra-resource=dist/share/oauth.json)
fi
npx electron-packager . Dispatch \
  --platform=darwin --arch="$(uname -m)" --out=dist/app --overwrite \
  --app-bundle-id=com.fynsta.dispatch --icon=assets/Dispatch.icns \
  --protocol=mailto --protocol-name='Mail link' \
  --protocol=dispatch --protocol-name='Dispatch link' \
  --extra-resource=dist/helper/dispatch-reminders --extra-resource=dist/helper/dispatch-keychain --extra-resource=dist/helper/dispatch-spotlight --extra-resource=dist/helper/dispatch-translate --extra-resource=dist/helper/dispatch-speech "${whisper[@]}" "${sounds[@]}" "${share[@]}" \
  --extend-info=assets/Info.plist \
  --ignore='^/(?!(package\.json|extensions|dist|assets)($|/))' --ignore='^/dist/(?!(ui|main|cli)($|/))' \
  --ignore='^/assets/(?!Tray[^/]*Template[^/]*\.png$)' \
  --ignore='^/extensions/.*\.(test|d)\.ts$'
app="dist/app/Dispatch-darwin-$(uname -m)/Dispatch.app"
kept=$(node -p "require('./package.json').build.electronLanguages.map((l) => l.replace(/-US$/, '').replace('-', '_')).join('|')")
for lproj in "$app"/Contents/Resources/*.lproj "$app"/Contents/Frameworks/Electron\ Framework.framework/Versions/A/Resources/*.lproj; do
  [[ ${lproj:t} =~ "^($kept)(_(FEMININE|MASCULINE|NEUTER))?\.lproj$" ]] || rm -rf "$lproj"
done
mkdir -p "$app/Contents/Extensions"
cp -R native/shortcuts/build/DispatchActions.appex "$app/Contents/Extensions/"
# Any signature but an Apple-issued one is placed in the Keychain item's partition by code hash, which changes every build, so macOS asks again.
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
