#!/bin/sh
# Throwaway mail servers in Docker for trying and testing Dispatch, reachable from this Mac only:
#   Dovecot, IMAP on localhost:31143, where any address logs in with the password "pass", ManageSieve on localhost:34190
#   and LMTP on localhost:31124, which delivers mail through the account's Sieve script;
#   Mailpit, SMTP on localhost:31025 (any login), its web view and API on http://localhost:31080.
#
#   test/servers.sh          starts them, runs the tests against them and removes them (npm run test:servers)
#   test/servers.sh start    starts them and leaves them running, to try the app against
#   test/servers.sh stop     removes them
set -eu
cd "$(dirname "$0")/.."

MAILPIT_IMAGE=${MAILPIT_IMAGE:-axllent/mailpit}
DOVECOT_IMAGE=${DOVECOT_IMAGE:-dovecot/dovecot}

stop() {
  docker rm -f dispatch-test-dovecot dispatch-test-mailpit >/dev/null 2>&1 || true
}

start() {
  stop
  docker run -d --name dispatch-test-dovecot -p 127.0.0.1:31143:31143 -p 127.0.0.1:34190:34190 -p 127.0.0.1:31124:31124 -e USER_PASSWORD=pass \
    -v "$PWD/test/dovecot.conf:/etc/dovecot/conf.d/dispatch.conf:ro" "$DOVECOT_IMAGE" >/dev/null
  docker run -d --name dispatch-test-mailpit -p 127.0.0.1:31025:1025 -p 127.0.0.1:31080:8025 \
    -e MP_SMTP_AUTH_ACCEPT_ANY=1 -e MP_SMTP_AUTH_ALLOW_INSECURE=1 "$MAILPIT_IMAGE" >/dev/null
}

case "${1:-test}" in
  start) start ;;
  stop) stop ;;
  test)
    start
    trap stop EXIT
    npx vitest run --project servers
    ;;
  *)
    echo "usage: $0 [start | stop | test]" >&2
    exit 2
    ;;
esac
