import { useEffect, useMemo, useState } from 'react'
import { useCalled } from '../useCalled'
import type { FoundElse } from '../mail/Found'
import { filterContacts } from '../people/Contacts'
import { matches, topLevel } from '../tasks/tasks'
import type { Correspondent } from '../../../server/api/people.js'
import type { Task } from '../../../server/api/tasks.js'
import type { Occurrence } from '../../../server/api/calendar.js'
import { tokens } from '../../../server/query.ts'

/** A mail search's plain words, without operators like from: or is:, which only apply to mail. */
export const plainWords = (searched: string) =>
  tokens(searched)
    .filter((token) => !token.key)
    .map((token) => token.raw)
    .join(' ')

/**
 * Events, tasks and people that match a mail search (`searched`, '' for none). Tasks and people match only its
 * `plainWords`; `everyone` is People's list, which usePeople fetches while a search has words.
 */
export function useFound({ searched, calendarOn, calendarVersion, tasksOn, tasks, peopleOn, everyone }: { searched: string; calendarOn: boolean; calendarVersion: number; tasksOn: boolean; tasks: Task[] | undefined; peopleOn: boolean; everyone: Correspondent[] | null }): FoundElse {
  const words = plainWords(searched)
  const [events, setEvents] = useState<Occurrence[]>([])
  useEffect(() => {
    if (!searched || !calendarOn) setEvents([])
  }, [searched, calendarOn])
  useCalled('GET /api/occurrences/search', searched && calendarOn ? [{ q: searched }] : null, [searched, calendarOn, calendarVersion], setEvents, { failed: () => setEvents([]) })
  return useMemo(() => {
    const doneRank = (t: Task) => (t.done ? 1 : 0)
    return {
      events,
      tasks: words && tasksOn ? topLevel(tasks ?? []).filter((t) => matches(t, words)).sort((a, b) => doneRank(a) - doneRank(b)) : [],
      people: words && peopleOn ? filterContacts(everyone ?? [], words) : [],
    }
  }, [events, words, tasksOn, tasks, peopleOn, everyone])
}
