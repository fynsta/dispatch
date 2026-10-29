import { getAccount, listAccounts } from '../accounts/accounts.js'
import * as addressBooks from './addressbooks.js'
import { isAddress } from '../mail/addresses.js'
import * as cache from '../mail/cache.js'
import { GROUP_MEMBERS_SCOPES, PEOPLE_SCOPE } from '../accounts/graph.js'
import { identities } from '../accounts/identities.js'
import * as log from '../log.js'
import { t } from '../words.js'
import { accessToken, mayUse } from '../accounts/oauth.js'
import { googleGroups } from './pictures.js'
import { changeGoogleGroup, changeGoogleLabel, lineOf, nameOf, newGoogleGroup } from './save-contact.js'
import { callOff, current, doer, rewrite, say, standIn, standsIn, told, wait, waitingOf } from './writing.js'

/*
 * Contact groups (see GROUPS.md): the groups people keep among their contacts, Google's labels and CardDAV books' groups,
 * to write to all their members at once. Each is { id, name, where, members: [{ name, address }] }, `where` the account's
 * address or the book's name, so two groups of one name can be told apart. A group without a member with an address is
 * kept, to put people in: suggestions and search pass it by, as there is no one to write to.
 */

/** Every contact group of every Google account and CardDAV book, by name. */
export async function contactGroups() {
  const accounts = new Map(listAccounts().map((a) => [a.id, a]))
  const books = new Map(addressBooks.list().map((b) => [b.id, b]))
  const [google, cards] = await Promise.all([googleGroups().catch(() => []), addressBooks.groups().catch(() => [])])
  const found = [
    ...google.map(({ account, ...g }) => ({ ...g, where: accounts.get(account)?.email ?? '', place: { account } })),
    ...cards.map(({ book, ...g }) => ({ ...g, where: books.get(book)?.name ?? '', place: { book } })),
    // What waits to be made, and to be changed, shows as done.
    ...waitingOf('group').map((a) => ({ id: a.made, name: a.name, members: [], where: nameOf(a.place), place: a.place })),
  ]
  for (const { group, add, remove } of waitingOf('members')) {
    const changed = found.find((g) => g.id === current(group))
    if (!changed) continue
    if (remove) changed.members = changed.members.filter((m) => m.address !== remove)
    if (add) changed.members = [...changed.members, { name: add.name ?? '', address: add.address }]
  }
  for (const { group, rename } of waitingOf('label')) {
    const changed = found.find((g) => g.id === current(group))
    if (changed && rename) changed.name = rename
    else if (changed) found.splice(found.indexOf(changed), 1)
  }
  return found.map((g) => ({ ...g, members: g.members.filter((m, i, all) => all.findIndex((o) => o.address === m.address) === i) })).sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Makes a contact group of no one yet named `name` where `place` says: a Google account's labels ({ account }) or a
 * CardDAV book ({ book }), as Save to contacts saves there; returns its ID, a stand-in until it is made (see writing.js).
 */
export function newGroup(place, name) {
  name = String(name ?? '').trim()
  if (!name) throw new Error(t('A group needs a name.'))
  place = placeOf(place)
  const made = standIn()
  wait({ kind: 'group', line: lineOf(place), place, name, made })
  told()
  return made
}

/** Puts someone in a contact group (`add`, { address, name }) or takes whoever has an address out of it (`remove`). */
export function changeGroup(place, id, change) {
  const address = String(change.add?.address ?? change.remove ?? '').trim().toLowerCase()
  if (!isAddress(address)) throw new Error(t('That isn’t an address.'))
  place = placeOf(place)
  wait({ kind: 'members', line: lineOf(place), place, group: current(String(id)), ...(change.add ? { add: { address, name: String(change.add.name ?? '') } } : { remove: address }) })
  told()
}

/** Names a contact group `rename`, or with `rename` null deletes it; whoever is in it stays a contact. */
export function changeLabel(place, id, rename) {
  if (rename !== null) {
    rename = String(rename ?? '').trim()
    if (!rename) throw new Error(t('A group needs a name.'))
  }
  place = placeOf(place)
  wait({ kind: 'label', line: lineOf(place), place, group: current(String(id)), rename })
  told()
}

/** A place groups may be kept in, as { account } or { book }; throws for one that can't keep them. */
function placeOf(place) {
  if (place?.book) {
    if (!addressBooks.list().some((b) => b.id === String(place.book))) throw new Error(t('That address book is no longer there.'))
    return { book: String(place.book) }
  }
  return { account: googleAccount(place).id }
}

function googleAccount(place) {
  const account = getAccount(place?.account)
  if (account.kind !== 'google') throw new Error(t('Only Google accounts and CardDAV address books keep groups Dispatch can change.'))
  return account
}

doer('group', {
  where: (action) => nameOf(action.place),
  async run({ place, name, made }) {
    const id = place.book ? await addressBooks.newGroup(place.book, name) : await newGoogleGroup(googleAccount(place), name)
    // What waits to change the group changes the one made, after a restart too.
    rewrite((a) => ((a.kind === 'members' || a.kind === 'label') && a.group === made ? { ...a, group: id } : a))
    return id
  },
  refused({ place, name, made }, error) {
    callOff((a) => (a.kind === 'members' || a.kind === 'label') && a.group === made)
    say(t('Could not make the group {group} in {place}: {error}', { group: name, place: nameOf(place), error: error.message }))
  },
})

doer('members', {
  where: (action) => nameOf(action.place),
  async run({ place, group, add, remove }) {
    if (standsIn(group)) throw new Error(t('That group is no longer there.'))
    if (place.book) await addressBooks.changeGroup(place.book, group, { add, remove })
    else await changeGoogleGroup(googleAccount(place), group, { add, remove })
  },
  refused: ({ place, add, remove }, error) => say(t('Could not change who is in a group in {place}: {error}', { place: nameOf(place), error: error.message }), Boolean(remove && !add)),
})

doer('label', {
  where: (action) => nameOf(action.place),
  async run({ place, group, rename }) {
    if (standsIn(group)) throw new Error(t('That group is no longer there.'))
    if (place.book) await addressBooks.changeGroupCard(place.book, group, { rename })
    else await changeGoogleLabel(googleAccount(place), group, { rename })
  },
  refused: ({ place, rename }, error) =>
    say(rename ? t('Could not rename a group in {place}: {error}', { place: nameOf(place), error: error.message }) : t('Could not delete a group in {place}: {error}', { place: nameOf(place), error: error.message })),
})

/*
 * Group addresses: addresses the mail server sends on to many, an Exchange distribution list, a Microsoft 365 group or a
 * directory's group. Microsoft's are the groups Graph's /me/people has among whom the user writes to, once People.Read is
 * allowed (the `groups` permission); a directory's, its groups with an address. Each is
 * { address, name, kind: 'microsoft365' | 'distribution' | 'directory' | 'learnt', size }, `size` how many are in it
 * where known; Microsoft's with `account`, the ID of the account that knows it. `learnt` ones are known from mail alone,
 * as a Google Group is, which has no API (see `learntGroups`).
 */

const GROUPS_FRESH = 30 * 60_000
// What could not be asked is asked again after this, not after GROUPS_FRESH.
const GROUPS_RETRY = 60_000
let addresses = null // { value: Promise, until }

/**
 * Every group address known, each once, Microsoft's first; asked again after half an hour, and those learnt from mail
 * after five minutes, as mail comes into the copy on this Mac.
 */
export async function groupAddresses() {
  if (!addresses || addresses.until <= Date.now()) {
    const asked = { until: Date.now() + GROUPS_FRESH, value: findGroupAddresses(() => (asked.until = Date.now() + GROUPS_RETRY)) }
    addresses = asked
  }
  if (!learnt || learnt.until <= Date.now()) learnt = { until: Date.now() + LEARNT_FRESH, value: fromMail().catch((error) => (log.warn('groups: could not learn groups from mail', { error }), [])) }
  const found = [...(await addresses.value), ...(await learnt.value)]
  return found.filter((g, i) => g.address && found.findIndex((o) => o.address === g.address) === i)
}

const LEARNT_FRESH = 5 * 60_000
let learnt = null // { value: Promise, until }

/** The copy of mail changed: what was learnt from it is learnt again when next asked. */
export const mailChanged = () => void (learnt = null)

/** Forgets the group addresses and who is in them, as after an account allows its groups or their members. */
export const forgetGroupAddresses = () => ((addresses = null), (learnt = null), members.clear())

/** The groups of Microsoft's accounts and the directories; `failed` hears of an ask that could not be answered, which is asked again soon. */
async function findGroupAddresses(failed) {
  const microsoft = listAccounts().filter((a) => a.kind === 'microsoft' && !a.via)
  const found = [
    ...(await Promise.all(microsoft.map((a) => microsoftGroups(a).catch((error) => (log.warn('groups: could not ask Microsoft for groups', { account: a.id, error }), failed(), []))))).flat(),
    ...(await addressBooks.directoryGroups().catch(() => (failed(), []))).map(({ book, ...g }) => ({ ...g, kind: 'directory' })),
  ]
  return found.filter((g, i) => g.address && found.findIndex((o) => o.address === g.address) === i)
}

// Folders whose mail says nothing of whom the user hears from.
const LEFT_OUT = ['spam', 'trash', 'drafts']

/** The group addresses the copy of mail on this Mac shows, in every account (see `learntGroups`). */
async function fromMail() {
  const accounts = listAccounts()
  const own = new Set((await Promise.all(accounts.map(identities))).flat().map((i) => i.email.toLowerCase()))
  const messages = accounts.flatMap((account) => cache.correspondence(account.id, (cache.folderList(account.id) ?? []).filter((f) => LEFT_OUT.includes(f.role)).map((f) => f.path)))
  return learntGroups(messages, own)
}

/**
 * Group addresses learnt from mail alone: an address that mail came to the user through, in To or Cc where none of the
 * user's own addresses is, from at least two people, as a team's Google Group gets it. A sender's own address, as a
 * newsletter writes to itself, and mail the user was Bcc'd on by one person don't make one. `messages` are as
 * cache.correspondence gives them, `own` the user's addresses.
 */
export function learntGroups(messages, own) {
  const seen = new Map() // address → { senders: Set, names: Map }
  for (const m of messages) {
    const from = m.from?.address?.toLowerCase()
    if (!from || own.has(from) || m.to.some((p) => own.has(p.address))) continue
    for (const p of m.to) {
      if (p.address === from) continue
      const entry = seen.get(p.address) ?? { senders: new Set(), names: new Map() }
      entry.senders.add(from)
      if (p.name) entry.names.set(p.name, (entry.names.get(p.name) ?? 0) + 1)
      seen.set(p.address, entry)
    }
  }
  return [...seen]
    .filter(([, e]) => e.senders.size >= 2)
    .map(([address, e]) => ({ address, name: [...e.names].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '', kind: 'learnt', size: null }))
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
    account: account.id,
  }))
}

const MEMBERS_FRESH = 60 * 60_000
const members = new Map() // address → { value: Promise, until }

/**
 * Who is in the group at `address`, [{ name, address }], where a directory says, or for a Microsoft group, once its
 * account allows reading groups' members (the `group-members` permission, an admin's); null where nobody Dispatch can ask
 * does. Asked again after an hour.
 */
export async function groupMembers(address) {
  address = String(address ?? '').trim().toLowerCase()
  const listed = await addressBooks.directoryMembers(address).catch(() => null)
  if (listed) return listed
  const known = members.get(address)
  if (known && known.until > Date.now()) return known.value
  const asked = { until: Date.now() + MEMBERS_FRESH, value: null }
  // One that could not be asked is asked again soon.
  asked.value = microsoftMembersOf(address).catch((error) => (log.warn('groups: could not ask Microsoft who is in a group', { error }), (asked.until = Date.now() + GROUPS_RETRY), null))
  members.set(address, asked)
  const { value } = asked
  return value
}

/** Whether a Microsoft group's members could be read once the account it is known through allowed it, and which account that is. */
export async function membersAllowed(address) {
  const group = (await groupAddresses()).find((g) => g.address === String(address ?? '').toLowerCase() && g.account)
  const account = group && listAccounts().find((a) => a.id === group.account)
  return account ? { account: account.id, allowed: await mayUse(account, GROUP_MEMBERS_SCOPES).catch(() => false) } : null
}

async function microsoftMembersOf(address) {
  const group = (await groupAddresses()).find((g) => g.address === address && g.account)
  const account = group && listAccounts().find((a) => a.id === group.account)
  if (!account || !(await mayUse(account, GROUP_MEMBERS_SCOPES))) return null
  const token = await accessToken(account, GROUP_MEMBERS_SCOPES.join(' '))
  const get = async (url) => {
    const response = await fetch(url, { headers: { authorization: `Bearer ${token}` } })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body.error?.message ?? `Microsoft answered ${response.status}.`)
    return body
  }
  const filter = encodeURIComponent(`mail eq '${address.replace(/'/g, "''")}'`)
  const [found] = (await get(`https://graph.microsoft.com/v1.0/groups?$filter=${filter}&$select=id`)).value ?? []
  if (!found) return null
  // A page at a time, as Graph gives them, up to a few thousand people.
  const people = []
  let next = `https://graph.microsoft.com/v1.0/groups/${found.id}/members?$select=displayName,mail&$top=999`
  for (let pages = 0; next && pages < 5; pages++) {
    const page = await get(next)
    people.push(...(page.value ?? []).filter((m) => m.mail).map((m) => ({ name: m.displayName ?? '', address: m.mail.toLowerCase() })))
    next = page['@odata.nextLink']
  }
  return people
}
