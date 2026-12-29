// People's routes (server/routes/people.ts): contacts, pictures, the person panel, groups, blocking, address books.
import * as v from 'valibot'
import { Occurrence } from './calendar.ts'
import { elsewhere, nothing, type Contracts } from './contract.ts'
import { Summary } from './mail.ts'

export const AddressLabels = v.record(v.string(), v.string())
export type AddressLabels = v.InferOutput<typeof AddressLabels>
export const PhoneKind = v.picklist(['mobile', 'home', 'work', 'other'])
export type PhoneKind = v.InferOutput<typeof PhoneKind>
export const PlaceKind = v.picklist(['home', 'work', 'other'])
export type PlaceKind = v.InferOutput<typeof PlaceKind>
export const Phone = v.object({ kind: PhoneKind, value: v.string() })
export type Phone = v.InferOutput<typeof Phone>
export const Place = v.object({ kind: PlaceKind, street: v.string(), city: v.string(), region: v.string(), postalCode: v.string(), country: v.string() })
export type Place = v.InferOutput<typeof Place>
export const ContactDetails = v.object({ phones: v.array(Phone), places: v.array(Place), birthday: v.nullable(v.string()), websites: v.array(v.string()), notes: v.string() })
export type ContactDetails = v.InferOutput<typeof ContactDetails>
export const Where = v.union([
  v.object({ account: v.string(), contact: v.optional(v.string()), book: v.optional(v.undefined()) }),
  v.object({ book: v.string(), contact: v.optional(v.string()), account: v.optional(v.undefined()) }),
])
export type Where = v.InferOutput<typeof Where>
export const ContactRecord = v.object({
  id: v.string(),
  place: Where,
  name: v.string(),
  addresses: v.array(v.string()),
  labels: AddressLabels,
  organization: v.nullable(v.string()),
  title: v.nullable(v.string()),
  details: ContactDetails,
  photo: v.boolean(),
  updated: v.optional(v.nullable(v.string())),
})
export type ContactRecord = v.InferOutput<typeof ContactRecord>

/**
 * Saved contacts that are probably one person, as /api/contacts/duplicates lists them, fullest first. `where` is the
 * address of the account or the name of the address book each is stored in.
 */
export const DuplicateGroup = v.object({ id: v.string(), records: v.array(v.object({ ...ContactRecord.entries, where: v.string() })) })
export type DuplicateGroup = v.InferOutput<typeof DuplicateGroup>

export const Contact = v.object({
  name: v.string(),
  address: v.string(),
  weight: v.number(),
  /** The user's own addresses that mail with them was sent from or to, most used first. */
  yours: v.array(v.string()),
})
export type Contact = v.InferOutput<typeof Contact>
/** Where a contact group is stored: a Google account's labels, or a CardDAV book. */
const GroupPlace = v.union([v.object({ account: v.string() }), v.object({ book: v.string() })])
const Member = v.object({ name: v.string(), address: v.string() })
/**
 * A contact group (a Google label or a CardDAV group), as /api/groups lists them. `where` is the address of the account
 * or the name of the address book it is stored in; `members` are those with an address.
 */
export const ContactGroup = v.object({ id: v.string(), name: v.string(), where: v.string(), members: v.array(Member), place: GroupPlace })
export type ContactGroup = v.InferOutput<typeof ContactGroup>
const GroupAddressKind = v.picklist(['microsoft365', 'distribution', 'directory', 'learnt'])
/**
 * An address the mail server expands to many recipients, as /api/group-addresses lists them: a Microsoft 365 group, an
 * Exchange distribution list, or a company directory group. `size` is the member count, where known.
 */
export const GroupAddress = v.object({ address: v.string(), name: v.string(), kind: GroupAddressKind, size: v.nullable(v.number()) })
export type GroupAddress = v.InferOutput<typeof GroupAddress>
const AddressBookKind = v.picklist(['carddav', 'ldap'])
/**
 * An address book beside the accounts' contacts: a CardDAV one (its people count as saved contacts), signing in with its
 * own username or a password account's (`account`); or a company LDAP directory, searched as names are typed. Once read
 * it reports how many people it has, whether Save to contacts can add to it, or what went wrong.
 */
export const AddressBook = v.object({
  id: v.string(),
  kind: AddressBookKind,
  name: v.string(),
  url: v.string(),
  username: v.nullable(v.string()),
  account: v.nullable(v.string()),
  base: v.nullable(v.string()),
  added: v.string(),
  count: v.optional(v.number()),
  writable: v.optional(v.boolean()),
  error: v.optional(v.string()),
  checked: v.optional(v.string()),
})
export type AddressBook = v.InferOutput<typeof AddressBook>
/**
 * The contacts that come with a Google or Microsoft account, as the Address books sheet lists them: the address count,
 * what went wrong reading them, or `allowed` false when the account hasn't allowed Dispatch to read them. Null until read.
 */
export const AccountContacts = v.object({ account: v.string(), count: v.nullable(v.number()), error: v.nullable(v.string()), allowed: v.boolean(), checked: v.nullable(v.string()) })
export type AccountContacts = v.InferOutput<typeof AccountContacts>
/** A person found in an LDAP directory by /api/directory: their addresses (main first), organization and title. */
export const DirectoryPerson = v.object({ name: v.string(), addresses: v.array(v.string()), organization: v.nullable(v.string()), department: v.nullable(v.string()), title: v.nullable(v.string()) })
export type DirectoryPerson = v.InferOutput<typeof DirectoryPerson>
/** A file exchanged with someone, with the message it came with. */
export const PersonFile = v.object({ name: v.string(), size: v.number(), type: v.string(), date: v.string(), fromYou: v.boolean(), message: Summary })
export type PersonFile = v.InferOutput<typeof PersonFile>
/**
 * Where someone seems to be (a time zone) and the evidence: a zone you picked, the zone of their Outlook working hours,
 * the meetings they organize, or the times their mail was sent at (which give their clock but not their location).
 */
export const Whereabouts = v.object({ zone: v.string(), by: v.picklist(['you', 'outlook', 'meetings', 'mail']) })
export type Whereabouts = v.InferOutput<typeof Whereabouts>
const LastUsed = v.object({ count: v.number(), last: v.nullable(v.string()) })
/** Who someone is and how they relate to you, as /api/person answers (PERSON.md). */
export const PersonInfo = v.object({
  address: v.string(),
  name: v.string(),
  /** Their other addresses, whose mail counts as theirs too. */
  addresses: v.array(v.string()),
  /** A saved contact's labels of its addresses, the one shown among them (see address-labels.ts). */
  labels: AddressLabels,
  /** Each of their addresses (including the one shown) with the time mail last went from or to it; newest first. */
  used: v.array(v.object({ address: v.string(), last: v.nullable(v.string()) })),
  /** Their newest inbox message while it waits for your answer: written to you, and you haven't written since. */
  unanswered: v.nullable(Summary),
  /** Events in the shown calendars that they organize or are invited to: the next few and the last few. */
  meetings: v.object({ coming: v.array(Occurrence.schema), past: v.array(Occurrence.schema) }),
  organization: v.nullable(v.string()),
  title: v.nullable(v.string()),
  department: v.nullable(v.string()),
  /** Whether an account has them among its saved contacts. */
  saved: v.boolean(),
  /** The address of the account or name of the address book their contact is stored in, which Edit contact changes; null if none. */
  savedIn: v.nullable(v.string()),
  /** The accounts' addresses or address books' names holding copies kept in sync with that contact; Stop syncing ends it. */
  syncedWith: v.array(v.string()),
  /** IDs of the accounts mail with them is in, most recent first. */
  mailIn: v.array(v.string()),
  /** IDs of the accounts among `mailIn` offered a copy of their saved contact: those that have contacts but none for them. */
  copyTo: v.array(v.string()),
  /** Everything else in their saved contact (phone numbers, postal addresses, birthday, websites, note); null if unsaved. */
  details: v.nullable(ContactDetails),
  /** Their address's domain, unless it is free mail. */
  domain: v.nullable(v.string()),
  /** Whether everything from them came from a mailing list or a machine. */
  bulk: v.boolean(),
  count: v.number(),
  since: v.nullable(v.string()),
  fromThem: LastUsed,
  fromYou: LastUsed,
  /** Newest first, each by its newest message, with what the reader needs to open it. */
  conversations: v.array(v.object({ latest: Summary, count: v.number(), threadId: v.nullable(v.string()), ids: v.array(v.string()) })),
  files: v.array(PersonFile),
  /** Where they seem to be, used to show their local time (see zones.ts). */
  whereabouts: v.nullable(Whereabouts),
  /** True until every account's inbox is in the local copy; there may be more. */
  syncing: v.boolean(),
  /** For a group address: its kind, size, members, whether you are in it, and `allow` (the account an admin may let read its members). */
  group: v.optional(v.nullable(v.object({ kind: GroupAddressKind, size: v.nullable(v.number()), members: v.nullable(v.array(Member)), you: v.nullable(v.boolean()), allow: v.optional(v.string()) }))),
})
export type PersonInfo = v.InferOutput<typeof PersonInfo>
/** Someone you have mail with, or a saved Google contact, as /api/people lists them for the People view. */
export const Correspondent = v.object({
  /** The address they last wrote from or were written to at; a saved contact's other addresses follow in `addresses`. */
  address: v.string(),
  addresses: v.optional(v.array(v.string())),
  name: v.string(),
  organization: v.nullable(v.string()),
  title: v.nullable(v.string()),
  /** Their address's domain, unless it is free mail. */
  domain: v.nullable(v.string()),
  /** Whether a Google account, Outlook or a CardDAV address book has them as a saved contact. */
  saved: v.boolean(),
  /** A saved contact's birthday (see details.ts). */
  birthday: v.optional(v.nullable(v.string())),
  /** Found in a company directory while filtering People, with no mail or saved contact. */
  directory: v.optional(v.boolean()),
  count: v.number(),
  fromYou: v.number(),
  fromThem: v.number(),
  /** When the last mail went either way; null for a saved contact with none. */
  last: v.nullable(v.string()),
  /** Who wrote that last mail. */
  lastFrom: v.optional(v.nullable(v.picklist(['you', 'them']))),
  /** Their newest message waits for your answer in the inbox; see PersonInfo's `unanswered`. */
  unanswered: v.optional(v.boolean()),
})
export type Correspondent = v.InferOutput<typeof Correspondent>

/** An address book to add, as the Address books sheet gives it (see `AddressBook`); the `password` is stored separately. */
export const NewAddressBook = v.object({ kind: AddressBookKind, url: v.optional(v.string()), username: v.optional(v.string()), password: v.optional(v.string()), base: v.optional(v.string()), account: v.optional(v.nullable(v.string())) })
export type NewAddressBook = v.InferOutput<typeof NewAddressBook>

export const routes = {
  'GET /api/contacts': { answer: v.array(Contact) },
  // The picture's bytes; 404 when there is none.
  'GET /api/picture': { query: v.object({ address: v.string() }), answer: elsewhere },
  'GET /api/person': { query: v.object({ address: v.string() }), answer: PersonInfo },
  // Where each of `people` (comma-separated addresses) seems to be, by lowercased address; those with no evidence are omitted.
  'GET /api/people/zones': { query: v.object({ people: v.string() }), answer: v.record(v.string(), Whereabouts) },
  'POST /api/block': { body: v.object({ address: v.string() }), answer: v.object({ blocked: v.boolean() }) },
  'POST /api/unblock': { body: v.object({ address: v.string() }), answer: nothing },
  // Saved contacts and those you wrote to, newest first; `senders` adds those who only wrote to you, for search.
  'GET /api/people': { query: v.object({ senders: v.optional(v.literal('1')) }), answer: v.array(Correspondent) },
  // From the person panel, leaving the message in the inbox: marks it as needing no answer, or with `value` false undoes that.
  'POST /api/no-answer': { body: v.object({ accountId: v.string(), messageId: v.string(), value: v.boolean() }), answer: nothing },
  'GET /api/groups': { answer: v.array(ContactGroup) },
  'GET /api/group-addresses': { answer: v.array(GroupAddress) },
  // `id` is a temporary ID until the group is created, which a later change may use.
  'POST /api/groups': { body: v.object({ place: GroupPlace, name: v.string() }), answer: v.object({ id: v.string() }) },
  // Adds someone (`add`) or removes the member with an address (`remove`).
  'POST /api/groups/members': { body: v.object({ place: GroupPlace, id: v.string(), add: v.optional(Member), remove: v.optional(v.string()) }), answer: v.object({ changed: v.literal(true) }) },
  'PATCH /api/groups': { body: v.object({ place: GroupPlace, id: v.string(), name: v.string() }), answer: v.object({ changed: v.literal(true) }) },
  // Members stay as contacts.
  'DELETE /api/groups': { body: v.object({ place: GroupPlace, id: v.string() }), answer: v.object({ changed: v.literal(true) }) },
  // `members` is null when nothing Dispatch can query lists them.
  'GET /api/group-members': { query: v.object({ address: v.string() }), answer: v.object({ members: v.nullable(v.array(Member)) }) },
  // Saves to an account's contacts (`accountId`) or a CardDAV book (`bookId`).
  'POST /api/contacts/save': {
    body: v.object({ accountId: v.optional(v.string()), bookId: v.optional(v.string()), addresses: v.array(v.string()), name: v.optional(v.string()), organization: v.optional(v.string()), title: v.optional(v.string()), labels: v.optional(AddressLabels), details: v.optional(ContactDetails) }),
    answer: v.object({ saved: v.literal(true) }),
  },
  // Saves the contacts of vCard files there; `known` are among the contacts already, and `failed` are more than the place accepts.
  'POST /api/contacts/import': {
    body: v.object({ accountId: v.optional(v.string()), bookId: v.optional(v.string()), files: v.array(v.string()) }),
    answer: v.object({ added: v.number(), known: v.number(), withoutAddress: v.number(), failed: v.number() }),
  },
  // Edits the saved contact with `address`; `addresses` lists all of theirs, main first; `details` replaces the details if given.
  'PATCH /api/contacts': {
    body: v.object({ address: v.string(), name: v.string(), organization: v.string(), title: v.string(), addresses: v.array(v.string()), labels: AddressLabels, details: v.optional(ContactDetails) }),
    answer: v.object({ changed: v.literal(true) }),
  },
  // Deletes the saved contact with `address` and the copies kept in sync with it, after a few seconds; `id` cancels it until then.
  'DELETE /api/contacts': { body: v.object({ address: v.string() }), answer: v.object({ id: v.string() }) },
  'POST /api/contacts/undelete': { body: v.object({ id: v.string() }), answer: nothing },
  'GET /api/contacts/duplicates': { answer: v.array(DuplicateGroup) },
  // Marks a group's contacts as different people; it isn't listed again unless they change.
  'POST /api/contacts/duplicates/apart': { body: v.object({ id: v.string() }), answer: nothing },
  // Merges the contacts in `merge` into `keep` after a few seconds (in each account or address book one contact remains, with everything); `id` cancels it until then.
  'POST /api/contacts/merge': { body: v.object({ keep: v.string(), merge: v.array(v.string()) }), answer: v.object({ id: v.string() }) },
  'POST /api/contacts/merge/undo': { body: v.object({ id: v.string() }), answer: v.object({ undone: v.literal(true) }) },
  // Stops syncing the saved contact with `address` to its copies in other accounts; each copy stays as it is.
  'POST /api/contacts/unlink': { body: v.object({ address: v.string() }), answer: nothing },
  // Keeps a copy of the saved contact with `address` in the account, in sync with it.
  'POST /api/contacts/copy': { body: v.object({ address: v.string(), accountId: v.string() }), answer: nothing },
  // Stops offering copies of the contact with `address` to `accountIds`.
  'POST /api/contacts/keep-apart': { body: v.object({ address: v.string(), accountIds: v.array(v.string()) }), answer: nothing },
  'GET /api/address-books': { answer: v.array(AddressBook) },
  'GET /api/account-contacts': { answer: v.array(AccountContacts) },
  'POST /api/account-contacts/:id/refresh': { answer: AccountContacts },
  'POST /api/address-books': { body: NewAddressBook, answer: AddressBook },
  'POST /api/address-books/:id/refresh': { answer: AddressBook },
  'DELETE /api/address-books/:id': { answer: nothing },
  'GET /api/directory': { query: v.object({ q: v.string() }), answer: v.array(DirectoryPerson) },
} satisfies Contracts
