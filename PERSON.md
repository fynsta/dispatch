# The person panel

A design, not built yet. A panel to the right of the conversation being read says who the other person is and what you have to do with each other, as Superhuman's does: their picture, name and organisation, your last conversations and the files you've sent each other, and a way to write to them or find all your mail with them. The mockup is [`design/person-panel.html`](design/person-panel.html), on the app's own `styles.css` and fonts, with the panel's CSS as it would go into `styles.css`; its buttons at the top (or `#narrow`, `#focus`, `#many` in the address) show a narrow window, the keys in the panel, and another person in the conversation.

Everything in it comes from what Dispatch already has: the copy of mail on this Mac ([CACHE.md](CACHE.md)) and the Google contacts it already reads for pictures. Nothing new is asked of Google or Microsoft, and nothing is looked up anywhere else.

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

- **Beside the reader only.** The list has no one person to show, so it keeps its whole width. The panel sits under the toolbar, which keeps search and Compose at the window's right edge where they are now, and above the hints.
- **Shown when there's room for it.** It shows by itself while the window, beside the sidebar, leaves the conversation at least 640 px; the page narrows to make room. With the sidebar at 232 px that is a window of 1,160 px or more, about a 14-inch MacBook's full screen. Narrower, it stays hidden and `I` shows it over the conversation's right edge, as a sheet with the app's shadow, until `I` or `Esc`.
- **`I` hides it** where it would show, and that's kept in settings (`settings.person.hidden`), as `⌃⌘S` keeps the sidebar hidden. ⌘K and the View menu have *Show person panel* / *Hide person panel* too.
- **Light, like the sidebar's side.** `var(--sidebar)` behind it and a line on its left, so the conversation keeps the white page in the middle and the window reads sidebar · mail · panel.

## Whose panel

The panel shows **the person R answers**: the sender of the last message not from you, which `Reader` already works out as `replyTo`. In a conversation only you have written in, it is the first person you wrote to. "You" means any of your accounts and their send-as addresses.

Then it follows you around the conversation:

- `N` and `P` move between messages, as now, and the panel follows the message they're on: its sender, or, for a message of yours, the first person it went to.
- Clicking someone's picture or name in a message shows them.
- Above the name, the others in the conversation are a row of small pictures, the one shown ringed in the accent colour. `[` and `]` go through them, and clicking one shows them. At most six, then "+3".

Mail from a list or a machine (what Dispatch already files under Other) shows a shorter panel: the name, the domain, how much has come from it, and Unsubscribe where the conversation offers it. No files or "you wrote" lines, which say nothing for a newsletter.

## What it shows, in order

1. **Who.** Their picture, 64 px, as in the reader (initials on their hue until it loads). Their name, in the display face. Below it the address shown in this conversation; with a click it is copied. Other addresses of the same person follow it, fainter, where a Google contact lists more than one.
2. **Where they work.** The organisation and title from their Google contact, if they are one of your contacts: "Product Lead · Acme GmbH". Otherwise the domain of their address, with its initial on its hue, as the account badges are: "acme.de". Free mail (gmail.com, outlook.com, icloud.com, gmx.de, web.de, posteo.de, proton.me, …) shows no organisation. No logos: those would need a lookup elsewhere.
3. **Actions.** Two buttons under the name: *Write* (a new message to them, from the account they wrote to) and *All mail* (searches `with:anna@acme.de`). Each has its key in the tooltip. Copying the address is a click on it, above.
4. **You and them.** One line of numbers: "42 messages since March 2024", and under it "Last from them 3 Oct · from you 4 Oct". Where you've never written to them, "You haven't written to them" — useful before answering a stranger.
5. **Recent conversations.** The last five other than the one open: subject, the last message's first words, and the date; an unread one with the unread dot, and with several accounts the account's badge. *All mail with Anna* at the end runs the same search as the button.
6. **Files.** The last six attachments you've sent each other, newest first: name, size, date, and the eye for Quick Look as in the reader. *All files* searches `with:anna@acme.de has:attachment`.

Sections without anything in them are left out. While the copy of an account is still on its first sync, the numbers say "so far".

## Keys

| Key | Where | Does |
| --- | --- | --- |
| `I` | Reading | Hides or shows the panel; in a narrow window, shows it over the conversation |
| `[` `]` | Reading | The previous or next person in the conversation |
| `⇧I` | Reading | Goes into the panel |
| `J` `K` | In the panel | Down and up its conversations and files |
| `Enter` | In the panel | Opens the conversation, or the one the file came with |
| `Space` | On a file | Quick Look, as in the reader |
| `C` | In the panel | Writes to them |
| `/` | In the panel | Searches all mail with them |
| `Esc` or `⇧I` | In the panel | Back to the conversation |

None of `I`, `⇧I`, `[` and `]` does anything today. In the panel the row the keys are on is marked as the list's is, with the accent bar. A conversation opened from the panel opens in the reader as one opened from search does: `U` goes back to the list. ⌘K also has *Write to Anna Weber* and *All mail with Anna Weber* while a conversation is open, panel or not.

## Where it comes from

### The copy of mail

All of it but who they are reads `mail.db`, in every account, without asking a server:

- **Their mail.** Messages whose `people` has the address. FTS5 finds them (`text MATCH 'people:"anna acme de"'`, the address split as `unicode61` splits it), and the rows are then checked for the address exactly in `from_text`, `to_text` and `cc_text`. Spam, Trash and Drafts are left out. Gmail keeps each message in Inbox and All Mail, so a message counts once per account by Message-ID.
- **The numbers.** How many came from them, how many you sent them (from your Sent, or Gmail's All Mail with you as sender), the first date, and the last of each side.
- **Recent conversations.** Their newest messages, grouped as `cache.conversation` finds conversations (the thread ID on Gmail, else the Message-IDs in `refs`), five groups, without the open one.
- **Files.** The copy knows only *whether* a message has attachments, not their names. It gets a `files` column: the name, size and type of each attachment, as JSON, from the message's BODYSTRUCTURE, which `SUMMARY` fetches alongside what it fetches already and which costs a few hundred bytes a message. Added with `ALTER TABLE`, so the copy doesn't sync again: older messages with `attachment = 1` and no `files` get theirs when a panel first asks, the person's newest twenty at a time, by UID, in each folder. The files must be listed in the order `filesOf` lists them, so the eye and the download take the same `index` as in the reader; the servers test checks that against Dovecot.

One route, `GET /api/person?address=`, answers with all of it, kept in the UI by address as `bodies` keeps messages. The panel shows the name and picture at once, from the message, and the rest when it comes, which from the copy is a few milliseconds.

`with:` is a new search term for "from, to or cc": Gmail would say `from:a OR to:a OR cc:a`, which Dispatch's search doesn't take. It goes to `query.js` and the copy's search like `from:`, and to the servers as IMAP's `OR`.

### Who they are

- **Name.** The name they gave most often in their own From lines in the copy; else a contact's name; else the address.
- **Picture.** `/api/picture`, as now.
- **Other addresses, organisation, title.** Google contacts, through the scopes Dispatch has (`contacts.readonly`, `contacts.other.readonly`). `pictures.js` already reads every contact and other contact; it would ask for `names` and `organizations` beside `emailAddresses` and `photos`, and keep, by address, each person's name, other addresses and organisation. Other contacts (people mailed but not saved) have names and addresses only; that's Google's limit, not one to work around.
- **Microsoft.** Nothing beyond the picture. A colleague's job title and department are in Graph's user profile, which needs `User.ReadBasic.All`: a new permission, and another approval from each organisation's admin, on top of the one mail needs. Not worth it for a title; Microsoft people get the domain.
- **Password accounts.** The copy only, which is most of it.

### Not used

No Gravatar, Clearbit, LinkedIn or company logos, and no web search for a name: each would tell a third party who you get mail from, and the README promises pictures come "from Google and Microsoft, through your accounts, and nowhere else". The panel keeps to that for everything it shows.

## Later

- **Their local time.** The Date header of their last message carries their offset from UTC ("+0200"), so the panel could say "16:40 for them". The copy keeps dates in UTC; it would keep the offset too.
- **In the list.** The panel for the selected row, in a window wide enough for list and panel; Superhuman does this. Not first, since the list's own columns need the width.
- **Recipient suggestions from the copy.** The same counts, over all mail rather than the last 500 in Sent and Inbox that `/api/contacts` reads from IMAP now; CACHE.md lists this under *Next* already.
