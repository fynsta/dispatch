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
# The Keychain trusts Dispatch by its signature, so every build needs the same one: a self-signed
# "Dispatch Local Signing" certificate in the login keychain. Ad hoc signing changes with each build,
# and macOS then asks again for "Dispatch Safe Storage".
identity="Dispatch Local Signing"
if security find-certificate -c "$identity" >/dev/null 2>&1; then
  codesign --force --deep --sign "$identity" "$app"
else
  echo "No \"$identity\" certificate; signing ad hoc, so macOS will ask for the keychain again." >&2
  codesign --force --deep --sign - "$app"
fi
rm -rf ~/Applications/Dispatch.app
cp -R "$app" ~/Applications/
echo ~/Applications/Dispatch.app
