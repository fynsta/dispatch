#!/bin/zsh
set -euo pipefail
cd "${0:A:h}/.."
app=$(scripts/build-mac.sh)
folder=dist/zip/Dispatch
rm -rf $folder
mkdir -p $folder dist/installers
ditto "$app" $folder/Dispatch.app
cp 'assets/share/How to open Dispatch.txt' $folder/
zip=dist/installers/Dispatch.zip
rm -f $zip
# ditto keeps the signature's extended attributes, which zip would drop.
ditto -c -k --sequesterRsrc --keepParent $folder $zip
rm -rf dist/zip
echo "$PWD/$zip"
