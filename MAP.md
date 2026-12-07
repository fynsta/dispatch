# Where things are

How the code is laid out, so a session knows where to look. For a particular feature, search for its route, command
or component by name. A new area or a folder that moves updates this map in the same commit.

## The three parts

- `main.ts`: the Electron app, which Electron runs bundled with `server/process.ts` into `dist/main` (`rolldown.config.ts`):
  windows, `mailto:` and `dispatch:` links; `desktop/` its parts on their own,
  `menu.ts` the menu bar and the keys it takes, `windows.ts` what the main and draft windows open with, `notify.ts` the notifications of mail, events, tasks and alerts, and
  `icons.ts` their icons (someone's picture or initials, an event's day, a task's tick),
  `menubar.ts` the icon in the menu bar (the tray, off the Mac) with its unread count and popover (`ui/src/menubar/`, listed by
  `server/mail/menubar.ts`),
  `print.ts` printing and PDFs, `demo.ts` what a demo's headless backend does in place of dialogs and windows, `previews.ts` Quick Look and attachments' thumbnails, `session.ts` what pages in the windows may do (permissions, downloads marked as downloaded, pictures) and the microphone, `login.ts` opening at login, `server.ts` the server, which it starts in a process of its own (`server/process.ts`,
  with `server/remote.ts` carrying calls between the two, each of which then answers with a promise). The keyboard shortcuts, which the menu and the window both run, are listed once in
  `server/keys.ts`, with their places and default keys; `ui/src/keys.ts` reads keys as they are pressed and shows them.
  What each does is in `ui/src/app/actions.ts`, by the same IDs, which keys (`app/shortcuts.ts`), the palette and the
  menu bar all look up.
- `server/`: the local HTTP server (`index.ts`, `startServer`), which holds the accounts, talks to the mail, calendar
  and contact servers and keeps the copy of mail. `running.ts` starts what runs while it does, an area at a time, and says what follows
  what between them (`relay` sends the windows what an area tells). The UI listens to its `/api/events` stream. What the API carries is
  typed once, for both: the events in `events.d.ts`, and each area's routes, what they are given and answer, in
  `api/<area>.d.ts` (`api/routes.d.ts` says how). The server and the Electron app are TypeScript that
  Node runs as it is, stripping the types (`tsconfig.json` allows only what strips away); `npm run typecheck` checks them
  in strict mode, what they send against those types too. `standalone.ts` runs the same server on a server of its own (`Dockerfile`, `compose.yaml`, `deploy/`). It
  imports nothing of Electron's: what runs it gives `startServer` its data folder and secrets (`platform.ts`).
- `ui/src/`: the React UI. `App.tsx` puts the screen together; `app/` holds its hooks, one per part of the screen
  (the list, triage, the composer, keys, the palette's commands, server events), and everything else in this paragraph
  but `api.ts`, `styles` and `locales`. Triage (`useTriage.ts`) acts on conversations, with Gmail's and Outlook's labels in
  `useLabels.ts`, dragging them in `useMailDrag.ts` and opening the page one points to in `usePages.ts`; what may be done to a conversation and what the list shows of it
  (a draft, an answer, muted) is `mail/threadFacts.ts`, which holds no state. The hooks read what they share from the providers `data.tsx` (what the server
  keeps), `screen.tsx` (overlay, undo), `view.tsx` (the section shown, view, search) and `listing.tsx` (the list, the conversation read); `toast.tsx` holds the
  toast, which only its `ToastLine` reads, so a toast renders nothing else. `app/asking.ts` asks for a name or a colour in the palette (naming, renaming, colouring a folder, list or calendar).
  `sections.ts` lists the window's sections, Mail, Calendar, Tasks, People and Feeds, which the rail
  (`components/Rail.tsx`), the keys, the palette and the window links go to; `badges.ts` says what each
  shows on the rail, `places.ts` where each was left, and `sidebars.tsx` which sidebar each has, all made of `components/SideNav.tsx`'s rows, folding folders and groups. `accountMenu.ts` is what a right-click on an account offers, and `markAllRead.ts` marks places read, with one Undo, for it, folders (`folders.tsx`), All accounts and the feeds.
  Across the top of the main window, `layout.tsx`'s bar holds what every section has: the sidebar's switch, back and
  forward through the places looked at (`useHistory.ts`), search, what is on soon or can't be sent (`StatusChip.tsx`)
  and commands; `panes.tsx` lays out what is under it: the list, the section's page or the reader, and the person and day panels
  beside them. Under the bar, each section's title, what is done to what is picked in it and its controls go in the section's
  head through `components/SectionHead.tsx`, which `toolbars.tsx` lays out: one toolbar across, or in Mail and Feeds one over the list and one over the conversation when
  they show side by side. Each section's page stays on the page while another shows, as Mail's and Feeds' list stays under the conversation open in
  it (`components/Kept.tsx`), so it comes back as it was left.
  A list's entries are conversations, events, tasks and people alike (`list/entries.ts`: the `Entry` type and how they
  rank); `list/useEntries.ts` which one is selected and which are checked, by id, for
  every list; `list/EntryList.tsx` the list itself and the chrome of its rows (`ListRow`), which Mail's conversations,
  Tasks' tasks and People's people fill in; `list/EntryRow.tsx` draws one that isn't a conversation among
  conversations, with the words it is described in there and in the search field's suggestions, and `list/EntryPreview.tsx` shows an event or task selected beside a list as its section does; a person selected there
  gets People's panel, which `usePeople` is given as `previewedPerson`.
  A search's results are Mail's list with what else it found ranked among the conversations, by `app/useMailList.ts`
  as it ranks them: `search/useFound.ts` finds the events, tasks and people, asking a company directory too,
  `search/results.ts` says which kinds each scope shows, `search/useResults.ts` hands Mail's list what was found and
  counts each kind, `search/ResultsHead.tsx` draws the chips above, and
  `search/useFoundWhileTyping.ts` gives the search field's dropdown what the words typed so far find, `search/completions.ts`
  completes the operator or person typed last, and
  `search/SearchesSidebar.tsx` the saved and recent searches beside the results.
  App hands `commands.tsx`, `overlays.tsx`, `layout.tsx`, `list.tsx` and `shortcuts.ts` one `scope` (typed in `scope.ts`): its hooks' results, each as an area (among them the tour taken, `useTour.ts`, files dragged onto the window, `useFileDrop.ts`, the room panels have and the sizes they are dragged to, `useRoom.ts`, the sidebar, `useSidebar.ts`, and going places, `useNavigation.ts`, with searching, `useSearching.ts`, in it), and what it works out of them; each types the part it reads. State that belongs to one part goes in that part's hook, not in App. `api.ts` calls the routes (`call`);
  the window takes the routes' types from `server/api/<area>.d.ts` itself. `styles.css` and `styles/` style it; `locales/` holds the translations.

No module re-exports another's names: each is imported from the module that defines it.

A feature usually spans a route in `server/routes/` (a file per area) and its line in `server/api/<area>.d.ts`, a
module in its area's folder in `server/`, a `call` from the UI, and a component or a hook in `ui/src/app/`. A route's
name, as `'PATCH /api/tasks/:id'`, is written the same in all three: grep for it.

## By area

Server and UI have a folder per area, under `server/` and `ui/src/`:

- `mail/`: IMAP, sending, sync, search, the outbox, later, filters, splits, templates; in the UI the list, the reader
  (`Reader.tsx` the conversation, `MessageBody.tsx` a message's notes and cards above its text, among them `PageLinks.tsx`,
  `SecurityNote.tsx` and `ImagesOff.tsx`, `MailFrame.tsx` the
  sandboxed frame HTML mail shows in, which the composer's quote uses too, and `framePolicy.ts` what it may load), the sidebar and toolbar. On the server, `imap.ts` holds the connections, `connections.ts` checks and forgets an
  account's and closes them all, `watch.ts` idles in each inbox for new mail, `finding.ts` lists and searches folders on
  the server, with `criteria.ts` writing a search as IMAP and Gmail take it, and `relevant.ts` scoring mail for a search by `server/query.ts`'s `relevance`, which the window ranks results by too, `changes.ts` changes messages there (flags, moves, labels, emptying), `importing.ts` imports mail files into a folder, `drafts.ts` keeps drafts
  in Drafts and reads them back, `messages.ts` fetches and parses messages, `folders.ts` lists folders and gives each its role, `folderedits.ts` makes, renames and deletes them, and
  `correspondents.ts` is whom an account writes with most. `cache.ts` keeps the copy of mail, with its labels in
  `cacheLabels.ts` and a reply sent without references joined to the mail its quote names in `cacheQuotes.ts`, and
  `cacheReading.ts` answers what is asked of it (a folder's state, the folders listed, a message by its Message-ID, who
  wrote whom), which is where other areas ask. `sync.ts` keeps the copy current, a folder at a time per account, over
  the connection `syncConnection.ts` holds: `syncFolderChanges.ts` finds what changed in a folder, `syncFailSafeFetch.ts`
  fetches past messages the server fails on, and `syncBeyondHeaders.ts` fills in what else is kept of a message (its
  source, text, HTML, images). `mailKeptSince.ts` is how far back that is kept, from Settings → Advanced. `sources.ts` is where messages come from, each account and
  what other areas add with `addSource`, as the feeds do (a `Source`); `splitQueries.ts` turns the inbox's splits the
  copy can't answer into ones it can, and `cancellations.ts` finds the mail that called off an event;
  `reading.ts` reads a message in full (`readMessage`, which every route that reads one goes through; `shownMessage`
  as the reader shows it, from the copy while its server can't be reached) and finds what the reader shows besides what it says (`enrich`, which asks
  `bookings/inMail.ts` what it books), and `invitations.ts` the invitation or meeting a message is about. `providers.ts` says what sets Gmail, Microsoft and
  other IMAP hosts apart (labels, how mail is sent, who keeps filters…), chosen once by `providerOf(account)`, which the window asks as well rather than an account's kind. `moving.ts` is the one way mail moves or is labelled, whoever does it, and what follows a move (a snooze
  ending, a notification taken back) is registered there by the module it is about (`onMoved`). `outbox.ts` changes the
  copy at once and does the same at the server once it answers, with what each kind of action holds and names in
  `outboxActions.ts`. `sending.ts` is what every
  way of sending shares (what a failed send means, the notice of a sent one, `afterSent`), `outgoing.ts` saves drafts
  and sends now (and deletes drafts until Undo), and `schedule.ts` sends later; `written.ts` is whom the user has written to. The window shows the bookings mail carries (below) as flight stubs (`ui/src/mail/Flights.tsx`)
  and the one card of `Booked.tsx`; `bookingText.ts` has a booking's times (its day and clock, a layover) and writes the notes of their calendar events. `bookings/booked.ts` goes the other way: the mail
  that booked an event, which the event shows as `MailCard` (`ui/src/components/`), as a task shows its mail; which
  message booked which event, and what it says of it, is kept once found, in `calendar/links.ts`, found as sync keeps
  mail as it came (`onOriginals`) and as events that look booked come in; a stay's times to check in and out from it the views draw as well
  (`withStayTimes` in `ui/src/calendar/calendar.ts`).
  `quoting.ts` shares quote
  boundaries between the reader, drafts and AI, `subjects.ts` what a subject's Re: and Fwd: prefixes say, for both sides, and `own.ts` gives what a message says itself, without its quote; `forwarded.ts` finds the mail a forward passes on and its header, which the reader shows as a card (`ui/src/mail/forwards.tsx`); `quotedmail.ts` reads the earlier mails out of a reply's quote, which the reader shows as messages of their own where the conversation lacks them (`ui/src/mail/quoted.ts`, whose bodies `bodies.ts` makes from the reply's). The window fetches bodies (`bodies.ts`) and whole conversations (`conversations.ts`) ahead of the reader, which opens only with all of a conversation;
  `markdown.ts` groups the composer's Markdown into blocks, which the editor (`ui/src/compose/rich.ts`) reads too, writes it as mail's HTML and says which files go with it, for both sides;
  `mailto.ts` reads a mailto: link, for both sides; `foldernames.ts` what folders are called
  (by role, Exchange's own) and may be called, and what may be done in and moved into one, for both sides,
  `threading.ts` which messages are one conversation, for both sides, `filterwords.ts` a filter in words and a search read as one, for both sides, and
  `snippetnames.ts` what snippets and templates may be called. `mailbox.ts` keeps the filters where the host keeps them;
  `filing.ts` files mail coming into the inbox, before anything announces it, as `mute.ts`'s muted conversations and
  `rules.ts`'s filters (for hosts without their own) say; and `folderpaths.ts` folder colours and what else Dispatch keeps by a folder's path, following it when it is renamed (feeds' folders' too).
  `bounce.ts` reads delivery reports and `receipts.ts` read receipts, from the fields `reports.ts` reads; `reportWords.ts`
  says them, for their cards and notifications alike.
  `identities.ts` is the addresses an account sends from, `sharedMailboxes.ts` Microsoft's shared mailboxes,
  `graphmail.ts` Outlook's folders and messages as Graph knows them, `categories.ts` Outlook's categories, which are
  its labels (Gmail's are folders, `labels` in `providers.ts`), and `sendGmail.ts` sends through Gmail's API.
  `backup.ts` and `export.ts` write the account's mail, and with it `calendar/export.ts`'s calendars and the address books'
  cards, as files into a folder the app asks for (Settings → Advanced, `ui/src/settings/ExportMail.tsx`).
- `bookings/` (server): what mail books, which mail shows and calendar names events by. `inMail.ts` is what a message
  books, which the reader asks; `kinds.ts` the kinds there are (`BOOKED`). `flights.ts`, `itineraries.ts`
  and `passes.ts` (Wallet boarding passes) read the flights, checked against the airports and airlines `airports.ts` reads
  from `data/` (`scripts/update-flight-data.mjs`); `hotels.ts` hotel stays, `trains.ts` trains and `buses.ts` buses, sharing a journey's
  markup and checks in `journeys.ts`, and where each stop is (city, country, time zone) in `places.ts`, from the
  cities in `data/city-data.js` (`scripts/update-city-data.mjs`); `reservations.ts` tables, tickets and
  appointments, with what reading them shares in `bookings.ts`, as whether a mail calls off what it books, and in
  `text.ts`, a mail's lines and the days and times a line names. `inCalendar.ts` finds the events Gmail made for them
  in the calendars, by what their titles name. `text/markup.ts`
  reads the schema.org items all of them find, and `mail/actions.ts` the page a message points to. `flightChanges.ts` says what became of a message's flights as later mail
  says (moved, renumbered, cancelled), and fills in from that mail the flights only Gmail's events give; the event shows
  the mail that booked a flight first and the last that changed it (`historyOf`), `stayChanges.ts` of its stays (cancelled, the hotel's new number, and their `stayHistoryOf`), from what each message says of them,
  kept with the copy of mail by `mail/cacheBookings.ts`.
- `compose/` (UI): the composer, its editor, drafts, addresses. `Composer.tsx` holds the draft and sending, and draws
  it with the parts beside it, each given the hook whose state it shows: `ComposerFields` (head, From, recipients,
  subject), `ComposerFind`, `ComposerText` (the editor and the quote), `SnippetChoices`, `ComposerFiles`, `ComposerNotes`,
  `ComposerAsk` (the question before sending) and `ComposerFoot` (the buttons). Its state is in hooks beside it: `useDraftSaving` (Drafts and the local copy, closing,
  discarding), `useComposerFiles` (attachments, inline images, size limit, links to Drive or OneDrive),
  `usePreSendQuestions` (what is asked before sending), `useMessageSecurity` (signing, encrypting, a password),
  `useDictatedText`, `useWriteWithAi`, `snippets.ts`, `useFind`, `useGroupExposure` (Move to Bcc), `useClosedLinks`
  (linked documents recipients can't open) and `senders.ts` (the From select). `drafts.ts` makes replies and forwards,
  `signatures.ts` puts the signature in and swaps it. A To, Cc or Bcc line is read by `server/text/addresses.ts`, for
  the server too. `NotesEditor.tsx` is its editor for a task's and an event's notes. `ui/src/find.ts` is how find matches,
  in the composer and in the reader.
- `accounts/` (server): accounts, signing in to Google and Microsoft, their APIs. It imports nothing of mail, calendars, tasks or contacts. What reaches
  from an account into calendars, tasks and contacts is at the top of `server/`: `allowed.ts` shows what an account
  allows besides mail, `removing.ts` removes one; what an account's mail adds to it is in `mail/`. `apis.ts` is every
  request to Google's and Graph's APIs (`askGoogle`, `askGraph`, their pagers), which calendars, tasks and contacts ask through.
  `pictograms.ts` lists the pictograms an account can show and which one it gets until one is picked.
- `calendar/`: calendars, iCalendar, invitations, availability and booking (`answerWords.ts` says guests' answers, for
  cards and notifications; `bookingSettings.ts` keeps Settings →
  Booking, with its defaults and each account's main calendar); `freebusy.ts` when an event's guests are
  busy, which the editor shows in `GuestTimes.tsx`, and `zones.ts` the zone of the events someone organizes; `calendars.ts` fetches the calendars and
  answers what else asks of them; `sources.ts` says where calendars come from, how each kind writes, and so what each calendar can do (`list`), `copy.ts` keeps
  their copy in calendars.db (its occurrences and IDs), over the span of `span.ts`, `choices.ts` what the user set for
  them (names, colors, the hidden, subscriptions, and the reminders Dispatch keeps itself), which Microsoft's are
  fetched for too; `requested.ts` checks what a request asks of an event, `reminders.ts` the reminders an event gets
  without its own, how many it may have and which its provider keeps, for both sides, `writing.ts` changes events in the copy
  first and queues them for their server, `reading.ts` reads an event into a `CalendarEvent` (`calendarEvent.ts`: what may be done to it, its guests and its draft, for both sides; the window opens one with `ui/src/calendar/openEvent.ts`), its meeting link and search from it, and shows an event in several calendars once
  (`onePerEvent`); `rrule.ts`
  reads a repeat rule into its parts, checks it, reads and sets its end and writes it back, for the server and the UI
  alike, and `graphRepeats.ts` turns one into Graph's recurrence and back, for Outlook's calendars and To Do alike;
  `meetings.ts` is how to join a meeting, for both sides: the service its link is on, its link, the location a card
  shows beside it and how to dial in; `notes.ts` splits an event's notes from the block Teams, Meet or Zoom adds to
  join, for both sides too; `data/` holds Outlook's Windows zone names in IANA's
  (`scripts/update-windows-zones.mjs`), which `iana.ts` looks up. `birthdays.ts` makes a Birthdays calendar for each account from the birthdays of
  the contacts saved there, stored under the account with the remote `birthdays` (one more, source `birthdays`, for
  address books outside accounts); `copy.ts` `isBirthdays` tells one by its ID. A person's
  birthday has one UID in every account, so `onePerEvent` shows it once, as it does any event in several
  calendars. `invite.ts` reads and writes what mail carries of invitations (iMIP),
  `answering.ts` answers them (and a guest's proposal of another time) in the calendar or by mail, and
  `proposals.ts` what became of a guest's proposal of another time, `inviteChanges.ts` where the meeting an invitation
  sets moved before and since, by the account's other mail about it, and the free times to propose (with booking's
  `availability.ts`). In the UI, `Events.tsx` holds what is done to events and the dialogs that ask, `EventMenu.tsx` an
  event's menu and an empty slot's, `QuickEvent.tsx` the one-line event, `EventEditor.tsx` the editor with its fields in `editorFields.ts`, `GuestClocks.tsx`
  guests' local times for an event's start (here and in `NewTime.tsx`) and `zones.tsx` the zones kept in Settings (a guest's, the week's second), `ZonePicker.tsx` picking one,
  `EventFiles.tsx` the Drive and OneDrive files an event links to, and `eventDrafts.ts` what they share; `Invite.tsx` the cards above a message about a meeting, `NewTime.tsx` proposing
  another time from one, picked with the editor's `DatePicker` and `TimePicker`; `times.ts` says when an event is (`eventTime`).
  `CalendarView.tsx` is the calendar section, drawing its views with `WeekView.tsx` (a day or a week), `MonthView.tsx` and `AgendaView.tsx`;
  `useDayDrag.ts` drags an event onto another day. `grid.tsx` is what the calendar's views and the day panel draw a day's hours with (and how tall an hour is), `EventPopover.tsx` the
  card an event opens in beside itself in the calendar, `repeat.ts` says a repeat rule in words
  and `RepeatPicker.tsx` picks one, for events and tasks alike, and `answers.ts` lists an invitation's answers, with what cards, toasts and guest lists say of each. In `ui/src/tasks/`,
  `TasksView.tsx` is Tasks, its list an entry list with `TaskRow.tsx` its rows, `TaskPage.tsx` the selected task's page, `taskActions.tsx` what changes tasks (and their types),
  `TaskPickers.tsx` and `QuickTask.tsx` what it opens, `TaskMenu.tsx` a task's menu wherever it shows, `DayTasks.tsx` tasks on
  the calendar's days and `TaskStrip.tsx` the strip above a conversation that has one.
- `tasks/`: tasks, their providers and Apple's Reminders; `tasks.ts` writes tasks, below it
  `db.ts` holds tasks.db and its rows, `sources.ts` which account and source a list is in (`davtasks.ts` CalDAV's, whose VTODOs `todos.ts` reads and writes,
  `gtasks.ts` Google's, `mstodo.ts` To Do's, `reminders.ts` Apple's Reminders), `fetching.ts` takes an
  account's lists into the copy, `waiting.ts` queues changes for their servers, `reading.ts` gives the lists and tasks as
  the windows have them, `files.ts` holds a task's files, `when.ts` when tasks are due (with `due.ts`, what counts as due today, which the
  window's count of Today shares), `limits.ts` how long a title and notes may be, checked in the window too, and `syncing.ts` does what waits
  and fetches, when due or at once.
- `contacts/` (server), `people/` (UI): address books, CardDAV, LDAP, the person panel, groups; `writing.ts` queues
  blocking, saving, editing and groups for their accounts, behind what the windows show at once, in contacts.db
  (`db.ts`). `sources.ts` is where an account's contacts come from and go to, by its kind: Google's People API
  (`google.ts`) or Outlook through Graph (`outlook.ts`). `saved.ts` gathers from them and the address books
  (`addressbooks.ts`) someone's profile and the contacts saved, each added the one way `people.ts` adds them, keeping
  what they read in contacts.db with `kept.ts`, which answers from it first and reads again behind and says how often; `pictures.ts` finds someone's picture there and downloads and
  keeps the ones they link to, from the public internet only (`photos.ts`).
  `groups.ts` is the contact groups (Google's labels, CardDAV's groups), `groupAddresses.ts` the addresses that reach
  many (distribution lists, Microsoft 365 and directory groups, and those learnt from mail) and who is in them.
  `person.ts` says who someone is and whom you owe an answer; `saved-names.ts` names the people in mail by the name
  saved for them, and `address-labels.ts` adds the label of the address they write from ("Prestige - Buchhaltung"),
  for the server and the window alike; `save-contact.ts` writes contacts and Google's labels,
  `vcard.ts` CardDAV's cards. `zones.ts` is where someone seems to be, the best guess from what Dispatch learns of them (`learnt-zones.ts` keeps what Exchange and invitations say), for their time in the event editor and the person panel. `details.ts` is what a contact holds besides (phone numbers, postal addresses, birthday, websites, a note) and
  its rules, for the server and the UI alike; `contactfields.ts` reads and writes them as Google and Outlook keep them,
  and `changes.ts` asks Google and Graph only what changed in an account's contacts since they were read (CardDAV's
  sync-collection is `net/dav.ts`'s).
  `duplicates.ts` says which saved contacts are one person, what merging them keeps and what it does in each account
  (merged within one, kept in sync between them), for both sides too; `merge.ts` lists them and queues the merge, held a
  few seconds for Undo; `links.ts` keeps the copies a merge left in several accounts in sync from then on, and `copies.ts` offers a saved contact a linked copy in the accounts their mail comes to. In the UI, `app/usePeople.tsx` holds the person panel, People's keys and what changes contacts (saving them in `app/useContactSaving.ts`, blocking in `app/useBlocking.ts`), `app/usePeopleList.ts` People's list, what it shows and who is picked in it, `app/useGroups.ts` what changes groups, and `people/` the
  list (`contactList.ts` filtering, sorting and searching it), the panel and its parts in People (`PersonInPeople.tsx`, `PeoplePicked.tsx`, `ContactForm.tsx`, the form a contact is edited in and, in `NewContact.tsx`'s sheet, made in, with
  `EditDetails.tsx`, `ContactFacts.tsx`, the details in the panel, and `DuplicateContacts.tsx`, the merge sheet).
- `feeds/` (server): feeds. `store.ts` keeps feeds.db, `following.ts` follows a feed or an
  OPML file's, `folders.ts` groups them, `spanning.ts` names the folders that span every feed (All feeds, Today…) for both sides, `fetching.ts` fetches each when due, `items.ts` saves their items and forgets old read ones, `icons.ts` finds feeds' and items' icons, `web.ts` asks the web as the feed reader, `reading.ts` shows them as
  messages, `source.ts` adds them to mail's sources (and says whether feeds are on), `rss.ts` reads feeds, `pages.ts` the
  feeds and icons a page names and its embeds, `opml.ts` reads and writes OPML, `article.ts` finds an item's article on its page, and `linkpreview.ts` says what a link in an item leads to while the pointer rests on it
  (`ui/src/mail/LinkTip.tsx`); mail's links are never loaded.
- `trust/` (server): phishing, lookalikes, PGP, S/MIME, `authentication.ts`, what the receiving provider's
  `Authentication-Results` confirm of a sender, `deceptive.ts`, links whose text names another site, and `trackers.ts`, the tracking services whose links and pictures count mail read, for both sides; `trust/data/` is generated by `scripts/update-*.mjs`.
  `warnings.ts` says which of a message's warnings stand once the user dismissed them or trusts its sender, for the
  window's note and for what the server holds back from warned mail (its bookings, its page).
- `ai/`: AI providers, Ask, summaries, translating, writing; in the UI the views that show them: Ask your mail, the
  conversation's ⌘J panel and its suggested tasks, a translation, and Write with AI's line in the composer. Settings →
  AI stays in `settings/`. `providers.ts` is each AI provider's name, address and key page, for Settings too.
  `inPlace.ts` splits a mail's text into the pieces it is translated in and shows each
  translated where it stands. `said.ts` reads a search asked in words, with the time words of `text/vocabulary.ts`.
- `voice/`: dictation; `providers.ts` is each speech provider's, for Settings too.
- `extensions/` (UI, and `server/extensions/`): extensions, which the window loads from the checkout's
  `extensions/` (those that come with Dispatch, as `cleanup/`, Clean up mail) and the data folder's, each a folder
  with manifest.json and main.js, off until turned on in Settings → Extensions (`settings/Extensions.tsx`). What a
  main.js is given is typed in `extensions/dispatch.d.ts` and built in `ui/src/extensions/extensionApi.ts` from the
  routes the app calls itself; `useExtensions.ts` loads and unloads them and puts their commands in the palette, and
  `ExtensionDialogs.tsx` is all they can show: a form, a list to review and a bar of progress.
- `settings/` (UI): Settings and its sections, the welcome, About. Each section's file declares it beside what it
  shows (its id, label, icon and the settings Search settings finds there, a `SectionEntry`), and `sections.ts` lists
  them in the window's order and groups; a section is made of `Group`s (`components/Controls.tsx`), a title over a card
  of lines. `Settings.tsx` has the window, its search and the heading with the switch of a section beside Mail
  (`SectionHeading`); `SetAside.tsx` a line that opens a long list, such as the senders whose images show, on a
  `Subpage` in place of the section; `Connections.tsx` what the panes of calendars, task lists and address books share:
  an account's card title, the line of each (`SourceRow`) and the offer of one not set up. An account's page (`AccountSettings.tsx`) holds its signature, certificate and PGP key.
- `components/` (UI): what any part uses: menus, dialogs (`Dialog.tsx`, which every overlay is built on, and
  `Confirm.tsx`'s `Ask` for a question with its answers), the palette, `Choose.tsx` for a picker in the palette's place
  (`When` and the tasks' due, remind and repeat pickers, all drawn in `Palette.tsx`'s `PaletteFrame`), `QuickLine.tsx` for a new event or task typed in one line,
  the tour player (`Tour.tsx`; the tours themselves, and the table ⌘K and the overlays read them from, are `app/tours.tsx`), tooltips, date and time pickers, avatars, ⌘F's bar in the reader and the composer (`FindBar.tsx`), the cards (`Note.tsx`) and one-line strips (`Strip.tsx`) above a
  message, `FileCard.tsx` a file as a card, of the kind `server/mail/filekinds.ts` reads from its name (which also says
  what the app may draw a first page of, and which files the window shows itself) (a message's row of them above
  its text is `mail/MessageFiles.tsx`, and a file shown in the window `mail/FileViewer.tsx`, a PDF's pages drawn with pdf.js `mail/PdfPages.tsx`), `VideoPlayer.tsx` the
  video player of both the file viewer and mail frames (`playersIn`), the switches and choices settings are made of (`Controls.tsx`),
  the icon buttons of every toolbar (`Action.tsx`), the head of every section, which drops buttons into ⋯ as room runs short (`Toolbar.tsx`, on `More.tsx`'s `fitRow`), an account's pictogram in its color (`AccountMark.tsx`), the suggestions under a field as it is typed in (`Suggestions.tsx`), a day picked from a month (`DatePicker.tsx`), and where a card goes beside what it is about (`beside.ts`).
  At the top of `ui/src/`: `classes.ts` joins an element's class names, `useCalled.ts` calls a route from an effect, dropping answers that come too late; `useMeasured.ts` measures an element as it resizes;
  `useFilePicker.tsx` opens the system's file picker; `placing.ts` picks the calendar or task list something new goes in, and gives one's color;
  `typedTimes.ts` reads typed times (a time, a new event's or task's line, a repeat), `times.ts` writes dates and lengths of time and offers the usual times, `weekStart.ts` the day weeks start on, `dates.ts` the clock in another time zone, `sizes.ts` a file's size; `clipboard.ts` copies, and a Copy button's state (`useCopied`); `files.ts` reads a picked or
  dropped file and downloads one; `browser.ts` opens a page in the browser;
  `appearance.ts` applies the theme, text size, density and a window's language (`useWindowLooks`), and says whether things may move (`motionAllowed`);
  `useWork.ts` runs a form's or pane's work one at a time, with its spinner and the error it failed with;
  `listKeys.ts` moves ↑ and ↓ through a list; `order.ts` keeps the order things are dragged into and lights the row something is dropped into; `stored.ts` keeps a window's conveniences in the browser; `watched.ts` a value the whole window shares and redraws on (the language, the appearance, the week's start);
  `useRowMotion.ts` slides away rows that leave a list and glides the rest into place, `useEmptied.ts` says a list was
  just emptied, which `Empty` marks, and `useRising.ts` that a value just went up, for something to bump once.
  `app/keyHints.ts` says a control's key once it has been clicked a few times, as `Tooltip` tells it.

What the app as a whole runs on stays at the top of `server/` and `ui/src/`, such as `server/store.ts`, which opens
every SQLite file and brings it to its version (`lazyStore` holds one open, with its `inTransaction`, which a transaction
begun inside joins), and `server/files.ts`, which reads and writes the app data's JSON files
(`settings.json`, `accounts.json`, …) whole with `wholeFile.ts`, which every file the app writes, the desktop app's too, is written with (`freshFile.ts` writes one beside others, numbered where its name is taken), each kept by the module it is about: `settings.ts` the settings, `secrets.ts` the
passwords and keys, `accounts/accounts.ts` the accounts, `mail/mute.ts` the muted conversations, and so on. What a module
keeps by an account's ID goes when the account does through `forget.ts`'s `onForget`, and starts anew when it is signed in
again through its `onSignedInAgain`. `server/queue.ts` is the one queue every area's copy-first changes wait
in for their server (docs/COPY-FIRST.md); each area keeps what waits beside its copy, in a `waitingTable` of the copy's
store, written in one transaction with the copy's change (mail's in mail.db, through `mail/cacheDb.ts`). `server/scheduler.ts` starts every
loop that runs while the server does (`every`, `after` for once, `retrying` for one that waits longer each time, and `pause`
to wait in the middle of work), so closing it is one `stopAll`; use it in place of `setInterval` or `setTimeout`. `server/onScreen.ts` is whether a window shows, which the desktop app
tells: once none has for a while, the loops that only keep the copy current read at most every half hour (`mayRead`);
it also keeps which mail list the front window shows (`ui/src/app/frontWindow.ts` tells it), so new mail already in view
doesn't notify while Dispatch is focused. `server/syncing.ts` is what calendars, task lists and feeds share in
being fetched: their rows kept, what a fetch brought taken in, a row marked fetched or failing (or left alone, as its site asks), and the `rounds` that fetch each when it is due.
`server/arrivals.ts` watches every account's inbox and tells of new mail (the window, notifications, the unread counts,
which `unread.ts` counts, mail and feeds). `eventStream.ts` sends the windows the server's events, and `query.ts` reads
the search language that mail, events, tasks, people, feeds and AI search with, each section through its own matcher.
The rest of the top of `server/`, by what it is for:

- `link.ts` (with `routes/link.ts` and `routes/later.ts`): this Mac linked to a Dispatch server of its own, which runs
  the snoozes, sends and reminders while the Mac sleeps. It holds the connection; what is handed to the server each
  area adds with `handOver` and `handOverEach` (accounts, sign-in clients, muted, filters, calendars, booking), and
  `mail/handedJobs.ts` hands over the schedule's jobs and fetches them back. What the server receives is listed in
  `api/handing.d.ts`, apart from the window's routes, with the types the modules that store it define.
  `sealing.ts` keeps that server's secrets.
- `cli.ts`: the `dispatch` command for terminals and scripts, one script that asks the server the routes the window and
  Shortcuts use, run by Node or by the app (`Dispatch --cli`); it and `link.ts` call a server through
  `net/serverCall.ts`. `desktop/cli.ts` puts it on the user's PATH from Help, and
  `desktop/connections.ts` writes where the server is, to cli.json and shortcuts.json.
- `system/`, the computer's own services: `helper.ts` runs the Swift helpers in `native/` that reach the Mac's (Reminders, the
  Keychain, Spotlight, translating); `handoff.ts` (Handoff), `spotlight.ts` (mail in Spotlight), `shortcuts.ts` (what Shortcuts actions
  read), `dispatchLinks.ts` (building dispatch: links, shared with the window, which reads them in `ui/src/links.ts`), `reminding.ts` (events' reminders), `notifications.ts` and `notified.ts` (which mail notifies, and taking
  those notifications back), `glance.ts` (what a notification says of a message, from what the reader's cards find), `tones.ts` (their sounds, made by `scripts/tones.mjs` into `ui/public/sounds`), `updates.ts` (updating on Windows and Linux), `report.ts` (Report a Bug), `privacy.ts` (the system's settings where refused access is given back), `downloaded.ts` (attachments saved into a folder, and the mark that has the system ask before opening a downloaded file).
  `translation/` is translating a message with either translator, cached (`translate.ts`), Apple's translation (`apple.ts`; AI's is
  `ai/translate.ts`) and which translator is used (`translators.ts`, shared with the window).
- `text/`, reading and writing text, for every area: `words.ts` (the server's own text, with `system.ts` for "this Mac"; `i18n.ts` holds how text
  is translated, by key and context, for it and the window's `ui/src/i18n.ts`), `languages.ts` (which
  languages a text is in, the one a message is written in for the reader to offer it translated, and the patterns for
  them in `vocabulary.ts`, with month names in `dates.ts`, which mail, bookings, trust, feeds and AI read with; it also has a day here as
  YYYY-MM-DD, day arithmetic (a month's days, a day or instant moved) and this computer's time zone, for both sides), `zones.ts` (an instant on a time zone's clock and back,
  for calendars, bookings and the window alike), `fold.ts` (text folded for matching, for both sides), `typos.ts` (whether two words are one typo apart), `html.ts` (HTML as a document, as plain text and as Markdown), `links.ts` (URLs written in text, for both sides), `emphasis.ts` (whether HTML makes text bold or italic, for both sides),
  `escape.ts` (text escaped for HTML and XML, for both sides), `mime.ts` (raw headers and parts, for import, lists and
  signing alike), `contentlines.ts` (the lines iCalendar and vCard are both written in: components read and written, folding, escapes, Dispatch's PRODID), `markup.ts` (the schema.org items senders embed) and `addresses.ts` (what an address is and what it
  says, its domain, no-reply, free mail and Gmail's and Outlook.com's domains, how a line of them splits and who an entry names, a `mailto:` value's address, and the titles before a name and how a name splits into given and family, for the server and every field in the window that takes one).
- `net/`, reaching other servers: `dav.ts` (WebDAV for CalDAV and CardDAV: finding their server, and their sync-collection), `reach.ts`
  (which accounts' servers can't be reached now, whether this Mac reaches the internet at all, by the connections it opens, what a server that couldn't do it just now asks, and `fetchFrom`,
  every request to another server, given up in time), `public-only.ts` (addresses from mail or a site reach only the
  internet), `http.ts` (what an address the user gave holds, for feeds and calendar subscriptions: redirects kept off
  the user's network, Retry-After, a permanent move, the size capped), `hosts.ts` (a URL's host, to tell servers apart,
  and as people name it, its site, and its % escapes decoded, for the server and the window alike), `asking.ts` (asking AI's and speech's providers: their keys,
  the models they list, and what they answer when they can't be reached or refuse).
- The rest: `colors.ts` (the colors of accounts, calendars, events (Google's palette, which CalDAV's COLOR shares), task lists and people, and people's initials, for the
  window and notifications' icons, and the page's background, which windows open with), `refusal.ts` (an error a route answers with its status), `settings-file.ts`
  (settings exported to another Mac), `stalls.ts` (what held the main process up), `log.ts`.

## Tests

Every module has its test beside it (`x.test.ts`, `X.test.tsx`; `x.servers.test.ts` against Dovecot and Mailpit).
The whole window's tests are `ui/src/App*.test.tsx`, the server's `server/index*.test.ts`, the Electron app's
`main.test.ts`. `test/` holds what they share and the stand-ins (`fake-*`, `backend.ts`, `servers.sh` for Docker), and
`flights/` and `hotels/`, real travel mail made anonymous, with the flights or stays each must read
(`server/bookings/flights.mails.test.ts`, `hotels.mails.test.ts`), `trains/`, `buses/`, `restaurants/`, `tickets/` and
`appointments/`, mail laid out as their senders lay it out, with what each must read (`trains.mails.test.ts`, `buses.mails.test.ts`,
`reservations.mails.test.ts`), and `codes/`, real mail with the one-time code it brings
or none (`server/mail/codes.mails.test.ts`). `scripts/mail-fixtures.mjs` makes such fixtures from a copy of the cache.

## Around the app

- `native/`: Swift helpers for the Mac (Keychain, Reminders, Spotlight, translation, speech), each in its folder and
  built with `helper.swift` by `scripts/build-helpers.sh`, and the Shortcuts actions.
- `raycast/`: the Raycast extension.
- `site/`: the website and the reference, deployed by `.github/workflows/deploy-site.yml`.
- `scripts/`: packaging (`build-mac.sh`, which `install-mac.sh` and `zip-mac.sh` use, and `harden-mac.sh`), deploying the server, the test runner, and `demo/` for
  videos and screenshots (see AGENTS.md). For reviewing the architecture: `imports.mjs` (the import graph, its cycles,
  who imports a module's names, and whether a server module the window bundles imports Node's, which
  `npm run typecheck` checks), with `test-imports.mjs` sharing its reading of imports in `modules.mjs`, and
  `effects.mjs` (no effect in `ui/src` returns its expression, which React would call as its cleanup). The data
  scripts (`update-*.mjs`) share fetching and writing in `data-source.mjs`.
- `docs/`: designs of the larger parts and plans for later ([PLANS.md](docs/PLANS.md)), and what Google's APIs were
  measured to do ([GOOGLE.md](docs/GOOGLE.md)); `design/`: mockups.
- `LICENSE` (AGPL-3.0-or-later) and `NOTICE`.
