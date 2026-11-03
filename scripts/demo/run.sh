#!/bin/zsh
# Records a video of Dispatch doing what a driver script says, to show a change working.
#
#   scripts/demo/run.sh scripts/demo/examples/forgotten-attachment.js [demos/forgotten-attachment.mp4]
#
# Everything is throwaway and nothing shows on screen: Dovecot, Mailpit, Radicale and OpenLDAP in Docker on free ports, a headless
# backend with a data folder of its own (never the real accounts), seeded with seed.mjs, and an offscreen window
# that record.cjs films. Writes the .mp4, a contact sheet of stills beside it (-sheet.jpg) for checking the video
# without watching it, and prints what the driver returned and what reached Mailpit. KEEP=1 keeps the work folder.
# SHOTS=<folder> saves each shot(name) the driver takes there as <name>.png; THEME=dark and SCALE=2 set the look, and
# SYSTEM=windows or linux films the UI as it is there, its keys with Ctrl. MEDIA=prefers-contrast:more (or
# forced-colors:active, several with commas) films it as with the system's contrast settings.
# Videos fill the main display's work area and shots are 1280×800; WIDTH and HEIGHT set another size.
# Filming takes a third of the video's length (SPEED=1 films in real time), and waits where nothing moves are cut
# (CUTS=0 keeps them): see record.cjs.
# Printing and Save as PDF write PDFs to the work folder's saved/, with no print or save dialog, and the driver sees them.
# Save all saves attachments into saved/Downloads without asking, and what it saved is listed at the end.
# A draft opened in a window of its own shows over the app, in the page filmed (DISPATCH_WINDOWS=page; see helpers.js).
# network(false) in a driver stops the Dovecot and Mailpit containers, as a lost connection would, and network(true) starts them.
# PROVIDERS=1 (or GMAIL=1) films Google and Microsoft accounts instead, which Dovecot can't be: the backend runs with IMAP
# hosts in memory and Google's and Microsoft's sign-in and APIs answered on this Mac (scripts/demo/providers/), seeded
# from the driver's .seed.json; nothing is sent. consent() in a driver allows what Dispatch asks them for, and the
# contacts saved there are printed at the end.
# A seed with `ai` turns on Settings → AI, with a stand-in for Anthropic that answers with its `replies` (ai-stub.mjs).
# A seed with `places` is what Photon finds when an event's place is typed (photon.mjs).
# A seed with `feeds` turns feeds on and follows them, served on this Mac as sites with RSS would be (feeds.mjs).
# A seed with `"server": true` runs a Dispatch server of its own beside the backend (server/standalone.ts, as the Docker image
# does), with a data folder of its own, for a driver to link to with the address and token in `servers.dispatch`; what it
# holds at the end is printed. guest(…) in a driver opens its booking pages as someone booking would, in a window of their
# own, offscreen, whose picture showPage() shows over the app (record.cjs).
# A seed with `voice` dictates through Whisper, which the same stand-in is, saying its `phrases`; speak() in a driver
# sounds a tone made in the page, which dictation hears in place of a microphone (record.cjs). Film it with SPEED=1.
set -euo pipefail
cd "${0:A:h}/../.."
driver=${1:?Usage: scripts/demo/run.sh <driver.js> [out.mp4]}
driver=${driver:A}
out=${2:-demos/${driver:t:r}.mp4}
mkdir -p "${out:h}"
out=${out:A}

work=$(mktemp -d "${TMPDIR:-/tmp}/dispatch-demo.XXXXXX")
name=dispatch-demo-$$
free() { node -e "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})" }
imap=$(free) smtp=$(free) web=$(free) dav=$(free) ldap=$(free) port=$(free) aiport=$(free) providers=$(free) feedport=$(free) serverport=$(free) photonport=$(free)
seed=${driver:r}.seed.json
[[ -f $seed ]] || seed=
[[ ${GMAIL:-} == 1 ]] && PROVIDERS=1
# A seed with a Google or Microsoft account needs the stand-ins for them: on Dovecot the account would be a plain IMAP
# one, with no Google contacts or calendars, and a first run (`welcome`) would find no consent screens.
[[ -z ${PROVIDERS:-} && -n $seed ]] && grep -qE '"kind": *"(google|microsoft)"' "$seed" && PROVIDERS=1
fake=${PROVIDERS:-}
token=demo-$RANDOM$RANDOM
backend= stub= feedsite= dispatch= photon=
servertoken=server-$RANDOM$RANDOM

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

if [[ $fake != 1 ]]; then
echo "Starting Dovecot (IMAP $imap), Mailpit (SMTP $smtp, web $web), Radicale (CalDAV and CardDAV $dav) and OpenLDAP ($ldap)…"
docker run -d --name $name-dovecot -p 127.0.0.1:$imap:31143 -e USER_PASSWORD=pass \
  -v "$PWD/test/dovecot.conf:/etc/dovecot/conf.d/dispatch.conf:ro" "${DOVECOT_IMAGE:-dovecot/dovecot}" >/dev/null
docker run -d --name $name-mailpit -p 127.0.0.1:$smtp:1025 -p 127.0.0.1:$web:8025 \
  -e MP_SMTP_AUTH_ACCEPT_ANY=1 -e MP_SMTP_AUTH_ALLOW_INSECURE=1 "${MAILPIT_IMAGE:-axllent/mailpit}" >/dev/null
docker run -d --name $name-radicale -p 127.0.0.1:$dav:5232 \
  -v "$PWD/test/radicale.conf:/config/config:ro" "${RADICALE_IMAGE:-tomsquest/docker-radicale}" >/dev/null
docker build -q -t dispatch-test-ldap test/ldap >/dev/null
docker run -d --name $name-ldap -p 127.0.0.1:$ldap:389 dispatch-test-ldap >/dev/null
fi

echo "Building the UI…"
npx vite build --logLevel error

# Apple's Reminders as the stand-in keeps them (reminders.mjs), never the user's own.
node scripts/demo/reminders.mjs "$seed" "$work/reminders.json"
export DISPATCH_REMINDERS_HELPER=$PWD/test/fake-reminders.ts DISPATCH_FAKE_REMINDERS=$work/reminders.json
# Apple's translation as the stand-in answers it (translate.mjs), never this Mac's.
node scripts/demo/translate.mjs "$seed" "$work/translate.json"
export DISPATCH_TRANSLATE_HELPER=$PWD/test/fake-translate.ts DISPATCH_FAKE_TRANSLATE=$work/translate.json

if [[ -n $seed ]] && grep -q '"server": *true' "$seed"; then
  echo "Starting a Dispatch server on $serverport…"
  mkdir -p "$work/server"
  DISPATCH_MAIL_DNS=none DISPATCH_DATA="$work/server" DISPATCH_KEY=$(openssl rand -base64 32) DISPATCH_TOKEN=$servertoken DISPATCH_HOST=127.0.0.1 DISPATCH_PORT=$serverport \
    node server/standalone.ts >"$work/server.log" 2>&1 &
  dispatch=$!
  for _ in {1..60}; do curl -s -o /dev/null "http://127.0.0.1:$serverport/" && break; sleep 0.5; done
  # Its booking pages, at its address on this Mac, stand for those people outside reach (link.ts `publicProblem`).
  export DISPATCH_LOCAL_BOOKING=1
fi

# Photon, which suggests places for an event, answers the seed's `places` (photon.mjs), never the real service.
node scripts/demo/photon.mjs $photonport "$seed" >"$work/photon.log" 2>&1 &
photon=$!
export DISPATCH_PHOTON=http://127.0.0.1:$photonport/api/

# The Keychain's identities as the stand-in keeps them (keychain.mjs), never the user's own.
node scripts/demo/keychain.mjs "$seed" "$work/keychain.json"
export DISPATCH_KEYCHAIN_HELPER=$PWD/test/fake-keychain.ts DISPATCH_FAKE_KEYCHAIN=$work/keychain.json
# Spotlight as the stand-in keeps what it is given (test/fake-spotlight.ts), never this Mac's own; and shortcuts.json in
# the backend's data folder, which the Shortcuts actions read, for spotlight() and shortcut() in helpers.js.
export DISPATCH_SPOTLIGHT_HELPER=$PWD/test/fake-spotlight.ts DISPATCH_FAKE_SPOTLIGHT=$work/spotlight.json DISPATCH_SHORTCUTS=1 DEMO_SHORTCUTS=$work/data/shortcuts.json

# The page runs SPEED times as fast as real time (record.cjs): the backend holds a message sent for Undo's seconds as the page counts them.
export DISPATCH_TIME_SCALE=${SPEED:-3}
echo "Starting a headless backend on $port…"
if [[ $fake == 1 ]]; then
  mkdir -p "$work/data"
  TMPDIR="$work/data" DEMO_PORT=$port DEMO_TOKEN=$token DEMO_PROVIDERS=$providers DEMO_AI=http://127.0.0.1:$aiport DEMO_FEEDS=http://127.0.0.1:$feedport DEMO_SEED=${seed:?PROVIDERS=1 needs the driver’s .seed.json} \
    node --import ./scripts/demo/providers/hooks.mjs scripts/demo/providers/backend.mjs >"$work/backend.log" 2>&1 &
else
whisper=none
[[ -n $seed ]] && grep -q '"voice"' "$seed" && whisper=http://127.0.0.1:$aiport
DISPATCH_HEADLESS=1 DISPATCH_PORT=$port DISPATCH_TOKEN=$token DISPATCH_PRINT_TO="$work/saved" DISPATCH_WINDOWS=page DISPATCH_WHISPER=$whisper DISPATCH_SPEECH_HELPER=none npx electron . --user-data-dir="$work/data" >"$work/backend.log" 2>&1 &
fi
backend=$!
for _ in {1..60}; do curl -s -o /dev/null "http://127.0.0.1:$port/" && break; sleep 0.5; done

# A stand-in for the AI provider, answering with the seed's `ai.replies`, so a video never needs a real key.
node scripts/demo/ai-stub.mjs $aiport "$seed" >"$work/ai-stub.log" 2>&1 &
stub=$!

# The seed's `feeds`, served as sites with RSS would be (feeds.mjs), for the backend to follow and fetch.
node scripts/demo/feeds.mjs $feedport "$seed" >"$work/feeds.log" 2>&1 &
feedsite=$!

[[ $fake == 1 ]] || DEMO_PORT=$port DEMO_TOKEN=$token DEMO_IMAP=$imap DEMO_SMTP=$smtp DEMO_CALDAV=http://localhost:$dav/ DEMO_LDAP=ldap://localhost:$ldap DEMO_AI=http://127.0.0.1:$aiport DEMO_FEEDS=http://127.0.0.1:$feedport DEMO_SEED=$seed node scripts/demo/seed.mjs

echo "Recording ${driver:t}…"
DEMO_URL="http://127.0.0.1:$port/?token=$token" DEMO_PROVIDERS=${fake:+$providers} DEMO_DOCKER=$name DEMO_IMAP=$imap DEMO_SMTP=$smtp DEMO_DAV=http://localhost:$dav/ DEMO_LDAP=ldap://localhost:$ldap DEMO_FEEDS=http://127.0.0.1:$feedport DEMO_SERVER=${dispatch:+http://127.0.0.1:$serverport} DEMO_SERVER_TOKEN=${dispatch:+$servertoken} DEMO_DRIVER=$driver DEMO_REMINDERS="$work/reminders.json" DEMO_FRAMES="$work/frames" DEMO_SAVES="$work/saved" DEMO_SHOTS=${SHOTS:+${SHOTS:A}} DEMO_THEME=${THEME:-} DEMO_SYSTEM=${SYSTEM:-} DEMO_MEDIA=${MEDIA:-} DEMO_SCALE=${SCALE:-} DEMO_WIDTH=${WIDTH:-} DEMO_HEIGHT=${HEIGHT:-} DEMO_SPEED=${SPEED:-} DEMO_CUTS=${CUTS:-} \
  npx electron scripts/demo/record.cjs 2>&1 | grep -v deprecated

scripts/demo/encode.sh "$work/frames" "$out"

[[ $fake == 1 ]] && { echo "Contacts saved at Google and Microsoft:"
curl -s "http://127.0.0.1:$providers/created" | node -e '
  let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
    const list = JSON.parse(s)
    if (!list.length) console.log("  none")
    for (const c of list) console.log(`  ${c.provider} ${c.account}: ${c.name} <${c.email}>${c.organization ? `, ${c.organization}` : ""}`)
  })'; }
[[ $fake == 1 ]] && { uploaded=$(curl -s "http://127.0.0.1:$providers/uploaded")
[[ $uploaded != '[]' ]] && { echo "Files put in Drive and OneDrive:"; echo "$uploaded" | node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => JSON.parse(s).forEach((f) => console.log(`  ${f.email}: ${f.name}, ${f.bytes} bytes, ${f.link}`)))'; }; }

[[ $fake == 1 ]] || { echo "Mail that reached Mailpit:"
curl -s "http://127.0.0.1:$web/api/v1/messages" | node -e '
  let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
    for (const m of JSON.parse(s).messages.reverse())
      console.log(`  to ${[...(m.To ?? []), ...(m.Cc ?? [])].map((t) => t.Address).join(", ")}:"${m.Subject}", ${m.Attachments} attachment(s): ${m.Snippet.slice(0, 70)}`)
  })'; }
[[ -n $dispatch ]] && { echo "What the Dispatch server holds:"
curl -s -H "x-dispatch-token: $servertoken" "http://127.0.0.1:$serverport/api/accounts" | node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => console.log(`  accounts: ${JSON.parse(s).map((a) => a.email).join(", ") || "none"}`))'
curl -s -H "x-dispatch-token: $servertoken" "http://127.0.0.1:$serverport/api/link/jobs" | node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => console.log(`  jobs: ${JSON.parse(s).map((j) => `${j.kind} at ${j.at}`).join(", ") || "none"}`))'; }
web_asked=$(curl -s "http://127.0.0.1:$feedport/web/requested")
[[ $web_asked != '[]' && -n $web_asked ]] && { echo "Images mail loaded from the web (feeds.mjs):"; echo "$web_asked" | node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => JSON.parse(s).forEach((p) => console.log(`  ${p}`)))'; }
[[ -d "$work/saved/Downloads" ]] && { echo "Files saved in Downloads:"; ls -1 "$work/saved/Downloads" | while read -r f; do echo "  $f"; done; }
echo "Video: $out"
echo "Stills: ${out:r}-sheet.jpg"
