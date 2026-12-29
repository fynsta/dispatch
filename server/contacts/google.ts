import { createHash } from 'node:crypto'
import type { Account } from '../accounts/accounts.ts'
import { askGoogle, googlePages, lacksScope, needsAccess } from '../accounts/apis.ts'
import type { Call } from '../accounts/apis.ts'
import { hasScope } from '../accounts/oauth.ts'
import { GOOGLE_CONTACTS_WRITE_SCOPE } from '../accounts/google.ts'
import * as log from '../log.ts'
import type { AddressLabels } from '../api/people.ts'
import { googleList, seldom } from './changes.ts'
import { bare, filled, GOOGLE_DETAILS, googleDetails, googleFields } from './contactfields.ts'
import type { GoogleDetails, Kept } from './contactfields.ts'
import { noDetails } from './details.ts'
import { addressKey } from '../text/addresses.ts'
import { addProfile, addSaved, noPeople } from './people.ts'
import type { ContactSource, Fields, Label, People } from './sources.ts'
import { asPicture, photoAt, type Photo, type Picture } from './photos.ts'
import { phrase } from '../text/i18n.ts'

const PEOPLE = 'https://people.googleapis.com/v1/'
const NO_GOOGLE = phrase('Google hasn’t allowed Dispatch to add to this account’s contacts.')
const refused = () => needsAccess('google', NO_GOOGLE, 'save-contacts')

type GooglePerson = GoogleDetails & {
  resourceName: string
  names?: { displayName?: string }[]
  emailAddresses?: { value?: string; type?: string }[]
  photos?: { url: string; default?: boolean }[]
  organizations?: { name?: string; title?: string; department?: string; metadata?: { primary?: boolean } }[]
  memberships?: { contactGroupMembership?: { contactGroupResourceName?: string } }[]
  metadata?: { sources?: { type?: string; updateTime?: string }[] }
}

async function people(account: Account): Promise<People> {
  const get = (path: string, params: string[][]) => askGoogle(account, `${PEOPLE}${path}?${new URLSearchParams(params)}`, { name: 'Google' })
  const changed = (path: string, params: string[][], field: string) => googleList(account.id, path, field, (more) => get(path, [...params, ...more]))
  const all = async (path: string, params: string[][], field: string) =>
    (await googlePages((pageToken) => get(path, [...params, ['pageSize', '1000'], ...(pageToken ? [['pageToken', pageToken]] : [])]), field)).items

  const pictures: Map<string, Photo> = new Map()
  const found = noPeople()
  const about = (person: GooglePerson) => {
    const addresses = [...new Set((person.emailAddresses ?? []).map((e) => e.value?.toLowerCase()).filter(Boolean) as string[])]
    // Google's default photo is a letter on a colour, which duplicates the initials Dispatch already shows.
    const photo = person.photos?.find((p) => !p.default)
    for (const address of addresses) if (photo && !pictures.has(address)) pictures.set(address, { url: photo.url })
    const organization = person.organizations?.find((o) => o.metadata?.primary) ?? person.organizations?.[0]
    return { addresses, photo: photo ? { url: photo.url } : null, name: person.names?.[0]?.displayName ?? '', organization: organization?.name ?? null, title: organization?.title ?? null, department: organization?.department }
  }
  const addKnown = (person: GooglePerson) => {
    const { addresses, photo, ...profile } = about(person)
    addProfile(found.profiles, addresses, { ...profile, labels: {}, saved: false })
  }
  const addContact = (person: GooglePerson) =>
    addSaved(found, { ...about(person), place: { account: account.id, contact: person.resourceName }, labels: labelsOf(person), details: googleDetails(person), updated: person.metadata?.sources?.find((s) => s.type === 'CONTACT')?.updateTime ?? null })
  const fields = 'names,emailAddresses,photos,organizations'
  const me = await seldom(account.id, 'people/me', '', () => get('people/me', [['personFields', `${fields},birthdays`]]))
  addKnown(me)
  const born = googleDetails(me).birthday
  if (born) found.unaddressed.push({ name: me.names?.[0]?.displayName ?? '', details: { ...noDetails(), birthday: born } })
  const groups: Label[] = []
  try {
    const connections: GooglePerson[] = await changed('people/me/connections', [['personFields', `${fields},memberships,metadata,${GOOGLE_DETAILS}`]], 'connections')
    for (const person of connections) addContact(person)
    const memberships = createHash('sha256').update(JSON.stringify(connections.map((p) => [p.resourceName, p.memberships]))).digest('hex')
    const labels: { resourceName: string; name: string; formattedName?: string }[] = (await seldom(account.id, 'contactGroups', memberships, () => all('contactGroups', [['groupFields', 'name,groupType']], 'contactGroups'))).filter((g) => g.groupType === 'USER_CONTACT_GROUP')
    for (const label of labels) {
      const members = connections
        .filter((p) => p.memberships?.some((m) => m.contactGroupMembership?.contactGroupResourceName === label.resourceName))
        .map((p) => ({ name: p.names?.[0]?.displayName ?? '', address: p.emailAddresses?.[0]?.value?.toLowerCase() }))
        .filter((m): m is { name: string; address: string } => Boolean(m.address))
      groups.push({ id: label.resourceName, name: label.formattedName || label.name, members })
    }
    const sources = [['sources', 'READ_SOURCE_TYPE_CONTACT'], ['sources', 'READ_SOURCE_TYPE_PROFILE']]
    for (const person of await changed('otherContacts', [['readMask', 'names,emailAddresses,photos,metadata'], ...sources], 'otherContacts')) addKnown(person)
  } catch (error) {
    if (!lacksScope(error)) throw error
    found.allowed = false
    log.info('pictures: no access to contacts, only to the account’s own picture; signing in again allows it', { account: account.id })
  }
  log.info('pictures: looked up', { account: account.id, found: pictures.size, people: found.profiles.size, groups: groups.length })
  return { ...found, pictures, groups }
}

export const peopleApi = (account: Account, path: string, call: Call = {}) => askGoogle(account, `${PEOPLE}${path}`, { ...call, name: 'Google', scope: GOOGLE_CONTACTS_WRITE_SCOPE, refused })

export async function contactsWith(account: Account, address: string): Promise<string[]> {
  const { items } = await googlePages((pageToken) => peopleApi(account, 'people/me/connections', { params: { personFields: 'emailAddresses', pageSize: 1000, pageToken } }), 'connections')
  return items.filter((person) => person.emailAddresses?.some((e: { value?: string }) => e.value?.toLowerCase() === address)).map((person) => person.resourceName)
}

async function mayWrite(account: Account) {
  if (!(await hasScope(account, GOOGLE_CONTACTS_WRITE_SCOPE))) throw refused()
}

const GOOGLE_TYPES = ['home', 'work', 'other']
const isLabel = (type: string | undefined): type is string => Boolean(type && !GOOGLE_TYPES.includes(type.toLowerCase()))

const labelsOf = (person: Pick<GooglePerson, 'emailAddresses'>): AddressLabels =>
  Object.fromEntries((person.emailAddresses ?? []).flatMap(({ value, type }) => (value && isLabel(type) ? [[value.toLowerCase(), type]] : [])))

function withLabel({ type, formattedType, ...entry }: { type?: string; formattedType?: string; [field: string]: unknown }, label: string | undefined) {
  const kept = label || (isLabel(type) ? undefined : type)
  return kept ? { ...entry, type: kept } : entry
}

type Written = GoogleDetails & { names?: Kept[]; emailAddresses?: (Kept & { value?: string })[]; organizations?: (Kept & { department?: string })[] }

function personWith(had: Written & Pick<GooglePerson, 'names'>, { name, organization, title, addresses, labels, details }: Fields) {
  const [org = {}, ...orgs] = (had.organizations ?? []).map(bare)
  return {
    names: had.names && had.names[0]?.displayName === name ? had.names.map(bare) : name ? [{ unstructuredName: name }] : [],
    emailAddresses: addresses.map((a) => withLabel(bare(had.emailAddresses?.find((e) => e.value?.toLowerCase() === a) ?? { value: a }), labels[a])),
    organizations: organization || title || org.department ? [{ ...org, name: organization, title }, ...orgs] : orgs,
    ...(details && googleFields(had, details)),
  }
}

async function save(account: Account, fields: Fields): Promise<string> {
  const made = await peopleApi(account, 'people:createContact?personFields=names', { method: 'POST', body: filled(personWith({}, fields)) })
  return made.resourceName
}

async function edit(account: Account, contact: string, fields: Fields) {
  const person = await peopleApi(account, `${contact}?personFields=names,emailAddresses,organizations,${GOOGLE_DETAILS}`)
  await peopleApi(account, `${contact}:updateContact?updatePersonFields=names,emailAddresses,organizations${fields.details ? `,${GOOGLE_DETAILS}` : ''}`, {
    method: 'PATCH',
    body: { etag: person.etag, ...personWith(person, fields) },
  })
}

async function remove(account: Account, contact: string, into?: string) {
  if (into) await copyLabels(account, contact, into)
  await peopleApi(account, `${contact}:deleteContact`, { method: 'DELETE', absent: [404] })
}

async function copyLabels(account: Account, contact: string, into: string) {
  const person = await peopleApi(account, `${contact}?personFields=memberships`, { absent: [404] })
  const labels: string[] = (person?.memberships ?? []).map((m: { contactGroupMembership?: { contactGroupResourceName?: string } }) => m.contactGroupMembership?.contactGroupResourceName).filter((g: string | undefined) => g && g !== 'contactGroups/myContacts')
  for (const label of labels) await peopleApi(account, `${label}/members:modify`, { method: 'POST', body: { resourceNamesToAdd: [into] } })
}

async function photo(account: Account, contact: string): Promise<Picture | null> {
  const url = (await peopleApi(account, `${contact}?personFields=photos`)).photos?.find((p: { default?: boolean }) => !p.default)?.url
  const found = url && (await photoAt(url))
  return found ? asPicture(found) : null
}

async function setPhoto(account: Account, contact: string, picture: Picture) {
  await peopleApi(account, `${contact}:updateContactPhoto`, { method: 'PATCH', body: { photoBytes: picture.data } })
}

export async function newGoogleGroup(account: Account, name: string): Promise<string> {
  const made = await peopleApi(account, 'contactGroups', { method: 'POST', body: { contactGroup: { name } } })
  log.info('contacts: made a label', { account: account.id })
  return made.resourceName
}

export async function changeGoogleLabel(account: Account, group: string, { rename }: { rename?: string | null }) {
  if (rename) {
    const label = await peopleApi(account, group)
    await peopleApi(account, group, { method: 'PUT', body: { contactGroup: { name: rename, etag: label.etag } } })
  } else await peopleApi(account, `${group}?deleteContacts=false`, { method: 'DELETE' })
  log.info(rename ? 'contacts: renamed a label' : 'contacts: deleted a label', { account: account.id })
}

export async function changeGoogleGroup(account: Account, group: string, { add, remove }: { add?: { address: string; name?: string }; remove?: string }, copied: (account: Account, address: string) => Promise<string | undefined>) {
  if (add) {
    const address = addressKey(add.address)
    const [found] = await contactsWith(account, address)
    const contact = found ?? (await copied(account, address)) ?? (await save(account, { addresses: [address], name: String(add.name ?? '').trim(), organization: '', title: '', labels: {} }))
    await peopleApi(account, `${group}/members:modify`, { method: 'POST', body: { resourceNamesToAdd: [contact] } })
  }
  if (remove) {
    const contacts = await contactsWith(account, addressKey(remove))
    if (contacts.length) await peopleApi(account, `${group}/members:modify`, { method: 'POST', body: { resourceNamesToRemove: contacts } })
  }
  log.info('contacts: changed who is in a label', { account: account.id })
}

export const google: ContactSource = { people, listsPictures: true, mayWrite, save, find: async (account, address) => (await contactsWith(account, address))[0], edit, remove, photo, setPhoto }
