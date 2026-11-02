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

// Save to contacts: someone you have mail with, added as a new contact to a Google account's contacts or a Microsoft
// account's Outlook, so the address book your phone uses has them too. It writes their name, their address and, where
// Dispatch knows it, their organisation. Edit contact changes a saved one's name, organisation, title and addresses where
// it is kept; only a merge of duplicates (merge.ts) deletes contacts, through the same queue. Each account allows both apart (the
// `save-contacts` permission in oauth.js), which signing in doesn't ask for. A CardDAV address book (addressbooks.js) takes
// them too, as a new card in its first address book that may be written to. Password accounts have no contacts of their own.

const NO_GOOGLE = phrase('Google hasn’t allowed Dispatch to add to this account’s contacts.')
const NO_MICROSOFT = phrase('Microsoft hasn’t allowed Dispatch to add to this account’s contacts.')

/*
 * Saving, and contact groups (groups.js), are copy-first (see COPY-FIRST.md): checked, then shown at once as what waits in
 * writing.ts's queue, laid over what the address books have, and done at the provider behind, in order for each account
 * or address book (`lineOf`). `place` is { account } or { book }, by ID.
 */

/** What a contact is saved to: an account, or `{ book }`, a CardDAV address book. */
type Target = Account | { book: string }
const inBook = (target: Target): target is { book: string } => Boolean((target as { book?: string }).book)
type SaveAction = { place: Place; address: string; name: string; organization: string }
// A merge's (merge.ts): `remove`, the contacts it deletes once this one has what they held, which hand it their groups;
// `picture`, one this contact is given; `after`, when the queue may begin on it, as it is held back for Undo; `merge`, its ID.
// `link`, the link (links.ts) a merge or a change to a linked copy keeps in sync. `was`, what the contact held when the
// change was worked out, at `at`, an ISO time, to keep what is changed in it meanwhile (`onTopOf`).
type EditAction = SaveAction & { title: string; addresses: string[]; details?: ContactDetails; remove?: Place[]; picture?: Picture; after?: number; merge?: string; link?: string; was?: Content; at?: string }

/** The line of writing.ts's queue a place's changes wait on. */
export const lineOf = (place: Place) => (place.book ? `contacts book ${place.book}` : `contacts account ${place.account}`)

/** A place by name, as a notice says it: the account's address, or the address book's name. */
export const nameOf = (place: Place) => (place.book ? (addressBooks.list().find((b) => b.id === place.book)?.name ?? '') : (listAccounts().find((a: Account) => a.id === place.account)?.email ?? ''))

/**
 * Adds whoever has `address` to the account's contacts, or to the address book `{ book }` names, as `name` at `organization`,
 * unless they are saved already. A permission the account hasn't given is asked for at once, by what it throws.
 */
export async function saveContact(account: Target, { address, name = '', organization = '' }: { address: string; name?: string; organization?: string }) {
  address = String(address ?? '').trim().toLowerCase()
  name = String(name ?? '').trim()
  organization = String(organization ?? '').trim()
  if (!isAddress(address)) throw new Error(t('That isn’t an address to save.'))
  if (inBook(account)) {
    if (!addressBooks.list().some((b) => b.id === account.book)) throw new Error(t('That address book is no longer there.'))
  } else if (account.kind !== 'google' && account.kind !== 'microsoft') throw new Error(t('Only Google and Microsoft accounts have contacts Dispatch can add to.'))
  // Someone saved in any account is saved: a second contact would only be a duplicate to merge.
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
    // What the accounts' contacts were read as is out of date; People and the panel read them again.
    forget(account.id)
    log.info('contacts: saved someone', { account: account.id })
  },
  refused: (action, error) => say(t('Could not save {name} to {place}: {error}', { name: action.name || action.address, place: nameOf(action.place), error: error.message })),
})

// Outlook keeps three addresses for a contact, one mobile number, two home and two work numbers, one postal address of
// each kind and one website.
const OUTLOOK_ADDRESSES = 3
const OUTLOOK_PHONES = { mobile: 1, home: 2, work: 2, other: 0 }

/**
 * Why Outlook would not keep `details` as they are, or null.
 */
function outlookRefusal({ phones, places, websites }: ContactDetails) {
  if (Object.entries(OUTLOOK_PHONES).some(([kind, most]) => phones.filter((p) => p.kind === kind).length > most)) return t('Outlook keeps one mobile number, two home and two work numbers for a contact.')
  if (new Set(places.map((p) => p.kind)).size < places.length) return t('Outlook keeps one home, one work and one other address for a contact.')
  if (websites.length > 1) return t('Outlook keeps one website for a contact.')
  return null
}

/**
 * Changes the saved contact with `address`: its name, organisation, title and addresses, the first its main one, and,
 * where given, its `details` (details.ts), where it is kept (`place` as pictures.ts reads it). An address that is another
 * contact's is refused, as two contacts of one person are for the provider to merge.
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

/**
 * Throws what stops contacts in `place` from being changed, with the permission to ask for, or what the provider would
 * not keep of `addresses` and `details`: Outlook's limits.
 */
export async function mayChange(place: Place, { addresses = [], details }: { addresses?: string[]; details?: ContactDetails } = {}) {
  if (!place.account) return
  const account = getAccount(place.account)
  // Which account asks, for the window to ask it to sign in again.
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
 * `fields` to write to the contact at `place`, worked out at `at` while it held `was`: as they are, where it holds the same
 * still; else made to it as it is now, field by field, so a change made to it meanwhile, on a phone, stays, and wins
 * where both gave one field anew, unless its provider says it was made before.
 */
async function onTopOf(place: Place, was: Content, fields: Fields, at: string | null): Promise<Fields> {
  const now = await recordAt(place)
  if (!now || fingerprint({ ...now, photo: was.photo }) === fingerprint(was)) return fields
  const wanted = { ...was, name: fields.name, organization: fields.organization || null, title: fields.title || null, addresses: fields.addresses, details: fields.details ?? was.details }
  const made = applied(contentOf(now), [editsOf(was, wanted, at), editsOf(was, contentOf(now), now.updated ?? new Date().toISOString())])
  log.info('contacts: kept a change made meanwhile to a contact a change waited for')
  return { name: made.name, organization: made.organization ?? '', title: made.title ?? '', addresses: made.addresses, details: made.details }
}

/** Writes `fields` to the contact kept at `place`, found by its address where the contacts were read before it was saved. */
async function change(place: Place, address: string, fields: Fields) {
  if (place.book) return addressBooks.editContact(place.book, address, fields, place.contact)
  const account = getAccount(place.account!)
  const contact = place.contact ?? (account.kind === 'google' ? (await contactsWith(account, address))[0] : await outlookContactWith(account, address))
  if (!contact) throw new Error(t('{name} is no longer among the contacts there.', { name: address }))
  await (account.kind === 'google' ? googleEdit : outlookEdit)(account, contact, fields)
  forget(account.id)
  log.info('contacts: changed someone', { account: account.id })
}

/**
 * Deletes the contact kept at `place`, once the contact at `into`, in the same account or address book, is in the groups
 * it was in; one that is gone already is deleted.
 */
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

/** The picture of the contact kept at `place`, or null for none. */
export async function contactPicture(place: Place): Promise<Picture | null> {
  if (place.book) return addressBooks.cardPicture(place.book, place.contact!)
  const account = getAccount(place.account!)
  if (account.kind === 'google') {
    const url = (await googleWrite(account, `${place.contact}?personFields=photos`)).photos?.find((p: { default?: boolean }) => !p.default)?.url
    return url ? pictureFrom(await fetch(url)) : null
  }
  return pictureFrom(await fetch(`https://graph.microsoft.com/v1.0/me/contacts/${encodeURIComponent(place.contact!)}/photo/$value`, { headers: { authorization: `Bearer ${await outlookToken(account)}` } }))
}

/** Gives the contact kept at `place` the picture. */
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

/**
 * Google's People API, `people:updateContact`: an address it had keeps its type, an organisation its department, and a
 * phone number, postal address or website that stays the same keeps what Google has of it.
 */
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

/** Microsoft Graph, `PATCH /me/contacts/{id}`, a name it changes split as Outlook shows it. */
async function outlookEdit(account: Account, contact: string, { name, organization, title, addresses, details }: Pick<EditAction, 'name' | 'organization' | 'title' | 'addresses' | 'details'>) {
  const path = `/${encodeURIComponent(contact)}`
  const was = await outlookContacts(account, `${path}?$select=displayName`)
  const { given, family } = nameParts(name)
  const names = was.displayName === name ? {} : { displayName: name, givenName: given, surname: family }
  await outlookContacts(account, path, {
    method: 'PATCH',
    body: JSON.stringify({ ...names, companyName: organization, jobTitle: title, emailAddresses: addresses.map((address) => ({ address, name })), ...(details && outlookFields(details)) }),
  })
}

/** The ID of the Outlook contact with `address`, or undefined. */
async function outlookContactWith(account: Account, address: string) {
  const filter = encodeURIComponent(`emailAddresses/any(a:a/address eq '${address.replace(/'/g, "''")}')`)
  return (await outlookContacts(account, `?$filter=${filter}&$select=id`)).value?.[0]?.id
}

/** Asks Graph's `/me/contacts`, with the permission to change them. */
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

/** A token that may write Outlook's contacts, or what asks for the permission. */
const outlookToken = (account: Account) =>
  accessToken(account, CONTACTS_WRITE_SCOPE).catch((error) => {
    throw /AADSTS\d+/.test(error.message) ? needsAccess('microsoft', NO_MICROSOFT, 'save-contacts') : error
  })

/** Google's People API, `people:createContact`. */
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

/** Microsoft Graph, `POST /me/contacts`; Outlook shows a contact by its given name and surname, so the name is split too. */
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
 * Contact groups written: a Google account's labels, made and changed with the same permission as Save to contacts.
 * Someone put in a label who isn't a contact yet is saved as one first, as a label holds only contacts.
 */

/** Asks Google's People API, with the permission to change contacts. */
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

/** A new label of no one yet in a Google account's contacts; returns its ID, as contact groups give it. */
export async function newGoogleGroup(account: Account, name: string) {
  const made = await googleWrite(account, 'contactGroups', { method: 'POST', body: JSON.stringify({ contactGroup: { name } }) })
  forget(account.id)
  log.info('contacts: made a label', { account: account.id })
  return made.resourceName
}

/** A Google label named `rename`, or deleted, the contacts in it kept. */
export async function changeGoogleLabel(account: Account, group: string, { rename }: { rename?: string | null }) {
  if (rename) {
    const label = await googleWrite(account, group)
    await googleWrite(account, group, { method: 'PUT', body: JSON.stringify({ contactGroup: { name: rename, etag: label.etag } }) })
  } else {
    // One already gone, deleted a moment before, is deleted.
    await googleWrite(account, `${group}?deleteContacts=false`, { method: 'DELETE' }).catch((error) => {
      if (error.status !== 404) throw error
    })
    labelDeleted(account.id, group)
  }
  forget(account.id)
  log.info(rename ? 'contacts: renamed a label' : 'contacts: deleted a label', { account: account.id })
}

/** The account's contacts with `address`, by Google's names for them. */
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

/**
 * Puts someone in a Google label (`add`, { address, name }), saving them as a contact first if they aren't one, or takes
 * whoever has an address out of it (`remove`).
 */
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
