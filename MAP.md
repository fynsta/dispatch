# Where things are

A map from each feature to the files that hold it, so a session can go straight there instead of reading around.
Names, not line numbers: search for the function or route named. A feature usually spans a route in
`server/index.js`, a module beside it in `server/`, a call in `ui/src/api.ts` and a component, or a handler in
`ui/src/App.tsx` or in the hook of `ui/src/app/` that holds that part of the screen. Every module has its test beside
it (`x.test.js`, `X.test.tsx`; `x.servers.test.js` against Dovecot and Mailpit). A new file or a feature that moves updates this map in the same commit.

## The three parts

- `main.js`: the Electron app. Windows (`openWindow`, each main window known to the server by an ID, and `show`, which
  hands what the app is told to the one in front; drafts in their own `openDraft`), the menu (`setMenu`),
  notifications and replies typed into them (`notify`), mailto:/dispatch: links (`show`), Quick Look, printing and
  Save as PDF (`print`, `printToFolder`). Tests: `main.test.js`.
- `server/index.js`: the local HTTP server, `startServer`. Every `/api/…` route, the `/api/events` stream the UI
  listens to, and what starts with it: sync, IDLE watching, filters, mute sweep, outbox, feeds, calendars, tasks. Find a
  feature's route with `grep -n "'/api/<name>" server/index.js`.
- `server/standalone.js`: the same server on a server of its own, in plain Node, as `Dockerfile` and `compose.yaml` run
  it, bundled by `server/rolldown.config.js`; `server/no-electron.js` stands in for Electron there (the data folder, and
  secrets sealed with `DISPATCH_KEY`). It serves the UI only with `DISPATCH_UI=1`. Without Docker: `deploy/` (the systemd
  unit, nginx passing on only what a linked Mac calls and `/book`) and `scripts/deploy-server.sh`.
- `ui/src/App.tsx`: the whole screen: what it shows (the view, the search, the overlay, the panels' sizes), events from
  the server (`onEvent`), keyboard dispatch (`runShortcut`), palette commands (`runCommand`, `commands`), and the layout
  (`return (` near the end). Each part's state and actions are a hook or a set of functions in `ui/src/app/`, handed
  what they share (`Shared` in `app/shared.ts`: the accounts, the settings, `notify`, the overlay, Undo):
  `useMailList.ts` (the list, its pages, the selection, the conversation read), `useTriage.ts` (done, delete, move,
  labels, star, mute, snooze, unsubscribe, dragging rows, a row's menu), `useCompose.ts` (the composer, replies,
  templates, sending), `useMailFiles.ts` (print, PDF, .eml, mbox, attachments, import), `useSearches.ts` (saved
  searches, splits), `usePeople.tsx` (the person panel, People, Save to contacts, blocking), `folders.tsx` and
  `feeds.ts` (their menus and commands), `useCalendar.tsx`, `useTasks.tsx`, `useBooking.ts`, `windows.ts` (windows of
  their own, `dispatch:` links to what shows), `outbox.ts` (what waits offline) and `tours.tsx`. The tests of the
  whole window are `App*.test.tsx`, by what they test, with what they share in `test/app.tsx`. `ui/src/api.ts` has the
  types shared with the server and one function per route. `ui/src/styles.css` styles everything.

## Mail

| Feature | Server | UI |
| --- | --- | --- |
| Accounts, adding, discovering servers, app-password notes, sign-in errors in words | `accounts.js` (store, keychain secrets, settings), `discover.js` (`passwordNote`, `loginError`) | `Accounts.tsx` (`PasswordStep`; `APP_PASSWORDS`, the steps and shape of iCloud’s), `AccountSettings.tsx` |
| The welcome, and the service's mark after the address | `discover.js` (`serviceOf`) | `Welcome.tsx`, `Services.tsx` (hosts' logos in `logos/`, each naming its source), `Accounts.tsx` (`EmailStep`, `ServiceHead`) |
| Tours, a step at a time, each in ⌘K: of the window, after the first account (Tour: General), of AI (Tour: AI), and of triage, writing, the calendar and tasks, search, people and making it yours | | `Tour.tsx` (`TOURS`, a line for each; a step's `watch`, `over` and `ready`), `App.tsx` (`touring`), `app/tours.tsx` (`windowTour`, `aiTour`, `triageTour`, `writingTour`, `planningTour`, `searchTour`, `peopleTour`, `yoursTour`; `Live`, what they ask of App as they are watched) |
| Google / Microsoft sign-in, permissions | `oauth.js` (scopes in `PERMISSIONS`), `apis.js`, `graph.js`, `notice.js` (the page the browser comes back to) | `Access.tsx` |
| IMAP connections, folders, flags, moves, drafts | `mail.js` (Outlook's mail folders from Graph's list in `apis.js`) | `app/useTriage.ts` (`star`, `markDone`, `chooseFolder`, …) |
| Conversations dragged onto a folder | | `MessageList.tsx` (`onDrag`), `Sidebar.tsx` (`conversations`, `takes`), `app/useTriage.ts` (`dragRows`, `takesThreads`, `dropThreads`) |
| Files dropped on the composer or the window | | `Composer.tsx` (`dropping`, `carriesFiles`), `app/useCompose.ts` (`composeWith`), `App.tsx` (`dropping`) |
| Local copy of mail, SQLite, search index | `cache.js`, `sync.js` (see [CACHE.md](CACHE.md)) | `bodies.ts` (bodies in memory) |
| Images of recent HTML mail kept in the copy (`images` table), shown offline as `data:` URIs | `mail.js` (`imageParts`, `imagesOf`), `sync.js` (`recentImages`, `keptSince`, `trimMail`: how long text and HTML are kept, `settings.keepMail`), `cache.js` (`wantingImages`, `putImages`, `dropOld`, `withImages`, `kept`), `sources.js` (`fromCopy`) | `Reader.tsx` (`MailFrame`, unchanged: shows `data:` images), `Settings.tsx` (`AdvancedSettings`: Settings → Advanced) |
| All accounts: every account's inbox, Drafts, Sent, Snoozed, Done, Spam and Trash together, clearing all their Trash, and whether the sidebar shows it | `index.js` `/api/messages` (`role`) | `Sidebar.tsx` (`TOGETHER`), `App.tsx` (`together`, `goTo`), `app/folders.tsx` (`ClearTrash`), `Settings.tsx` (`AppearanceSettings`) |
| Message list, conversations, mail opening to the list's right or below it | `index.js` `/api/messages`, `/api/conversation` | `MessageList.tsx`, `threads.ts`, `App.tsx` (`besideList`) |
| Pages of a list: after the last message loaded, how many are left (`left`), oldest first (`order=oldest`); `J` loading ahead | `index.js` `/api/messages`, `sources.js` (`kept`), `cache.js` (`pageAfter`), `mail.js` (`page`), `feeds.js` (`page`) | `app/useMailList.ts` (`load`, `unloaded`, `step`, `AHEAD`, `oldestOnTop`), `App.tsx` (`list-order`), `Settings.tsx` (`GeneralSettings`: List mail) |
| Empty lists: a drawing over the line that says so | | `EmptyArt.tsx` (`Empty`, `emptyKindOf`), `MessageList.tsx` (`empty`), `Contacts.tsx`, `App.tsx` (`emptyKind`) |
| Panel sizes dragged at their edges | `accounts.js` (`settings.sizes`) | `Sash.tsx` (`snap`), `App.tsx` (`SIZES`, `sash`, `panelFits`, `panelMax`, `SIDEBAR_RAIL`, the `…_HIDE` sizes), `Sidebar.tsx` (`rail`) |
| Reading, images, dark mail, links, wide mail | `index.js` `/api/message`, `sources.js` | `Reader.tsx` (`MailFrame`, `fitWidth`, `imagesAllowed`), `dark.ts` |
| Trackers found and never loaded ("2 trackers blocked"); images left off as boxes, shown one at a time | | `images.ts` (`trackersIn`, `KNOWN`, `BACKGROUND`, `URL_OF`, `withoutTrackers`, `imagesOff`), `Reader.tsx` (`Trackers`, `imageMenu`, `showOne`, `MailFrame`'s `shown`, `onImage`, `onShowImage`), `print.ts` (`printDocument`) |
| Drafts in a conversation: boxed, Edit draft, Send and Delete draft; outlined as sending, then the message sent; R carrying on with one; the conversation opens on the message it was clicked from | `/api/send` (`messageId`, `sync.soon`) | `Reader.tsx` (`onDraft`, `onDiscard`, `sending`, `start`, `is-draft`), `app/useCompose.ts` (`editDraft`, `reply`, `outgoing`, `shownConversation`, `send`) |
| Drafts in lists: Draft after who is in a conversation a draft answers; deleting drafts for good, with Undo; no Done for drafts | `mail.js` (`draftReplies`), `index.js` (`unreadCounts`' `replies`, `/api/drafts/delete`, `/api/drafts/undelete`, `sync.soon` in `saveToDrafts`) | `App.tsx` (`draftReplies`), `app/useTriage.ts` (`hasDraft`, `discardDrafts`, `isDrafts`, `markDone`), `MessageList.tsx` (`drafted`) |
| Answered and forwarded conversations: an arrow before who is in one whose newest message from someone else has `\Answered` or `$Forwarded`, set on replying or forwarding (`X-Forwarded-Message-Id`); the count of a conversation's messages, Sent's too | `cache.js` (`answered`, `forwarded`, `copiesOf`, `conversation`), `mail.js` (`summaries`), `outbox.js` (`markOriginal`), `send.js` (`compose`), `index.js` `/api/send`, `/api/sizes`, `/api/draft`, `schedule.js` (`send`) | `app/useTriage.ts` (`hasAnswer`, `hasForward`), `app/useMailList.ts` (`sizes`), `app/shared.ts` (`sizeKey`), `MessageList.tsx` (`answered`, `forwarded`, `size`, `People`), `drafts.ts` (`forwarding`) |
| Quoted replies behind ••• | | `quotes.ts`, `Reader.tsx` (`MessageBody`) |
| The page a message points to (schema.org ViewAction, ⇧O), in the reader and the list | `actions.js`, `sources.js`, `cache.js` (`action`, `fillActions`), `sync.js` | `Reader.tsx` (`MessageBody`), `MessageList.tsx` (`actionOf`), `app/useTriage.ts` (`openInBrowser`) |
| Attachments: Quick Look, Save all into one folder | `/api/quicklook`, `/api/attachments/save`, `save-files.js` (numbering names), `main.js` (`chooseFolder`) | `Reader.tsx` (`MessageBody`), `app/useMailFiles.ts` (`saveAttachments`, `withFiles`) |
| Show original | `/api/source` | `Source.tsx` |
| Right-click menus: `Command`s with their keys at the pointer; on a conversation, an attachment, a link, a folder, a file in the composer | | `ContextMenu.tsx`, `app/useTriage.ts` (`openRowMenu`, `rowCommands`), `app/folders.tsx` (`folderMenu`, `folderFileCommands`), `app/usePeople.tsx` (`personCommands`), `app/feeds.ts` (`feedMenu`), `Reader.tsx` (`fileMenu`, `linkMenu`), `Composer.tsx` (`fileMenu`), `CalendarView.tsx` (`EventMenu`) |
| Phishing / lookalike warnings | `phishing.js` | `Reader.tsx` (`SecurityNote`) |
| S/MIME and PGP: signing, encrypting, opening; people's certificates (from signed mail and the Keychain) and PGP keys (Autocrypt, Web Key Directory, keys.openpgp.org) | `smime.js`, `pgp.js` (`encrypt` with gossip, `open`'s `gossip`), `keychain.js` + `native/keychain.swift` (S/MIME keys that stay in the Keychain; built a second time with `-D TESTING` as `dispatch-keychain-test` for the one test that looks in a keychain file of its own; `test/fake-keychain.js` stands in), `mime.js` (taking messages apart), `accounts.js` (`saveSmime`, `savePgp`), `keys.js` (`learn`, `learnKey`, `learnGossip`, `learnKeyFiles`, `encryptionTo`, `lookUpKeys`), `send.js` (`encryptingTo`, `signingWith`), `mail.js` (`message`), `/api/encryption`, `/api/keys/lookup`, `/api/keychain/identities` | `Certificate.tsx`, `PgpKey.tsx`, `Composer.tsx` (`certified`, `unencryptable`, `lookForKeys`, `toggleKey`) |
| Password-protected files: made for mail to people encryption can't reach, and marked and warned of in mail that comes | `protect.js` (`protect`, `isLocked`), `send.js` (`compose`), `phishing.js` (`lockedFiles`), `sources.js` | `Composer.tsx` (`toggleProtect`, `newPassword`), `Reader.tsx` (the lock on a file) |
| Search syntax, and ending it | `query.js` (Gmail-style operators), `cache.js` FTS | `App.tsx` (`openSearch`, `searchFor`, `closeSearch` with `leavingSearch` and `keepOpen`) |
| Saved searches: kept in the settings as `searches`, suggested below the search field, in ⌘K and Settings → Searches; filters made from a search | `accounts.js` (`settings`) | `searches.ts` (`savedShown`, `savedOf`, `suggested`, `whenOf`; `completions` of operators and people, `recentOf`), `SearchField.tsx` (the field and what shows below it), `App.tsx` (`searchTyped`, which keeps `recentSearches`), `SearchSettings.tsx`, `Mailbox.tsx` (`NewFilterSheet`: `query`, `searches`), `app/useSearches.ts` (`saveSearch`, `openSaved`, `filterIn`, `searchCommands`), `main.js` (File → Save Search) |
| Split inbox: saved searches marked `split` take their mail out of the inbox into tabs or sidebar rows of their own, counted apart, quiet unless `notify`; `is:bulk` | `splits.js` (`splitsOf`, `inboxOf`, `noisyOf`, `splitOf`), `cache.js` (`homeIn`, `page` and `unseen` with a split, `matching`), `sources.js` (`page` with a split), `index.js` (`/api/messages` `split`, `unreadCounts`' `splits`), `notifications.js` (`toNotify`), `query.js` (`matches`, `is:bulk`) | `Splits.tsx` (`SplitTabs`, `SplitBanner`, `SplitSheet`), `searches.ts` (`splittable`, `splitsIn`, `unreadIn`), `app/useSearches.ts` (`showSplit`, `splitOff`, `makeSplit`, `doneWithAll`, `splitsShown`), `Sidebar.tsx` (`inbox`: splits under Inbox), `SearchSettings.tsx` (order, bell, Show splits), `keys.ts` (`split-1` to `split-9`) |
| Folders: make, rename, move, delete, colors | `mail.js`, `outbox.js` (`makeFolder`…) | `Sidebar.tsx`, `folders.ts`, `Confirm.tsx` (Delete asks here), `app/folders.tsx` (`newFolder`…) |
| Gmail labels | `/api/labels`, `mail.js` | `app/useTriage.ts` (`chooseLabels`), `MessageList.tsx` (`Label`), `Sidebar.tsx` (under Labels) |
| Clear Trash | `/api/folders/empty`, `mail.js` (`emptyFolder`) | `app/folders.tsx` (`clearTrash`), `App.tsx` (`trashesOfView`), `MessageList.tsx` (`banner`), `Confirm.tsx` |
| Deleting for good from Trash, held keys, the selection pinned | `mail.js` (`expunge`, safe without UIDPLUS) | `app/useTriage.ts` (`remove`), `App.tsx` (`ONCE`), `app/useMailList.ts` (`movedUnder`), `Confirm.tsx` (`waiting`, `ARMING`) |
| Snooze, send later, remind if no reply | `schedule.js` | `times.ts`, `When.tsx`, `app/useTriage.ts` (`snooze`) |
| Mute, and muting a mailing list (an entry with its List-Id) | `mute.js`, `mail.js` (`inList`) | `app/useTriage.ts` (`toggleMute`, `toggleMuteList`), `App.tsx` (`listCommands`) |
| Mailing lists: List-Id and List-Post read, "via" a list after the sender, ⇧L replying to it | `lists.js` (`listOf`, `listIdOf`), `mail.js` (`summaries`' `list`), `sources.js` (`message`'s `list`) | `drafts.ts` (`replyDraft`'s `list`), `Reader.tsx` (`lists`), `app/useCompose.ts` (`reply`), `app/useTriage.ts` (`mailingListOf`) |
| Block a sender | `block.js` | `app/usePeople.tsx` (`personCommands`) |
| Unsubscribe from lists (⌘U) | `unsubscribe.js` | `app/useTriage.ts` (`unsubscribe`), `Reader.tsx` (the link beside the sender) |
| Filters and auto-reply (Gmail, Microsoft, Sieve, own) | `mailbox.js`, `sieve.js`, `rules.js` (Dispatch's own) | `Mailbox.tsx` |
| Offline: queued actions, retry | `outbox.js`, `reach.js` | `Sidebar.tsx` (`OfflineSign`), `app/outbox.ts` (`callOff`, `tryAgain`) |
| Unread counts, Dock badge, and the number of drafts beside Drafts | `/api/unread` (`unreadCounts`; `draftCount` in `mail.js`) | `App.tsx` (`refreshUnread`, `draftCounts`), `Sidebar.tsx` (`drafts`), `main.js` |
| Logging; the commit a build was made from, in its first line | `log.js`, `build.js` (`describeBuild`, `builtFrom`), `vite.config.ts` (`buildInfo`, writing `dist/ui/build.json`) | |
| Settings as a file, to take to another Mac (Settings → Advanced → Settings file): the settings that travel (`PORTABLE`), templates, Dispatch's own filters, calendars, accounts' labels and colours, feeds as OPML; account IDs by address | `settings-file.js` (`exportSettings`, `importSettings`, `prune`), `index.js` (`/api/settings/file`, `settingsChanged`) | `Settings.tsx` (`SettingsFile` in `AdvancedSettings`), `api.ts` (`settingsFileUrl`), `App.tsx` (`onImported`) |
| A Dispatch server of one's own: linking, handing it accounts, filters, muted conversations and jobs, its news (signing in from another Mac with it: designed in [SERVER-SIGN-IN.md](SERVER-SIGN-IN.md), not built) | `link.js` (on the Mac: `link`, `handOver`, `listen`), `index.js` (`/api/server` for Settings, `/api/link/…` on the server, `announce`), `schedule.js` (`take`, `give`, `leave`), `mute.js` (`isMuted`), `rules.js` (`movesOut`), `standalone.js` | `ServerSettings.tsx`, `Settings.tsx` (`server`) |

## Writing

| Feature | Server | UI |
| --- | --- | --- |
| Composer, attachments, forgotten-attachment check | `/api/drafts`, `/api/attachments` | `Composer.tsx`, `forgotten.ts` |
| Attachments too large: what they come to, the account's limit, asking before sending | `send.js` (`largest`, `PROVIDER_LARGEST`: SMTP's EHLO SIZE), `/api/accounts/:id/largest` | `largest.ts` (`filesSize`, `filesLimit`, `size`), `Composer.tsx` (`tooLarge`, `concern`, `removeLargest`) |
| Find and replace in the composer: the bar, the matches marked in the text | | `find.ts` (`matchesIn`), `Composer.tsx` (`openFind`, `replace`), `Editor.tsx` (`found`) |
| Spelling: on or off, suggestions on a right-click | `main.js` (`offerSpelling`) | `Writing.tsx` (the switch), `Composer.tsx` (`spellcheck`) |
| Dictation, ⌘D (see [VOICE.md](VOICE.md)): the microphone in the page, engines (Apple's through `native/speech/`, Whisper, speech providers), sessions, spoken commands, Tidy up | `voice.js` (settings, engines, sessions), `phrases.js` (cutting at pauses, WAV), `speech.js` (providers and keys), `whisper.js` (whisper.cpp's server, models), `/api/voice…` in `index.js`, `write.js` (`tidy`); `main.js` (`microphone`, `hearOnlyHere`); `native/speech/main.swift` (built by `scripts/build-speech.sh`) | `voice.ts` and `pcm-worklet.js` (audio to the server), `Dictation.tsx` (`useDictation`, the strip, `useSpokenLine`, `DictationSettings`), `spoken.ts` (commands, language, fitting phrases in), `Composer.tsx` (`hear`, `obey`, `tidy`), `Ai.tsx` (⌘D in the ⌘J lines), `App.tsx` (`dictate-reply`) |
| Drafts kept on this Mac while written, and until Drafts takes them | `kept.js`, `/api/kept`, `saveToDrafts` in `index.js` | `Composer.tsx` (`keep`, `close`), `app/useCompose.ts` (`showDraft`, `keepAside`, `openKept`) |
| Markdown → HTML mail, quotes | `markdown.js` (Markdown → HTML, shared with the UI), `format.js` | |
| The composer's text, formatted as written: the toolbar, keys and Markdown typed, the link field, pasting (Markdown, HTML, links), find's marks; kept as Markdown, its element answering as a text area in Markdown positions | | `Editor.tsx` (`RichText`), `rich.ts` (schema, `parseMarkdown`, `serialize`, positions) |
| A shared document's name for its link pasted alone: Google Drive, OneDrive, SharePoint (the `files` permission) | `doclinks.js`, `/api/links/name`, `oauth.js` (`PERMISSIONS`) | `Composer.tsx` (`documentName`), `Editor.tsx` (`pasteLink`) |
| Replies, forwards, signatures in drafts | `/api/draft` | `drafts.ts` |
| Sending, Undo: Gmail through its API, Microsoft through Graph, the rest over SMTP | `send.js`, `apis.js` (`sendGmail`), `graph.js` (`sendMime`), `/api/send` | `app/useCompose.ts` (`send`) |
| Addresses and suggestions | `/api/contacts` | `AddressInput.tsx` |
| Send-as identities, signatures | `identities.js` | `Identities.tsx`, `Writing.tsx` |
| Templates, snippets | `templates.js` | `Writing.tsx` |
| Drafts in their own window | `/api/windows` | `ComposeWindow.tsx`, `main.js` (`openDraft`) |
| More main windows: ⌘N a whole one; a conversation, the calendar, Tasks or People alone in one (`focus=1`), each sent there by a dispatch: link | `/api/windows/main`, `tell` and `mains` in `index.js`, `main.js` (`openWindow`, `focused`, `show`, `newWindows` in `setMenu`) | `app/windows.ts` (`newWindow`, `linkOf`, `linkHere`, `windowCommands`), `App.tsx` (`arrived`, `lone`), `App.windows.test.tsx`, `Sidebar.tsx` (`newWindow`, `opensWindow`), `api.ts` (`mainWindow`, `focusedWindow`), `links.ts` (`message`, `people`) |
| mailto: and dispatch: links | `/api/events` (`tell`) | `mailto.ts`, `links.ts`, `App.tsx` (`openLink`) |
| Shortcuts actions (an App Intents extension in `Contents/Extensions`): New Message, Search Mail, Open Folder, Open Message by `dispatch:` links; Get Unread Count and Find Messages through `/api/shortcuts/…` with a key that only reads, found in `shortcuts.json` | `shortcuts.js`, `index.js` (`fromShortcuts`, `/api/shortcuts/…`), `main.js` (`tellShortcuts`, `forgetShortcuts`); `native/shortcuts/` (`Actions.swift`, `Dispatch.swift`), built by `scripts/build-shortcuts.sh` | |
| Raycast extension: Search Mail, Unread Mail in the menu bar, New Message, asking `/api/shortcuts/…` as the Shortcuts actions do | `shortcuts.js` | `raycast/` (`src/dispatch.ts`, the way to Dispatch, tested against the server by `dispatch.test.ts`; a command a file) |
| Mail in Spotlight, Settings → General: the mail kept, through `native/spotlight.swift` (signed as `com.fynsta.dispatch` in `scripts/harden-mac.sh`), each item the `dispatch:` link that opens it; `test/fake-spotlight.js` stands in | `spotlight.js` (`itemsOf`, `update`, `soon`), `cache.js` (`forSpotlight`), `main.js` (`continue-activity`) | `Settings.tsx` (`GeneralSettings`: `spotlight`) |
| Handoff of the conversation read: to another Mac's Dispatch, or Gmail's or Outlook's page | `handoff.js` (`webpageOf`), `index.js` `/api/reading`, `main.js` (`reading`, `continue-activity`) | `App.tsx` (`handedOff`) |
| Printing, PDF | `/api/print`, `/api/pdf` | `print.ts`, `main.js` (`print`) |
| Import and export: .eml, .emlx, mbox, Outlook's .pst and .olm; dragging mail out to the Finder | `mailfiles.js` (reading and writing the files), `archives.js` (.pst, .olm), `mail.js` (`sources`, `importInto`), `/api/eml`, `/api/mbox` (and `filesKey` in `index.js`), `/api/import` | `mailfiles.ts` (what was dropped), `app/useMailFiles.ts` (`saveEml`, `saveMbox`, `importFiles`, `importFolder`), `App.tsx` (`dropping`), `app/useTriage.ts` (`downloadOf` in `dragRows`) |

## People, feeds, calendar, tasks, AI

| Feature | Server | UI |
| --- | --- | --- |
| Person panel (see [PERSON.md](PERSON.md)) | `person.js`, `/api/person` | `PersonPanel.tsx`, `app/usePeople.tsx` (`personCommands`, `onPersonKey`) |
| Pictures of people | `pictures.js` | `Reader.tsx` (`Avatar`) |
| People / Contacts view: its head (count, find, All or Saved, address books) | `person.js` (`contactsOf`), `pictures.js` (`savedContacts`: Google's and every Outlook contact folder, read again each quarter hour) | `Contacts.tsx`, `app/usePeople.tsx` (`onContactsKey`, `contactsShown`) |
| Save to contacts (Google, Outlook, CardDAV) | `save-contact.js`, `/api/contacts/save`, `oauth.js` (`save-contacts` in `PERMISSIONS`) | `app/usePeople.tsx` (`savable`, `chooseWhereToSave`, `saveToContacts`, `saved`), `SaveContact.tsx` (asking for the permission) |
| New contact, typed in (C in People, the header's button there, ⌘K) | as Save to contacts | `NewContact.tsx` (`NewContactSheet`), `app/usePeople.tsx` (`contactPlaces`, `newContact`, `saveNewContact`) |
| The header's button: Compose, or what C makes in the calendar, Tasks and People | | `App.tsx` (`fresh`) |
| Address books: CardDAV (people as saved contacts) and LDAP directories (searched as typed, asked who someone is) | `addressbooks.js` (store, reading, search), `carddav.js`, `ldap.js`, `vcard.js`, `dav.js` (WebDAV shared with `caldav.js`), `/api/address-books`, `/api/directory`; read by `pictures.js`, which lists Google's and Outlook's own (`accountContacts`, `/api/account-contacts`) | `AddressBooks.tsx`, `AddressInput.tsx` (directory suggestions), `app/usePeople.tsx` (`directory`, `fromDirectory`) |
| RSS / Atom / JSON feeds, OPML | `feeds.js` (store, fetching), `rss.js` (parsing), `/api/open` and `main.js` (`open`, `openBehind`: an item's page, behind Dispatch) | `Feeds.tsx` (`FeedSettings`: Settings → Feeds, its own section), `Subscribe.tsx` (following one), `Sidebar.tsx` (`FeedsSection`: folders of feeds, folding, dragging feeds into them), `MessageList.tsx` (`feedIcon`: a feed's icon in comfortable rows), `app/feeds.ts` (`feedMenu`: the right-click menus of Feeds, its folders and feeds, which manage each feed), `app/useTriage.ts` (`openInBrowser`, ⇧O), `App.tsx` (`clickRow`, what a click on an item does) |
| Calendars (see [CALENDAR.md](CALENDAR.md)) | `calendars.js` (store), `gcal.js`, `mscal.js`, `caldav.js` (on `dav.js`) | `CalendarView.tsx`, `Calendars.tsx`, `DayPanel.tsx`, `calendar.ts` |
| Making, changing, answering events; reminders | `events.js` (iCalendar), `calendars.js` (Writing, Reminders), `/api/event`, `remind` in `main.js` | `Events.tsx` (line, editor, `useEventActions`), `parseEvent` in `times.ts` |
| iCalendar, recurrence | `ical.js`, `recur.js` | |
| Tasks (see [TASKS.md](TASKS.md)): the lists on this Mac, CalDAV task lists, Google Tasks, To Do, steps, links to mail, the order the user gives, changes that wait offline | `tasks.js` (store, sync, writing, `makeList`/`changeList`/`deleteList`, `order` and `positions`, `waiting`, `flush`; `tasks.db`), `todos.js` (VTODO), `caldav.js` (`taskLists`), `gtasks.js`, `mstodo.js`, `/api/tasks`, `/api/accounts/:id/tasks`, `oauth.js` (`tasks` in `PERMISSIONS`) | `TasksView.tsx` (view, page, line, picker, strip, `TaskMenu` on a right-click or `.`, `useTaskActions`), `TaskLists.tsx` (Manage task lists), `app/useTasks.tsx` (`openTasks`, `taskFrom`, `taskCommands`; `taskListMenu`, `newTaskList`, `renameTaskList`, `colorTaskList`, `deleteTaskList`: lists on this Mac, as folders), `tasks.ts` (groups, days, lists, `reordered`, `withOrder`), `parseTask` in `times.ts` |
| Apple's Reminders, on a Mac | `reminders.js` (runs the helper; a source for `tasks.js`, `REMINDERS`, `showReminders`), `native/reminders.swift` (EventKit, built by `npm run helper` and `scripts/package.sh`), `assets/Info.plist`, `/api/tasks/reminders` | `TaskLists.tsx` (Apple's Reminders), `whereKept` and `listName` in `tasks.ts` |
| Repeating tasks; tasks the AI suggests | `tasks.js` (`nextDue`, `nextOf`, in `change`), `todos.js` and `ical.js` (RRULE), `mstodo.js` (recurrence); `summary.js` (`suggestingTasks`, `tasksIn`), `/api/ai/tasks` | `parseTask` (`repeatIn`) in `times.ts`, `RepeatPicker` in `TasksView.tsx`, `repeatText` in `tasks.ts`; `SuggestedTasks` in `Ai.tsx`, `Reader.tsx` (`onSuggested`) |
| Tasks on their days, reminders, links | `tasks.js` (`due`, `dueToday`, `morningDue`), `index.js` (the reminders loop, `taskAction`), `remindTask` and `tasksDue` in `main.js` | `DayTasks` in `TasksView.tsx`, `CalendarView.tsx`, `DayPanel.tsx`, `tasksOnDay` in `tasks.ts`, `links.ts`, `Settings.tsx` (`NotificationSettings`, `ViewSettings`) |
| Files on tasks | `tasks.js` (`attach`, `detach`, `file`, `setFiles`, the `files` table), `todos.js` and `ical.js` (ATTACH, `fileId`), `mstodo.js` (`files`, `attach`, `download`), `/api/tasks/:id/files`, `/api/tasks/files/:file` | `Files` in `TasksView.tsx` (`useTaskActions`: `attach`, `detach`), `taskFileUrl` in `api.ts` |
| Opening mail by its Message-ID; `has:task` | `query.js` and `cache.js` (`rfc822msgid:`), `withTasks` in `query.js` with `mailWithTasks` in `tasks.js`, `withTaskMail` in `index.js` | `app/useTasks.tsx` (`openTaskMail`), `searches.ts` (`OPERATORS`) |
| Booking time through a Dispatch server (see [AVAILABILITY.md](AVAILABILITY.md)): free times, links, booking, cancelling, the page | `availability.js` (`freeTimes`, `isFree`, pure), `booking.js` (`booking.json`, `makeLink`, `book`, `cancel`, `allowed`, `mailOwner` the owner's mail), `bookpage.js` (the page, English and German), `index.js` (`/book` routes when `booking`, which `standalone.js` passes; `/api/booking…` on the Mac, `/api/link/booking…` and `/api/link/calendars` on the server), `link.js` (`publicAddress`, `setPublic`, `bookingDefaults`, handing over in `handOver`), `calendars.js` (`create`'s `uid`, `occurrenceOf`, `fetched`) | `BookingSettings.tsx`, `ServerSettings.tsx` (the public address), `Availability.tsx` (Share availability, and with `copying` Get a booking link), `Composer.tsx` (`bookingLink`, `shareIn`), `CalendarView.tsx` (`onBookingLink`), `app/useBooking.ts` (`booking`, `copyBookingLink`, `showBookingLinks`), `App.tsx` (the `booking-link` overlay) |
| Read receipts: asking for one (`receipt` in a draft, `Disposition-Notification-To`), answering one (Settings → General → Read receipts, `$MDNSent`), and one that came back | `receipts.js` (`receiptAsked`, `receiptFor`, `receiptOf`), `send.js` (`compose`, `deliver`), `sources.js` (`asksReceipt`, `receipt`, `filesOf`), `/api/receipt`, `/api/draft`, `accounts.js` (`receiptsAnswered`) | `Receipt.tsx` (`ReceiptAsk`, `ReceiptCard`), `Reader.tsx` (`MessageBody`), `Composer.tsx` (`toggleReceipt`, ⌘⇧R), `Settings.tsx` (`GeneralSettings`) |
| Invitations, RSVP, clashes, the title opening the calendar; one called off, and Outlook's cancelling without an invitation, matched to the event its calendar marks called off | `invite.js`, `/api/rsvp`, `/api/clashes`, `sources.js` (`inviteOf`, `calledOffAsk`, `calledOff`), `meetingmail.js` (Exchange's meeting message, by Message-ID), `/api/called-off`, `calendars.js` (`cancelledIn`) | `Invite.tsx` (`onShow`, `onRemove`, `MessageInvite`, `useCalledOff`), `Reader.tsx` (`onShowInvite`, `onRemoveInvite`), `app/useCalendar.tsx` (`showInvite`), `CalendarView.tsx` (`show` by uid) |
| Mail that came back: delivery reports read into to whom, why and the message it was | `bounce.js` (`bounceOf`, `reasonOf`), `mail.js` (`PARSING`: `keepDeliveryStatus`), `sources.js` (`bounce`, `filesOf`) ; the event whose invitation it was, and a booking's: `calendars.js` (`invitationTo`), `sources.js` (`invitationOf`), `/api/bounce/invitation`, `/api/booking/cancel` → `/api/link/booking/cancel/:token`, `booking.js` (`cancel`'s `untold`) | `Bounce.tsx` (`BounceCard`, `useInvitation`), `Reader.tsx` (`onFindMail`, `onShowEvent`), `App.tsx` (`openMail`), `app/useCalendar.tsx` (`showEvent`) |
| AI providers, keys, models named by family ("Opus"), the month's use and its cost (see [AI.md](AI.md)) | `ai.js` (`resolve`, `catalog`, `PRICES`, `costOf`, `count`), `/api/ai/check` | `Ai.tsx` (`AiSettings`, `ModelField`, `Usage`) |
| Write / rewrite with AI | `write.js`, `/api/ai/write` | `Ai.tsx` (`WriteBar`) |
| Summaries, asking a conversation | `summary.js`, `/api/ai/summary` | `Ai.tsx` (`ConversationAsk`) |
| Asking all mail, AI search | `ask.js`, `/api/ai/ask`, `/api/ai/query` | `Ai.tsx` (`AskMail`) |

## Keys, palette, settings, look

- Shortcuts: every one is defined in `ui/src/keys.ts` (`SHORTCUTS`, `FIXED`), run in `App.tsx` (`runShortcut`),
  listed in `Shortcuts.tsx` (the ? sheet), rebound in `KeySettings.tsx`. Off the Mac, `keyOf` takes Ctrl for ⌘ and
  `shown` writes keys as Windows and Linux say them.
- Windows and Linux: `ui/src/platform.ts` (`system`, `here`, the words that differ) and `server/system.js` (`here`);
  in `main.js`, links as arguments (`openLink`, `second-instance`), the tray (`keepInTray`), the taskbar's dot and the
  launcher's count (`badge`), the menu without the app menu (`setMenu`), autostart (`login`) and the keyring check
  (`keyring`); S/MIME without macOS's `security` in `server/smime.js` (`trustedByRoots`).
- Updating itself, on Windows and as an AppImage (not on a Mac yet, which wants a Developer ID): `server/updates.js` (electron-updater, set up in `main.js` `updating`, Help → Check for Updates…), `/api/desktop/updates`, 'update' events; `GeneralSettings` and `update-check` / `update-install` in `App.tsx`. Released by a `v*` tag in `.github/workflows/ci.yml`, to the GitHub release `build.publish` names.
- Command palette: `Palette.tsx` draws it and remembers what was run after what was typed (`picks`, in local storage);
  the commands are built in `App.tsx` (`runCommand`, `commands`, which takes each part's own from its hook in `app/`:
  `calendar.commands`, `tasks.commands`, `searchCommands`, …), with the words each is looked for by in
  `commandWords.ts` (`ALSO`, by command ID: a new command gets a line there). Finding by meaning, word groups in English
  and German, near spellings and the ranking: `meaning.ts` (`rank`, `WORDS`), which Settings' search uses too.
- Settings window: opened by ⌘,, the palette, the menu and the row at the foot of the sidebar (`Sidebar.tsx`, `onSettingsWindow`); `Settings.tsx` (sections in `GROUPS`, under headings, the section's title and × staying put as it scrolls (`.settings-body` in `styles.css`), filmed by `scripts/demo/examples/settings-window.js`; every field, button, choice and checkbox alike through the `.settings-body` controls in `styles.css`; each setting's name at the left and its control at the right: `Switch`, and `Choice` as a row of buttons or, where `asMenu` finds it says too much, a menu; something on or off for each of several (accounts, languages) a `Switch` a row, measured section by section by `settings-controls.js`; lists (accounts, saved searches, send-as addresses, snippets, templates) as `.settings-card`s, what adds one their last row (`.settings-card-add`); the search field finds settings through `INDEX` and `findSettings`: a new setting gets a line there; General, Notifications, Appearance, Advanced (`AdvancedSettings`), Views, Feeds (`FeedSettings` in `Feeds.tsx`); Calendars and Tasks are `CalendarSettings` and `TaskListSettings`), with each section's own file above. Notifications and the Dock's badge: `server/notifications.js`
  (`toNotify`, `badgeOf`), shown by `main.js` (`notify`, `badge`); opening at login: `main.js` (`login`).
  Saved by `server/accounts.js` (`settings`, `updateSettings`) through `/api/settings`.
- Languages: `i18n.ts` (`t`, `tn`, `tx`, `phrase`, `locale`), the German in `locales/de/` (one table per file it
  translates, checked by `i18n.test.ts`), the menu's and notifications' in `server/words.js`; Exchange's own folders'
  names: `server/mail.js` (`isExchange`, `exchangeOwn`), shown by `folders.ts` (`folderName`). Picked in Settings → General.
- VoiceOver: the list a listbox of options named by `spoken` and a status reading the selected row (`MessageList.tsx`);
  messages named by `heard`, and a status for N and P (`Reader.tsx`). More contrast and forced colors: `@media
  (prefers-contrast: more)` and `(forced-colors: active)` near the top of `styles.css`.
- Appearance and theme: `appearance.ts`; splash: `splash.ts` and `ui/index.html`; tooltips: `Tooltip.tsx`;
  toolbar buttons: `Toolbar.tsx` (`fitting`: what the toolbar leaves out as room runs short).

## Around the app

- Website: `site/` (`index.html`, `reference.html` (the overview) with a page for each part in `reference/`, `privacy.html`, `terms.html`, `images/`), deployed by
  `.github/workflows/deploy-site.yml`.
- Demo videos and screenshots: `scripts/demo/` (`run.sh`, `helpers.js`, `record.cjs` with `asGuest`, the browser of
  someone booking, `seed.mjs`, drivers in `examples/`; Google's and Microsoft's stand-ins for `PROVIDERS=1` in `providers/`, their APIs in `apis.mjs`; `shortcut.swift`, what Shortcuts' actions read, run by `record.cjs`); see AGENTS.md.
- Tests' doubles: `test/fake-backend.ts` (the server as the UI tests see it), `test/fake-imap.js`, `test/fake-tasks.js` (Google Tasks and To Do), `test/fake-reminders.js` (the Reminders helper), `test/fake-spotlight.js` (the Spotlight helper),
  `test/mail-servers.js` and `test/servers.sh` (Docker Dovecot, Mailpit, Radicale, OpenLDAP from `test/ldap/`), `test/ai-stub.js` (AI providers, and speech: OpenAI's transcription API and whisper.cpp's server).
- Packaging: `scripts/package.sh` for the Mac (`--share` puts `oauth.json` in its Resources, read by `oauthClients` in `server/accounts.js`, and leaves it in `dist/app`; `scripts/share-mac.sh` zips that with `assets/share/` to send), which has `scripts/harden-mac.sh` flip Electron's fuses and sign with the hardened runtime by `assets/Dispatch.entitlements` and `assets/Helper.entitlements`, the Shortcuts actions by `native/shortcuts/Actions.entitlements`; for Windows and Linux, electron-builder with `build` in `package.json`
  (`npm run package:windows`, `package:linux`), which `.github/workflows/ci.yml` runs after the tests on both. Plans for later: [PLANS.md](PLANS.md). Design mockups: `design/`.
