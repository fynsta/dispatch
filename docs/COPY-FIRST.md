# The copy first, the server behind

A design for making what the user does show at once, in every window, whatever the server takes to do it. Nothing of it is
built yet. It replaces fixing each action as it is found, as deleting a draft was (its count and Draft mark stayed for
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
  one (`server/routes/calendar.js`). An answer from an invitation in the reader waits the same.
- **Tasks.** Making a task or a step, moving one to another list, undoing a make or a delete: they wait for the
  provider and the list's fetch. Changing and deleting are already at once.
- **People.** Blocking goes through every account's filters, one after the other, before the person's mail leaves the
  list; unblocking, groups and saving a contact wait too. None of them tells other windows.
- **Accounts.** Removing one can wait for a sync that is under way.

Offline, Dispatch already does it the other way round: `server/mail/outbox.js` changes the copy at once and keeps the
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

### Undo

Undo calls off what is still waiting, and its change to the copy goes with it (`outbox.restore` does this for a move
with `queued`). What the server did already is undone by a new action, through the same queue. So Undo is instant too.

### Quitting meanwhile

The queues are on disk (`outbox.json`, tasks' `waiting`, a `waiting` table for calendars), and are done at the next start,
as offline's are. Quitting asks nothing: a few seconds of waiting changes are as safe as a day of offline ones.

### Telling the windows, in one place

Each area's queue, not each route, emits its event as it changes the copy, and again once the server's answer changes it
(stand-ins getting their IDs, a refusal). A test lists every `POST`, `PATCH` and `DELETE` route and checks each either
emits or is named as changing nothing a window shows (settings alone, AI, files), so a new route can't forget.

## Mail

`outbox.js` has every action already, with what each does to the copy: flag, move (with stand-in UIDs and Gmail's labels:
All Mail keeping a copy, Done from a label), restore, label, discard, and folders made, renamed and deleted. The change:

- `now()` goes. Every action takes the path offline takes today (`cache.*`, then `keep`), and `keep` starts `flush` for
  the account whether it is up or down. The notice "can't be reached" stays for an account that is down; an account
  that is up says nothing while it works.
- `flush`'s refusals are said as they come, not only as "is back, but would not do all you did offline", and the
  folders a refused action named are synced at once.
- The routes that write through `mail.*` or `mailbox.*` directly go through it too: deleting a draft for good, colors of
  labels (`/api/folders/color`, Gmail's API). Clearing Trash already waits for the queue first (`outbox.ready`), and goes
  on doing so; it then empties the copy's Trash at once and the server's behind, like the rest.
- **Deleting drafts** needs the draft as it was, for Undo. It is read from the copy's `source` where kept; otherwise the
  queued action reads it at the server before it deletes, and Undo, while that is waiting, calls it off instead.
- **Moves' undo** gets stand-in UIDs where it now gets the server's. `restore` takes them already.
- **Sending** stays as it is: it already answers at once and waits out Undo in `schedule.js`.

Gmail's subtleties stay where they are: `outbox.move` already models them for the copy; a model that is wrong is put right
by the sync after the action, as offline's is.

`docs/CACHE.md`'s "whatever the user does goes to IMAP first" changes with it.

## Calendar

Calendars have a copy (`calendars.db`: `events`, `occurrences`) but no queue. Added, after tasks' `waiting.js`:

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

## Tasks

Tasks have it already for offline (`waiting.js`: `reaching`, `wait`, `flush`, stand-in IDs and `renamed`). As mail's:
`reaching` stops trying the server first, and every change waits behind the answer.

- Making a task or a step shows it at once with its stand-in ID.
- Moving to another list (a delete and a make at the provider) shows it in the new list at once.
- Undoing a make or a delete calls off what still waits, or queues its opposite.
- **Files** can't be uploaded from a copy: a file attached shows at once, named, with its size, as being added, and
  is uploaded from the queue; one refused goes, with a notice. Today files don't wait at all, and say so.
- Apple's Reminders answer at once on this Mac, and stay as they are.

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

## Accounts

Removing an account answers once it is out of the settings and the windows are told (`accounts`); stopping its sync,
logging out and dropping its copy go on behind.

## What the user sees

Everything they do shows in every window at once. A server's refusal comes a moment later as a notice, and what it
refused goes back as the server has it. That is what offline already does; it becomes how Dispatch always works. No
setting.

## Testing

Each area gets the same three tests, against its fake host (`test/fake-imap.js`, the fake calendar and task providers)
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

## Open questions

- **Gmail labels in the copy.** `outbox.label` models labels offline; moves from a label to Done are the subtlest. If
  the model is often wrong online, where it will be seen far more, the copy's state jumps when the sync puts it right.
  Worth measuring on a real Gmail account before calling mail done.
- **Errors that only the server knows of**, such as a folder name the host won't take, come as a notice after the
  folder already showed. Folders may be worth leaving server-first, with a spinner in the sidebar, if that is often.
