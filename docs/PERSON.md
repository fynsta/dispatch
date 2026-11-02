# The person panel

A panel to the right of the conversation being read says who the other person is and what you have to do with each other, as Superhuman's does: their picture, name and organisation, your last conversations and the files you've sent each other, and a way to write to them or find all your mail with them. `ui/src/people/PersonPanel.tsx` draws it, `server/contacts/person.ts` answers for it. The mockup it was designed from is [`design/person-panel.html`](../design/person-panel.html), on the app's own `styles.css` and fonts; its buttons at the top (or `#narrow`, `#focus`, `#many` in the address) show a narrow window, the keys in the panel, and another person in the conversation.

Everything in it comes from the copy of mail on this Mac ([CACHE.md](CACHE.md)), the Google contacts Dispatch already reads for pictures, a Microsoft account's Outlook contacts once it allows `Contacts.Read`, for Microsoft colleagues Graph's directory through `User.Read.All`, and the address books the user adds: CardDAV ones and company LDAP directories (`server/contacts/addressbooks.ts`). Nothing is looked up anywhere else.

## Where it is

```
┌──────────┬──────────────────────────────────────────────────┬──────────────┐
│ Sidebar  │ Toolbar                                          │              │
│  232 px  ├──────────────────────────────────────────────────┤  Person      │
│          │                                                  │  288 px      │
│          │   The conversation, on its page (≤ 820 px)       │              │
│          │                                                  │              │
│          ├──────────────────────────────────────────────────┴──────────────┤
│          │ Hints                                                           │
└──────────┴─────────────────────────────────────────────────────────────────┘
```

- **Beside the reader, and beside the list.** In a list of mail, with the reading pane off, the panel shows the people of the selected conversation, as Superhuman's does, and follows `J` and `K`; it leaves out that conversation from its own, as it does the open one. It shows there only while the list keeps 640 px beside it, as the conversation does, since the list's columns need the width; narrower, `I` shows it over the list. Where mail opens beside the list, the panel waits for a conversation to open, which has the room. A feed's items show none. The panel sits under the toolbar, which keeps search and Compose at the window's right edge where they are now, and above the hints.
- **Shown when there's room for it.** It shows by itself while the window, beside the sidebar, leaves the conversation at least 640 px; the page narrows to make room. With the sidebar at 232 px that is a window of 1,160 px or more, about a 14-inch MacBook's full screen. Narrower, it stays hidden and `I` shows it over the conversation's right edge, as a sheet with the app's shadow, until `I` or `Esc`.
- **`I` hides it** where it would show, and that's kept in settings (`settings.person.hidden`), as `⌃⌘S` keeps the sidebar hidden. The toolbar's panel button beside "2 of 30", ⌘K and the View menu do the same.
- **Light, like the sidebar's side.** `var(--sidebar)` behind it and a line on its left, so the conversation keeps the white page in the middle and the window reads sidebar · mail · panel.

## Whose panel

The panel shows **the person R answers**: the sender of the last message not from you, which `Reader` already works out as `replyTo`. In a conversation only you have written in, it is the first person you wrote to. "You" means any of your accounts and their send-as addresses.

Then it follows you around the conversation:

- `N` and `P` move between messages, as now, and the panel follows the message they're on: its sender, or, for a message of yours, the first person it went to.
- Clicking someone's picture or name in a message shows them.
- Above the name, the others in the conversation are a row of small pictures, the one shown ringed in the accent colour. `[` and `]` go through them, and clicking one shows them. At most six, then "+3".

Mail from a list or a machine (what Dispatch already files under Other) shows a shorter panel: the name, the domain, how much has come from it, and *All mail*; Unsubscribe stays in the toolbar. No *Write*, conversations, files or "you wrote" lines, which say nothing for a newsletter.

## What it shows, in order

It is laid out as an event opened in the calendar is: the others in the conversation and the *…* in a row at the top, as the event's tools; the name large; one filled button; then what is known of them, a line each beside its icon, under a rule.

1. **Who.** Their picture, 64 px, as in the reader (initials on their hue until it loads). Their name, in the display face, 20 px. Below it the address shown in this conversation; with a click it is copied.
2. **Actions.** Two buttons under the address: *Write* (a new message to them, from the account they wrote to), filled in the accent as an event's *Join*, and *All mail* (searches `with:anna@acme.de`). Each has its key in the tooltip. Where their words don't fit beside each other, as in German, each takes a row.
3. **Where they work.** The title and organisation from their Google contact, if they are one of your contacts, or for a colleague from Microsoft's directory, with the department where there's no organisation: "Product Lead · Acme GmbH". Otherwise the domain of their address, with its initial on its hue, as the account badges are: "acme.de". Free mail (gmail.com, outlook.com, icloud.com, gmx.de, web.de, posteo.de, proton.me, …) shows no organisation. No logos: those would need a lookup elsewhere. Under it, **their time**: "16:40 for them", or "02:10 tomorrow for them", by the offset from UTC in the Date header of their newest message that gives one (the copy keeps it as `zone`), moving on with the clock. It shows only while that offset isn't yours now, so a colleague in your own time zone shows none. The offset is the one their last mail was sent with: someone who has since travelled, or whose clock has gone to or from summer time, may be an hour out until they write again.
   Then **other addresses** of the same person, fainter, where a Google contact lists more than one.
4. **You and them.** Beside a speech bubble, one line of numbers: "42 messages since March 2024", and under it "Last from them 3 Oct · from you 4 Oct". Where you've never written to them, "You haven't written to them" — useful before answering a stranger.
5. **Recent conversations.** The last five other than the one open, without mail about a meeting (an invitation, an answer to one, a cancelling): subject, the last message's first words, and the date; an unread one with the unread dot, and with several accounts the account's badge. *All mail with Anna* at the end runs the same search as the button.
6. **Files.** The last six attachments you've sent each other, newest first: name, size, date, and the eye for Quick Look as in the reader. *All files* searches `with:anna@acme.de has:attachment`.

Sections without anything in them are left out. While the copy of an account is still on its first sync, the numbers say "so far".

## Keys

| Key | Where | Does |
| --- | --- | --- |
| `I` | Reading, or in the list | Hides or shows the panel; in a narrow window, shows it over the conversation or the list |
| `[` `]` | Reading, or in the list | The previous or next person in the conversation |
| `⇧I` | Reading, or in the list | Goes into the panel |
| `J` `K` | In the panel | Down and up its conversations and files |
| `Enter` | In the panel | Opens the conversation, or the one the file came with, among all mail with them |
| `Space` | On a file | Quick Look, as in the reader |
| `C` | In the panel | Writes to them |
| `/` | In the panel | Searches all mail with them |
| `.` | Reading, in the list, or in the panel | What can be done with them |
| `Esc` or `⇧I` | In the panel | Back to the conversation |

In the panel the row the keys are on is marked as the list's is, with the accent bar. A conversation opened from the panel opens as one found by searching `with:` them, so `U` goes back to all mail with them. ⌘K also has *Write to Anna Weber* and *All mail with Anna Weber* while a conversation is open, panel or not.

## What can be done with someone

A click on their picture or name in the panel, the *…* at its top right, `.`, or a right-click on someone's picture or name in a message opens a menu of what can be done with them, the sidebar's right-click menu: *Write to*, *All mail with*, *Files with* (`with:` and `has:attachment`), *Copy* the address, *Always show images from them* while they aren't trusted, *Save to contacts* while they aren't a saved contact, and *Block* (or *Unblock*). ⌘K lists the same under People.

Blocking (`server/mail/block.ts`) saves a filter in every account, `from` them, to Trash, where the account keeps its filters as Filters does, so the host runs it with Dispatch closed where it can. The filters made are kept by address in `settings.blocked`, which Unblock deletes, and which Settings → Calendar and People lists to unblock. Their mail in the inboxes goes to Trash at once; `Z` unblocks and brings it back. An account whose host won't take the filter says so, and the rest are blocked. Blocking and unblocking show at once, in every window, and the filters are made and deleted behind, in every account at once (`server/contacts/writing.ts`, see [COPY-FIRST.md](COPY-FIRST.md)); a filter that won't go shows them blocked again, with an alert.

### Save to contacts

People lists everyone you've written to, but someone you've mailed and never saved would stay only in Dispatch. *Save to contacts* puts them in the address book your phone uses too, without Dispatch becoming a contacts editor. `server/contacts/save-contact.ts` does it, through `POST /api/contacts/save`; `saveToContacts` in `ui/src/app/usePeople.tsx` asks for it.

- **Who.** It shows for someone known not to be saved: `saved` in `/api/person` and `/api/people`, from `savedContacts` in `pictures.ts`, which counts every Google account's contacts and every Outlook's. Not for mail from a list or a machine, and not without a Google or Microsoft account. The server checks again, and adds no one saved in any account.
- **Where.** With several Google or Microsoft accounts or CardDAV address books, the palette asks which, as other commands for one account do. A CardDAV book takes them in its first address book that may be written to; IMAP accounts have no contacts of their own but the CardDAV book that signs in with them.
- **What.** A new contact with their name (as the panel shows it), their address and, where Dispatch knows it, their organisation: Google's People API `people:createContact`, or Graph's `POST /me/contacts` with the name split into given name and surname as Outlook shows them. It never changes or deletes a contact. They show as saved at once, in every window, while the account takes them behind (`writing.ts`, see [COPY-FIRST.md](COPY-FIRST.md)); afterwards the account's contacts as `pictures.ts` read them are forgotten, so People and the panel read them again. One the account refuses is no longer saved, and a notice says why.
- **The permission.** An optional one per account, `save-contacts` in `oauth.ts`'s `PERMISSIONS`, which the account's settings list and ask for, as Outlook's contacts are: Google's `https://www.googleapis.com/auth/contacts`, which reads them too and counts as `contacts.readonly` for that account, and Microsoft's `Contacts.ReadWrite` with `Contacts.Read`, since Microsoft grants each scope apart. Signing in never asks for it. When an account lacks it, *Save to contacts* says so in a sheet (`SaveContact.tsx`) that signs in to Google or Microsoft again for it, then saves them.

Editing or deleting contacts, merging duplicates, or syncing both ways are not planned: they would make Dispatch a contacts app, which it isn't meant to be.

People can be turned off in Settings → Calendar and People (`settings.people`), as can the calendar; off, it leaves the sidebar, `G P` and ⌘K, and the panel beside a conversation stays.

## People

*People*, at the top of the sidebar beside Calendar, or `G P`, is a view of its own: everyone you have written to, in any account, and the contacts saved in Google accounts, in Outlook and in CardDAV address books, one line each with their picture, name, address, organisation (or domain), how many messages you've exchanged and the date of the last. The one picked shows in the panel beside the list, which stays there however narrow the window. `J`/`K` go through them, `/` filters by every word typed in the name, address and organisation, and adds after them whom the LDAP directories have for it (marked *Directory*), `Enter` searches `with:` them, `C` writes to them, and `.`, a right-click or the *…* opens the menu above.

`GET /api/people` answers for it from the copy: who each of your accounts' messages (not in Spam, Trash or Drafts) is from and to, To and Cc, counted once per account by Message-ID. Someone is a contact once you have written to them, or if a Google account has them among its saved contacts; people who only ever wrote to you are left out, as they are mostly lists, receipts and strangers. Their name is the one their own From lines give most often, else the one you wrote to them under, else the contact's. An address many people send through, as GitHub's `noreply@github.com`, whose From lines give three names or more and none on half of them, has no name of its own: the panel names whoever sent the message open, People shows the address, and the other addresses a Google contact gathered under it are left out. No-reply addresses are never shown as someone's other address.

## Where it comes from

### The copy of mail

All of it but who they are reads `mail.db`, in every account, without asking a server:

- **Their mail.** Messages whose `people` has the address. FTS5 finds them (`text MATCH 'people:"anna acme de"'`, the address split as `unicode61` splits it), and the rows are then checked for the address exactly in `from_text`, `to_text` and `cc_text`. Spam, Trash and Drafts are left out. Gmail keeps each message in Inbox and All Mail, so a message counts once per account by Message-ID.
- **The numbers.** How many came from them, how many you sent them (from your Sent, or Gmail's All Mail with you as sender), the first date, and the last of each side.
- **Recent conversations.** Their newest messages, grouped as `cache.conversation` finds conversations (the thread ID on Gmail, else the Message-IDs in `refs`), five groups, without the open one. Mail about a meeting is left out: the copy's `meeting` column says which, from each message's BODYSTRUCTURE (a calendar part or an .ics file) or Exchange's `Content-Class`, fetched with its headers (`mail.aboutMeeting`); a copy from before gets it over the next syncs, 2,000 a folder at a time. In People, the meetings show from the calendars instead: the next three and the last three.
- **Files.** The copy has a `files` column: the name, size and type of each attachment, as JSON, from the BODYSTRUCTURE of each message with attachments, which sync fetches after the plain text, 500 a folder at a time, newest first (`mail.filesIn` reads it). It was added with `ALTER TABLE`, so a copy from before doesn't sync again; its messages get their files over the next syncs. Files are listed as the reader lists them, without the images an HTML part shows inline, which the servers test checks against Dovecot. Quick Look finds the file by name in the message, so its index is the reader's.

One route, `GET /api/person?address=`, answers with all of it, kept in the UI by address. The panel shows the name and picture at once, from the message, and the rest when it comes, which from the copy is a few milliseconds; it asks again each time someone is shown.

`with:` is a new search term for "from, to or cc": Gmail would say `from:a OR to:a OR cc:a`, which Dispatch's search doesn't take. It goes to `query.ts` and the copy's search like `from:`, and to the servers as IMAP's `OR`.

### Who they are

- **Name.** The name they gave most often in their own From lines in the copy; else a contact's name; else the address.
- **Picture.** `/api/picture`, as now.
- **Other addresses, organisation, title.** Google contacts, through the scopes Dispatch has (`contacts.readonly`, `contacts.other.readonly`). `pictures.ts` already reads every contact and other contact; it would ask for `names` and `organizations` beside `emailAddresses` and `photos`, and keep, by address, each person's name, other addresses and organisation. Other contacts (people mailed but not saved) have names and addresses only; that's Google's limit, not one to work around.
- **Outlook contacts.** A Microsoft account's own contacts (`/me/contacts`, every page), with `Contacts.Read`: their names, other addresses, company, title and department, read whole and kept for hours as Google's are. Signing in doesn't ask for it, so mail's approval never waits on it; the account's settings list it and ask for it, and people may allow it themselves where the organisation lets them. They count as saved contacts in People, and stand in for who someone is after Google's contacts and before Graph's directory.
- **Microsoft.** A colleague's name, title, department, company and other addresses from Graph's directory (`/users/{address}`, or by `mail` where the sign-in name differs), with a token for `User.Read.All`. `User.ReadBasic.All` would have been narrower, but Graph leaves titles and departments out of it. Like `ProfilePhoto.Read.All`, signing in never asks for it, so mail's approval doesn't wait on it: until an admin allows it, colleagues get their domain. Tested against a stand-in for Graph only, not a real tenant.
- **Address books.** CardDAV books (`carddav.ts`), read whole and kept for six hours as Google's contacts are: their cards' names, other addresses, organisations, departments, titles and pictures, and they count as saved contacts. They come after Google's and Outlook's contacts and before Graph's directory. LDAP directories (`ldap.ts`) after that: asked by address (`mail`, `mailAlternateAddress`, or Active Directory's `proxyAddresses`), at most three at a time and each answer kept for an hour, for the name, title, department, organisation and `jpegPhoto` or `thumbnailPhoto`. They are never read whole; People's filter and the composer's suggestions search them as typed, through `/api/directory`.
- **Password accounts.** The copy only, unless an address book signs in with them, which is most of it.

### Not used

No Gravatar, Clearbit, LinkedIn or company logos, and no web search for a name: each would tell a third party who you get mail from, and the README promises pictures and who people are come "from Google and Microsoft, through your accounts, and from the address books you add, and nowhere else".

