import { listAccounts } from './accounts.js'
import * as log from './log.js'
import { accessToken } from './oauth.js'

// Pictures of people, by address, as Gmail and Outlook show them. A picture one account knows shows in every account's mail.
// - Google: each Google account's own, its contacts' and its other contacts' (the people it has mailed), from the People API.
//   Each account's list is looked up when a picture is first asked for.
// - Microsoft: each work account's own and its colleagues', from Microsoft Graph, one person at a time. Graph serves them only
//   with a token for ProfilePhoto.Read.All, which signing in doesn't ask for, so the admin approval that mail needs never
//   depends on pictures: an admin allows them apart, and until then everyone keeps their initials.
// Password accounts have none to offer. What is found is kept for hours, what failed for minutes.
const FRESH = 6 * 3600_000
const RETRY = 10 * 60_000
const PEOPLE = 'https://people.googleapis.com/v1/'
const GRAPH = 'https://graph.microsoft.com/v1.0/'
export const PHOTO_SCOPE = 'https://graph.microsoft.com/ProfilePhoto.Read.All'

/** The picture of whoever has `address`, if an account knows one: { url } where Google has it, { type, data } from Microsoft. */
export async function pictureOf(address) {
  address = address.toLowerCase()
  if (!address.includes('@')) return
  const accounts = listAccounts()
  for (const pictures of await Promise.all(accounts.filter((a) => a.kind === 'google').map(googlePictures))) {
    const url = pictures.get(address)
    if (url) return { url }
  }
  for (const photo of await Promise.all(accounts.filter((a) => a.kind === 'microsoft').map((a) => microsoftPicture(a, address)))) {
    if (photo) return photo
  }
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

const googlePictures = (account) => keep(`google ${account.id}`, account, () => contactPictures(account), new Map())

async function contactPictures(account) {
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

  // The first picture each address has wins: the account's own, then a contact's, then another contact's.
  const pictures = new Map()
  const add = (person) => {
    // A default photo is Google's letter on a colour, which the initials Dispatch shows already are.
    const photo = person.photos?.find((p) => !p.default)
    if (!photo) return
    for (const { value } of person.emailAddresses ?? []) {
      const address = value?.toLowerCase()
      if (address && !pictures.has(address)) pictures.set(address, photo.url)
    }
  }
  add(await get('people/me', [['personFields', 'emailAddresses,photos']]))
  try {
    for (const person of await all('people/me/connections', [['personFields', 'emailAddresses,photos']], 'connections')) add(person)
    // With the profile as a source too, other contacts carry the picture of the person's Google profile.
    const sources = [['sources', 'READ_SOURCE_TYPE_CONTACT'], ['sources', 'READ_SOURCE_TYPE_PROFILE']]
    for (const person of await all('otherContacts', [['readMask', 'emailAddresses,photos'], ...sources], 'otherContacts')) add(person)
  } catch (error) {
    // Signed in before Dispatch asked for contacts, or with them unticked: the account's own picture is all there is.
    if (!error.scope) throw error
    log.info('pictures: no access to contacts, only to the account’s own picture; signing in again allows it', { account: account.id })
  }
  log.info('pictures: looked up', { account: account.id, found: pictures.size })
  return pictures
}

async function microsoftPicture(account, address) {
  if (!(await keep(`microsoft ${account.id}`, account, () => picturesAllowed(account), false))) return
  return keep(`microsoft ${account.id} ${address}`, account, () => graphPicture(account, address), undefined)
}

/** Whether Microsoft gives the account a token for pictures; it refuses with an AADSTS error until an admin allows them. */
async function picturesAllowed(account) {
  try {
    await accessToken(account, PHOTO_SCOPE)
    return true
  } catch (error) {
    if (!/AADSTS\d+/.test(error.message)) throw error
    log.info('pictures: no ProfilePhoto.Read.All for this account, which an admin can allow', { account: account.id })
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
