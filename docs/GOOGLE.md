# What Google's APIs do, as measured

Measured on 8 November 2026 against a consumer gmail.com account (mailbox in German) that had granted every scope
Dispatch asks for. Probed live unless marked *(docs)*. Before probing Google again, look here; add what you measure.

Not measured: Workspace accounts (sharing policies, Message-ID on send, event types such as workingLocation), a second
account (Bcc stripped from delivered copies, real invitations from another organizer), shared drives, secondary
calendars (the scopes can't create one), sync tokens over a week old, rate-limit bodies other than Calendar's.

## Gmail API

- Multipart raw upload to `upload/gmail/v1/users/me/messages/send` answers `{id, threadId, labelIds}`. The copy gets
  `SENT`; sent to its own address it is `UNREAD, SENT, INBOX`. The Sent copy keeps its Bcc line.
- **Gmail replaces the Message-ID** with its own (`<…@mail.gmail.com>`), whatever Dispatch set; the send answer doesn't
  carry it, so it is read back with `messages/{id}?format=metadata&metadataHeaders=Message-ID`. Copies of one message
  sent separately (encrypted with Bcc) each get their own.
- A reply joins a thread only with `threadId`: In-Reply-To and References alone start a new one. With `threadId`, a
  changed subject or a reply without References joins too. A `threadId` that doesn't exist fails the send (400).
- `rfc822msgid:` search finds a message about 100 ms after sending, with or without `<>`; trashed mail only with
  `includeSpamTrash=true`.
- Scope errors: 403 with `ACCESS_TOKEN_SCOPE_INSUFFICIENT` in `error.details[].reason` and `insufficientPermissions`
  in `error.errors[].reason`. Settings writes (vacation, send-as) need `gmail.settings.basic`; reading them and label
  calls don't.
- DELETE of a missing filter or label: 404. A malformed ID: 400.
- Filters can't be changed (PATCH and PUT: 404). Creating one identical to an existing filter: 400 `Filter already
  exists`. With `TRASH` added, Gmail drops `removeLabelIds: INBOX`. An empty filter list is 204 with no body.
- Vacation: given HTML, Gmail drops `responseBodyPlainText`. A PUT without `startTime`/`endTime` clears them. End before
  start: 400. `restrictToDomain: true` on gmail.com is accepted and silently dropped.
- Send-as: the primary entry has no `verificationStatus` and `displayName: ""`. PATCH answers with the signature
  cleaned (`<script>` removed, `target="_blank"` added). Addresses match case-insensitively; an unknown one is 404.
- Label colours: all of Dispatch's palette is accepted. Clearing takes `{color: null}`; two null fields are 400. System
  labels can't be coloured (400). A duplicate name in any case is 409; `Inbox` is 400. `A/B` can be made without `A`;
  renaming a parent through the API doesn't rename its children.
- `threads/{id}?format=metadata` gives the header as `Message-Id`.
- Settings report `imap.enabled: false` while IMAP works.

## Gmail over IMAP

- Capabilities: CONDSTORE, UIDPLUS, MOVE, IDLE, SPECIAL-USE, X-GM-EXT-1, UTF8=ACCEPT. No QRESYNC, no OBJECTID.
  PERMANENTFLAGS has `\*`: keywords such as `$Forwarded` are kept and shared across a message's folders.
- Folder names follow the account's language (`[Gmail]/Alle Nachrichten`, `Papierkorb`, `Entwürfe`). `[Gmail]` is
  listed selectable (`\HasChildren` only). Important is `\Important`, without a special use. A nested label's missing
  parent is listed `\NonExistent \Noselect`. Non-ASCII names come back as UTF-8.
- Archive is a MOVE to All Mail, which removes `\Inbox` and keeps other labels. Moving out of a label or Starred
  removes only that label or the star. Adding `\Inbox` in All Mail undoes an archive. Trash keeps labels and star;
  restoring brings them back. A copy's X-GM-LABELS leave out its own folder (`\Inbox` too, in INBOX).
- STORE on a UID the connection hasn't seen: OK, does nothing. X-GM-MSGID search finds new mail at once.
- **HIGHESTMODSEQ is account-wide**: one flag change raises every folder's, empty ones included. A label change raises
  MODSEQ and shows in `FETCH CHANGEDSINCE`. Renaming a label keeps its UIDVALIDITY.
- Expunging in Trash or Spam deletes for good. **UID EXPUNGE in Drafts removes the draft everywhere** (on an account
  set to archive on expunge). An unsent draft sits in All Mail with `\Draft`.
- Label names: at most 225 characters and 255 bytes of UTF-8, parents counted (127 "ä" pass, 128 fail with "System
  Error"). `[Gmail]/Foo` can be made. A label called Snoozed can be made on a German account; `in:snoozed` finds
  nothing.
- X-GM-RAW takes non-ASCII words, `{from: to: cc:}` and `category:`. `label:` wants the name lowercased with `-` for
  spaces and `/`; the quoted name finds nothing. A reply with a new subject starts a new thread.
- The 11th connection was refused with an `[ALERT]` failed sign-in (ImapFlow: `authenticationFailed`), but a phone
  held others: this doesn't show the limit.
- BODYSTRUCTURE, partial fetches and RFC 2231 file names work. Mail sent through the API lands once (one X-GM-MSGID
  in Sent, INBOX, All Mail); an idling connection saw EXISTS about 30 s later.

## Calendar API

- calendarList gives accessRole and `#rrggbb` colours. The granted scopes can't create a calendar (403).
- A made-up sync token is 410; so is one taken while the calendar was empty, after the first write. Full sync leaves out
  deleted events but keeps cancelled occurrences of a series. Incremental sync gives deletions as `{id, status:
  cancelled}` only: no summary, start or iCalUID; a cancelled occurrence has `originalStartTime` only. Sync token comes
  on the last page only; middle pages can be empty with a `nextPageToken`. `maxResults` above the limit is clamped.
- **Moving a series' start cancels all its exceptions**: they come back as bare `{id, status: cancelled}` with no
  `recurringEventId` or `originalStartTime`, and a deleted occurrence returns.
- Instance IDs are `id_YYYYMMDDTHHMMSSZ` and `id_YYYYMMDD`. A repeating event without a time zone: 400. Switching between
  timed and all-day needs the other field set to null. Google accepts an all-day event ending on its start.
- If-Match is honoured: a stale ETag is 412, the current one 200. A second DELETE is 410.
- Meet via `createRequest: hangoutsMeet` succeeds at once, with `hangoutLink` in the answer. At most 5 reminder
  overrides (6: 400); 40321 minutes is accepted. Empty overrides read back as `{useDefault: false}` with no
  `overrides`. Attachments take any URL, not only Drive.
- freeBusy: calendars it can't see give `errors: [{reason: notFound}]`; 51 items accepted; 100 days is 400. **Keys come
  back lowercased.** A plus-address attendee isn't `self`. Birthday events are `eventType: birthday`.
- About 14 writes in a burst gave 403 `rateLimitExceeded`.
- *(docs)* Gmail-made events allow colorId, visibility, transparency, status and attendees besides reminders.

## People API

- The letter picture is flagged `default: true`; an uploaded one isn't. Picture URLs need no token; `=s100` → `=s400`
  works. Other contacts read with the profile source include the real picture before the default one; `organizations`
  in their readMask is 400.
- `requestSyncToken` with pageSize 1000 gives `nextSyncToken`, for contacts and other contacts; a sync with no changes
  gives a new one. Deletions come as `metadata.deleted: true`; made and deleted between syncs, left out. Writes showed
  at once. An altered token is 400 `INVALID_ARGUMENT` with no reason; *(docs)* an expired one gives `EXPIRED_SYNC_TOKEN`.
- Types come back lowercase (`Home` → `home`), custom ones as given (`Uni`); `workMobile` as is, `main` as other.
  Unstructured names are accepted. A stale etag on update is 400 `FAILED_PRECONDITION`.
- Birthdays without a year are `{month, day}`; 29 February is kept. Some are only `{text: "3 March"}`.
- Labels: renaming needs the etag (400 "Fingerprint is missing"); deleting keeps the contacts; 1000 per page at most.
  Deleting a missing contact is 404. `photoBytes` takes base64.

## Tasks API

- Due keeps the day only: `15:30Z` → `T00:00:00.000Z`, and `23:30-05:00` becomes the next day.
- `completed: null` clears completion. Cleared completed tasks need `showHidden`; deleted ones show with `showDeleted`
  and `updatedMin`. Deleting a task deletes its steps. Completing a task completes its steps; undoing it doesn't.
- **Moving a task doesn't change its `updated`.** The list's `updated` and `etag` (from `users/@me/lists`) change on
  add, move, nesting, complete and delete, not on title, notes or due edits.
- Steps can be nested deeper through the API. Notes over 8192 characters and titles over 1024 are 400.

## Drive API

- Resumable upload with `fields=id,webViewLink` gives both in the final answer. Anyone-with-link sharing works on a
  personal account; sharing with `gmail.com` as a domain is 400. With `drive.metadata.readonly`, a folder search also
  finds folders Dispatch didn't make.
- A file shared by link only still gives its name; a missing one is 404 `notFound`. Someone else's file the user can't
  share has no `permissions`, only `canShare: false`; *(docs)* shared-drive files never have `permissions`.
