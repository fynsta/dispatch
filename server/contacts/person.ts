import { listAccounts } from '../accounts/accounts.ts'
import * as cached from '../mail/cacheReading.ts'
import { groupAddresses, groupMembers, membersAllowed } from './groupAddresses.ts'
import { everyOwnAddress } from '../mail/identities.ts'
import { profileOf, savedContacts } from './saved.ts'
import { addressesOfProfile, together } from './together.ts'
import { labelled } from './address-labels.ts'
import { addressKey, byUse, isRobot, ownBy, mostOften, nameOf, workDomain } from '../text/addresses.ts'
import { search as searchEvents } from '../calendar/reading.ts'
import { placeName } from './save-contact.ts'
import { linkedWith } from './links.ts'
import { copyPlaces } from './copies.ts'
import { recordId } from './duplicates.ts'
import { needsNoAnswer } from './no-answer.ts'
import { whereabouts } from './zones.ts'
import type { Account } from '../accounts/accounts.ts'
import type { Contact, Correspondent } from '../api/people.ts'
import type { Profile } from './sources.ts'
import type { Summary } from '../api/mail.ts'
import * as cacheSearch from '../mail/cacheSearch.ts'
import { conversationsOf } from '../mail/threading.ts'
import { contacts as mailContacts } from '../mail/correspondents.ts'
import { perAccount } from '../accounts/peraccount.ts'
import { Occurrence } from '../api/calendar.ts'

const CONVERSATIONS = 8
const FILES = 6
const EVENTS = 3
const MEMBERS = 50
type Tally = {
  address: string
  names: string[]
  toNames: string[]
  count: number
  fromYou: number
  fromThem: number
  last: string | null
  lastYou: string | null
  lastThem: { date: string; waits: boolean } | null
  yours: string[]
}
type Addresses = Set<string | undefined>

export async function personOf(address: string) {
  address = addressKey(address)
  const accounts = listAccounts()
  const own: Addresses = await everyOwnAddress()
  const profile = (await profileOf(address).catch(() => undefined)) ?? {}
  const contact = (await savedContacts().catch(() => new Map())).get(address)
  const saved = Boolean(contact)
  const others = addressesOfProfile(address, profile, own).filter((a) => a !== address)
  const theirs = new Set([address, ...others])
  const messages = messagesWith(accounts, theirs)
  const isThem = (p?: { address?: string }) => theirs.has(p?.address?.toLowerCase() as string)
  const isOwn = ownBy(own)
  const fromThem = messages.filter((m) => isThem(m.from))
  const fromYou = messages.filter((m) => isOwn(m.from))
  const used = lastUsed(theirs, messages)
  const waiting = waitingFrom(fromThem[0], fromYou[0], isOwn)
  const conversations = recentConversations(messages)
  const files = filesIn(messages, isOwn)
  const { known, group } = await groupOf(address, own)

  const relay = many(fromThem.map((m) => m.from.name))
  const bulk = fromThem.length > 0 && fromThem.every((m) => m.bulk)
  const mailIn = [...new Set<string>(messages.map((m) => m.accountId))]
  return {
    address,
    name: relay
      ? ''
      : (group && known.name) || (saved && profile.name) || mostOften(fromThem.map((m) => m.from.name)) || mostOften(messages.flatMap((m) => m.to.filter(isThem).map((p) => p.name))) || profile.name || '',
    addresses: relay ? [] : others,
    labels: relay || !saved ? {} : (profile.labels ?? {}),
    used: relay ? [] : used,
    unanswered: waiting,
    meetings: relay || group ? { coming: [], past: [] } : meetingsWith(theirs),
    organization: profile.organization ?? null,
    title: profile.title ?? null,
    department: profile.department ?? null,
    saved,
    savedIn: contact?.place ? placeName(contact.place) || null : null,
    syncedWith: contact?.place ? linkedWith(recordId(contact.place)).map(placeName).filter(Boolean) : [],
    mailIn,
    copyTo: saved && !relay && !bulk && !group ? await copyPlaces(address, [...theirs], mailIn).catch(() => []) : [],
    details: contact?.details ?? null,
    domain: workDomain(address),
    bulk,
    count: messages.length,
    since: messages.at(-1)?.date ?? null,
    fromThem: { count: fromThem.length, last: fromThem[0]?.date ?? null },
    fromYou: { count: fromYou.length, last: fromYou[0]?.date ?? null },
    whereabouts: relay || group ? null : (whereabouts([address])[address] ?? null),
    conversations: conversations.map((c) => ({ ...c, latest: strip(c.latest) })),
    files,
    group,
    syncing: accounts.some((a) => !cached.isCopied(a.id)),
  }
}

type Kept = ReturnType<typeof cacheSearch.withAddress>[number]
type Owned = ReturnType<typeof ownBy>

function messagesWith(accounts: Pick<Account, 'id'>[], theirs: Set<string>) {
  const seen = new Set<string>()
  const once = (m: Kept) => {
    const key = `${m.accountId} ${m.messageId ?? m.id}`
    return !seen.has(key) && Boolean(seen.add(key))
  }
  return accounts
    .flatMap((account) => [...theirs].flatMap((a) => cacheSearch.withAddress(account.id, a, cached.leftOut(account.id))))
    .filter((m) => !m.draft && once(m))
    .sort((a, b) => b.date.localeCompare(a.date))
}

const lastUsed = (theirs: Set<string>, messages: Kept[]) =>
  [...theirs]
    .map((a) => ({ address: a, last: messages.find((m) => m.from?.address?.toLowerCase() === a || m.to.some((p) => p.address?.toLowerCase() === a))?.date ?? null }))
    .sort((a, b) => (b.last ?? '').localeCompare(a.last ?? ''))

function waitingFrom(newest: Kept | undefined, yours: Kept | undefined, isOwn: Owned) {
  const waits = newest && !newest.bulk && !newest.answered && newest.date > (yours?.date ?? '') && newest.to.some(isOwn) && !needsNoAnswer()(newest.accountId, newest.messageId)
  return waits ? cached.inInbox(newest.accountId, newest.messageId) : null
}

function recentConversations(messages: Kept[]) {
  const conversations = []
  for (const group of conversationsOf(messages.filter((m) => !m.meeting), (m) => m.accountId)) {
    conversations.push({
      latest: group[0],
      count: group.length,
      threadId: group[0].threadId,
      ids: [...new Set<string>(group.flatMap((m) => [m.messageId, ...m.parents]).filter((id): id is string => Boolean(id)))],
    })
    if (conversations.length === CONVERSATIONS) break
  }
  return conversations
}

const filesIn = (messages: Kept[], isOwn: Owned) =>
  messages.flatMap((m) => m.files.map((f: { name: string; size: number; type: string }) => ({ ...f, date: m.date, fromYou: isOwn(m.from), message: strip(m) }))).slice(0, FILES)

async function groupOf(address: string, own: Addresses) {
  const known = (await groupAddresses().catch(() => [])).find((g) => g.address === address)
  if (!known) return { known, group: null }
  const members = await groupMembers(address).catch(() => null)
  const allowing = members ? null : await membersAllowed(address).catch(() => null)
  const group = {
    kind: known.kind,
    size: members?.length ?? known.size,
    members: members?.slice(0, MEMBERS) ?? null,
    you: members ? members.some((m) => own.has(m.address)) : null,
    ...(allowing && !allowing.allowed && { allow: allowing.account }),
  }
  return { known, group }
}

export async function contactsOf({ senders = false } = {}) {
  const accounts = listAccounts()
  const own: Addresses = await everyOwnAddress()
  const saved = await savedContacts().catch(() => new Map<string, Profile>())
  const people = correspondents(accounts, own)
  const contacts: Correspondent[] = []
  for (const addresses of together(saved, own)) {
    const merged = addresses.map((a) => people.get(a) ?? blank(a)).reduce(merge)
    const main = addresses.map((a) => people.get(a)).filter((p): p is Tally => Boolean(p)).sort((a, b) => (b.last ?? '').localeCompare(a.last ?? ''))[0]?.address ?? addresses[0]
    contacts.push(contact({ ...merged, address: main }, saved.get(main) ?? saved.get(addresses.find((a) => saved.has(a))!), addresses.filter((a) => a !== main)))
    for (const a of addresses) people.delete(a)
  }
  for (const person of people.values()) if (senders || person.fromYou) contacts.push(contact(person, undefined, []))
  return contacts.sort((a, b) => (b.last ?? '').localeCompare(a.last ?? '') || (a.name || a.address).localeCompare(b.name || b.address))
}

const blank = (address: string): Tally => ({ address, names: [], toNames: [], count: 0, fromYou: 0, fromThem: 0, last: null, lastYou: null, lastThem: null, yours: [] })

const later = (last: string | null, date: string) => (!last || date > last ? date : last)

const nameFromMail = (p: Tally) => (many(p.names) ? '' : mostOften(p.names) || mostOften(p.toNames)) || ''

const merge = (a: Tally, b: Tally): Tally => ({
  address: a.address,
  names: [...a.names, ...b.names],
  toNames: [...a.toNames, ...b.toNames],
  count: a.count + b.count,
  fromYou: a.fromYou + b.fromYou,
  fromThem: a.fromThem + b.fromThem,
  last: b.last ? later(a.last, b.last) : a.last,
  lastYou: b.lastYou ? later(a.lastYou, b.lastYou) : a.lastYou,
  yours: [...a.yours, ...b.yours],
  lastThem: [a.lastThem, b.lastThem].filter((l): l is NonNullable<Tally['lastThem']> => Boolean(l)).sort((x, y) => x.date.localeCompare(y.date)).at(-1) ?? null,
})

export async function suggestionsOf(accounts: Account[], fetched: Contact[] = []) {
  const own: Addresses = await everyOwnAddress()
  const saved = await savedContacts().catch(() => new Map<string, Profile>())
  const people = new Map<string, Contact>()
  const add = ({ name, address, weight, yours }: Contact) => {
    if (own.has(address) || isRobot(address)) return
    const known = people.get(address)
    people.set(address, { name: known?.name || name, address, weight: (known?.weight ?? 0) + weight, yours: [...new Set([...(known?.yours ?? []), ...yours])] })
  }
  for (const p of correspondents(accounts, own).values()) add({ name: nameFromMail(p), address: p.address, weight: 3 * p.fromYou + p.fromThem, yours: byUse(p.yours) })
  for (const p of fetched) add({ ...p, name: nameOf(p.name, p.address) })
  for (const address of saved.keys()) add({ name: '', address, weight: 0, yours: [] })
  return [...people.values()].map((p) => ({ ...p, name: savedName(saved.get(p.address), p.address) || p.name })).sort((a, b) => b.weight - a.weight)
}

export async function suggestions() {
  const accounts = listAccounts()
  const copied = accounts.filter((account) => cached.isCopied(account.id))
  const fetched = await perAccount('contacts', accounts.filter((account) => !copied.includes(account)), async (account) => ({ people: await mailContacts(account) }))
  return suggestionsOf(copied, fetched.flatMap((result) => result.people ?? []))
}

function correspondents(accounts: Pick<Account, 'id'>[], own: Addresses) {
  const needsNone = needsNoAnswer()
  const people = new Map<string, Tally>()
  const tallyFor = (address: string) => {
    let person = people.get(address)
    if (!person) people.set(address, (person = blank(address)))
    return person
  }
  for (const account of accounts) {
    for (const m of cached.correspondence(account.id)) {
      const sender = m.from?.address?.toLowerCase()
      if (own.has(sender)) {
        for (const [address, name] of new Map(m.to.map((p) => [p.address, p.name]))) {
          if (own.has(address)) continue
          const person = tallyFor(address)
          if (name) person.toNames.push(name)
          person.count++
          person.fromYou++
          person.last = later(person.last, m.date)
          person.lastYou = later(person.lastYou, m.date)
          person.yours.push(sender)
        }
      } else if (sender) {
        const person = tallyFor(sender)
        person.count++
        person.fromThem++
        if (m.from.name?.trim()) person.names.push(m.from.name)
        person.yours.push(...m.to.map((p) => p.address).filter((a) => own.has(a)))
        person.last = later(person.last, m.date)
        if (!person.lastThem || m.date > person.lastThem.date) person.lastThem = { date: m.date, waits: m.inbox && !m.bulk && !m.answered && m.direct.some((a) => own.has(a)) && !needsNone(account.id, m.messageId) }
      }
    }
  }
  return people
}

export const mailedWith = async (accounts: Pick<Account, 'id'>[]) => [...correspondents(accounts, await everyOwnAddress()).values()].map((p) => contact(p, undefined, []))

export async function mostMailedWith(accounts: Pick<Account, 'id'>[]) {
  const people = [...correspondents(accounts, await everyOwnAddress()).values()]
  return people.map((p) => ({ name: (p.names[0] ?? p.toNames[0] ?? '').trim(), address: p.address, count: p.count })).sort((a, b) => b.count - a.count)
}

function contact(person: Tally, profile: Profile | undefined, others: string[]): Correspondent {
  const theyWrote = person.lastThem && (!person.lastYou || person.lastThem.date > person.lastYou)
  return {
    address: person.address,
    addresses: others,
    name: profile?.name || nameFromMail(person),
    organization: profile?.organization ?? null,
    title: profile?.title ?? null,
    domain: workDomain(person.address),
    saved: Boolean(profile),
    birthday: profile?.details?.birthday ?? null,
    count: person.count,
    fromYou: person.fromYou,
    fromThem: person.fromThem,
    last: person.last,
    lastFrom: person.last ? (theyWrote ? 'them' : 'you') : null,
    unanswered: Boolean(theyWrote && person.lastThem?.waits),
  }
}

function meetingsWith(addresses: Iterable<string>) {
  const now = new Date()
  const found = new Map<string, Occurrence>()
  for (const address of addresses) {
    try {
      for (const o of searchEvents(`with:${address}`, now)) if (!o.isCancelled) found.set(o.id, o)
    } catch {
    }
  }
  const all = [...found.values()]
  const isOver = (o: Occurrence) => o.isOver(now.getTime())
  return {
    coming: all.filter((o) => !isOver(o)).sort(Occurrence.byStart).slice(0, EVENTS),
    past: all.filter(isOver).sort((a, b) => Occurrence.byStart(b, a)).slice(0, EVENTS),
  }
}

const strip = ({ files, zone, ...summary }: Summary & { files?: unknown; zone?: unknown }): Summary => summary

const savedName = (profile: Profile | undefined, address: string) => labelled(profile?.name?.trim() ?? '', profile?.labels?.[address])

function many(names: (string | null | undefined)[]) {
  const given = names.map((n) => n?.trim()).filter(Boolean)
  const counts = Map.groupBy(given, (n) => n)
  return counts.size >= 3 && Math.max(...[...counts.values()].map((c) => c.length)) * 2 < given.length
}
