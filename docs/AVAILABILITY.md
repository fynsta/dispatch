# Availability

A design for letting people book time with you: a page that shows when you are free, live against your calendars, where
someone picks a time and the event is made, with them as a guest and the invitation sent from your account. Phases 1
and 2 are built; where the build went another way than planned, *As built* below says so.

It is there only with a Dispatch server of your own (see the README's *On a server of your own* and
[server/link.ts](../server/link.ts)), never from the Mac alone: the page has to answer while the Mac sleeps, and from
anywhere, which a Mac can't. Without a server that people can reach, nothing of it shows: no command, no setting, no
link.

Two kinds of link, both in the first version:

- **Your booking link,** one that always works, for a signature or a website: `https://dispatch.example.com/book/fynn-k3x9q2`.
  It offers the times your settings allow, the meeting lengths you set, as far ahead as you say.
- **A link for one message,** made in the composer: the days and the length you pick, for the people it goes to, booked
  once and then closed, and gone after two weeks if nobody books.

## Only with a server

*Share availability* and Settings → Booking show once the Mac is linked to a server and Settings → Dispatch server has a
**public address** for it: the `https://` address people outside reach it by. Linking makes it the address linked to
when the booking pages answer there; it differs only where the Mac reaches the server another way (a Tailscale address
for the Mac, a domain behind a reverse proxy for everyone else), which Change sets. `localhost`, `*.ts.net`
and Tailscale's `100.64.0.0/10` are refused there with a line saying why. Unlinking, or taking the public address away,
closes every link at once and hides the commands again.

The Mac can't prove the address is reachable from outside, as it may sit on the same network. It fetches
`<address>/book` once when the address is set and says whether a Dispatch server answered there; that is as far as it
goes.

## What the server needs that it doesn't have yet

**Calendars.** The server runs the same `index.ts`, so `calendars.ts` already starts there, and the accounts it was
handed carry their sign-ins, which reach Google's and Microsoft's calendars as they reach mail. What it lacks is
`calendars.json`: which calendars are followed, hidden, named, and the `.ics` subscriptions, and the CalDAV address of
an account whose calendars aren't where its host usually keeps them. `handOver` in `link.ts` sends it as it sends the
filters and the muted conversations, by its hash, to a new `PUT /api/link/calendars`. Calendars turned off in
Settings → Calendars and People turn booking off too.

**Your time zone,** for working hours: handed with the booking settings, as the server's own is usually UTC.

**Its first routes without the token.** Everything under `/api` asks for `x-dispatch-token`. The booking pages are
under `/book`, outside it, mounted only by `standalone.ts` (a `booking: true` to `startServer`), so the app's own
server on `127.0.0.1` never has them. What they can do, and nothing else:

- show the free times of a link that exists, is open and hasn't run out, as times only, never what fills the rest;
- book one of them, once, for a name, an address and at most two guests;
- cancel a booking, with the link its invitation carries.

## What the user sees

### On the Mac

**Settings → Booking**, under Calendars, with:

- *Your booking link*, with Copy and Make a new one (the old one stops working), and a switch to close it.
- *When:* working hours for each day of the week (Monday to Friday, 9 to 17 to begin with), how much notice (4 hours),
  how far ahead (3 weeks), and at most how many booked a day.
- *Days off:* dates and ranges with no times offered at all, such as holidays (none). The calendar's own busy days count
  anyway; these are for the days it doesn't show.
- *How long:* the lengths offered (30 minutes and an hour), and a gap kept before and after each booking (none).
- *Busy in:* which calendars count; all that aren't hidden, to begin with. An event counts by whether it is marked busy
  (`busy` in `calendars.ts`): not one marked free, cancelled or declined. All-day events count too, as a holiday or a
  conference marked busy should keep the day free of bookings; Google and Apple mark all-day events free unless told
  otherwise, so a birthday doesn't. Teams marks them free as well, but an out-of-office day as `showAs: oof`, which
  `mscal.ts` already reads as busy. `clashes()` leaves all-day events out for the event editor, so the booking's check
  has a filter of its own.
- *Booked in:* the calendar a booking goes into, one of `writable()`, with the title (*{name} and Fynn*), where (a place,
  or the Meet or Teams link Google's or Microsoft's account makes, as the event editor does) and a line of notes.
- *What the page says:* your name as the page shows it, and a sentence, such as *Pick a time for a call*.

`{booking_link}` in a signature, snippet or template puts the link in; ⌘K → *Copy booking link* copies it.

**Share availability** in the composer (⌘K, and a calendar icon among the composer's icons beside Send) opens a picker
over the composer: the next two weeks as the calendar's week shows them, busy times drawn in, free times within your
hours light, a length to pick, and days to leave out by a click. `↵` puts in where the caret is:

> Pick a time that suits you: https://dispatch.example.com/book/o-7hq2mw

and, with *Also as text* on, the next free times beneath it, for people who'd rather answer:

> - Tue 28 Oct, 10:00–11:00
> - Wed 29 Oct, 14:30–15:30

The link is made on the server when it goes in, for the To and Cc there are then; a recipient added later can still use
it, the address is only filled in for those. It is made again if the message is discarded, then closed.
⌘K → *Booking links* lists the open ones made from messages, whom they went to and until when, to close.

**When someone books,** the server's news says so, as it says a message went: *Anna Keller booked Wed 29 Oct, 14:30*,
a notification while Dispatch is in the background, and the event in the calendar at the next fetch, which the news
starts at once.

### The page

One page, made by the server, with no script or font from elsewhere and the same Content-Security-Policy as the UI:
Dispatch's colours, light or dark as the browser is, in English or German as the browser asks.

- One card in three columns: at the left your name and the sentence, the lengths, if there are several, and the
  browser's time zone, which it names, with the time there, and lets change; in the middle a month, the days with free
  times marked, stepping only to months that have some; at the right the times of the day picked. Narrower, the times
  go under the month; on a phone the columns stack, and picking a day goes down to its times.
- A time picked, what was picked at the left, and beside it a form: name, address, guests (at most two more addresses,
  optional), a note (optional), which only you read. A link for
  one message has the address filled in when it went to one person.
- Book: *You're booked. The invitation is on its way to anna@example.com.* If the time went meanwhile: *That time was
  just taken*, and the times again. If no mail can reach an address given, as at a domain that doesn't exist or has no
  mail servers (test@test.com): *No mail reaches test@test.com. Is it spelt right?*, and the form as it was.
- A closed or run-out link says so, and nothing else: not whose it was.
- The cancel link opens a page that says which meeting and asks: *Cancel this meeting?* Only its button cancels, never
  opening the link, as the scanners in Outlook, Gmail and Apple Mail open every link in a mail before anyone reads it.
  Then: *Cancelled. Fynn has been told.*, with a link back to the times if it came from your booking link.

## Booking

What `POST /book/<link>` does, one at a time per server, so two people can't take the same time:

1. Fetch now the calendars that count (`fetchNow`), then check the time against them and against the link's rules
   again: hours, days off, notice, how far ahead, the length, the day's limit. The page's times are only a help; a
   booking posted straight to the route is held to the same rules. If a calendar that counts can't be fetched, nothing
   is booked and the page says *Try again later*: a booking is never made against calendars not seen. Before that, each
   address's domain is looked up (`takesMail`): one without mail servers (MX) or an address of its own in their place,
   or whose MX says it takes no mail, is refused, so its invitation never bounces back to you; one DNS doesn't answer
   for is taken.
2. Make the event in *Booked in* with `calendars.create`, the booker and their guests as guests, the cancel link in its
   notes (below), and send the invitation it returns
   (`{ mail }`) from the account that owns the calendar, through the outbox, so it goes once the host answers.
3. Close a link for one message; count the booking against the day's limit for your booking link.
4. Tell the Mac (`notice`), and the booker on the page.

The invitation is the one `events.ts` writes for any event, with your title, time, place and notes. The booker's name
goes into the title, cut to 60 characters and without links; their note goes into the event's notes in your calendar
only, never into the mail. So the page can make your account send mail only to the addresses typed, at most three,
only an invitation, and only with words you set, which leaves nothing to send spam with.

**Cancelling.** Each booking gets a cancel link of its own, `/book/cancel/<token>`, with 20 random letters, kept beside
the booking on the server. It goes into the event's notes as *To cancel: <link>*, so it reaches the guests whoever
sends the invitation: Google and Microsoft send their own, from the event. Cancelling deletes the event with
`calendars.remove`, which tells the guests as it does for any event, closes the token, gives a link for one message its
time back if it hasn't run out, and tells the Mac: *Anna Keller cancelled Wed 29 Oct, 14:30*. A booking you deleted
or moved in your calendar yourself closes its link, which then says so.

The invitation's own Decline works too, as for any event, and you change or delete a booking in Dispatch, which tells
them. A page for the guest to move it is for later.

## Abuse, and what the link gives away

- A link is a name and random letters: `fynn-` and 6 for yours, `o-` and 6 for one message's, from 31 letters that
  can't be mistaken for each other. Guessing one takes more requests than the limits below allow in a year.
- At most 60 requests a minute to `/book` from one address, 600 from all; at most 5 bookings an hour on your link,
  and as many a day as Settings says. Beyond that the page says *Try again later*.
- The page shows when you are free, so whoever has your link learns that for the weeks it offers, and that you are
  free or not at a time of day. That is what the link is for; Settings says so beside it.
- The server keeps the booker's name, address, guests and note in your calendar's event, where you can delete them,
  and beside it only the cancel token, the event's time and uid: the requests' addresses only for the limits, in memory.
  A token is dropped once its meeting is over.
- Google's verification and the privacy policy: the server reading calendars is the same access the Mac has, through
  the same sign-in, so no new scope; `site/privacy.html` adds what the booking page takes from the booker.

## Storage

On the server, `booking.json` in its data folder:

```
{ settings: { hours, daysOff, notice, ahead, perDay, lengths, gap, busy, bookedIn, title, place, notes, name, line, zone },
  personal: { id, open },
  links: [{ id, made, until, length, days, to: [address], booked: null | { at, start, uid } }],
  bookings: [{ token, link, start, end, calendar, uid }] }
```

`settings` and `personal` come from the Mac, which keeps them in `settings.json` under `booking` and hands them over as
it hands the filters; the links for one message are made on the server (`POST /api/link/booking/links`) and only listed
on the Mac. Unlinking deletes the file there and keeps the settings here.

## Where the code goes

| Part | Server | UI |
|---|---|---|
| Free times: hours, notice, ahead, gaps, the day's limit, over occurrences, across daylight saving | `availability.ts` (`freeTimes`, pure) | the picker reads them through `/api/link/booking/free` |
| Links, booking, cancelling, limits | `booking.ts` (`booking.json`, `book`, `cancel`) | |
| The page | `bookpage.ts` (its HTML, words in `words.ts`) | |
| Routes | `/book/:link` (GET page, POST book), `/book/:link/times`, `/book/cancel/:token` (GET asks, POST cancels), mounted by `standalone.ts`; `/api/link/calendars`, `/api/link/booking` in `index.ts` | |
| Handing over | `link.ts` (`handOver`: calendars, the settings; `bookingLinks`) | |
| Settings | `accounts.ts` (`booking`) | `BookingSettings` beside `CalendarSettings`; the public address in the Dispatch server section |
| Composer | `{booking_link}` in `templates.ts` | `Availability.tsx` (the picker), `Composer.tsx` (the icon, inserting), `keys.ts` (the palette's commands) |

## Testing

- Unit tests for `freeTimes` (`availability.test.ts`): hours on each day, days off and ranges of them, notice, gaps,
  free and declined events left out, an all-day event marked busy keeping its day and one marked free not, Teams'
  out-of-office, a repeating event, the day's limit, and the weeks daylight saving starts and ends in Zurich and in New
  York.
- `booking.test.ts`: a link run out, closed, booked twice at once (one gets the time, one *just taken*), the limits, the
  title cut and its links taken out, the note kept out of the mail, a third guest refused. A booking posted straight to
  the route outside the hours, on a day off, too soon, too far ahead or of a length not offered is refused; a calendar
  that can't be fetched refuses every booking. Cancelling: the GET cancels nothing, the POST deletes the event and
  tells the guests, a token used twice or after the meeting says so, a link for one message is open again.
- The routes in `index.test.ts`: `/book` absent from the app's own server, the token never asked for there and never
  enough to reach `/api` from it. What `/book/:link/times` and the page send holds start and end times only: no
  event's title, place, guests or calendar, checked with events that have all of them.
- Against Radicale and Mailpit (`booking.servers.test.ts`): a calendar with events, a booking made, the event on
  Radicale with its guest, the invitation in Mailpit.
- Demo driver `booking.ts` with `"server": true` and a Radicale calendar in its seed: Settings → Booking, Share
  availability in a reply, the page opened as the recipient would, a time booked, the news on the Mac and the
  invitation printed from Mailpit; then the cancel link opened from it, the meeting cancelled and the news of it.

## Phases

1. **The server's calendars and its public pages.** `calendars.json` handed over, the public address in Settings →
   Dispatch server, `/book` mounted by `standalone.ts` with its limits, and `freeTimes`. Nothing for the user yet.
2. **Both links.** Settings → Booking and your booking link, `{booking_link}`, Share availability in the composer with
   links for one message, ⌘K → Booking links, the page, booking with guests, the cancel link and the news. This is the
   first version.
3. **Later.** A page for the guest to move a booking; several kinds of meeting on one link, each with its own length,
   hours and title; questions the booker answers, such as their organisation.

Each phase adds what it brings to the README, `site/reference.html` (a Booking section, the composer's table, the
palette list), `site/privacy.html` and [MAP.md](../MAP.md).

## As built

- **The booker's note** goes to the Mac alone, in the news of the booking, not into the event's notes: Google and
  Microsoft send an event's notes to its guests in their own invitations, so notes kept from the mail can't be kept in
  the event either.
- **The invitation** goes as the event editor's do: Google and Microsoft send it themselves (`sendUpdates` in `gcal.ts`),
  and Google keeps no copy in Sent; for CalDAV, `mailGuests` in `index.ts` sends it straight from the account rather
  than through the outbox, a copy in Sent. One that can't be sent leaves the booking made, and the Mac is told.
- **An invitation that bounces** (bounce.ts) is tied to its event on the Mac (`invitationTo` in `calendars.ts`): by the
  UID of the invitation the report carries, else by the address it invites. Its cancel link on the user's own server
  marks it as booked through their link, and the reader says so, with Cancel booking: `/api/booking/cancel`, then the
  server's `/api/link/booking/cancel/:token`, which cancels as the link does but tells none of the addresses that
  bounced (`untold`), and neither mails nor tells the owner, who cancelled it themselves. Google mails every guest an
  event has when it is deleted, so `remove` in `gcal.ts` first takes those addresses off it with `sendUpdates: 'none'`,
  and deletes it telling nobody when no one else is left. Microsoft tells the attendees of a deleted meeting whatever it
  is asked.
- **`booking.json`** keeps the booker's name beside each booking's token, time and uid, for the news of a cancelling.
- **A link for one message books into any calendar** that can be written to, picked in Share availability: the main
  one of the account the message goes from to begin with (`mainCalendar` in `link.ts`: the one named as its address, as
  Google's own is, else one called Calendar, Kalender or Home, else its first), else *Booked in*. What is busy in it
  counts too, besides *Busy in*. Settings → Booking's *Booked in* starts as the first account's main calendar.
- **Bookings count as busy** themselves, besides the calendars, so a time just booked isn't offered again before the
  calendar shows it.
- **The page** has one script of the server's own, `/book/zone.js`, which puts the browser's time zone into the address
  of a link's page opened without one; everything else is links and forms.
- **Its owner hears by mail too:** after a booking or a cancelling, the account that owns the calendar mails itself what
  was booked, by whom, with the note and the cancel link (`mailOwner`), Reply-To the booker, so it reaches the phone and
  stays. The note is in that mail, which only the owner gets.
- **A link from the calendar:** the clock icon in the calendar's head, and ⌘K → *Get a booking link*, open Share
  availability's picker to copy a link for one booking, for anyone (`to` empty), or the user's own link instead.
- **Busy in keeps what differs.** `busy` holds, by calendar, only a choice that differs from the default (a calendar
  shown counts, a hidden one doesn't), so a calendar added later counts without a visit to Settings. It was once the
  whole list ticked, `busyIn`, saved at the first change, which left later calendars out; `bookingSettings` in `link.ts`
  turns a list kept from then into `busy`.
- **Demos** (`scripts/demo/run.sh` with `"server": true`) let the server's address on the Mac stand for a public one
  (`DISPATCH_LOCAL_BOOKING`), and `guest()` opens the page as someone booking would (`examples/booking.js`).

## Open questions

- **Confirming the booker's address.** As it stands anyone can book in someone else's name, and the invitation goes to
  them. Asking them to confirm by a code in mail first is safer, but a mail more before a booking, and the slot held
  meanwhile. Not at first, with the limits above; worth it if it gets misused.
- **Readable links.** `fynn-k3x9q2` says whose link it is before it is opened. `k3x9q2` alone says nothing. Is the name
  worth it?
- **Holding the times offered in text.** A time written into a message isn't held: it can be booked by someone else
  through your link before they answer. Tentative holds in the calendar would guard them, and clutter it.
- **Which account sends.** The invitation goes from the account that owns *Booked in*. A calendar subscribed to, or a
  CalDAV one on a host that doesn't send invitations itself, has none to send from; *Booked in* offers only calendars
  of accounts, so far.

**Not planned:** booking without a server, group or round-robin booking across people, payments, and a public page of
your whole calendar.
