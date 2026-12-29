# Working on Dispatch

Dispatch is a keyboard-first Mac mail client: Electron (`main.ts`), a local server (`server/`, ImapFlow, Nodemailer,
mailparser) and a React UI (`ui/`). [MAP.md](MAP.md) lays out how the code is organised: start there rather than
reading around, and keep it current when an area is added or moves. The README is for working on Dispatch:
setting up, running, testing, filming, packaging, releasing and deploying the server. Features aren't described there;
the few a user needs told about go in the reference (below).

Change files with the Edit tool, not with shell commands (`sed`, `perl`, heredocs, `echo >`) or by rewriting a whole file
with Write, so the user can see what changed. Write is for new files. The one exception is the same mechanical change
in many files (an import path, a rename, a field added to every fixture), which a script may make.

The website's reference, `site/reference.html` (an overview, served at dispatch.fynnstarke.com/reference.html) and its
pages in `site/reference/` (one per part of the app), is for people using Dispatch. Its tables and lists hold every
shortcut, palette command and link: a change to one of those updates them in the same commit. A change that shows in a
screenshot there retakes it with `scripts/demo/examples/site-screens.js`. Pushing `site/` to `main` deploys it.

Its prose is not a changelog, and most changes add no sentence to it. Add one only for something important a user
would not find or guess by using the app: a feature with no visible way in (a key, a gesture, a link scheme), or one
that works differently from what its looks suggest. Before writing, ask whether someone who never reads the reference
would miss it; if they would see it the first time it matters, leave it out. When in doubt, leave it out, and say in your
report that you did. Never write:

- a button, menu item or card that shows where it is needed and does what its label says (an Add to calendar or Show in
  calendar button on a card, a Directions button);
- a bug fix, or an edge case put right (an emptied draft not being saved);
- how Dispatch does it: which API, protocol or format carries it, what happens in the background or on this Mac, how
  often something is fetched;
- how something looks, or that something asks first.

What it does say, it says in as few words as that takes, in the voice of the page it belongs to.

## Working style

A hard rule: leave the code you touch better than you found it. A change that adds to code also tidies the code it
lands in: extract functions with names that say what they do, take out what is written twice, and find the abstraction
two places share rather than copying one into the other. A function that grows a mode, a flag that sends it down two
different paths, is split in two instead. An argument that only changes a few values in what is otherwise the same work
stays one function.

Less code is better. Where a change makes something simpler to say, rewrite the hooks and modules it touches to say it
that way and delete what is no longer needed, rather than fitting the change around them. A change that ends with fewer
lines than it started with is a good one. A big diff is fine when it makes the code better: where the same thing is
done twice, as two parsers each keeping their own word lists, change both in the same change rather than leaving one
for later.

A module is one responsibility at one layer. Its length is no reason to split it, and a part only one module uses
stays in it unless it is another layer: a provider's way of doing it (`gmailFilters.ts` beside `mailbox.ts`),
something the window imports too, or a step above what its caller may import.

Before you report, read your whole diff again as its reviewer, not its author. For each function, type and route,
ask why it has the shape it has, and whether that shape follows from what it is for or from how the change happened
to get there. Shortcuts hide in the second kind:

- Something added beside what already does the job, rather than using or reshaping that.
- Things of one kind shaped unlike each other: opposites, siblings and pairs should look alike.
- A decision taken in more than one place, rather than once and handed on.
- A caller steering a function by what it passes, rather than calling the function made for that case.
- A rule moved only partly into its one place, with callers still deciding part of it or handing it what it should
  find out itself.
- Code shaped around its tests or its history rather than its job.
- Something one side needs reaching another side that doesn't.
- A case the code quietly leaves out rather than handling or refusing it.

No re-exports: a name is imported from the module that defines it, never passed on by another (`export … from`, or
`export { x }` of an import), and never exported under a second name.

No comments. A comment is a sign the code isn't saying what it means: rename the variable, name the constant, extract
the function, until it does. The one exception is a single line above code that works around something outside it,
which no name could carry: what a mail server, provider, protocol, browser, OS or library does ("Gmail refuses logins
past the connections an account may have"). Tool directives (`eslint-disable`, `@ts-expect-error`, `@vite-ignore`,
`@vitest-environment`) and the JSDoc type tags that checked `.js` files need are code, not comments. The field docs in
the API contracts (`server/api/*.ts`, `server/events.ts`, `extensions/dispatch.d.ts`) are the other exception.

That rules out doc comments on functions, types, props and fields, file headers and overviews, section labels, "see X"
pointers, TODOs, and narration in tests: a test's name says what it checks. Before committing, read every comment the
diff adds and cut each that isn't such an outside fact.

Always try to look for places to improve the app's code, design and user experience. If you see a way to make something better, do it, and say in your report what you did and why.

Particularly look for improvements in:

- Code architecture (no duplication, clear separation of concerns, ...)
- User experience (keyboard-first, discoverable, consistent, ...)
- Design (typography, spacing, color, ...)

If you disagree with a change, ask why it is done that way. If you still disagree, say so in your report, and leave it out of the commit.

Dispatch has no users yet. Change settings, stored data and APIs as the design needs, with no fallbacks or migrations
for what was saved before. That holds for the extension API (`extensions/dispatch.d.ts`) too: change it and the
extensions in `extensions/` together, with no care for others written against it.

The same goes for behaviour: a change that makes the code simpler or the app more alike is not held back because
something would then work differently. Make it, or where it isn't yours to decide, propose it, and say plainly in your
report what someone would notice: what used to happen, and what happens now.

## One rule, one place

Don't write the same rule, list or table twice. Before writing a check, a list of names or a helper, look for the one there
is and use it. What both the server and the window need, such as what a folder's name may be, lives once, in a module under
`server/` with no imports of the server's own, which `ui/src` imports. `server/text/fold.ts`, `server/text/markdown.ts` and
`server/mail/foldernames.ts` are such modules: TypeScript the window's strict check reads as it is, so they are typed
once, in the module itself. Its words are English, marked with `phrase`, and each side says them through its own `t`. To check something in the window before the server would, import the
server's rule; don't copy it.

The same goes for what the window shows and what is worked out for it. Before building a picker, a field, a card, a menu
or a dialog, find the one the app already has for that job (`When` picks a time, the palette a command, `Note` is a card
above a message) and use it, giving it what it lacks; before working something out, such as which times are free, what
clashes or who someone is, find where the server or the window already does. Look in MAP.md, then search for the words
the app shows for it. A second way to do what the app already does is a second thing for the user to learn. When the one
there can't serve, say why in your report.

The same goes for what the API carries. A route is listed once, with what it is given and answers, as valibot schemas
in its area's `server/api/<area>.ts`; its route file gets its `app` from `serving(server, routes)`, and the window calls it with
`call('PATCH /api/tasks/:id', …)`, never with a type written at the call. A type there is its schema's
(`export const Feed = v.object(…)`, `export type Feed = v.InferOutput<typeof Feed>`), never written beside it. An event
the server sends is one of `server/events.ts`'s. `npm run typecheck` checks both sides.

Both sides also check as the app runs: the server what a route is sent, before its handler (`serving`,
`server/routes/serving.ts`), and the window what it answers, its stream's lines and the events (`call`). So a handler
checks only what a schema can't say (a list isn't empty, an end comes after its start), never a type, and doesn't
coerce; a key the schema doesn't list is dropped on the way, so a field a route carries is in its schema; and a test's
or the fake backend's answer is a whole one. A setting's default is in its schema (`server/api/settings.ts`) and
nowhere else.

What can be asked of a thing is a method on its class, not a function beside it or an expression at each caller:
`occurrence.isAllDay(day)`, `task.isLate(now)`, `folders.byRole('inbox')`, `thread.conversation()`. A class of the
API's holds its schema's fields and never changes (`holding` and `made` in `server/api/contract.ts`, as `Occurrence`
in `server/api/calendar.ts`); `with(change)` makes the copy, never a spread, which leaves the methods behind. The
window gets instances from `call`; the server makes what it builds with `new`. What goes to `desktop/`, to an
extension or into a file arrives plain, and is typed as plain. A function stays a function where its subject isn't
one thing (several tasks, a thread and the folders), where callers have only a part (`timed(due)`), or where it needs
the window's `t`.

## Text in the app

The same holds for hints, notices and tour steps in the app: one short sentence, or none, that tells the user
something they need and wouldn't guess. Leave out:

- where something is kept or who else sees it ("…where Gmail and your phone see it too", "…on this Mac alone");
- what happens in the background: how often something is fetched, that it is downloaded once or checked, that it runs
  while Dispatch is closed;
- what a switch's "Off" does, or what its options already show;
- why a provider doesn't allow something: say where it can be done instead ("Set in Outlook on the web"). Keep the
  why where people stumble without it, such as Apple letting no other app use the Apple Account password;
- a question that repeats the buttons below it;
- a path into system settings, unless the user has to go there.

Say it plainly, as you would tell someone at your desk:

- What the user does comes first, as an instruction: "Turn it on in Settings → AI", "Sign in again to let Dispatch
  read this account's calendars", not "Settings → AI turns it on" or "Dispatch may not read… yet. Signing in again
  allows it". The account sign-in hints are the model: "Make sure that IMAP is turned on in GMX's mail settings,
  under POP3 & IMAP."
- Providers, servers and settings don't act like people: not "GMX lets mail apps in once…", "{name} says to slow
  down", "Google lets no other app move it". Say what is true or what to do: "Gmail made this event, so it can't be
  moved."
- Say what a word means: "needs", "accepts" or "refused", not "takes" ("iCloud takes an app-specific password here",
  "the server didn't take it"), "would not" or "came changed on the way". "Gmail takes labels of up to {n}
  characters" is fine: it states a limit.
- No reasons, asides or narration the user can't act on: "…which encrypted mail needs so you can read it later",
  "Dispatch can't tell it from that username", "It is kept:". Cut them, and the sentence still says all it must.
- Nothing the screen already says: not "Edit contact adds one" under an Edit contact button, nor "macOS asks once"
  before macOS asks.

The app's English is American: organization, canceled, labeled, color.

A German text in `ui/src/locales/de/common.ts` shows on every screen that says it: change it only for all of them. To
word one screen differently, give its text a context (`t('Open', undefined, 'conversation')`) and translate
`'conversation|Open'` in that screen's table.

## Commands

A command's label that names something, in ⌘K or a right-click menu (a list, a feed, a folder, a person, a subject, a
name typed for something new), is made with `named` (`ui/src/components/Palette.tsx`): the name shows in italics, without quotes,
and stays plain text for finding the command. A menu opened on the thing itself (someone's, from their name or picture)
doesn't name it again: "Block", not "Block Anna".

A label ends in "…" when choosing it asks for more before anything happens (a form, a picker, a file panel, a
confirmation), wherever it shows: ⌘K, the menu bar, a right-click menu or a button. One that acts at once, starts a
draft or opens a page to look at has none. A command says the same label everywhere.

## Git

- A commit's first line is a short header in the imperative, a few words saying what the commit does (`Add send later`,
  `Fix saving a blanked reply as a draft`, `Move the outbox into mail.db`), not how things stand after it; the whole of
  it, what the user sees and why, goes in the message's body below a blank line.
- No merge commits. Bring a branch up to date by rebasing it onto `main`, and land it on `main` as a fast-forward, so history stays one straight line.
- Once the user agrees to land a branch, finish in one go, without asking between the steps: rebase it onto `main`, fast-forward `main`, push `main`, then move the session back to the main checkout (`mcp__ccd_directory__change_directory`), remove the worktree and delete the branch.

## Fixing bugs

- Find the cause before changing code, and don't ship a speculative fix. Reproduce the bug first, with a test that fails
  for the reason the user saw (a real keyboard sends `keyCode`, `fireEvent` doesn't: say so in the test), and check that
  it fails again with the fix stashed. If it can't be reproduced, say so and ask, rather than guessing.
- Fix the cause where it is, not where the bug happened to show. When a shared function or a library's behaviour is
  wrong, fix it there for every caller. How many callers, files or tests that touches is never a reason to patch one
  caller around it instead.

## Testing

- `npm test` runs the unit tests (vitest), `npm run typecheck` the UI's types and what the server sends it (events, routes' answers) and that no modules import each other in a cycle, `npm run test:servers` the tests
  against Dovecot and Mailpit in Docker. The server's tests are written without types; the typecheck checks only that
  what they import, and what they `vi.mock`, is there, and that they use no name they don't define or import
  (`scripts/checks/test-imports.mjs`).
- To have a module's function do something else in a test, spy on the module and stand the function in, rather than
  writing a factory: `vi.mock('../calendar/reading.ts', { spy: true })`, the module imported as usual, and in
  `beforeEach` `standIn(reading, { event: () => state.event })` (`test/stand-in.ts`); the rest of it runs for real
  (`server/bookings/booked.test.ts`). Mock the module that defines the function, never one that only uses it.
  `vi.resetAllMocks` and `vi.restoreAllMocks` put every spy back to the real thing, so stand-ins go in `beforeEach`,
  after any reset (`standInMocks` in `test/backend-mocks.ts`). Only a package that can't load in Node, as `electron`,
  keeps a factory.
- A test's name says the behaviour in a few words ("does not show any while a menu is open"), not each case its body checks.
- Run only the test files relevant to the change, such as
  `npm test -- ui/src/settings/Settings.test.tsx server/mail/sync.test.ts`. Several agents share this Mac; don't `pkill`
  vitest, as it kills other agents' runs, or switch off per-file isolation (`isolate: false`).
- Test runs and demos take turns (`tools/turn.mjs`): two go at once on this Mac, only one of them a full `npm test`, and
  the rest wait, saying so. So name all the files in one run rather than starting several, and don't raise
  `--testTimeout` against load: a test that times out in its turn is slow or broken. Start a full run, `test:servers` or a
  demo in the background and go on with other work; you are told when it ends, so don't `sleep` or poll for it.
- Never use the user's real mail accounts or their running Dispatch. The headless backend shares the installed app's
  data unless it gets a folder of its own: `--user-data-dir=<scratch folder>`. Test mail goes to Dovecot and Mailpit.
- Don't launch, focus or drive windows on the user's screen (no `open -a`, visible test windows, Quick Look or
  notifications): they work on this Mac while agents run. Verify headlessly.
- Other agents may work in parallel: use your own git worktree and your own ports. Put the worktree under
  `.claude/worktrees/` in this checkout, never beside it (`../dispatch-…`): the app's file pane opens only files inside
  the session's folder, so the user can't see changes made elsewhere. Once you create a worktree, move the session into
  it (`mcp__ccd_directory__change_directory`), so the app's diff pane shows its changes.
- Tests, seeds and demos use made-up people, never real names or addresses, not even ones from the user's own
  screenshots or mail.

## Prove your work with a video

When a change adds or alters a flow in the app, something the user does over several steps, record it doing what it
should and hand the video over with your report. A change to how something looks (a size, a colour, a layout) needs
no video, but stills of it, sent in the chat as for a video (see "For stills" below); a simple bug fix that changes
nothing on screen needs neither: its test shows it.

```bash
scripts/demo/run.sh scripts/demo/examples/forgotten-attachment.js
```

`run.sh` starts Dovecot and Mailpit in Docker on free ports, a headless backend with a throwaway data folder, seeds a
test account with mail, films the app in an offscreen window as large as the main display's work area (nothing shows
on screen) while a driver script acts in it, and cleans everything up. It writes `demos/<driver>.mp4` (ignored by git)
and `demos/<driver>-sheet.jpg`, a contact sheet with a still every 3 seconds, and prints what the driver returned and
the mail that reached Mailpit.

Filming takes a third of the video's length: the page runs three times as fast as the video plays (its timers, clock
and animations) while frames are taken three times as often. `SPEED=1` films in real time, `SPEED=2` at twice. Where
the driver only waits (`sleep`, `nextPdf`) and the picture stays still for over a second, as while a message sends or a
PDF is made, the rest of the wait is cut; while a helper acts (`say` holding a caption, `press`, `typeIn`, `click`)
every frame is kept, and `act(fn)` does the same for a driver's own step. `CUTS=0` keeps every wait.

To show your change:

1. Write a driver in `scripts/demo/examples/<feature>.js`, after `forgotten-attachment.js`: one async function given
   the helpers in `tools/demo/helpers.js` (`until('the sent row', () => row(/Sent/), ms)` to wait for something and get it, failing after `ms` (20 s), `say` for captions, `press` to show a key while it is pressed, `keydown(el, key, modifiers)` for a key with none shown, `typeIn`, `setValue(el, text)` to fill a field at once, `palette('Manage calendars')` to run a command from ⌘K,
   `click` with a visible pointer, `rightClick` for an item's menu, `menu()` for what it offers and `menuItem('Move to…')` for one of its items, `paletteItems()` for what ⌘K offers, `button(/Send/)` for a button by its text or label, `compose()` to start a message with C, `sent()` to wait out Undo send, `reveal` to scroll something into view, `pointAt` to rest the pointer and the mouse on something without clicking, so what shows on hover shows (`pointAt(null)` takes it away), `drag` to drag something by it, `sweep([x, y], …stops)` for the real mouse pressed, moved over the stops and let go, as to select text (`pdf-notes.js`), `dragFile(path, stops, 'drop' | 'leave' | 'cancel')` for a file of the checkout dragged in from outside as a real drag, which a message's frame takes as it would (`drop-hint-stuck.js`), `wheel(el, dy, dx)` for a real wheel gesture over something, which scrolls what Chromium picks under the pointer (`wide-mail-scroll.js`), `field`, `recipients('To')`, `top`, `row`, `body` for the composer's text (which takes and gives its Markdown as `value`), `nextWindow()` and `showWindow(id, { left, top, width, height })` for a window a draft or a link opens, shown over the app, with `inWindow(win)` the same helpers in it and `showing(id)` whether it still shows, `notifications()` for what notifications showed, drawn in the page's corner when run with `NOTIFY=1`, and `dismissNotifications()` to take them away (`notification-cards.js`), `menuBarPopover()` for the menu bar's popover, shown as a frame in the page's corner (`menubar.js`), `paste(el, { 'text/plain': … })` for what ⌘V pastes, `pickFiles` in place of the file picker, `fileOf(path)` for a file of the checkout to drop or pick, `network(false)` and `network(true)` to take the mail and CalDAV servers away and back, `deliver({ to, from, subject, text or html })` for mail to arrive in a test inbox as another server would deliver it (`arrival-content.js`), `consent()` to allow what Dispatch asks Google or Microsoft for, `savedContacts()` for the contacts saved there and `contactChanged({ account, email, title or mobile })` to change one as a phone would, `slowDown({ searches, moves })` for Google's and Microsoft's IMAP stand-ins to take that many ms over each search or move, as a slow server (`conversation-slow-server.js`, `move-back-to-inbox.js`), `guest({ go, fill or click })` for a page, such as a booking page, as someone else's browser shows it, `reminders()` for what Apple's Reminders hold and `reminders({ list, title, day })` to add one as the iPhone would, `spotlight(query)` for what Spotlight holds of a search (the stand-in in `test/fake-spotlight.ts`), `shortcut('unread' | 'find' | 'accounts', query)` for what a Shortcuts action reads, asked as the actions ask it, `speak(seconds)` for dictation to hear, a tone in place of a microphone). Return what you
   saw at each step (`seen.push(…)`), so the printed result proves the state the video shows.
2. If it needs particular mail, put `<feature>.seed.json` beside it (same shape as
   `forgotten-attachment.seed.json`: the account, its signature, inbox messages, and `others`, more accounts without mail;
   `identities` adds send-as addresses ({ name, email }) as Settings → Identities does (`reply-all-own.seed.json`);
   `settings` sets more of Settings to begin with, such as saved `searches`, as `split-inbox.seed.json` does; `"midweek": true` counts events' days from this week's Wednesday rather than today, so a week view holds them whatever day it is filmed on, as `site-screens.seed.json` does); otherwise `seed.mjs` seeds two.
   `feeds` turns feeds on and follows them, served on this Mac by `feeds.mjs` with a page per item (`feed-folders.seed.json`:
   each `{ title, folder, items: [{ title, text or html, author, minutesAgo, seen, starred }] }`; `feedFolders` adds empty folders;
   `"portless": true` serves a feed at `http://feeds.test`, as pictures in feed and mail pages load only from portless
   addresses, `{web}` in a message's html being that site too, `feed-pitfalls.seed.json`).
   An item's `refused` is how many times its page answers 503 before it loads (`article-failed.seed.json`).
   `reminders` is what Apple's Reminders hold, `{ access, lists: [{ name, color, reminders: [{ title, day, at, repeat, important, done }] }] }`:
   every demo answers Reminders from a stand-in (`test/fake-reminders.ts`), never the user's own (`reminders.ts`).
   `translate` is what Apple's translation answers, `{ languages, missing, replies: [{ when, text }], cancels }`, from a
   stand-in too (`test/fake-translate.ts`), never this Mac's; Download takes a language off `missing` as Apple's prompt
   would, unless `cancels` (`translate.seed.json`, `translate-download.seed.json`).
   `voice` dictates through a stand-in for Whisper that hears each `speak()` as the next of its `phrases`
   (`dictation.seed.json`); film it with `SPEED=1`, as the audio keeps real time.
   `shared` makes folders other users share with the account, each `{ owner, folder, rights, messages }` (`shared-folders.seed.json`).
   With `PROVIDERS=1`, `busy` is when other people are busy, by address `[{ day, at, minutes }]`, as Google and Microsoft tell
   it; whom it leaves out, their calendars aren't shared (`guest-free-busy.seed.json`). `forwarding` is the addresses Gmail has
   confirmed for forwarding, by account (`filter-forward.seed.json`).
   `"withoutDone": true` gives the account no Done folder, as at Posteo (`no-done-folder.seed.json`).
   An attachment's `mb` makes it that large (`large-attachments.seed.json`).
   `"welcome": true` leaves the mail on the servers but no account in Dispatch, to film a first run; the driver adds it
   with the test servers' ports from `servers` (`first-run.js`).
   `"server": true` runs a Dispatch server beside the backend (`server/standalone.ts`, as the Docker image does), whose
   address and token the driver finds in `servers.dispatch` to link to; what it holds is printed (`dispatch-server.js`).
   For Google or Microsoft accounts, run with `PROVIDERS=1`: in place of Docker, IMAP hosts in memory and Google's and
   Microsoft's sign-in and APIs answered on this Mac (`tools/demo/providers/`). The seed gives each account a `kind`,
   `contacts`, `allowed` (permissions granted beyond signing in's and calendars, which every account has) and `denied` (those left unticked, as `calendars` to film an account without them, `calendars-on-their-own.seed.json`) by address; signing in again shows a consent screen
   that `consent()` clicks through, and the contacts saved are printed (`save-to-contacts.js`, `labels.js`).
3. Run it, then check the result before sending anything: read the printed driver result and the Mailpit list, and
   look at the contact sheet (one image, readable with your image viewer) for wrong states, leftover popups or
   captions out of step. Fix and run again until it is right.
4. Send the user the `.mp4` in the chat itself, as a file they can play there (where you can send files, such as with
   `SendUserFile`), not only its path, and say in a line what it shows.

For stills instead, such as the screenshots on the website, a driver calls `shot('<name>')` and `SHOTS=<folder>` saves
each as `<name>.png`; `THEME=light` or `dark` and `SCALE=2` (Retina) set how they look, and `MEDIA=prefers-contrast:more` or `forced-colors:active` films them as with the system's contrast settings (`contrast.js`). Stills are
1280×800, videos the screen's size; `WIDTH` and `HEIGHT` set another. `site-screens.js` takes the website's.

Things that trip drivers up:

- Keys are dispatched as `KeyboardEvent`s: global keys on `document.body`, composer keys where focus is
  (`keyHere`). A synthetic ↵ doesn't press a button; click the focused one instead.
- Never let a native dialog open (the file picker, `confirm`): it would land on the user's screen. Use `pickFiles`,
  and avoid paths that call `confirm` (Discard on a non-empty draft).
- Printing and Save as PDF open no dialog in a demo: the backend writes what ⌘P would print as a PDF, and downloads
  save without asking, both into the work folder's `saved/`. `nextPdf()` waits for the next one, and `showPage(pdf)`
  shows its first page over the app (`showPage(null)` hides it).
- Save all asks for no folder in a demo either: it saves a message's attachments into `saved/Downloads`, which `run.sh`
  lists at the end.
- Sending waits five seconds for Undo: `await sent()` at the end, or the last message never goes.
- The driver's waits pass at the page's speed, but the mail servers and the backend keep real time: wait for what the
  backend does by its result (`nextPdf`, a row that shows) rather than for a fixed time, or try `SPEED=1` if it misses.
- `top()` puts the caret at the top of the message. Read what dictation wrote from the textarea's value, not through
  `top()`, or the next phrase goes in at the top.
- Pick an address suggestion (↵ in the field) rather than leaving the list open over the next field.
- `KEEP=1` keeps the work folder with the frames and `backend.log`; `scripts/demo/encode.sh <frames> <out.mp4>`
  re-encodes. Without ffmpeg installed, encoding runs ffmpeg in Docker.

## Windows and Linux

Dispatch runs on Windows and Linux too: off the Mac, Ctrl is ⌘ (`ui/src/platform.ts`, `keyOf` and `shown` in
`ui/src/keys.ts`), `main.ts` has the tray and links as arguments, and `desktop/menu.ts` the menu without the app menu. A change that
shows keys or says "this Mac" goes through `shown` and `here`. To check them from this Mac:

- `.github/workflows/ci.yml` runs the tests and builds the installers on `windows-latest` and `ubuntu-latest`, each night on
  `main`, for a version tag or when started (`gh workflow run ci.yml --ref main`); the runs' artifacts are the installers. Build them
  there: this Mac's Docker emulates amd64 with qemu, under which Wine, which the Windows installer needs, crashes.
- The unit tests on Linux: copy the worktree without `node_modules` into the scratchpad and run
  `npm ci && npm test` there in `node:24` in Docker, with `ELECTRON_SKIP_BINARY_DOWNLOAD=1`.
- `SYSTEM=windows` (or `linux`) with `scripts/demo/run.sh` films the UI as it is there.

## Testing the packaged app's links

To check that macOS hands `mailto:` or `dispatch:` links to a packaged build without a window on the user's screen:

- Package a copy with another name and bundle ID (`npx electron-packager . DispatchLinkTest --app-bundle-id=com.fynsta.dispatch.linktest --protocol=dispatch …`), never with `npm run package`, which replaces `~/Applications/Dispatch.app`.
- Put it in a folder that isn't temporary, such as the ignored `dist/`. Launch Services marks apps under `/private/tmp` as launch-disabled, and they never get links.
- In the copy's `main.ts` only (`npx asar extract` its `app.asar` into `app/`, then re-sign ad hoc):
  - change `app.setName` to the copy's name, so it gets a keychain item of its own instead of asking for Dispatch's;
  - make `show()` only `server.tell(event)` when headless.
- Register the copy with `lsregister -f`. Launch it with `open -g -n --env DISPATCH_HEADLESS=1 --env DISPATCH_PORT=<free port> --env DISPATCH_TOKEN=… <app> --args --user-data-dir=<scratch>`. Open its UI in the browser pane and send links with `open -g '<link>'`, which keeps them in the background.
- Afterwards: quit the copy, `lsregister -u` it, delete it and its data, and `security delete-generic-password -s "<Name> Safe Storage"`.
