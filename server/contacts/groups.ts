import { findAccount, getAccount, listAccounts } from '../accounts/accounts.ts'
import * as addressBooks from './addressbooks.ts'
import { onForget, onSignedInAgain } from '../forget.ts'
import { isAddress } from '../text/addresses.ts'
import * as cached from '../mail/cacheReading.ts'
import { GROUP_MEMBERS_SCOPES, odataText, PEOPLE_SCOPE } from '../accounts/graph.ts'
import { everyOwnAddress } from '../mail/identities.ts'
import * as log from '../log.ts'
import { t } from '../text/words.ts'
import { askGraph, graphPages } from '../accounts/apis.ts'
import { mayUse } from '../accounts/oauth.ts'
import { forget, googleGroups, labelDeleted } from './pictures.ts'
import type { Where } from './duplicates.ts'
import { changeGoogleGroup, changeGoogleLabel, newGoogleGroup } from './google.ts'
import { lineOf, nameOf } from './save-contact.ts'
import { callOff, current, doer, rewrite, say, told, wait, waitingOf } from './writing.ts'
import { providerOf } from '../mail/providers.ts'
import type { Account } from '../accounts/accounts.ts'
import type { ContactGroup, GroupAddress } from '../api/people.js'
import { standIn, standsIn } from '../queue.ts'

/** A place as a route passes it, before `placeOf` validates it. */
type PlaceInput = { account?: unknown; book?: unknown } | null | undefined
type Member = { name: string; address: string }
/** A group address; Microsoft's carry the id of the account that knows them. */
type FoundGroup = GroupAddress & { account?: string }
type GroupAction = { place: Where; name: string; made: string }
type MembersAction = { place: Where; group: string; add?: Member; remove?: string }
type LabelAction = { place: Where; group: string; rename: string | null }

/*
 * Contact groups (see GROUPS.md): Google labels and CardDAV groups, used to write to all members at once. `where` is the
 * account's address or the book's name, to tell same-named groups apart. A group with no addressable member is kept so
 * people can be added; suggestions and search skip it.
 */

/** Every contact group of every Google account and CardDAV book, sorted by name. */
export async function contactGroups() {
  const accounts = new Map(listAccounts().map((a) => [a.id, a]))
  const books = new Map(addressBooks.list().map((b) => [b.id, b]))
  const [google, cards] = await Promise.all([googleGroups().catch(() => [] as Awaited<ReturnType<typeof googleGroups>>), addressBooks.groups().catch(() => [] as Awaited<ReturnType<typeof addressBooks.groups>>)])
  const found: (Omit<ContactGroup, 'place'> & { place: Where })[] = [
    ...google.map(({ account, ...g }) => ({ ...g, where: accounts.get(account)?.email ?? '', place: { account } })),
    ...cards.map(({ book, ...g }) => ({ ...g, where: books.get(book)?.name ?? '', place: { book } })),
    // Queued writes (see writing.ts) show as already applied.
    ...waitingOf('group').map((a) => ({ id: a.made as string, name: a.name, members: [], where: nameOf(a.place), place: a.place })),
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

/** Queues an empty contact group `name` in a Google account ({ account }) or CardDAV book ({ book }); returns its id, a stand-in until it is made (see writing.ts). */
export function newGroup(given: PlaceInput, name: string) {
  name = String(name ?? '').trim()
  if (!name) throw new Error(t('A group needs a name.'))
  const place = placeOf(given)
  const made = standIn()
  wait({ kind: 'group', line: lineOf(place), place, name, made })
  told()
  return made
}

/** Queues adding someone to a contact group, or removing an address from it. */
export function changeGroup(given: PlaceInput, id: string, change: { add?: { address: string; name?: string }; remove?: string }) {
  const address = String(change.add?.address ?? change.remove ?? '').trim().toLowerCase()
  if (!isAddress(address)) throw new Error(t('That isn’t an address.'))
  const place = placeOf(given)
  wait({ kind: 'members', line: lineOf(place), place, group: current(String(id)), ...(change.add ? { add: { address, name: String(change.add.name ?? '') } } : { remove: address }) })
  told()
}

/** Queues renaming a contact group, or deleting it when `rename` is null; its members stay contacts. */
export function changeLabel(given: PlaceInput, id: string, rename: string | null) {
  if (rename !== null) {
    rename = String(rename ?? '').trim()
    if (!rename) throw new Error(t('A group needs a name.'))
  }
  const place = placeOf(given)
  wait({ kind: 'label', line: lineOf(place), place, group: current(String(id)), rename })
  told()
}

/** Validates a place that can hold groups ({ account } or { book }); throws for one that can't. */
function placeOf(place: PlaceInput): Where {
  if (place?.book) {
    if (!addressBooks.list().some((b) => b.id === String(place.book))) throw new Error(t('That address book is no longer there.'))
    return { book: String(place.book) }
  }
  return { account: googleAccount(place).id }
}

function googleAccount(place: PlaceInput) {
  const account = getAccount(place?.account as string)
  if (!providerOf(account).groups) throw new Error(t('Only Google accounts and CardDAV address books keep groups Dispatch can change.'))
  return account
}

/** Does `work` in the Google account at `place`, then reads its contacts again. */
async function inGoogle<T>(place: Where, work: (account: Account) => Promise<T>) {
  const account = googleAccount(place)
  const done = await work(account)
  forget(account.id)
  return done
}

doer<GroupAction>('group', {
  where: (action) => nameOf(action.place),
  async run({ place, name, made }) {
    const id = place.book ? await addressBooks.newGroup(place.book, name) : await inGoogle(place, (account) => newGoogleGroup(account, name))
    // Queued changes to the stand-in id now target the real group, which also survives a restart.
    rewrite((a) => ((a.kind === 'members' || a.kind === 'label') && a.group === made ? { ...a, group: id } : a))
    return id
  },
  refused({ place, name, made }, error) {
    callOff((a) => (a.kind === 'members' || a.kind === 'label') && a.group === made)
    say(t('Couldn’t make the group {group} in {place}: {error}', { group: name, place: nameOf(place), error: error.message }))
  },
})

doer<MembersAction>('members', {
  where: (action) => nameOf(action.place),
  async run({ place, group, add, remove }) {
    if (standsIn(group)) throw new Error(t('That group is no longer there.'))
    if (place.book) await addressBooks.changeGroup(place.book, group, { add, remove })
    else await inGoogle(place, (account) => changeGoogleGroup(account, group, { add, remove }))
  },
  refused: ({ place, add, remove }, error) => say(t('Couldn’t change who is in a group in {place}: {error}', { place: nameOf(place), error: error.message }), Boolean(remove && !add)),
})

doer<LabelAction>('label', {
  where: (action) => nameOf(action.place),
  async run({ place, group, rename }) {
    if (standsIn(group)) throw new Error(t('That group is no longer there.'))
    if (place.book) await addressBooks.changeGroupCard(place.book, group, { rename })
    else
      await inGoogle(place, async (account) => {
        await changeGoogleLabel(account, group, { rename })
        if (!rename) labelDeleted(account.id, group)
      })
  },
  refused: ({ place, rename }, error) =>
    say(rename ? t('Couldn’t rename a group in {place}: {error}', { place: nameOf(place), error: error.message }) : t('Couldn’t delete a group in {place}: {error}', { place: nameOf(place), error: error.message })),
})

/*
 * Group addresses: addresses the mail server fans out to many people, such as an Exchange distribution list, a Microsoft
 * 365 group or a directory group. Microsoft's come from Graph's /me/people once People.Read is allowed (the `groups`
 * permission); a directory's are its groups with an address. `kind` is 'microsoft365' | 'distribution' | 'directory' |
 * 'learnt'; `size` is the member count where known; Microsoft's carry `account`. `learnt` ones are inferred from mail
 * alone, as for a Google Group, which has no API (see `learntGroups`).
 */

const GROUPS_FRESH = 30 * 60_000
// Retry delay after a failed fetch, instead of GROUPS_FRESH.
const GROUPS_RETRY = 60_000
let addresses: { until: number; value: Promise<FoundGroup[]> } | null = null

/** Every known group address once, Microsoft's first. Refreshed every half hour; those learnt from mail every five minutes. */
export async function groupAddresses() {
  if (!addresses || addresses.until <= Date.now()) {
    const asked: NonNullable<typeof addresses> = { until: Date.now() + GROUPS_FRESH, value: findGroupAddresses(() => (asked.until = Date.now() + GROUPS_RETRY)) }
    addresses = asked
  }
  if (!learnt || learnt.until <= Date.now()) learnt = { until: Date.now() + LEARNT_FRESH, value: fromMail().catch((error) => (log.warn('groups: could not learn groups from mail', { error }), [])) }
  const found = [...(await addresses.value), ...(await learnt.value)]
  return found.filter((g, i) => g.address && found.findIndex((o) => o.address === g.address) === i)
}

const LEARNT_FRESH = 5 * 60_000
let learnt: { until: number; value: Promise<FoundGroup[]> } | null = null

/** Invalidates the groups learnt from mail. */
export const mailChanged = () => void (learnt = null)

/** Drops cached group addresses and members, e.g. after an account grants the groups or members permission. */
export const forgetGroupAddresses = () => ((addresses = null), (learnt = null), members.clear())
onForget(forgetGroupAddresses)
onSignedInAgain(forgetGroupAddresses)

/** Group addresses of the Microsoft accounts and directories; `failed` is called when a source couldn't be asked, so the result is retried soon. */
async function findGroupAddresses(failed: () => unknown) {
  const microsoft = listAccounts().filter((a) => a.kind === 'microsoft' && !a.via)
  const found: FoundGroup[] = [
    ...(await Promise.all(microsoft.map((a) => microsoftGroups(a).catch((error) => (log.warn('groups: could not ask Microsoft for groups', { account: a.id, error }), failed(), []))))).flat(),
    ...(await addressBooks.directoryGroups().catch(() => (failed(), []))).map(({ book, ...g }) => ({ ...g, kind: 'directory' as const })),
  ]
  return found.filter((g, i) => g.address && found.findIndex((o) => o.address === g.address) === i)
}

/** Group addresses learnt from the cached mail of every account (see `learntGroups`). */
async function fromMail() {
  const own = await everyOwnAddress()
  return learntGroups(listAccounts().flatMap((account) => cached.correspondence(account.id)), own)
}

/**
 * Group addresses inferred from mail alone: an address in To or Cc, on mail where none of the user's own addresses
 * appears, sent by at least two different people (as with a team's Google Group). A sender's own address (newsletters)
 * and Bcc mail from a single sender don't count. `messages` come from cached.correspondence, `own` is the user's addresses.
 */
export function learntGroups(messages: ReturnType<typeof cached.correspondence>, own: Set<string>): FoundGroup[] {
  const seen = new Map<string, { senders: Set<string>; names: Map<string, number> }>() // address → its senders and the display names used for it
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

/** The groups from Graph's /me/people; empty until People.Read is allowed. */
async function microsoftGroups(account: Account): Promise<FoundGroup[]> {
  if (!(await mayUse(account, [PEOPLE_SCOPE]))) return []
  const filter = encodeURIComponent("personType/class eq 'Group'")
  const body = await askGraph(account, `me/people?$top=200&$filter=${filter}&$select=displayName,scoredEmailAddresses,personType`, { scope: PEOPLE_SCOPE })
  return (body.value ?? []).map((p: { scoredEmailAddresses?: { address?: string }[]; displayName?: string; personType?: { subclass?: string } }) => ({
    address: p.scoredEmailAddresses?.[0]?.address?.toLowerCase() ?? '',
    name: p.displayName ?? '',
    kind: p.personType?.subclass === 'UnifiedGroup' ? 'microsoft365' : 'distribution',
    size: null,
    account: account.id,
  }))
}

const MEMBERS_FRESH = 60 * 60_000
const members: Map<string, { until: number; value: Promise<Member[] | null> }> = new Map() // group address → cached members

/**
 * The members of the group at `address`: from a directory, or for a Microsoft group once its account has the
 * `group-members` permission (needs an admin). Null when nothing Dispatch can ask knows it. Cached for an hour.
 */
export async function groupMembers(address: string) {
  address = String(address ?? '').trim().toLowerCase()
  const listed = await addressBooks.directoryMembers(address).catch(() => null)
  if (listed) return listed
  const known = members.get(address)
  if (known && known.until > Date.now()) return known.value
  const asked: { until: number; value: Promise<Member[] | null> } = {
    until: Date.now() + MEMBERS_FRESH,
    // A failed lookup is retried soon.
    value: microsoftMembersOf(address).catch((error) => (log.warn('groups: could not ask Microsoft who is in a group', { error }), (asked.until = Date.now() + GROUPS_RETRY), null)),
  }
  members.set(address, asked)
  const { value } = asked
  return value
}

/** The account a Microsoft group is known through and whether it has the permission to read the group's members; null for other groups. */
export async function membersAllowed(address: string) {
  const group = (await groupAddresses()).find((g) => g.address === String(address ?? '').toLowerCase() && g.account)
  const account = group && findAccount(group.account)
  return account ? { account: account.id, allowed: await mayUse(account, GROUP_MEMBERS_SCOPES).catch(() => false) } : null
}

async function microsoftMembersOf(address: string): Promise<Member[] | null> {
  const group = (await groupAddresses()).find((g) => g.address === address && g.account)
  const account = group && findAccount(group.account)
  if (!account || !(await mayUse(account, GROUP_MEMBERS_SCOPES))) return null
  const get = (url: string) => askGraph(account, url, { scope: GROUP_MEMBERS_SCOPES.join(' ') })
  const filter = encodeURIComponent(`mail eq ${odataText(address)}`)
  const [found] = (await get(`groups?$filter=${filter}&$select=id`)).value ?? []
  if (!found) return null
  // Follows Graph's pages, up to five (about 5,000 people).
  const { items } = await graphPages(get, `groups/${found.id}/members?$select=displayName,mail&$top=999`, 5)
  return items.filter((m: { mail?: string }) => m.mail).map((m: { mail: string; displayName?: string }) => ({ name: m.displayName ?? '', address: m.mail.toLowerCase() }))
}
