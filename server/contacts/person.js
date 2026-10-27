import { listAccounts } from '../accounts/accounts.js'
import * as cache from '../mail/cache.js'
import { groupAddresses, groupMembers, membersAllowed } from './groups.js'
import { identities } from '../accounts/identities.js'
import { profileOf, savedContacts } from './pictures.js'

// What the person panel shows of someone (see PERSON.md): who they are, from the contacts pictures.js reads, and what you
// have to do with each other, from the copy of mail on this Mac, in every account, without asking a server.

const CONVERSATIONS = 8 // the panel shows five, after leaving out the one open, which may be any of these
const FILES = 6
// The panel lists this many of a group's members.
const MEMBERS = 50
// Domains people get their mail at, which say nothing of where they work.
const FREE_MAIL = new Set(
  'gmail.com googlemail.com outlook.com hotmail.com hotmail.de live.com live.de msn.com icloud.com me.com mac.com yahoo.com yahoo.de aol.com gmx.de gmx.net gmx.at gmx.ch gmx.com web.de t-online.de freenet.de posteo.de posteo.net mailbox.org proton.me protonmail.com pm.me tutanota.com tuta.io fastmail.com hey.com bluewin.ch'.split(' '),
)
// Mail in these is left out: what nobody sent, and what was thrown away.
const LEFT_OUT = ['spam', 'trash', 'drafts']
// Addresses nobody reads, as GitHub's rubocop@noreply.github.com: no one's other address worth showing.
const NO_REPLY = /(^|[.@_+-])(no-?reply|do-?not-?reply)([.@_+-]|$)/i

/** Everything the panel shows of whoever has `address`. */
export async function personOf(address) {
  address = address.trim().toLowerCase()
  const accounts = listAccounts()
  const own = new Set((await Promise.all(accounts.map(identities))).flat().map((i) => i.email))
  const profile = (await profileOf(address).catch(() => undefined)) ?? {}
  const saved = (await savedContacts().catch(() => new Map())).has(address)
  const messages = accounts
    .flatMap((account) => {
      const skip = (cache.folderList(account.id) ?? []).filter((f) => LEFT_OUT.includes(f.role)).map((f) => f.path)
      return cache.withAddress(account.id, address, skip)
    })
    .filter((m) => !m.draft)
    .sort((a, b) => b.date.localeCompare(a.date))
  const isThem = (p) => p?.address?.toLowerCase() === address
  const fromThem = messages.filter((m) => isThem(m.from))
  const fromYou = messages.filter((m) => own.has(m.from?.address?.toLowerCase()))

  const conversations = []
  for (const group of Map.groupBy(messages, (m) => `${m.accountId} ${m.threadId ?? m.parents[0] ?? m.messageId ?? m.id}`).values()) {
    conversations.push({
      latest: group[0],
      count: group.length,
      threadId: group[0].threadId,
      ids: [...new Set(group.flatMap((m) => [m.messageId, ...m.parents]).filter(Boolean))],
    })
    if (conversations.length === CONVERSATIONS) break
  }
  const files = messages
    .flatMap((m) => m.files.map((f) => ({ ...f, date: m.date, fromYou: own.has(m.from?.address?.toLowerCase()), message: strip(m) })))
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
  const zoned = fromThem.find((m) => m.zone)
  return {
    address,
    name: relay ? '' : (group && known.name) || mostOften(fromThem.map((m) => m.from.name)) || mostOften(messages.flatMap((m) => m.to.filter(isThem).map((p) => p.name))) || profile.name || '',
    addresses: relay ? [] : (profile.addresses ?? []).filter((a) => !NO_REPLY.test(a)),
    organization: profile.organization ?? null,
    title: profile.title ?? null,
    department: profile.department ?? null,
    // Whether an account has them among its saved contacts, or Save to contacts may add them.
    saved,
    domain: domain && !FREE_MAIL.has(domain) ? domain : null,
    // Mail from a list or a machine says nothing of what you have to do with each other.
    bulk: fromThem.length > 0 && fromThem.every((m) => m.bulk),
    count: messages.length,
    since: messages.at(-1)?.date ?? null,
    fromThem: { count: fromThem.length, last: fromThem[0]?.date ?? null },
    fromYou: { count: fromYou.length, last: fromYou[0]?.date ?? null },
    // Their offset from UTC as their newest message gave it, for the time it is where they are.
    zone: relay ? null : (zoned?.zone ?? null),
    // When that message was sent, for telling whether the offset was this Mac's then.
    zoneAt: relay ? null : (zoned?.date ?? null),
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
  const own = new Set((await Promise.all(accounts.map(identities))).flat().map((i) => i.email))
  const saved = await savedContacts().catch(() => new Map())
  const people = new Map()
  const of = (address) => {
    let person = people.get(address)
    if (!person) people.set(address, (person = { address, names: [], toNames: [], count: 0, fromYou: 0, fromThem: 0, last: null }))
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
        }
      } else if (sender) {
        const person = of(sender)
        person.count++
        person.fromThem++
        if (m.from.name?.trim()) person.names.push(m.from.name)
        if (!person.last || m.date > person.last) person.last = m.date
      }
    }
  }
  const contacts = []
  for (const person of people.values()) {
    const profile = saved.get(person.address)
    // Who never had a line from you is a contact only if saved: the rest is mostly lists, receipts and strangers.
    if (!person.fromYou && !profile) continue
    contacts.push(contact(person, profile))
  }
  for (const [address, profile] of saved) if (!people.has(address) && !own.has(address)) contacts.push(contact({ address, names: [], toNames: [], count: 0, fromYou: 0, fromThem: 0, last: null }, profile))
  return contacts.sort((a, b) => (b.last ?? '').localeCompare(a.last ?? '') || (a.name || a.address).localeCompare(b.name || b.address))
}

// Addresses no one answers, which are never suggested as recipients.
const ROBOT = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounce|notifications?)\b/i

/**
 * The people to suggest as recipients, from the copy of all mail in `accounts`: whom you have written to, three for each
 * message, and who wrote to you, one for each, as mail.contacts weighs the newest 500 it fetches; then the contacts saved
 * in Google and Outlook, which may have no mail yet. Each as { name, address, weight }, the weightiest first.
 */
export async function suggestionsOf(accounts) {
  const own = new Set((await Promise.all(listAccounts().map(identities))).flat().map((i) => i.email))
  const people = new Map()
  const of = (address) => {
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
  const saved = await savedContacts().catch(() => new Map())
  for (const address of saved.keys()) if (!own.has(address)) of(address)
  return [...people.values()]
    .filter((p) => !ROBOT.test(p.address))
    .map((p) => ({ name: many(p.names) ? '' : mostOften(p.names) || mostOften(p.toNames) || saved.get(p.address)?.name || '', address: p.address, weight: p.weight }))
    .sort((a, b) => b.weight - a.weight)
}

function contact(person, profile) {
  const domain = person.address.split('@')[1]
  return {
    address: person.address,
    name: many(person.names) ? '' : mostOften(person.names) || mostOften(person.toNames) || profile?.name || '',
    organization: profile?.organization ?? null,
    title: profile?.title ?? null,
    domain: domain && !FREE_MAIL.has(domain) ? domain : null,
    saved: Boolean(profile),
    count: person.count,
    fromYou: person.fromYou,
    fromThem: person.fromThem,
    last: person.last,
  }
}

/**
 * A message of the copy as the window lists it, without what only the panel reads of it.
 * @returns {import('../api/mail.js').Summary}
 */
const strip = ({ files, zone, ...summary }) => summary

/** The name given most often, or ''. */
function mostOften(names) {
  const counts = new Map()
  for (const name of names) if (name?.trim()) counts.set(name.trim(), (counts.get(name.trim()) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
}

/** Whether `names` are many people's, not one person's: three or more, none of them on half. */
function many(names) {
  const given = names.map((n) => n?.trim()).filter(Boolean)
  const counts = Map.groupBy(given, (n) => n)
  return counts.size >= 3 && Math.max(...[...counts.values()].map((c) => c.length)) * 2 < given.length
}
