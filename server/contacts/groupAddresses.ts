import { findAccount, listAccounts } from '../accounts/accounts.ts'
import type { Account } from '../accounts/accounts.ts'
import * as addressBooks from './addressbooks.ts'
import { onForget, onSignedInAgain } from '../forget.ts'
import { addressKey, mostOften } from '../text/addresses.ts'
import * as cached from '../mail/cacheReading.ts'
import { GROUP_MEMBERS_SCOPES, odataText, PEOPLE_SCOPE } from '../accounts/graph.ts'
import { everyOwnAddress } from '../mail/identities.ts'
import * as log from '../log.ts'
import { expiring } from '../expiring.ts'
import { askGraph, graphPages } from '../accounts/apis.ts'
import { mayUse } from '../accounts/oauth.ts'
import type { GroupAddress } from '../api/people.ts'
import { HOUR_MS, MINUTE_MS } from '../text/dates.ts'

type Member = { name: string; address: string }
type FoundGroup = GroupAddress & { account?: string }

function renewing(ms: number, find: (failed: () => void) => Promise<FoundGroup[]>) {
  let ready: Promise<FoundGroup[]> | undefined
  let until = 0
  let forgotten = 0
  return {
    get() {
      if (ready && Date.now() < until) return ready
      until = Date.now() + ms
      const since = forgotten
      let failed = false
      const next: Promise<FoundGroup[]> = find(() => {
        failed = true
        until = 0
        if (ready === next) ready = undefined
      })
      if (!ready) ready = next
      else void next.then(() => void (!failed && since === forgotten && (ready = next)))
      return ready
    },
    expire: () => void (until = 0),
    forget: () => void ((ready = undefined), (until = 0), forgotten++),
  }
}

const asked = renewing(30 * MINUTE_MS, findGroupAddresses)
const learnt = renewing(5 * MINUTE_MS, (failed) => fromMail().catch((error) => (log.warn('groups: could not learn groups from mail', { error }), failed(), [])))

export const groupAddresses = async () => byAddressOnce([...(await asked.get()), ...(await learnt.get())])

const byAddressOnce = (found: FoundGroup[]) => found.filter((g, i) => g.address && found.findIndex((o) => o.address === g.address) === i)

export const mailChanged = () => learnt.expire()

export const forgetGroupAddresses = () => (asked.forget(), learnt.forget(), members.clear())
onForget(forgetGroupAddresses)
onSignedInAgain(forgetGroupAddresses)

async function findGroupAddresses(failed: () => unknown) {
  const microsoft = listAccounts().filter((a) => a.kind === 'microsoft' && !a.via)
  return byAddressOnce([
    ...(await Promise.all(microsoft.map((a) => microsoftGroups(a).catch((error) => (log.warn('groups: could not ask Microsoft for groups', { account: a.id, error }), failed(), []))))).flat(),
    ...(await addressBooks.directoryGroups().catch(() => (failed(), []))).map(({ book, ...g }) => ({ ...g, kind: 'directory' as const })),
  ])
}

async function fromMail() {
  const own = await everyOwnAddress()
  return learntGroups(listAccounts().flatMap((account) => cached.correspondence(account.id)), own)
}

export function learntGroups(messages: ReturnType<typeof cached.correspondence>, own: Set<string>): FoundGroup[] {
  const seen = new Map<string, { senders: Set<string>; names: string[] }>()
  for (const m of messages) {
    const from = m.from?.address?.toLowerCase()
    if (!from || own.has(from) || m.to.some((p) => own.has(p.address))) continue
    for (const p of m.to) {
      if (p.address === from) continue
      const entry = seen.get(p.address) ?? { senders: new Set(), names: [] }
      entry.senders.add(from)
      entry.names.push(p.name)
      seen.set(p.address, entry)
    }
  }
  return [...seen]
    .filter(([, e]) => e.senders.size >= 2)
    .map(([address, e]) => ({ address, name: mostOften(e.names), kind: 'learnt', size: null }))
}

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

const MEMBER_PAGES = 5
const MEMBERS_FRESH = HOUR_MS
const members = expiring<string, Promise<Member[] | null>>(MEMBERS_FRESH)

export async function groupMembers(address: string) {
  address = addressKey(address)
  const listed = await addressBooks.directoryMembers(address).catch(() => null)
  if (listed) return listed
  const known = members.get(address)
  if (known) return known
  const asked = microsoftMembersOf(address).catch((error) => (log.warn('groups: could not ask Microsoft who is in a group', { error }), members.delete(address), null))
  members.set(address, asked)
  return asked
}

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
  const { items } = await graphPages(get, `groups/${found.id}/members?$select=displayName,mail&$top=999`, MEMBER_PAGES)
  return items.filter((m: { mail?: string }) => m.mail).map((m: { mail: string; displayName?: string }) => ({ name: m.displayName ?? '', address: m.mail.toLowerCase() }))
}
