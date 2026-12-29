# Dispatch

A keyboard-first mail client for the Mac, Windows and Linux, for Gmail, Microsoft 365 and any IMAP host. What it does,
every shortcut and every command, is in the [reference](https://dispatch.fynnstarke.com/reference.html) (`site/reference/`).

This README is for working on it. Electron (`main.ts`) runs a local server (`server/`: [ImapFlow](https://github.com/postalsys/imapflow),
[Nodemailer](https://nodemailer.com), [mailparser](https://github.com/nodemailer/mailparser)) behind a React UI (`ui/`).
[MAP.md](MAP.md) lays out how the code is organised, [AGENTS.md](AGENTS.md) how to work here, and the files in `docs/`
are designs: [CACHE.md](docs/CACHE.md) the copy of mail on the Mac, [AI.md](docs/AI.md), [CALENDAR.md](docs/CALENDAR.md),
[TASKS.md](docs/TASKS.md), [VOICE.md](docs/VOICE.md), [PERSON.md](docs/PERSON.md), [AVAILABILITY.md](docs/AVAILABILITY.md),
[SERVER-SIGN-IN.md](docs/SERVER-SIGN-IN.md), and [PLANS.md](docs/PLANS.md) for what is next.

## License

Dispatch's original code is copyright Fynn Starke and contributors and licensed under
[AGPL-3.0-or-later](LICENSE), without warranty. Charging for setup, support or hosting is permitted.
Distributions must provide their corresponding source; modified hosted versions must offer it to network users.
Dependencies and source datasets keep their own terms; see [NOTICE](NOTICE).
When deploying a modified version, publish its complete corresponding source (including build instructions) and set
`DISPATCH_SOURCE_URL` to that version's source archive or repository. About Dispatch and the booking pages link to `/source`.

## Sender and link data

The bundled snapshots are regenerated outside message reading:

```bash
node scripts/update-identities.mjs
node scripts/update-confusables.mjs
node scripts/update-lookalike-domains.mjs
```

Review domain additions, removals, references and conflicts before releasing. The identity seed contains Wikidata
entity IDs; it does not invent domains from names. Exact, sourced exceptions live in `server/trust/identity-overrides.ts`.
Identity exemptions expire after 180 days; release refreshed data before then. Generated data ships with the signed
app/release; source hashes identify inputs and do not certify ownership. There is no unsigned remote identity update.

Settings → Advanced → Check links against PhishTank opts into local URL matching. The gzip export downloads at most
twice daily and expires after 24 hours. Compressed JSON measured about 3 MB instead of 30 MB on 25 October 2026;
the size varies with the list. CDN ETags avoid downloading an unchanged snapshot. Both transfer and decoded sizes
are bounded. Set `DISPATCH_PHISHTANK_KEY` on the backend for an operator's own application
key (hourly downloads, four-hour expiry). The key stays out of settings exports and UI responses. Check the provider's
terms for the deployment; no key or feed is bundled. A failed/expired feed is shown as unavailable, never “safe”.
Only the fixed download endpoint and its PhishTank CDN redirect are fetched, never destinations found in mail.

Tracker Radar is optional because its data license includes a noncommercial restriction. After reviewing rights and
an explicit mapping such as `{ "Q2283": "Microsoft Corporation" }` against the selected source revision:

```bash
node scripts/import-ownership.mjs entity_map.json reviewed-mapping.json /path/outside/checkouts/ownership.json licensed SOURCE_COMMIT
```

Use `noncommercial` instead of `licensed` only if that use satisfies the source's terms. Set
`DISPATCH_OWNERSHIP_FILE` to the resulting local file outside the checkout. It expires after 90 days and is not an input to the build.
No corporate-parent chain or shared hosting suffix grants an exemption. This is reported ownership, not a declaration
of authorized mail senders. Free distribution alone does not resolve the noncommercial restriction.

OpenPhish/URLhaus require separate access/terms work; Google Web Risk requires an operator's paid account and a privacy
choice. None is silently queried. [PHISHING-SOURCES.md](docs/PHISHING-SOURCES.md) records the source-by-source decisions.

## Set up

Node at the version in `.tool-versions`, Electron's, which has `node:sqlite` (`asdf install` installs it), and, for the
server tests and demo videos, Docker. Raise it, and the Dockerfile's, with Electron.

```bash
npm install
```

Google and Microsoft sign-in need the app registered with each once. The IDs go in
`~/Library/Application Support/Dispatch/oauth.json`:

```json
{ "google": { "clientId": "…", "clientSecret": "…" }, "microsoft": { "clientId": "…" } }
```

Without it, other IMAP hosts still work with a password.

### Google

In the [Google Cloud console](https://console.cloud.google.com), create a project and open *Google Auth Platform*.

- *Data access*: add the scopes
  - `https://mail.google.com/`, mail;
  - `https://www.googleapis.com/auth/gmail.settings.basic`, changing the auto-reply, filters and signatures (restricted);
  - `https://www.googleapis.com/auth/contacts.readonly` and `…/contacts.other.readonly`, contacts and their pictures;
  - `https://www.googleapis.com/auth/contacts`, saving and changing contacts;
  - `https://www.googleapis.com/auth/calendar.calendarlist.readonly` and `…/calendar.events`, calendars;
  - `https://www.googleapis.com/auth/calendar.events.freebusy`, when guests are busy;
  - `https://www.googleapis.com/auth/tasks`, Google Tasks;
  - `https://www.googleapis.com/auth/drive.metadata.readonly`, the names of Drive files pasted as links and who may open them (restricted);
  - `https://www.googleapis.com/auth/drive.file`, files too large to send put in Drive and linked to.
- *APIs & Services → Library*: enable the Gmail API (sending and settings), People API, Calendar API, Tasks API and Drive API.
- *Clients*: create a *Desktop app* client and copy its ID and secret.
- *Branding*: a homepage and privacy policy on a domain you own, the domain under *Authorized domains*. `site/` has
  both, served at [dispatch.fynnstarke.com](https://dispatch.fynnstarke.com/).
- *Audience*: publish the app. Unpublished, Google ends every sign-in after seven days; published but unverified, it
  warns at sign-in and allows 100 accounts.

### Microsoft

In the [Entra admin center](https://entra.microsoft.com), *App registrations → New registration*, for accounts in any
organisational directory and personal Microsoft accounts.

- Redirect URI `http://localhost/oauth/callback` on the *Mobile and desktop applications* platform.
- Delegated Microsoft Graph permissions, asked for at sign-in: `IMAP.AccessAsUser.All`, `Mail.Send`,
  `MailboxSettings.ReadWrite`, `Mail.ReadBasic`, `Mail.ReadWrite` (reporting junk), `Files.Read.All`, `Files.ReadWrite` (files too large to send, put in
  OneDrive), `offline_access`, `openid`, `email`, `profile`.
- Asked for later or allowed by an admin apart: `ProfilePhoto.Read.All` (pictures), `User.Read.All` (colleagues'
  titles), `Contacts.Read` and `Contacts.ReadWrite` (People, Save to contacts), `Calendars.ReadWrite`,
  `Mail.Read.Shared` and `Mail.Send.Shared` (shared mailboxes, asked for when the first is added),
  `Calendars.ReadWrite.Shared` (their calendars), `People.Read`
  (the organisation's groups and distribution lists, suggested as recipients), `GroupMember.Read.All` and
  `User.ReadBasic.All` (who is in those groups, which an admin allows).

Mail is read over IMAP and sent through Graph, so mailboxes need IMAP but not SMTP AUTH. Most organisations need their
admin to approve the app once: `https://login.microsoftonline.com/<domain>/v2.0/adminconsent` with `client_id`,
`redirect_uri=http://localhost/oauth/callback` and `scope`.

## Run

```bash
DISPATCH_TOKEN=$(openssl rand -hex 16) npm run backend   # the server alone, no window
npm run dev                                             # the UI with hot reload on http://localhost:5173/?token=<the token>
npm start                                               # the whole app
```

Give a backend you try things in a data folder of its own with `--user-data-dir=<folder>`, or it shares the installed
app's accounts. `test/servers.sh start` runs Dovecot (IMAP on `localhost:31143`, any address, password `pass`) and
Mailpit (SMTP on `localhost:31025`, its inbox on [localhost:31080](http://localhost:31080)) to add as an account;
`test/servers.sh stop` removes them.

The log is `~/Library/Application Support/Dispatch/logs/dispatch.log` (the previous 5 MB in `dispatch.old.log`), also
printed to a terminal the app was started from. It starts with the version and commit. `DISPATCH_DEBUG=imap,smtp`
logs the conversation with the mail servers too, without passwords or message content. `DISPATCH_DEBUG=ai`, and any
build that isn't packaged (`npm start`), logs what Ask (⌘J) and `?` search were asked, each search the AI tried with
how many messages and events it found, and the searches it kept (`TRACE ai:` lines):

```bash
DISPATCH_DEBUG=imap,smtp ~/Applications/Dispatch.app/Contents/MacOS/Dispatch
```

The `dispatch` command (`server/cli.ts`, `bin` in package.json) is plain Node, run as it is: `npm link` puts your checkout's
on the PATH. Help → Install Command Line Tool writes a script into `~/.local/bin` (or `/usr/local/bin`, or WindowsApps)
that runs `dist/cli/cli.js`, the command built into one file, with Node, and on a Mac or Linux without Node with the app
itself, `Dispatch --cli …`, which takes half a second longer. Packaged with an asar, `cli.js` stays unpacked beside it for
Node (`asarUnpack`). It finds the running app by `cli.json` in the data folder, which a headless backend writes with
`DISPATCH_CLI=1`, or by `DISPATCH_URL` and `DISPATCH_TOKEN`, so `DISPATCH_URL=http://localhost:4517 DISPATCH_TOKEN=…
dispatch unread` also drives a standalone server.

## Test

```bash
npm test                                  # unit tests (vitest), against stand-ins for Electron, the servers and the backend
npm test -- ui/src/compose/Composer.test.tsx      # some files only
npm run typecheck                         # the UI's types
npm run test:servers                      # the backend against Dovecot and Mailpit in Docker
```

CI (`.github/workflows/ci.yml`) runs the tests on Windows and Linux each night on `main`, for a version tag, or when started with `gh workflow run ci.yml --ref main`.

The offline lookalike-domain snapshot is regenerated with `node scripts/update-lookalike-domains.mjs`. The script pins
its source revisions; update Chromium's revision there to refresh it, then review the data diff and run
`npm test -- server/trust/domains.test.ts server/trust/phishing.test.ts`. The generated `server/trust/data/domain-data.js` carries the source
URLs, input hashes and licenses into desktop packages and the server bundle. Chromium's list is a popularity list,
not evidence of ownership or safe mail. Related Website Sets stopped accepting submissions in 2025; that frozen
snapshot only avoids mismatches between explicitly listed sites. Neither list bypasses authentication failures.
The existing brand rules remain a partial heuristic; no ownership registry covers every sender. No sender lookup
is sent to those sources when reading mail.

## Show a change on video

A change that shows in the app is filmed doing what it should, headlessly, against test servers:

```bash
scripts/demo/run.sh scripts/demo/examples/forgotten-attachment.js
```

It writes `demos/<driver>.mp4` and a contact sheet. A driver for a new feature goes in `scripts/demo/examples/`;
[AGENTS.md](AGENTS.md#prove-your-work-with-a-video) has the helpers, seeds and options. `scripts/demo/examples/site-screens.js`
with `SHOTS=<folder>` retakes the website's screenshots.

## Package

```bash
npm run package           # installs ~/Applications/Dispatch.app
npm run package:mac       # the same app zipped in dist/installers, with how to open it
npm run package:windows   # an installer in dist/installers
npm run package:linux     # an AppImage and a .deb in dist/installers
```

Electron runs `dist/main/main.js`, which `npm run build` bundles with Rolldown (`rolldown.config.ts`) from `main.ts` and
`server/process.ts` with every library they use, so installers carry no `node_modules`; `npm start` and
`npm run backend` build it first.

The Mac build needs Xcode's command line tools for its helpers (`npm run helpers`) and takes whisper.cpp's
`whisper-server` from `vendor/whisper/` where one is built there. It is signed with your Apple Development certificate
if you have one, else ad hoc, after which macOS asks for the login keychain password on every build. The zip isn't
notarized, runs only on Macs of the same architecture and doesn't update itself.
CI builds every installer too, the Mac zip for Apple silicon, keeps them for a week, and signs none. They carry
`vendor/oauth.json`, which CI writes from the repository's `OAUTH_JSON` secret (`gh secret set OAUTH_JSON < oauth.json`),
so they sign in to Google and Microsoft with no setup. A Mac build made here carries yours from Application Support
where there is no `vendor/oauth.json`, and stops where there is neither.

## Release

Raise `version` in `package.json`, commit, and push a tag `v<version>`, such as `v0.3.0`. CI makes a GitHub release of
the installers with the `latest*.yml` files installed apps update from (`server/system/updates.ts`), and the website's
download page links to the newest. A Mac build can't update itself until it is signed with a Developer ID and notarized.

The website is `site/`; pushing it to `main` deploys it.

## Deploy a Dispatch server

The [reference](https://dispatch.fynnstarke.com/reference/server.html) has the steps for users. In short, with Docker:

```bash
openssl rand -base64 32 > dispatch.key && chmod 600 dispatch.key
docker compose up -d
docker compose exec dispatch cat /data/token   # the token to link with
```

`compose.yaml` keeps the data in a volume and the key apart as a Docker secret; set `TZ`. It listens on that machine
alone: reach it over Tailscale or a proxy with HTTPS that passes on only `/api/link`, `/api/events` and `/book`
(`deploy/nginx.conf`). `DISPATCH_TRUST_PROXY` names the proxy whose `X-Forwarded-For` and `X-Forwarded-Proto` the server
goes by (Express's `trust proxy`: addresses, subnets, `loopback`, `uniquelocal`); `compose.yaml` and
`deploy/dispatch-server.service` set it, and without it nobody's is taken.

`DISPATCH_UI=1` serves the app's page too (`compose.yaml`, or the `Environment` line of the service); behind nginx,
also uncomment the page's lines in `deploy/nginx.conf`. Sign in there with the server's token. Signing in is refused
over plain `http://`, except on the machine itself without Docker, so give the page an `https://` address. A browser
stays signed in until it signs out or goes 30 days unused (`server/browsers.ts`).

### Without Docker

On a Linux server with Node 22.15 or later, nginx and certbot, once, as root:

```bash
useradd --system --home /var/lib/dispatch --shell /usr/sbin/nologin dispatch
install -d -o dispatch -g dispatch -m 700 /var/lib/dispatch
install -d -o root -g dispatch -m 750 /etc/dispatch
(umask 027; openssl rand -base64 32 > /etc/dispatch/dispatch.key) && chgrp dispatch /etc/dispatch/dispatch.key
```

Copy `deploy/dispatch-server.service` to `/etc/systemd/system/` (set `TZ`) and `deploy/nginx.conf` to
`/etc/nginx/sites-available/dispatch-server` (set `server_name`), link it into `sites-enabled`, then:

```bash
nginx -t && systemctl reload nginx
certbot --nginx -d <its address> --redirect
systemctl enable dispatch-server
```

`scripts/deploy-server.sh <ssh host>` then builds the server and its page, copies them to `/opt/dispatch-server` and
starts it, after every change. The token is in `/var/lib/dispatch/token`.
