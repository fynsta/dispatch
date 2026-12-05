# Tasks

A design for tasks in Dispatch: the to-dos people keep in Google Tasks, Microsoft To Do and CalDAV servers, and a list
on this Mac for accounts that have none, shown in a view of their own, in the calendar on their day, and beside the mail
they came from. All five phases are built (see Phases): the list on this Mac, CalDAV's, Google Tasks, Microsoft To Do and Apple's Reminders on a Mac, tasks on their days in the calendar, reminders, links, repeating tasks and tasks the AI suggests from a conversation. It builds on the calendar (see [CALENDAR.md](CALENDAR.md)): the same kind of
provider modules, a local copy kept in step in the background, the one-line entry read by [times.ts](../ui/src/times.ts),
and permissions asked for when they are first wanted, as Save to contacts asks.

## What a task is here

The fields all three providers share, and only those, are what Dispatch shows and edits everywhere: a **title**,
**notes**, a **due day**, **done or not** (with when), the **list** it is in and its **order** there. What only some
keep is shown where it is kept and left alone elsewhere, never faked:

| | Google Tasks | Microsoft To Do | CalDAV (VTODO) | On this Mac |
|---|---|---|---|---|
| Due | a day (the API drops the time) | a day (To Do shows the day; a time is its reminder's) | `DUE`, a day or a time | a day or a time |
| Reminder | none | `reminderDateTime` | `VALARM` | a time |
| Subtasks | one level (`parent`) | checklist items, plain text | `RELATED-TO` | one level |
| Important | none in the API | `importance` | `PRIORITY` | a flag |
| Repeating | not in the API | `recurrence` | `RRULE` | not at first |
| A link to mail | `links` of type `email`, read only | `linkedResources` | `URL:mid:<Message-ID>` (RFC 2392) | Dispatch's own |
| Files | none: `links` are read only and the API has no upload | `attachments` (a file up to 3 MB in one request) | inline `ATTACH` (base64) | in `tasks.db` (up to 25 MB) |

So the editor shows a time beside the due day only for a list that keeps one, and the reminder only where there is one
to set.

## Where tasks come from

As for calendars, each source is a small module with one shape:

```
{ KEEPS, of(account), checkAccess(account), lists(account), changes(account, list) → { cursor, all | changed, removed },
  create(account, list, fields) → remote, update(account, list, task, patch), remove(account, list, task) }
```

CalDAV keeps whole iCalendar resources, as calendars do, so tasks.js writes it itself (`todos.ts`); Google's
(`gtasks.ts`) and Microsoft's (`mstodo.ts`) give each task's fields. Moving a task to another list is made there and
deleted here, for every source; To Do makes a task a checklist item the same way, having no call for it (`reparents`).

| Source | Protocol | Incremental sync | Consent |
|---|---|---|---|
| Google | Tasks API v1, a new `gtasks.ts` | `updatedMin` with `showDeleted` and `showHidden`, and the open tasks whole once the list's etag has changed, as a move leaves a task's `updated` alone; there is no sync token | `https://www.googleapis.com/auth/tasks` (sensitive), asked for the first time Tasks is turned on for the account, not at sign-in |
| Microsoft | Graph `/me/todo/lists/{id}/tasks/delta`, a new `mstodo.ts` | delta link | `Tasks.ReadWrite`, a token of its own as calendars have, asked for when Tasks is turned on |
| Password accounts (Fastmail, Nextcloud, Radicale…) | CalDAV: the collections [caldav.js](../server/calendar/caldav.ts) now skips for naming only `VTODO` | `sync-collection` REPORT, ctag and etags otherwise | The account's password |
| Apple's Reminders, on a Mac | EventKit, through `native/reminders/main.swift` (built into the app as `dispatch-reminders`), run by `reminders.ts` | none to ask for: every list whole, and again whenever EventKit says Reminders changed | macOS asks once; refused, only System Settings → Privacy & Security allows it |
| On this Mac | none: Dispatch's own | none | none |

What that means for the order of work:

- Google's scope joins *Data Access* and the justification in [PLANS.md](PLANS.md) before verification is submitted.
- `Tasks.ReadWrite` will need an organisation's admins, as calendars and mail do. So the Mac's list, CalDAV and
  Google come first; Microsoft once allowed.
- iCloud's Reminders left CalDAV in iOS 13, so iCloud accounts get none of theirs that way. On a Mac, EventKit reaches
  them instead (phase 5): this Mac's copy, which Reminders keeps in step with iCloud and so with the phone. Windows and
  Linux have no way to them that isn't iCloud's private API, so they go without, and say so.
- Outlook's *Flagged email* list is left out: it is the account's flagged mail, which Dispatch already shows as Starred,
  and a task there can't be changed apart from its message.

## Storage: `tasks.db`

Unlike `calendars.db`, it is kept with the settings and goes into Time Machine, because the list on this Mac is held
nowhere else. The providers' tasks in it are a copy that can be fetched again.

- `lists`: `id`, `source` (an account, or `local`), `remote_id`, `name`, `color`, `writable`, `hidden`, `cursor`,
  `checked`, `failures`, and what the source keeps (`keeps`: time, reminder, subtasks, importance, repeat), which the
  editor reads.
- `tasks`: `list`, `remote_id`, `parent`, `position`, `title`, `notes`, `due` (a day, or an instant with its zone),
  `remind_at`, `important`, `done_at`, `rrule`, `etag`, and the task as it came (VTODO or the provider's JSON), so a
  change sends back what Dispatch does not understand, as events do.
- `links`: `(task, account, message_id)`, the conversation a task was made from. Kept here for every source, and
  written to the source as well where it keeps one (Microsoft's `linkedResources` with `applicationName: Dispatch` and
  the Message-ID as `externalId`; CalDAV's `URL:mid:`), so another Mac running Dispatch finds it too.
- `files`: `(id, task, remote, name, type, size, content)`, a task's files. On this Mac and on CalDAV the bytes are kept
  (`content`; CalDAV's are the inline `ATTACH` lines of the VTODO, read again whenever its resource is, with `remote`
  their ID, a hash of name and content, so one can be taken out of the resource again); To Do's are listed without them
  and fetched when one is opened. A trigger drops a task's files with it. A database made before this takes the table up
  when opened, with no new version.
- `positions`: `(task, position)`, the order the user gave tasks with `⌥↑`, `⌥↓` or dragging, Dispatch's own for every
  list and kept apart from the tasks, which a sync makes again. A task never put in order has none and comes after,
  as made; the first reorder gives every task a place, so nothing else moves (`order`).
- `typed`: `(task, due, remind)`, a repeating task's time as its rule gave it, a wall time, where that time is not one
  that day (02:30 the night the clocks go forward) and the instant kept is an hour later, so the next comes back to
  02:30 (`nextOf`). Kept apart from the tasks, and read only while the task's instant is still the one it gives.
- `waiting`: what is to be done at an account's server that can't be reached, in order (see Sync).
- An FTS table over title and notes.

**Sync** runs beside the calendars' in the same round (`start` in [calendars.js](../server/calendar/calendars.ts) shows it): at
start, every five minutes, and at once after a change made here. A change is made in the copy at once and waits in
`waiting` ([waiting.js](../server/tasks/waiting.ts), see [COPY-FIRST.md](COPY-FIRST.md)), as mail's actions wait in
[outbox.js](../server/mail/outbox.ts), and is done at the server behind the answer (`soon`): for CalDAV the resource to put or
delete, coalesced per resource; for Google and Microsoft the task to make, change or delete, a task made with an ID of its
own (`w…`) until the server gives it one (`renamed`, told the windows so the task picked follows it), and in To Do a file
to add or take away, shown as being added meanwhile. Anything changed after waits behind it, and the account's lists are
not fetched meanwhile, which would take the changes back. Then the lists are fetched again, whole after a refusal. While
the server can't be reached (`unreachable` in [reach.ts](../server/net/reach.ts)), what waits stays, each round and Fetch
again try it again (`flush`), and Tasks says the list's changes wait; what the server refuses is dropped and told of.
Apple's Reminders answer on this Mac, and are changed there first.

**Tasks from Gmail.** A task Gmail's *Add to Tasks* made carries a link to its thread. Dispatch asks the Gmail API
(which the mail scope covers) for that thread's Message-IDs, so the task opens its conversation here as well.

## What the user sees

- **Tasks view.** In the sidebar's foot under Calendar, with the number due today or overdue; `G K` (Gmail's key for
  Tasks) or ⌘K → Tasks. It takes the place of the list and the reader, as the calendar does, and is laid out like mail:
  a list of tasks on the left, the one picked on the right with its notes, its subtasks and the conversation it came
  from. Its head, as the calendar's, switches between **Today** (overdue and today, from every list), **Upcoming** (by
  day), **Anytime** (no day) and **Lists** (each account's lists, then *On this Mac*) with `⌘1` to `⌘4`. Done tasks fold
  away at the foot. A mockup of all this is [design/tasks.html](../design/tasks.html).
- **Keys, the mail's where they mean the same.** `J`/`K` move, `↵` or `O` opens a task to edit it inline, `E` marks it
  done (and again, not done), `H` gives it another day with a picker of its own, `V` moves it to another list, `!` makes
  it important, `#` deletes it, `Z` undoes, `⇧O` opens the conversation it came from. `C` makes a new one; `Tab` on a
  task makes it a step of the one above, and its page adds and deletes steps. `/` finds tasks.
  `⌥↑` and `⌥↓`, or dragging a task onto another, reorder: anywhere in Lists, which show the user's order, and Anytime;
  in Today and Upcoming, which go by day, only among tasks of the same day (`reordered` in tasks.ts). `Z` puts it back.
- **Files.** A task's page has Files, below its steps: each file a link that opens or saves it, × to take it away, **Add a
  file** or files dropped on the section to add more; a paperclip on the task's row. A list that keeps none (Google's,
  Reminders') says so in place of the button. Files go with a task that is deleted and brought back with `Z`, and with
  one moved to another list, which is refused for a list that keeps none while the task has files, rather than losing
  them. A file is at most 25 MB, and at most 3 MB for To Do, which takes no more in one request (a larger one would need an
  upload session). Later: files of the conversation a task is made from, `ATTACH` as a link (`VALUE=URI`), which is
  left as it came and not shown.
- **New task, anywhere.** `⇧T` opens one line, read as it is typed, as a new event's is: "Send Anna the contract
  friday 10:00 !" is due on Friday at ten, important; a day alone is a day. `↵` makes it in the list last used, `Tab`
  makes it and shows it in Tasks, whose page is the editor.
- **A task from mail.** `T`, reading or on a row, opens the same line with the conversation's subject and links the
  task to it; `↵` makes it in the account's own list, `⌘↵` makes it and marks the conversation Done, for inbox zero.
  The row then shows a small check circle beside its date, and the reader a strip under the subject: a ring to tick it
  off, the task and when it is due, and *Open in Tasks*. Marking the task done leaves the mail alone; marking the mail Done leaves the task.
  Search finds mail with an open task by `has:task`, which the server turns into the Message-IDs of that mail as
  `rfc822msgid:` terms every host reads (`withTasks` in query.js); `-has:task` leaves it out.
- **In the calendar.** Tasks due on a day show in its all-day strip, in the week and the day panel (`D`), with a ring
  to tick; in the agenda, above that day's events. Those overdue and not done show on today, not on the day gone.
  Settings → Views → *Tasks in the calendar* leaves them out.
- **Reminders.** A notification at the reminder's time where the task has one, or at the time it is due at, with
  *Done* and *Tomorrow* on it (`remindTask` in main.ts, the server's `taskAction`), and one each morning at a time set
  in Settings → Notifications, "3 tasks due today", which opens Today (`tasksDue`, `morningDue` in tasks.js, told once
  a day). Both follow the notification settings, as mail's do. A reminder is a VALARM at a time in CalDAV, To Do's
  `reminderDateTime`, and this Mac's own; Google keeps none, so its lists offer no reminder.
- **Turning it on.** A Tasks switch in Settings → Views, on by default, as Calendar's is: off, the view,
  the keys, the strip in the reader and the fetching all go. ⌘K → Manage task lists, or the gear in Tasks' head, opens Settings → Tasks, which shows a
  Google or Microsoft account's tasks (*Show its tasks from Google Tasks*), which offers to sign in again while the
  account hasn't allowed them; an IMAP account's come with its calendars. It also shows and hides each list, and fetches
  them all again. Outlook's *Flagged email* list is left out.
- **Commands.** ⌘K → New task, Tasks, Task from this conversation, Tasks: Today (and the other three), Fetch tasks
  again, New task list, Rename task list, Task list color and Delete task list (on this Mac), Manage task lists.
- **Lists on this Mac.** More than the first, handled as folders are: a right-click on a list's heading in Tasks
  (`taskListMenu` in app/useTasks.tsx) offers New task in it, New list, Rename, Color and Delete, and ⌘K has New task list, Rename
  task list, Task list color and Delete task list. Delete asks first, saying how many tasks go; the last stays. The first is named "On this Mac" in the language shown until
  it is renamed. Lists in accounts are made and named where they are kept.
- **Links.** `dispatch://tasks?view=…` opens the view, and `dispatch://task?title=…&due=…&notes=…&list=…` the line
  that makes a task, filled in. As with events, a link never makes one.
- **Colors.** A list has its provider's color, or else its account's; *On this Mac* is the app's accent.

## Where the code goes

| Part | Server | UI |
|---|---|---|
| Store, sync round, writing, links to mail | `tasks.ts` (beside `calendars.ts`) | `api.ts` (types) |
| Providers | `gtasks.ts`, `mstodo.ts`; for CalDAV, `taskLists` in `caldav.ts`, VTODOs read and written by `todos.ts` | |
| Permissions | `oauth.ts`: `tasks` in `PERMISSIONS` for both, not `atSignIn` | `Access.tsx` |
| Routes | `/api/tasks` (GET, POST), `/api/tasks/:id` (PATCH, DELETE), `/api/tasks/restore`, `/api/tasks/refresh` in `server/routes/tasks.ts`; `{ type: 'tasks' }` on `/api/events` | |
| View and editor | | `TasksView.tsx` (view, page, line, picker, strip, `useTaskActions`), `tasks.ts` (groups, days, lists), `Sidebar.tsx` (foot) |
| Mail side | `rfc822msgid:` in `query.ts` and `cache.ts`, to open a task's mail | `MessageList.tsx` (the mark), `Reader.tsx` (the strip), `app/useTasks.tsx` (`taskFrom`, `openTaskMail`, `taskCommands`) |
| Calendar side | | `CalendarView.tsx`, `DayPanel.tsx` (all-day strip) |
| One-line entry | | `parseTask` beside `parseEvent` in `times.ts` |
| Keys | | `server/keys.ts`: a `tasks` place, the `New task` and `Task from conversation` shortcuts, `G K` |
| Reminders | `due` in `tasks.ts` | `remind` in `main.ts` |

## Testing

- Unit tests for VTODO reading and writing back, `parseTask`, the groups, and the store (`tasks.test.ts`, `tasks.test.ts`), the routes (`index.test.ts`) and the view (`App.tasks.test.tsx`).
- Stand-ins for Google Tasks and Graph's To Do in `test/fake-tasks.ts`, which `tasks.providers.test.ts` and the demo's
  `scripts/demo/providers/apis.mjs` share; demo driver `tasks-providers.js` (`PROVIDERS=1`).
- Radicale, already in `test/servers.sh`, has task collections, which `tasks.servers.test.ts` makes and changes.
- Demo driver `tasks.js`, whose seed puts a task list on Radicale and tasks on this Mac; `site-screens.js` takes the
  reference's still of Tasks, and `tasks-german.js` stills of each screen in German.

## Phases

1. **This Mac and CalDAV.** Built: `tasks.db`, `tasks.ts`, VTODO, the view, the keys, `T` from mail with the mark and the
   strip, and `⇧T`. Usable by everyone at once, with no consent to wait for. Then: `has:task`, changes made offline
   waiting for the server (for every source, not CalDAV's alone), reordering, and more lists on this Mac than one; demo
   driver `tasks-phase1.js`.
2. **Google, then Microsoft.** Built: `gtasks.ts` with the Gmail-made links, `mstodo.ts` with checklists as steps and the
   mail linked in To Do, the permission each asks for, Manage task lists, and lists that say what they keep (a time,
   importance, steps), which the editor follows. Microsoft's needs an organisation's admins before it works there.
3. **Calendar and reminders.** Built: tasks in the all-day strip, the day panel and the agenda; reminders and the
   morning notification; `dispatch:` links. Demo driver `tasks-calendar.js`; notifications don't show headless, so
   main.test.ts and the server's tests prove them.
4. **Repeats and suggestions.** Built: repeating tasks, an RRULE (every day, week, month or year, or every n of them),
   read from the line ("every week", "daily", "every monday") or set on a task's page; one read from CalDAV or Reminders
   keeps its BYDAY, BYMONTHDAY, BYMONTH, BYSETPOS, UNTIL and COUNT (`repeatOf` in `ical.ts`), and its page says all of
   it ("Every Mon, Wed, Fri", "Every month on the 1st Monday, until Dec 31": `repeatText`), the repeat picker offering
   it first so ↵ keeps it (demo driver `repeat-text.js`). Ticked off, the next one is
   made, due on the next day the rule gives (`walls` in `recur.ts`) but not before today, a COUNT as many fewer, and none
   once the rule has run out; a monthly one from the 29th to the 31st keeps to its day after a shorter month
   (`clamped` in `calendar/rrule.ts`, as events and birthdays do, as BYMONTHDAY=-1 or BYSETPOS=-1), its reminder moved as far and its steps
   undone, and the one done repeats no more; Z takes both back. CalDAV keeps it as an RRULE with a DTSTART of the day it
   is due; To Do as its recurrence pattern, its weekdays, first to fourth or last weekday, month, day and end read and
   written as the same rule (`ruleOf`, `recurrenceOf` in `mstodo.ts`), and makes the next one itself; Google keeps none. And ⌘J → *Suggest tasks*:
   the quick model lists what the conversation asks of you (see AI.md), `↵` making each, linked to it, `Tab` changing
   it first. Demo driver `tasks-more.js`.

5. **Apple's Reminders.** Built: `native/reminders/main.swift`, a command-line helper over EventKit, one command a run
   (JSON in and out) and `watch`, which says when Reminders changes; `reminders.ts`, a source of the shape above whose
   lists are those of a stand-in account, `reminders`, shown from Manage task lists once macOS allows it. Reminders
   keeps a day or a time, a priority (1–4 is important), an alarm as the reminder, a recurrence rule, and a URL, where
   a task made from mail keeps `message://<Message-ID>`, as Apple's Mail makes it; both that and `mid:` open the
   conversation here. EventKit gives no subtasks, so these lists keep no steps. `scripts/build-mac.sh` builds the helper
   into `Contents/Resources` and adds `NSRemindersFullAccessUsageDescription` (`assets/Info.plist`); the helper runs as
   Dispatch's child, so macOS asks for Dispatch. Tests and demos run `test/fake-reminders.ts` in its place
   (`DISPATCH_REMINDERS_HELPER`), never the user's own Reminders; demo driver `reminders.ts`.

Each phase adds what it brings to the README, `site/reference.html` (a Tasks section, the shortcut tables, the
palette list) and [MAP.md](../MAP.md).

## Open questions

- **The Reminders helper for calendars too.** `native/reminders/main.swift` could read and write the Mac's Calendar through
  EventKit as well, the way CALENDAR.md weighs for Exchange calendars whose admins don't allow Graph.
- **Google's links for tasks made here.** The API can't set `links`, so a task Dispatch makes from mail in Google Tasks
  is linked only on this Mac. Writing a `dispatch:` line into its notes would carry it to other Macs, but shows on the
  phone as clutter. Leaving it local is the start.
- **Collections that hold events and tasks.** A CalDAV calendar that may hold both shows as a task list too, even
  while it holds none; hiding empty ones may be kinder where servers make every calendar so.
