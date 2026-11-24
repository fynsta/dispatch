import { useEffect, useMemo, useState } from 'react'
import { useCalled } from '../useCalled'
import type { FoundElse } from '../mail/Found'
import { filterContacts } from '../people/contactList'
import { matches, topLevel } from '../tasks/tasks'
import type { Correspondent } from '../../../server/api/people.js'
import type { Task, TaskList } from '../../../server/api/tasks.js'
import type { Occurrence } from '../../../server/api/calendar.js'

/**
 * Events, tasks and people that match a mail search (`searched`, '' for none), each reading the terms it has;
 * `everyone` is People's list, which usePeople fetches while there is a search.
 */
export function useFound({ searched, calendarOn, calendarVersion, tasksOn, tasks, lists, peopleOn, everyone }: { searched: string; calendarOn: boolean; calendarVersion: number; tasksOn: boolean; tasks: Task[] | undefined; lists: TaskList[] | undefined; peopleOn: boolean; everyone: Correspondent[] | null }): FoundElse {
  const [events, setEvents] = useState<Occurrence[]>([])
  useEffect(() => {
    if (!searched || !calendarOn) setEvents([])
  }, [searched, calendarOn])
  useCalled('GET /api/occurrences/search', searched && calendarOn ? [{ q: searched }] : null, [searched, calendarOn, calendarVersion], setEvents, { failed: () => setEvents([]) })
  return useMemo(() => {
    const doneRank = (t: Task) => (t.done ? 1 : 0)
    return {
      events,
      tasks: searched && tasksOn ? topLevel(tasks ?? []).filter((t) => matches(t, searched, lists ?? [])).sort((a, b) => doneRank(a) - doneRank(b)) : [],
      people: searched && peopleOn ? filterContacts(everyone ?? [], searched) : [],
    }
  }, [events, searched, tasksOn, tasks, lists, peopleOn, everyone])
}
