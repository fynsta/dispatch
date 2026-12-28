# Planning in the calendar

A design for living from the calendar rather than a to-do list (timeboxing): everything there is to do takes time in
the calendar, and small things take it together, in one block, rather than as a dozen three-minute events. Of five
steps the first is built, and the second and third in part (see Steps). It builds on the calendar (see
[CALENDAR.md](CALENDAR.md)): what there is to do is an event like any other, written through the same queue, so a
phone's calendar shows the plan without Dispatch on it.

## What is decided, and why

- **What there is to do is an event, not a task.** Events are on every phone already, through the accounts' own
  calendars; a task with a length would show in Dispatch alone. Dispatch's Tasks stay as they are, and can be turned
  off in Settings.
- **One calendar holds the plan.** Settings → Calendar → Plan calendar picks one of the calendars Dispatch can change
  (`planCalendar`); None, the default, leaves Dispatch as it was. Events in any other calendar are appointments: never
  ticked, and never to be moved by the rescheduler (step 3). So "fixed" needs no mark of its own.
- **Done is a ✓ at the start of the title.** No provider keeps a done state for events. The title goes through Google,
  Microsoft and CalDAV alike, shows on the phone, and can be typed there. `isDone`, `marked` and `unmarked` in
  [plan.ts](../server/calendar/plan.ts) are the whole rule; the views show the title without the mark, struck through.
- **A batch is one event whose notes are its checklist.** Lines of at most five minutes gather in "Quick tasks · 3",
  as a Markdown list in the notes (`- ☐ Call grandma`, `- ☑ Vitamin D · 2m`; a line is five minutes unless it says).
  A list, because Google and Outlook keep notes as HTML, where lines apart would run together, and a list comes back as
  it went (`checklist`, `withLines`). The batch is as long as its open lines, in steps of five minutes, its title
  counts them, and it is ticked once none is open.
- **Where a batch goes.** A day's batches start at 09:00 and 13:30 unless Settings says otherwise (`planBatches`). A
  new line joins the day's first batch that has not ended; without one, a batch is made at the first free time from
  the first batch time still ahead, or, once both have passed, from the next quarter hour (`batchStart`, `firstFree`).
- **What one line makes** (`B`, or `C` in the calendar), with a plan calendar picked:

  | Typed | Makes |
  |---|---|
  | No time, no length, or a length up to five minutes ("Call grandma tomorrow", "Vitamin D 2m") | a line in that day's batch, today's without a day |
  | A length, no time ("Study 2h tomorrow") | an event in the plan calendar at the day's first free time from the first batch time on (`firstFree`) |
  | Repeats, with no time ("Stretch every day", "Vitamin D 2m every 3 days") | a repeating event in the plan calendar, five minutes long unless it says, at the first free time of its first day |
  | A time ("Study tomorrow 9") | an event in the plan calendar, an hour long unless it says |
  | Repeats at a time, or names a place ("Football every tue 18:00", "Lunch 12:30 at Café Rosa") | an appointment in another calendar, as before (`isAppointment`) |

  On a line that repeats, a part of the day ("Vitamin D every 3 days morning") is no time: it is from when the free
  time is looked for (`at`). On one that does not, it is a time as before ("Dinner with Anna tomorrow evening"). A
  to-do that names a place is made as an event of the plan calendar, which keeps the place. The line says which it
  read, To-do or Event; ⌘T turns one into the other, and Tab opens the editor, where the calendar can be changed.
- **What comes back is a repeating event.** A habit ("Stretch every day") is an event of the plan calendar that
  repeats, so it shows on every day ahead as any daily event does, on the phone too, and is moved, changed and deleted
  as one. Its time is the first free one of its first day, from the part of the day it names or the first batch time;
  without a day it starts today, though that time has passed. Each day is ticked on its own (the mark goes into that
  day's title alone), and a day not ticked stays on its day (moved within it at most, see step 3), so nothing piles up. A title given to all of it keeps each
  day's mark (`withMarkOf`). Its streak is the days ticked in a row up to today, which today, while open, does not end
  (`streak`, `GET /api/plan/streak`); the event's card says it from the second day on. It is counted from the events
  themselves, so a tick set on the phone counts, as far back as the copy keeps every day ready (`keptSpan`, six to
  seven months).
- **The plan's settings travel in the plan calendar.** An all-day event there, "Dispatch plan settings", carries which
  calendar is the plan's (the one it is in) and when batches start, so a phone needs no setting up. It is free, has no
  alert, and Dispatch never shows it: see The settings event.

## The settings event

Its notes are one plain line, which Google's and Outlook's HTML and a phone's editor leave whole:

```
dispatch-plan-settings v1 plan=6ae1c329-eba0-49ad-a6b7-5c2a897fa001 changed=2026-12-27T21:32:33.984Z batches=09:00,13:30
```

| Part | Means |
|---|---|
| `v1` | the version of the format. Whoever finds a higher one keeps it, and reads the fields it knows |
| `plan` | the plan's ID, made with the first event. It tells one's own plan from another in a calendar one can also write to |
| `changed` | when the settings last changed, not when the event was last written |
| `batches` | `planBatches` |
| any other `name=value` | kept as it is when the event is written, so the rules for moving can join later |

- **What counts as it.** The notes alone say so, all of them: the mark, a version, a `plan` and a valid `changed`, and
  nothing else beside the fields. The title and the day don't matter, as a phone can't set an event's UID. An event that
  repeats or has guests never counts. What doesn't count is an event like any other, never changed or removed.
  [planNotes.ts](../server/calendar/planNotes.ts) is the whole rule.
- **Hidden once.** `occurrencesIn` ([copy.ts](../server/calendar/copy.ts)) gives no occurrence for it, so the views,
  search, to-dos, batches, free times, Booking, streaks, statistics, reminders and moving never see it. Other calendar
  apps show it. A whole calendar saved as a file holds it too.
- **Where it is.** Each write puts it 360 days ahead. Once less than six months are left, or more than thirteen, or it
  is no longer all day, it is put there again with the same `changed`, so moving it never beats a newer setting. That
  keeps it inside Outlook's window (at least seventeen months ahead) and among what a phone holds. Whichever app sees it
  first moves it; the Mac looks at start, every five minutes, and after each fetch that brought something new. If no app runs for a
  year it falls into the past, where a phone soon no longer has it. The Mac still finds it with Google and CalDAV, and
  with Outlook for thirteen months; after that it writes a new one.
- **Who writes it.** The Mac, through the calendar's queue, when the plan calendar is picked or a batch time changes,
  and at the first start with a plan calendar picked before. Another calendar picked gets the event, and the one left
  loses its own. A calendar that already holds another plan's settings gives them to this Mac instead. None removes the
  event. A calendar whose last fetch failed is waited for first, as its event may not be known yet. A phone changes the
  one it finds and never makes one.
- **Two devices.** The newest `changed` wins as a whole. A change is stamped later than the one it follows, even when
  that came from a clock running ahead. The Mac keeps what was last agreed (`plan-settings.json`): only settings that
  differ from it are a change made here, so one read back is not written again. A change found under the same `plan` in
  another writable calendar moves the Mac to that calendar, and in the plan calendar itself the newest event counts,
  whichever `plan` it has. Either way the Mac removes its own earlier event, so of two made at once the newer stays.
- **No loops.** One change is written at most twice until it is seen in the calendar, so a server that refuses or
  changes it, or a person who deletes it, is not answered forever. The next change made here tries anew.
- **Google and Outlook.** Both keep the line in notes that may come back as HTML, which is read as text first. Free is
  `transparency: transparent` with Google, `showAs: free` with Outlook, `TRANSP:TRANSPARENT` elsewhere.
- **Whose events are.** Google names a calendar itself as the organizer of its events, and who made one as its creator.
  An event of a secondary calendar is one's own only if one made it (`isMine`, [events.ts](../server/calendar/events.ts)),
  so what others put into a shared one is no to-do and never moves. The settings event belongs to the plan rather than
  to who made it: whoever may write to the calendar changes it.

## Where the code is

| Part | Server | UI |
|---|---|---|
| The rules, for both sides | `calendar/plan.ts` | |
| Planning and ticking | `calendar/planning.ts`; `POST /api/plan`, `POST /api/plan/done`, `GET /api/plan/streak`; `todo` on each occurrence of the plan calendar | `Events.tsx` (`tick`, the line's `onPlan`) |
| The line | | `QuickEvent.tsx`, `typedTimes.ts` (a length written onto its number, "2h") |
| The ring and the checklist | | `DayColumn.tsx`, `EventDetail.tsx`, `EventMenu.tsx` |
| Moving what was not done | `calendar/rescheduling.ts`; `GET /api/plan/moving`, `PUT /api/plan/hours`, `POST /api/plan/back` | `EventDetail.tsx` (where it was, Put back, a habit's own hours) |
| The settings event | `calendar/planNotes.ts` (the format), `calendar/planSettings.ts` (writing, moving and reading it back); the event `plan` tells the window | `useServerEvents.ts` |
| Settings | `planCalendar`, `planBatches`, `planMoves`, `planMoveHours`, `planMoveHoursOf`, `planDaysOff` | `Calendars.tsx`, `HourPairs.tsx`, `DaysOffList.tsx` |

## Steps

1. **The plan calendar, the done mark, batches.** Built.
2. **Habits, one line for everything, a global key.** Built: habits as repeating events with their streaks, and ⌘T in
   the line. Left: a key that opens the line from any app; the first run asking for Mail and Calendar or Mail alone; a
   series with another time on each weekday, changed and deleted as one.
3. **Rescheduling, and the daily review.** Built: with Settings → Calendar → "Move what is not done to the next free
   time" on (`planMoves`, off unless set), what was not ticked moves by itself, ten minutes after its end, to the first
   free time from then on ([rescheduling.ts](../server/calendar/rescheduling.ts), looked at every five minutes, and at
   once when the switch, the plan calendar or the hours change). Free is what no calendar that counts as busy and no
   other to-do takes, within the pairs of hours beside the switch (08:00 to 22:00 unless set, `planMoveHours`; Add
   hours gives another pair, the editor Booking's hours have, `HourPairs`; pairs that touch or overlap count as one
   stretch). It moves again each time it is left undone: one day of a habit within that day, staying when the day has
   no room left; a to-do that does not repeat on to the next of seven days with room, looked for a week back. A
   habit's card gives it hours of its own (Move only at certain hours, beginning as the hours of Settings;
   `planMoveHoursOf`, by the event's UID, `PUT /api/plan/hours`), so one of the morning stays in the morning. On the
   days Settings lists as without moving (`planDaysOff`, first to last as Booking's days off, `DaysOffList`) what is
   planned stays, later too, and nothing moves onto them; they are passed over when the seven days are counted, up to
   sixty days ahead. A range is changed where it is listed, so it is never gone meanwhile. A habit's own hours and the
   days off count from the next look, not at once, so nothing moves while they are being set. Nothing moves that began
   before the day the switch was turned on, or before the moment the plan calendar was picked (`planMovesFrom`), and
   nothing moves unless the plan calendar was just fetched, so a tick set on the phone counts. A batch moves with its
   list, as long as its open lines. Dispatch says what it moved, once a day for each to-do however often it moves, in
   a notification when its window is not in front; the to-do's card says where it was first and puts it back, after
   which it stays until it is planned elsewhere, as it does where it is once its calendar refuses a move (`moved.json`
   keeps where it was and where it went for two weeks; planned anew by hand, both are forgotten). Left: hours of its
   own for a to-do that does not repeat, hours by weekday (never on a weekend), days off that come back each year, a
   gap between blocks, the daily review, travel time before and after an event.
4. **Time tracking and analytics.** Planned against actual, by area of life. Built ahead of it: Calendar statistics…
   in ⌘K ([CalendarStatistics.tsx](../ui/src/calendar/CalendarStatistics.tsx), rules in
   [statistics.ts](../ui/src/calendar/statistics.ts)), which counts the events whose title matches a pattern over the
   last days, the last months or between two dates: how many, the average a week and a month, a bar for each month and
   each weekday, and the events themselves. It reads the range once through `GET /api/occurrences` and counts in the
   window, so typing costs no request. Not counted: canceled and declined events, hidden calendars, and what starts
   before the range.
5. **AI.** Plan my day, a weekly review, with the key Settings → AI already holds.

## Open questions

- **Where a to-do with a length may go.** From the first batch time to midnight, around everything busy; working hours
  come with step 3.
- **A batch that grows into what follows it.** It overlaps until step 3 moves one of them.
- **Marks in a shared calendar.** Whoever sees the plan calendar sees the ✓ and the checklist.
- **Events with other people.** An invitation in the plan calendar is no to-do, and an event with guests is never a
  batch: nothing is written into notes its guests are sent (`keepsList`). Ticking one's own event with guests changes
  its title, which its provider may tell the guests.
- **A habit keeps the time of its first day.** On a later day that time may be taken; it overlaps there, as moving
  only looks at what is over.
- **A habit is not in the batch.** Each is a block of its own, however short; several a day are several blocks.
- **Moving needs Dispatch running.** Nothing moves while this Mac sleeps or is offline. The installed app keeps
  running with its window closed and can open at login (Settings → General); `npm start` ends with its terminal. Two
  Macs with the same plan calendar would both move.
- **A habit's own hours are kept on this Mac.** They are in Settings by the event's UID, so a habit changed from one
  day on ("this and following"), which makes a new series, loses them, another Mac does not know them, and those of a
  habit deleted stay behind. Whether every day of an Outlook habit has the same UID is not checked against a real
  account (Graph documents `iCalUId` as differing by occurrence); if not, a day moved or ticked there would lose them.
- **Days off taken away.** What was planned on them and is still open, up to a week back, then moves at the next
  look.
- **Booking's hours keep their order now.** Its pairs of hours go through the same editor, so a start picked at or
  after the end moves the end to the end of the day, and an end at or before the start moves the start to midnight,
  where before the pair was saved out of order and offered nothing until put right.
- **A to-do never ticked.** It moves on each time its new time is over, for as long as it is open and its hours have
  room, and is written to its calendar each time.
- **A long streak.** It stops counting at six to seven months, and starts anew when a habit is changed from one day
  on ("this and following"), which makes a new series.
- **A title given to all of a habit, away from Dispatch.** Whether Google and Outlook then keep each day's mark is
  not checked; Dispatch's own copy and CalDAV do.
- **Statistics over Outlook calendars.** Outlook's events are fetched thirteen to fourteen months back
  (`OUTLOOK_BEHIND`), so the last 365 days are whole; a longer range counts too few of them, and the screen says so.
  Each month back makes Outlook's monthly fetch of the whole view longer. A change to all of an Outlook series reaches
  its days older than the kept span (`BEHIND`, six to seven months) only once Outlook has answered, so until then the
  statistics still count them as they were.
- **A pattern that never ends.** The search term is a regular expression run in the window; one that backtracks
  without end (as `(a+)+$` on a long title) holds the window until it is quit. A title is read to 300 characters.
- **Mail as a source.** `T` on a conversation makes a task; with a plan calendar it could make a to-do linked to the mail.
- **The settings event on real accounts.** Not checked: iCloud carrying it between a Mac and an iPhone, and Google and
  Outlook giving its notes back whole, and whom Google names as creator in a secondary calendar. Its documentation
  gives the creator only "if available"; without one, an event there is not one's own, so it can't be ticked or moved.
- **A plan calendar shared with someone who also plans in it.** Both use the newest settings event, so their batch
  times become the same.
- **A calendar picked while offline.** Dispatch knows it as last fetched, so settings another device put there since
  lose to the ones written now.
- **A settings event that can't be written.** The notice and the list of waiting changes name it "Dispatch plan
  settings". Two Macs putting it ahead on the same day may bring a notice that it changed elsewhere.
