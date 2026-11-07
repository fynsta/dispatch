import { listAccounts } from '../accounts/accounts.ts'
import * as cache from '../mail/cache.ts'
import { groupAddresses, groupMembers, membersAllowed } from './groups.ts'
import { identities } from '../accounts/identities.ts'
import { profileOf, savedContacts } from './pictures.ts'
import { together } from './together.ts'
import { labelled } from './address-labels.ts'
import { isFreeMail, isRobot, takesNoReplies } from '../text/addresses.ts'
import { search as searchEvents } from '../calendar/reading.ts'
import { nameOf } from './save-contact.ts'
import { linkedWith } from './links.ts'
import { copyPlaces } from './copies.ts'
import { recordId } from './duplicates.ts'
import { marked } from './no-answer.ts'
import { whereabouts } from './zones.ts'
import type { Account } from '../accounts/accounts.ts'
import type { Correspondent } from '../api/people.js'
import type { Profile } from './sources.ts'
import type { Summary } from '../api/mail.js'
import * as cachePages from '../mail/cachePages.ts'

// What the person panel shows (see PERSON.md): who someone is, from the contacts pictures.ts reads, and what you have to
// do with each other, from the local mail cache of every account, without asking a server.

const CONVERSATIONS = 8 // the panel shows five after leaving out the open one, which may be any of these
const FILES = 6
const EVENTS = 3
// Group members listed in the panel.
const MEMBERS = 50
// Folders ignored: spam, trash and drafts.
const LEFT_OUT: (string | null)[] = ['spam', 'trash', 'drafts']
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
  const own: Addresses = new Set((await Promise.all(accounts.map((a) => identities(a)))).flat().map((i) => i.email))
  const profile = (await profileOf(address).catch(() => undefined)) ?? {}
  const contact = (await savedContacts().catch(() => new Map())).get(address)
  const saved = Boolean(contact)
  // Mail with any of their addresses counts as mail with them.
  const others = (profile.addresses ?? []).map((a) => a.toLowerCase()).filter((a) => a !== address && !own.has(a) && !takesNoReplies(a))
  const theirs = new Set([address, ...others])
  const seen = new Set()
  const messages = accounts
    .flatMap((account) => {
      const skip = (cache.folderList(account.id) ?? []).filter((f) => LEFT_OUT.includes(f.role)).map((f) => f.path)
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
      ? cache.inInbox(newest.accountId, newest.messageId)
      : null

  // Meeting mail isn't a conversation; the meeting is listed under their meetings.
  const conversations = []
  for (const group of Map.groupBy(messages.filter((m) => !m.meeting), (m) => `${m.accountId} ${m.threadId ?? m.parents[0] ?? m.messageId ?? m.id}`).values()) {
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
    savedIn: contact?.place ? nameOf(contact.place) || null : null,
    // Names of the places holding linked copies (links.ts).
    syncedWith: contact?.place ? linkedWith(recordId(contact.place)).map(nameOf).filter(Boolean) : [],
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
    syncing: accounts.some((a) => !cache.folder(a.id, 'INBOX')?.complete),
  }
}

/**
 * Everyone you have mail with, for Contacts: whoever you have written to in any account, plus saved contacts, who often
 * have no mail yet. Each has the name they go by, the mail exchanged and the date of the last; newest first, saved
 * contacts without mail after, by name.
 */
export async function contactsOf() {
  const accounts = listAccounts()
  const own: Addresses = new Set((await Promise.all(accounts.map((a) => identities(a)))).flat().map((i) => i.email))
  const saved = await savedContacts().catch(() => new Map<string, Profile>())
  const needsNone = marked()
  const people = new Map<string, Tally>()
  const tallyFor = (address: string) => {
    let person = people.get(address)
    if (!person) people.set(address, (person = blank(address)))
    return person
  }
  for (const account of accounts) {
    const skip = (cache.folderList(account.id) ?? []).filter((f) => LEFT_OUT.includes(f.role)).map((f) => f.path)
    for (const m of cache.correspondence(account.id, skip)) {
      const sender = m.from?.address?.toLowerCase()
      if (own.has(sender)) {
        for (const [address, name] of new Map(m.to.map((p) => [p.address, p.name]))) {
          if (own.has(address)) continue
          const person = tallyFor(address)
          if (name) person.toNames.push(name)
          person.count++
          person.fromYou++
          if (!person.last || m.date > person.last) person.last = m.date
          if (!person.lastYou || m.date > person.lastYou) person.lastYou = m.date
        }
      } else if (sender) {
        const person = tallyFor(sender)
        person.count++
        person.fromThem++
        if (m.from.name?.trim()) person.names.push(m.from.name)
        if (!person.last || m.date > person.last) person.last = m.date
        if (!person.lastThem || m.date > person.lastThem.date) person.lastThem = { date: m.date, waits: m.inbox && !m.bulk && !m.answered && m.direct.some((a) => own.has(a)) && !needsNone(account.id, m.messageId) }
      }
    }
  }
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
 * Recipient suggestions from the cached mail of `accounts`, weighted like mail.contacts weighs the newest 500 messages it
 * fetches: 3 per message you wrote to someone, 1 per message from someone. Saved contacts follow even without mail.
 * Weightiest first.
 */
export async function suggestionsOf(accounts: Account[]) {
  const own: Addresses = new Set((await Promise.all(listAccounts().map((a) => identities(a)))).flat().map((i) => i.email))
  const people = new Map<string, { address: string; names: string[]; toNames: string[]; weight: number }>()
  const personFor = (address: string) => {
    let person = people.get(address)
    if (!person) people.set(address, (person = { address, names: [], toNames: [], weight: 0 }))
    return person
  }
  for (const account of accounts) {
    const skip = (cache.folderList(account.id) ?? []).filter((f) => LEFT_OUT.includes(f.role)).map((f) => f.path)
    for (const m of cache.correspondence(account.id, skip)) {
      const sender = m.from?.address?.toLowerCase()
      if (own.has(sender)) {
        for (const [address, name] of new Map(m.to.map((p) => [p.address, p.name]))) {
          if (own.has(address)) continue
          const person = personFor(address)
          if (name) person.toNames.push(name)
          person.weight += 3
        }
      } else if (sender) {
        const person = personFor(sender)
        if (m.from.name?.trim()) person.names.push(m.from.name)
        person.weight += 1
      }
    }
  }
  const saved = await savedContacts().catch(() => new Map<string, Profile>())
  for (const address of saved.keys()) if (!own.has(address)) personFor(address)
  return [...people.values()]
    .filter((p) => !isRobot(p.address))
    .map((p) => ({ name: savedName(saved.get(p.address), p.address) || (many(p.names) ? '' : mostOften(p.names) || mostOften(p.toNames)) || '', address: p.address, weight: p.weight }))
    .sort((a, b) => b.weight - a.weight)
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
  const isComing = (o: (typeof all)[number]) => Date.parse(o.end) > now.getTime()
  return {
    coming: all.filter(isComing).sort((a, b) => Date.parse(a.start) - Date.parse(b.start)).slice(0, EVENTS),
    past: all.filter((o) => !isComing(o)).sort((a, b) => Date.parse(b.start) - Date.parse(a.start)).slice(0, EVENTS),
  }
}

/** A message summary without the fields only the panel reads. */
const strip = ({ files, zone, ...summary }: Summary & { files?: unknown; zone?: unknown }): Summary => summary

/** The domain of someone's address when it says where they work, which a consumer mail domain doesn't. */
function workDomain(address: string) {
  const domain = address.split('@')[1]
  return domain && !isFreeMail(domain) ? domain : null
}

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
