#!/bin/zsh
# Puts this checkout's Dispatch server on a server without Docker, set up once as the README's "Without Docker" says:
# bundles it (server/rolldown.config.js), copies the bundle to /opt/dispatch-server over SSH and restarts it.
#   scripts/deploy-server.sh <ssh host>
set -euo pipefail
cd "${0:A:h}/.."
host=${1:?Usage: scripts/deploy-server.sh <ssh host>}
npx rolldown -c server/rolldown.config.js
ssh "$host" 'mkdir -p /opt/dispatch-server/server'
rsync -rlt --delete dist/server/ "$host:/opt/dispatch-server/server/"
rsync package.json "$host:/opt/dispatch-server/package.json"
ssh "$host" 'systemctl restart dispatch-server && sleep 3 && systemctl is-active dispatch-server && journalctl -u dispatch-server -n 3 --no-pager'
