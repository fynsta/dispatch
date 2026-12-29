#!/bin/zsh
set -euo pipefail
cd "${0:A:h}/../.."
driver=${1:?Usage: scripts/demo/run.sh <driver.js> [out.mp4]}
driver=${driver:A}
out=${2:-demos/${driver:t:r}.mp4}
mkdir -p "${out:h}"
out=${out:A}

coproc node tools/turn.mjs
read -rp

work=$(mktemp -d "${TMPDIR:-/tmp}/dispatch-demo.XXXXXX")
name=dispatch-demo-$$
free() { node -e "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})" }
imap=$(free) smtp=$(free) web=$(free) dav=$(free) ldap=$(free) port=$(free) aiport=$(free) providers=$(free) feedport=$(free) serverport=$(free) photonport=$(free)
seed=${driver:r}.seed.json
[[ -f $seed ]] || seed=
[[ ${GMAIL:-} == 1 ]] && PROVIDERS=1
[[ -z ${PROVIDERS:-} && -n $seed ]] && grep -qE '"kind": *"(google|microsoft)"' "$seed" && PROVIDERS=1
fake=${PROVIDERS:-}
token=demo-$RANDOM$RANDOM
backend= stub= feedsite= dispatch= photon=
servertoken=server-$RANDOM$RANDOM
export DEMO_PORT=$port DEMO_TOKEN=$token DEMO_IMAP=$imap DEMO_SMTP=$smtp DEMO_DAV=http://localhost:$dav/ DEMO_LDAP=ldap://localhost:$ldap \
  DEMO_AI=http://127.0.0.1:$aiport DEMO_FEEDS=http://127.0.0.1:$feedport DEMO_MAILPIT=http://127.0.0.1:$web DEMO_SEED=$seed \
  DEMO_PROVIDERS=${fake:+$providers} DEMO_SAVES="$work/saved"
wait_for() { for _ in {1..60}; do curl -s -o /dev/null "$1" && break; sleep 0.5; done }

cleanup() {
  [[ -n $backend ]] && kill $backend 2>/dev/null || true
  [[ -n $stub ]] && kill $stub 2>/dev/null || true
  [[ -n $feedsite ]] && kill $feedsite 2>/dev/null || true
  [[ -n $photon ]] && kill $photon 2>/dev/null || true
  [[ -n $dispatch ]] && kill $dispatch 2>/dev/null || true
  docker rm -f $name-dovecot $name-mailpit $name-radicale $name-ldap >/dev/null 2>&1 || true
  [[ ${KEEP:-} == 1 ]] && echo "Work folder kept: $work" || rm -rf "$work"
}
trap cleanup EXIT INT TERM

echo "Building the app…"
npx vite build --logLevel error &
ui=$!
npx rolldown -c --logLevel warn &
main=$!

if [[ $fake != 1 ]]; then
conf=$PWD/test/dovecot.conf
if [[ -n $seed ]] && grep -q '"withoutDone": *true' "$seed"; then
  awk '/mailbox Archive \{/ { skipping = 1 } !skipping { print } /^  \}/ { skipping = 0 }' "$conf" >"$work/dovecot.conf"
  conf=$work/dovecot.conf
fi
echo "Starting Dovecot (IMAP $imap), Mailpit (SMTP $smtp, web $web), Radicale (CalDAV and CardDAV $dav) and OpenLDAP ($ldap)…"
docker run -d --name $name-dovecot -p 127.0.0.1:$imap:31143 -e USER_PASSWORD=pass \
  -v "$conf:/etc/dovecot/conf.d/dispatch.conf:ro" "${DOVECOT_IMAGE:-dovecot/dovecot}" >/dev/null
docker run -d --name $name-mailpit -p 127.0.0.1:$smtp:1025 -p 127.0.0.1:$web:8025 \
  -e MP_SMTP_AUTH_ACCEPT_ANY=1 -e MP_SMTP_AUTH_ALLOW_INSECURE=1 "${MAILPIT_IMAGE:-axllent/mailpit}" >/dev/null
docker run -d --name $name-radicale -p 127.0.0.1:$dav:5232 \
  -v "$PWD/test/radicale.conf:/config/config:ro" "${RADICALE_IMAGE:-tomsquest/docker-radicale}" >/dev/null
docker build -q -t dispatch-test-ldap test/ldap >/dev/null
docker run -d --name $name-ldap -p 127.0.0.1:$ldap:389 dispatch-test-ldap >/dev/null
fi
wait $ui
wait $main

node tools/demo/reminders.mjs "$seed" "$work/reminders.json"
export DISPATCH_REMINDERS_HELPER=$PWD/test/fake-reminders.ts DISPATCH_FAKE_REMINDERS=$work/reminders.json
node tools/demo/translate.mjs "$seed" "$work/translate.json"
export DISPATCH_TRANSLATE_HELPER=$PWD/test/fake-translate.ts DISPATCH_FAKE_TRANSLATE=$work/translate.json

if [[ -n $seed ]] && grep -q '"server": *true' "$seed"; then
  echo "Starting a Dispatch server on $serverport…"
  mkdir -p "$work/server"
  DISPATCH_MAIL_DNS=none DISPATCH_DATA="$work/server" DISPATCH_KEY=$(openssl rand -base64 32) DISPATCH_TOKEN=$servertoken DISPATCH_HOST=127.0.0.1 DISPATCH_PORT=$serverport \
    node server/standalone.ts >"$work/server.log" 2>&1 &
  dispatch=$!
  wait_for "http://127.0.0.1:$serverport/"
  export DEMO_SERVER=http://127.0.0.1:$serverport DEMO_SERVER_TOKEN=$servertoken
  export DISPATCH_LOCAL_BOOKING=1
fi

node tools/demo/photon.mjs $photonport "$seed" >"$work/photon.log" 2>&1 &
photon=$!
export DISPATCH_PHOTON=http://127.0.0.1:$photonport/api/

node tools/demo/keychain.mjs "$seed" "$work/keychain.json"
export DISPATCH_KEYCHAIN_HELPER=$PWD/test/fake-keychain.ts DISPATCH_FAKE_KEYCHAIN=$work/keychain.json
export DISPATCH_SPOTLIGHT_HELPER=$PWD/test/fake-spotlight.ts DISPATCH_FAKE_SPOTLIGHT=$work/spotlight.json DISPATCH_SHORTCUTS=1 DEMO_SHORTCUTS=$work/data/shortcuts.json

export DISPATCH_TIME_SCALE=${SPEED:-3}
echo "Starting a headless backend on $port…"
if [[ $fake == 1 ]]; then
  mkdir -p "$work/data"
  : ${seed:?PROVIDERS=1 needs the driver’s .seed.json}
  TMPDIR="$work/data" node --import ./tools/demo/providers/hooks.mjs tools/demo/providers/backend.mjs >"$work/backend.log" 2>&1 &
else
whisper=none
[[ -n $seed ]] && grep -q '"voice"' "$seed" && whisper=http://127.0.0.1:$aiport
DISPATCH_HEADLESS=1 DISPATCH_PORT=$port DISPATCH_TOKEN=$token DISPATCH_PRINT_TO="$work/saved" DISPATCH_WINDOWS=page DISPATCH_NOTIFY=${NOTIFY:+page} DISPATCH_WHISPER=$whisper DISPATCH_SPEECH_HELPER=none npx electron . --user-data-dir="$work/data" >"$work/backend.log" 2>&1 &
fi
backend=$!
wait_for "http://127.0.0.1:$port/"

node tools/demo/ai-stub.mjs $aiport "$seed" >"$work/ai-stub.log" 2>&1 &
stub=$!

node tools/demo/feeds.mjs $feedport "$seed" >"$work/feeds.log" 2>&1 &
feedsite=$!

[[ $fake == 1 ]] || node tools/demo/seed.mjs

echo "Recording ${driver:t}…"
DEMO_URL="http://127.0.0.1:$port/?token=$token" DEMO_DOCKER=$name DEMO_DRIVER=$driver DEMO_FRAMES="$work/frames" DEMO_SHOTS=${SHOTS:+${SHOTS:A}} DEMO_THEME=${THEME:-} DEMO_SYSTEM=${SYSTEM:-} DEMO_MEDIA=${MEDIA:-} DEMO_SCALE=${SCALE:-} DEMO_WIDTH=${WIDTH:-} DEMO_HEIGHT=${HEIGHT:-} DEMO_SPEED=${SPEED:-} DEMO_CUTS=${CUTS:-} \
  npx electron tools/demo/record.cjs 2>&1 | grep --line-buffered -v deprecated

scripts/demo/encode.sh "$work/frames" "$out"

node tools/demo/report.mjs
echo "Video: $out"
echo "Stills: ${out:r}-sheet.jpg"
