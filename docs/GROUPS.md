# Groups, lists and shared mailboxes

A design for writing to many people at once, for mail that reaches you through a group, and for mailboxes a team reads
together. What is built is in *Today*; the rest is designed, not built.

## Today

- **Mailing lists** are read from their headers ([server/mail/lists.ts](../server/mail/lists.ts)): "via" the list after the sender,
  ⇧L replying to its List-Post, muting a list by its List-Id, ⌘U unsubscribing.
- **Send-as addresses** ([server/mail/identities.ts](../server/mail/identities.ts)): Gmail's "Send mail as", and addresses typed in
  by hand for any account, a Microsoft shared mailbox among them. A reply goes from the address the mail came to
  (`identityFor` in `ui/src/compose/drafts.ts`).
- **Contacts** come from Google, Outlook, CardDAV and LDAP; the recipients field suggests people one address at a time.
- **Contact groups** from Google (labels) and CardDAV books ([server/contacts/groups.ts](../server/contacts/groups.ts), `/api/groups`): suggested
  in the recipients field, putting in every member, and listed in People's **Groups**, where ↵ on one writes to all of it.
  Written too: ⌘K *New group*, *Add Name to group…* and *Remove Name from Group* (`groups.ts` `newGroup`, `changeGroup`;
  Google labels in `save-contact.ts`, CardDAV group cards in `addressbooks.ts` and `carddav.ts`, Apple's kind, as iCloud
  writes them). A group of no one yet is listed, to put people in. A group made, and who is put in or taken out, show at
  once, in every window, and the account or book does it behind (`writing.ts`, see [COPY-FIRST.md](COPY-FIRST.md)); a new
  group has a stand-in ID (`waiting:…`) until then. More than ten of one in To and Cc say so in the composer, with *Move to Bcc* (also in ⌘K): `Composer.tsx`
  (`exposed`, `moveToBcc`).
- **Group addresses** ([server/contacts/groups.ts](../server/contacts/groups.ts), `/api/group-addresses`, `/api/group-members`): Microsoft's
  groups and distribution lists from Graph's `/me/people` (the *groups* permission, `People.Read`) and directories'
  groups with an address; suggested in To as themselves, *to Team* in the list (the reader names whom it went to already), ⇧L answering the group,
  Reply all leaving out members a directory names, and `from:`/`to:`/`cc:`/`bcc:`/`with:` taking a contact group's name.
  The person panel of a group address says what it is, how many are in it, and where a directory says, whether you are
  and who (`personOf`'s `group`), Microsoft's once an admin allows the `group-members` permission (`GroupMember.Read.All`
  to find the group by its address and list its members, `User.ReadBasic.All` for their addresses; `groupMembers`), which
  the panel offers to ask for. Learnt from mail alone too (`learntGroups`): an address mail from two people or more came
  to the user through, in To or Cc where none of their addresses is, as a Google Group's does; learnt again as the copy
  of mail changes.
- **Microsoft shared mailboxes** ([server/mail/sharedMailboxes.ts](../server/mail/sharedMailboxes.ts)): added by address in a Microsoft account's
  settings, as accounts of their own (`via` the account), as *Shared mailboxes* below says, *by Name* after a message's
  sender where its `Sender:` differs (`sources.ts`, the reader's `byWhom`), and the retry on behalf of the mailbox where
  Send As is refused (`send.ts` `deliver`, `sendsOnBehalf`), and *Snooze for me* (`schedule.ts`'s `snooze-here` jobs,
  also for folders another user shares).

## Three things, by who keeps the members

| | Who keeps the members | What goes out | Examples |
| --- | --- | --- | --- |
| **Contact group** | you, in your contacts | one address per member, put in by Dispatch | a Google contact label, a group in iCloud's or another CardDAV address book |
| **Group address** | the mail server | one address, which the server sends on | an Exchange distribution list, a Microsoft 365 group, a Google Group, a mailing list, an alias |
| **Shared mailbox** | the organisation | mail from the mailbox's address | a team's `info@` that several people read and answer |

Each wants something different of Dispatch: a contact group is a way of typing many addresses, a group address is one
recipient worth knowing more about, and a shared mailbox is a mailbox.

## Writing to a group

**Suggestions.** The recipients field suggests groups beside people, each marked: *Board · 6 people* for a contact
group, *Team · group* for a group address (with its member count where Dispatch can read it).

- Picking a **contact group** puts in its members, each a name and address, as if typed one by one. The draft then
  says exactly who it goes to, anyone can be taken out, and a draft kept in Drafts reads the same in any other app.
  Members without an address are left out.
- Picking a **group address** puts in the one address.

**Many addresses in To or Cc.** When a contact group puts more than ten people in To or Cc, the composer's concern line
says *11 people from Newsletter will see each other's addresses*, with *Move to Bcc* (also in ⌘K). It shows once per
draft and goes once taken up or dismissed. Group addresses never raise it: their members' addresses stay on the server.

**Where group addresses come from.** Mail you have exchanged with them, as today; LDAP groups with a `mail` attribute
(`groupOfNames`, Active Directory's `group`); and for Microsoft accounts, the groups and distribution lists Graph's
`/me/people` returns (`personType.class: Group`; Microsoft's example shows the subclass `UnifiedGroup`, and lists no
others), with `People.Read`, which people may allow themselves: a new permission, *Suggest your organisation's groups*.
Microsoft keeps that API in maintenance mode and points to `POST /search/query` with `entityTypes: ["person"]`, which
should be tried first. Google has no list of a Workspace's groups without its Admin SDK, so
Google Groups come only from mail.

## Mail that came through a group

- **In the list**, mail that came to a group address rather than to you says *to Team* after the sender, as *via* does
  for lists. A group address is known when the message has a List-Id, or when its To or Cc holds none of your addresses
  but one that suggestions mark as a group.
- **⇧L** replies to the group address as it does to a list's List-Post. Reply all keeps the group address and leaves
  out its members Dispatch knows are in it, so no one gets it twice.
- **Replying from the group**: where you can send as the group (Gmail's send-as for a Google Group, an address typed
  in), `identityFor` already picks it.
- **Search, splits and filters**: `from:` and `to:` take a contact group's name in place of an address
  (`from:Board` matches mail from any member), and a group address as any other address. Mute takes a group address as it takes a
  List-Id.

## Groups in People

- People's head gets a third choice beside *All* and *Saved*: **Groups**, the contact groups of every account and
  address book, and the group addresses you have mail with.
- A **contact group** lists its members; ↵ writes to all of them. Where its source can be written (Google with *Save
  people to your contacts*, CardDAV), members can be added and removed there, and ⌘K offers *New group*, saved where
  Save to contacts saves, and on a person *Add Name to group…* (`named`, both).
- The **person panel of a group address** says what it is (distribution list, Microsoft 365 group, Google Group,
  mailing list), whether you are in it, its members and owners where they can be read, and your conversations with it,
  which `personOf` finds already. Reading a Microsoft group's members needs `GroupMember.ReadBasic.All` at least, which only
  an admin may allow, and groups whose members are hidden `Member.Read.Hidden` too, so it is a permission marked `admin`, as colleagues' pictures are.

Sources of contact groups:

- **Google**: contact labels, `contactGroups` in the People API (those of `groupType: USER_CONTACT_GROUP`), readable with
  the `contacts.readonly` scope accounts already have, their members from each contact's `memberships`, since listing the
  groups gives none; written with `contacts`.
- **CardDAV**: vCard 4's `KIND:group` with `MEMBER`, and Apple's `X-ADDRESSBOOKSERVER-KIND:group` with
  `X-ADDRESSBOOKSERVER-MEMBER`, as iCloud keeps them.
- **LDAP**: `groupOfNames` and `group` entries, by their `member` DNs.
- **Outlook contact lists** have no API in Graph's v1.0. Its beta has `GET /me/distributionLists`, with the
  `Contacts.Read` accounts may already allow, but Microsoft doesn't support beta APIs in apps people rely on: worth
  taking once it reaches v1.0.
- **Apple Contacts** groups on the Mac aren't read today; a helper like `native/reminders/main.swift` could, later.

## Shared mailboxes

### Microsoft

This is the case that matters most: at work and at universities, a team's address is a shared mailbox in Exchange.

- **Adding one.** A Microsoft account's settings get *Add shared mailbox*: its address, typed. No API lists the shared
  mailboxes a user may open (Outlook learns them from Exchange's Autodiscover over EWS, which Dispatch doesn't speak),
  and Dispatch doesn't guess.
- **It becomes an account** of its own in the sidebar and in All accounts, marked as shared and naming the account it
  goes through. It has no sign-in of its own: IMAP logs in with XOAUTH2 with the shared address as the user and the
  member's token, as Microsoft documents for shared mailboxes, and sending goes through Graph's
  `users/{address}/sendMail` (MIME, as Dispatch sends now), which keeps the copy in the shared mailbox's Sent Items. That
  needs `Mail.Send.Shared`, and Graph's folder list `Mail.Read.Shared` (with which Dispatch hides the calendars and
  contacts Outlook's IMAP lists as folders), both of which people may allow themselves: the *shared* permission, so
  adding the first shared mailbox signs in again for it. Exchange wants Full Access to the mailbox besides Send As or
  Send on Behalf.
- **Everything an account has works**: folders, search, Dispatch's filters, splits, signatures, send later, the person
  panel. Its auto-reply, Outlook's rules and its To Do tasks are not offered, and its settings, the auto-reply sheet and
  Tasks say so, pointing to Outlook on the web: Graph reaches another mailbox's settings and tasks only with permissions
  an admin grants an app (`MailboxSettings.*` and `Tasks.*` have no `.Shared`). Its calendar comes with
  `Calendars.ReadWrite.Shared`, which people may allow themselves (the *shared-calendars* permission, asked for when
  Calendars first shows it; `mscal.ts` asks Graph for `users/<address>/…`). **Built**.
- **Notifications are off at first** for it, with the account's own switch in Settings → Notifications, and while they
  are off its mail leaves the Dock's count alone: a team inbox pings for everything everyone handles.
- **What others see.** Read, Done, moves and deletes are the mailbox's, so colleagues see them. Snoozing moves mail out
  of the shared Inbox for everyone; Dispatch offers *Snooze for me*, which leaves it there and brings it back to the
  top of the list on this Mac only.
- **Who answered.** Mail sent on behalf of the mailbox carries a `Sender:`; the conversation shows *by Name* after the
  mailbox's name where it differs, so a team sees who replied. Send As leaves no trace, and Dispatch can't add one.
- **What a member may do** can't be read: no API a member may use lists Send As or Send on Behalf rights, and Outlook's
  IMAP has no ACL. Full Access shows by the mailbox opening. A send Exchange refuses (`ErrorSendAsDenied`) is remembered
  on the account (`sendRefused`), and the composer asks before the next message from it; one that goes forgets it, so
  rights granted later need nothing done.
- **Errors in words.** Graph refuses with `ErrorSendAsDenied` (403) where Exchange won't let you send. Without Full
  Access the login fails: *Your organisation hasn't given you access to info@…*.
  Without Send As, sending tries again on behalf of the mailbox (From the mailbox, Sender you), and says so once; with
  neither, *Your organisation hasn't let you send from info@…*.
- **Removing the Microsoft account** removes its shared mailboxes with it, which removing it says.

The send-as address typed in by hand stays, for sending from a shared mailbox without reading it.

### Google

Gmail's delegated accounts have no IMAP or API for the delegate, and Google Groups' collaborative inboxes none either,
so neither can be opened in Dispatch. A Google Group's mail reaches its members' own inboxes (and *to Team*, above, shows
it), and replying as the group is Gmail's send-as, which Dispatch already reads.

### Other IMAP servers

Dovecot, Fastmail and others share folders through IMAP's NAMESPACE (*Other users*, *Shared*). They show under the
account below a **Shared** heading, and the rights the server gives (ACL's `MYRIGHTS`, RFC 4314) decide what is offered:
a folder you may only read has no Done, move or delete. **Built** ([server/mail/folders.ts](../server/mail/folders.ts) `sharedOf`,
`rightsIn`, `destinationFor`; `ui/src/mail/folders.ts` `mayIn`), as found against Dovecot 2.4 with a shared namespace in
`test/dovecot.conf`:

- ImapFlow's `list()` returns other users' folders (`LIST "" "*"`), the owner's inbox as `Shared/<owner>`.
- Dovecot marks no special use on them, so their roles come from their names (Sent, Archive, Trash…).
- Done, Delete and Spam take mail to the owner's folder of that role, which must be shared too, and never to the user's
  own; H is *Snooze for me*, as in a Microsoft shared mailbox, and Mute, the user's own, is refused for shared mail.
- Dovecot learns what is shared with a user as a session begins: a new share shows on Dispatch's next connection.
- ImapFlow's `exec` holds every later command until the answer is let go with `next()`, as its own commands do.

## Order to build

1. Contact groups in suggestions and People, from Google and CardDAV: daily use, no new permission. **Built**, with
   writing groups, *Add to group…* and *New group*.
2. Microsoft shared mailboxes as accounts. **Built**, with *by Name*, sending on behalf and *Snooze for me*.
3. Group addresses: their kinds, *to Team*, ⇧L, Reply all without duplicates, `from:Board`; then Microsoft's group
   suggestions and members. **Built**, Microsoft's members too, once an admin allows them.
4. The *Move to Bcc* concern. **Built**.
5. Shared IMAP namespaces. **Built**.

Each step updates the reference, the shortcut tables and the palette list, and MAP.md, as it lands.

## Not offered

Outlook contact lists (no API but a beta), Gmail delegation and collaborative inboxes (no API), changing who is in a distribution
list or Microsoft 365 group (the admin's, in Exchange), and Google Groups' members (the Admin SDK). Assigning mail in a
shared mailbox to someone would need what Outlook's categories or a Dispatch server could hold, and waits for a design
of its own.
