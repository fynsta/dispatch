# The copy first, the server behind

A design for making what the user does show at once, in every window, whatever the server takes to do it. Mail and
calendars, people, tasks and accounts are built (see each, below). It replaces fixing each action as it is found, as deleting a draft was (its count and Draft mark stayed for
seconds), with one rule for mail, calendars, tasks and people.

## Why

Dispatch keeps a copy of mail, events and tasks on this Mac ([CACHE.md](CACHE.md), [CALENDAR.md](CALENDAR.md),
[TASKS.md](TASKS.md)), but a change still goes to the server first: the route waits for IMAP, CalDAV, Google or Microsoft,
and only then changes the copy, tells the windows (where it does) and answers. The UI moves list rows at once (`hold` in
`useMailList.ts`) but everything worked out from the copy waits for the answer: counts, splits, Draft marks, folders,
events, tasks. Some routes tell no other window at all. Found in October 2026:

- **Mail.** Archiving, deleting, snoozing or muting unread mail: Inbox's count and the splits' wait for the move.
  Marking read: the splits' counts wait. Making, renaming, deleting and emptying folders: the sidebar waits. Move, flag,
  labels and folders tell no other window.
- **Calendar**, the worst. Deleting, answering, editing, a drag in the month view or of an all-day event: the old event
  stays until the provider has it, the whole calendar is fetched again and the guests' mail has gone over SMTP, one by
  one (`server/routes/calendar.ts`). An answer from an invitation in the reader waits the same.
- **Tasks.** Making a task or a step, moving one to another list, undoing a make or a delete: they wait for the
  provider and the list's fetch. Changing and deleting are already at once.
- **People.** Blocking goes through every account's filters, one after the other, before the person's mail leaves the
  list; unblocking, groups and saving a contact wait too. None of them tells other windows.
- **Accounts.** Removing one can wait for a sync that is under way.

Offline, Dispatch already does it the other way round: `server/mail/outbox.ts` changes the copy at once and keeps the
action until the server answers, and tasks keep theirs in `waiting`. The design makes that the only way, online too.

## The rule

A change the user makes:

1. **is checked at once**, against what the copy knows: whether the folder may be written, the event is the user's own,
   the address is one. What can be refused without the server still is, in the answer, as today;
2. **changes the copy**, in one transaction, as the server will have it;
3. **is kept**, persisted, to be done at the server in order, per account (per calendar or task source);
4. **tells every window** that the copy changed, by the area's event (`mail`, `calendar`, `tasks`, `people`);
5. **is answered**, with what the UI needs to go on: stand-in IDs, and how to undo it;
6. **is done at the server** at once, behind the answer, by the area's queue.

The server is still the source of truth. While an account has something waiting, its sync leaves alone what the waiting
changes touch (the outbox does this already: `outbox.ready` before a sync), so the server's state from before never comes
back over the copy. Once all of it is done, the next sync brings what the server made of it, as now.

A window then needs no optimism of its own: the answer comes in milliseconds, and its usual refresh after it, or on the
event, already reads the copy as changed. `hold` stays, for rows, as a load can still cross a change.

### When the server refuses

Something the server refuses after the answer (a folder gone, a message moved by another app, a quota, an invitation
changed meanwhile) is dropped from the queue, and:

- the copy is put back as the server has it: the folders, calendar or list it touched are fetched again at once
  (`sync.soon`, `refresh`), not undone by hand, which could be wrong in its own ways;
- a notice says what was not done and why, once, as offline's does now ("Gmail would not move 2 conversations: …"),
  with an alert for what loses something, such as a deleted event coming back;
- what was made after it that depends on it fails with it, as the outbox does for a folder never made.

A server that can't be reached is not a refusal: the action waits, and the account is offline, as now. A server that
can't do it just now (`reach.passing`) is asked again a few times first, as now.

### One queue

Every area does what waits through [queue.js](../server/queue.ts), so the rules above are written once: a run per line
(an account's mail, a calendar, an account's tasks, an account's blocks or a place's contacts), in order; a line that
can't be reached stops, says so once and once it is back, and is tried again 30 seconds later as well as when its area
asks (a sync, a round of fetches); a server that can't do it just now is asked again up to ten times; refusals are said
together, once a run ends (people's each by its own, as each says what it lost); a run asked for while one goes is that run. Each area keeps what waits beside its copy
(a `waiting` table in its store, written in one transaction with the copy's change) and gives the queue how to do one, put back one refused,
and what to do once a run ends. The stand-ins' IDs (`standIn`, `standIns`) are the queue's too.

### Undo

Undo calls off what is still waiting, and its change to the copy goes with it (`outbox.restore` does this for a move
with `queued`). What the server did already is undone by a new action, through the same queue. So Undo is instant too.

### Quitting meanwhile

The queues are on disk (a `waiting` table in mail.db, calendars.db, tasks.db and contacts.db), and are done at the next start,
as offline's are. Quitting asks nothing: a few seconds of waiting changes are as safe as a day of offline ones.

### Telling the windows, in one place

Each area's queue, not each route, emits its event as it changes the copy, and again once the server's answer changes it
(stand-ins getting their IDs, a refusal). A test lists every `POST`, `PATCH` and `DELETE` route and checks each either
emits or is named as changing nothing a window shows (settings alone, AI, files), so a new route can't forget.

## Mail

`outbox.ts` has every action already, with what each does to the copy: flag, move (with stand-in UIDs and Gmail's labels:
All Mail keeping a copy, Done from a label), restore, label, discard, and folders made, renamed and deleted. The change:

- `now()` goes. Every action takes the path offline takes today (`cache.*`, then `keep`), and `keep` starts `flush` for
  the account whether it is up or down. The notice "can't be reached" stays for an account that is down; an account
  that is up says nothing while it works.
- `flush`'s refusals are said as they come, not only as "is back, but refused some of what you did offline", and the
  folders a refused action named are synced at once.
- The routes that write through `mail.*` or `mailbox.*` directly go through it too: deleting a draft for good, colors of
  labels (`/api/folders/color`, Gmail's API). Clearing Trash already waits for the queue first (`outbox.ready`), and goes
  on doing so; it then empties the copy's Trash at once and the server's behind, like the rest.
- **Deleting drafts** needs the draft as it was, for Undo. It is read from the copy's `source` where kept; otherwise the
  queued action reads it at the server before it deletes, and Undo, while that is waiting, calls it off instead.
- **Moves' undo** gets stand-in UIDs where it now gets the server's. `restore` takes them already.
- **Sending** stays as it is: it already answers at once and waits out Undo in `schedule.ts`.

On Gmail the copy's model is wrong for most actions today (see Gmail, measured, below): it changes the one folder an
action is done in, where Gmail changes the message in every folder. That is fixed first, as the first step of mail, since
copy-first shows the model's guess far more often than offline does.

`docs/CACHE.md`'s "whatever the user does goes to IMAP first" changes with it.

**Built**, in October 2026, as above, with these differences:

- Clear Trash doesn't wait for the queue before it answers: it goes in the queue like the rest, and comes after what
  waits before it. Its answer counts what the copy had in Trash.
- Folder lists get an event of their own, `folders`, which other windows read the sidebar again on.
- **Waking** a snoozed conversation stays server-first while the account answers. It is the schedule's own action, not
  the user's, and a refused wake has to be tried again rather than dropped, or the conversation would stay in Snoozed.
- Folders' names are checked against Gmail's rules before the folder shows: no two spaces in a row, at most 225
  characters with the labels it is in, and a tab becomes a space.
- A folder whose copy isn't complete yet, as while an account's first sync runs, is listed by the server: what waits in
  the outbox is done first, or the list would show what the user just did undone. While folders made, renamed or deleted
  wait, the folder list is the outbox's, not the server's, so a folder can be made in one just made.
- `server/index.told.test.ts` is the route test: every `POST`, `PUT`, `PATCH` and `DELETE` route of mail's three route
  files either tells the windows, checked against the event stream, or is named with why it needn't.

**Moving to another account.** IMAP can't move mail between servers, so a move there is two actions, a pair for each
message: a `bring` in the other account's queue, which uploads the original (`bringing.ts`), and a move of the original
to Trash in its own account's. The move waits (`after`) until the upload is done, so the original is never gone before
the copy is there. Both are called off, or refused, together. What waits so doesn't hold up the rest of its account's
queue, only what touches the same messages or folder (`mustFollow`). Copying is a `bring` alone.

## Calendar

Calendars have a copy (`calendars.db`: `events`, `occurrences`) but no queue. Added, after tasks' `waiting.ts`:

- **A `waiting` table** per calendar: the action (make, change, delete, answer), the event as the provider is to get it,
  and, for CalDAV, the ETag it was read with, so a change made elsewhere meanwhile is still refused rather than lost.
- **The copy changes first.** Delete takes the occurrences out: one, all, or those after (`which`). An answer sets
  `my_answer`. A change to an event that doesn't repeat, or to one occurrence, rewrites its row and its occurrences. A
  new event gets a stand-in ID (`w…`), as a task made offline does, which the provider's ID replaces (`renamed`, and a
  `calendar` event naming both, so an open detail follows it).
- **Series**, changed from one occurrence on, are the one place the copy's guess may be rough: the occurrences from it on
  move by as much as it moved, and the split itself (an UNTIL, a new event) is left to the provider. The calendar is
  fetched again after it, as every write is today, and puts the guess right within the second.
- **The guests' mail** goes once the provider has taken the change, from the queue, not before the answer. A change the
  provider refuses mails no one.
- **The answer from an invitation in the reader** (`/api/rsvp`) answers once the copy has it; its mail to the organizer
  goes from the queue.
- **Subscriptions** stay read only, and adding one still waits for its fetch, which is what it is.

**Built**, in October 2026, in [writing.ts](../server/calendar/writing.ts), as above, with these differences:

- The queue is per calendar rather than per account, and its stand-ins are hrefs (`waiting:…`) rather than event IDs: the
  copy's guess is the resource as `events.ts` would write it, for Google and Microsoft too, and the fetch once the queue
  is done drops the stand-ins for what the provider made. A `calendar` event names both IDs (`renamed`), and an old ID
  asked for later finds the event made.
- What waits to change a resource is put with the ETag the change before it left, not the one it was read with, or
  CalDAV would refuse the second of two quick changes.
- A Microsoft series is a resource per occurrence: a change to all of them, or from one on, moves the others in the
  copy by as much, and says what it says; deleting or answering takes them all.
- Refused, a calendar is fetched whole, as an incremental fetch wouldn't bring back an event the copy deleted and the
  server still has. Unreachable, what waits is tried at each round of fetches, once a minute, and the notice says so.
- Booking still waits for the event to be made, as its page gives the booker the UID; it waits on the queue.
- An answer to an invitation in mail, not in the calendar, tells the windows too, so another window's invitation shows it.
- [index.told.test.ts](../server/index.told.test.ts) checks `routes/calendar.ts`'s routes as it does mail's.

## Tasks

Tasks have it already for offline (`waiting.ts`: `reaching`, `wait`, `flush`, stand-in IDs and `renamed`). As mail's:
`reaching` stops trying the server first, and every change waits behind the answer.

- Making a task or a step shows it at once with its stand-in ID.
- Moving to another list (a delete and a make at the provider) shows it in the new list at once.
- Undoing a make or a delete calls off what still waits, or queues its opposite.
- **Files** can't be uploaded from a copy: a file attached shows at once, named, with its size, as being added, and
  is uploaded from the queue; one refused goes, with a notice. Today files don't wait at all, and say so.
- Apple's Reminders answer at once on this Mac, and stay as they are.

**Built**, in October 2026, in [waiting.js](../server/tasks/waiting.ts), as above, with these differences:

- `reaching` no longer tries the server: it changes the copy and keeps the change, and `soon` has it done behind. The
  changes CalDAV refused at once, as one made elsewhere meanwhile (412), are refusals like any other: a notice, and the
  list fetched whole.
- An account that answers says nothing: "can't be reached" comes once the server can't be, and "is back" only after it.
  A list's `waiting`, which Tasks shows as its changes waiting, is so only while its server can't be reached.
- The copy keeps what the list will: a time on a day goes for Google, which keeps the day alone.
- A task's stand-in ID asked for after it was made finds the task made (`current`), and the `tasks` event names both
  (`renamed`), so the task picked stays picked.
- Files are To Do's alone among the sources (Google's and Reminders' keep none); one taken away while it is being added
  is never added.
- [index.told.test.ts](../server/index.told.test.ts) checks `routes/tasks.ts`'s routes as it does mail's.

## People

No copy to change for most of it, so this area is smaller: what the windows show is kept in settings, or worked out
from the address books.

- **Block** keeps the address in `settings.blocked` at once, with no filters yet, takes the person's mail out of the
  lists (as `dropMail` does now, after the fact) and answers; making the filters in each account goes on behind, the
  accounts at once rather than one after another. An account that refuses is named in a notice; the block stays in the
  others. Unblocking the same way.
- **Save to contacts** marks the person saved at once, **groups** show the change at once, kept in memory as the
  address books' copy is, until the provider has it; a refusal says so and reads the address book again.
- Each emits `people`, which windows listen to by reading the person panel, groups and address books again. Today none
  of these routes tells another window.

**Built**, in October 2026, in [contacts/writing.js](../server/contacts/writing.ts), as above, with these differences:

- What waits is kept on disk, as the other areas' queues are, in contacts.db's `waiting` table, rather than in memory:
  each action on a line of its own place (an account's blocks, an account's or an address book's contacts and groups), so a
  block in many accounts doesn't hold up a save. Each kind's work is registered by its module: `block.ts`,
  `save-contact.ts`, `groups.ts`.
- Blocked senders share one filter per account ("Blocked in Dispatch" in Outlook; Gmail takes 50 addresses a filter,
  Outlook 100, and more filters hold the rest), which a block or unblock brings to everyone blocked at the time it is
  done: one change waits per account, however many people are blocked or unblocked meanwhile, and a filter made while
  someone was unblocked loses them with the next. An account that can't be reached is tried again a little later and at
  the next start, the notice naming it; one that refuses says so with an alert, and the block stays in the others.
- Blocks made before kept a filter per person and account; each start, and unblocking them, has those go once the
  account's shared filter holds everyone, along with accounts added since someone was blocked.
- Saving still asks for a permission the account hasn't given before it answers, as the sheet that asks for it opens on
  the answer.
- A new group is listed at once with a stand-in ID (`waiting:…`), which what is put in it meanwhile names; once made,
  what waits names the group made, after a restart too. Refused, the changes to it go with it.
- Adding, reading again and removing address books tell `address-books`.

**Reads**, built in November 2026 in [kept.ts](../server/contacts/kept.ts). What the people area reads (each account's
contacts, labels and the answers whether it may read them, CardDAV books, colleagues' pictures and profiles looked up one
by one, directory answers) is kept in contacts.db's `kept` table, by keeper and key, as v8 serializes it, with until when
it is fresh. A read answers from it at once, after a restart and offline too, and reads again behind once it is no
longer fresh; once that read finds something else, the windows are told (`people`). Only a key expired on purpose (after
a write, or Read again in the address books) waits for its read. Pictures a source links to (Google's, a CardDAV card's)
are downloaded ahead, with the saved names every five minutes, and kept as bytes, so `/api/picture` serves them offline;
those no longer linked to go. Google's sync tokens and Graph's delta links (`changes.ts`) are kept there too, so a read
after a start asks only what changed. The queued writes lay over it as before (`waitingOf`).

## Accounts

Removing an account answers once it is out of the settings and the windows are told (`accounts`); stopping its sync,
logging out and dropping its copy go on behind.

**Built**, in October 2026, in `forgetAccount` ([index.js](../server/index.ts)), as above. What waits for the account (its
outbox, calendars' and tasks' queues), its calendars, tasks and address books go at once with it, as they are this
Mac's alone and quick to drop; its mail goes once its connections have closed, or a sync under way would put some back.
Quit before that, the mail of an account no longer there goes at the next start.

## What the user sees

Everything they do shows in every window at once. A server's refusal comes a moment later as a notice, and what it
refused goes back as the server has it. That is what offline already does; it becomes how Dispatch always works. No
setting.

## Testing

Each area gets the same three tests, against its fake host (`test/fake-imap.ts`, the fake calendar and task providers)
with a gate that holds the server's answer:

- **at once:** with the server held, the route answers, the copy has the change, the area's event went out, and the
  counts read from the copy (`/api/unread`, occurrences, task lists) say so;
- **refused:** the server refuses, the copy comes back as the server has it, and one notice says what;
- **quit:** closed while it waits, started again, it is done.

The existing offline tests stay, as offline is now the same path with a server that is down. The UI tests that wait
for a request before checking the screen (as the draft count's did) keep passing; the round trip is just short.

## Order to build

1. **Mail**, with the route test for telling the windows. The most used, and the outbox exists. Takes the place of the
   draft fix on `draft-delete-shows`, whose broadcast it keeps and whose UI change it makes unneeded.
2. **Calendar**: the queue, then the copy's changes, then the guests' mail behind it.
3. **People**: block first, the worst of them.
4. **Tasks**: `reaching` turned around, then files.
5. **Accounts.**

Each is one branch and its own commits, with a video of the slow case: the demo's servers are fast, so the driver holds
the fake host (`network(false)` for a moment does it for mail and CalDAV) to show the change before the server has it.

## Gmail, measured

Measured on 26 October 2026 against a test Gmail account (German, so its folders are `[Gmail]/Alle Nachrichten`,
`Papierkorb` and so on), over IMAP as Dispatch talks to it. For each action, the copy made its prediction through the
outbox's offline path, Gmail then did it through `mail.*`, and every folder's state at Gmail was read back by Gmail's
message ID (X-GM-MSGID). The same results came in two runs in a row.

**Where the copy is right:** Done from Inbox, from a label and from All Mail; taking a label off; deleting for good
from Trash (when Gmail does it, below).

**Where it is wrong**, each until the next sync of the folders it touched:

| Action | Gmail | The copy |
|---|---|---|
| Star, unstar, read, unread | changes the message in every folder it is in | changes it in the folder it was done in |
| Delete or Spam, from anywhere | the message leaves Inbox, All Mail and every label; in Trash it keeps its user labels, less the one it was moved out of | leaves only the folder it was done in |
| Back to Inbox from Trash or Spam | in Inbox and All Mail again, and from Trash in its labels' folders and Starred | in Inbox only |
| Back to Inbox from All Mail | stays in All Mail too | leaves All Mail |
| Move from Inbox or a label into a label | All Mail's copy gets that label, less the one left | All Mail's labels unchanged |
| Add a label | the label's folder has the conversation | the folder doesn't, though its messages show the label |
| Delete a draft | gone from All Mail too | stays in All Mail |

**Undoing a delete loses nothing**: back in Inbox, Gmail gives the message its labels and its star again.

All of these are one rule the copy does not follow: on Gmail a message is one message, in every folder at once, and the
folders are views of its labels. Inbox is `\Inbox`, a label's folder its label, Starred `\Flagged`, Trash and Spam are
exclusive, and All Mail is everything not in them. So the outbox, on Gmail, should change the message by its Gmail ID
(`email_id`, in the copy since October 2026) wherever the copy has it: turn the action into the labels and flags it
leaves, and put the message in, or take it out of, each kept folder as those labels say. One function, `gmailFolders(labels,
flags)`, then does for every action what each now does by hand, and the wrong rows above go.

**Built** in [gmail-copy.js](../server/mail/gmail-copy.ts): the outbox takes each Gmail message's state from its
copies before an action (`taken`), lets the action move its own rows as before, then brings every other copy in step
(`changed`). An action keeps the state it took, so calling it off puts every copy back under its own UIDs (`putBack`).
`gmail-copy.test.ts` has a test for each row above. Run against the test account again, the copy matched Gmail in all 24
cases. Three of them, labelling, first showed Gmail not labelling at all: `mail.label` meets the bug below, as Gmail
ignores UIDs it hasn't told the connection of. With All Mail selected anew before each, they matched as well.

### Making folders

What Gmail did with the names it was given:

- **Refused:** a name with spaces at either end or two in a row ("Folder contains excess whitespace"), one of more than
  225 characters ("Folder name is not allowed", all ASCII; with other characters, not measured), and an empty one.
  Dispatch trims the ends, but takes two spaces in a row and any length: both are to be refused before the folder shows.
- **Changed:** a tab became a space. Dispatch should do the same, or refuse it.
- **Taken as it is:** Gmail's own names, in English and in the account's language (Sent, Trash, Gesendet, Papierkorb),
  as ordinary labels; `*`, `%`, `\`, `"`, emoji, umlauts, `.` and `..`. A `/` nests the folder (and a leading one became
  `_`), which Dispatch refuses already.
- **The same folder:** any name that differs only in case, as Dispatch already says; renaming onto one is refused.

With those two checks added, Gmail refuses nothing that Dispatch would show, so folders can go copy-first with the rest.
What remains (Gmail's limit of 10,000 labels) comes as a notice.

### Found on the way, wrong today

Two things Dispatch does wrong on Gmail now, with or without this design, each worth its own fix:

- **Gmail ignores a message it hasn't told the connection of.** A `UID STORE` or `UID EXPUNGE` on a message added since
  the folder was selected, before Gmail's `EXISTS` for it reached that connection, is answered OK and does nothing.
  Deleting for good from Trash failed so in 2 of 3 tries, the IMAP trace showing the STORE before the EXISTS. Dispatch's
  connection for actions keeps folders selected while the sync's connection sees mail arrive, so an action on mail just
  arrived can be lost without a word. A UID at or past the selected folder's `UIDNEXT` should be NOOPed for first.
- **Gmail's SEARCH finds new mail by Message-ID late.** In one run 12 seconds after it came in Inbox and 32 in All Mail,
  in two others at once. Dispatch finds messages by Message-ID on Gmail for Done from a label (`mail.move`), restoring,
  labelling without a thread ID, and the copies of a draft to delete after a save (`discardStrays`). On Gmail it should
  search by `X-GM-MSGID`, from the copy's `email_id`, which was found at once in every run.

## Open questions

- **Errors only a server knows of**, other than Gmail's above: a quota, another IMAP host's names. They come as a notice
  after the change showed; how often is not known for hosts other than Gmail.
