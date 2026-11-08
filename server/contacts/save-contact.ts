import { getAccount, listAccounts } from '../accounts/accounts.ts'
import type { Account } from '../accounts/accounts.ts'
import * as addressBooks from './addressbooks.ts'
import { doer, say, told, wait } from './writing.ts'
import * as log from '../log.ts'
import { isAddress } from '../text/addresses.ts'
import { forget, labelDeleted, recordAt, savedContacts } from './pictures.ts'
import { applied, contentOf, editsOf, fingerprint } from './duplicates.ts'
import type { Content } from './duplicates.ts'
import { contactsWith, peopleApi } from './google.ts'
import { sourceOf } from './sources.ts'
import type { ContactSource, Fields, Place } from './sources.ts'
import { cleanLabels } from './address-labels.ts'
import type { AddressLabels } from './address-labels.ts'
import { cleanDetails, detailsRefusal } from './details.ts'
import type { ContactDetails } from './details.ts'
import type { Picture } from './vcard.ts'
import { t } from '../text/words.ts'
import { phrase } from '../text/i18n.ts'

// Save to contacts: adds someone you have mail with as a new contact in a Google account's contacts or a Microsoft
// account's Outlook, so the phone's address book has them too. Writes name, address and, where known, organisation.
// Edit contact changes a saved contact's name, organisation, title and addresses in place; only a merge of duplicates
// (merge.ts) deletes contacts, through the same queue. Each account grants save and edit separately (the `save-contacts`
// permission in oauth.ts), which signing in doesn't request. A CardDAV address book (addressbooks.ts) also takes a new
// card, in its first writable address book. Password accounts have no contacts of their own.

/** The account at `place` with the source that writes its contacts. */
function writerAt(place: Place): { account: Account; source: ContactSource } {
  const account = getAccount(place.account!)
  const source = sourceOf(account)
  if (!source) throw new Error(t('Only Google and Microsoft accounts have contacts Dispatch can add to.'))
  return { account, source }
}

/*
 * Saving and contact groups (groups.ts) are copy-first (see COPY-FIRST.md): validated, shown at once as queued actions
 * in writing.ts laid over the address books' data, then written to the provider later, in order per account or address
 * book (`lineOf`). `place` is { account } or { book }, by id.
 */

/** Where a contact is saved: an account, or `{ book }` for a CardDAV address book. */
type Target = Account | { book: string }
const inBook = (target: Target): target is { book: string } => Boolean((target as { book?: string }).book)
type SaveAction = { place: Place; address: string; name: string; organization: string }
// Merge fields (merge.ts): `remove` lists contacts deleted once this one has what they held, handing over their groups;
// `picture` is a picture to give this contact; `after` holds the action back for Undo; `merge` is the merge id.
// `link` is the link (links.ts) kept in sync by a merge or a change to a linked copy. `was` is the contact's content
// when the change was computed, at `at` (ISO time), so changes made meanwhile are kept (`onTopOf`).
type EditAction = SaveAction & { title: string; addresses: string[]; labels: AddressLabels; details?: ContactDetails; remove?: Place[]; picture?: Picture; after?: number; merge?: string; link?: string; was?: Content; at?: string }

/** The writing.ts queue line that a place's changes wait on. */
export const lineOf = (place: Place) => (place.book ? `contacts book ${place.book}` : `contacts account ${place.account}`)

/** A place's display name for notices: the account's address or the address book's name. */
export const nameOf = (place: Place) => (place.book ? (addressBooks.list().find((b) => b.id === place.book)?.name ?? '') : (listAccounts().find((a: Account) => a.id === place.account)?.email ?? ''))

/** Queues adding `address` as a contact (`name`, `organization`) to the account or `{ book }`, unless saved already. Throws at once when the account lacks the permission, so it can be requested. */
export async function saveContact(account: Target, { address, name = '', organization = '' }: { address: string; name?: string; organization?: string }) {
  address = String(address ?? '').trim().toLowerCase()
  name = String(name ?? '').trim()
  organization = String(organization ?? '').trim()
  if (!isAddress(address)) throw new Error(t('That isn’t an address to save.'))
  const place: Place = inBook(account) ? { book: account.book } : { account: account.id }
  if (inBook(account) && !addressBooks.list().some((b) => b.id === account.book)) throw new Error(t('That address book is no longer there.'))
  const writer = place.account ? writerAt(place) : null
  // Someone saved in any account counts as saved; a second contact would only be a duplicate to merge.
  const saved = (await savedContacts()).get(address)
  if (saved) throw new Error(t('{name} is among your contacts already.', { name: saved.name || address }))
  await writer?.source.mayWrite(writer.account)
  wait({ kind: 'save', line: lineOf(place), place, address, name, organization })
  told()
}

doer<SaveAction>('save', {
  where: (action) => nameOf(action.place),
  async run({ place, address, name, organization }) {
    if (place.book) {
      await addressBooks.addContact(place.book, { address, name, organization })
      log.info('contacts: saved someone to an address book')
      return
    }
    const { account, source } = writerAt(place)
    await source.save(account, { address, name, organization })
    // The cached contacts are stale now; People and the panel re-read them.
    forget(account.id)
    log.info('contacts: saved someone', { account: account.id })
  },
  refused: (action, error) => say(t('Could not save {name} to {place}: {error}', { name: action.name || action.address, place: nameOf(action.place), error: error.message })),
})

/**
 * Queues a change to the saved contact with `address`: name, organisation, title, addresses (first is the main one) with
 * their labels and, if given, `details` (details.ts), written where the contact is stored. An address belonging to
 * another contact is refused; merging duplicates is the provider's job.
 */
export async function editContact(address: string, fields: { name?: string; organization?: string; title?: string; addresses?: string[]; labels?: AddressLabels; details?: Partial<ContactDetails> }) {
  address = String(address ?? '').trim().toLowerCase()
  const name = String(fields.name ?? '').trim()
  const organization = String(fields.organization ?? '').trim()
  const title = String(fields.title ?? '').trim()
  const addresses = [...new Set((fields.addresses ?? []).map((a) => String(a).trim().toLowerCase()).filter(Boolean))]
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

/** Throws if contacts in `place` can't be changed: a missing permission (which the window can request), or `addresses` or `details` that exceed Outlook's limits. */
export async function mayChange(place: Place, { addresses = [], details }: { addresses?: string[]; details?: ContactDetails } = {}) {
  if (!place.account) return
  const { account, source } = writerAt(place)
  // Tags a missing permission with the account, so the window can ask it to sign in again.
  await source.mayWrite(account, { addresses, details }).catch((error) => Promise.reject(error.access ? Object.assign(error, { accountId: account.id }) : error))
}

doer<EditAction>('edit', {
  where: (action) => nameOf(action.place),
  async run({ place, address, remove = [], picture, after, merge, link, was, at, ...fields }) {
    await change(place, address, was ? await onTopOf(place, was, fields, at ?? null) : fields)
    if (picture) await setPicture(place, picture)
    for (const gone of remove) await deleteContact(gone, place)
  },
  refused: (action, error) =>
    say(t(action.merge ? phrase('Could not merge {name} in {place}: {error}') : action.link ? phrase('Could not keep {name} in sync in {place}: {error}') : phrase('Could not change {name} in {place}: {error}'), { name: action.name || action.address, place: nameOf(action.place), error: error.message })),
})

/**
 * The `fields` to write to the contact at `place`, computed at `at` while it held `before`. Returned unchanged if the
 * contact still holds `before`; otherwise applied field by field to its current content, so a change made meanwhile
 * (on a phone, say) is kept, and wins when both changed one field unless the provider dates it earlier.
 */
async function onTopOf(place: Place, before: Content, fields: Fields, at: string | null): Promise<Fields> {
  const now = await recordAt(place)
  if (!now || fingerprint({ ...now, photo: before.photo }) === fingerprint(before)) return fields
  const wanted = { ...before, name: fields.name, organization: fields.organization || null, title: fields.title || null, addresses: fields.addresses, labels: fields.labels, details: fields.details ?? before.details }
  const made = applied(contentOf(now), [editsOf(before, wanted, at), editsOf(before, contentOf(now), now.updated ?? new Date().toISOString())])
  log.info('contacts: kept a change made meanwhile to a contact a change waited for')
  return { name: made.name, organization: made.organization ?? '', title: made.title ?? '', addresses: made.addresses, labels: made.labels, details: made.details }
}

/** Writes `fields` to the contact at `place`; a contact whose id isn't known yet (read before it was saved) is found by `address`. */
async function change(place: Place, address: string, fields: Fields) {
  if (place.book) return addressBooks.editContact(place.book, address, fields, place.contact)
  const { account, source } = writerAt(place)
  const contact = place.contact ?? (await source.find(account, address))
  if (!contact) throw new Error(t('{name} is no longer among the contacts there.', { name: address }))
  await source.edit(account, contact, fields)
  forget(account.id)
  log.info('contacts: changed someone', { account: account.id })
}

/** Deletes the contact at `place` after adding the contact at `into` (same account or book) to its groups; a contact that is already gone counts as deleted. */
async function deleteContact(place: Place, into: Place) {
  if (place.book) return addressBooks.deleteContact(place.book, place.contact!, into.contact!)
  const { account, source } = writerAt(place)
  await source.remove(account, place.contact!, into.contact!)
  forget(account.id)
  log.info('contacts: deleted a duplicate', { account: account.id })
}

/** The picture of the contact at `place`, or null. */
export async function contactPicture(place: Place): Promise<Picture | null> {
  if (place.book) return addressBooks.cardPicture(place.book, place.contact!)
  const { account, source } = writerAt(place)
  return source.photo(account, place.contact!)
}

async function setPicture(place: Place, picture: Picture) {
  if (place.book) return addressBooks.setCardPicture(place.book, place.contact!, picture)
  const { account, source } = writerAt(place)
  await source.setPhoto(account, place.contact!, picture)
  forget(account.id)
}

/*
 * Contact group writes: Google labels, made and changed with the same permission as Save to contacts. Someone added to
 * a label who isn't a contact yet is saved as one first, since a label holds only contacts.
 */

/** Creates an empty label in a Google account; returns its resource name, the group id. */
export async function newGoogleGroup(account: Account, name: string) {
  const made = await peopleApi(account, 'contactGroups', { method: 'POST', body: { contactGroup: { name } } })
  forget(account.id)
  log.info('contacts: made a label', { account: account.id })
  return made.resourceName
}

/** Renames a Google label, or deletes it when `rename` is empty; its contacts are kept. */
export async function changeGoogleLabel(account: Account, group: string, { rename }: { rename?: string | null }) {
  if (rename) {
    const label = await peopleApi(account, group)
    await peopleApi(account, group, { method: 'PUT', body: { contactGroup: { name: rename, etag: label.etag } } })
  } else {
    await peopleApi(account, `${group}?deleteContacts=false`, { method: 'DELETE' })
    labelDeleted(account.id, group)
  }
  forget(account.id)
  log.info(rename ? 'contacts: renamed a label' : 'contacts: deleted a label', { account: account.id })
}

/** Adds someone to a Google label (saving them as a contact first if needed) or removes an address from it. */
export async function changeGoogleGroup(account: Account, group: string, { add, remove }: { add?: { address: string; name?: string }; remove?: string }) {
  if (add) {
    const address = String(add.address).trim().toLowerCase()
    let [contact] = await contactsWith(account, address)
    if (!contact) {
      const name = String(add.name ?? '').trim()
      const made = await peopleApi(account, 'people:createContact?personFields=names,emailAddresses', {
        method: 'POST',
        body: { ...(name && { names: [{ unstructuredName: name }] }), emailAddresses: [{ value: address }] },
      })
      contact = made.resourceName
    }
    await peopleApi(account, `${group}/members:modify`, { method: 'POST', body: { resourceNamesToAdd: [contact] } })
  }
  if (remove) {
    const contacts = await contactsWith(account, String(remove).trim().toLowerCase())
    if (contacts.length) await peopleApi(account, `${group}/members:modify`, { method: 'POST', body: { resourceNamesToRemove: contacts } })
  }
  forget(account.id)
  log.info('contacts: changed who is in a label', { account: account.id })
}
