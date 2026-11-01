import { useEffect, useMemo, useState } from 'react'
import { call, type Correspondent, type Task } from '../api'
import type { Occurrence } from '../calendar/calendar'
import type { FoundElse } from '../mail/Found'
import { filterContacts } from '../people/Contacts'
import { matches, topLevel } from '../tasks/tasks'

/**
 * The events, tasks and people a search finds too, over the mail it finds (`searched`, '' for none). Tasks and people
 * are found by its words, without what is written as from:, is: and the like, which only mail has.
 */
export function useFound({ searched, calendarOn, calendarVersion, tasksOn, tasks, peopleOn }: { searched: string; calendarOn: boolean; calendarVersion: number; tasksOn: boolean; tasks: Task[] | undefined; peopleOn: boolean }): FoundElse {
  const words = searched.replace(/(^|\s)-?[\w-]+:("[^"]*"|\S+)/g, ' ').trim()
  const [events, setEvents] = useState<Occurrence[]>([])
  const [everyone, setEveryone] = useState<Correspondent[] | null>(null)
  useEffect(() => {
    if (!searched || !calendarOn) return setEvents([])
    let gone = false
    call('GET /api/occurrences/search', { q: searched }).then(
      (found) => !gone && setEvents(found),
      () => !gone && setEvents([]),
    )
    return () => void (gone = true)
  }, [searched, calendarOn, calendarVersion])
  useEffect(() => {
    if (!words || !peopleOn) return
    call('GET /api/people').then(setEveryone, () => setEveryone([]))
  }, [words, peopleOn])
  return useMemo(() => {
    const open = (t: Task) => (t.done ? 1 : 0)
    return {
      events,
      tasks: words && tasksOn ? topLevel(tasks ?? []).filter((t) => matches(t, words)).sort((a, b) => open(a) - open(b)) : [],
      people: words && peopleOn ? filterContacts(everyone ?? [], words) : [],
    }
  }, [events, words, tasksOn, tasks, peopleOn, everyone])
}
