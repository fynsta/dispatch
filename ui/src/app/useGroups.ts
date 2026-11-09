import { useCallback, useState } from 'react'
import { isAddress } from '../../../server/text/addresses.ts'
import { sameName } from '../../../server/text/fold.ts'
import { call, displayName } from '../api'
import { forgetGroups, loadGroups } from '../compose/AddressInput'
import type { ContactPlace } from '../people/NewContact'
import { t, tn } from '../i18n'
import { named, type Command } from '../components/Palette'
import type { Overlay } from './shared'
import type { Account } from '../../../server/api/accounts.js'
import type { AddressBook, ContactGroup } from '../../../server/api/people.js'
import type { Person } from '../../../server/api/mail.js'
import { providerOf } from '../../../server/mail/providers.ts'

/**
 * Contact groups (Google labels and CardDAV groups, see GROUPS.md): the list shown in People, plus creating, renaming
 * and deleting groups and adding or removing members.
 */
export function useGroups({
  accounts,
  addressBooks,
  notify,
  setOverlay,
}: {
  accounts: Account[] | null
  addressBooks: AddressBook[]
  notify: (text: string) => void
  setOverlay: (overlay: Overlay) => void
}) {
  // Null until /api/groups answers.
  const [groups, setGroups] = useState<ContactGroup[] | null>(null)

  /** Call after groups changed: refetches them for address suggestions and People's Groups. */
  const groupsChanged = useCallback(() => {
    forgetGroups()
    call('GET /api/groups')
      .then(setGroups)
      .catch(() => setGroups((known) => known ?? []))
  }, [])

  /** Places a group can live: Google accounts (as labels) and writable CardDAV books. */
  const groupPlaces = (): ContactPlace[] => [...(accounts ?? []).filter((a) => providerOf(a).groups),...addressBooks.filter((b) => b.kind === 'carddav' && b.writable)]
  const placeOf = (place: ContactPlace) => ('email' in place ? { account: place.id } : { book: place.id })
  const placeName = (place: ContactPlace) => ('email' in place ? place.email : place.name)
  const who = (people: Person[]) => (people.length === 1 ? displayName(people[0]) : tn(people.length, '{n} person', '{n} people'))
  const taken = (name: string, known = groups ?? [], renaming?: ContactGroup) => known.some((g) => g.id !== renaming?.id && sameName(g.name, name))

  /** Asks where to keep a new group when there is a choice, then calls `then` with the place. */
  function choosePlace(then: (place: ContactPlace) => void) {
    const places = groupPlaces()
    if (!places.length) return notify(t('Groups are kept in Google accounts and CardDAV address books, and you have neither.'))
    if (places.length === 1) return then(places[0])
    setOverlay({ name: 'palette', commands: places.map((p) => ({ id: `group-place ${p.id}`, label: placeName(p), group: t('Keep the new group in'), run: () => then(p) })), placeholder: t('Keep the new group in…') })
  }

  /** ⌘K → New group: asks for the place, then the name; `people` become its first members. */
  function newGroup(people: Person[] = []) {
    choosePlace((place) =>
      setOverlay({
        name: 'palette',
        commands: [],
        placeholder: t('Name of the new group…'),
        typed: (name: string) => (taken(name) ? null : { id: 'group-new', ...named('New group {name}', { name }), group: placeName(place), run: () => void makeGroup(place, name, people) }),
      }),
    )
  }

  async function makeGroup(place: ContactPlace, name: string, people: Person[]) {
    try {
      const { id } = await call('POST /api/groups', { place: placeOf(place), name })
      for (const p of people) if (p.address) await call('POST /api/groups/members', { place: placeOf(place), id, add: { address: p.address, name: displayName(p) } })
      notify(people.length ? t('Put {name} in the new group {group}', { name: who(people), group: name }) : t('Made the group {group}', { group: name }))
    } catch (e) {
      notify((e as Error).message)
    }
    groupsChanged()
  }

  /** Add to group…: lists groups that don't yet hold all of `people`, plus a new group by the typed name. */
  async function addToGroup(people: Person[]) {
    const known = await loadGroups()
    const hasAll = (g: ContactGroup) => people.every((p) => g.members.some((m) => m.address === p.address?.toLowerCase()))
    setOverlay({
      name: 'palette',
      commands: known.filter((g) => !hasAll(g)).map((g) => ({ id: `group ${g.id}`, label: g.name, group: g.where, run: () => void putIn(g, people) })),
      placeholder: t('Add to group…'),
      typed: (name: string) =>
        taken(name, known) ? null : { id: 'group-new', ...named('New group {name}', { name }), group: t('Groups'), run: () => choosePlace((place) => void makeGroup(place, name, people)) },
    })
  }

  async function putIn(group: ContactGroup, people: Person[]) {
    const fresh = people.filter((p) => p.address && !group.members.some((m) => m.address === p.address!.toLowerCase()))
    try {
      for (const p of fresh) await call('POST /api/groups/members', { place: group.place, id: group.id, add: { address: p.address!, name: displayName(p) } })
      notify(t('Put {name} in {group}', { name: who(fresh), group: group.name }))
    } catch (e) {
      notify((e as Error).message)
    }
    groupsChanged()
  }

  async function takeOut(group: ContactGroup, person: Person) {
    try {
      await call('POST /api/groups/members', { place: group.place, id: group.id, remove: person.address! })
      notify(t('Removed {name} from {group}', { name: displayName(person), group: group.name }))
    } catch (e) {
      notify((e as Error).message)
    }
    groupsChanged()
  }

  /** Adds people to a group: known people not yet in it, or a typed address. */
  function addPeople(group: ContactGroup, known: Person[]) {
    const inIt = new Set(group.members.map((m) => m.address))
    setOverlay({
      name: 'palette',
      placeholder: t('Add people to {group}…', { group: group.name }),
      commands: known.filter((p) => p.address && !inIt.has(p.address)).map((p) => ({ id: `member ${p.address}`, label: displayName(p), group: p.address!, run: () => void putIn(group, [p]) })),
      typed: (text: string) => (isAddress(text.trim()) ? { id: 'member-typed', ...named('Add {name}', { name: text.trim() }), group: group.name, run: () => void putIn(group, [{ name: '', address: text.trim().toLowerCase() }]) } : null),
    })
  }

  /** Rename group: asks for the new name in the palette. */
  function renameGroup(group: ContactGroup) {
    setOverlay({
      name: 'palette',
      commands: [],
      placeholder: t('New name for {group}…', { group: group.name }),
      typed: (name: string) =>
        name.trim() && name.trim() !== group.name && !taken(name, groups ?? [], group)
          ? {
              id: 'group-rename',
              ...named('Rename to {name}', { name: name.trim() }),
              group: group.name,
              run: () =>
                void call('PATCH /api/groups', { place: group.place, id: group.id, name: name.trim() })
                  .then(() => notify(t('Renamed {group} to {name}', { group: group.name, name: name.trim() })))
                  .catch((e) => notify((e as Error).message))
                  .finally(groupsChanged),
            }
          : null,
    })
  }

  /** Delete group, after confirming; its members stay contacts. */
  function deleteGroup(group: ContactGroup) {
    setOverlay({
      name: 'confirm-bulk',
      title: t('Delete the group {group}? Its people stay among your contacts.', { group: group.name }),
      confirm: t('Delete group'),
      run: () =>
        void call('DELETE /api/groups', { place: group.place, id: group.id })
          .then(() => notify(t('Deleted the group {group}', { group: group.name })))
          .catch((e) => notify((e as Error).message))
          .finally(groupsChanged),
    })
  }

  /** A group's menu commands; `shown` is true when People shows the group alone, which is where its keys work. */
  function groupCommands(group: ContactGroup, known: Person[], write: () => void, shown: boolean): Command[] {
    const area = group.name
    return [
      { id: 'group-write', label: t('Write a message'), group: area, keys: shown ? 'C' : undefined, run: write },
      { id: 'group-add', label: t('Add people…'), group: area, keys: shown ? '⇧G' : undefined, run: () => addPeople(group, known) },
      { id: 'group-rename', label: t('Rename…'), group: area, keys: shown ? 'R' : undefined, run: () => renameGroup(group) },
      { id: 'group-delete', label: t('Delete group…'), group: area, run: () => deleteGroup(group) },
    ]
  }

  return { groups, setGroups, groupsChanged, groupPlaces, newGroup, addToGroup, takeOut, addPeople, renameGroup, groupCommands }
}
