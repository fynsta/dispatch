#!/bin/sh
# Puts the sign-in settings for Google and Microsoft where Dispatch finds them, and makes the AppImage runnable.
set -eu
cd "$(dirname "$0")"
config="${XDG_CONFIG_HOME:-$HOME/.config}/Dispatch"
mkdir -p "$config"
cp oauth.json "$config/oauth.json"
chmod 600 "$config/oauth.json"
chmod +x Dispatch-*.AppImage
echo "Done. Start Dispatch with: ./$(ls Dispatch-*.AppImage)"
