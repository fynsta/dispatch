import { getAccount, listAccounts } from '../accounts/accounts.ts'
import * as addressBooks from './addressbooks.ts'
import { addressKey, isAddress } from '../text/addresses.ts'
import { t } from '../text/words.ts'
import { forget, googleGroups, labelDeleted } from './saved.ts'
import type { Where } from './duplicates.ts'
import { changeGoogleGroup, changeGoogleLabel, newGoogleGroup } from './google.ts'
import { lineOf, placeName } from './save-contact.ts'
import { callOff, current, doer, rewrite, say, told, wait, waitingOf } from './writing.ts'
import { providerOf } from '../mail/providers.ts'
import type { Account } from '../accounts/accounts.ts'
import type { ContactGroup } from '../api/people.js'
import { standIn, standsIn } from '../queue.ts'

/** A place as a route passes it, before `placeOf` validates it. */
type PlaceInput = { account?: unknown; book?: unknown } | null | undefined
type Member = { name: string; address: string }
type GroupAction = { place: Where; name: string; made: string }
type MembersAction = { place: Where; group: string; add?: Member; remove?: string }
type LabelAction = { place: Where; group: string; rename: string | null }

/*
 * Contact groups (see GROUPS.md): Google labels and CardDAV groups, used to write to all members at once. `where` is the
 * account's address or the book's name, to tell same-named groups apart. A group with no addressable member is kept so
 * people can be added; suggestions and search skip it.
 */

/** Every contact group of every Google account and CardDAV book, sorted by name. */
export async function contactGroups() {
  const accounts = new Map(listAccounts().map((a) => [a.id, a]))
  const books = new Map(addressBooks.list().map((b) => [b.id, b]))
  const [google, cards] = await Promise.all([googleGroups().catch(() => [] as Awaited<ReturnType<typeof googleGroups>>), addressBooks.groups().catch(() => [] as Awaited<ReturnType<typeof addressBooks.groups>>)])
  const found: (Omit<ContactGroup, 'place'> & { place: Where })[] = [
    ...google.map(({ account, ...g }) => ({ ...g, where: accounts.get(account)?.email ?? '', place: { account } })),
    ...cards.map(({ book, ...g }) => ({ ...g, where: books.get(book)?.name ?? '', place: { book } })),
    // Queued writes (see writing.ts) show as already applied.
    ...waitingOf('group').map((a) => ({ id: a.made as string, name: a.name, members: [], where: placeName(a.place), place: a.place })),
  ]
  for (const { group, add, remove } of waitingOf('members')) {
    const changed = found.find((g) => g.id === current(group))
    if (!changed) continue
    if (remove) changed.members = changed.members.filter((m) => m.address !== remove)
    if (add) changed.members = [...changed.members, { name: add.name ?? '', address: add.address }]
  }
  for (const { group, rename } of waitingOf('label')) {
    const changed = found.find((g) => g.id === current(group))
    if (changed && rename) changed.name = rename
    else if (changed) found.splice(found.indexOf(changed), 1)
  }
  return found.map((g) => ({ ...g, members: g.members.filter((m, i, all) => all.findIndex((o) => o.address === m.address) === i) })).sort((a, b) => a.name.localeCompare(b.name))
}

/** Queues an empty contact group `name` in a Google account ({ account }) or CardDAV book ({ book }); returns its id, a stand-in until it is made (see writing.ts). */
export function newGroup(given: PlaceInput, name: string) {
  name = String(name ?? '').trim()
  if (!name) throw new Error(t('A group needs a name.'))
  const place = placeOf(given)
  const made = standIn()
  wait({ kind: 'group', line: lineOf(place), place, name, made })
  told()
  return made
}

/** Queues adding someone to a contact group, or removing an address from it. */
export function changeGroup(given: PlaceInput, id: string, change: { add?: { address: string; name?: string }; remove?: string }) {
  const address = addressKey(change.add?.address ?? change.remove)
  if (!isAddress(address)) throw new Error(t('That isn’t an address.'))
  const place = placeOf(given)
  wait({ kind: 'members', line: lineOf(place), place, group: current(String(id)), ...(change.add ? { add: { address, name: String(change.add.name ?? '') } } : { remove: address }) })
  told()
}

/** Queues renaming a contact group, or deleting it when `rename` is null; its members stay contacts. */
export function changeLabel(given: PlaceInput, id: string, rename: string | null) {
  if (rename !== null) {
    rename = String(rename ?? '').trim()
    if (!rename) throw new Error(t('A group needs a name.'))
  }
  const place = placeOf(given)
  wait({ kind: 'label', line: lineOf(place), place, group: current(String(id)), rename })
  told()
}

/** Validates a place that can hold groups ({ account } or { book }); throws for one that can't. */
function placeOf(place: PlaceInput): Where {
  if (place?.book) {
    if (!addressBooks.list().some((b) => b.id === String(place.book))) throw new Error(t('That address book is no longer there.'))
    return { book: String(place.book) }
  }
  return { account: googleAccount(place).id }
}

function googleAccount(place: PlaceInput) {
  const account = getAccount(place?.account as string)
  if (!providerOf(account).groups) throw new Error(t('Only Google accounts and CardDAV address books keep groups Dispatch can change.'))
  return account
}

/** Does `work` in the Google account at `place`, then reads its contacts again. */
async function inGoogle<T>(place: Where, work: (account: Account) => Promise<T>) {
  const account = googleAccount(place)
  const done = await work(account)
  forget(account.id)
  return done
}

doer<GroupAction>('group', {
  where: (action) => placeName(action.place),
  async run({ place, name, made }) {
    const id = place.book ? await addressBooks.newGroup(place.book, name) : await inGoogle(place, (account) => newGoogleGroup(account, name))
    // Queued changes to the stand-in id now target the real group, which also survives a restart.
    rewrite((a) => ((a.kind === 'members' || a.kind === 'label') && a.group === made ? { ...a, group: id } : a))
    return id
  },
  refused({ place, name, made }, error) {
    callOff((a) => (a.kind === 'members' || a.kind === 'label') && a.group === made)
    say(t('Couldn’t make the group {group} in {place}: {error}', { group: name, place: placeName(place), error: error.message }))
  },
})

doer<MembersAction>('members', {
  where: (action) => placeName(action.place),
  async run({ place, group, add, remove }) {
    if (standsIn(group)) throw new Error(t('That group is no longer there.'))
    if (place.book) await addressBooks.changeGroup(place.book, group, { add, remove })
    else await inGoogle(place, (account) => changeGoogleGroup(account, group, { add, remove }))
  },
  refused: ({ place, add, remove }, error) => say(t('Couldn’t change who is in a group in {place}: {error}', { place: placeName(place), error: error.message }), Boolean(remove && !add)),
})

doer<LabelAction>('label', {
  where: (action) => placeName(action.place),
  async run({ place, group, rename }) {
    if (standsIn(group)) throw new Error(t('That group is no longer there.'))
    if (place.book) await addressBooks.changeGroupCard(place.book, group, { rename })
    else
      await inGoogle(place, async (account) => {
        await changeGoogleLabel(account, group, { rename })
        if (!rename) labelDeleted(account.id, group)
      })
  },
  refused: ({ place, rename }, error) =>
    say(rename ? t('Couldn’t rename a group in {place}: {error}', { place: placeName(place), error: error.message }) : t('Couldn’t delete a group in {place}: {error}', { place: placeName(place), error: error.message })),
})

