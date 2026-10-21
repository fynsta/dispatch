#!/bin/zsh
# Builds Dispatch.app and installs it in ~/Applications.
set -euo pipefail
cd "${0:A:h}/.."
npm run build
npx electron-packager . Dispatch \
  --platform=darwin --arch="$(uname -m)" --out=dist/app --overwrite \
  --app-bundle-id=com.fynsta.dispatch --icon=assets/Dispatch.icns \
  --ignore='^/(ui|scripts|site|assets|\.claude)($|/)' --ignore='^/vite\.config\.ts$'
app="dist/app/Dispatch-darwin-$(uname -m)/Dispatch.app"
codesign --force --deep --sign - "$app"
rm -rf ~/Applications/Dispatch.app
cp -R "$app" ~/Applications/
echo ~/Applications/Dispatch.app
