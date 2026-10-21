# Dispatch

A keyboard-first Mac mail client in the style of Superhuman, for Gmail, Microsoft 365 and any IMAP host: one inbox across accounts, with a toolbar of actions as in Gmail, a command palette (⌘K) for every action and folder, and Superhuman's shortcuts (`?` lists them). Mail stays on your servers, with a copy on this Mac that lists, conversations and search read first, so they open at once.

- **Accounts and folders.** The sidebar lists all inboxes together, then each account with its folders, your own nested as they are on the server. `⌃⌘S` hides it. `Tab` and `⇧Tab` go from the inbox of all accounts to each account's and back.
- **Settings.** `⌘,`, or Settings… in the Dispatch menu, opens Settings, with its sections down the side, `↑` and `↓` going through them. General makes Dispatch the default mail app, sets how long Undo has for a send (5 to 30 seconds), and turns the split into Important and Other on or off. Appearance picks a light or dark theme or the system's, whether HTML mail turns dark with it, the size of text, also in mail, and comfortable or compact rows in the list. Then come Accounts, Signatures and snippets, Send-as addresses and Feeds. A change is kept as it is made, or as you leave its section.
- **Account settings.** Each account has a name in Dispatch and a color, which tag its mail in All inboxes, besides the name recipients see and its signature. They're set in Settings → Accounts, which the gear beside the account in the sidebar, or ⌘K → Account settings, which asks which account next, opens on it.
- **Important and Other.** Mail from people is Important; mail from lists, newsletters and machines (noreply addresses, automatic messages) is Other, unless someone writes back in it. The inbox shows both; search for `is:important` or `is:other`, alone or with other terms, to see one (⌘K → Important mail, Other mail). ⌘K counts a sender's mail as the other for good. Only Important mail notifies. Settings → General turns the split off, and then all mail is Important.
- **Conversations.** Replies group into one row and read as one thread, with your answers from Sent (or Gmail's All Mail) in between; read messages fold to a line. `N` and `P` go from message to message, `Space` pages, `O` opens or folds them all, and ⌘K → Show original shows a message as it came.
- **Reading.** What you are likely to open next loads ahead, so it shows at once: the conversation selected or under the pointer, those beside it and the top of the list. Loading it ahead doesn't mark it read; opening it does. In dark mode, HTML mail turns dark with its colors' hues kept; the sun at its top right shows it as it was sent. Set in Settings → Appearance, mail shows as sent to begin with, and the moon turns it dark.
- **Toolbar.** Above the list, a box picks all and the buttons act on what is picked, or else on the selected conversation; reading, they act on the conversation, with Reply, "2 of 30" and the way up and down the list beside them. Each button's tooltip names its key.
- **Triage in bulk.** `X` picks conversations, `⇧J`/`⇧K` extend the pick, `⌘A` picks all; `E`, `#`, `S`, `⇧U`, `V` (move to folder) and `!` (spam, or not spam in Spam) act on all of them.
- **Get me to zero.** ⌘K → Get me to zero marks done everything in the inbox from before a day, a week or a month, or all of it, with how much each would take. `Z` brings it all back.
- **Mute.** `⇧M` marks a conversation done, and whatever comes in for it later goes straight to Done, read, also what came while Dispatch was closed. Moving it back to the inbox unmutes it.
- **Undo.** `Z` takes back the last Done, Delete, move, star or read change, and a send for five seconds after it, or as long as Settings → General says.
- **Formatting.** Messages are written in Markdown, with shortcuts that write it for you: `⌘B` bold, `⌘I` italic, `⌘K` a link, `⌘⇧8` and `⌘⇧7` lists, `⌘⇧9` a quote. A formatted message goes out as HTML beside plain text; one without formatting, as plain text alone. An image pasted or dropped into the text goes in where the caret is. A reply or forward of formatted mail quotes it with its formatting.
- **Forgotten attachments.** If what you wrote says something is attached ("see attached", "anbei", "im Anhang" and the like) but nothing is, sending asks first, above the Send button: `↵` sends anyway, Add attachment opens the file picker, `Esc` goes back to writing. The quoted message and your signature don't count, and neither do images in the text. A message without a subject is asked about the same way.
- **Drafts.** What you write is saved to the account's Drafts folder as you go; opening a draft carries on with it.
- **Recipients.** To, Cc and Bcc suggest the people you write to and hear from.
- **New mail.** Each inbox is watched with IMAP IDLE, so mail shows up as it arrives, with a notification while Dispatch is in the background. The notification's Done marks the message done; its Reply sends what you type there as a reply, quoting the message, after the same seconds in which `Z` in the window takes it back.
- **Mail links.** Dispatch opens `mailto:` links in the composer, with To, Cc, Bcc, Subject and the body filled in, also when the link starts it. ⌘K → Make Dispatch the default mail app makes it the app macOS opens them in.
- **Shortcuts.** `dispatch:` links open the composer, a search or a folder, so Shortcuts' Open URLs, Raycast, Alfred or `open` in a script can start them. A link only ever opens something; what to send stays yours to send. `account` and `from` take an address, or an account's name in Dispatch; `folder` takes a folder's name, path or role, such as `sent` or `done`. Without `folder`, `open` shows the account's inbox, or all of them.
  - `dispatch://compose?to=anna@example.com&cc=…&bcc=…&subject=Lunch%3F&body=…&from=me@work.com`
  - `dispatch://search?q=from%3Aanna+has%3Aattachment&account=me@work.com`
  - `dispatch://open?account=me@work.com&folder=Projects%2FAcme`
- **Menu bar.** Compose, Search, the command palette, the sidebar and the shortcuts are in the menu bar too, beside the standard Edit and Window menus. Their keys stay the window's: `C` typed in the composer stays a letter.
- **Quick Look.** The eye beside an attachment, or `Space` on it, shows it in Quick Look without saving it anywhere you'd have to clean up.
- **Snooze.** `H` puts a conversation away until later today, tomorrow, the weekend, next week or a time you type (“fri 3pm”, “in 2 hours”, “3.11.”). It waits in a Snoozed folder on the server and comes back to the top of the inbox, unread, at that time, or as soon as someone replies. `G` `H` shows what is snoozed and when it comes back.
- **Send later.** `⌘⇧↵` in the composer sends at a time you pick. Until then the message waits on this Mac, so it goes while Dispatch is running, or as soon as it next starts; ⌘K lists it, to edit or send another time. If it cannot be sent, it goes back to Drafts.
- **Remind me.** `⌘⇧H` in the composer picks when a message comes back if nobody has answered it by then. A reply from someone ends the reminder; otherwise the message returns from Sent to the top of the inbox, unread, with a notification. ⌘K lists what waits for a reply.
- **Search.** `/` searches every folder but Spam and Trash in every account, in the copy on this Mac, and the servers for words in mail older than a year, with Gmail's operators on every host: `from:`, `to:`, `with:` (from, to or cc), `subject:`, `has:attachment`, `is:unread`, `is:other`, `before:`/`after:`, `older_than:`, `in:sent` to look only there, and `-` to leave out. `?` lists them.
- **Invitations.** A calendar invitation shows what, when and where above the message, with Yes, Maybe and No, which answer the organizer by mail the way calendars understand.
- **Phishing hints.** Above a message that gives a reason to doubt it, a short note says what: that your mail provider could not confirm where it came from, that its sender's name claims PayPal or an address its mail does not come from, or that it comes from a domain that only looks like one you write to (“paypa1.com”), and then where replies would go. Mail from people you've written to is taken at its name, and most mail shows nothing.
- **Unsubscribe.** `⌘U` unsubscribes from the list a conversation came through the way its sender offers: with one click where they allow it, else by mail, else by opening their page. The conversation is then marked done.
- **Signatures and snippets.** Each account's signature goes below new messages, replies and forwards, and changes with the From line. A snippet goes in when you type `;` and its name, with `{first_name}` filled in from the first recipient. Both are set in Settings → Signatures and snippets (⌘K → Signatures and snippets); a signature also in its account's settings. Gmail's signatures and Dispatch's stay the same: one changed in Gmail comes to Dispatch, and one changed in Dispatch goes to Gmail. Outlook keeps its signatures where apps cannot reach them, and other hosts have none, so theirs are Dispatch's alone.
- **Auto-reply.** ⌘K → Auto-reply, then the account or all of them at once, or the account's settings, turns the reply to mail that comes while you are away on and off, with its message, the days it runs and who gets it. It is kept where your mail is, in Gmail, in Outlook or, on hosts that filter mail with Sieve (Dovecot's do: mailbox.org, Posteo, Uberspace and many more), in a Sieve script, so it answers with Dispatch closed and shows in your other mail apps. Hosts without Sieve take none from apps.
- **Filters.** ⌘K → Filters lists every account's filters, to change or delete; ⌘K → New filter adds one to an account or to all of them, with what all their hosts can do. A filter sorts new mail by who it is from or to, its subject, its words and whether it has attachments: into a folder, to Archive or Trash, read or starred. Like the auto-reply they are kept with your mail, as Gmail filters, Outlook inbox rules or in the Sieve script, and run on the server; those made elsewhere show too, to delete. A host without Sieve keeps none, so Dispatch keeps them and runs them itself: on new mail while it is open, and on what came while it was closed when it next starts. A Sieve script that was active before goes on running, included in Dispatch's.
- **Folder colors.** ⌘K → Folder color colors a folder's icon in the sidebar. A Gmail label's color is Gmail's, so it is the same there; other hosts' folders have none, so Dispatch keeps it.
- **Send-as addresses.** An account can send from more than its own address: Gmail's *Send mail as* addresses show up by themselves, and others, such as a Microsoft shared mailbox or an alias on an IMAP host, are added in Settings → Send-as addresses (⌘K → Send-as addresses), each with a signature of its own if you like. Pick one in the composer's From line; a reply goes from the address the message was sent to. Gmail and Microsoft file the sent copy in Sent themselves; for other hosts Dispatch saves it there. A Microsoft mailbox needs Send As or Send on Behalf rights to the other address, which an Exchange admin grants; the copy goes to your own Sent Items.
- **Who people are.** Beside a conversation, a panel shows the person you'd answer: their picture, name and organisation, how much mail you've exchanged and when each of you last wrote, your last conversations and the files you've sent each other, all from the copy on this Mac. `I` hides or shows it (in a narrow window, over the conversation), `[` and `]` go through the others in the conversation, and `⇧I` goes into it, where `J`/`K`, `Enter`, `C` and `/` open, write and search. [PERSON.md](PERSON.md) has the design.
- **Feeds.** The `+` beside Feeds in the sidebar, or ⌘K → Subscribe to a feed, follows an RSS, Atom or JSON feed by its address or its site's. Feeds are listed below the accounts: All feeds, Unread and Starred, then, below a line, each feed. Items are never done, only read or unread, and stay in their feed either way: `E` marks them read, and they star, delete and undo as mail does, but without notifications and out of All inboxes. Opening an item fetches the whole article from the page it links to, without the site's menus and footer, when the feed sent only part of it; and its images show without asking. Feeds are fetched every five minutes while Dispatch runs, and kept on this Mac in `feeds.db` in the app data folder, the only copy there is; read items go after a month, unless starred. Each feed shows its site's icon. Settings → Feeds, which the gear beside Feeds or ⌘K → Manage feeds opens, renames feeds, fetches one now, says why one could not be fetched, unsubscribes, and imports or exports OPML to move feeds from or to another reader. ⌘U, or ⌘K on a feed, unsubscribes from it.
- **Pictures.** People show with their picture, as in Gmail and Outlook. Google accounts know yours, your contacts' and those of the people you've mailed with; Microsoft work accounts know yours and your colleagues', once the organisation's admin allows it. A picture one account knows shows in every account's mail; everyone else keeps their initials.

Electron, with [ImapFlow](https://github.com/postalsys/imapflow), [Nodemailer](https://nodemailer.com) and [mailparser](https://github.com/nodemailer/mailparser) behind a React UI.

## Build

```bash
npm install
npm run package
```

This installs `~/Applications/Dispatch.app`, signed with your Apple Development certificate if you have one (Xcode makes one for free under *Settings → Accounts → Manage Certificates*), else ad hoc. Ad hoc, macOS asks for the login keychain password after every build, because the Keychain knows such an app only by its code hash.

## Accounts

Type your address: Dispatch signs in to Gmail and Google Workspace with Google, to Microsoft 365 and Outlook.com with Microsoft, and asks other hosts for a password, with their servers looked up in Thunderbird's provider database. Every remote connection uses TLS; plain text is allowed only to `localhost`.

Google and Microsoft sign-in need the app registered with them once. Their IDs go in `~/Library/Application Support/Dispatch/oauth.json`:

```json
{ "google": { "clientId": "…", "clientSecret": "…" }, "microsoft": { "clientId": "…" } }
```

**Google.** In the [Google Cloud console](https://console.cloud.google.com), create a project and open *Google Auth Platform*. Under *Data access*, add the scopes `https://mail.google.com/`, `https://www.googleapis.com/auth/contacts.readonly` and `https://www.googleapis.com/auth/contacts.other.readonly` (the contacts, read only, for their pictures); under *APIs & Services → Library*, enable the *Google People API*, which has them, and the *Gmail API*, through which Dispatch reads the *Send mail as* addresses and their signatures, the auto-reply, filters and labels with the mail scope, and changes labels' colors. Changing the auto-reply, filters and signatures needs `https://www.googleapis.com/auth/gmail.settings.basic` too, a restricted scope, which add under *Data access* as well; signing in asks for it with mail, and an account added before it did offers to sign in again; under *Clients*, create a *Desktop app* client and copy its ID and secret; under *Audience*, publish the app. Publishing needs a homepage and a privacy policy on a domain you own, entered under *Branding* with the domain under *Authorized domains*; `site/` has both pages, served at [dispatch.fynnstarke.com](https://dispatch.fynnstarke.com/). Unpublished, Google ends every sign-in after seven days. Published but unverified, Google shows a warning at sign-in and allows 100 accounts in total.

**Microsoft.** In the [Entra admin center](https://entra.microsoft.com), open *App registrations → New registration* and allow accounts in any organisational directory and personal Microsoft accounts. Add the redirect URI `http://localhost/oauth/callback` on the *Mobile and desktop applications* platform, and the delegated Microsoft Graph permissions `IMAP.AccessAsUser.All`, `Mail.Send`, `MailboxSettings.ReadWrite` and `Mail.ReadBasic` (the auto-reply and inbox rules, which name folders by their IDs), `offline_access`, `openid`, `email` and `profile`. Dispatch reads over IMAP and sends through Graph, so mailboxes need IMAP (on by default) but not SMTP AUTH. Signing in asks for all of these at once. Most organisations only let users approve the mail apps Microsoft lists, so their admin approves Dispatch once, settings included; an account added before Dispatch asked for its settings offers to sign in again. For pictures, add `ProfilePhoto.Read.All` as well, and for colleagues' titles and departments in the person panel `User.Read.All`. Signing in never asks for them, so the approval for mail doesn't wait on them: an admin allows them apart, or with mail, by opening `https://login.microsoftonline.com/<the organisation's domain>/v2.0/adminconsent` with `client_id`, `redirect_uri=http://localhost/oauth/callback` and `scope` naming the permissions to allow. Until then, Microsoft accounts show initials, and colleagues their domain.

## Security

Passwords and sign-in tokens are encrypted with a key macOS keeps in the Keychain. The window talks to a server on `127.0.0.1` that answers only requests carrying the token it was opened with. Mail is shown in a frame without scripts; links open in the browser. The frame loads nothing from the web, so tracking pixels learn nothing, until you show a message's images or allow them for its sender. A one-click unsubscribe is never sent to this Mac or its network. Phishing hints are worked out on this Mac, from a message's headers and the copy of what you've sent, and ask nothing of anyone else. Pictures of people, and who they are, come from Google and Microsoft, through your accounts, and nowhere else.

The copy of your mail is kept in `~/Library/Application Support/Dispatch/cache/`: the headers of every message, the names of its attachments and the text of the last year's, not HTML or the attachments themselves. It comes from your servers and goes nowhere else, and leaves with an account when you remove it. Dispatch does not encrypt it, as its text has to be searchable; FileVault encrypts it with the rest of the disk, the file is yours alone, and it stays out of Time Machine. [CACHE.md](CACHE.md) says how it is kept and synced.

## Logs

Dispatch logs what it does in the background, and what goes wrong there, to `~/Library/Application Support/Dispatch/logs/dispatch.log`, keeping the previous 5 MB in `dispatch.old.log`; started from a terminal, it prints the same lines there. The log names accounts by ID and server, never by address, and never says what mail says; it starts by listing each account's servers.

To log the conversation with the mail servers too, start Dispatch with `DISPATCH_DEBUG` naming `imap`, `smtp` or both:

```bash
DISPATCH_DEBUG=imap,smtp ~/Applications/Dispatch.app/Contents/MacOS/Dispatch
```

That names folders, addresses and search terms, but still leaves out passwords, tokens and the messages themselves.

## Development

```bash
npm run backend   # the server alone, no window: prints the URL with its token
npm run dev       # the UI with hot reload on http://localhost:5173/?token=…
```

### Tests

```bash
npm test               # the server and the UI, against stand-ins for Electron, the mail servers and the backend
npm run test:servers   # the backend against real mail servers in Docker, which it starts and removes
```

`npm run test:servers` runs Dovecot (IMAP on `localhost:31143`, any address with the password `pass`; ManageSieve on `localhost:34190` and LMTP, which delivers through the Sieve script, on `localhost:31124`) and Mailpit (SMTP on `localhost:31025`, its inbox on [localhost:31080](http://localhost:31080)). `test/servers.sh start` leaves them running to try the app against; add an account with those servers and stop them with `test/servers.sh stop`. Gmail's labels and thread IDs exist only in the stand-in, not in Dovecot.
