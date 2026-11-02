import { listAccounts } from '../accounts/accounts.ts'
import * as cache from '../mail/cache.ts'
import { groupAddresses, groupMembers, membersAllowed } from './groups.ts'
import { identities } from '../accounts/identities.ts'
import { profileOf, savedContacts } from './pictures.ts'
import { NO_REPLY, together } from './together.ts'
import { search as searchEvents } from '../calendar/reading.ts'
import { nameOf } from './save-contact.ts'
import { linkedWith } from './links.ts'
import { recordId } from './duplicates.ts'
import { marked } from './no-answer.ts'
import { whereabouts } from './zones.ts'
import type { Account } from '../accounts/accounts.ts'
import type { Correspondent } from '../api/people.js'
import type { Profile } from './pictures.ts'

// What the person panel shows of someone (see PERSON.md): who they are, from the contacts pictures.js reads, and what you
// have to do with each other, from the copy of mail on this Mac, in every account, without asking a server.

const CONVERSATIONS = 8 // the panel shows five, after leaving out the one open, which may be any of these
const FILES = 6
const EVENTS = 3
// The panel lists this many of a group's members.
const MEMBERS = 50
// Domains people get their mail at, which say nothing of where they work.
const FREE_MAIL = new Set(
  'gmail.com googlemail.com outlook.com hotmail.com hotmail.de live.com live.de msn.com icloud.com me.com mac.com yahoo.com yahoo.de aol.com gmx.de gmx.net gmx.at gmx.ch gmx.com web.de t-online.de freenet.de posteo.de posteo.net mailbox.org proton.me protonmail.com pm.me tutanota.com tuta.io fastmail.com hey.com bluewin.ch'.split(' '),
)
// Mail in these is left out: what nobody sent, and what was thrown away.
const LEFT_OUT: (string | null)[] = ['spam', 'trash', 'drafts']
/** What mail with someone adds up to, as the panel and Contacts read it. */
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
/** Addresses, where a message's sender may have none. */
type Addresses = Set<string | undefined>

/** Everything the panel shows of whoever has `address`. */
export async function personOf(address: string) {
  address = address.trim().toLowerCase()
  const accounts = listAccounts()
  const own: Addresses = new Set((await Promise.all(accounts.map((a) => identities(a)))).flat().map((i) => i.email))
  const profile = (await profileOf(address).catch(() => undefined)) ?? {}
  const contact = (await savedContacts().catch(() => new Map())).get(address)
  const saved = Boolean(contact)
  // Their other addresses are theirs too: the mail with each counts as mail with them.
  const others = (profile.addresses ?? []).map((a) => a.toLowerCase()).filter((a) => a !== address && !own.has(a) && !NO_REPLY.test(a))
  const theirs = new Set([address, ...others])
  const seen = new Set()
  const messages = accounts
    .flatMap((account) => {
      const skip = (cache.folderList(account.id) ?? []).filter((f) => LEFT_OUT.includes(f.role)).map((f) => f.path)
      return [...theirs].flatMap((a) => cache.withAddress(account.id, a, skip))
    })
    .filter((m) => !m.draft && !seen.has(`${m.accountId} ${m.messageId ?? m.id}`) && seen.add(`${m.accountId} ${m.messageId ?? m.id}`))
    .sort((a, b) => b.date.localeCompare(a.date))
  const isThem = (p?: { address?: string }) => theirs.has(p?.address?.toLowerCase() as string)
  const fromThem = messages.filter((m) => isThem(m.from))
  const fromYou = messages.filter((m) => own.has(m.from?.address?.toLowerCase()))
  // When each of their addresses was last written from or to, the newest first.
  const used = [...theirs]
    .map((a) => ({ address: a, last: messages.find((m) => m.from?.address?.toLowerCase() === a || m.to.some((p) => p.address?.toLowerCase() === a))?.date ?? null }))
    .sort((a, b) => (b.last ?? '').localeCompare(a.last ?? ''))
  // Their newest message waits for an answer while it is in the inbox, was written to you and you haven't written since,
  // unless it is marked as needing none.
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

  // Mail about a meeting is no conversation: its meeting shows among their meetings.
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

  // A group address says what it is, and who is in it where a directory says.
  const known = (await groupAddresses().catch(() => [])).find((g) => g.address === address)
  const members = known ? await groupMembers(address).catch(() => null) : null
  // For a Microsoft group whose members its account may not read yet: that account, to ask (an admin) to allow it.
  const allowing = known && !members ? await membersAllowed(address).catch(() => null) : null
  const group = known && {
    kind: known.kind,
    size: members?.length ?? known.size,
    members: members?.slice(0, MEMBERS) ?? null,
    // Whether one of your addresses is in it, where who is in it is known.
    you: members ? members.some((m) => own.has(m.address)) : null,
    ...(allowing && !allowing.allowed && { allow: allowing.account }),
  }

  const domain = address.split('@')[1]
  // Mail many people send through one address, as GitHub's, gives it no name of its own: each message's is the one to show.
  // What a Google other contact gathered under it is as mixed.
  const relay = many(fromThem.map((m) => m.from.name))
  return {
    address,
    // A saved contact goes by the name it is saved with.
    name: relay
      ? ''
      : (group && known.name) || (saved && profile.name) || mostOften(fromThem.map((m) => m.from.name)) || mostOften(messages.flatMap((m) => m.to.filter(isThem).map((p) => p.name))) || profile.name || '',
    addresses: relay ? [] : others,
    used: relay ? [] : used,
    unanswered: waiting,
    meetings: relay || group ? { coming: [], past: [] } : meetingsWith(theirs),
    organization: profile.organization ?? null,
    title: profile.title ?? null,
    department: profile.department ?? null,
    // Whether an account has them among its saved contacts, or Save to contacts may add them.
    saved,
    // Where their contact is kept, by name, while Edit contact may change it there.
    savedIn: contact?.place ? nameOf(contact.place) || null : null,
    // Where the copies kept in sync with it are, by name (links.ts).
    syncedWith: contact?.place ? linkedWith(recordId(contact.place)).map(nameOf).filter(Boolean) : [],
    details: contact?.details ?? null,
    domain: domain && !FREE_MAIL.has(domain) ? domain : null,
    // Mail from a list or a machine says nothing of what you have to do with each other.
    bulk: fromThem.length > 0 && fromThem.every((m) => m.bulk),
    count: messages.length,
    since: messages.at(-1)?.date ?? null,
    fromThem: { count: fromThem.length, last: fromThem[0]?.date ?? null },
    fromYou: { count: fromYou.length, last: fromYou[0]?.date ?? null },
    whereabouts: relay || group ? null : (whereabouts([address])[address] ?? null),
    conversations: conversations.map((c) => ({ ...c, latest: strip(c.latest) })),
    files,
    group: group || null,
    // Until every account's inbox is in the copy, there may be more than it knows.
    syncing: accounts.some((a) => !cache.folder(a.id, 'INBOX')?.complete),
  }
}

/**
 * Everyone you have mail with, for Contacts: whoever you have written to, in any account, and the contacts saved in Google
 * accounts, whose mail with you is often none yet. Each with the name they go by, how much mail you have exchanged and when
 * the last went, newest first; saved contacts without mail follow by name.
 */
export async function contactsOf() {
  const accounts = listAccounts()
  const own: Addresses = new Set((await Promise.all(accounts.map((a) => identities(a)))).flat().map((i) => i.email))
  const saved = await savedContacts().catch(() => new Map<string, Profile>())
  const needsNone = marked()
  const people = new Map<string, Tally>()
  const of = (address: string) => {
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
          const person = of(address)
          if (name) person.toNames.push(name)
          person.count++
          person.fromYou++
          if (!person.last || m.date > person.last) person.last = m.date
          if (!person.lastYou || m.date > person.lastYou) person.lastYou = m.date
        }
      } else if (sender) {
        const person = of(sender)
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
    // The address they last wrote from, or wrote to, stands for them; without mail, the contact's first.
    const main = addresses.map((a) => people.get(a)).filter((p): p is Tally => Boolean(p)).sort((a, b) => (b.last ?? '').localeCompare(a.last ?? ''))[0]?.address ?? addresses[0]
    contacts.push(contact({ ...merged, address: main }, saved.get(main) ?? saved.get(addresses.find((a) => saved.has(a))!), addresses.filter((a) => a !== main)))
    for (const a of addresses) people.delete(a)
  }
  // Who never had a line from you is a contact only if saved: the rest is mostly lists, receipts and strangers.
  for (const person of people.values()) if (person.fromYou) contacts.push(contact(person, undefined, []))
  return contacts.sort((a, b) => (b.last ?? '').localeCompare(a.last ?? '') || (a.name || a.address).localeCompare(b.name || b.address))
}

const blank = (address: string): Tally => ({ address, names: [], toNames: [], count: 0, fromYou: 0, fromThem: 0, last: null, lastYou: null, lastThem: null })

/** Two addresses' mail as one person's. */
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

// Addresses no one answers, which are never suggested as recipients.
const ROBOT = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounce|notifications?)\b/i

/**
 * The people to suggest as recipients, from the copy of all mail in `accounts`: whom you have written to, three for each
 * message, and who wrote to you, one for each, as mail.contacts weighs the newest 500 it fetches; then the contacts saved
 * in Google and Outlook, which may have no mail yet. Each as { name, address, weight }, the weightiest first.
 */
export async function suggestionsOf(accounts: Account[]) {
  const own: Addresses = new Set((await Promise.all(listAccounts().map((a) => identities(a)))).flat().map((i) => i.email))
  const people = new Map<string, { address: string; names: string[]; toNames: string[]; weight: number }>()
  const of = (address: string) => {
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
          const person = of(address)
          if (name) person.toNames.push(name)
          person.weight += 3
        }
      } else if (sender) {
        const person = of(sender)
        if (m.from.name?.trim()) person.names.push(m.from.name)
        person.weight += 1
      }
    }
  }
  const saved = await savedContacts().catch(() => new Map<string, Profile>())
  for (const address of saved.keys()) if (!own.has(address)) of(address)
  return [...people.values()]
    .filter((p) => !ROBOT.test(p.address))
    .map((p) => ({ name: many(p.names) ? '' : mostOften(p.names) || mostOften(p.toNames) || saved.get(p.address)?.name || '', address: p.address, weight: p.weight }))
    .sort((a, b) => b.weight - a.weight)
}

function contact(person: Tally, profile: Profile | undefined, others: string[]): Correspondent {
  const domain = person.address.split('@')[1]
  const theyWrote = person.lastThem && (!person.lastYou || person.lastThem.date > person.lastYou)
  return {
    address: person.address,
    addresses: others,
    // A saved contact goes by the name it is saved with.
    name: profile?.name || (many(person.names) ? '' : mostOften(person.names) || mostOften(person.toNames)) || '',
    organization: profile?.organization ?? null,
    title: profile?.title ?? null,
    domain: domain && !FREE_MAIL.has(domain) ? domain : null,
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

/**
 * The events of the shown calendars that any of `addresses` organizes or is invited to: the next few, soonest first, and
 * the last few, latest first.
 */
function meetingsWith(addresses: Iterable<string>, now = new Date()) {
  const found = new Map()
  for (const address of addresses) {
    try {
      for (const o of searchEvents(`with:${address}`, now)) if (o.status !== 'cancelled') found.set(o.id, o)
    } catch {
      // Without the calendars' copy there are no meetings to show.
    }
  }
  const all = [...found.values()]
  const isComing = (o: (typeof all)[number]) => Date.parse(o.end) > now.getTime()
  return {
    coming: all.filter(isComing).sort((a, b) => Date.parse(a.start) - Date.parse(b.start)).slice(0, EVENTS),
    past: all.filter((o) => !isComing(o)).sort((a, b) => Date.parse(b.start) - Date.parse(a.start)).slice(0, EVENTS),
  }
}

/**
 * A message of the copy as the window lists it, without what only the panel reads of it.
 */
const strip = ({ files, zone, ...summary }: import('../api/mail.js').Summary & { files?: unknown; zone?: unknown }): import('../api/mail.js').Summary => summary

/** The name given most often, or ''. */
function mostOften(names: (string | null | undefined)[]) {
  const counts = new Map()
  for (const name of names) if (name?.trim()) counts.set(name.trim(), (counts.get(name.trim()) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
}

/** Whether `names` are many people's, not one person's: three or more, none of them on half. */
function many(names: (string | null | undefined)[]) {
  const given = names.map((n) => n?.trim()).filter(Boolean)
  const counts = Map.groupBy(given, (n) => n)
  return counts.size >= 3 && Math.max(...[...counts.values()].map((c) => c.length)) * 2 < given.length
}
