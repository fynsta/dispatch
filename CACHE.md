# The copy of mail on this Mac

Dispatch keeps a copy of every account's mail on the Mac, so that lists and conversations open at once, mail reads without a network, and search looks through every folder of every account. The mail servers stay the source of truth: whatever the user does goes to IMAP first, and the copy follows what the servers say.

`server/cache.js` is the store, `server/sync.js` fills it, and `server/mail.js` changes it as it changes the servers.

## Storage

One SQLite database, `~/Library/Application Support/Dispatch/cache/mail.db`, opened with `node:sqlite`, which Electron's Node has built in, with FTS5, so there is no native module to build for each Electron. WAL mode, the file the user's alone (0600), and the `cache` folder kept out of Time Machine, since everything in it comes back from the servers.

- `folders`: per account and folder, the UIDVALIDITY, HIGHESTMODSEQ and UIDNEXT last synced, whether all its headers are here, and when the flags of all its messages were last fetched.
- `lists`: each account's folders as last listed, and the character between a folder and the one it is in, for when its server cannot be reached.
- `messages`: per account, folder and UID, what the list shows of a message (as `Summary`), its Cc and Bcc, whether it has attachments and their names, its plain text where it is recent, and its HTML, gzipped, where it is newer still.
- `images`: the images the HTML of recent messages shows from the message's own parts, by Content-ID, decoded, one row each; they go with their message (a trigger), are carried with it when it moves, and leave with its account.
- `refs`: the Message-IDs each message answers, from References and In-Reply-To, which conversations are found by.
- `summaries`: what AI said a conversation is about, per account, by a hash of its messages' Message-IDs, so it is shown again at once until another message comes (see [AI.md](AI.md)).
- `text`: an FTS5 index of subject, people and plain text (`unicode61`, accents folded), kept in step with `messages` by triggers.

The schema has a version (`PRAGMA user_version`). A copy of an older version that `MIGRATIONS` can bring up to date is changed in place (version 1 lacked the attachments' names, version 2 Gmail's labels, version 3 the summaries, version 4 UIDNEXT, when flags were last all fetched, the delimiter and HTML, version 5 the senders' offsets from UTC, version 6 the pages mail points to, version 7 the images of recent mail); any other is dropped and synced again, since all of it can be fetched again.

## What is kept

- **Headers, flags and snippets** of every message in every folder Dispatch shows. On Gmail that is Inbox, All Mail, Sent, Drafts, Spam, Trash and Snoozed, since its labels are all in All Mail; elsewhere every folder but Starred, which is a view of the others. A folder opened that is not among them, such as a Gmail label, is kept from then on.
- **Plain text** of the messages of the last 12 months (to begin with, see below), at most 64 KB each, fetched as the snippet is: the first part of the body, parsed, not the whole source. Search reads it, and it is what offline reading will show. Twelve months is Outlook's default for mail kept offline; Apple Mail and Thunderbird keep all of it. How long text, HTML, images and the senders' offsets are kept is one setting, Settings → Advanced's `keepMail`: 3, 6, 12 (to begin with) or 24 months, or all of it (`keptSince` in sync.js, `KEPT_DAYS`). Made longer, the folders' next syncs fetch the older mail's text and HTML (`unchanged` sees it wanted); made shorter, `trimMail` (`cache.dropOld`) lets go of the older text, HTML and images at once, while what the list shows and the page a message points to stay.
- **HTML** of the messages of the same time as the plain text, at most 1 MB each as encoded, gzipped: the part the BODYSTRUCTURE says is the HTML (in multipart/alternative the HTML one), fetched by itself and decoded, without the images it shows from the message's other parts, which are kept next. It is what offline reading shows, as online. HTML is ten times the size of the text, but gzipped it is small enough to keep as long.
- **The images of that HTML**, the parts of the message itself that its HTML names by `cid:` (multipart/related; Content-ID in any case), fetched in the same sync round right after the HTML, for the same time: only what mailparser shows online, image/png, jpeg, gif and the like (not SVG), at most 512 KB each and 2 MB a message as encoded, and 200 MB all told, past which no more are fetched. Up to 100 messages a folder at each sync, newest first, two fetches each for the BODYSTRUCTURE and the parts, so a first sync gets its headers, text and HTML first and the images follow over the next rounds. Images the HTML loads from the web (`http`) are never fetched or kept: the reader blocks them offline as online. Offline, the copy shows them as `data:` URIs in the HTML, as mailparser does for a message just fetched. They live in `mail.db` beside the rest, so out of Time Machine with it. Constants `IMAGES` and `IMAGES_TOTAL` in sync.js, `IMAGE_MOST` and `IMAGES_MOST` in mail.js.
- **The names, sizes and types of attachments**, from the BODYSTRUCTURE of each message with any, for the person panel's files ([PERSON.md](PERSON.md)).
- **The page a message points to**, the schema.org ViewAction its HTML names on its sender's site (`actions.js`), for the list to show as Gmail does: worked out as its HTML is kept, and for HTML kept before the copy had it, 500 messages a folder at each sync, on this Mac.
- **The sender's offset from UTC**, from the Date header ("+0200"), for the time where they are in the person panel. Mail fetched since comes with it; of a copy from before, the last 12 months' messages get it over the next syncs, 2,000 a folder at a time.
- **Not** attachments or sources: opening a message still fetches it from the server.

## Syncing

Each account has a connection of its own for syncing, beside the one requests use and the one idling in the inbox, so a long first sync does not hold up opening mail. Folders sync one at a time per account, in a queue; a folder already waiting in it is not queued twice.

A folder syncs when Dispatch starts or an account is added (the inbox first, then Sent, Done and the rest), when its list is opened, when the connection idling in the inbox hears of a change there (EXISTS, EXPUNGE, or FETCH with new flags), and every five minutes. A folder synced before is first asked for its STATUS: the same UIDVALIDITY, UIDNEXT and number of messages as the last sync saw, and with CONDSTORE the same HIGHESTMODSEQ, mean nothing changed, and it is left alone. Without CONDSTORE STATUS cannot tell of changed flags, so such a folder syncs at least hourly anyway; and the folder the sync connection has open syncs regardless, as the server may answer its STATUS from what that connection last heard. Every host has STATUS, so this works for all of them, unlike Gmail's history API. Otherwise each sync SELECTs the folder and:

1. drops the folder's copy if UIDVALIDITY changed, as its UIDs mean other messages now;
2. with **QRESYNC** (Dovecot, Fastmail; the sync connection ENABLEs it), the SELECT names the UIDVALIDITY and HIGHESTMODSEQ last synced, and the server answers with what went since (VANISHED (EARLIER)) and the flags that changed (FETCH); what is new is `UID SEARCH UIDNEXT:*` from the UIDNEXT the last sync saw. Should the copy then not have as many messages as the folder, the sync goes on as without it;
3. without QRESYNC (Gmail, Outlook), it compares `UID SEARCH ALL` with the UIDs kept: what went is dropped; and brings flags up to date: with **CONDSTORE** (Gmail) `FETCH 1:* (FLAGS) (CHANGEDSINCE …)` from the HIGHESTMODSEQ last synced, and nothing at all when it has not moved; without it (Outlook) the flags of the newest 2,000 messages, and once a day those of all, so that a message read elsewhere long ago shows read here too;
4. fetches what is new, newest first, 200 and then 1,000 at a time;
5. fetches the plain text of up to 500 recent messages that have none yet, the HTML of up to 200 of the same, the BODYSTRUCTURE of up to 500 with attachments whose names it hasn't, and the Date header of up to 2,000 of the last year's kept without their sender's offset, and queues the folder again for the rest.

A server that fails or hangs up on a fetch, as Gmail does on some messages (`* BYE System Error`), fails it for every message asked for with the one it can't read. So each fetch of steps 4 and 5 that fails is halved, on a new connection, until that message is alone, and the rest comes as usual. Its headers are then asked for without the start of its text, then without the header fields; one the server fails on even then is left out until Dispatch starts again, and one whose text, HTML, attachments or Date it fails on keeps none. Each is logged with its UID (`sync: the server failed on a message`). A sync that fails closes its connection, as the server counts an open one against the account's limit (Gmail's, 15) until it times out.

When a sync changed anything, the server sends `{ type: 'mail', accountId }`, as for new mail, and the UI loads the top of its list again.

## Reading from the copy

- **Recipient suggestions.** `GET /api/contacts` weighs everyone in an account's mail once its inbox is all in the copy: three for each message you sent them, one for each they sent you, without Spam, Trash and Drafts; the contacts saved in Google and Outlook follow. An account still on its first sync suggests from the newest 500 messages of its Sent and inbox, over IMAP.
- **Lists.** `GET /api/messages` answers from the copy for a folder whose headers are all there, and syncs it; the cursor is then `cache:` and how many have loaded. A folder still on its first sync is listed from the server, as before.
- **Conversations.** `POST /api/conversation` finds a conversation in the copy, in the same folders as before (the folder, and Sent and Archive, or All Mail on Gmail), by the host's thread ID or else by Message-IDs, following replies to replies.
- **Folders.** An account whose server cannot be reached lists the folders it had.
- **Unread counts.** Once an account's inbox is complete in the copy, its unread count, in the sidebar and the Dock, is the copy's, worked out again after each sync that changed it, rather than STATUS UNSEEN; so it counts offline too, with what was read offline.
- **A split inbox.** Saved searches that split the inbox (`splits.js`) list and count from the copy: each split's query as the search's SQL, without what the splits before it find, and the inbox's own list without what any finds, a page at a time as the inbox is. The Dock leaves out what the quiet splits have. Until the inbox is all in the copy, a split is its search on the server and the inbox's own list all of the inbox.
- **Phishing hints.** Whom the user has written to, the To and Cc of every account's Sent, comes from the copy, worked out again after a sync changes it; a message's hints don't warn of their names, and do of domains that look like theirs. The headers the hints read, such as Authentication-Results, come with the message when it opens, so the copy doesn't keep them.
- **People.** `GET /api/person` counts, groups and lists the mail with someone in every account from the copy alone: see [PERSON.md](PERSON.md).
- **Search.** Once an account's inbox is complete in the copy, a search there reads the query with query.js's `tokens`, as before, and makes SQL of it: words and "phrases" go to FTS5 (a bare word also matches as the start of a longer one), `from:`, `to:`, `cc:`, `bcc:` and `with:` (from, to or cc; Gmail is asked `{from: to: cc:}`) match a name or address, `subject:` the subject, and `has:attachment`, `is:`, `before:`, `after:`, `older_than:` and `newer_than:` columns, each turned around by `-`. Without `in:` it looks in every folder but Spam and Trash; `in:` names folders as before. Words older mail may have, beyond the plain text kept, are the server's to find: the answer says `deeper`, and the UI asks again with `deep`, which searches the servers as before, limited to mail older than 12 months, and adds what they find to the list.

## Actions

Flags, moves, deletes, snoozes, mutes, folder changes and undo go to IMAP as before. Once the server has done it, the copy changes too, before any sync: flags at once, moved messages out of their folder and, with UIDPLUS, into the other one under their new UIDs; without UIDPLUS that folder's next sync brings them. A deleted draft leaves the copy with it. A folder renamed or moved takes the copy of its messages, and of the folders in it, to their new paths with their sync state, so nothing is fetched again; a folder deleted leaves the copy with its messages. If the server refuses, the copy stays as it was.

### Offline

A server that cannot be reached (no network, the host not answering: `reach.js` tells that from a server that refuses) marks its account offline until a connection succeeds again. Flags, moves, deletes, undo, deleted drafts, snoozes, mutes and folders made, renamed, moved or deleted then go to `outbox.js`, which changes the copy at once and keeps what to do in `outbox.json`; so does everything after them while anything waits, so that the server hears of them in the order they were done. A moved message waits in its new folder's copy under a stand-in, a negative UID of its own, or under the UID the copy has for it there already, as Gmail's All Mail has the inbox. Undoing a move that waits calls it off, and the copy goes back as it was.

Snoozing and muting are moves, to Snoozed and to Done, as online; what they keep besides, the snooze in `schedule.json` and the muted conversation in `muted.json`, is on this Mac already. A snooze waiting offline names its messages in Snoozed by their stand-ins, which take the server's UIDs once the move is done. A conversation that wakes offline goes back to the inbox through the outbox too, so it shows at its time. An account's first snooze makes its Snoozed folder; offline, that waits as any folder made does, with the snooze behind it.

A folder made, renamed, moved or deleted offline changes the folder list kept for the account (`lists`) and, renamed or deleted, the copy of its mail and that of the folders in it, at once, checked as online against the folders as last listed and the delimiter the server last said. Moves into a folder made offline wait behind it. Once a rename or delete is done on the server, the filters that file mail into it follow, as they do online. Called off, the list is back as it was; the mail of a folder whose delete is called off comes back with its next sync.

Every half minute, and once a connection to the account succeeds, what waits is done in order. Each moved message's stand-in takes the UID the server gives it, found by Message-ID without UIDPLUS, in the copy and in what waits after it. What the server refuses is dropped and told of; a connection that fails again stops there. So is what names messages by UID in a folder whose UIDVALIDITY on the server is no longer the one the copy had when it was done, as its UIDs name other messages now, and what waits on a folder whose making or renaming the server refused, rather than act on another folder of that name. Clear Trash waits until nothing does, so that a message on its way out of Trash does not go with it. Each sync of an account first does what waits for it, or the sync would bring back the server's state from before.

ImapFlow answers a command whose connection dropped with `false`, as one the server refused; `mail.js` throws for it when the connection is gone, so that what it was to do waits rather than passing for done.

Opening a message whose server cannot be reached shows it from the copy: its HTML, with the images of its own parts that were kept, and its plain text for the mail kept (the last 12 months' to begin with), or its snippet for older mail, without attachments. Mail sent offline waits with what is sent later (`schedule.js`), and goes as soon as its account answers rather than back to Drafts.

## Security

Mail never leaves the Mac: the copy is fetched from the user's servers over the connections Dispatch already has, and nothing but Dispatch reads it.

**Not encrypted by Dispatch.** The copy has to be searchable, and `node:sqlite` cannot encrypt a database. Encrypting the rows would leave every word of them in the FTS index, which looks protected and is not. Encrypting all of it would need SQLCipher, a native module built for each Electron version, which plain Node in the tests could not load. Instead the copy is protected the way the rest of the Mac's mail is (Apple Mail keeps `~/Library/Mail` the same way): FileVault encrypts the disk, the file is the user's alone, it stays out of Time Machine, and removing an account deletes its mail from the copy. Should that change, SQLCipher with a key kept in the Keychain, as passwords are, is the way.

The log says what a sync did by account ID, folder and counts, and never names a subject, a sender or a search.

## Next

- Asking questions about the inbox, from the plain text and index kept here.
