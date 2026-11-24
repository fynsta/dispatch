#!/bin/zsh
set -euo pipefail
cd "${0:A:h}/.."
src=native/shortcuts
out=$src/build
appex=$out/DispatchActions.appex
work=$out/work
rm -rf $out
mkdir -p $appex/Contents/MacOS $appex/Contents/Resources $work
sources=($src/*.swift)
print -r -- '["AppIntent","AppEntity","TransientEntity","AppEnum","EntityQuery","EntityPropertyQuery","EntityStringQuery","EnumerableEntityQuery","UniqueAppEntity","DynamicOptionsProvider","AnyResolverProviding","AppShortcutsProvider","AppIntentsPackage","AppIntentsExtension","AppExtension"]' >$work/protocols.json
for arch in arm64 x86_64; do
  xcrun swiftc -O -swift-version 5 -target $arch-apple-macos13.0 -parse-as-library -application-extension \
    -module-name DispatchActions -wmo -module-cache-path $work/cache \
    -emit-const-values-path $work/$arch.swiftconstvalues -Xfrontend -const-gather-protocols-file -Xfrontend $work/protocols.json \
    -o $work/DispatchActions-$arch $sources
done
lipo -create -output $appex/Contents/MacOS/DispatchActions $work/DispatchActions-arm64 $work/DispatchActions-x86_64
print -rl -- ${sources:a} >$work/sources.txt
print -r -- ${work:a}/arm64.swiftconstvalues >$work/constvalues.txt
xcrun appintentsmetadataprocessor --force --quiet-warnings \
  --output $appex/Contents/Resources --toolchain-dir "$(dirname "$(dirname "$(dirname "$(xcrun --find swiftc)")")")" \
  --module-name DispatchActions --sdk-root "$(xcrun --show-sdk-path)" \
  --xcode-version "$(xcodebuild -version | awk '/Build version/ { print $3 }')" \
  --platform-family macOS --deployment-target 13.0 --target-triple arm64-apple-macos13.0 \
  --source-file-list $work/sources.txt --swift-const-vals-list $work/constvalues.txt \
  --binary-file $appex/Contents/MacOS/DispatchActions 2>&1 | grep -v 'appintentsmetadataprocessor\[' || true
[[ -f $appex/Contents/Resources/Metadata.appintents/extract.actionsdata ]] || { echo "No Metadata.appintents: Shortcuts would list no actions." >&2; exit 1; }
cp $src/Info.plist $appex/Contents/Info.plist
version=$(node -p 'require("./package.json").version')
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $version" -c "Set :CFBundleVersion $version" $appex/Contents/Info.plist
for lproj in $src/*.lproj(N); do cp -R $lproj $appex/Contents/Resources/; done
rm -rf $work
echo $appex
