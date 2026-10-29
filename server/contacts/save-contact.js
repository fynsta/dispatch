import { getAccount, listAccounts } from '../accounts/accounts.js'
import * as addressBooks from './addressbooks.js'
import { needsAccess } from '../accounts/apis.js'
import { doer, say, told, wait } from './writing.js'
import { CONTACTS_WRITE_SCOPE } from '../accounts/graph.js'
import * as log from '../log.js'
import { isAddress } from '../mail/addresses.js'
import { accessToken, GOOGLE_CONTACTS_WRITE_SCOPE, hasScope } from '../accounts/oauth.js'
import { forget, savedContacts } from './pictures.js'
import { phrase, t } from '../words.js'

// Save to contacts: someone you have mail with, added as a new contact to a Google account's contacts or a Microsoft
// account's Outlook, so the address book your phone uses has them too. It writes their name, their address and, where
// Dispatch knows it, their organisation, and never changes or deletes a contact. Each account allows it apart (the
// `save-contacts` permission in oauth.js), which signing in doesn't ask for. A CardDAV address book (addressbooks.js) takes
// them too, as a new card in its first address book that may be written to. Password accounts have no contacts of their own.

const NO_GOOGLE = phrase('Google hasn’t allowed Dispatch to add to this account’s contacts.')
const NO_MICROSOFT = phrase('Microsoft hasn’t allowed Dispatch to add to this account’s contacts.')

/*
 * Saving, and contact groups (groups.js), are copy-first (see COPY-FIRST.md): checked, then shown at once as what waits in
 * writing.js's queue, laid over what the address books have, and done at the provider behind, in order for each account
 * or address book (`lineOf`). `place` is { account } or { book }, by ID.
 */

/** The line of writing.js's queue a place's changes wait on. */
export const lineOf = (place) => (place.book ? `contacts book ${place.book}` : `contacts account ${place.account}`)

/** A place by name, as a notice says it: the account's address, or the address book's name. */
export const nameOf = (place) => (place.book ? (addressBooks.list().find((b) => b.id === place.book)?.name ?? '') : (listAccounts().find((a) => a.id === place.account)?.email ?? ''))

/**
 * Adds whoever has `address` to the account's contacts, or to the address book `{ book }` names, as `name` at `organization`,
 * unless they are saved already. A permission the account hasn't given is asked for at once, by what it throws.
 */
export async function saveContact(account, { address, name = '', organization = '' }) {
  address = String(address ?? '').trim().toLowerCase()
  name = String(name ?? '').trim()
  organization = String(organization ?? '').trim()
  if (!isAddress(address)) throw new Error(t('That isn’t an address to save.'))
  if (!account.book && account.kind !== 'google' && account.kind !== 'microsoft') throw new Error(t('Only Google and Microsoft accounts have contacts Dispatch can add to.'))
  if (account.book && !addressBooks.list().some((b) => b.id === account.book)) throw new Error(t('That address book is no longer there.'))
  // Someone saved in any account is saved: a second contact would only be a duplicate to merge.
  if ((await savedContacts()).has(address)) throw new Error(t('{name} is among your contacts already.', { name: name || address }))
  if (account.kind === 'google' && !(await hasScope(account, GOOGLE_CONTACTS_WRITE_SCOPE))) throw needsAccess('google', NO_GOOGLE, 'save-contacts')
  if (account.kind === 'microsoft') await outlookToken(account)
  wait({ kind: 'save', line: lineOf(account.book ? account : { account: account.id }), place: account.book ? { book: account.book } : { account: account.id }, address, name, organization })
  told()
}

doer('save', {
  where: (action) => nameOf(action.place),
  async run({ place, address, name, organization }) {
    if (place.book) {
      await addressBooks.addContact(place.book, { address, name, organization })
      log.info('contacts: saved someone to an address book')
      return
    }
    const account = getAccount(place.account)
    await (account.kind === 'google' ? googleContact : outlookContact)(account, { address, name, organization })
    // What the accounts' contacts were read as is out of date; People and the panel read them again.
    forget(account.id)
    log.info('contacts: saved someone', { account: account.id })
  },
  refused: (action, error) => say(t('Could not save {name} to {place}: {error}', { name: action.name || action.address, place: nameOf(action.place), error: error.message })),
})

/** A token that may write Outlook's contacts, or what asks for the permission. */
const outlookToken = (account) =>
  accessToken(account, CONTACTS_WRITE_SCOPE).catch((error) => {
    throw /AADSTS\d+/.test(error.message) ? needsAccess('microsoft', NO_MICROSOFT, 'save-contacts') : error
  })

/** Google's People API, `people:createContact`. */
async function googleContact(account, { address, name, organization }) {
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
  if (answer.error?.details?.some((d) => d.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT')) throw needsAccess('google', NO_GOOGLE, 'save-contacts')
  throw new Error(answer.error?.message ?? t('{name} answered {status}.', { name: 'Google', status: response.status }))
}

/** Microsoft Graph, `POST /me/contacts`; Outlook shows a contact by its given name and surname, so the name is split too. */
async function outlookContact(account, { address, name, organization }) {
  const token = await outlookToken(account)
  const [given, ...rest] = name.split(/\s+/).filter(Boolean)
  const response = await fetch('https://graph.microsoft.com/v1.0/me/contacts', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      ...(name && { displayName: name, givenName: given, ...(rest.length && { surname: rest.join(' ') }) }),
      emailAddresses: [{ address, ...(name && { name }) }],
      ...(organization && { companyName: organization }),
    }),
  })
  const answer = await response.json().catch(() => ({}))
  if (response.ok) return
  if (response.status === 403) throw needsAccess('microsoft', answer.error?.message ?? NO_MICROSOFT, 'save-contacts')
  throw new Error(answer.error?.message ?? t('{name} answered {status}.', { name: 'Microsoft', status: response.status }))
}

/*
 * Contact groups written: a Google account's labels, made and changed with the same permission as Save to contacts.
 * Someone put in a label who isn't a contact yet is saved as one first, as a label holds only contacts.
 */

/** Asks Google's People API, with the permission to change contacts. */
async function googleWrite(account, path, init = {}) {
  if (!(await hasScope(account, GOOGLE_CONTACTS_WRITE_SCOPE))) throw needsAccess('google', NO_GOOGLE, 'save-contacts')
  const response = await fetch(`https://people.googleapis.com/v1/${path}`, {
    ...init,
    headers: { authorization: `Bearer ${await accessToken(account)}`, ...(init.body && { 'content-type': 'application/json' }) },
  })
  const answer = await response.json().catch(() => ({}))
  if (response.ok) return answer
  if (answer.error?.details?.some((d) => d.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT')) throw needsAccess('google', NO_GOOGLE, 'save-contacts')
  throw new Error(answer.error?.message ?? `Google answered ${response.status}.`)
}

/** A new label of no one yet in a Google account's contacts; returns its ID, as contact groups give it. */
export async function newGoogleGroup(account, name) {
  const made = await googleWrite(account, 'contactGroups', { method: 'POST', body: JSON.stringify({ contactGroup: { name } }) })
  forget(account.id)
  log.info('contacts: made a label', { account: account.id })
  return made.resourceName
}

/** The account's contacts with `address`, by Google's names for them. */
async function contactsWith(account, address) {
  const found = []
  let pageToken = ''
  do {
    const page = await googleWrite(account, `people/me/connections?personFields=emailAddresses&pageSize=1000${pageToken && `&pageToken=${encodeURIComponent(pageToken)}`}`)
    for (const person of page.connections ?? []) if (person.emailAddresses?.some((e) => e.value?.toLowerCase() === address)) found.push(person.resourceName)
    pageToken = page.nextPageToken ?? ''
  } while (pageToken)
  return found
}

/**
 * Puts someone in a Google label (`add`, { address, name }), saving them as a contact first if they aren't one, or takes
 * whoever has an address out of it (`remove`).
 */
export async function changeGoogleGroup(account, group, { add, remove }) {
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
