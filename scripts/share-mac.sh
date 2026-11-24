#!/bin/zsh
set -euo pipefail
cd "${0:A:h}/.."
scripts/package.sh --share
app="dist/app/Dispatch-darwin-$(uname -m)/Dispatch.app"
version=$(node -p 'require("./package.json").version')
folder=dist/share/Dispatch
rm -rf $folder
mkdir -p $folder
ditto "$app" $folder/Dispatch.app
cp 'assets/share/How to open Dispatch.txt' $folder/
zip=dist/Dispatch-$version.zip
rm -f $zip
# ditto keeps the signature's extended attributes, which zip would drop.
ditto -c -k --sequesterRsrc --keepParent $folder $zip
rm -rf dist/share
echo "$PWD/$zip"
