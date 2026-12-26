# Planning in the calendar

A design for living from the calendar rather than a to-do list (timeboxing): everything there is to do takes time in
the calendar, and small things take it together, in one block, rather than as a dozen three-minute events. The first of
five steps is built: the plan calendar, the done mark and batches. It builds on the calendar (see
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
  | A time ("Study tomorrow 9") | an event in the plan calendar, an hour long unless it says |
  | Repeats at a time, or names a place ("Football every tue 18:00", "Lunch 12:30 at Café Rosa") | an appointment in another calendar, as before (`isAppointment`) |

  The line says which it read, To-do or Event; ⌘T turns one into the other, and Tab opens the editor, where the
  calendar can be changed.
- **A habit is a quick line that comes back.** A to-do of at most five minutes that repeats, with no time or only a
  part of the day ("Vitamin D 2m every 3 days morning", "Stretch every day"), is kept in `habits.json`
  ([habits.ts](../server/calendar/habits.ts)), not in a calendar: its rule, its first day (today unless the line names
  one), the time it comes after, and the days it was ticked. On each day it is due it joins that day's batch as
  `- ☐ ↻ Vitamin D · 2m`, in the first batch not over after its time (`addDueHabits`, when the server starts and every
  ten minutes). One not ticked stays in the batch of its day and is not carried on, so nothing piles up. Its streak is
  the due days ticked in a row, a due day still open today not breaking it; the batch's card says it from the second on.
  Settings → Calendar lists the habits under the plan calendar, each to remove.

## Where the code is

| Part | Server | UI |
|---|---|---|
| The rules, for both sides | `calendar/plan.ts` | |
| Planning and ticking | `calendar/planning.ts`; `POST /api/plan`, `POST /api/plan/done`; `todo` on each occurrence of the plan calendar | `Events.tsx` (`tick`, the line's `onPlan`) |
| The line | | `QuickEvent.tsx`, `typedTimes.ts` (a length written onto its number, "2h") |
| The ring and the checklist | | `DayColumn.tsx`, `EventDetail.tsx`, `EventMenu.tsx` |
| Settings | `planCalendar`, `planBatches` | `Calendars.tsx` |

## Steps

1. **The plan calendar, the done mark, batches.** Built.
2. **Habits, one line for everything, a global key.** Built: habits with their streaks, and ⌘T in the line. Left: a key
   that opens the line from any app; the first run asking for Mail and Calendar or Mail alone; a series with another
   time on each weekday, changed and deleted as one.
3. **Rescheduling, and the daily review.** What was not ticked moves to the next free time, proposed once a day rather
   than done silently; working hours, gaps between blocks, travel time before and after an event.
4. **Time tracking and analytics.** Planned against actual, by area of life.
5. **AI.** Plan my day, a weekly review, with the key Settings → AI already holds.

## Open questions

- **Where a to-do with a length may go.** From the first batch time to midnight, around everything busy; working hours
  come with step 3.
- **A batch that grows into what follows it.** It overlaps until step 3 moves one of them.
- **Marks in a shared calendar.** Whoever sees the plan calendar sees the ✓ and the checklist.
- **Events with other people.** An invitation in the plan calendar is no to-do, and an event with guests is never a
  batch: nothing is written into notes its guests are sent (`keepsList`). Ticking one's own event with guests changes
  its title, which its provider may tell the guests.
- **A habit shows only on its day.** Tomorrow's batch does not hold tomorrow's habits yet, so their minutes are not
  blocked ahead.
- **A habit is known by its title.** Renaming its line in a batch's notes cuts that day from its streak.
- **Mail as a source.** `T` on a conversation makes a task; with a plan calendar it could make a to-do linked to the mail.
