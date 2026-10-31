#!/bin/zsh
# Makes a zip to send someone from CI's latest build for Linux or Windows (scripts/share-ci.sh linux|windows), as
# share-mac.sh does on the Mac: dist/Dispatch-<version>-<system>.zip holds the AppImage or the installer, your
# oauth.json so Google's and Microsoft's sign-in work, a setup script that puts it where Dispatch finds it, and
# assets/share/<system>/'s how-to. CI keeps a build for a week; the newest that passed and is still kept is taken.
set -euo pipefail
cd "${0:A:h}/.."
system=${1:-}
[[ $system == linux || $system == windows ]] || { echo "Usage: scripts/share-ci.sh linux|windows" >&2; exit 1; }
oauth=~/Library/Application\ Support/Dispatch/oauth.json
[[ -f $oauth ]] || { echo "No $oauth: Google and Microsoft sign-in need it (see the README)." >&2; exit 1; }

run=
for id in $(gh run list --workflow ci.yml --branch main --limit 20 --json databaseId --jq '.[].databaseId'); do
  passed=$(gh run view $id --json jobs --jq ".jobs[] | select(.name == \"Test and package on $system\") | .conclusion")
  [[ $passed == success ]] || continue
  kept=$(gh api "repos/{owner}/{repo}/actions/runs/$id/artifacts" --jq ".artifacts[] | select(.name == \"dispatch-$system\" and (.expired | not)) | .name")
  [[ -n $kept ]] && { run=$id; break }
done
[[ -n $run ]] || { echo "No build for $system from the last week passed: run CI (gh workflow run ci.yml --ref main)." >&2; exit 1; }
commit=$(gh run view $run --json headSha --jq .headSha)
echo "Build $run, from $(git log -1 --format='%h %s' $commit 2>/dev/null || echo ${commit:0:8})"
git merge-base --is-ancestor HEAD $commit 2>/dev/null || echo "It's older than this checkout's HEAD: run CI for a newer one."

work=dist/share-$system
rm -rf $work
mkdir -p $work/download $work/Dispatch
gh run download $run --name dispatch-$system --dir $work/download
version=$(sed -n 's/^version: //p' $work/download/latest*.yml)
folder=$work/Dispatch
cp $oauth $folder/oauth.json
if [[ $system == linux ]]; then
  cp $work/download/*.AppImage $folder/
  chmod +x $folder/*.AppImage
  cp assets/share/linux/setup.sh $folder/
  chmod +x $folder/setup.sh
  cp 'assets/share/linux/How to run Dispatch.txt' $folder/
else
  cp $work/download/*.exe $folder/
  # Windows reads these with its own line ends.
  for file in setup.cmd 'How to run Dispatch.txt'; do perl -pe 's/\r?\n/\r\n/' "assets/share/windows/$file" > "$folder/$file"; done
fi
zip=dist/Dispatch-$version-$system.zip
rm -f $zip
(cd $work && zip -qry ../../$zip Dispatch)
rm -rf $work
echo "$PWD/$zip"
echo "It holds your oauth.json, with Google's client secret: send it to people you know, not where anyone can get it."
