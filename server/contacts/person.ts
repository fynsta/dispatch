import { listAccounts } from '../accounts/accounts.ts'
import * as cached from '../mail/cacheReading.ts'
import { groupAddresses, groupMembers, membersAllowed } from './groupAddresses.ts'
import { everyOwnAddress } from '../mail/identities.ts'
import { profileOf, savedContacts } from './saved.ts'
import { addressesOfProfile, together } from './together.ts'
import { labelled } from './address-labels.ts'
import { isRobot, nameOf, workDomain } from '../text/addresses.ts'
import { search as searchEvents } from '../calendar/reading.ts'
import { placeName } from './save-contact.ts'
import { linkedWith } from './links.ts'
import { copyPlaces } from './copies.ts'
import { recordId } from './duplicates.ts'
import { marked } from './no-answer.ts'
import { whereabouts } from './zones.ts'
import type { Account } from '../accounts/accounts.ts'
import type { Contact, Correspondent } from '../api/people.js'
import type { Profile } from './sources.ts'
import type { Summary } from '../api/mail.js'
import * as cachePages from '../mail/cachePages.ts'
import { conversationsOf } from '../mail/threading.ts'
import { contacts as mailContacts } from '../mail/correspondents.ts'
import { perAccount } from '../accounts/peraccount.ts'
import { msOf } from '../text/dates.ts'

// What the person panel shows (see PERSON.md): who someone is, from the contacts saved.ts reads, and what you have to
// do with each other, from the local mail cache of every account, without asking a server.

const CONVERSATIONS = 8 // the panel shows five after leaving out the open one, which may be any of these
const FILES = 6
const EVENTS = 3
// Group members listed in the panel.
const MEMBERS = 50
/** Mail totals with one person, for the panel and Contacts. */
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
}
/** Addresses; a message's sender may have none. */
type Addresses = Set<string | undefined>

/** Everything the person panel shows for `address`. */
export async function personOf(address: string) {
  address = address.trim().toLowerCase()
  const accounts = listAccounts()
  const own: Addresses = await everyOwnAddress()
  const profile = (await profileOf(address).catch(() => undefined)) ?? {}
  const contact = (await savedContacts().catch(() => new Map())).get(address)
  const saved = Boolean(contact)
  // Mail with any of their addresses counts as mail with them.
  const others = addressesOfProfile(address, profile, own).filter((a) => a !== address)
  const theirs = new Set([address, ...others])
  const seen = new Set()
  const messages = accounts
    .flatMap((account) => {
      const skip = cached.leftOut(account.id)
      return [...theirs].flatMap((a) => cachePages.withAddress(account.id, a, skip))
    })
    .filter((m) => !m.draft && !seen.has(`${m.accountId} ${m.messageId ?? m.id}`) && seen.add(`${m.accountId} ${m.messageId ?? m.id}`))
    .sort((a, b) => b.date.localeCompare(a.date))
  const isThem = (p?: { address?: string }) => theirs.has(p?.address?.toLowerCase() as string)
  const fromThem = messages.filter((m) => isThem(m.from))
  const fromYou = messages.filter((m) => own.has(m.from?.address?.toLowerCase()))
  // Each of their addresses with the date of the latest message from or to it, newest first.
  const used = [...theirs]
    .map((a) => ({ address: a, last: messages.find((m) => m.from?.address?.toLowerCase() === a || m.to.some((p) => p.address?.toLowerCase() === a))?.date ?? null }))
    .sort((a, b) => (b.last ?? '').localeCompare(a.last ?? ''))
  // Their newest message waits for an answer when it is in the inbox, was sent to you, is neither bulk nor answered,
  // you haven't written since, and it isn't marked as needing none.
  const newest = fromThem[0]
  const waiting =
    newest &&
    !newest.bulk &&
    !newest.answered &&
    newest.date > (fromYou[0]?.date ?? '') &&
    newest.to.some((p) => own.has(p.address?.toLowerCase())) &&
    !marked()(newest.accountId, newest.messageId)
      ? cached.inInbox(newest.accountId, newest.messageId)
      : null

  // Meeting mail isn't a conversation; the meeting is listed under their meetings.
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
  const files = messages
    .flatMap((m) => m.files.map((f: { name: string; size: number; type: string }) => ({ ...f, date: m.date, fromYou: own.has(m.from?.address?.toLowerCase()), message: strip(m) })))
    .slice(0, FILES)

  // A group address shows its kind, and its members where a directory knows them.
  const known = (await groupAddresses().catch(() => [])).find((g) => g.address === address)
  const members = known ? await groupMembers(address).catch(() => null) : null
  // For a Microsoft group whose members the account can't read yet: the account an admin has to allow.
  const allowing = known && !members ? await membersAllowed(address).catch(() => null) : null
  const group = known && {
    kind: known.kind,
    size: members?.length ?? known.size,
    members: members?.slice(0, MEMBERS) ?? null,
    // Whether one of your addresses is a member; null when the members are unknown.
    you: members ? members.some((m) => own.has(m.address)) : null,
    ...(allowing && !allowing.allowed && { allow: allowing.account }),
  }

  // An address many people send through (GitHub's, say) has no name of its own; each message's name is shown instead.
  // A Google other contact gathered under it is just as mixed.
  const relay = many(fromThem.map((m) => m.from.name))
  const bulk = fromThem.length > 0 && fromThem.every((m) => m.bulk)
  const mailIn = [...new Set<string>(messages.map((m) => m.accountId))]
  return {
    address,
    // A saved contact keeps its saved name.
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
    // Whether an account has them among its saved contacts.
    saved,
    // Name of the account or book holding their contact, when Edit contact can change it.
    savedIn: contact?.place ? placeName(contact.place) || null : null,
    // Names of the places holding linked copies (links.ts).
    syncedWith: contact?.place ? linkedWith(recordId(contact.place)).map(placeName).filter(Boolean) : [],
    mailIn,
    copyTo: saved && !relay && !bulk && !group ? await copyPlaces(address, [...theirs], mailIn).catch(() => []) : [],
    details: contact?.details ?? null,
    domain: workDomain(address),
    // Only mailing-list or automated mail: nothing to act on between you.
    bulk,
    count: messages.length,
    since: messages.at(-1)?.date ?? null,
    fromThem: { count: fromThem.length, last: fromThem[0]?.date ?? null },
    fromYou: { count: fromYou.length, last: fromYou[0]?.date ?? null },
    whereabouts: relay || group ? null : (whereabouts([address])[address] ?? null),
    conversations: conversations.map((c) => ({ ...c, latest: strip(c.latest) })),
    files,
    group: group || null,
    // True until every account's inbox is fully cached, so the numbers may be incomplete.
    syncing: accounts.some((a) => !cached.folder(a.id, 'INBOX')?.complete),
  }
}

/**
 * Everyone you have mail with, for Contacts: whoever you have written to in any account, plus saved contacts, who often
 * have no mail yet. Each has the name they go by, the mail exchanged and the date of the last; newest first, saved
 * contacts without mail after, by name.
 */
export async function contactsOf() {
  const accounts = listAccounts()
  const own: Addresses = await everyOwnAddress()
  const saved = await savedContacts().catch(() => new Map<string, Profile>())
  const people = correspondents(accounts, own)
  const contacts: Correspondent[] = []
  for (const addresses of together(saved, own)) {
    const merged = addresses.map((a) => people.get(a) ?? blank(a)).reduce(merge)
    // The address they last wrote from or to stands for them; without mail, the contact's first.
    const main = addresses.map((a) => people.get(a)).filter((p): p is Tally => Boolean(p)).sort((a, b) => (b.last ?? '').localeCompare(a.last ?? ''))[0]?.address ?? addresses[0]
    contacts.push(contact({ ...merged, address: main }, saved.get(main) ?? saved.get(addresses.find((a) => saved.has(a))!), addresses.filter((a) => a !== main)))
    for (const a of addresses) people.delete(a)
  }
  // Someone you never wrote to appears only if saved; the rest is mostly lists, receipts and strangers.
  for (const person of people.values()) if (person.fromYou) contacts.push(contact(person, undefined, []))
  return contacts.sort((a, b) => (b.last ?? '').localeCompare(a.last ?? '') || (a.name || a.address).localeCompare(b.name || b.address))
}

const blank = (address: string): Tally => ({ address, names: [], toNames: [], count: 0, fromYou: 0, fromThem: 0, last: null, lastYou: null, lastThem: null })

/** Adds up the mail of two addresses of one person. */
const merge = (a: Tally, b: Tally): Tally => ({
  address: a.address,
  names: [...a.names, ...b.names],
  toNames: [...a.toNames, ...b.toNames],
  count: a.count + b.count,
  fromYou: a.fromYou + b.fromYou,
  fromThem: a.fromThem + b.fromThem,
  last: [a.last, b.last].filter(Boolean).sort().at(-1) ?? null,
  lastYou: [a.lastYou, b.lastYou].filter(Boolean).sort().at(-1) ?? null,
  lastThem: [a.lastThem, b.lastThem].filter((l): l is NonNullable<Tally['lastThem']> => Boolean(l)).sort((x, y) => x.date.localeCompare(y.date)).at(-1) ?? null,
})

/**
 * Recipient suggestions from the cached mail of `accounts` and the people `fetched` from other accounts' servers (as
 * mail.contacts weighs them: 3 per message you wrote to someone, 1 per message from someone), and saved contacts even
 * without mail, by the name saved for them. Weightiest first.
 */
export async function suggestionsOf(accounts: Account[], fetched: Contact[] = []) {
  const own: Addresses = await everyOwnAddress()
  const saved = await savedContacts().catch(() => new Map<string, Profile>())
  const people = new Map<string, Contact>()
  const add = ({ name, address, weight }: Contact) => {
    if (own.has(address) || isRobot(address)) return
    const known = people.get(address)
    people.set(address, { name: known?.name || name, address, weight: (known?.weight ?? 0) + weight })
  }
  for (const p of correspondents(accounts, own).values()) add({ name: (many(p.names) ? '' : mostOften(p.names) || mostOften(p.toNames)) || '', address: p.address, weight: 3 * p.fromYou + p.fromThem })
  for (const p of fetched) add({ ...p, name: nameOf(p.name, p.address) })
  for (const address of saved.keys()) add({ name: '', address, weight: 0 })
  return [...people.values()].map((p) => ({ ...p, name: savedName(saved.get(p.address), p.address) || p.name })).sort((a, b) => b.weight - a.weight)
}

/**
 * Recipient suggestions from every account. Accounts whose inbox is fully in the copy suggest from all their mail there;
 * the others from their newest 500 messages, fetched over IMAP.
 */
export async function suggestions() {
  const accounts = listAccounts()
  const copied = accounts.filter((account) => cached.folder(account.id, 'INBOX')?.complete)
  const fetched = await perAccount('contacts', accounts.filter((account) => !copied.includes(account)), async (account) => ({ people: await mailContacts(account) }))
  return suggestionsOf(copied, fetched.flatMap((result) => result.people ?? []))
}

/**
 * Everyone but `own` in the cached mail of `accounts`, by address: the names they write under and are written to by,
 * and the mail that went to them and came from them.
 */
function correspondents(accounts: Pick<Account, 'id'>[], own: Addresses) {
  const needsNone = marked()
  const people = new Map<string, Tally>()
  const tallyFor = (address: string) => {
    let person = people.get(address)
    if (!person) people.set(address, (person = blank(address)))
    return person
  }
  const later = (last: string | null, date: string) => (!last || date > last ? date : last)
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
        }
      } else if (sender) {
        const person = tallyFor(sender)
        person.count++
        person.fromThem++
        if (m.from.name?.trim()) person.names.push(m.from.name)
        person.last = later(person.last, m.date)
        if (!person.lastThem || m.date > person.lastThem.date) person.lastThem = { date: m.date, waits: m.inbox && !m.bulk && !m.answered && m.direct.some((a) => own.has(a)) && !needsNone(account.id, m.messageId) }
      }
    }
  }
  return people
}

/** Whom the user has mail with in `accounts`, by the name they go by, the most mail first. */
export async function mostMailedWith(accounts: Pick<Account, 'id'>[]) {
  const people = [...correspondents(accounts, await everyOwnAddress()).values()]
  return people.map((p) => ({ name: (p.names[0] ?? p.toNames[0] ?? '').trim(), address: p.address, count: p.count })).sort((a, b) => b.count - a.count)
}

function contact(person: Tally, profile: Profile | undefined, others: string[]): Correspondent {
  const theyWrote = person.lastThem && (!person.lastYou || person.lastThem.date > person.lastYou)
  return {
    address: person.address,
    addresses: others,
    // A saved contact keeps its saved name.
    name: profile?.name || (many(person.names) ? '' : mostOften(person.names) || mostOften(person.toNames)) || '',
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

/** Events on the shown calendars that any of `addresses` organizes or is invited to: the next few (soonest first) and the last few (latest first). */
function meetingsWith(addresses: Iterable<string>, now = new Date()) {
  const found = new Map()
  for (const address of addresses) {
    try {
      for (const o of searchEvents(`with:${address}`, now)) if (o.status !== 'cancelled') found.set(o.id, o)
    } catch {
      // No calendar cache, no meetings to show.
    }
  }
  const all = [...found.values()]
  const isComing = (o: (typeof all)[number]) => msOf(o.end) > now.getTime()
  return {
    coming: all.filter(isComing).sort((a, b) => msOf(a.start) - msOf(b.start)).slice(0, EVENTS),
    past: all.filter((o) => !isComing(o)).sort((a, b) => msOf(b.start) - msOf(a.start)).slice(0, EVENTS),
  }
}

/** A message summary without the fields only the panel reads. */
const strip = ({ files, zone, ...summary }: Summary & { files?: unknown; zone?: unknown }): Summary => summary

/** The domain of someone's address when it says where they work, which a consumer mail domain doesn't. */
/** The most frequent name, or ''. */
function mostOften(names: (string | null | undefined)[]) {
  const counts = new Map()
  for (const name of names) if (name?.trim()) counts.set(name.trim(), (counts.get(name.trim()) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
}

/** How a saved contact is named at `address`: its name and the address's label; '' for no saved name or label. */
const savedName = (profile: Profile | undefined, address: string) => labelled(profile?.name?.trim() ?? '', profile?.labels?.[address])

/** Whether `names` belong to many people rather than one: at least three distinct, none covering half the messages. */
function many(names: (string | null | undefined)[]) {
  const given = names.map((n) => n?.trim()).filter(Boolean)
  const counts = Map.groupBy(given, (n) => n)
  return counts.size >= 3 && Math.max(...[...counts.values()].map((c) => c.length)) * 2 < given.length
}
