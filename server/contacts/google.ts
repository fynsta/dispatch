import { createHash } from 'node:crypto'
import type { Account } from '../accounts/accounts.ts'
import { askGoogle, googlePages, lacksScope, needsAccess } from '../accounts/apis.ts'
import type { Call } from '../accounts/apis.ts'
import { hasScope } from '../accounts/oauth.ts'
import { GOOGLE_CONTACTS_WRITE_SCOPE } from '../accounts/google.ts'
import * as log from '../log.ts'
import type { AddressLabels } from './address-labels.ts'
import { googleList, seldom } from './changes.ts'
import { bare, GOOGLE_DETAILS, googleDetails, googleFields } from './contactfields.ts'
import type { GoogleDetails } from './contactfields.ts'
import { noDetails } from './details.ts'
import { addressKey } from '../text/addresses.ts'
import { recordId } from './duplicates.ts'
import type { ContactRecord } from './duplicates.ts'
import type { ContactSource, Fields, Label, People, Profile, Unaddressed } from './sources.ts'
import { asPicture, photoAt, type Photo, type Picture } from './photos.ts'
import { phrase } from '../text/i18n.ts'

// A Google account's people, from the People API: its own profile, its contacts and its other contacts (people it has
// mailed), with pictures, names, other addresses, and contacts' organisations and titles; and its labels. Writing them
// needs the `save-contacts` permission (oauth.ts), which signing in doesn't request.

const PEOPLE = 'https://people.googleapis.com/v1/'
const NO_GOOGLE = phrase('Google hasn’t allowed Dispatch to add to this account’s contacts.')
/** The error for an account that hasn't allowed Dispatch to write its contacts. */
const refused = () => needsAccess('google', NO_GOOGLE, 'save-contacts')

/** A People API person, limited to the fields Dispatch requests. */
type GooglePerson = GoogleDetails & {
  resourceName: string
  names?: { displayName?: string }[]
  emailAddresses?: { value?: string; type?: string }[]
  photos?: { url: string; default?: boolean }[]
  organizations?: { name?: string; title?: string; department?: string; metadata?: { primary?: boolean } }[]
  memberships?: { contactGroupMembership?: { contactGroupResourceName?: string } }[]
  metadata?: { sources?: { type?: string; updateTime?: string }[] }
}

/** Everything a Google account knows about people: pictures, profiles, labels and records. */
async function people(account: Account): Promise<People> {
  const get = (path: string, params: string[][]) => askGoogle(account, `${PEOPLE}${path}?${new URLSearchParams(params)}`, { name: 'Google' })
  // A people list, read whole the first time and then only changes (changes.ts).
  const changed = (path: string, params: string[][], field: string) => googleList(account.id, path, field, (more) => get(path, [...params, ...more]))
  const all = async (path: string, params: string[][], field: string) =>
    (await googlePages((pageToken) => get(path, [...params, ['pageSize', '1000'], ...(pageToken ? [['pageToken', pageToken]] : [])]), field)).items

  // The first picture and profile per address win: the account's own, then a contact's, then an other contact's.
  const pictures: Map<string, Photo> = new Map()
  const profiles: Map<string, Profile> = new Map()
  // Saved contacts without an address, and the account's own person, kept for their birthdays.
  const unaddressed: Unaddressed[] = []
  // Full saved contacts, for duplicate detection (duplicates.ts).
  const records: ContactRecord[] = []
  const add = (person: GooglePerson, saved = false) => {
    const addresses = ((person.emailAddresses ?? []).map((e) => e.value?.toLowerCase()).filter(Boolean) as string[])
    // Google's default photo is a letter on a colour, which duplicates the initials Dispatch already shows.
    const photo = person.photos?.find((p) => !p.default)
    const organization = person.organizations?.find((o) => o.metadata?.primary) ?? person.organizations?.[0]
    const details = saved ? googleDetails(person) : null
    const labels = saved ? labelsOf(person) : {}
    if (saved && details) {
      const place = { account: account.id, contact: person.resourceName }
      records.push({ id: recordId(place), place, name: person.names?.[0]?.displayName ?? '', addresses: [...new Set(addresses)], labels, organization: organization?.name ?? null, title: organization?.title ?? null, details, photo: Boolean(photo), updated: person.metadata?.sources?.find((s) => s.type === 'CONTACT')?.updateTime ?? null })
    }
    if (details && !addresses.length && details.birthday) unaddressed.push({ name: person.names?.[0]?.displayName ?? '', details, place: { account: account.id, contact: person.resourceName } })
    for (const address of addresses) {
      if (photo && !pictures.has(address)) pictures.set(address, { url: photo.url })
      if (profiles.has(address)) continue
      profiles.set(address, {
        name: person.names?.[0]?.displayName,
        addresses: addresses.filter((a) => a !== address),
        labels,
        organization: organization?.name,
        title: organization?.title,
        department: organization?.department,
        saved,
        ...(saved && { place: { account: account.id, contact: person.resourceName }, details }),
      })
    }
  }
  // Other contacts (people mailed but not saved) have no organisations.
  const fields = 'names,emailAddresses,photos,organizations'
  const me = await seldom(account.id, 'people/me', '', () => get('people/me', [['personFields', `${fields},birthdays`]]))
  add(me)
  // The account's own birthday, for the Birthdays calendar.
  const born = googleDetails(me).birthday
  if (born) unaddressed.push({ name: me.names?.[0]?.displayName ?? '', details: { ...noDetails(), birthday: born } })
  let allowed = true
  // The account's labels with their members: each member contact's first address and name.
  const groups: Label[] = []
  try {
    const connections: GooglePerson[] = await changed('people/me/connections', [['personFields', `${fields},memberships,metadata,${GOOGLE_DETAILS}`]], 'connections')
    for (const person of connections) add(person, true)
    // Labels have no sync token; a label made, emptied or deleted changes its contacts' memberships.
    const memberships = createHash('sha256').update(JSON.stringify(connections.map((p) => [p.resourceName, p.memberships]))).digest('hex')
    const labels: { resourceName: string; name: string; formattedName?: string }[] = (await seldom(account.id, 'contactGroups', memberships, () => all('contactGroups', [['groupFields', 'name,groupType']], 'contactGroups'))).filter((g) => g.groupType === 'USER_CONTACT_GROUP')
    for (const label of labels) {
      const members = connections
        .filter((p) => p.memberships?.some((m) => m.contactGroupMembership?.contactGroupResourceName === label.resourceName))
        .map((p) => ({ name: p.names?.[0]?.displayName ?? '', address: p.emailAddresses?.[0]?.value?.toLowerCase() }))
        .filter((m): m is { name: string; address: string } => Boolean(m.address))
      groups.push({ id: label.resourceName, name: label.formattedName || label.name, members })
    }
    // Including the profile source gives other contacts the picture from the person's Google profile.
    const sources = [['sources', 'READ_SOURCE_TYPE_CONTACT'], ['sources', 'READ_SOURCE_TYPE_PROFILE']]
    for (const person of await changed('otherContacts', [['readMask', 'names,emailAddresses,photos,metadata'], ...sources], 'otherContacts')) add(person)
  } catch (error) {
    // Signed in before Dispatch asked for contacts, or with that permission unticked: only the account's own picture is available.
    if (!lacksScope(error)) throw error
    allowed = false
    log.info('pictures: no access to contacts, only to the account’s own picture; signing in again allows it', { account: account.id })
  }
  log.info('pictures: looked up', { account: account.id, found: pictures.size, people: profiles.size, groups: groups.length })
  return { pictures, profiles, groups, allowed, unaddressed, records }
}

/** Calls Google's People API with a token that may write contacts. */
export const peopleApi = (account: Account, path: string, call: Call = {}) => askGoogle(account, `${PEOPLE}${path}`, { ...call, name: 'Google', scope: GOOGLE_CONTACTS_WRITE_SCOPE, refused })

/** The resource names of the account's contacts with `address`. */
export async function contactsWith(account: Account, address: string): Promise<string[]> {
  const { items } = await googlePages((pageToken) => peopleApi(account, 'people/me/connections', { params: { personFields: 'emailAddresses', pageSize: 1000, pageToken } }), 'connections')
  return items.filter((person) => person.emailAddresses?.some((e: { value?: string }) => e.value?.toLowerCase() === address)).map((person) => person.resourceName)
}

async function mayWrite(account: Account) {
  if (!(await hasScope(account, GOOGLE_CONTACTS_WRITE_SCOPE))) throw refused()
}

/** People API `people:createContact`; returns the new contact's resource name. */
async function save(account: Account, { address, name, organization }: { address: string; name: string; organization: string }): Promise<string> {
  const made = await peopleApi(account, 'people:createContact?personFields=names,emailAddresses,organizations', {
    method: 'POST',
    body: {
      ...(name && { names: [{ unstructuredName: name }] }),
      emailAddresses: [{ value: address }],
      ...(organization && { organizations: [{ name: organization }] }),
    },
  })
  return made.resourceName
}

// The types Google offers for an address; any other is one the user typed, which is the address's label.
const GOOGLE_TYPES = ['home', 'work', 'other']
const isLabel = (type: string | undefined): type is string => Boolean(type && !GOOGLE_TYPES.includes(type.toLowerCase()))

/** A Google person's address labels: their addresses' own types. */
const labelsOf = (person: Pick<GooglePerson, 'emailAddresses'>): AddressLabels =>
  Object.fromEntries((person.emailAddresses ?? []).flatMap(({ value, type }) => (value && isLabel(type) ? [[value.toLowerCase(), type]] : [])))

/** A Google address entry typed `label`; without one, it keeps a type Google offers. */
function withLabel({ type, formattedType, ...entry }: { type?: string; formattedType?: string; [field: string]: unknown }, label: string | undefined) {
  const kept = label || (isLabel(type) ? undefined : type)
  return kept ? { ...entry, type: kept } : entry
}

/** People API `people:updateContact`. Existing addresses keep Google's type unless labelled, the organisation keeps its department, and unchanged phones, postal addresses and websites keep Google's form. */
async function edit(account: Account, contact: string, { name, organization, title, addresses, labels, details }: Fields) {
  const person = await peopleApi(account, `${contact}?personFields=names,emailAddresses,organizations,${GOOGLE_DETAILS}`)
  const [org = {}, ...orgs] = (person.organizations ?? []).map(bare)
  const names = person.names?.[0]?.displayName === name ? person.names.map(bare) : name ? [{ unstructuredName: name }] : []
  await peopleApi(account, `${contact}:updateContact?updatePersonFields=names,emailAddresses,organizations${details ? `,${GOOGLE_DETAILS}` : ''}`, {
    method: 'PATCH',
    body: {
      etag: person.etag,
      names,
      emailAddresses: addresses.map((a) => withLabel(bare(person.emailAddresses?.find((e: { value?: string }) => e.value?.toLowerCase() === a) ?? { value: a }), labels[a])),
      organizations: organization || title || org.department ? [{ ...org, name: organization, title }, ...orgs] : orgs,
      ...(details && googleFields(person, details)),
    },
  })
}

/** Deletes `contact` after putting `into` in its labels. */
async function remove(account: Account, contact: string, into: string) {
  const person = await peopleApi(account, `${contact}?personFields=memberships`, { absent: [404] })
  const labels: string[] = (person?.memberships ?? []).map((m: { contactGroupMembership?: { contactGroupResourceName?: string } }) => m.contactGroupMembership?.contactGroupResourceName).filter((g: string | undefined) => g && g !== 'contactGroups/myContacts')
  for (const label of labels) await peopleApi(account, `${label}/members:modify`, { method: 'POST', body: { resourceNamesToAdd: [into] } })
  await peopleApi(account, `${contact}:deleteContact`, { method: 'DELETE' })
}

async function photo(account: Account, contact: string): Promise<Picture | null> {
  const url = (await peopleApi(account, `${contact}?personFields=photos`)).photos?.find((p: { default?: boolean }) => !p.default)?.url
  const found = url && (await photoAt(url))
  return found ? asPicture(found) : null
}

async function setPhoto(account: Account, contact: string, picture: Picture) {
  await peopleApi(account, `${contact}:updateContactPhoto`, { method: 'PATCH', body: { photoBytes: picture.data } })
}

/*
 * Labels, made and changed with the same permission as Save to contacts. Someone added to a label who isn't a contact
 * yet is saved as one first, since a label holds only contacts.
 */

/** Creates an empty label; returns its resource name, the group id. */
export async function newGoogleGroup(account: Account, name: string): Promise<string> {
  const made = await peopleApi(account, 'contactGroups', { method: 'POST', body: { contactGroup: { name } } })
  log.info('contacts: made a label', { account: account.id })
  return made.resourceName
}

/** Renames a label, or deletes it when `rename` is empty; its contacts are kept. */
export async function changeGoogleLabel(account: Account, group: string, { rename }: { rename?: string | null }) {
  if (rename) {
    const label = await peopleApi(account, group)
    await peopleApi(account, group, { method: 'PUT', body: { contactGroup: { name: rename, etag: label.etag } } })
  } else await peopleApi(account, `${group}?deleteContacts=false`, { method: 'DELETE' })
  log.info(rename ? 'contacts: renamed a label' : 'contacts: deleted a label', { account: account.id })
}

/** Adds someone to a label (saving them as a contact first if needed) or removes an address from it. */
export async function changeGoogleGroup(account: Account, group: string, { add, remove }: { add?: { address: string; name?: string }; remove?: string }) {
  if (add) {
    const address = addressKey(add.address)
    const [found] = await contactsWith(account, address)
    const contact = found ?? (await save(account, { address, name: String(add.name ?? '').trim(), organization: '' }))
    await peopleApi(account, `${group}/members:modify`, { method: 'POST', body: { resourceNamesToAdd: [contact] } })
  }
  if (remove) {
    const contacts = await contactsWith(account, addressKey(remove))
    if (contacts.length) await peopleApi(account, `${group}/members:modify`, { method: 'POST', body: { resourceNamesToRemove: contacts } })
  }
  log.info('contacts: changed who is in a label', { account: account.id })
}

export const google: ContactSource = { people, listsPictures: true, mayWrite, save, find: async (account, address) => (await contactsWith(account, address))[0], edit, remove, photo, setPhoto }
