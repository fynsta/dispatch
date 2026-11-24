#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

MAILPIT_IMAGE=${MAILPIT_IMAGE:-axllent/mailpit}
DOVECOT_IMAGE=${DOVECOT_IMAGE:-dovecot/dovecot}
RADICALE_IMAGE=${RADICALE_IMAGE:-tomsquest/docker-radicale}
LDAP_IMAGE=dispatch-test-ldap
OFFSET=${DISPATCH_TEST_PORTS:-0}
export DISPATCH_TEST_PORTS=$OFFSET
NAME=dispatch-test$([ "$OFFSET" = 0 ] || echo "-$OFFSET")
at() { echo $(($1 + OFFSET)); }

stop() {
  docker rm -f $NAME-dovecot $NAME-mailpit $NAME-radicale $NAME-ldap >/dev/null 2>&1 || true
}

start() {
  stop
  docker run -d --name $NAME-dovecot -p 127.0.0.1:$(at 31143):31143 -p 127.0.0.1:$(at 34190):34190 -p 127.0.0.1:$(at 31124):31124 -e USER_PASSWORD=pass \
    -v "$PWD/test/dovecot.conf:/etc/dovecot/conf.d/dispatch.conf:ro" "$DOVECOT_IMAGE" >/dev/null
  docker run -d --name $NAME-mailpit -p 127.0.0.1:$(at 31025):1025 -p 127.0.0.1:$(at 31080):8025 \
    -e MP_SMTP_AUTH_ACCEPT_ANY=1 -e MP_SMTP_AUTH_ALLOW_INSECURE=1 "$MAILPIT_IMAGE" >/dev/null
  docker run -d --name $NAME-radicale -p 127.0.0.1:$(at 31232):5232 \
    -v "$PWD/test/radicale.conf:/config/config:ro" "$RADICALE_IMAGE" >/dev/null
  docker build -q -t $LDAP_IMAGE test/ldap >/dev/null
  docker run -d --name $NAME-ldap -p 127.0.0.1:$(at 31389):389 $LDAP_IMAGE >/dev/null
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
