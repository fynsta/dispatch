// People's routes (server/routes/people.ts): contacts, pictures, the person panel, groups, blocking, address books.
import type { Summary } from './mail.js'
import type { Occurrence } from './calendar.js'
import type { App as AppOf, Elsewhere } from './routes.js'
import type { AddressLabels } from '../contacts/address-labels.ts'
import type { ContactDetails } from '../contacts/details.ts'
import type { ContactRecord } from '../contacts/duplicates.ts'

/**
 * Saved contacts that are probably one person, as /api/contacts/duplicates lists them, fullest first. `where` is the
 * address of the account or the name of the address book each is stored in.
 */
export type DuplicateGroup = { id: string; records: (ContactRecord & { where: string })[] }

export type Contact = { name: string; address: string; weight: number }
/**
 * A contact group (a Google label or a CardDAV group), as /api/groups lists them. `where` is the address of the account
 * or the name of the address book it is stored in; `members` are those with an address.
 */
export type ContactGroup = { id: string; name: string; where: string; members: { name: string; address: string }[]; place: GroupPlace }
/** Where a contact group is stored: a Google account's labels, or a CardDAV book. */
export type GroupPlace = { account: string } | { book: string }
/**
 * An address the mail server expands to many recipients, as /api/group-addresses lists them: a Microsoft 365 group, an
 * Exchange distribution list, or a company directory group. `size` is the member count, where known.
 */
export type GroupAddress = { address: string; name: string; kind: 'microsoft365' | 'distribution' | 'directory' | 'learnt'; size: number | null }
/**
 * An address book beside the accounts' contacts: a CardDAV one (its people count as saved contacts), signing in with its
 * own username or a password account's (`account`); or a company LDAP directory, searched as names are typed. Once read
 * it reports how many people it has, whether Save to contacts can add to it, or what went wrong.
 */
export type AddressBook = {
  id: string
  kind: 'carddav' | 'ldap'
  name: string
  url: string
  username: string | null
  account: string | null
  base: string | null
  added: string
  count?: number
  writable?: boolean
  error?: string
  checked?: string
}
/**
 * The contacts that come with a Google or Microsoft account, as the Address books sheet lists them: the address count,
 * what went wrong reading them, or `allowed` false when the account hasn't allowed Dispatch to read them. Null until read.
 */
export type AccountContacts = { account: string; count: number | null; error: string | null; allowed: boolean; checked: string | null }
/** A person found in an LDAP directory by /api/directory: their addresses (main first), organization and title. */
export type DirectoryPerson = { name: string; addresses: string[]; organization: string | null; department: string | null; title: string | null }
/** A file exchanged with someone, with the message it came with. */
export type PersonFile = { name: string; size: number; type: string; date: string; fromYou: boolean; message: Summary }
/** Who someone is and how they relate to you, as /api/person answers (PERSON.md). */
export type PersonInfo = {
  address: string
  name: string
  /** Their other addresses, whose mail counts as theirs too. */
  addresses: string[]
  /** A saved contact's labels of its addresses, the one shown among them (see address-labels.ts). */
  labels: AddressLabels
  /** Each of their addresses (including the one shown) with the time mail last went from or to it; newest first. */
  used: { address: string; last: string | null }[]
  /** Their newest inbox message while it waits for your answer: written to you, and you haven't written since. */
  unanswered: Summary | null
  /** Events in the shown calendars that they organize or are invited to: the next few and the last few. */
  meetings: { coming: Occurrence[]; past: Occurrence[] }
  organization: string | null
  title: string | null
  department: string | null
  /** Whether an account has them among its saved contacts. */
  saved: boolean
  /** The address of the account or name of the address book their contact is stored in, which Edit contact changes; null if none. */
  savedIn: string | null
  /** The accounts' addresses or address books' names holding copies kept in sync with that contact; Stop syncing ends it. */
  syncedWith: string[]
  /** IDs of the accounts mail with them is in, most recent first. */
  mailIn: string[]
  /** IDs of the accounts among `mailIn` offered a copy of their saved contact: those that have contacts but none for them. */
  copyTo: string[]
  /** Everything else in their saved contact (phone numbers, postal addresses, birthday, websites, note); null if unsaved. */
  details: ContactDetails | null
  /** Their address's domain, unless it is free mail. */
  domain: string | null
  /** Whether everything from them came from a mailing list or a machine. */
  bulk: boolean
  count: number
  since: string | null
  fromThem: { count: number; last: string | null }
  fromYou: { count: number; last: string | null }
  /** Newest first, each by its newest message, with what the reader needs to open it. */
  conversations: { latest: Summary; count: number; threadId: string | null; ids: string[] }[]
  files: PersonFile[]
  /** Where they seem to be, used to show their local time (see zones.ts). */
  whereabouts: Whereabouts | null
  /** True until every account's inbox is in the local copy; there may be more. */
  syncing: boolean
  /** For a group address: its kind, size, members, whether you are in it, and `allow` (the account an admin may let read its members). */
  group?: { kind: GroupAddress['kind']; size: number | null; members: { name: string; address: string }[] | null; you: boolean | null; allow?: string } | null
}
/**
 * Where someone seems to be (a time zone) and the evidence: a zone you picked, the zone of their Outlook working hours,
 * the meetings they organize, or the times their mail was sent at (which give their clock but not their location).
 */
export type Whereabouts = { zone: string; by: 'you' | 'outlook' | 'meetings' | 'mail' }
/** Someone you have mail with, or a saved Google contact, as /api/people lists them for the People view. */
export type Correspondent = {
  /** The address they last wrote from or were written to at; a saved contact's other addresses follow in `addresses`. */
  address: string
  addresses?: string[]
  name: string
  organization: string | null
  title: string | null
  /** Their address's domain, unless it is free mail. */
  domain: string | null
  /** Whether a Google account, Outlook or a CardDAV address book has them as a saved contact. */
  saved: boolean
  /** A saved contact's birthday (see details.ts). */
  birthday?: string | null
  /** Found in a company directory while filtering People, with no mail or saved contact. */
  directory?: boolean
  count: number
  fromYou: number
  fromThem: number
  /** When the last mail went either way; null for a saved contact with none. */
  last: string | null
  /** Who wrote that last mail. */
  lastFrom?: 'you' | 'them' | null
  /** Their newest message waits for your answer in the inbox; see PersonInfo's `unanswered`. */
  unanswered?: boolean
}

/** An address book to add, as the Address books sheet gives it (see `AddressBook`); the `password` is stored separately. */
export type NewAddressBook = { kind: 'carddav' | 'ldap'; url?: string; username?: string; password?: string; base?: string; account?: string | null }

export type Routes = {
  'GET /api/contacts': { answer: Contact[] }
  // The picture's bytes; 404 when there is none.
  'GET /api/picture': { query: { address: string }; answer: Elsewhere }
  'GET /api/person': { query: { address: string }; answer: PersonInfo }
  // Where each of `people` (comma-separated addresses) seems to be, by lowercased address; those with no evidence are omitted.
  'GET /api/people/zones': { query: { people: string }; answer: Record<string, Whereabouts> }
  'POST /api/block': { body: { address: string }; answer: { blocked: boolean } }
  'POST /api/unblock': { body: { address: string }; answer: {} }
  // Saved contacts and those you wrote to, newest first; `senders` adds those who only wrote to you, for search.
  'GET /api/people': { query: { senders?: '1' }; answer: Correspondent[] }
  // From the person panel, leaving the message in the inbox: marks it as needing no answer, or with `value` false undoes that.
  'POST /api/no-answer': { body: { accountId: string; messageId: string; value: boolean }; answer: {} }
  'GET /api/groups': { answer: ContactGroup[] }
  'GET /api/group-addresses': { answer: GroupAddress[] }
  // `id` is a temporary ID until the group is created, which a later change may use.
  'POST /api/groups': { body: { place: GroupPlace; name: string }; answer: { id: string } }
  // Adds someone (`add`) or removes the member with an address (`remove`).
  'POST /api/groups/members': { body: { place: GroupPlace; id: string; add?: { address: string; name: string }; remove?: string }; answer: { changed: true } }
  'PATCH /api/groups': { body: { place: GroupPlace; id: string; name: string }; answer: { changed: true } }
  // Members stay as contacts.
  'DELETE /api/groups': { body: { place: GroupPlace; id: string }; answer: { changed: true } }
  // `members` is null when nothing Dispatch can query lists them.
  'GET /api/group-members': { query: { address: string }; answer: { members: { name: string; address: string }[] | null } }
  // Saves to an account's contacts (`accountId`) or a CardDAV book (`bookId`).
  'POST /api/contacts/save': { body: { accountId?: string; bookId?: string; addresses: string[]; name?: string; organization?: string; title?: string; labels?: AddressLabels; details?: ContactDetails }; answer: { saved: true } }
  // Edits the saved contact with `address`; `addresses` lists all of theirs, main first; `details` replaces the details if given.
  'PATCH /api/contacts': { body: { address: string; name: string; organization: string; title: string; addresses: string[]; labels: AddressLabels; details?: ContactDetails }; answer: { changed: true } }
  'GET /api/contacts/duplicates': { answer: DuplicateGroup[] }
  // Marks a group's contacts as different people; it isn't listed again unless they change.
  'POST /api/contacts/duplicates/apart': { body: { id: string }; answer: {} }
  // Merges the contacts in `merge` into `keep` after a few seconds (in each account or address book one contact remains, with everything); `id` cancels it until then.
  'POST /api/contacts/merge': { body: { keep: string; merge: string[] }; answer: { id: string } }
  'POST /api/contacts/merge/undo': { body: { id: string }; answer: { undone: true } }
  // Stops syncing the saved contact with `address` to its copies in other accounts; each copy stays as it is.
  'POST /api/contacts/unlink': { body: { address: string }; answer: {} }
  // Keeps a copy of the saved contact with `address` in the account, in sync with it.
  'POST /api/contacts/copy': { body: { address: string; accountId: string }; answer: {} }
  // Stops offering copies of the contact with `address` to `accountIds`.
  'POST /api/contacts/keep-apart': { body: { address: string; accountIds: string[] }; answer: {} }
  'GET /api/address-books': { answer: AddressBook[] }
  'GET /api/account-contacts': { answer: AccountContacts[] }
  'POST /api/account-contacts/:id/refresh': { answer: AccountContacts }
  'POST /api/address-books': { body: NewAddressBook; answer: AddressBook }
  'POST /api/address-books/:id/refresh': { answer: AddressBook }
  'DELETE /api/address-books/:id': { answer: {} }
  'GET /api/directory': { query: { q: string }; answer: DirectoryPerson[] }
}
export type App = AppOf<Routes>
