import { listAccounts } from './accounts.js'
import * as addressBooks from './addressbooks.js'
import { PEOPLE_SCOPE } from './graph.js'
import * as log from './log.js'
import { accessToken, mayUse } from './oauth.js'
import { googleGroups } from './pictures.js'

/*
 * Contact groups (see GROUPS.md): the groups people keep among their contacts, Google's labels and CardDAV books' groups,
 * to write to all their members at once. Each is { id, name, where, members: [{ name, address }] }, `where` the account's
 * address or the book's name, so two groups of one name can be told apart. Groups without a member with an address are
 * left out: there is no one to write to.
 */

/** Every contact group of every Google account and CardDAV book, by name. */
export async function contactGroups() {
  const accounts = new Map(listAccounts().map((a) => [a.id, a]))
  const books = new Map(addressBooks.list().map((b) => [b.id, b]))
  const [google, cards] = await Promise.all([googleGroups().catch(() => []), addressBooks.groups().catch(() => [])])
  return [
    ...google.map(({ account, ...g }) => ({ ...g, where: accounts.get(account)?.email ?? '' })),
    ...cards.map(({ book, ...g }) => ({ ...g, where: books.get(book)?.name ?? '' })),
  ]
    .map((g) => ({ ...g, members: g.members.filter((m, i, all) => all.findIndex((o) => o.address === m.address) === i) }))
    .filter((g) => g.members.length)
    .sort((a, b) => a.name.localeCompare(b.name))
}

/*
 * Group addresses: addresses the mail server sends on to many, an Exchange distribution list, a Microsoft 365 group or a
 * directory's group. Microsoft's are the groups Graph's /me/people has among whom the user writes to, once People.Read is
 * allowed (the `groups` permission); a directory's, its groups with an address. Each is
 * { address, name, kind: 'microsoft365' | 'distribution' | 'directory', size }, `size` how many are in it where known.
 */

const GROUPS_FRESH = 30 * 60_000
let addresses = null // { value: Promise, until }

/** Every group address known, each once, Microsoft's first; asked again after half an hour. */
export function groupAddresses() {
  if (addresses && addresses.until > Date.now()) return addresses.value
  const fresh = { until: Date.now() + GROUPS_FRESH, value: findGroupAddresses() }
  addresses = fresh
  return fresh.value
}

/** Forgets the group addresses, as after an account allows its groups. */
export const forgetGroupAddresses = () => (addresses = null)

async function findGroupAddresses() {
  const microsoft = listAccounts().filter((a) => a.kind === 'microsoft' && !a.via)
  const found = [
    ...(await Promise.all(microsoft.map((a) => microsoftGroups(a).catch((error) => (log.warn('groups: could not ask Microsoft for groups', { account: a.id, error }), []))))).flat(),
    ...(await addressBooks.directoryGroups().catch(() => [])).map(({ book, ...g }) => ({ ...g, kind: 'directory' })),
  ]
  return found.filter((g, i) => g.address && found.findIndex((o) => o.address === g.address) === i)
}

/** The groups among whom the account writes to, as Graph's /me/people has them; none until People.Read is allowed. */
async function microsoftGroups(account) {
  if (!(await mayUse(account, [PEOPLE_SCOPE]))) return []
  const token = await accessToken(account, PEOPLE_SCOPE)
  const filter = encodeURIComponent("personType/class eq 'Group'")
  const response = await fetch(`https://graph.microsoft.com/v1.0/me/people?$top=200&$filter=${filter}&$select=displayName,scoredEmailAddresses,personType`, {
    headers: { authorization: `Bearer ${token}` },
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error?.message ?? `Microsoft answered ${response.status}.`)
  return (body.value ?? []).map((p) => ({
    address: p.scoredEmailAddresses?.[0]?.address?.toLowerCase() ?? '',
    name: p.displayName ?? '',
    kind: p.personType?.subclass === 'UnifiedGroup' ? 'microsoft365' : 'distribution',
    size: null,
  }))
}

/** Who is in the group at `address`, where a directory says; null where nobody Dispatch can ask does. */
export const groupMembers = (address) => addressBooks.directoryMembers(String(address ?? '').trim().toLowerCase())
