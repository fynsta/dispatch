# Where things are

How the code is laid out, so a session knows where to look. For a particular feature, search for its route, command
or component by name. A new area or a folder that moves updates this map in the same commit.

## The three parts

- `main.js`: the Electron app: windows, `mailto:` and `dispatch:` links; `desktop/` its parts on their own,
  `menu.js` the menu bar and the keys it takes, `notify.js` the notifications of mail, events, tasks and alerts, and
  `icons.js` their icons (someone's picture or initials, an event's day, a task's tick),
  `print.js` printing and PDFs. The keyboard shortcuts, which the menu and the window both run, are listed once in
  `server/keys.js`, with their places and default keys; `ui/src/keys.ts` reads keys as they are pressed and shows them.
- `server/`: the local HTTP server (`index.js`, `startServer`), which holds the accounts, talks to the mail, calendar
  and contact servers and keeps the copy of mail. The UI listens to its `/api/events` stream. What the API carries is
  typed once, for both: the events in `events.d.ts`, and each area's routes, what they are given and answer, in
  `api/<area>.d.ts` (`api/routes.d.ts` says how); `scripts/check-api.mjs`, in `npm run typecheck`, checks the server's
  side. `standalone.js` runs the same server on a server of its own (`Dockerfile`, `compose.yaml`, `deploy/`). It
  imports nothing of Electron's: what runs it gives `startServer` its data folder and secrets (`platform.js`).
- `ui/src/`: the React UI. `App.tsx` puts the screen together; `app/` holds its hooks, one per part of the screen
  (the list, triage, the composer, keys, the palette's commands, server events), and everything else in this paragraph
  but `api.ts`, `styles` and `locales`. The hooks read what they share from the providers `data.tsx` (what the server
  keeps), `screen.tsx` (overlay, undo), `view.tsx` (view, search) and `listing.tsx` (the list, the conversation read).
  `sections.ts` lists the window's sections, Mail, Calendar, Tasks, People and Feeds, which the rail
  (`components/Rail.tsx`), the keys, the palette, the window links and the key bar go to; `badges.ts` says what each
  shows on the rail, and `sidebars.tsx` which sidebar each has, all made of `components/SideNav.tsx`'s rows and groups.
  Each section's title, what is done to what is picked in it, its controls and its search go in the window's one head
  through `components/SectionHead.tsx`; Tasks and People search what they list with `components/FindField.tsx`.
  App hands `commands.tsx`, `overlays.tsx` and `layout.tsx` one `scope` (typed in `scope.ts`): its hooks' results, each as an area, and what it works out of them. `api.ts` calls the routes (`call`) and
  names their types for the window; `styles.css` and `styles/` style it; `locales/` holds the translations.

A feature usually spans a route in `server/routes/` (a file per area) and its line in `server/api/<area>.d.ts`, a
module in its area's folder in `server/`, a `call` from the UI, and a component or a hook in `ui/src/app/`. A route's
name, as `'PATCH /api/tasks/:id'`, is written the same in all three: grep for it.

## By area

Server and UI have a folder per area, under `server/` and `ui/src/`:

- `mail/`: IMAP, sending, sync, search, the outbox, later, filters, splits, templates, unread counts; in the UI the list, the reader,
  the sidebar and toolbar. The window shows the bookings mail carries (below) as flight stubs (`ui/src/mail/Flights.tsx`)
  and the one card of `Booked.tsx`. `flightChanges.js` says what became of a message's flights as later mail says
  (moved, renumbered, cancelled), from what each message says of flights, kept with the copy of mail by
  `cacheFlights.js`. `booked.js` goes the other way: the mail
  that booked an event, which the event shows as `MailCard` (`ui/src/components/`), as a task shows its mail; which
  message booked which event is kept once found, in `calendar/links.js`, with a stay's times to check in and out, which
  the views draw as well (`withStayTimes` in `ui/src/calendar/calendar.ts`).
  `languages.js` detects the mail's languages and selects the fallback patterns in `vocabulary.js`; `dates.js` supplies
  locale month names. `quoting.js` shares quote boundaries between the reader, drafts and AI; `forwarded.js` finds the mail a forward passes on and its header, which the reader shows as a card (`ui/src/mail/forwards.tsx`); `addresses.js` what an
  address is, for the server and every field in the window that takes one.
- `bookings/` (server): what mail books, which mail shows and calendar names events by. `flights.js`, `itineraries.js`
  and `passes.js` (Wallet boarding passes) read the flights, checked against the airports and airlines in `data/`
  (`scripts/update-flight-data.mjs`); `hotels.js` hotel stays, `trains.js` trains, `reservations.js` tables, tickets and
  appointments, with what reading them shares in `bookings.js`. `markup.js` reads the schema.org items all of them find.
- `compose/` (UI): the composer, its editor, drafts, addresses.
- `accounts/` (server): accounts, signing in to Google and Microsoft, their APIs, send-as addresses.
- `calendar/`: calendars, iCalendar, invitations, availability and booking; `freebusy.js` when an event's guests are
  busy, which the editor shows in `GuestTimes.tsx`; `writing.js` changes events in the copy
  first and queues them for their server, `reading.js` reads an event, its meeting link and search from it; `rrule.js`
  reads a repeat rule into its parts and writes it back, for the server and the UI alike; `data/` holds Outlook's Windows zone names in IANA's
  (`scripts/update-windows-zones.mjs`). `birthdays.js` is the Birthdays calendar, made from the contacts' birthdays as
  a source beside accounts and subscriptions. `invite.js` reads and writes what mail carries of invitations (iMIP), and
  `proposals.js` what became of a guest's proposal of another time, and the free times to propose (with booking's
  `availability.js`). In the UI, `Events.tsx` holds what is done to events and the dialogs that ask,
  `QuickEvent.tsx` the one-line event, `EventEditor.tsx` the editor with its fields in `editorFields.ts`,
  `EventFiles.tsx` the Drive and OneDrive files an event links to, and `eventDrafts.ts` what they share; `Invite.tsx` the cards above a message about a meeting, `NewTime.tsx` proposing
  another time from one, picked with the editor's `DatePicker` and `TimePicker`, and `meetingTimes.ts` how they say a meeting's time.
- `tasks/`: tasks, their providers and Apple's Reminders; `syncing.js` keeps the accounts' lists in step, `waiting.js`
  queues changes for their servers, `files.js` holds a task's files.
- `contacts/` (server), `people/` (UI): address books, CardDAV, LDAP, the person panel, groups; `writing.js` queues
  blocking, saving, editing and groups for their accounts, behind what the windows show at once. `person.js` says who
  someone is and whom you owe an answer; `save-contact.js` writes contacts and Google's labels, `vcard.js` CardDAV's
  cards. `details.js` is what a contact holds besides (phone numbers, postal addresses, birthday, websites, a note) and
  its rules, for the server and the UI alike; `contactfields.js` reads and writes them as Google and Outlook keep them.
  In the UI, `app/usePeople.tsx` holds People's state and keys, `app/useGroups.ts` what changes groups, and `people/` the
  list, the panel and its parts in People (`PersonInPeople.tsx`, `PeoplePicked.tsx`, `EditContact.tsx` with
  `EditDetails.tsx`, and `ContactFacts.tsx`, the details in the panel).
- `feeds/` (server): feeds.
- `trust/` (server): phishing, lookalikes, PGP, S/MIME; `trust/data/` is generated by `scripts/update-*.mjs`.
- `ai/`: AI providers, Ask, summaries, translating, writing; in the UI the views that show them: Ask your mail, the
  conversation's ⌘J panel and its suggested tasks, a translation, and Write with AI's line in the composer. Settings →
  AI stays in `settings/`.
- `voice/`: dictation.
- `settings/` (UI): Settings and its sections, the welcome, About.
- `components/` (UI): what any part uses: menus, dialogs, the palette, tours, tooltips, date and time pickers,
  avatars, and the switches and choices settings are made of (`Controls.tsx`).

What the app as a whole runs on stays at the top of `server/` and `ui/src/`, such as `server/store.js`, which opens
every SQLite file and brings it to its version, and `server/files.js`, which reads and writes the app data's JSON files
(`settings.json`, `accounts.json`, …), each kept by the module it is about: `settings.js` the settings, `secrets.js` the
passwords and keys, `accounts/accounts.js` the accounts, `mail/mute.js` the muted conversations, and so on. What a module
keeps by an account's ID goes when the account does through `forget.js`'s `onForget`. `server/queue.js` is the one queue every area's copy-first changes wait
in for their server (docs/COPY-FIRST.md); each area keeps what waits beside its copy. `server/scheduler.js` starts every
loop that runs while the server does (`every`, and `retrying` for one that waits longer each time), so closing it is one
`stopAll`; use it in place of `setInterval` or a chain of `setTimeout`s.
`server/arrivals.js` watches every account's inbox and tells of new mail (the window, notifications, the unread counts).
The rest of the top of `server/`, by what it is for:

- `link.js` (with `routes/link.js` and `routes/later.js`): this Mac linked to a Dispatch server of its own, which runs
  the snoozes, sends and reminders while the Mac sleeps; `sealing.js` keeps that server's secrets.
- On the Mac: `handoff.js` (Handoff), `spotlight.js` (mail in Spotlight), `shortcuts.js` (what Shortcuts actions
  read), `reminding.js` (events' reminders), `notifications.js` and `notified.js` (which mail notifies, and taking
  those notifications back), `tones.js` (their sounds, made by `scripts/tones.mjs` into `ui/public/sounds`), `updates.js` (updating on Windows and Linux), `report.js` (Report a Bug).
- What every area uses: `words.js` (the server's own text, with `system.js` for "this Mac"), `colors.js` (the colors
  of accounts, calendars, task lists and people, and people's initials, for the window and notifications' icons), `dav.js` (WebDAV for
  CalDAV and CardDAV), `reach.js` (which accounts' servers can't be reached now), `public-only.js` (addresses from mail or a site reach only the internet), `settings-file.js`
  (settings exported to another Mac), `stalls.js` (what held the main process up), `log.js`.

## Tests

Every module has its test beside it (`x.test.js`, `X.test.tsx`; `x.servers.test.js` against Dovecot and Mailpit).
The whole window's tests are `ui/src/App*.test.tsx`, the server's `server/index*.test.js`, the Electron app's
`main.test.js`. `test/` holds what they share and the stand-ins (`fake-*`, `backend.js`, `servers.sh` for Docker), and
`flights/` and `hotels/`, real travel mail made anonymous, with the flights or stays each must read
(`server/bookings/flights.mails.test.js`, `hotels.mails.test.js`), `trains/`, `restaurants/`, `tickets/` and
`appointments/`, mail laid out as their senders lay it out, with what each must read (`trains.mails.test.js`,
`reservations.mails.test.js`), and `codes/`, real mail with the one-time code it brings
or none (`server/mail/codes.mails.test.js`). `scripts/mail-fixtures.mjs` makes such fixtures from a copy of the cache.

## Around the app

- `native/`: Swift helpers for the Mac (Keychain, Reminders, Spotlight, Shortcuts, speech).
- `raycast/`: the Raycast extension.
- `site/`: the website and the reference, deployed by `.github/workflows/deploy-site.yml`.
- `scripts/`: packaging (`package.sh`, `harden-mac.sh`), deploying the server, the test runner, and `demo/` for
  videos and screenshots (see AGENTS.md). For reviewing the architecture: `imports.mjs` (the import graph, its cycles,
  and who imports a module's names) and `frozen-reads.mjs` (where server code may change what `files.js` read in place).
- `docs/`: designs of the larger parts and plans for later ([PLANS.md](docs/PLANS.md)); `design/`: mockups.
- `LICENSE` (AGPL-3.0-or-later) and `NOTICE`.
