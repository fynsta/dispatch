import type { Account, Folder, Identity } from './api'
import { ROLE_NAMES } from './folders'
import { parseMailto, type MailLink } from './mailto'
import type { View } from './Sidebar'

/**
 * What a dispatch: link asks for, as Shortcuts, Raycast or a script opens it:
 *   dispatch://compose?to=…&cc=…&bcc=…&subject=…&body=…&from=…   the composer, filled in as a mail link fills it
 *   dispatch://search?q=…&account=…                              the list, searched
 *   dispatch://open?account=…&folder=…                           an inbox or folder; without either, every inbox
 * A link comes from anywhere, so it only ever opens: nothing is sent, moved or deleted for one.
 */
export type AppLink =
  | { action: 'compose'; mail: MailLink; from: string }
  | { action: 'search'; query: string; account: string }
  | { action: 'open'; account: string; folder: string }

/** Where a link takes the window, or why it cannot. */
export type LinkTarget =
  | { compose: { accountId: string; from?: string; mail: MailLink } }
  | { view: View; search?: string }
  // A folder several accounts have: the palette, filtered to it, picks one.
  | { pick: string }
  | { error: string }

const decode = (text: string) => {
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '))
  } catch {
    return text
  }
}

/** The link's action and what it names; null for a link that is not Dispatch's or asks for something it does not do. */
export function parseLink(url: string): AppLink | null {
  const match = /^dispatch:(?:\/\/)?\/?([a-z]+)\/?(?:\?(.*))?$/is.exec(url.trim())
  if (!match) return null
  const [, action, search = ''] = match
  // compose's fields are a mail link's, which keeps a + a plus; the others read as a form does, where + is a space.
  if (action.toLowerCase() === 'compose') {
    const params = search.split('&').filter((p) => !/^from=/i.test(p))
    const from = search.split('&').find((p) => /^from=/i.test(p))
    return { action: 'compose', mail: parseMailto(`mailto:?${params.join('&')}`), from: from ? decode(from.slice(5)).trim() : '' }
  }
  const params = new Map<string, string>()
  for (const pair of search.split('&')) {
    const [name, value = ''] = pair.split(/=(.*)/s)
    if (name) params.set(decode(name).toLowerCase(), decode(value).trim())
  }
  const account = params.get('account') ?? ''
  if (action.toLowerCase() === 'search') return { action: 'search', query: params.get('q') ?? params.get('query') ?? '', account }
  if (action.toLowerCase() === 'open') return { action: 'open', account, folder: params.get('folder') ?? '' }
  return null
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** An account by its address, the name it is shown by, or its label. */
const accountNamed = (accounts: Account[], name: string) =>
  accounts.find((a) => same(a.email, name)) ?? accounts.find((a) => same(a.label ?? '', name) || same(a.name, name))

/** A folder by its role, by the name Dispatch shows for that role (Done for the archive), or by its path or name. */
function foldersNamed(folders: Folder[], name: string) {
  const role = Object.keys(ROLE_NAMES).find((r) => same(r, name) || same(ROLE_NAMES[r], name))
  if (role) {
    const found = folders.filter((f) => f.role === role)
    if (found.length) return found
  }
  const byPath = folders.filter((f) => same(f.path, name))
  return byPath.length ? byPath : folders.filter((f) => same(f.name, name))
}

/** Where `link` goes among these accounts, their folders and the addresses they send from. */
export function resolveLink(
  link: AppLink,
  { accounts, folders, identities, current }: { accounts: Account[]; folders: Record<string, Folder[]>; identities: Record<string, Identity[]>; current?: string },
): LinkTarget {
  if (link.action === 'compose') {
    if (!link.from) {
      const accountId = current ?? accounts[0]?.id
      return accountId ? { compose: { accountId, mail: link.mail } } : { error: 'Add an account to write from.' }
    }
    const account = accountNamed(accounts, link.from)
    if (account) return { compose: { accountId: account.id, mail: link.mail } }
    const owner = accounts.find((a) => identities[a.id]?.some((i) => same(i.email, link.from)))
    if (owner) return { compose: { accountId: owner.id, from: link.from.toLowerCase(), mail: link.mail } }
    return { error: `There is no account or address ${link.from} to write from.` }
  }
  const account = link.account ? accountNamed(accounts, link.account) : undefined
  if (link.account && !account) return { error: `There is no account ${link.account}.` }
  const inAccount: View = account ? { account: account.id } : {}
  if (link.action === 'search') return { view: inAccount, search: link.query }
  // The inbox of no account in particular is all of them together, as G I shows it.
  if (!link.folder || (!account && same(link.folder, 'inbox'))) return { view: inAccount }
  const found = (account ? [account] : accounts).flatMap((a) => foldersNamed(folders[a.id] ?? [], link.folder).map((f) => ({ account: a.id, folder: f })))
  if (!found.length) return { error: `There is no folder ${link.folder}${account ? ` in ${account.email}` : ''}.` }
  if (found.length > 1) return { pick: found[0].folder.role ? ROLE_NAMES[found[0].folder.role] : link.folder }
  const [{ account: id, folder }] = found
  return { view: folder.role === 'inbox' ? { account: id } : { account: id, folder: folder.path } }
}
