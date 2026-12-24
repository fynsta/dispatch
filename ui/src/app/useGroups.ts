import { useCallback, useState } from 'react'
import { addressKey, displayName, isAddress } from '../../../server/text/addresses.ts'
import { sameName } from '../../../server/text/fold.ts'
import { call } from '../api'
import { forgetGroups, loadGroups } from '../people/suggestions'
import { placesFor, type ContactPlace } from '../people/NewContact'
import { t, tn } from '../i18n'
import { named, type Command } from '../components/Palette'
import { askName, askRename } from './asking'
import type { Overlay } from './screen'
import type { Account } from '../../../server/api/accounts.ts'
import type { AddressBook, ContactGroup } from '../../../server/api/people.ts'
import type { Person } from '../../../server/api/person.ts'

export function useGroups({
  accounts,
  addressBooks,
  notify,
  setOverlay,
  k,
}: {
  accounts: Account[] | null
  addressBooks: AddressBook[]
  notify: (text: string) => void
  setOverlay: (overlay: Overlay) => void
  k: (id: string) => string | undefined
}) {
  const [groups, setGroups] = useState<ContactGroup[] | null>(null)

  const groupsChanged = useCallback(() => {
    forgetGroups()
    call('GET /api/groups')
      .then(setGroups)
      .catch(() => setGroups((known) => known ?? []))
  }, [])

  const groupPlaces = () => placesFor(accounts ?? [], addressBooks, 'groups')
  const placeOf = (place: ContactPlace) => ('email' in place ? { account: place.id } : { book: place.id })
  const placeName = (place: ContactPlace) => ('email' in place ? place.email : place.name)
  const who = (people: Person[]) => (people.length === 1 ? displayName(people[0]) : tn(people.length, '{n} person', '{n} people'))
  const taken = (name: string, known = groups ?? [], renaming?: ContactGroup) => known.some((g) => g.id !== renaming?.id && sameName(g.name, name))

  function choosePlace(then: (place: ContactPlace) => void) {
    const places = groupPlaces()
    if (!places.length) return notify(t('Groups need a Google account or a CardDAV address book.'))
    if (places.length === 1) return then(places[0])
    setOverlay({ name: 'palette', commands: places.map((p) => ({ id: `group-place ${p.id}`, label: placeName(p), group: t('Keep the new group in'), run: () => then(p) })), placeholder: t('Keep the new group in…') })
  }

  function newGroup(people: Person[] = []) {
    choosePlace((place) =>
      askName(setOverlay, {
        placeholder: t('Name of the new group…'),
        group: placeName(place),
        label: (name) => named('New group {name}', { name }),
        onName: (name) => void makeGroup(place, name, people),
        refused: (name) => (taken(name) ? '' : null),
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

  function addPeople(group: ContactGroup, known: Person[]) {
    const inIt = new Set(group.members.map((m) => m.address))
    setOverlay({
      name: 'palette',
      placeholder: t('Add people to {group}…', { group: group.name }),
      commands: known.filter((p) => p.address && !inIt.has(p.address)).map((p) => ({ id: `member ${p.address}`, label: displayName(p), group: p.address!, run: () => void putIn(group, [p]) })),
      typed: (text: string) => (isAddress(text.trim()) ? { id: 'member-typed', ...named('Add {name}', { name: text.trim() }), group: group.name, run: () => void putIn(group, [{ name: '', address: addressKey(text) }]) } : null),
    })
  }

  function renameGroup(group: ContactGroup) {
    askRename(
      setOverlay,
      group.name,
      group.name,
      (name, done) =>
        void call('PATCH /api/groups', { place: group.place, id: group.id, name })
          .then(() => notify(done))
          .catch((e) => notify((e as Error).message))
          .finally(groupsChanged),
      (name) => (name === group.name || taken(name, groups ?? [], group) ? '' : null),
    )
  }

  function deleteGroup(group: ContactGroup) {
    setOverlay({
      name: 'confirm',
      title: t('Delete {group}?', { group: group.name }),
      detail: t('Its people stay among your contacts.'),
      confirm: t('Delete {group}', { group: group.name }),
      cancel: t('Keep'),
      danger: true,
      run: () =>
        void call('DELETE /api/groups', { place: group.place, id: group.id })
          .then(() => notify(t('Deleted the group {group}', { group: group.name })))
          .catch((e) => notify((e as Error).message))
          .finally(groupsChanged),
    })
  }

  function groupCommands(group: ContactGroup, known: Person[], write: () => void, shown: boolean): Command[] {
    const area = group.name
    const key = (id: string) => (shown ? k(id) : undefined)
    return [
      { id: 'group-write', label: t('Write a message'), group: area, keys: key('people-new'), run: write },
      { id: 'group-add', label: t('Add people…'), group: area, keys: key('people-group'), run: () => addPeople(group, known) },
      { id: 'group-rename', label: t('Rename…'), group: area, keys: key('people-rename'), run: () => renameGroup(group) },
      { id: 'group-delete', label: t('Delete…'), group: area, danger: true, run: () => deleteGroup(group) },
    ]
  }

  function groupingCommands({ inGroup: id, ...person }: { name: string; address: string; inGroup?: string }, keyed: boolean) {
    const { name } = person
    const inGroup = (groups ?? []).find((g) => g.id === id)
    return [
      ...(groupPlaces().length ? [{ id: 'person-group', short: t('Add to group…'), long: named('Add {name} to group…', { name }), keys: keyed ? k('people-group') : undefined, run: () => void addToGroup([person]) }] : []),
      ...(inGroup
        ? [{ id: 'person-ungroup', short: t('Remove from {group}', { group: inGroup.name }), long: named('Remove {name} from {group}', { name, group: inGroup.name }), run: () => void takeOut(inGroup, person) }]
        : []),
    ]
  }

  return { groups, setGroups, groupsChanged, groupPlaces, newGroup, addToGroup, takeOut, addPeople, renameGroup, groupCommands, groupingCommands }
}
