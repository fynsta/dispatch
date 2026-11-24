import type { Account } from '../accounts/accounts.ts'
import { askGraph, graphBytes, graphPages, graphToken, needsAccess } from '../accounts/apis.ts'
import type { Call } from '../accounts/apis.ts'
import { CONTACTS_SCOPE, CONTACTS_WRITE_SCOPE, graphUser, notConsented, odataText, PHOTO_SCOPE, PROFILE_SCOPE } from '../accounts/graph.ts'
import { accessToken } from '../accounts/oauth.ts'
import * as log from '../log.ts'
import { t } from '../text/words.ts'
import { addressKey, givenAndFamily, mailProxies } from '../text/addresses.ts'
import { labelIn, labelled } from './address-labels.ts'
import type { AddressLabels } from './address-labels.ts'
import { graphDelta } from './changes.ts'
import { OUTLOOK_DETAILS, outlookDetails, outlookFields } from './contactfields.ts'
import type { ContactDetails } from './details.ts'
import { addSaved, noPeople } from './people.ts'
import type { ContactSource, Fields, People, Profile } from './sources.ts'
import { asPicture, type Photo, type Picture } from './photos.ts'
import { phrase } from '../text/i18n.ts'

const NO_MICROSOFT = phrase('Microsoft hasn’t allowed Dispatch to add to this account’s contacts.')
const refused = () => needsAccess('microsoft', NO_MICROSOFT, 'save-contacts')

const NEEDS = {
  people: { scope: CONTACTS_SCOPE, name: 'Contacts.Read', approver: 'signing in again' },
  pictures: { scope: PHOTO_SCOPE, name: 'ProfilePhoto.Read.All', approver: 'an admin' },
  profiles: { scope: PROFILE_SCOPE, name: 'User.Read.All', approver: 'an admin' },
}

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

async function people(account: Account): Promise<People> {
  const page = (url: string) => askGraph(account, url, { scope: CONTACTS_SCOPE, headers: { prefer: 'odata.maxpagesize=500' } })
  const all = async (path: string) => (await graphPages(page, path)).items
  const fields = `id,displayName,emailAddresses,companyName,jobTitle,department,lastModifiedDateTime,${OUTLOOK_DETAILS}`
  const inFolder = (id: string) =>
    // Falls back to a full listing where a folder doesn't support delta.
    graphDelta(account.id, id, `me/contactFolders/${encodeURIComponent(id)}/contacts/delta?$select=${fields}`, page).catch((error) => {
      if ([400, 404, 405, 501].includes(error.status)) return all(`me/contactFolders/${encodeURIComponent(id)}/contacts?$select=${fields}&$top=500`)
      throw error
    })
  // Delta works per folder, and the Contacts folder's id is only known as its contacts' parentFolderId.
  const home = (await page(`me/contacts?$select=parentFolderId&$top=1`)).value?.[0]?.parentFolderId
  const contacts = home ? await inFolder(home) : await all(`me/contacts?$select=${fields}&$top=500`)
  const folders = await all('me/contactFolders?$select=id&$top=100')
  for (let i = 0; i < folders.length; i++) {
    contacts.push(...(await inFolder(folders[i].id)))
    folders.push(...(await all(`me/contactFolders/${encodeURIComponent(folders[i].id)}/childFolders?$select=id&$top=100`)))
  }
  const found = noPeople()
  for (const contact of contacts) {
    const addresses: string[] = [...new Set((contact.emailAddresses ?? []).map((e: { address?: string }) => e.address?.toLowerCase()).filter((a: string | undefined) => a?.includes('@')) as string[])]
    addSaved(found, {
      place: { account: account.id, contact: contact.id },
      name: contact.displayName ?? '',
      addresses,
      labels: labelsOf(contact),
      organization: contact.companyName || null,
      title: contact.jobTitle || null,
      department: contact.department,
      details: outlookDetails(contact),
      photo: null,
      updated: contact.lastModifiedDateTime ?? null,
    })
  }
  log.info('pictures: looked up Outlook contacts', { account: account.id, folders: folders.length + 1, people: found.profiles.size })
  return found
}

const userOf = (account: Account, address: string) => (address === account.email ? 'me' : graphUser(address))

const picture = (account: Account, address: string): Promise<Photo | undefined> => graphBytes(account, `${userOf(account, address)}/photo/$value`, { scope: PHOTO_SCOPE, absent: [400, 404] })

async function profile(account: Account, address: string): Promise<Profile | undefined> {
  const select = '$select=displayName,jobTitle,department,companyName,mail,proxyAddresses'
  const get = (url: string) => askGraph(account, url, { scope: PROFILE_SCOPE, absent: [400, 404] })
  const user = (await get(`${graphUser(address)}?${select}`)) ?? (await get(`users?$filter=${encodeURIComponent(`mail eq ${odataText(address)}`)}&${select}`))?.value?.[0]
  if (!user) return
  const addresses: string[] = [user.mail, ...mailProxies(user.proxyAddresses ?? [])].filter(Boolean)
  return {
    name: user.displayName,
    addresses: [...new Set(addresses.map((a) => a.toLowerCase()))].filter((a) => a !== address),
    organization: user.companyName,
    title: user.jobTitle,
    department: user.department,
  }
}

const OUTLOOK_ADDRESSES = 3
const OUTLOOK_PHONES = { mobile: 1, home: 2, work: 2, other: 0 }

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

const contactsApi = (account: Account, path: string, call: Call = {}) =>
  askGraph(account, `me/contacts${path}`, { ...call, scope: CONTACTS_WRITE_SCOPE, refused, forbidden: (said) => needsAccess('microsoft', said ?? NO_MICROSOFT, 'save-contacts') })

async function save(account: Account, { address, name, organization }: { address: string; name: string; organization: string }): Promise<string> {
  const { given, family } = givenAndFamily(name)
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

async function find(account: Account, address: string) {
  const filter = encodeURIComponent(`emailAddresses/any(a:a/address eq ${odataText(address)})`)
  return (await contactsApi(account, `?$filter=${filter}&$select=id`)).value?.[0]?.id
}

// Outlook fills an address's name in itself with the contact's name or the address, which is no label.
function labelsOf(contact: { displayName?: string; emailAddresses?: { name?: string; address?: string }[] }): AddressLabels {
  const name = contact.displayName ?? ''
  return Object.fromEntries(
    (contact.emailAddresses ?? []).flatMap(({ name: written = '', address = '' }) => {
      const label = written.toLowerCase().includes(address.toLowerCase()) ? '' : labelIn(written, name)
      return label && address ? [[addressKey(address), label]] : []
    }),
  )
}

async function edit(account: Account, contact: string, { name, organization, title, addresses, labels, details }: Fields) {
  const path = `/${encodeURIComponent(contact)}`
  const current = await contactsApi(account, `${path}?$select=displayName`)
  const { given, family } = givenAndFamily(name)
  const names = current.displayName === name ? {} : { displayName: name, givenName: given, surname: family }
  await contactsApi(account, path, {
    method: 'PATCH',
    body: { ...names, companyName: organization, jobTitle: title, emailAddresses: addresses.map((address) => ({ address, name: labelled(name, labels[address]) })), ...(details && outlookFields(details)) },
  })
}

const photoPath = (contact: string) => `me/contacts/${encodeURIComponent(contact)}/photo/$value`

async function photo(account: Account, contact: string): Promise<Picture | null> {
  const found = await graphBytes(account, photoPath(contact), { scope: CONTACTS_WRITE_SCOPE, refused, absent: [404] })
  return found ? asPicture(found) : null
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
