# Plans

Work for later, with what is already known about it.

## Verify Dispatch's mail access with Google

**When:** before Dispatch goes to more than a few people. Not needed for personal use.

**Why:** Dispatch asks for `https://mail.google.com/`, a restricted scope. Until Google has verified that access, everyone who signs in sees "Google hasn't verified this app" and has to click through *Advanced → Go to Dispatch (unsafe)*, and the project may sign in at most 100 accounts over its lifetime.

**Where things stand (21 October 2026):** The Google Cloud project for the app *Dispatch*: user type External, published. Branding is verified: the stamp logo (`assets/logo-120.png`), [dispatch.fynnstarke.com](https://dispatch.fynnstarke.com/) as homepage, its privacy policy (with Google's Limited Use statement) and terms, and `fynnstarke.com` verified in Search Console. What's missing is the data access verification.

**Steps,** in Google Auth Platform → *Verification Center* → data access:

1. Check that *Data Access* declares exactly the scopes Dispatch requests: `openid`, `email`, `profile`, `https://mail.google.com/` and `https://www.googleapis.com/auth/gmail.settings.basic` (restricted), and `https://www.googleapis.com/auth/contacts.readonly`, `https://www.googleapis.com/auth/contacts.other.readonly`, `https://www.googleapis.com/auth/contacts`, `https://www.googleapis.com/auth/calendar.calendarlist.readonly`, `https://www.googleapis.com/auth/calendar.events`, `https://www.googleapis.com/auth/calendar.events.freebusy` and `https://www.googleapis.com/auth/tasks` (sensitive).
2. Choose the application type that fits a mail client.
3. Justify the scope (draft below).
4. Record the demo video (outline below), upload it to YouTube as *Unlisted* and submit the link.
5. Add up to three documentation links, e.g. the homepage and the privacy policy.
6. Answer Google's questions. Expect several weeks, and possibly a request for a security assessment (below).

Once verified, Google re-verifies every 12 months, and adding a restricted scope can require it again.

### Scope justification (draft)

> Dispatch is a desktop mail client for macOS. It connects from the user's Mac directly to Gmail over IMAP (`imap.gmail.com`) and SMTP (`smtp.gmail.com`), authenticating with XOAUTH2. Gmail's IMAP and SMTP servers accept only the `https://mail.google.com/` scope; the narrower Gmail API scopes do not work with these protocols. Dispatch uses the access to show the user's mail, to search, mark, star, move, archive and delete messages, and to send mail the user writes, all at the user's request. With the same scope it reads, through the Gmail API, the user's *Send mail as* addresses and their signatures, auto-reply, filters and labels, to show them in Dispatch, and sets the colors of labels the user recolors. `gmail.settings.basic`, asked for at sign-in with the mail scope, is used only to change the auto-reply, filters and signatures when the user changes them in Dispatch. There is no Dispatch server: mail, tokens and account data never leave the user's Mac, except that an optional feature, off by default, sends the AI provider the user picked, with the user's own key, what the user asks it about and only when they ask: a draft and the message it answers, a conversation to summarize or to find the user's tasks in, or the messages a search on the Mac found for a question; and the refresh token is stored encrypted with a key kept in the macOS Keychain. `openid`, `email` and `profile` give the name and address that label the account and appear on outgoing mail. `contacts.readonly` and `contacts.other.readonly` give the pictures of the user's contacts and of the people they have mailed, which Dispatch shows next to their names, as Gmail does; Dispatch reads only their addresses and photos and keeps them in memory on the Mac. `contacts`, which signing in does not ask for, is asked for the first time the user picks *Save to contacts* for someone they have mail with: Dispatch then adds that person as a new contact, with their name, address and, where it knows it, their organisation, and only when the user asks; it never changes or deletes a contact. `calendar.calendarlist.readonly` and `calendar.events` show the user's calendars and their events in Dispatch, and what an invitation clashes with, once the user asks it to show them; Dispatch keeps a copy of the events on the Mac, out of backups, and changes them only at the user's request: making, moving, editing and deleting an event the user asks for, inviting the guests they add, and answering an invitation as they answer it. `calendar.events.freebusy` shows, while the user makes or edits an event, when the guests they added are busy that week, as far as those guests' calendars allow; Dispatch asks for the times alone, never what fills them, and keeps nothing of them. `tasks`, which signing in does not ask for, is asked for once the user asks Dispatch to show the account's tasks: Dispatch shows the user's task lists and tasks, keeps a copy on the Mac, and changes them only at the user's request: making, editing, completing, moving and deleting a task they ask for. For a task Gmail made from a message, it reads that message's Message-ID through the Gmail API, with the mail scope, to open the message in Dispatch.

### Demo video (outline)

In English, recorded on a Mac with a fresh test Gmail account:

1. Open Dispatch, type the Gmail address, click *Continue with Google*.
2. In the browser, show the address bar with the OAuth client ID in the URL and the consent screen with the name *Dispatch* and its logo, listing mail and Gmail settings. Grant access, and show "You are signed in".
3. Back in Dispatch: the inbox loads. Open a message, search, star, archive and delete one, so each use of the scope is visible. Open a message from a contact, so their picture shows next to their name.
4. Open ⌘K → Auto-reply and turn it on, ⌘K → New filter and add one, and change the signature; then show all three in Gmail's settings on the web.
5. Right-click the sender of a message who isn't a contact and pick *Save to contacts*; show the consent screen asking to see, edit, download and permanently delete contacts, grant it, and show the new contact in Google Contacts on the web.
6. Write and send a message, then show it arrived in Gmail's Sent folder on the web.
7. Remove the account in Dispatch, and show that access can also be withdrawn under Google Account → *Third-party apps and services*.

### Security assessment (CASA)

Google requires a paid assessment by an approved lab when an app accesses restricted data "from or through a third-party server". Dispatch has none, so by that wording it should be exempt. Google doesn't say so explicitly for apps that run only on the user's device, though. If Google asks anyway, point to the architecture above before paying for an assessment.

Sources: [Restricted scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification), [App Identity & Branding](https://support.google.com/cloud/answer/13804963).

## Signed and encrypted mail (S/MIME and PGP)

**When:** done, for S/MIME and PGP: checking signatures, opening encrypted mail, signing, and encrypting what you send, with S/MIME keys used where they are in the Keychain (`native/keychain.swift`, through the Security framework, not `security cms`, which can't open enveloped data here), keys attached to mail (`.asc`) and Autocrypt's gossip headers.

**Why:** Dispatch can neither read nor write either. A signed message shows its signature (`smime.p7s`, `signature.asc`) as an attachment, with nothing checked. An encrypted one shows no text at all, only `smime.p7m` or `encrypted.asc`, or the armoured PGP block as its body. Someone who gets encrypted mail has to open another app to read it.

**What it would be:**

- *Reading.* Dispatch decrypts a message when it is opened and checks its signature, and the reader says so beside the sender: *Signed by …*, *Encrypted*, or plainly what is wrong (signed by someone else than the sender, a certificate expired or untrusted, a key it doesn't have). Phishing hints can count a valid signature as the sender's own.
- *Writing.* *Sign* and *Encrypt* in the composer and the palette, with signing on by default for an account that has a certificate. *Encrypt* is possible only when every recipient has a certificate or key, and the composer names those who don't. The copy in Sent is encrypted to yourself as well, so you can read it later; so are drafts, which otherwise sit readable on the server.
- *Sending* stays as it is: `send.js` builds the whole message with `MailComposer`, which would then be signed and wrapped before it goes over SMTP or Graph's `sendMail`, which takes MIME.
- *S/MIME keys* stay in the macOS Keychain, where Apple Mail already finds them, if Dispatch can sign and decrypt through it (`security cms`, or the Security framework) without holding the private key itself; otherwise imported from a `.p12` and kept like the passwords. Recipients' certificates come from the signed mail they've sent, and from the Keychain.
- *PGP* with OpenPGP.js: your key generated or imported, kept encrypted like the passwords; recipients' keys from the Autocrypt headers of mail they've sent, their domain's Web Key Directory, and keys.openpgp.org when you ask. PGP/MIME to send; inline PGP read, never written.

**Before starting:**

- Check that `security cms` (or the framework) signs and decrypts with a Keychain identity without a prompt every time, and what Graph's `sendMail` does with an S/MIME body.
- Decide what the cache keeps. It holds a year's text so search finds it; keeping decrypted text there would leave encrypted mail readable on disk (FileVault aside), not keeping it leaves it unsearchable by its words. Not keeping it, and saying so, is the safer start.
- Tests need certificates and keys made for them, with mail sent between test accounts in Dovecot and Mailpit.
- Google's verification draft and the README's *Security* section would say where keys are kept and that nothing leaves the Mac; `site/reference.html` gets a section.

**Not planned:** being a key manager (signing others' keys, the web of trust, uploading to key servers), Gmail's hosted S/MIME, or encrypting the subject line.

## Booking time, through a Dispatch server

**Built** (the first version, phases 1 and 2 of [AVAILABILITY.md](AVAILABILITY.md)). Later: a page for the guest to move
a booking, several kinds of meeting on one link, and questions the booker answers.

## The copy first, the server behind

**Built:** [COPY-FIRST.md](COPY-FIRST.md). Everything the user does changes the
copy on this Mac, tells every window and answers at once; the server does it behind, and a refusal comes as a notice.
Mail, calendars, people, tasks and accounts are all done, in October 2026.

## Checks not yet made against the real thing

**When:** with a Mac and accounts that can be tried on without harm.

**Why:** two fixes of 24 October 2026 are tested only against stand-ins:

- **Reminders' repeating rules** ("Repeating tasks keep their whole rule"). `native/reminders.swift` now reads and writes
  a rule's weekdays with their week numbers, days of the month, months, BYSETPOS and its end (UNTIL or COUNT), and
  drops WKST, which EventKit takes none of. It builds, but has only met `test/fake-reminders.js`, never EventKit. To
  check: in a list of test reminders, make "every Mon, Wed, Fri", "every weekday", "monthly on the last day" and one
  ending after 5 times; tick each off in Dispatch, and see that Reminders' next one keeps its rule, and that Reminders
  shows the rule Dispatch wrote for one made in Dispatch.
- **Outlook's skipped occurrences when a series moves** ("A moved series keeps its new weekday", "A moved Google series
  keeps the days it skips"). Google's EXDATEs and CalDAV's now move with their series. Dispatch sends Graph nothing
  about skipped occurrences, trusting Outlook to keep them, but nobody has seen what Outlook does with them when the
  whole series moves to another day. To check: in a test Outlook calendar, delete one occurrence of a weekly series,
  move the series a day later with All events, and see whether the deleted one stays gone (on its new day) or comes
  back. If it comes back, Dispatch should delete it again after the move (`mscal.js`, `update`).

## Dispatch on the phone

**When:** some day, when Dispatch is wanted away from the Mac. Mockups: [design/phone.html](../design/phone.html).

**Why:** mail comes along everywhere already, through the accounts' own servers, but Dispatch doesn't: splits, snooze,
Done, the summaries and dictation stay at the desk, and the phone's own mail app shows the inbox none of them have touched.

**What it would be:** an iPhone app that holds the mail itself, as the Mac does, made thumb-first rather than key-first:

- *The inbox* with the splits as tabs above it, a swipe right for Done and left for Snooze, a long press for the rest.
- *A conversation* with its summary on top and Done, Snooze, Move and Reply along the bottom.
- *Snooze* as a sheet of times, and a field that reads "fri 9" as `times.ts` does today.
- *Replying by voice* with the dictation strip: Undo all, Tidy up, spoken commands, heard by Apple's recognition.
- *⌘K* becomes the bar at the bottom, *Search or do something*: commands for what is open first, then mail, then
  search operators and *Ask all mail*.

**How it would be built:**

- *Capacitor*, keeping React and the web view: HTML mail renders there anyway, and what doesn't touch the screen or
  Node moves as it is, with its tests (`threads.ts`, `quotes.ts`, `markdown.ts`, `searches.ts`, `times.ts`, `dark.ts`,
  `i18n.ts` and the German, `query.js`, `format.js`, `phishing.js`). `App.tsx` and `styles.css`, made for keys and
  wide windows, don't: the phone gets a shell of its own.
- *The server can't come along*: it needs Node, `node:sqlite`, Express and sockets held open, and iOS stops an app in
  the background. On the phone: IMAP and SMTP over a native socket plugin, the cache and its search on a SQLite plugin,
  sync and the outbox as `cache.js`, `sync.js` and `outbox.js` do them, secrets in the Keychain, Google and Microsoft
  signed in through the system browser.
- *A Dispatch service in the cloud* for what has to run while the phone sleeps (below).

**What only this Mac knows today,** and the phone would need from somewhere:

| Kept on this Mac | What it holds |
| --- | --- |
| `schedule.json` | When snoozed mail comes back, mail to send later, *Remind if no reply* |
| `muted.json`, `rules.json` | Muted conversations, and Dispatch's own filters for hosts without any (blocked senders are filters where the host keeps them, so they travel) |
| `settings.json` | Saved searches and splits, signatures, snippets, shortcuts, the look; `templates.json` |
| `tasks.db` | The task list *On this Mac* (the accounts' lists, CalDAV's and Apple's Reminders already reach the phone through iCloud and the providers) |
| `feeds.db` | Feeds followed, their folders and what's been read |
| `kept/` | Drafts while they're written, until Drafts on the server takes them |
| `pgp.json`, `smime.json`, `keys.json` | Your keys, and people's certificates and keys |
| `calendars.json`, `address-books.json`, the AI and speech keys | Connections and keys, to enter again or carry over |

Mail, flags, folders, labels, the hosts' filters, calendars, contacts and the accounts' tasks are on the accounts'
servers already.

**The service in the cloud** would do what neither device can be trusted to be awake for:

- Hold IMAP IDLE for each account and push new mail through Apple's push service, at once rather than whenever iOS
  grants a background refresh.
- Run `schedule.json`'s jobs (snooze, send later, follow-ups) and the mute sweep and Dispatch's own filters, so they
  happen with the Mac asleep, which today they don't.
- Keep the table above in step between the Mac and the phone, end-to-end encrypted with a key only the devices hold,
  except what it has to read to run the jobs.

It holds the accounts' passwords and tokens to do that. Two consequences:

- *Google:* restricted data "through a third-party server" makes the yearly security assessment (CASA, see *Verify
  Dispatch's mail access with Google*) mandatory, and the scope justification, the privacy policy and the README's
  *Security* section stop saying nothing leaves the Mac. To stay out of it, Gmail could keep to Gmail's own push (a
  `watch` the phone renews, the service only told "something arrived") and its snoozes wake on whichever device is
  awake.
- *Microsoft:* Graph's change notifications can come to the service the same way, a subscription the devices renew.

**Where it runs, and who pays.** The service is one small Node process with the same ImapFlow and Nodemailer code,
so it can sit on a container host (Fly.io, Railway, a Hetzner box with Docker) without a machine to look after. It
isn't a fit for serverless: IDLE needs a connection that stays open, though send later and snooze would do on timers.

- *What it costs:* an account is one connection in IDLE, mostly idle, so memory sets the limit. By estimate, not
  measured: a few hundred accounts on a 1 GB machine, a thousand or two on 4 GB, and beyond that accounts are shared
  out between workers by id, with a small database for the job queue and the encrypted credentials. Bursts count more
  than the average: a reconnect storm after a restart, or Monday's mail all at once, so reconnects are staggered and
  the jobs run from a queue. The measuring is a task of its own: 500 to 1,000 IDLE connections against Dovecot.
- *What it costs the user in trust:* the passwords and tokens leave the Mac, encrypted at rest with a key kept apart
  from the database, and the service sees mail to run filters. So it is opt-in per account, and the Mac alone keeps
  working as today.
- *Paid:* hosting costs per account, and for Gmail the yearly CASA assessment, so the service is the natural thing to
  charge for, and the app stays free. Free: Dispatch on the Mac, and on the phone, with snooze, send later, mute and
  filters running when a device is awake, as now. Paid: the service on top, with push at once, and snooze, send later,
  mute and filters running with every device asleep, and the settings kept in step between devices. Self-hosting the
  same service from a Docker image stays possible for people who want it for nothing and run it themselves; it keeps
  the paid plan honest, and answers anyone who won't hand over their passwords.
- *Done, self-hosted:* the image (`Dockerfile`, `compose.yaml`, `server/standalone.js`, 57 MB) runs the whole server,
  and a Mac links to it in Settings → Dispatch server (`server/link.js`): it hands over the accounts with their
  secrets, Google's and Microsoft's included, the filters, muted conversations and jobs, which the server then runs; the
  Mac keeps its own copy for reading and search. Left: settings and the rest of the table above kept in step, the
  woken order (`woken.json`) shown on the Mac, push to the phone, and the hosted, paid service on the same code.
- *What it needs besides:* a way to take payment and tell which accounts have paid, which is more to build and to run
  (tax, refunds, a privacy policy that names the processor); and a decision whether the Google sign-in verification
  and CASA are paid for from those fees.

**How much:** one person working with agents, full-time weeks.

| Piece | Weeks |
| --- | --- |
| Mail on the phone: sockets, SQLite cache and search, sync, the outbox | 5–7 |
| Accounts and sign-in | 2 |
| The phone's screens | 6–8 |
| Dictation with Apple's recognition | 1 |
| The service: IDLE, push, the scheduled jobs, keeping settings in step | 5–8 |
| TestFlight, App Store review, privacy labels | 1–2 |

About 5–7 months in all. Android from the same Capacitor app: about a quarter more. Calendar, tasks, feeds, PGP and
S/MIME, filters and import afterwards, one at a time: another 4–6 months for all of them.

A cheaper first step, 6–9 weeks: the phone as a remote for the Dispatch on this Mac, through the service, with no mail
of its own. It's dead whenever the Mac sleeps.

**Before starting:**

- Check which socket and SQLite plugins hold up (TLS with STARTTLS, FTS5), and whether ImapFlow runs over a socket
  shim or the IMAP layer needs writing against the plugin.
- Decide whether Gmail goes through the service (CASA) or keeps to its own push.
- Decide where the service runs, whether it is a paid feature (and what stays free), and whether a self-hosted image
  ships beside it.
- Measure how many accounts one machine holds before pricing anything.
- Demos: `scripts/demo/` films the Mac's window; the phone needs a driver of its own on the iOS Simulator.

**Not planned:** an iPad layout (the phone's, wider, at first), Apple Watch, widgets.
