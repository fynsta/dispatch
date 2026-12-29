import { getAccount, listAccounts } from '../accounts/accounts.ts'
import * as addressBooks from './addressbooks.ts'
import { addressKey, isAddress } from '../text/addresses.ts'
import { inNameOrder } from '../text/fold.ts'
import { t } from '../text/words.ts'
import { forget, googleGroups, labelDeleted } from './saved.ts'
import type { Where } from '../api/people.ts'
import { changeGoogleGroup, changeGoogleLabel, newGoogleGroup } from './google.ts'
import { copyFromElsewhere } from './copies.ts'
import { lineOf, placeName } from './save-contact.ts'
import { callOff, current, doer, rewrite, say, told, wait, waitingOf } from './writing.ts'
import { providerOf } from '../mail/providers.ts'
import type { Account } from '../accounts/accounts.ts'
import type { ContactGroup } from '../api/people.ts'
import { standIn, standsIn } from '../queue.ts'

type PlaceInput = { account?: unknown; book?: unknown } | null | undefined
type Member = { name: string; address: string }
type GroupAction = { place: Where; name: string; made: string }
type MembersAction = { place: Where; group: string; add?: Member; remove?: string }
type LabelAction = { place: Where; group: string; rename: string | null }

export async function contactGroups() {
  const accounts = new Map(listAccounts().map((a) => [a.id, a]))
  const books = new Map(addressBooks.list().map((b) => [b.id, b]))
  const [google, cards] = await Promise.all([googleGroups().catch(() => [] as Awaited<ReturnType<typeof googleGroups>>), addressBooks.groups().catch(() => [] as Awaited<ReturnType<typeof addressBooks.groups>>)])
  const found: (Omit<ContactGroup, 'place'> & { place: Where })[] = [
    ...google.map(({ account, ...g }) => ({ ...g, where: accounts.get(account)?.email ?? '', place: { account } })),
    ...cards.map(({ book, ...g }) => ({ ...g, where: books.get(book)?.name ?? '', place: { book } })),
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
  for (const { line, addresses } of waitingOf('delete')) for (const g of found) if (lineOf(g.place) === line) g.members = g.members.filter((m) => !addresses.includes(m.address))
  return found.map((g) => ({ ...g, members: g.members.filter((m, i, all) => all.findIndex((o) => o.address === m.address) === i) })).sort((a, b) => inNameOrder(a.name, b.name))
}

export function newGroup(given: PlaceInput, name: string) {
  name = String(name ?? '').trim()
  if (!name) throw new Error(t('A group needs a name.'))
  const place = placeOf(given)
  const made = standIn()
  wait({ kind: 'group', line: lineOf(place), place, name, made })
  told()
  return made
}

export function changeGroup(given: PlaceInput, id: string, change: { add?: { address: string; name?: string }; remove?: string }) {
  const address = addressKey(change.add?.address ?? change.remove)
  if (!isAddress(address)) throw new Error(t('That isn’t an address.'))
  const place = placeOf(given)
  wait({ kind: 'members', line: lineOf(place), place, group: current(String(id)), ...(change.add ? { add: { address, name: String(change.add.name ?? '') } } : { remove: address }) })
  told()
}

export function changeLabel(given: PlaceInput, id: string, rename: string | null) {
  if (rename !== null) {
    rename = String(rename ?? '').trim()
    if (!rename) throw new Error(t('A group needs a name.'))
  }
  const place = placeOf(given)
  wait({ kind: 'label', line: lineOf(place), place, group: current(String(id)), rename })
  told()
}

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
    else await inGoogle(place, (account) => changeGoogleGroup(account, group, { add, remove }, copyFromElsewhere))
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

