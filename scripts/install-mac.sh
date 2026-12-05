#!/bin/zsh
set -euo pipefail
cd "${0:A:h}/.."
app=$(scripts/build-mac.sh)
rm -rf ~/Applications/Dispatch.app
cp -R "$app" ~/Applications/
echo ~/Applications/Dispatch.app
