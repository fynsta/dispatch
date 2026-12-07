import { listAccounts } from '../accounts/accounts.ts'
import type { Account } from '../accounts/accounts.ts'
import type { AddressLabels } from './address-labels.ts'
import type { ContactDetails } from './details.ts'
import type { ContactRecord, Where } from './duplicates.ts'
import { google } from './google.ts'
import { outlook } from './outlook.ts'
import type { Photo, Picture } from './photos.ts'

export type Profile = {
  name?: string | null
  addresses?: string[]
  labels?: AddressLabels
  organization?: string | null
  title?: string | null
  department?: string | null
  saved?: boolean
  place?: Where
  photo?: Photo | null
  details?: ContactDetails | null
}
export type Unaddressed = { name: string; details: ContactDetails; place?: Where }
export type Label = { id: string; name: string; members: { name: string; address: string }[] }
export type People = { profiles: Map<string, Profile>; unaddressed: Unaddressed[]; records: ContactRecord[]; allowed: boolean; pictures?: Map<string, Photo>; groups?: Label[] }
export type Fields = { name: string; organization: string; title: string; addresses: string[]; labels: AddressLabels; details?: ContactDetails }
export type Lookup = 'people' | 'pictures' | 'profiles'

export const beyondBasics = ({ title, addresses, labels, details }: Fields) =>
  Boolean(title || addresses.length > 1 || Object.keys(labels).length || (details && (details.phones.length || details.places.length || details.birthday || details.websites.length || details.notes)))

export type ContactSource = {
  people(account: Account): Promise<People>
  listsPictures?: boolean
  allows?(account: Account, what: Lookup): Promise<boolean>
  picture?(account: Account, address: string): Promise<Photo | undefined>
  profile?(account: Account, address: string): Promise<Profile | undefined>
  mayWrite(account: Account, change?: { addresses?: string[]; details?: ContactDetails }): Promise<void>
  save(account: Account, contact: { address: string; name: string; organization: string }): Promise<string>
  find(account: Account, address: string): Promise<string | undefined>
  edit(account: Account, contact: string, fields: Fields): Promise<void>
  remove(account: Account, contact: string, into: string): Promise<unknown>
  photo(account: Account, contact: string): Promise<Picture | null>
  setPhoto(account: Account, contact: string, picture: Picture): Promise<void>
}

const SOURCES: Partial<Record<Account['kind'], ContactSource>> = { google, microsoft: outlook }

export const sourceOf = (account: Account): ContactSource | undefined => (account.via ? undefined : SOURCES[account.kind])

export const withSources = () => Object.values(SOURCES).flatMap((source) => (listAccounts() as Account[]).filter((account) => sourceOf(account) === source).map((account) => ({ account, source })))
