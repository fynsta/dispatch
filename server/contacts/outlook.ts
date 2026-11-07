import type { Account } from '../accounts/accounts.ts'
import { askGraph, graphBytes, graphPages, graphToken, needsAccess } from '../accounts/apis.ts'
import type { Call } from '../accounts/apis.ts'
import { CONTACTS_SCOPE, CONTACTS_WRITE_SCOPE, graphUser, notConsented, PHOTO_SCOPE, PROFILE_SCOPE } from '../accounts/graph.ts'
import { accessToken } from '../accounts/oauth.ts'
import * as log from '../log.ts'
import { t } from '../text/words.ts'
import { labelIn, labelled } from './address-labels.ts'
import type { AddressLabels } from './address-labels.ts'
import { graphDelta } from './changes.ts'
import { OUTLOOK_DETAILS, outlookDetails, outlookFields } from './contactfields.ts'
import type { ContactDetails } from './details.ts'
import { recordId } from './duplicates.ts'
import type { ContactRecord } from './duplicates.ts'
import type { ContactSource, Fields, People, Profile, Unaddressed } from './sources.ts'
import { nameParts } from './vcard.ts'
import type { Photo, Picture } from './vcard.ts'
import { phrase } from '../text/i18n.ts'

// A Microsoft work account's people, from Graph: its Outlook contacts, read once the account grants Contacts.Read (which
// users can grant themselves), from every contact folder as Outlook lists them under Your contacts; and, one person at a
// time, its own and its colleagues' pictures and profiles. Graph serves pictures only with a ProfilePhoto.Read.All token
// and titles and departments only with User.Read.All. Signing in doesn't request either, so the admin approval mail
// needs never depends on them; an admin grants them separately, and until then people show initials and colleagues
// their domain. Writing contacts needs Contacts.ReadWrite, the `save-contacts` permission (oauth.ts).

const NO_MICROSOFT = phrase('Microsoft hasn’t allowed Dispatch to add to this account’s contacts.')
const refused = () => needsAccess('microsoft', NO_MICROSOFT, 'save-contacts')

// What reading each needs, and who can allow it.
const NEEDS = {
  people: { scope: CONTACTS_SCOPE, name: 'Contacts.Read', approver: 'signing in again' },
  pictures: { scope: PHOTO_SCOPE, name: 'ProfilePhoto.Read.All', approver: 'an admin' },
  profiles: { scope: PROFILE_SCOPE, name: 'User.Read.All', approver: 'an admin' },
}

/** Whether Microsoft issues the account a token for reading `what`; until it is allowed, Microsoft refuses with an AADSTS error. */
async function allows(account: Account, what: keyof typeof NEEDS) {
  const { scope, name, approver } = NEEDS[what]
  try {
    await accessToken(account, scope)
    return true
  } catch (error) {
    if (!notConsented(error)) throw error
    log.info(`pictures: no ${name} for this account, which ${approver} can allow`, { account: account.id })
    return false
  }
}

/** The account's Outlook contacts from its Contacts folder and all folders below it, with name, organisation, title and department per address. */
async function people(account: Account): Promise<People> {
  const page = (url: string) => askGraph(account, url, { scope: CONTACTS_SCOPE, headers: { prefer: 'odata.maxpagesize=500' } })
  const all = async (path: string) => (await graphPages(page, path)).items
  const fields = `id,displayName,emailAddresses,companyName,jobTitle,department,lastModifiedDateTime,${OUTLOOK_DETAILS}`
  // A folder's contacts via Graph's delta (changes.ts), which after the first read returns only changes; falls back to a
  // full listing where delta isn't supported.
  const inFolder = (id: string) =>
    graphDelta(account.id, id, `me/contactFolders/${encodeURIComponent(id)}/contacts/delta?$select=${fields}`, page).catch((error) => {
      if ([400, 404, 405, 501].includes(error.status)) return all(`me/contactFolders/${encodeURIComponent(id)}/contacts?$select=${fields}&$top=500`)
      throw error
    })
  // Delta works per folder. The Contacts folder's id is its contacts' parentFolderId; without a contact there is nothing
  // to find it by, so it is listed whole, which is cheap for an empty folder.
  const home = (await page(`me/contacts?$select=parentFolderId&$top=1`)).value?.[0]?.parentFolderId
  const contacts = home ? await inFolder(home) : await all(`me/contacts?$select=${fields}&$top=500`)
  const folders = await all('me/contactFolders?$select=id&$top=100')
  for (let i = 0; i < folders.length; i++) {
    contacts.push(...(await inFolder(folders[i].id)))
    folders.push(...(await all(`me/contactFolders/${encodeURIComponent(folders[i].id)}/childFolders?$select=id&$top=100`)))
  }
  const profiles: Map<string, Profile> = new Map()
  const unaddressed: Unaddressed[] = []
  const records: ContactRecord[] = []
  for (const contact of contacts) {
    const addresses: string[] = [...new Set((contact.emailAddresses ?? []).map((e: { address?: string }) => e.address?.toLowerCase()).filter((a: string | undefined) => a?.includes('@')) as string[])]
    const labels = labelsOf(contact)
    const details = outlookDetails(contact)
    const place = { account: account.id, contact: contact.id }
    records.push({ id: recordId(place), place, name: contact.displayName ?? '', addresses, labels, organization: contact.companyName || null, title: contact.jobTitle || null, details, photo: false, updated: contact.lastModifiedDateTime ?? null })
    if (!addresses.length && details.birthday) unaddressed.push({ name: contact.displayName ?? '', details, place })
    for (const address of addresses) {
      if (profiles.has(address)) continue
      profiles.set(address, {
        name: contact.displayName,
        addresses: addresses.filter((a) => a !== address),
        labels,
        organization: contact.companyName,
        title: contact.jobTitle,
        department: contact.department,
        saved: true,
        place,
        details,
      })
    }
  }
  log.info('pictures: looked up Outlook contacts', { account: account.id, folders: folders.length + 1, people: profiles.size })
  return { profiles, unaddressed, records, allowed: true }
}

/** Graph finds other people by their sign-in name, which in most organisations is their address; the account itself is "me". */
const userOf = (account: Account, address: string) => (address === account.email ? 'me' : graphUser(address))

/** A colleague's picture; 404 is no such user or no picture, 400 not a name Graph can look up. */
const picture = (account: Account, address: string): Promise<Photo | undefined> => graphBytes(account, `${userOf(account, address)}/photo/$value`, { scope: PHOTO_SCOPE, absent: [400, 404] })

/** A colleague from Graph: name, title, department, organisation and other addresses. */
async function profile(account: Account, address: string): Promise<Profile | undefined> {
  const select = '$select=displayName,jobTitle,department,companyName,mail,proxyAddresses'
  const get = (url: string) => askGraph(account, url, { scope: PROFILE_SCOPE, absent: [400, 404] })
  // As for pictures, look up by sign-in name, else by mail address, which may differ.
  const user = (await get(`${graphUser(address)}?${select}`)) ?? (await get(`users?$filter=${encodeURIComponent(`mail eq '${address.replace(/'/g, "''")}'`)}&${select}`))?.value?.[0]
  if (!user) return
  const addresses: string[] = [user.mail, ...(user.proxyAddresses ?? []).filter((p: string) => /^smtp:/i.test(p)).map((p: string) => p.slice(5))].filter(Boolean)
  return {
    name: user.displayName,
    addresses: [...new Set(addresses.map((a) => a.toLowerCase()))].filter((a) => a !== address),
    organization: user.companyName,
    title: user.jobTitle,
    department: user.department,
  }
}

// Outlook's limits per contact: three addresses, one mobile, two home and two work numbers, one postal address of each
// kind and one website.
const OUTLOOK_ADDRESSES = 3
const OUTLOOK_PHONES = { mobile: 1, home: 2, work: 2, other: 0 }

/** The reason Outlook can't store `addresses` or `details` as given, or null. */
function tooMuch(addresses: string[], details?: ContactDetails) {
  if (addresses.length > OUTLOOK_ADDRESSES) return t('Outlook keeps three addresses for a contact.')
  if (!details) return null
  const { phones, places, websites } = details
  if (Object.entries(OUTLOOK_PHONES).some(([kind, most]) => phones.filter((p) => p.kind === kind).length > most)) return t('Outlook keeps one mobile number, two home and two work numbers for a contact.')
  if (new Set(places.map((p) => p.kind)).size < places.length) return t('Outlook keeps one home, one work and one other address for a contact.')
  if (websites.length > 1) return t('Outlook keeps one website for a contact.')
  return null
}

async function mayWrite(account: Account, { addresses = [], details }: { addresses?: string[]; details?: ContactDetails } = {}) {
  const refusal = tooMuch(addresses, details)
  if (refusal) throw new Error(refusal)
  await graphToken(account, CONTACTS_WRITE_SCOPE, refused)
}

/** Calls Graph's `/me/contacts` with a token that may write contacts. */
const contactsApi = (account: Account, path: string, call: Call = {}) =>
  askGraph(account, `me/contacts${path}`, { ...call, scope: CONTACTS_WRITE_SCOPE, refused, forbidden: (said) => needsAccess('microsoft', said ?? NO_MICROSOFT, 'save-contacts') })

/** Graph `POST /me/contacts`. Outlook displays given name and surname, so the name is split too. */
async function save(account: Account, { address, name, organization }: { address: string; name: string; organization: string }): Promise<string> {
  const { given, family } = nameParts(name)
  const made = await contactsApi(account, '', {
    method: 'POST',
    body: {
      ...(name && { displayName: name, givenName: given, ...(family && { surname: family }) }),
      emailAddresses: [{ address, ...(name && { name }) }],
      ...(organization && { companyName: organization }),
    },
  })
  return made.id
}

/** The id of the Outlook contact with `address`, or undefined. */
async function find(account: Account, address: string) {
  const filter = encodeURIComponent(`emailAddresses/any(a:a/address eq '${address.replace(/'/g, "''")}')`)
  return (await contactsApi(account, `?$filter=${filter}&$select=id`)).value?.[0]?.id
}

/**
 * An Outlook contact's address labels. Outlook has none, so each address's own name holds it after the contact's
 * (`labelled`). Outlook fills that name in itself with the contact's name or the address, which is no label.
 */
export function labelsOf(contact: { displayName?: string; emailAddresses?: { name?: string; address?: string }[] }): AddressLabels {
  const name = contact.displayName ?? ''
  return Object.fromEntries(
    (contact.emailAddresses ?? []).flatMap(({ name: written = '', address = '' }) => {
      const label = written.toLowerCase().includes(address.toLowerCase()) ? '' : labelIn(written, name)
      return label && address ? [[address.toLowerCase(), label]] : []
    }),
  )
}

/** Graph `PATCH /me/contacts/{id}`; a changed name is also split into given name and surname. */
async function edit(account: Account, contact: string, { name, organization, title, addresses, labels, details }: Fields) {
  const path = `/${encodeURIComponent(contact)}`
  const current = await contactsApi(account, `${path}?$select=displayName`)
  const { given, family } = nameParts(name)
  const names = current.displayName === name ? {} : { displayName: name, givenName: given, surname: family }
  await contactsApi(account, path, {
    method: 'PATCH',
    body: { ...names, companyName: organization, jobTitle: title, emailAddresses: addresses.map((address) => ({ address, name: labelled(name, labels[address]) })), ...(details && outlookFields(details)) },
  })
}

const photoPath = (contact: string) => `me/contacts/${encodeURIComponent(contact)}/photo/$value`

/** A contact's picture; Graph answers 404 for one without. */
async function photo(account: Account, contact: string): Promise<Picture | null> {
  const found = await graphBytes(account, photoPath(contact), { scope: CONTACTS_WRITE_SCOPE, refused, absent: [404] })
  return found ? { type: found.type, data: found.data.toString('base64') } : null
}

async function setPhoto(account: Account, contact: string, picture: Picture) {
  await graphBytes(account, photoPath(contact), { method: 'PUT', scope: CONTACTS_WRITE_SCOPE, refused, bytes: { type: picture.type, data: Buffer.from(picture.data, 'base64') } })
}

export const outlook: ContactSource = {
  people,
  allows,
  picture,
  profile,
  mayWrite,
  save,
  find,
  edit,
  remove: (account, contact) => contactsApi(account, `/${encodeURIComponent(contact)}`, { method: 'DELETE' }),
  photo,
  setPhoto,
}
