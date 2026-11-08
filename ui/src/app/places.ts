import { useEffect, useState } from 'react'
import { store, stored } from '../stored'
import type { Mode } from '../calendar/calendar'
import type { View } from '../mail/Sidebar'
import type { ContactsShown } from '../people/Contacts'
import type { TaskMode } from '../tasks/tasks'
import type { SectionId } from '../../../server/sections.ts'

/** Where each section was left, which it shows again when it is opened and when Dispatch starts. */
export type Places = {
  mail: View
  feeds: View
  calendar: Mode
  tasks: { mode: TaskMode; list: string | null }
  /** What People lists, and the address of the person picked. */
  people: { shown: ContactsShown; group: string | null; person: string | null }
}

/** A section's place as state, starting where it was left, else at `start`. */
export function usePlace<S extends SectionId>(section: S, start: Places[S]) {
  const [place, setPlace] = useState<Places[S]>(() => stored<Places[S]>(`place.${section}`) ?? start)
  useEffect(() => store(`place.${section}`, place), [section, place])
  return [place, setPlace] as const
}
