#!/bin/zsh
# Builds Inbox.app and installs it in ~/Applications.
set -euo pipefail
cd "${0:A:h}/.."
npm run build
npx electron-packager . Inbox \
  --platform=darwin --arch="$(uname -m)" --out=dist/app --overwrite \
  --app-bundle-id=com.fynsta.inbox \
  --ignore='^/(ui|scripts|\.claude)($|/)' --ignore='^/vite\.config\.ts$'
app="dist/app/Inbox-darwin-$(uname -m)/Inbox.app"
codesign --force --deep --sign - "$app"
rm -rf ~/Applications/Inbox.app
cp -R "$app" ~/Applications/
echo ~/Applications/Inbox.app
