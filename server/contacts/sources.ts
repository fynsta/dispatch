import { listAccounts } from '../accounts/accounts.ts'
import type { Account } from '../accounts/accounts.ts'
import type { AddressLabels } from './address-labels.ts'
import type { ContactDetails } from './details.ts'
import type { ContactRecord, Where } from './duplicates.ts'
import { google } from './google.ts'
import { outlook } from './outlook.ts'
import type { Photo, Picture } from './vcard.ts'

// Where an account's contacts come from and go to, by its kind: Google's People API (google.ts) or Outlook through Graph
// (outlook.ts). Password accounts have no contacts of their own, only the address books (addressbooks.ts).

/** Where a saved contact lives: an account's contact (by the provider's id) or a CardDAV book's card. */
export type Place = Where
/** Who someone is according to an account or address book; fields are set where known and `addresses` are their other addresses. `labels` are a saved contact's, of all its addresses. */
export type Profile = {
  name?: string | null
  addresses?: string[]
  labels?: AddressLabels
  organization?: string | null
  title?: string | null
  department?: string | null
  saved?: boolean
  place?: Place
  photo?: Photo | null
  details?: ContactDetails | null
}
/** A saved contact without an address but with a birthday, or an account's own person. */
export type Unaddressed = { name: string; details: ContactDetails; place?: Place }
/** A Google label with its members. */
export type Label = { id: string; name: string; members: { name: string; address: string }[] }
/**
 * What an account's contacts say of people: profiles by address, contacts without an address but with a birthday, the
 * saved contacts whole, whether the account allows its contacts to be read beyond its own person (`allowed`), and where
 * the list holds them, pictures by address and labels.
 */
export type People = { profiles: Map<string, Profile>; unaddressed: Unaddressed[]; records: ContactRecord[]; allowed: boolean; pictures?: Map<string, Photo>; groups?: Label[] }
/** What a contact is changed to; the first address is the main one. */
export type Fields = { name: string; organization: string; title: string; addresses: string[]; labels: AddressLabels; details?: ContactDetails }
/** What a source reads one person at a time, which the account may have to be allowed first. */
export type Lookup = 'people' | 'pictures' | 'profiles'

/** An account's contacts at its provider; contacts are named by the provider's id. */
export type ContactSource = {
  /** Everything the account's contacts tell. */
  people(account: Account): Promise<People>
  /** Whether `people` holds their pictures; otherwise `picture` looks each up. */
  listsPictures?: boolean
  /** Whether the account allows reading `what`; without it, everything is read once it may be. */
  allows?(account: Account, what: Lookup): Promise<boolean>
  /** Someone's picture, looked up by address beyond the account's contacts. */
  picture?(account: Account, address: string): Promise<Photo | undefined>
  /** Someone's profile, looked up by address beyond the account's contacts. */
  profile?(account: Account, address: string): Promise<Profile | undefined>
  /** Throws when the account doesn't allow writing its contacts, or a contact can't keep `change`. */
  mayWrite(account: Account, change?: { addresses?: string[]; details?: ContactDetails }): Promise<void>
  /** Creates a contact; returns its id. */
  save(account: Account, contact: { address: string; name: string; organization: string }): Promise<string>
  /** The id of a contact with `address`, if there is one. */
  find(account: Account, address: string): Promise<string | undefined>
  edit(account: Account, contact: string, fields: Fields): Promise<void>
  /** Deletes `contact`, after putting `into` in its groups. */
  remove(account: Account, contact: string, into: string): Promise<unknown>
  photo(account: Account, contact: string): Promise<Picture | null>
  setPhoto(account: Account, contact: string, picture: Picture): Promise<void>
}

const SOURCES: Partial<Record<Account['kind'], ContactSource>> = { google, microsoft: outlook }

/** The source of the account's contacts; none for a password account, or a shared mailbox, whose come with the account it was added through. */
export const sourceOf = (account: Account): ContactSource | undefined => (account.via ? undefined : SOURCES[account.kind])

/** The accounts that have contacts of their own, with their sources: Google's first, whose contacts win where they differ. */
export const withSources = () => Object.values(SOURCES).flatMap((source) => (listAccounts() as Account[]).filter((account) => sourceOf(account) === source).map((account) => ({ account, source })))
