oauth=vendor/oauth.json
[[ -f $oauth ]] || oauth=~/Library/Application\ Support/Dispatch/oauth.json
[[ -f $oauth ]] || { echo "No $oauth: Google and Microsoft sign-in need it (see the README)." >&2; exit 1; }
