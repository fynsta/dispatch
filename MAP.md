# Where things are

What each folder is for. List a folder to find its files: they are named for what they do. A folder that is added or
moves updates this map in the same commit.

## How a feature runs through the code

A feature is usually a route in `server/routes/<area>.ts`, listed once as schemas in `server/api/<area>.ts`, a module in the
area's folder under `server/`, a `call('PATCH /api/tasks/:id', …)` from `ui/src/`, and a hook or component in the
area's folder there. The route's name is written the same everywhere: grep for it. Server and UI folders share names
by area (`mail/`, `calendar/`, `tasks/`, …). A module the server and the window both need lives in `server/` and
imports nothing of the server's own. In the window only `App.tsx` and `main.tsx` import from `app/`, and what every
part uses, the top of `ui/src/` and `components/`, imports nothing of a section's folder either; `npm run typecheck`
checks both (`scripts/checks/imports.mjs layers`).

## One way to do each

Use these rather than writing another:

- Keyboard shortcuts: listed once in `server/keys.ts` (ids, places, default keys); what each does is in
  `ui/src/app/actions.ts` by the same id, which keys, the palette and the menu bar look up.
- Loops and timers: `server/scheduler.ts` (`every`, `after`, `retrying`, `pause`), never `setInterval` or `setTimeout`, which `npm run typecheck` refuses (`scripts/checks/timers.mjs`); work that must not overlap for one account: its `inTurns`.
- Changes made to the copy first and sent to a server later: `server/queue.ts`, each area's in a `waitingTable` of its
  store (docs/COPY-FIRST.md).
- SQLite files: `server/store.ts` (`lazyStore`, `inTransaction`); JSON files in the data folder: `server/wholeFile.ts`.
- What is kept by account: dropped with `onForget` and renewed with `onSignedInAgain` (`server/forget.ts`).
- Moving or labelling mail: `server/mail/moving.ts`, with what follows a move registered through `onMoved`.
- How Gmail, Microsoft and other IMAP hosts differ: `providerOf(account)` in `server/mail/providers.ts`, also in the
  window, rather than an account's kind.
- Deleting a file from its message: `deleteFiles` in `server/mail/deletedfiles.ts`; saving a message to a folder: `saveInto`
  in `mail/saving.ts`.
- Reading a message: `readMessage` in `server/mail/reading.ts`; what the copy of mail answers: `mail/cacheReading.ts`.
- Searching mail: `mail/searching.ts`, first the copy (`mail/cacheSearch.ts`), then the server.
- An account's filters: `server/mail/mailbox.ts`, kept as Gmail's filters (`mail/gmailFilters.ts`), Outlook's rules
  (`mail/graphRules.ts`), a Sieve script (`mail/sieveScript.ts`) or Dispatch's own rules (`mail/rules.ts`).
- Requests to other servers: `fetchFrom` in `server/net/reach.ts`; to Google's and Graph's APIs: `askGoogle` and
  `askGraph` in `server/accounts/apis.ts`.
- The search language every section searches with: `server/query.ts`; how well what it finds answers a search:
  `server/relevance.ts`.
- The server's own text: `server/text/words.ts`; text both sides say is marked with `phrase` (`server/text/i18n.ts`).

## The app

| Folder | What it holds |
| --- | --- |
| `main.ts`, `desktop/` | The Electron app: windows, menu bar, tray, notifications, printing, links, starting the server in its own process |
| `server/` | The local server: what the whole app runs on (store, queue, scheduler, settings, events, search language, keys), and who may call it (`authorizing.ts`: the token, and the browsers signed in with it, `browsers.ts`) |
| `server/api/` | The route contracts as schemas, one file per area, with the classes of what they carry (`Occurrence`, `CalendarEvent`, `Task`, `TaskList`, `Folders`); `contract.ts` what they are made with, `person.ts` and `bookings.ts` what several areas share; `server/events.ts` the events |
| `server/routes/` | The HTTP routes, one file per area |
| `server/accounts/` | Accounts, signing in to Google and Microsoft, requests to their APIs |
| `server/mail/` | IMAP, the copy of mail (mail.db), sync, sending, drafts, the outbox, filters, folders, quoting, threading |
| `server/bookings/` | What mail books (flights, hotels, trains, buses, reservations) and its data |
| `server/calendar/` | Calendars, CalDAV and Graph, iCalendar and importing it, invitations, repeats, availability, booking pages |
| `server/tasks/` | Task lists: CalDAV, Google, To Do, Apple's Reminders |
| `server/contacts/` | Address books, CardDAV, LDAP, importing vCards, groups, pictures, duplicates |
| `server/feeds/` | Feeds: following, fetching, OPML, articles |
| `server/trust/` | Phishing, lookalikes, authentication results, trackers, PGP, S/MIME |
| `server/ai/` | AI providers, Ask, summaries, writing |
| `server/voice/` | Dictation and its providers |
| `server/translation/` | Translating messages: Apple's or AI's, cached |
| `server/system/` | The computer's services: native helpers, Spotlight, Shortcuts, Handoff, notifications, reminders, updates |
| `server/text/` | Reading and writing text for every area: words and i18n, languages, dates and zones, HTML, MIME, addresses |
| `server/net/` | Reaching other servers: fetching, DAV, reachability, public-only addresses |
| `server/extensions/` | Serving extensions to the window |
| `ui/src/` | The React window; at the top what every part uses (`App.tsx`, `api.ts`, keys, times, files, appearance) |
| `ui/src/undoing.ts`, `ui/src/calendar/eventUndo.ts` | What Undo puts back: how a change says it can be undone or can't; which changes to events can, and how |
| `ui/src/app/` | App's hooks, one per part of the screen, the actions behind keys and palette, layout, tours |
| `ui/src/components/` | Shared pieces: dialogs, menus, the palette, pickers, cards, toolbars, controls |
| `ui/src/list/` | The entry list every section's list is made of |
| `ui/src/search/` | The search field, results, suggestions, saved searches |
| `ui/src/mail/` | The reader, message cards, the file viewer |
| `ui/src/compose/` | The composer and its hooks |
| `ui/src/compose/editor/` | The text editor: its schema, reading and writing Markdown, formats, tables, links, pasting |
| `ui/src/calendar/`, `ui/src/tasks/`, `ui/src/people/` | Their sections, editors and menus |
| `ui/src/ai/`, `ui/src/voice/`, `ui/src/extensions/` | The window's side of those areas |
| `ui/src/settings/` | Settings, one file per section, the welcome, About, the server page's sign-in (`SignIn.tsx`) |
| `ui/src/menubar/` | The menu bar's popover |
| `ui/src/styles/`, `ui/src/locales/` | Styles; translations |
| `extensions/` | Extensions that come with Dispatch; `dispatch.d.ts` their API |

## Around the app

| Folder | What it holds |
| --- | --- |
| `test/` | What tests share: stand-ins (`fake-*`), the backend, Docker servers, and mail fixtures by kind |
| `scripts/` | What a person or `npm run` starts, and nothing else: packaging, data updates (`update-*.mjs`), `checks/` that `npm run typecheck` runs, and `demo/` for videos and screenshots (`run.sh` and its drivers) |
| `tools/` | What those scripts use: at the top, the checks' (parsing, listing and resolving modules), the data updates' and the turns test runs and demos take (`turn.mjs`); `demo/` the demos' (the driver helpers, seeding, the recorder, Google's and Microsoft's stand-ins) |
| `native/` | Swift helpers for the Mac and the Shortcuts actions |
| `raycast/` | The Raycast extension |
| `site/` | The website and the reference |
| `deploy/`, `Dockerfile`, `compose.yaml` | Running the server on a machine of its own (`server/standalone.ts`) |
| `docs/` | Designs of the larger parts and plans |
| `design/`, `assets/` | Mockups; icons and images |

Tests sit beside their module (`x.test.ts`; `x.servers.test.ts` against Dovecot and Mailpit).
