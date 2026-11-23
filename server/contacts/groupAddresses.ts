import { findAccount, listAccounts } from '../accounts/accounts.ts'
import type { Account } from '../accounts/accounts.ts'
import * as addressBooks from './addressbooks.ts'
import { onForget, onSignedInAgain } from '../forget.ts'
import { addressKey } from '../text/addresses.ts'
import * as cached from '../mail/cacheReading.ts'
import { GROUP_MEMBERS_SCOPES, odataText, PEOPLE_SCOPE } from '../accounts/graph.ts'
import { everyOwnAddress } from '../mail/identities.ts'
import * as log from '../log.ts'
import { expiring } from '../expiring.ts'
import { askGraph, graphPages } from '../accounts/apis.ts'
import { mayUse } from '../accounts/oauth.ts'
import type { GroupAddress } from '../api/people.js'

/*
 * Group addresses: addresses the mail server fans out to many people, such as an Exchange distribution list, a Microsoft
 * 365 group or a directory group. Microsoft's come from Graph's /me/people once People.Read is allowed (the `groups`
 * permission); a directory's are its groups with an address. `kind` is 'microsoft365' | 'distribution' | 'directory' |
 * 'learnt'; `size` is the member count where known; Microsoft's carry `account`. `learnt` ones are inferred from mail
 * alone, as for a Google Group, which has no API (see `learntGroups`).
 */

type Member = { name: string; address: string }
/** A group address; Microsoft's carry the id of the account that knows them. */
type FoundGroup = GroupAddress & { account?: string }

// Those the servers know, asked again after half an hour, or at once after one couldn't answer; those learnt from mail
// after five minutes.
const asked = expiring<0, Promise<FoundGroup[]>>(30 * 60_000)
const learnt = expiring<0, Promise<FoundGroup[]>>(5 * 60_000)

/** Every known group address once, Microsoft's first. */
export async function groupAddresses() {
  let servers = asked.get(0)
  if (!servers) asked.set(0, (servers = findGroupAddresses(() => asked.delete(0))))
  let mail = learnt.get(0)
  if (!mail) learnt.set(0, (mail = fromMail().catch((error) => (log.warn('groups: could not learn groups from mail', { error }), []))))
  const found = [...(await servers), ...(await mail)]
  return found.filter((g, i) => g.address && found.findIndex((o) => o.address === g.address) === i)
}

/** Invalidates the groups learnt from mail. */
export const mailChanged = () => void learnt.clear()

/** Drops cached group addresses and members, e.g. after an account grants the groups or members permission. */
export const forgetGroupAddresses = () => (asked.clear(), learnt.clear(), members.clear())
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
const members = expiring<string, Promise<Member[] | null>>(MEMBERS_FRESH) // group address → its members

/**
 * The members of the group at `address`: from a directory, or for a Microsoft group once its account has the
 * `group-members` permission (needs an admin). Null when nothing Dispatch can ask knows it. Cached for an hour.
 */
export async function groupMembers(address: string) {
  address = addressKey(address)
  const listed = await addressBooks.directoryMembers(address).catch(() => null)
  if (listed) return listed
  const known = members.get(address)
  if (known) return known
  // A failed lookup is asked again the next time.
  const asked = microsoftMembersOf(address).catch((error) => (log.warn('groups: could not ask Microsoft who is in a group', { error }), members.delete(address), null))
  members.set(address, asked)
  return asked
}

/** The account a Microsoft group is known through and whether it has the permission to read the group's members; null for other groups. */
export async function membersAllowed(address: string) {
  const group = (await groupAddresses()).find((g) => g.address === addressKey(address) && g.account)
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
