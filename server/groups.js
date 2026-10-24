import { listAccounts } from './accounts.js'
import * as addressBooks from './addressbooks.js'
import { googleGroups } from './pictures.js'

/*
 * Contact groups (see GROUPS.md): the groups people keep among their contacts, Google's labels and CardDAV books' groups,
 * to write to all their members at once. Each is { id, name, where, members: [{ name, address }] }, `where` the account's
 * address or the book's name, so two groups of one name can be told apart. Groups without a member with an address are
 * left out: there is no one to write to.
 */

/** Every contact group of every Google account and CardDAV book, by name. */
export async function contactGroups() {
  const accounts = new Map(listAccounts().map((a) => [a.id, a]))
  const books = new Map(addressBooks.list().map((b) => [b.id, b]))
  const [google, cards] = await Promise.all([googleGroups().catch(() => []), addressBooks.groups().catch(() => [])])
  return [
    ...google.map(({ account, ...g }) => ({ ...g, where: accounts.get(account)?.email ?? '' })),
    ...cards.map(({ book, ...g }) => ({ ...g, where: books.get(book)?.name ?? '' })),
  ]
    .map((g) => ({ ...g, members: g.members.filter((m, i, all) => all.findIndex((o) => o.address === m.address) === i) }))
    .filter((g) => g.members.length)
    .sort((a, b) => a.name.localeCompare(b.name))
}
