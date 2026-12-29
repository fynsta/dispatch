import { findAccount, getAccount } from '../accounts/accounts.ts'
import type { Account } from '../accounts/accounts.ts'
import * as addressBooks from './addressbooks.ts'
import { accountName } from '../accounts/names.ts'
import { callOff, doer, rewrite, say, told, wait } from './writing.ts'
import type { Action } from './writing.ts'
import * as log from '../log.ts'
import { addressKey, isAddress } from '../text/addresses.ts'
import { forget, recordAt, savedContacts } from './saved.ts'
import { applied, contentOf, editsOf, fingerprint } from './duplicates.ts'
import type { Content } from './duplicates.ts'
import type { Where } from '../api/people.ts'
import { sourceOf } from './sources.ts'
import type { ContactSource, Fields } from './sources.ts'
import { cardsIn } from './vcard.ts'
import { cleanLabels } from './address-labels.ts'
import type { AddressLabels } from '../api/people.ts'
import { cleanDetails, detailsRefusal } from './details.ts'
import type { ContactDetails } from '../api/people.ts'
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
type Given = { name?: string; organization?: string; title?: string; addresses?: string[]; labels?: AddressLabels; details?: Partial<ContactDetails> }
type SaveAction = Fields & { place: Where; address: string }
type EditAction = SaveAction & { remove?: Where[]; picture?: Picture; after?: number; merge?: boolean; link?: string; was?: Content; at?: string }

function fieldsOf(given: Given): Fields {
  const addresses = [...new Set((given.addresses ?? []).map(addressKey).filter(Boolean))]
  if (!addresses.length) throw new Error(t('A contact needs an address.'))
  const wrong = addresses.find((a) => !isAddress(a))
  if (wrong) throw new Error(t('{address} isn’t an address.', { address: wrong }))
  const refused = given.details && detailsRefusal(given.details)
  if (refused) throw new Error(t(refused.text, refused.values))
  return {
    name: String(given.name ?? '').trim(),
    organization: String(given.organization ?? '').trim(),
    title: String(given.title ?? '').trim(),
    addresses,
    labels: cleanLabels(Object.fromEntries(Object.entries(given.labels ?? {}).map(([a, label]) => [a.toLowerCase(), String(label ?? '')])), addresses),
    ...(given.details && { details: cleanDetails(given.details) }),
  }
}

export const lineOf = (place: Where) => (place.book ? `contacts book ${place.book}` : `contacts account ${place.account}`)

export const placeName = (place: Where) => {
  const account = !place.book && findAccount(place.account)
  return place.book ? (addressBooks.list().find((b) => b.id === place.book)?.name ?? '') : account ? accountName(account) : ''
}

function placeOf(target: Target): Where {
  if (!inBook(target)) {
    writerAt({ account: target.id })
    return { account: target.id }
  }
  if (!addressBooks.list().some((b) => b.id === target.book)) throw new Error(t('That address book is no longer there.'))
  return { book: target.book }
}

const waitToSave = (place: Where, fields: Fields) => wait({ kind: 'save', line: lineOf(place), place, address: fields.addresses[0], ...fields })

export async function saveContact(target: Target, given: Given) {
  const fields = fieldsOf(given)
  const place = placeOf(target)
  const saved = await savedContacts()
  const theirs = fields.addresses.find((a) => saved.has(a))
  if (theirs) throw new Error(t('{name} is among your contacts already.', { name: saved.get(theirs)!.name || theirs }))
  await mayChange(place, fields)
  waitToSave(place, fields)
  told()
}

export async function importContacts(target: Target, files: string[]) {
  const place = placeOf(target)
  await mayChange(place)
  const taken = new Set((await savedContacts()).keys())
  const counts = { added: 0, known: 0, withoutAddress: 0, failed: 0 }
  for (const card of files.flatMap(cardsIn)) {
    if (!card.addresses.length) counts.withoutAddress++
    else if (card.addresses.some((a) => taken.has(addressKey(a)))) counts.known++
    else
      try {
        const fields = fieldsOf({ ...card, organization: card.organization ?? '', title: card.title ?? '' })
        await mayChange(place, fields)
        waitToSave(place, fields)
        for (const address of fields.addresses) taken.add(address)
        counts.added++
      } catch {
        counts.failed++
      }
  }
  told()
  return counts
}

doer<SaveAction>('save', {
  where: (action) => placeName(action.place),
  async run({ place, ...fields }) {
    if (place.book) {
      await addressBooks.addContact(place.book, fields)
      log.info('contacts: saved someone to an address book')
      return
    }
    const { account, source } = writerAt(place)
    const contact = await source.save(account, fields)
    const deletes = deletesSaved({ place, address: fields.address })
    rewrite((a) => (deletes(a) ? { ...a, place: { ...place, contact } } : a))
    forget(account.id)
    log.info('contacts: saved someone', { account: account.id })
  },
  refused(action, error) {
    callOff(deletesSaved(action))
    say(t('Couldn’t save {name} to {place}: {error}', { name: action.name || action.address, place: placeName(action.place), error: error.message }))
  },
})

const deletesSaved =
  ({ place, address }: Pick<SaveAction, 'place' | 'address'>) =>
  (a: Action) => a.kind === 'delete' && a.line === lineOf(place) && !a.place.contact && a.addresses.includes(address)

export async function editContact(address: string, given: Given) {
  address = addressKey(address)
  const fields = fieldsOf(given)
  const saved = await savedContacts()
  const contact = saved.get(address)
  if (!contact?.place) throw new Error(t('{name} isn’t among your saved contacts.', { name: address }))
  const theirs = new Set([address, ...(contact.addresses ?? [])])
  const taken = fields.addresses.find((a) => !theirs.has(a) && saved.has(a))
  if (taken) throw new Error(t('{address} is another contact’s already.', { address: taken }))
  await mayChange(contact.place, fields)
  wait({ kind: 'edit', line: lineOf(contact.place), place: contact.place, address, ...fields })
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
    for (const gone of remove) await removeAt(gone, address, place)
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
  await source.edit(account, await contactAt(place, address), fields)
  forget(account.id)
  log.info('contacts: changed someone', { account: account.id })
}

async function contactAt(place: Where, address: string) {
  const { account, source } = writerAt(place)
  const contact = place.contact ?? (await source.find(account, address))
  if (!contact) throw new Error(t('{name} is no longer among the contacts there.', { name: address }))
  return contact
}

export async function removeAt(place: Where, address: string, into?: Where) {
  if (place.book) return addressBooks.deleteContact(place.book, address, place.contact, into?.contact)
  const { account, source } = writerAt(place)
  await source.remove(account, await contactAt(place, address), into?.contact)
  forget(account.id)
  log.info('contacts: deleted someone', { account: account.id })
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
