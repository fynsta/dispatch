import { findAccount, getAccount } from '../accounts/accounts.ts'
import type { Account } from '../accounts/accounts.ts'
import * as addressBooks from './addressbooks.ts'
import { accountName } from '../accounts/names.ts'
import { doer, say, told, wait } from './writing.ts'
import * as log from '../log.ts'
import { addressKey, isAddress } from '../text/addresses.ts'
import { forget, recordAt, savedContacts } from './saved.ts'
import { applied, contentOf, editsOf, fingerprint } from './duplicates.ts'
import type { Content, Where } from './duplicates.ts'
import { sourceOf } from './sources.ts'
import type { ContactSource, Fields } from './sources.ts'
import { cleanLabels } from './address-labels.ts'
import type { AddressLabels } from './address-labels.ts'
import { cleanDetails, detailsRefusal } from './details.ts'
import type { ContactDetails } from './details.ts'
import type { Picture } from './photos.ts'
import { t } from '../text/words.ts'
import { phrase } from '../text/i18n.ts'

function writerAt(place: Where): { account: Account; source: ContactSource } {
  const account = getAccount(place.account!)
  const source = sourceOf(account)
  if (!source) throw new Error(t('Only Google and Microsoft accounts have contacts Dispatch can add to.'))
  return { account, source }
}

type Target = Account | { book: string }
const inBook = (target: Target): target is { book: string } => Boolean((target as { book?: string }).book)
type SaveAction = { place: Where; address: string; name: string; organization: string }
type EditAction = SaveAction & { title: string; addresses: string[]; labels: AddressLabels; details?: ContactDetails; remove?: Where[]; picture?: Picture; after?: number; merge?: string; link?: string; was?: Content; at?: string }

export const lineOf = (place: Where) => (place.book ? `contacts book ${place.book}` : `contacts account ${place.account}`)

export const placeName = (place: Where) => {
  const account = !place.book && findAccount(place.account)
  return place.book ? (addressBooks.list().find((b) => b.id === place.book)?.name ?? '') : account ? accountName(account) : ''
}

export async function saveContact(account: Target, { address, name = '', organization = '' }: { address: string; name?: string; organization?: string }) {
  address = addressKey(address)
  name = String(name ?? '').trim()
  organization = String(organization ?? '').trim()
  if (!isAddress(address)) throw new Error(t('That isn’t an address to save.'))
  const place: Where = inBook(account) ? { book: account.book } : { account: account.id }
  if (inBook(account) && !addressBooks.list().some((b) => b.id === account.book)) throw new Error(t('That address book is no longer there.'))
  const writer = place.account ? writerAt(place) : null
  const saved = (await savedContacts()).get(address)
  if (saved) throw new Error(t('{name} is among your contacts already.', { name: saved.name || address }))
  await writer?.source.mayWrite(writer.account)
  wait({ kind: 'save', line: lineOf(place), place, address, name, organization })
  told()
}

doer<SaveAction>('save', {
  where: (action) => placeName(action.place),
  async run({ place, address, name, organization }) {
    if (place.book) {
      await addressBooks.addContact(place.book, { address, name, organization })
      log.info('contacts: saved someone to an address book')
      return
    }
    const { account, source } = writerAt(place)
    await source.save(account, { address, name, organization })
    forget(account.id)
    log.info('contacts: saved someone', { account: account.id })
  },
  refused: (action, error) => say(t('Couldn’t save {name} to {place}: {error}', { name: action.name || action.address, place: placeName(action.place), error: error.message })),
})

export async function editContact(address: string, fields: { name?: string; organization?: string; title?: string; addresses?: string[]; labels?: AddressLabels; details?: Partial<ContactDetails> }) {
  address = addressKey(address)
  const name = String(fields.name ?? '').trim()
  const organization = String(fields.organization ?? '').trim()
  const title = String(fields.title ?? '').trim()
  const addresses = [...new Set((fields.addresses ?? []).map(addressKey).filter(Boolean))]
  const labels = cleanLabels(Object.fromEntries(Object.entries(fields.labels ?? {}).map(([a, label]) => [a.toLowerCase(), String(label ?? '')])), addresses)
  if (!addresses.length) throw new Error(t('A contact needs an address.'))
  const wrong = addresses.find((a) => !isAddress(a))
  if (wrong) throw new Error(t('{address} isn’t an address.', { address: wrong }))
  const refused = fields.details && detailsRefusal(fields.details)
  if (refused) throw new Error(t(refused.text, refused.values))
  const details = fields.details ? cleanDetails(fields.details) : undefined
  const saved = await savedContacts()
  const contact = saved.get(address)
  if (!contact?.place) throw new Error(t('{name} isn’t among your saved contacts.', { name: address }))
  const theirs = new Set([address, ...(contact.addresses ?? [])])
  const taken = addresses.find((a) => !theirs.has(a) && saved.has(a))
  if (taken) throw new Error(t('{address} is another contact’s already.', { address: taken }))
  await mayChange(contact.place, { addresses, details })
  wait({ kind: 'edit', line: lineOf(contact.place), place: contact.place, address, name, organization, title, addresses, labels, ...(details && { details }) })
  told()
}

export async function mayChange(place: Where, { addresses = [], details }: { addresses?: string[]; details?: ContactDetails } = {}) {
  if (!place.account) return
  const { account, source } = writerAt(place)
  await source.mayWrite(account, { addresses, details }).catch((error) => Promise.reject(error.access ? Object.assign(error, { accountId: account.id }) : error))
}

doer<EditAction>('edit', {
  where: (action) => placeName(action.place),
  async run({ place, address, remove = [], picture, after, merge, link, was, at, ...fields }) {
    await change(place, address, was ? await onTopOf(place, was, fields, at ?? null) : fields)
    if (picture) await setPicture(place, picture)
    for (const gone of remove) await deleteContact(gone, place)
  },
  refused: (action, error) =>
    say(t(action.merge ? phrase('Couldn’t merge {name} in {place}: {error}') : action.link ? phrase('Couldn’t keep {name} in sync in {place}: {error}') : phrase('Couldn’t change {name} in {place}: {error}'), { name: action.name || action.address, place: placeName(action.place), error: error.message })),
})

async function onTopOf(place: Where, before: Content, fields: Fields, at: string | null): Promise<Fields> {
  const now = await recordAt(place)
  if (!now || fingerprint({ ...now, photo: before.photo }) === fingerprint(before)) return fields
  const wanted = { ...before, name: fields.name, organization: fields.organization || null, title: fields.title || null, addresses: fields.addresses, labels: fields.labels, details: fields.details ?? before.details }
  const made = applied(contentOf(now), [editsOf(before, wanted, at), editsOf(before, contentOf(now), now.updated ?? new Date().toISOString())])
  log.info('contacts: kept a change made meanwhile to a contact a change waited for')
  return { name: made.name, organization: made.organization ?? '', title: made.title ?? '', addresses: made.addresses, labels: made.labels, details: made.details }
}

async function change(place: Where, address: string, fields: Fields) {
  if (place.book) return addressBooks.editContact(place.book, address, fields, place.contact)
  const { account, source } = writerAt(place)
  const contact = place.contact ?? (await source.find(account, address))
  if (!contact) throw new Error(t('{name} is no longer among the contacts there.', { name: address }))
  await source.edit(account, contact, fields)
  forget(account.id)
  log.info('contacts: changed someone', { account: account.id })
}

async function deleteContact(place: Where, into: Where) {
  if (place.book) return addressBooks.deleteContact(place.book, place.contact!, into.contact!)
  const { account, source } = writerAt(place)
  await source.remove(account, place.contact!, into.contact!)
  forget(account.id)
  log.info('contacts: deleted a duplicate', { account: account.id })
}

export async function contactPicture(place: Where): Promise<Picture | null> {
  if (place.book) return addressBooks.cardPicture(place.book, place.contact!)
  const { account, source } = writerAt(place)
  return source.photo(account, place.contact!)
}

async function setPicture(place: Where, picture: Picture) {
  if (place.book) return addressBooks.setCardPicture(place.book, place.contact!, picture)
  const { account, source } = writerAt(place)
  await source.setPhoto(account, place.contact!, picture)
  forget(account.id)
}
