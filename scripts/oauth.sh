# Sourced by package.sh --share and share-ci.sh: $oauth, the oauth.json a shared build carries, or an exit without it.
oauth=~/Library/Application\ Support/Dispatch/oauth.json
[[ -f $oauth ]] || { echo "No $oauth: Google and Microsoft sign-in need it (see the README)." >&2; exit 1; }
