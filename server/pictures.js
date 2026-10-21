import { listAccounts } from './accounts.js'
import { PHOTO_SCOPE, PROFILE_SCOPE } from './graph.js'
import * as log from './log.js'
import { accessToken } from './oauth.js'

// Pictures of people, by address, as Gmail and Outlook show them, and who they are, as the person panel shows it.
// What one account knows shows in every account's mail.
// - Google: each Google account's own, its contacts' and its other contacts' (the people it has mailed), from the People API:
//   pictures, names and other addresses, and contacts' organisations and titles. Each account's list is looked up when
//   someone is first asked for.
// - Microsoft: each work account's own and its colleagues', from Microsoft Graph, one person at a time. Graph serves pictures
//   only with a token for ProfilePhoto.Read.All, and titles and departments with one for User.Read.All, which signing in
//   doesn't ask for, so the admin approval that mail needs never depends on them: an admin allows them apart, and until then
//   everyone keeps their initials, and colleagues their domain.
// Password accounts have none to offer. What is found is kept for hours, what failed for minutes.
const FRESH = 6 * 3600_000
const RETRY = 10 * 60_000
const PEOPLE = 'https://people.googleapis.com/v1/'
const GRAPH = 'https://graph.microsoft.com/v1.0/'
export { PHOTO_SCOPE, PROFILE_SCOPE }

/** The picture of whoever has `address`, if an account knows one: { url } where Google has it, { type, data } from Microsoft. */
export async function pictureOf(address) {
  address = address.toLowerCase()
  if (!address.includes('@')) return
  const accounts = listAccounts()
  for (const { pictures } of await Promise.all(accounts.filter((a) => a.kind === 'google').map(googlePeople))) {
    const url = pictures.get(address)
    if (url) return { url }
  }
  for (const photo of await Promise.all(accounts.filter((a) => a.kind === 'microsoft').map((a) => microsoftPicture(a, address)))) {
    if (photo) return photo
  }
}

/**
 * Who has `address`, as far as an account knows: { name, addresses, organization, title, department }, each where known;
 * `addresses` are the person's others. A Google contact first, then a Microsoft colleague.
 */
export async function profileOf(address) {
  address = address.toLowerCase()
  if (!address.includes('@')) return
  const accounts = listAccounts()
  const found = []
  for (const { profiles } of await Promise.all(accounts.filter((a) => a.kind === 'google').map(googlePeople))) {
    const { saved, ...profile } = profiles.get(address) ?? {}
    if (saved !== undefined) found.push(profile)
  }
  found.push(...(await Promise.all(accounts.filter((a) => a.kind === 'microsoft').map((a) => microsoftProfile(a, address)))))
  const known = found.filter(Boolean)
  if (!known.length) return
  // What the first knows wins, and what it doesn't know the next may.
  return Object.assign({}, ...known.toReversed().map((p) => Object.fromEntries(Object.entries(p).filter(([, v]) => v && v.length !== 0))))
}

/** The contacts saved in Google accounts, by address, as profileOf gives each; the people only mailed are not among them. */
export async function savedContacts() {
  const saved = new Map()
  for (const { profiles } of await Promise.all(listAccounts().filter((a) => a.kind === 'google').map(googlePeople))) {
    for (const [address, profile] of profiles) if (profile.saved && !saved.has(address)) saved.set(address, profile)
  }
  return saved
}

const kept = new Map() // `${what} ${account id}…` → { value: Promise, until }, `until` set once the value is in

/** Drops what is known of the account's pictures, after it signs in again or goes. */
export function forget(accountId) {
  for (const key of kept.keys()) if (key.split(' ')[1] === accountId) kept.delete(key)
}

/** What `work` finds, kept for hours; if it fails, `fallback` stands in for minutes. */
function keep(key, account, work, fallback) {
  const entry = kept.get(key)
  if (entry && (!entry.until || entry.until > Date.now())) return entry.value
  const failures = `pictures ${account.id}`
  const fresh = {
    value: work().then(
      (value) => {
        fresh.until = Date.now() + FRESH
        if (log.recovered(failures)) log.info('pictures: working again', { account: account.id })
        return value
      },
      (error) => {
        fresh.until = Date.now() + RETRY
        log.failing(failures, 'pictures: could not look them up', { account: account.id, error })
        return fallback
      },
    ),
  }
  kept.set(key, fresh)
  return fresh.value
}

const googlePeople = (account) => keep(`google ${account.id}`, account, () => contacts(account), { pictures: new Map(), profiles: new Map() })

/** What an account's contacts say of each address: { pictures, profiles }, maps by address. */
async function contacts(account) {
  const token = await accessToken(account)
  const get = async (path, params) => {
    const response = await fetch(`${PEOPLE}${path}?${new URLSearchParams(params)}`, { headers: { authorization: `Bearer ${token}` } })
    const body = await response.json().catch(() => ({}))
    if (response.ok) return body
    const scope = body.error?.details?.some((d) => d.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT')
    throw Object.assign(new Error(body.error?.message ?? `Google answered ${response.status}.`), { scope })
  }
  const all = async (path, params, field) => {
    const people = []
    let pageToken
    do {
      const page = await get(path, [...params, ['pageSize', '1000'], ...(pageToken ? [['pageToken', pageToken]] : [])])
      people.push(...(page[field] ?? []))
      pageToken = page.nextPageToken
    } while (pageToken)
    return people
  }

  // The first picture and profile each address has win: the account's own, then a contact's, then another contact's.
  const pictures = new Map()
  const profiles = new Map()
  const add = (person, saved = false) => {
    const addresses = (person.emailAddresses ?? []).map((e) => e.value?.toLowerCase()).filter(Boolean)
    // A default photo is Google's letter on a colour, which the initials Dispatch shows already are.
    const photo = person.photos?.find((p) => !p.default)
    const organization = person.organizations?.find((o) => o.metadata?.primary) ?? person.organizations?.[0]
    for (const address of addresses) {
      if (photo && !pictures.has(address)) pictures.set(address, photo.url)
      if (profiles.has(address)) continue
      profiles.set(address, {
        name: person.names?.[0]?.displayName,
        addresses: addresses.filter((a) => a !== address),
        organization: organization?.name,
        title: organization?.title,
        department: organization?.department,
        saved,
      })
    }
  }
  // Other contacts, the people mailed but not saved, have no organisations to give.
  const fields = 'names,emailAddresses,photos,organizations'
  add(await get('people/me', [['personFields', fields]]))
  try {
    for (const person of await all('people/me/connections', [['personFields', fields]], 'connections')) add(person, true)
    // With the profile as a source too, other contacts carry the picture of the person's Google profile.
    const sources = [['sources', 'READ_SOURCE_TYPE_CONTACT'], ['sources', 'READ_SOURCE_TYPE_PROFILE']]
    for (const person of await all('otherContacts', [['readMask', 'names,emailAddresses,photos'], ...sources], 'otherContacts')) add(person)
  } catch (error) {
    // Signed in before Dispatch asked for contacts, or with them unticked: the account's own picture is all there is.
    if (!error.scope) throw error
    log.info('pictures: no access to contacts, only to the account’s own picture; signing in again allows it', { account: account.id })
  }
  log.info('pictures: looked up', { account: account.id, found: pictures.size, people: profiles.size })
  return { pictures, profiles }
}

async function microsoftPicture(account, address) {
  if (!(await keep(`microsoft ${account.id}`, account, () => allowed(account, PHOTO_SCOPE, 'ProfilePhoto.Read.All'), false))) return
  return keep(`microsoft ${account.id} ${address}`, account, () => graphPicture(account, address), undefined)
}

async function microsoftProfile(account, address) {
  if (!(await keep(`profiles ${account.id}`, account, () => allowed(account, PROFILE_SCOPE, 'User.Read.All'), false))) return
  return keep(`profile ${account.id} ${address}`, account, () => graphProfile(account, address), undefined)
}

/** Whether Microsoft gives the account a token for `scope`; it refuses with an AADSTS error until an admin allows it. */
async function allowed(account, scope, name) {
  try {
    await accessToken(account, scope)
    return true
  } catch (error) {
    if (!/AADSTS\d+/.test(error.message)) throw error
    log.info(`pictures: no ${name} for this account, which an admin can allow`, { account: account.id })
    return false
  }
}

async function graphPicture(account, address) {
  const token = await accessToken(account, PHOTO_SCOPE)
  // Graph finds other people by the name they sign in with, in most organisations their address; the account itself is "me".
  const who = address === account.email ? 'me' : `users/${encodeURIComponent(address).replace('%40', '@')}`
  const response = await fetch(`${GRAPH}${who}/photo/$value`, { headers: { authorization: `Bearer ${token}` } })
  // 404: nobody of that name in the organisation, or nobody with a picture; 400: no name Graph can look up.
  if (response.status === 404 || response.status === 400) return
  if (!response.ok) {
    const { error } = await response.json().catch(() => ({}))
    throw new Error(error?.message ?? `Microsoft answered ${response.status}.`)
  }
  return { type: response.headers.get('content-type') ?? 'image/jpeg', data: Buffer.from(await response.arrayBuffer()) }
}

/** A colleague as Graph knows them: their name, title, department and organisation, and their other addresses. */
async function graphProfile(account, address) {
  const token = await accessToken(account, PROFILE_SCOPE)
  const select = '$select=displayName,jobTitle,department,companyName,mail,proxyAddresses'
  const get = async (url) => {
    const response = await fetch(url, { headers: { authorization: `Bearer ${token}` } })
    if (response.status === 404 || response.status === 400) return
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body.error?.message ?? `Microsoft answered ${response.status}.`)
    return body
  }
  // As for pictures, by the name they sign in with; else by their address, which may differ from it.
  const user =
    (await get(`${GRAPH}users/${encodeURIComponent(address).replace('%40', '@')}?${select}`)) ??
    (await get(`${GRAPH}users?$filter=${encodeURIComponent(`mail eq '${address.replace(/'/g, "''")}'`)}&${select}`))?.value?.[0]
  if (!user) return
  const addresses = [user.mail, ...(user.proxyAddresses ?? []).filter((p) => /^smtp:/i.test(p)).map((p) => p.slice(5))]
  return {
    name: user.displayName,
    addresses: [...new Set(addresses.filter(Boolean).map((a) => a.toLowerCase()))].filter((a) => a !== address),
    organization: user.companyName,
    title: user.jobTitle,
    department: user.department,
  }
}
