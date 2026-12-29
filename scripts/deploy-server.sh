#!/bin/zsh
set -euo pipefail
cd "${0:A:h}/.."
host=${1:?Usage: scripts/deploy-server.sh <ssh host>}
npx vite build
npx rolldown -c server/rolldown.config.ts
ssh "$host" 'mkdir -p /opt/dispatch-server/server /opt/dispatch-server/dist/ui'
rsync -rlt --delete dist/server/ "$host:/opt/dispatch-server/server/"
rsync -rlt --delete dist/ui/ "$host:/opt/dispatch-server/dist/ui/"
rsync package.json "$host:/opt/dispatch-server/package.json"
ssh "$host" 'systemctl restart dispatch-server && sleep 3 && systemctl is-active dispatch-server && journalctl -u dispatch-server -n 3 --no-pager'
