// People's routes (server/routes/people.js): contacts, pictures, the person panel, groups, blocking, address books.
import type { Summary } from './mail.js'
import type { Occurrence } from './calendar.js'
import type { App as AppOf, Elsewhere } from './routes.js'
import type { ContactDetails } from '../contacts/details.ts'
import type { ContactRecord } from '../contacts/duplicates.ts'

/**
 * Saved contacts that are probably one person, as /api/contacts/duplicates lists them, the fullest first; `where` is the
 * account's address or the address book's name each is kept in.
 */
export type DuplicateGroup = { id: string; records: (ContactRecord & { where: string })[] }

export type Contact = { name: string; address: string; weight: number }
/**
 * A group kept among the contacts, a Google label or a CardDAV book's group, as /api/groups lists them: `where` is the
 * account's address or the book's name it is kept in, and its members those with an address.
 */
export type ContactGroup = { id: string; name: string; where: string; members: { name: string; address: string }[]; place: GroupPlace }
/** Where a contact group is kept: a Google account's labels, or a CardDAV book. */
export type GroupPlace = { account: string } | { book: string }
/**
 * An address the mail server sends on to many, as /api/group-addresses lists them: a Microsoft 365 group, an Exchange
 * distribution list, or a group in a company directory; `size` how many are in it, where known.
 */
export type GroupAddress = { address: string; name: string; kind: 'microsoft365' | 'distribution' | 'directory' | 'learnt'; size: number | null }
/**
 * An address book beside the accounts' contacts: a CardDAV one, whose people count as saved contacts, signing in with its
 * own username or a password account's (`account`); or a company's LDAP directory, searched as names are typed. Once read,
 * how many people it has, whether Save to contacts may add to it, or what went wrong.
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
 * The contacts a Google or Microsoft account comes with, as the Address books sheet lists them: how many addresses, what
 * went wrong reading them, or that the account hasn't allowed Dispatch them (`allowed` false). Null until read.
 */
export type AccountContacts = { account: string; count: number | null; error: string | null; allowed: boolean; checked: string | null }
/** Someone an LDAP directory has, as /api/directory finds them: their addresses, the main first. */
export type DirectoryPerson = { name: string; addresses: string[]; organization: string | null; department: string | null; title: string | null }
/** A file someone and you sent each other, with the message it came with. */
export type PersonFile = { name: string; size: number; type: string; date: string; fromYou: boolean; message: Summary }
/** Who someone is and what you have to do with each other, as /api/person answers; see PERSON.md. */
export type PersonInfo = {
  address: string
  name: string
  /** Their other addresses, whose mail counts as theirs too. */
  addresses: string[]
  /** Each of their addresses, the one shown too, with when mail last went from or to it; the newest first. */
  used: { address: string; last: string | null }[]
  /** Their newest message, in the inbox, while it waits for your answer: written to you, and you haven't written since. */
  unanswered: Summary | null
  /** The events of the shown calendars they organize or are invited to: the next few, and the last few. */
  meetings: { coming: Occurrence[]; past: Occurrence[] }
  organization: string | null
  title: string | null
  department: string | null
  /** Whether an account has them among its saved contacts. */
  saved: boolean
  /** The account's address or the address book's name their contact is kept in, which Edit contact changes; null for none. */
  savedIn: string | null
  /** The accounts' addresses or the address books' names their copies kept in sync with that contact are in; Stop syncing ends it. */
  syncedWith: string[]
  /** What their saved contact holds besides: phone numbers, postal addresses, birthday, websites, a note; null if unsaved. */
  details: ContactDetails | null
  /** Their address's domain, unless it is free mail. */
  domain: string | null
  /** Whether everything from them came from a list or a machine. */
  bulk: boolean
  count: number
  since: string | null
  fromThem: { count: number; last: string | null }
  fromYou: { count: number; last: string | null }
  /** Newest first, each by its newest message, with what the reader finds it by. */
  conversations: { latest: Summary; count: number; threadId: string | null; ids: string[] }[]
  files: PersonFile[]
  /** Where they seem to be, for the time it is there (see zones.js). */
  whereabouts: Whereabouts | null
  /** Until every account's inbox is in the copy on this Mac, there may be more. */
  syncing: boolean
  /** For a group address: what it is, how many and who are in it, whether you are; `allow`, the account an admin may let read its members. */
  group?: { kind: GroupAddress['kind']; size: number | null; members: { name: string; address: string }[] | null; you: boolean | null; allow?: string } | null
}
/**
 * Where someone seems to be, a zone, and what says so: a zone you picked for them, the one their Outlook's working hours
 * are in, the meetings they organize, or the times their mail was sent at, which give their clock but not where it is.
 */
export type Whereabouts = { zone: string; by: 'you' | 'outlook' | 'meetings' | 'mail' }
/** Someone you have mail with, or a contact saved in Google, as /api/people lists them for Contacts. */
export type Correspondent = {
  /** The address they last wrote from or were written to at; a saved contact's others follow in `addresses`. */
  address: string
  addresses?: string[]
  name: string
  organization: string | null
  title: string | null
  /** Their address's domain, unless it is free mail. */
  domain: string | null
  /** Whether a Google account, Outlook or a CardDAV address book has them among its saved contacts. */
  saved: boolean
  /** A saved contact's birthday, as details.ts keeps it. */
  birthday?: string | null
  /** Found in a company directory as People was filtered, with no mail or saved contact. */
  directory?: boolean
  count: number
  fromYou: number
  fromThem: number
  /** When the last mail went either way; null for a saved contact without any. */
  last: string | null
  /** Who wrote that last mail. */
  lastFrom?: 'you' | 'them' | null
  /** Their newest message waits for your answer in the inbox: see PersonInfo's `unanswered`. */
  unanswered?: boolean
}

/** An address book to add, as the Address books sheet gives it: see `AddressBook`; `password` is kept apart from it. */
export type NewAddressBook = { kind: 'carddav' | 'ldap'; url?: string; username?: string; password?: string; base?: string; account?: string | null }

export type Routes = {
  'GET /api/contacts': { answer: Contact[] }
  // The picture, or Google's address of it; 404 for none.
  'GET /api/picture': { query: { address: string }; answer: Elsewhere }
  'GET /api/person': { query: { address: string }; answer: PersonInfo }
  // Where each of `people` (addresses, comma-separated) seems to be, by lowercased address; those nothing says anything of are left out.
  'GET /api/people/zones': { query: { people: string }; answer: Record<string, Whereabouts> }
  'POST /api/block': { body: { address: string }; answer: { blocked: boolean } }
  'POST /api/unblock': { body: { address: string }; answer: {} }
  'GET /api/people': { answer: Correspondent[] }
  // Done in the person panel, where it leaves the message in the inbox: marks it as needing no answer, or (`value` false) takes that back.
  'POST /api/no-answer': { body: { accountId: string; messageId: string; value: boolean }; answer: {} }
  'GET /api/groups': { answer: ContactGroup[] }
  'GET /api/group-addresses': { answer: GroupAddress[] }
  // `id`: a stand-in until the group is made, which a change to it may use.
  'POST /api/groups': { body: { place: GroupPlace; name: string }; answer: { id: string } }
  // Puts someone in (`add`) or takes the one with an address out (`remove`).
  'POST /api/groups/members': { body: { place: GroupPlace; id: string; add?: { address: string; name: string }; remove?: string }; answer: { changed: true } }
  'PATCH /api/groups': { body: { place: GroupPlace; id: string; name: string }; answer: { changed: true } }
  // Whoever is in it stays a contact.
  'DELETE /api/groups': { body: { place: GroupPlace; id: string }; answer: { changed: true } }
  // `members` null where nobody Dispatch can ask says.
  'GET /api/group-members': { query: { address: string }; answer: { members: { name: string; address: string }[] | null } }
  // To an account's contacts (`accountId`) or a CardDAV book (`bookId`).
  'POST /api/contacts/save': { body: { accountId?: string; bookId?: string; address: string; name?: string; organization?: string }; answer: { saved: true } }
  // The saved contact with `address` as given; `addresses` all of theirs, the main one first; `details` as given, or as they were.
  'PATCH /api/contacts': { body: { address: string; name: string; organization: string; title: string; addresses: string[]; details?: ContactDetails }; answer: { changed: true } }
  'GET /api/contacts/duplicates': { answer: DuplicateGroup[] }
  // A group's contacts are different people: it isn't listed again while they stay as they are.
  'POST /api/contacts/duplicates/apart': { body: { id: string }; answer: {} }
  // Merges the contacts `merge` with `keep` a few seconds on: in each account or address book one stays, with everything; `id` takes it back until then.
  'POST /api/contacts/merge': { body: { keep: string; merge: string[] }; answer: { id: string } }
  'POST /api/contacts/merge/undo': { body: { id: string }; answer: { undone: true } }
  // The saved contact with `address` is no longer kept in sync with its copies in other accounts; each stays as it is.
  'POST /api/contacts/unlink': { body: { address: string }; answer: {} }
  'GET /api/address-books': { answer: AddressBook[] }
  'GET /api/account-contacts': { answer: AccountContacts[] }
  'POST /api/account-contacts/:id/refresh': { answer: AccountContacts }
  'POST /api/address-books': { body: NewAddressBook; answer: AddressBook }
  'POST /api/address-books/:id/refresh': { answer: AddressBook }
  'DELETE /api/address-books/:id': { answer: {} }
  'GET /api/directory': { query: { q: string }; answer: DirectoryPerson[] }
}
export type App = AppOf<Routes>
