import { useEffect, useRef, useState } from 'react'
import { store, stored } from '../stored'
import type { Mode } from '../calendar/calendar'
import type { View } from './view'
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

const held = new Map<SectionId, { now: () => unknown; set: (place: never) => void }>()

export function usePlace<S extends SectionId>(section: S, start: Places[S]) {
  const [place, setPlace] = useState<Places[S]>(() => stored<Places[S]>(`place.${section}`) ?? start)
  const latest = useRef(place)
  latest.current = place
  useEffect(() => store(`place.${section}`, place), [section, place])
  useEffect(() => {
    held.set(section, { now: () => latest.current, set: setPlace })
    return () => void held.delete(section)
  }, [section])
  return [place, setPlace] as const
}

/** A section's place as it is now; undefined until the section has one. */
export const placeNow = (section: SectionId): unknown => held.get(section)?.now()

/** Puts a section back at `place`. */
export const placeAgain = (section: SectionId, place: unknown) => held.get(section)?.set(place as never)
