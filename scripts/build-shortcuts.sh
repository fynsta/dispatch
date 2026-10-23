#!/bin/zsh
# Builds Dispatch's actions in Shortcuts (native/shortcuts/), an App Intents extension, into
# native/shortcuts/build/DispatchActions.appex, for Apple silicon and Intel, from macOS 13 on; scripts/package.sh puts
# it in the app's Contents/Extensions and scripts/harden-mac.sh signs it. Xcode isn't needed beyond its tools: what Xcode
# does for a target with App Intents is done here by hand. The compiler writes down the values the actions are declared
# with (their titles, parameters, the entities they give), and appintentsmetadataprocessor turns them into
# Metadata.appintents, which Shortcuts reads to list the actions without running anything.
set -euo pipefail
cd "${0:A:h}/.."
src=native/shortcuts
out=$src/build
appex=$out/DispatchActions.appex
work=$out/work
rm -rf $out
mkdir -p $appex/Contents/MacOS $appex/Contents/Resources $work
sources=($src/*.swift)
# The protocols whose conformances the compiler is to write down: those App Intents reads.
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
# The actions' words in German; English is what Actions.swift says.
for lproj in $src/*.lproj(N); do cp -R $lproj $appex/Contents/Resources/; done
rm -rf $work
echo $appex
