# Calendar

A design for calendars in Dispatch. All three phases are built: reading Google and Microsoft accounts', IMAP accounts' CalDAV calendars and subscriptions; writing to the accounts' (subscriptions stay read only); and guests, reminders and links. [events.js](../server/calendar/events.ts) writes iCalendar for CalDAV; [gcal.js](../server/calendar/gcal.ts) and [mscal.js](../server/calendar/mscal.ts) write through their APIs. It builds on what is already here: [invite.js](../server/calendar/invite.ts) parses iCalendar, including the time zones Outlook defines itself; [feeds/store.ts](../server/feeds/store.ts) shows how a second local store and a background fetcher fit in; [oauth.js](../server/accounts/oauth.ts) already gets tokens for further scopes; and [pictures.js](../server/contacts/pictures.ts) shows how to do without a scope Microsoft refuses.

## Where events come from

Each source of calendars is a small provider module with one shape, as [sources.js](../server/mail/sources.ts) has for mail and feeds:

```
{ calendars(), changes(calendarId, cursor) → { upserts, deletes, cursor },
  create(cal, event), update(cal, id, patch, { etag, which: 'one' | 'all' }), remove(…), respond(cal, id, answer) }
```

| Source | Protocol | Incremental sync | Consent |
|---|---|---|---|
| Google | Calendar API v3 | `syncToken` | `calendar.events` and `calendar.calendarlist.readonly`, asked for at sign-in with all the others, on one consent page; an account added before offers to sign in again |
| Microsoft | Graph `calendarView/delta` | delta link | `Calendars.ReadWrite`, kept apart from mail as `ProfilePhoto.Read.All` is, so mail never waits on it: a token of its own, from a sign-in that asks for it once calendars are wanted |
| Password accounts (iCloud, Fastmail, Nextcloud…) | CalDAV (a new `caldav.ts`, XML through `fast-xml-parser`) | `sync-collection` REPORT, ctag and etags otherwise | The account's password; found by SRV and `/.well-known/caldav` in [discover.js](../server/accounts/discover.ts) |
| Subscriptions (`webcal://`, `.ics` addresses) | HTTP GET with ETag, as feeds are | The whole file | None |

What that means for the order of work:

- Google's calendar scopes are sensitive, not restricted, but they have to join *Data Access* and the justification in [PLANS.md](PLANS.md) before verification is submitted.
- Microsoft's `Calendars.ReadWrite` needs the same admin approval at work and school as mail does. So CalDAV, subscriptions and Google come first.

## Storage: `calendars.db`

A copy, as the mail cache is: the servers have the events, so it can be built again, and it stays out of Time Machine. Only the list of subscriptions is Dispatch's own, and it is kept in the settings.

- `calendars`: `id`, `source`, `remote_id`, `name`, `color`, `writable`, `hidden`, `cursor`.
- `events`: what Dispatch reads of an event (`uid`, `summary`, `location`, `description`, `start`, `end`, `all_day`, `tzid`, `rrule`, `status`, `organizer`, `attendees` as JSON, `my_answer`, `meeting_url`), its `etag`, and the event as it came (iCalendar or the provider's JSON), so that a change sends back what Dispatch does not understand.
- `occurrences`: `(calendar, event, instance_key, start_utc, end_utc, all_day)`, by start. The UI reads only these.
- An FTS table over title, location and description, so search finds events too.

**Repeating events.** Google (`singleEvents`) and Graph (`calendarView`) list each occurrence themselves. For CalDAV and subscriptions, a new `server/calendar/recur.ts` works them out from `RRULE`, `RDATE`, `EXDATE` and the occurrences a `RECURRENCE-ID` changes: DAILY, WEEKLY, MONTHLY and YEARLY with INTERVAL, COUNT, UNTIL, BYDAY, BYMONTHDAY, BYMONTH and BYSETPOS. It fills six months back to eighteen ahead, and further when the view goes past that. It is written here rather than taken from a package, as the feed and invitation parsers are, and tested against RFC 5545's examples.

**One parser.** `components()`, `time()` and the time zone rules move from `invite.ts` to `ical.ts`, which invitations, subscriptions and CalDAV share.

**Times** are kept as UTC instants with the zone they were given in; all-day events as dates. They show in this Mac's zone, and the editor names the event's own zone when it is another.

**Sync** runs at start, every five minutes, and at once when IDLE brings in an invitation, so the event is there as soon as the mail.

**Writing** changes the copy first, as the source will have it, and goes to the source behind, from a queue
([writing.ts](../server/calendar/writing.ts), see [COPY-FIRST.md](COPY-FIRST.md)); once the queue is done the calendar
is fetched again, which brings back what the source made of it. A change to an occurrence of a repeating event is, for CalDAV, a VEVENT with its RECURRENCE-ID; for Google, a change to the instance (`<id>_<start>`); for Graph, to the occurrence, whose series `X-DISPATCH-SERIES` names. Changing all of them moves the event's own start by as much as the occurrence moved. Changing one and those after it splits the series, as Google and Outlook do: its rule ends before that occurrence (an UNTIL, or Graph's range ending the day before), and a new event repeats from it on with what is left of a COUNT, taking the occurrences changed apart and left out after it (for CalDAV; Google and Graph keep their own); deleting them only ends the rule. From the first occurrence, it is all of them.

**Rules** are an RRULE's value, which a draft carries as `repeat` (`events.ts` `ruleOf`, null to stop repeating), its UNTIL written as the event's start gives times (`untilFor`). Google takes it as it is; Graph as a pattern and a range (`mscal.ts` `recurrenceOf`), and gives its series' back (`ruleFrom`), which each occurrence keeps as `X-DISPATCH-RRULE` so the editor can show it. A CalDAV PUT carries the ETag it was read with, so a change made elsewhere meanwhile is refused rather than lost.

**Invitations** are their organizer's to change, as Google and Outlook have it: `calendars.ts` refuses to change one (`mine` in `occurrences` says which are the owner's own), and to delete one unless it was called off; the UI declines it instead. One called off stays until the user deletes it, as Outlook keeps it: Graph marks it `isCancelled`, which `mscal.ts` writes as `STATUS:CANCELLED`, and `recur.ts` keeps a cancelled occurrence that comes without its series. Outlook's mail about it carries no invitation, only a link to the item; `calledOffAsk` in `sources.ts` gives its Message-ID, title and organizer, and the reader asks `/api/called-off`. For a Microsoft account, Exchange says what the mail does and when the meeting was (`meetingmail.ts`, Graph's eventMessage through `Mail.ReadBasic`), which stays with the message after the meeting is gone, and the calendar is asked only for the occurrence to remove: called off, that organizer, one of those titles, at that time, none unless exactly one fits (`cancelledIn`). Where Graph can't say, only such an occurrence makes the card. The reader asks apart from the message, whose body the UI keeps, and again as the calendars change. The store's version went to 5 to fetch every calendar again, for the cancellations Microsoft calendars left out before. Proposing another time, which Graph allows with an answer and Google's API does not, is left for later.

**Reminders** are kept per occurrence in `calendars.db` (`remind`, ms before the start): the event's first VALARM that shows or sounds; none when Google or Graph say it has none (`X-DISPATCH-NO-ALARM`); else ten minutes for a timed event in an account's calendar, and none for a subscription's, whose feeds (holidays, timetables) rarely say. The server looks every twenty seconds for those come due and hands them to `onReminder` in main.ts.

## What the user sees

- **Calendar view.** In the sidebar, `G then C`, or ⌘K → Calendar, while it is on: Settings → Calendar and People turns it off, which takes it, the day beside the mail (`D`) and its commands away and stops fetching calendars. It takes the place of the list and the reader: a week (the default), a day, a month, or an agenda. `⌘1`, `⌘2`, `⌘4` and `⌘3` switch between them, `←` and `→` go a period back and ahead, `T` to today. In the agenda, `J` and `K` go from event to event, `↵` opens one, `#` deletes it, and `Y`, `M` and `N` answer an invitation.
- **Day panel.** `D`, shows the day in a narrow column at the right, beside the mail, where the person panel otherwise is. Reading an invitation, it shows that day, with the event drawn over what is already there.
- **Invitations.** The card says what the event clashes with. Once the account's calendar is connected, Yes, Maybe and No answer through the provider, which also marks the event in the user's own calendar, as an answer by mail does not. Without a calendar, they answer by mail as today.
- **New event.** `B` anywhere, or `C` in the calendar, takes one line, such as "Lunch with Anna tomorrow 12:30 for 1h at Café Rosa", read by [times.ts](../ui/src/times.ts) and shown as it is read, as [When.tsx](../ui/src/components/When.tsx) does; "every week" makes it repeat. `↵` makes it. `Tab` opens the whole editor: the calendar, the time zone, how it repeats and until when, guests through [AddressInput](../ui/src/compose/AddressInput.tsx), and a Meet or Teams link where the provider offers one.
- **Guests.** Google (`sendUpdates=all`) and Graph invite them themselves. A CalDAV server that schedules (RFC 6638) does too; otherwise Dispatch sends an iMIP REQUEST the way the account sends mail, from a `requestFor()` beside `replyTo()`.
- **Moving events.** Dragging moves an event or changes how long it is, and in the month to another day; a repeating one asks whether to change this one, this one and those after it, or all of them. A change to how it repeats is never one occurrence's alone.
- **Reminders.** A notification comes before each event, when the event asks for one or else ten minutes before, with Join when it has a Zoom, Meet or Teams link. It goes the way mail's notifications do.
- **Commands.** ⌘K → New event, Subscribe to a calendar, Manage calendars (to show, hide and color them), and Turn on Calendar for… in an account's settings.
- **Links.** `dispatch://calendar?date=…` and `dispatch://event?title=…&start=…`. As with mail, a link only opens the editor with the event filled in; it never makes one.
- **Colors.** A calendar has its provider's color, or else its account's.

## Testing

- Unit tests for `recur.ts` against RFC 5545's examples, and for `ical.ts` reading and writing back.
- Stand-ins for Google and Graph beside `test/fake-imap.ts`.
- Radicale in Docker beside Dovecot and Mailpit, in `test/servers.sh` and `scripts/demo/run.sh`.
- A demo driver, `calendar.ts`, whose seed fills Radicale as well as the inbox.

## Phases

1. **Reading.** `ical.ts`, `recur.ts` and `calendars.db`; subscriptions and CalDAV first, since Radicale tests both on this Mac. The week, day and agenda views, the day panel, and clashes on invitations. Then Google, and Microsoft once it is allowed.
2. **Writing.** The one-line new event and the editor, moving and deleting, and answering invitations through the provider.
3. **Guests, reminders and links.** Inviting guests by iMIP, notifications with Join, and `dispatch:` links.

Each phase adds what it brings to the README and to `site/reference.html`.

## Open question: EventKit instead of Graph

A small Swift helper could read and write the Mac's Calendar through EventKit. That reaches Exchange through Apple's own app registration, which organisations usually already allow, without waiting for an admin. It costs a native binary to package, macOS asking for access to calendars, and depends on the accounts being set up in Calendar. The direct providers stay the main way; EventKit is worth adding if Microsoft's approvals don't come.
