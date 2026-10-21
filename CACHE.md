# The copy of mail on this Mac

Dispatch keeps a copy of every account's mail on the Mac, so that lists and conversations open at once, mail reads without a network, and search looks through every folder of every account. The mail servers stay the source of truth: whatever the user does goes to IMAP first, and the copy follows what the servers say.

`server/cache.js` is the store, `server/sync.js` fills it, and `server/mail.js` changes it as it changes the servers.

## Storage

One SQLite database, `~/Library/Application Support/Dispatch/cache/mail.db`, opened with `node:sqlite`, which Electron's Node has built in, with FTS5, so there is no native module to build for each Electron. WAL mode, the file the user's alone (0600), and the `cache` folder kept out of Time Machine, since everything in it comes back from the servers.

- `folders`: per account and folder, the UIDVALIDITY and HIGHESTMODSEQ last synced, and whether all its headers are here.
- `lists`: each account's folders as last listed, for when its server cannot be reached.
- `messages`: per account, folder and UID, what the list shows of a message (as `Summary`), its Cc and Bcc, whether it has attachments and their names, and its plain text where it is recent.
- `refs`: the Message-IDs each message answers, from References and In-Reply-To, which conversations are found by.
- `summaries`: what AI said a conversation is about, per account, by a hash of its messages' Message-IDs, so it is shown again at once until another message comes (see [AI.md](AI.md)).
- `text`: an FTS5 index of subject, people and plain text (`unicode61`, accents folded), kept in step with `messages` by triggers.

The schema has a version (`PRAGMA user_version`). A copy of an older version that `MIGRATIONS` can bring up to date is changed in place (version 1 lacked the attachments' names, version 2 Gmail's labels, version 3 the summaries); any other is dropped and synced again, since all of it can be fetched again.

## What is kept

- **Headers, flags and snippets** of every message in every folder Dispatch shows. On Gmail that is Inbox, All Mail, Sent, Drafts, Spam, Trash and Snoozed, since its labels are all in All Mail; elsewhere every folder but Starred, which is a view of the others. A folder opened that is not among them, such as a Gmail label, is kept from then on.
- **Plain text** of the messages of the last 12 months, at most 64 KB each, fetched as the snippet is: the first part of the body, parsed, not the whole source. Search reads it, and it is what offline reading will show. Twelve months is Outlook's default for mail kept offline; Apple Mail and Thunderbird keep all of it. It is one constant (`RECENT` in sync.js).
- **The names, sizes and types of attachments**, from the BODYSTRUCTURE of each message with any, for the person panel's files ([PERSON.md](PERSON.md)).
- **Not** HTML, attachments or sources: opening a message still fetches it from the server.

## Syncing

Each account has a connection of its own for syncing, beside the one requests use and the one idling in the inbox, so a long first sync does not hold up opening mail. Folders sync one at a time per account, in a queue; a folder already waiting in it is not queued twice.

A folder syncs when Dispatch starts or an account is added (the inbox first, then Sent, Done and the rest), when its list is opened, when the connection idling in the inbox hears of a change there (EXISTS, EXPUNGE, or FETCH with new flags), and every five minutes. A folder synced before is first asked for its STATUS: the same UIDVALIDITY, UIDNEXT and number of messages as the last sync saw, and with CONDSTORE the same HIGHESTMODSEQ, mean nothing changed, and it is left alone. Without CONDSTORE STATUS cannot tell of changed flags, so such a folder syncs at least hourly anyway; and the folder the sync connection has open syncs regardless, as the server may answer its STATUS from what that connection last heard. Every host has STATUS, so this works for all of them, unlike Gmail's history API. Otherwise each sync SELECTs the folder and:

1. drops the folder's copy if UIDVALIDITY changed, as its UIDs mean other messages now;
2. compares `UID SEARCH ALL` with the UIDs kept: what went is dropped, and what is new is fetched, newest first, 200 and then 1,000 at a time;
3. brings flags up to date: with **CONDSTORE** (Dovecot, Gmail, Fastmail) `FETCH 1:* (FLAGS) (CHANGEDSINCE …)` from the HIGHESTMODSEQ last synced, and nothing at all when it has not moved; without it (Outlook) the flags of the newest 2,000 messages;
4. fetches the plain text of up to 500 recent messages that have none yet, and the BODYSTRUCTURE of up to 500 with attachments whose names it hasn't, and queues the folder again for the rest.

When a sync changed anything, the server sends `{ type: 'mail', accountId }`, as for new mail, and the UI loads the top of its list again.

## Reading from the copy

- **Lists.** `GET /api/messages` answers from the copy for a folder whose headers are all there, and syncs it; the cursor is then `cache:` and how many have loaded. A folder still on its first sync is listed from the server, as before.
- **Conversations.** `POST /api/conversation` finds a conversation in the copy, in the same folders as before (the folder, and Sent and Archive, or All Mail on Gmail), by the host's thread ID or else by Message-IDs, following replies to replies.
- **Folders.** An account whose server cannot be reached lists the folders it had.
- **Phishing hints.** Whom the user has written to, the To and Cc of every account's Sent, comes from the copy, worked out again after a sync changes it; a message's hints don't warn of their names, and do of domains that look like theirs. The headers the hints read, such as Authentication-Results, come with the message when it opens, so the copy doesn't keep them.
- **People.** `GET /api/person` counts, groups and lists the mail with someone in every account from the copy alone: see [PERSON.md](PERSON.md).
- **Search.** Once an account's inbox is complete in the copy, a search there reads the query with query.js's `tokens`, as before, and makes SQL of it: words and "phrases" go to FTS5 (a bare word also matches as the start of a longer one), `from:`, `to:`, `cc:`, `bcc:` and `with:` (from, to or cc; Gmail is asked `{from: to: cc:}`) match a name or address, `subject:` the subject, and `has:attachment`, `is:`, `before:`, `after:`, `older_than:` and `newer_than:` columns, each turned around by `-`. Without `in:` it looks in every folder but Spam and Trash; `in:` names folders as before. Words older mail may have, beyond the plain text kept, are the server's to find: the answer says `deeper`, and the UI asks again with `deep`, which searches the servers as before, limited to mail older than 12 months, and adds what they find to the list.

## Actions

Flags, moves, deletes, snoozes, mutes and undo go to IMAP as before. Once the server has done it, the copy changes too, before any sync: flags at once, moved messages out of their folder and, with UIDPLUS, into the other one under their new UIDs; without UIDPLUS that folder's next sync brings them. A deleted draft leaves the copy with it. A folder renamed or moved takes the copy of its messages, and of the folders in it, to their new paths with their sync state, so nothing is fetched again; a folder deleted leaves the copy with its messages. If the server refuses, the copy stays as it was.

### Offline

A server that cannot be reached (no network, the host not answering: `reach.js` tells that from a server that refuses) marks its account offline until a connection succeeds again. Flags, moves, deletes, undo and deleted drafts then go to `outbox.js`, which changes the copy at once and keeps what to do in `outbox.json`; so does everything after them while anything waits, so that the server hears of them in the order they were done. A moved message waits in its new folder's copy under a stand-in, a negative UID of its own, or under the UID the copy has for it there already, as Gmail's All Mail has the inbox. Undoing a move that waits calls it off, and the copy goes back as it was.

Every half minute, and once a connection to the account succeeds, what waits is done in order. Each moved message's stand-in takes the UID the server gives it, found by Message-ID without UIDPLUS, in the copy and in what waits after it. What the server refuses is dropped and told of; a connection that fails again stops there. Each sync of an account first does what waits for it, or the sync would bring back the server's state from before.

ImapFlow answers a command whose connection dropped with `false`, as one the server refused; `mail.js` throws for it when the connection is gone, so that what it was to do waits rather than passing for done.

Opening a message whose server cannot be reached shows it from the copy: its plain text, or its snippet for older mail, without HTML or attachments. Mail sent offline waits with what is sent later (`schedule.js`), and goes as soon as its account answers rather than back to Drafts.

## Security

Mail never leaves the Mac: the copy is fetched from the user's servers over the connections Dispatch already has, and nothing but Dispatch reads it.

**Not encrypted by Dispatch.** The copy has to be searchable, and `node:sqlite` cannot encrypt a database. Encrypting the rows would leave every word of them in the FTS index, which looks protected and is not. Encrypting all of it would need SQLCipher, a native module built for each Electron version, which plain Node in the tests could not load. Instead the copy is protected the way the rest of the Mac's mail is (Apple Mail keeps `~/Library/Mail` the same way): FileVault encrypts the disk, the file is the user's alone, it stays out of Time Machine, and removing an account deletes its mail from the copy. Should that change, SQLCipher with a key kept in the Keychain, as passwords are, is the way.

The log says what a sync did by account ID, folder and counts, and never names a subject, a sender or a search.

## Next

- QRESYNC, where hosts have it, in place of `UID SEARCH ALL` on every sync: SELECT with the last HIGHESTMODSEQ says what changed and what went (VANISHED).
- Flags of older messages on hosts without CONDSTORE, caught up once a day.
- The HTML of recent mail, so it reads offline as it shows online.
- Snoozing, muting and folder changes while offline.
- Unread counts and recipient suggestions from the copy.
- Asking questions about the inbox, from the plain text and index kept here.
