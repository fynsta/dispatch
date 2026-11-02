import { useEffect, useMemo, useState } from 'react'
import { call, type Correspondent, type Task } from '../api'
import type { Occurrence } from '../calendar/calendar'
import type { FoundElse } from '../mail/Found'
import { filterContacts } from '../people/Contacts'
import { matches, topLevel } from '../tasks/tasks'

/**
 * Events, tasks and people that match a mail search (`searched`, '' for none). Tasks and people match only its plain
 * words, not operators like from: or is:, which only apply to mail.
 */
export function useFound({ searched, calendarOn, calendarVersion, tasksOn, tasks, peopleOn }: { searched: string; calendarOn: boolean; calendarVersion: number; tasksOn: boolean; tasks: Task[] | undefined; peopleOn: boolean }): FoundElse {
  const words = searched.replace(/(^|\s)-?[\w-]+:("[^"]*"|\S+)/g, ' ').trim()
  const [events, setEvents] = useState<Occurrence[]>([])
  const [everyone, setEveryone] = useState<Correspondent[] | null>(null)
  useEffect(() => {
    if (!searched || !calendarOn) return setEvents([])
    let stale = false
    call('GET /api/occurrences/search', { q: searched }).then(
      (found) => !stale && setEvents(found),
      () => !stale && setEvents([]),
    )
    return () => void (stale = true)
  }, [searched, calendarOn, calendarVersion])
  useEffect(() => {
    if (!words || !peopleOn) return
    call('GET /api/people').then(setEveryone, () => setEveryone([]))
  }, [words, peopleOn])
  return useMemo(() => {
    const doneRank = (t: Task) => (t.done ? 1 : 0)
    return {
      events,
      tasks: words && tasksOn ? topLevel(tasks ?? []).filter((t) => matches(t, words)).sort((a, b) => doneRank(a) - doneRank(b)) : [],
      people: words && peopleOn ? filterContacts(everyone ?? [], words) : [],
    }
  }, [events, words, tasksOn, tasks, peopleOn, everyone])
}
