import { getAccount, listAccounts } from '../accounts/accounts.ts'
import type { Account } from '../accounts/accounts.ts'
import * as addressBooks from './addressbooks.ts'
import { needsAccess } from '../accounts/apis.ts'
import { doer, say, told, wait } from './writing.ts'
import { CONTACTS_WRITE_SCOPE } from '../accounts/graph.ts'
import * as log from '../log.ts'
import { isAddress } from '../mail/addresses.ts'
import { accessToken, GOOGLE_CONTACTS_WRITE_SCOPE, hasScope } from '../accounts/oauth.ts'
import { forget, labelDeleted, recordAt, savedContacts } from './pictures.ts'
import { applied, contentOf, editsOf, fingerprint } from './duplicates.ts'
import type { Content } from './duplicates.ts'
import type { Place } from './pictures.ts'
import { cleanDetails, detailsRefusal } from './details.ts'
import type { ContactDetails } from './details.ts'
import { GOOGLE_DETAILS, googleFields, outlookFields } from './contactfields.ts'
import { nameParts, pictureFrom } from './vcard.ts'
import type { Picture } from './vcard.ts'
import { phrase, t } from '../words.ts'

// Save to contacts: adds someone you have mail with as a new contact in a Google account's contacts or a Microsoft
// account's Outlook, so the phone's address book has them too. Writes name, address and, where known, organisation.
// Edit contact changes a saved contact's name, organisation, title and addresses in place; only a merge of duplicates
// (merge.ts) deletes contacts, through the same queue. Each account grants save and edit separately (the `save-contacts`
// permission in oauth.ts), which signing in doesn't request. A CardDAV address book (addressbooks.ts) also takes a new
// card, in its first writable address book. Password accounts have no contacts of their own.

const NO_GOOGLE = phrase('Google hasn’t allowed Dispatch to add to this account’s contacts.')
const NO_MICROSOFT = phrase('Microsoft hasn’t allowed Dispatch to add to this account’s contacts.')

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
type EditAction = SaveAction & { title: string; addresses: string[]; details?: ContactDetails; remove?: Place[]; picture?: Picture; after?: number; merge?: string; link?: string; was?: Content; at?: string }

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
  if (inBook(account)) {
    if (!addressBooks.list().some((b) => b.id === account.book)) throw new Error(t('That address book is no longer there.'))
  } else if (account.kind !== 'google' && account.kind !== 'microsoft') throw new Error(t('Only Google and Microsoft accounts have contacts Dispatch can add to.'))
  // Someone saved in any account counts as saved; a second contact would only be a duplicate to merge.
  if ((await savedContacts()).has(address)) throw new Error(t('{name} is among your contacts already.', { name: name || address }))
  if (!inBook(account)) {
    if (account.kind === 'google' && !(await hasScope(account, GOOGLE_CONTACTS_WRITE_SCOPE))) throw needsAccess('google', NO_GOOGLE, 'save-contacts')
    if (account.kind === 'microsoft') await outlookToken(account)
  }
  const place: Place = inBook(account) ? { book: account.book } : { account: account.id }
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
    const account = getAccount(place.account!)
    await (account.kind === 'google' ? googleContact : outlookContact)(account, { address, name, organization })
    // The cached contacts are stale now; People and the panel re-read them.
    forget(account.id)
    log.info('contacts: saved someone', { account: account.id })
  },
  refused: (action, error) => say(t('Could not save {name} to {place}: {error}', { name: action.name || action.address, place: nameOf(action.place), error: error.message })),
})

// Outlook's limits per contact: three addresses, one mobile, two home and two work numbers, one postal address of each
// kind and one website.
const OUTLOOK_ADDRESSES = 3
const OUTLOOK_PHONES = { mobile: 1, home: 2, work: 2, other: 0 }

/** The reason Outlook can't store `details` as given, or null. */
function outlookRefusal({ phones, places, websites }: ContactDetails) {
  if (Object.entries(OUTLOOK_PHONES).some(([kind, most]) => phones.filter((p) => p.kind === kind).length > most)) return t('Outlook keeps one mobile number, two home and two work numbers for a contact.')
  if (new Set(places.map((p) => p.kind)).size < places.length) return t('Outlook keeps one home, one work and one other address for a contact.')
  if (websites.length > 1) return t('Outlook keeps one website for a contact.')
  return null
}

/**
 * Queues a change to the saved contact with `address`: name, organisation, title, addresses (first is the main one) and,
 * if given, `details` (details.ts), written where the contact is stored. An address belonging to another contact is
 * refused; merging duplicates is the provider's job.
 */
export async function editContact(address: string, fields: { name?: string; organization?: string; title?: string; addresses?: string[]; details?: Partial<ContactDetails> }) {
  address = String(address ?? '').trim().toLowerCase()
  const name = String(fields.name ?? '').trim()
  const organization = String(fields.organization ?? '').trim()
  const title = String(fields.title ?? '').trim()
  const addresses = [...new Set((fields.addresses ?? []).map((a) => String(a).trim().toLowerCase()).filter(Boolean))]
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
  wait({ kind: 'edit', line: lineOf(contact.place), place: contact.place, address, name, organization, title, addresses, ...(details && { details }) })
  told()
}

/** Throws if contacts in `place` can't be changed: a missing permission (which the window can request), or `addresses` or `details` that exceed Outlook's limits. */
export async function mayChange(place: Place, { addresses = [], details }: { addresses?: string[]; details?: ContactDetails } = {}) {
  if (!place.account) return
  const account = getAccount(place.account)
  // Tags the error with the account, so the window can ask it to sign in again.
  const whose = (error: Error) => Object.assign(error, { accountId: account.id })
  if (account.kind === 'google' && !(await hasScope(account, GOOGLE_CONTACTS_WRITE_SCOPE))) throw whose(needsAccess('google', NO_GOOGLE, 'save-contacts'))
  if (account.kind === 'microsoft') {
    if (addresses.length > OUTLOOK_ADDRESSES) throw new Error(t('Outlook keeps three addresses for a contact.'))
    const refusal = details && outlookRefusal(details)
    if (refusal) throw new Error(refusal)
    await outlookToken(account).catch((error) => Promise.reject(error.access ? whose(error) : error))
  }
}

doer<EditAction>('edit', {
  where: (action) => nameOf(action.place),
  async run({ place, address, remove = [], picture, after, merge, link, was, at, ...fields }) {
    await change(place, address, was ? await onTopOf(place, was, fields, at ?? null) : fields)
    if (picture) await setPicture(place, picture)
    for (const gone of remove) await deleteContact(gone, place)
  },
  refused: (action, error) =>
    say(t(action.merge ? 'Could not merge {name} in {place}: {error}' : action.link ? 'Could not keep {name} in sync in {place}: {error}' : 'Could not change {name} in {place}: {error}', { name: action.name || action.address, place: nameOf(action.place), error: error.message })),
})

type Fields = Pick<EditAction, 'name' | 'organization' | 'title' | 'addresses' | 'details'>

/**
 * The `fields` to write to the contact at `place`, computed at `at` while it held `before`. Returned unchanged if the
 * contact still holds `before`; otherwise applied field by field to its current content, so a change made meanwhile
 * (on a phone, say) is kept, and wins when both changed one field unless the provider dates it earlier.
 */
async function onTopOf(place: Place, before: Content, fields: Fields, at: string | null): Promise<Fields> {
  const now = await recordAt(place)
  if (!now || fingerprint({ ...now, photo: before.photo }) === fingerprint(before)) return fields
  const wanted = { ...before, name: fields.name, organization: fields.organization || null, title: fields.title || null, addresses: fields.addresses, details: fields.details ?? before.details }
  const made = applied(contentOf(now), [editsOf(before, wanted, at), editsOf(before, contentOf(now), now.updated ?? new Date().toISOString())])
  log.info('contacts: kept a change made meanwhile to a contact a change waited for')
  return { name: made.name, organization: made.organization ?? '', title: made.title ?? '', addresses: made.addresses, details: made.details }
}

/** Writes `fields` to the contact at `place`; a contact whose id isn't known yet (read before it was saved) is found by `address`. */
async function change(place: Place, address: string, fields: Fields) {
  if (place.book) return addressBooks.editContact(place.book, address, fields, place.contact)
  const account = getAccount(place.account!)
  const contact = place.contact ?? (account.kind === 'google' ? (await contactsWith(account, address))[0] : await outlookContactWith(account, address))
  if (!contact) throw new Error(t('{name} is no longer among the contacts there.', { name: address }))
  await (account.kind === 'google' ? googleEdit : outlookEdit)(account, contact, fields)
  forget(account.id)
  log.info('contacts: changed someone', { account: account.id })
}

/** Deletes the contact at `place` after adding the contact at `into` (same account or book) to its groups; a contact that is already gone counts as deleted. */
async function deleteContact(place: Place, into: Place) {
  if (place.book) return addressBooks.deleteContact(place.book, place.contact!, into.contact!)
  const account = getAccount(place.account!)
  const contact = place.contact!
  const gone = (error: { status?: number }) => {
    if (error.status !== 404) throw error
  }
  if (account.kind === 'google') {
    const person = await googleWrite(account, `${contact}?personFields=memberships`).catch((error) => (gone(error), {}))
    const labels: string[] = (person.memberships ?? []).map((m: { contactGroupMembership?: { contactGroupResourceName?: string } }) => m.contactGroupMembership?.contactGroupResourceName).filter((g: string | undefined) => g && g !== 'contactGroups/myContacts')
    for (const label of labels) await googleWrite(account, `${label}/members:modify`, { method: 'POST', body: JSON.stringify({ resourceNamesToAdd: [into.contact] }) })
    await googleWrite(account, `${contact}:deleteContact`, { method: 'DELETE' }).catch(gone)
  } else await outlookContacts(account, `/${encodeURIComponent(contact)}`, { method: 'DELETE' }).catch(gone)
  forget(account.id)
  log.info('contacts: deleted a duplicate', { account: account.id })
}

/** The picture of the contact at `place`, or null. */
export async function contactPicture(place: Place): Promise<Picture | null> {
  if (place.book) return addressBooks.cardPicture(place.book, place.contact!)
  const account = getAccount(place.account!)
  if (account.kind === 'google') {
    const url = (await googleWrite(account, `${place.contact}?personFields=photos`)).photos?.find((p: { default?: boolean }) => !p.default)?.url
    return url ? pictureFrom(await fetch(url)) : null
  }
  return pictureFrom(await fetch(`https://graph.microsoft.com/v1.0/me/contacts/${encodeURIComponent(place.contact!)}/photo/$value`, { headers: { authorization: `Bearer ${await outlookToken(account)}` } }))
}

async function setPicture(place: Place, picture: Picture) {
  if (place.book) return addressBooks.setCardPicture(place.book, place.contact!, picture)
  const account = getAccount(place.account!)
  if (account.kind === 'google') await googleWrite(account, `${place.contact}:updateContactPhoto`, { method: 'PATCH', body: JSON.stringify({ photoBytes: picture.data }) })
  else {
    const response = await fetch(`https://graph.microsoft.com/v1.0/me/contacts/${encodeURIComponent(place.contact!)}/photo/$value`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${await outlookToken(account)}`, 'content-type': picture.type },
      body: Buffer.from(picture.data, 'base64'),
    })
    if (!response.ok) throw Object.assign(new Error(t('{name} answered {status}.', { name: 'Microsoft', status: response.status })), { status: response.status })
  }
  forget(account.id)
}

/** Google People API `people:updateContact`. Existing addresses keep their type, the organisation keeps its department, and unchanged phones, postal addresses and websites keep Google's form. */
async function googleEdit(account: Account, contact: string, { name, organization, title, addresses, details }: Pick<EditAction, 'name' | 'organization' | 'title' | 'addresses' | 'details'>) {
  const person = await googleWrite(account, `${contact}?personFields=names,emailAddresses,organizations,${GOOGLE_DETAILS}`)
  const bare = ({ metadata, ...rest }: { metadata?: unknown; [field: string]: unknown }) => rest
  const [org = {}, ...orgs] = (person.organizations ?? []).map(bare)
  const names = person.names?.[0]?.displayName === name ? person.names.map(bare) : name ? [{ unstructuredName: name }] : []
  await googleWrite(account, `${contact}:updateContact?updatePersonFields=names,emailAddresses,organizations${details ? `,${GOOGLE_DETAILS}` : ''}`, {
    method: 'PATCH',
    body: JSON.stringify({
      etag: person.etag,
      names,
      emailAddresses: addresses.map((a) => bare(person.emailAddresses?.find((e: { value?: string }) => e.value?.toLowerCase() === a) ?? { value: a })),
      organizations: organization || title || org.department ? [{ ...org, name: organization, title }, ...orgs] : orgs,
      ...(details && googleFields(person, details)),
    }),
  })
}

/** Microsoft Graph `PATCH /me/contacts/{id}`; a changed name is also split into given name and surname. */
async function outlookEdit(account: Account, contact: string, { name, organization, title, addresses, details }: Pick<EditAction, 'name' | 'organization' | 'title' | 'addresses' | 'details'>) {
  const path = `/${encodeURIComponent(contact)}`
  const current = await outlookContacts(account, `${path}?$select=displayName`)
  const { given, family } = nameParts(name)
  const names = current.displayName === name ? {} : { displayName: name, givenName: given, surname: family }
  await outlookContacts(account, path, {
    method: 'PATCH',
    body: JSON.stringify({ ...names, companyName: organization, jobTitle: title, emailAddresses: addresses.map((address) => ({ address, name })), ...(details && outlookFields(details)) }),
  })
}

/** The id of the Outlook contact with `address`, or undefined. */
async function outlookContactWith(account: Account, address: string) {
  const filter = encodeURIComponent(`emailAddresses/any(a:a/address eq '${address.replace(/'/g, "''")}')`)
  return (await outlookContacts(account, `?$filter=${filter}&$select=id`)).value?.[0]?.id
}

/** Calls Graph's `/me/contacts` with a token that may write contacts. */
async function outlookContacts(account: Account, path: string, init: RequestInit = {}) {
  const response = await fetch(`https://graph.microsoft.com/v1.0/me/contacts${path}`, {
    ...init,
    headers: { authorization: `Bearer ${await outlookToken(account)}`, ...(init.body && { 'content-type': 'application/json' }) },
  })
  const answer = await response.json().catch(() => ({}))
  if (response.ok) return answer
  if (response.status === 403) throw needsAccess('microsoft', answer.error?.message ?? NO_MICROSOFT, 'save-contacts')
  throw Object.assign(new Error(answer.error?.message ?? t('{name} answered {status}.', { name: 'Microsoft', status: response.status })), { status: response.status })
}

/** A token that may write Outlook contacts; throws a permission request when the account hasn't granted it. */
const outlookToken = (account: Account) =>
  accessToken(account, CONTACTS_WRITE_SCOPE).catch((error) => {
    throw /AADSTS\d+/.test(error.message) ? needsAccess('microsoft', NO_MICROSOFT, 'save-contacts') : error
  })

/** Google People API `people:createContact`. */
async function googleContact(account: Account, { address, name, organization }: Pick<SaveAction, 'address' | 'name' | 'organization'>) {
  if (!(await hasScope(account, GOOGLE_CONTACTS_WRITE_SCOPE))) throw needsAccess('google', NO_GOOGLE, 'save-contacts')
  const response = await fetch('https://people.googleapis.com/v1/people:createContact?personFields=names,emailAddresses,organizations', {
    method: 'POST',
    headers: { authorization: `Bearer ${await accessToken(account)}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      ...(name && { names: [{ unstructuredName: name }] }),
      emailAddresses: [{ value: address }],
      ...(organization && { organizations: [{ name: organization }] }),
    }),
  })
  const answer = await response.json().catch(() => ({}))
  if (response.ok) return
  if (answer.error?.details?.some((d: { reason?: string }) => d.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT')) throw needsAccess('google', NO_GOOGLE, 'save-contacts')
  throw new Error(answer.error?.message ?? t('{name} answered {status}.', { name: 'Google', status: response.status }))
}

/** Microsoft Graph `POST /me/contacts`. Outlook displays given name and surname, so the name is split too. */
async function outlookContact(account: Account, { address, name, organization }: Pick<SaveAction, 'address' | 'name' | 'organization'>) {
  const { given, family } = nameParts(name)
  await outlookContacts(account, '', {
    method: 'POST',
    body: JSON.stringify({
      ...(name && { displayName: name, givenName: given, ...(family && { surname: family }) }),
      emailAddresses: [{ address, ...(name && { name }) }],
      ...(organization && { companyName: organization }),
    }),
  })
}

/*
 * Contact group writes: Google labels, made and changed with the same permission as Save to contacts. Someone added to
 * a label who isn't a contact yet is saved as one first, since a label holds only contacts.
 */

/** Calls Google's People API with a token that may write contacts. */
async function googleWrite(account: Account, path: string, init: RequestInit = {}) {
  if (!(await hasScope(account, GOOGLE_CONTACTS_WRITE_SCOPE))) throw needsAccess('google', NO_GOOGLE, 'save-contacts')
  const response = await fetch(`https://people.googleapis.com/v1/${path}`, {
    ...init,
    headers: { authorization: `Bearer ${await accessToken(account)}`, ...(init.body && { 'content-type': 'application/json' }) },
  })
  const answer = await response.json().catch(() => ({}))
  if (response.ok) return answer
  if (answer.error?.details?.some((d: { reason?: string }) => d.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT')) throw needsAccess('google', NO_GOOGLE, 'save-contacts')
  throw Object.assign(new Error(answer.error?.message ?? `Google answered ${response.status}.`), { status: response.status })
}

/** Creates an empty label in a Google account; returns its resource name, the group id. */
export async function newGoogleGroup(account: Account, name: string) {
  const made = await googleWrite(account, 'contactGroups', { method: 'POST', body: JSON.stringify({ contactGroup: { name } }) })
  forget(account.id)
  log.info('contacts: made a label', { account: account.id })
  return made.resourceName
}

/** Renames a Google label, or deletes it when `rename` is empty; its contacts are kept. */
export async function changeGoogleLabel(account: Account, group: string, { rename }: { rename?: string | null }) {
  if (rename) {
    const label = await googleWrite(account, group)
    await googleWrite(account, group, { method: 'PUT', body: JSON.stringify({ contactGroup: { name: rename, etag: label.etag } }) })
  } else {
    // A 404 means it was just deleted already.
    await googleWrite(account, `${group}?deleteContacts=false`, { method: 'DELETE' }).catch((error) => {
      if (error.status !== 404) throw error
    })
    labelDeleted(account.id, group)
  }
  forget(account.id)
  log.info(rename ? 'contacts: renamed a label' : 'contacts: deleted a label', { account: account.id })
}

/** The resource names of the account's contacts with `address`. */
async function contactsWith(account: Account, address: string) {
  const found: string[] = []
  let pageToken = ''
  do {
    const page = await googleWrite(account, `people/me/connections?personFields=emailAddresses&pageSize=1000${pageToken && `&pageToken=${encodeURIComponent(pageToken)}`}`)
    for (const person of page.connections ?? []) if (person.emailAddresses?.some((e: { value?: string }) => e.value?.toLowerCase() === address)) found.push(person.resourceName)
    pageToken = page.nextPageToken ?? ''
  } while (pageToken)
  return found
}

/** Adds someone to a Google label (saving them as a contact first if needed) or removes an address from it. */
export async function changeGoogleGroup(account: Account, group: string, { add, remove }: { add?: { address: string; name?: string }; remove?: string }) {
  if (add) {
    const address = String(add.address).trim().toLowerCase()
    let [contact] = await contactsWith(account, address)
    if (!contact) {
      const name = String(add.name ?? '').trim()
      const made = await googleWrite(account, 'people:createContact?personFields=names,emailAddresses', {
        method: 'POST',
        body: JSON.stringify({ ...(name && { names: [{ unstructuredName: name }] }), emailAddresses: [{ value: address }] }),
      })
      contact = made.resourceName
    }
    await googleWrite(account, `${group}/members:modify`, { method: 'POST', body: JSON.stringify({ resourceNamesToAdd: [contact] }) })
  }
  if (remove) {
    const contacts = await contactsWith(account, String(remove).trim().toLowerCase())
    if (contacts.length) await googleWrite(account, `${group}/members:modify`, { method: 'POST', body: JSON.stringify({ resourceNamesToRemove: contacts }) })
  }
  forget(account.id)
  log.info('contacts: changed who is in a label', { account: account.id })
}
