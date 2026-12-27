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
- **The gap.** Settings can keep some minutes free before and after everything taken, events and other to-dos alike
  (`planGap`, none unless set). It counts wherever a free time is looked for, for something new and for what moves
  (`takenIn`); a to-do that moves is not in its own way. A time typed or dragged to is kept as it is.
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

## Where the code is

| Part | Server | UI |
|---|---|---|
| The rules, for both sides | `calendar/plan.ts` | |
| Planning and ticking | `calendar/planning.ts`; `POST /api/plan`, `POST /api/plan/done`, `GET /api/plan/streak`; `todo` on each occurrence of the plan calendar | `Events.tsx` (`tick`, the line's `onPlan`) |
| The line | | `QuickEvent.tsx`, `typedTimes.ts` (a length written onto its number, "2h") |
| The ring and the checklist | | `DayColumn.tsx`, `EventDetail.tsx`, `EventMenu.tsx` |
| Moving what was not done | `calendar/rescheduling.ts`; `GET /api/plan/moving`, `PUT /api/plan/hours`, `POST /api/plan/back`, `POST /api/plan/replan`, `POST /api/plan/replan/back` | `EventDetail.tsx` (where it was, Put back, a habit's own hours), `useCalendar.tsx` (Replan my day) |
| Settings | `planCalendar`, `planBatches`, `planGap`, `planMoves`, `planMoveHours`, `planMoveHoursOf`, `planDaysOff` | `Calendars.tsx`, `GapChoice.tsx`, `WeekdayHours.tsx`, `HourPairs.tsx`, `DaysOffList.tsx` |

## Steps

1. **The plan calendar, the done mark, batches.** Built.
2. **Habits, one line for everything, a global key.** Built: habits as repeating events with their streaks, and ⌘T in
   the line. Left: a key that opens the line from any app; the first run asking for Mail and Calendar or Mail alone; a
   series with another time on each weekday, changed and deleted as one.
3. **Rescheduling, and the daily review.** Built: with Settings → Calendar → "Move what is not done to the next free
   time" on (`planMoves`, off unless set), what was not ticked moves by itself, ten minutes after its end, to the first
   free time from then on ([rescheduling.ts](../server/calendar/rescheduling.ts), looked at every five minutes, and at
   once when the switch, the plan calendar or the hours change). Free is what no calendar that counts as busy and no
   other to-do takes, within the hours of the weekday below the switch (08:00 to 22:00 on every day unless set,
   `planMoveHours`; Booking's rows for each weekday, `WeekdayHours`, each with the pairs of `HourPairs`; pairs that
   touch or overlap count as one stretch). A weekday without hours is a day without moving, every week: what is planned
   on it stays, later too, nothing moves onto it, and it is passed over when the seven days are counted, so with
   Saturday and Sunday unticked nothing is ever moved onto a weekend. It moves again each time it is left undone: one
   day of a habit within that day, staying when the day has no room left; a to-do that does not repeat on to the next of
   seven days with room, looked for a week back. A habit's card gives it hours of its own (Move only at certain hours,
   beginning as the hours Settings gives its weekday; `planMoveHoursOf`, by the event's UID, `PUT /api/plan/hours`), so
   one of the morning stays in the morning. They count on the weekdays Settings gives hours; on one without, it stays
   too. On the days Settings lists as without moving (`planDaysOff`, first to last as Booking's days off, `DaysOffList`)
   what is planned stays, later too, and nothing moves onto them; they are passed over when the seven days are counted,
   up to sixty days ahead. A range is changed where it is listed, so it is never gone meanwhile. A habit's own hours and
   the days off count from the next look, not at once, so nothing moves while they are being set. Nothing moves that
   began before the day the switch was turned on, or before the moment the plan calendar was picked (`planMovesFrom`),
   and nothing moves unless the plan calendar was just fetched, so a tick set on the phone counts. A batch moves with
   its list, as long as its open lines. Dispatch says what it moved, once a day for each to-do however often it moves,
   in a notification when its window is not in front; the to-do's card says where it was first and puts it back, after
   which it stays until it is planned elsewhere, as it does where it is once its calendar refuses a move (`moved.json`
   keeps where it was and where it went for two weeks; planned anew by hand, both are forgotten). A gap between blocks is
   kept when Settings gives one (`planGap`).

   Replan my day in ⌘K (`replan`), with the switch on or off, lays out everything still open that began today, what is
   over and what is still ahead, in the order of the starts it has: each at the first free time from now on by the same
   rules, those not placed yet not counting as taken. What is going on stays, and counts as taken. What finds no room
   today goes on to the next days, or stays when it is one day of a habit. On a day without moving nothing moves. It
   asks for the plan calendar anew first, and is refused when that cannot be fetched. It is planning anew by hand: a
   mark to stay and `planMovesFrom` don't hold it, and `moved.json` keeps nothing of it, so no card says Moved from.
   Undo (`replanBack`) puts back what the last one that moved anything moved, to where each was right before, unless it
   was moved or ticked since; the server keeps that in memory, until it restarts.

   Left: hours of its own for a to-do that does not repeat, days off that come back each year, the daily review, travel
   time before and after an event.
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
- **The gap around what is over.** The old place of another to-do that is over still counts, with its gap, until that
  one has moved, so of two that ended just now the first to move may go a little later than it needs to.
- **A habit's day without room when the day is replanned.** It stays where it is, and may then overlap a to-do placed
  before its turn came, as those not placed yet don't count as taken.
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
