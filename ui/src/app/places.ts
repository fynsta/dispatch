import { useEffect, useState } from 'react'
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

export function usePlace<S extends SectionId>(section: S, start: Places[S]) {
  const [place, setPlace] = useState<Places[S]>(() => stored<Places[S]>(`place.${section}`) ?? start)
  useEffect(() => store(`place.${section}`, place), [section, place])
  return [place, setPlace] as const
}
