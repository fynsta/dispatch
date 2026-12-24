import { useEffect, useRef, useState } from 'react'
import { store, stored } from '../stored'
import type { Mode } from '../calendar/calendar'
import type { View } from '../mail/view'
import type { ContactsShown } from '../people/contactList'
import type { TaskMode } from '../tasks/tasks'
import type { SectionId } from '../../../server/sections.ts'

export type Places = {
  mail: View
  feeds: View
  calendar: Mode
  tasks: { mode: TaskMode; list: string | null }
  people: { shown: ContactsShown; group: string | null; person: string | null }
}

const held = new Map<SectionId, { now: () => unknown; set: (place: never) => void; home: unknown }>()

export function usePlace<S extends SectionId>(section: S, home: Places[S]) {
  const [place, setPlace] = useState<Places[S]>(() => stored<Places[S]>(`place.${section}`) ?? home)
  const latest = useRef(place)
  latest.current = place
  useEffect(() => void store(`place.${section}`, place), [section, place])
  useEffect(() => {
    held.set(section, { now: () => latest.current, set: setPlace, home })
    return () => void held.delete(section)
  }, [section])
  return [place, setPlace] as const
}

export const placeNow = (section: SectionId): unknown => held.get(section)?.now()

export const placeHome = (section: SectionId): unknown => held.get(section)?.home

export const placeAgain = (section: SectionId, place: unknown) => held.get(section)?.set(place as never)
