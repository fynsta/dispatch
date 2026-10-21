import { listAccounts } from './accounts.js'
import * as cache from './cache.js'
import { identities } from './identities.js'
import { profileOf } from './pictures.js'

// What the person panel shows of someone (see PERSON.md): who they are, from the contacts pictures.js reads, and what you
// have to do with each other, from the copy of mail on this Mac, in every account, without asking a server.

const CONVERSATIONS = 8 // the panel shows five, after leaving out the one open, which may be any of these
const FILES = 6
// Domains people get their mail at, which say nothing of where they work.
const FREE_MAIL = new Set(
  'gmail.com googlemail.com outlook.com hotmail.com hotmail.de live.com live.de msn.com icloud.com me.com mac.com yahoo.com yahoo.de aol.com gmx.de gmx.net gmx.at gmx.ch gmx.com web.de t-online.de freenet.de posteo.de posteo.net mailbox.org proton.me protonmail.com pm.me tutanota.com tuta.io fastmail.com hey.com bluewin.ch'.split(' '),
)
// Mail in these is left out: what nobody sent, and what was thrown away.
const LEFT_OUT = ['spam', 'trash', 'drafts']

/** Everything the panel shows of whoever has `address`. */
export async function personOf(address) {
  address = address.trim().toLowerCase()
  const accounts = listAccounts()
  const own = new Set((await Promise.all(accounts.map(identities))).flat().map((i) => i.email))
  const profile = (await profileOf(address).catch(() => undefined)) ?? {}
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

  const domain = address.split('@')[1]
  return {
    address,
    name: mostOften(fromThem.map((m) => m.from.name)) || mostOften(messages.flatMap((m) => m.to.filter(isThem).map((p) => p.name))) || profile.name || '',
    addresses: profile.addresses ?? [],
    organization: profile.organization ?? null,
    title: profile.title ?? null,
    department: profile.department ?? null,
    domain: domain && !FREE_MAIL.has(domain) ? domain : null,
    // Mail from a list or a machine says nothing of what you have to do with each other.
    bulk: fromThem.length > 0 && fromThem.every((m) => m.bulk),
    count: messages.length,
    since: messages.at(-1)?.date ?? null,
    fromThem: { count: fromThem.length, last: fromThem[0]?.date ?? null },
    fromYou: { count: fromYou.length, last: fromYou[0]?.date ?? null },
    conversations: conversations.map((c) => ({ ...c, latest: strip(c.latest) })),
    files,
    // Until every account's inbox is in the copy, there may be more than it knows.
    syncing: accounts.some((a) => !cache.folder(a.id, 'INBOX')?.complete),
  }
}

const strip = ({ files, ...summary }) => summary

/** The name given most often, or ''. */
function mostOften(names) {
  const counts = new Map()
  for (const name of names) if (name?.trim()) counts.set(name.trim(), (counts.get(name.trim()) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
}
