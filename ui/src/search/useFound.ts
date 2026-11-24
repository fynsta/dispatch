import { useEffect, useMemo, useState } from 'react'
import { useCalled } from '../useCalled'
import type { SearchFound } from './results'
import { filterContacts } from '../people/contactList'
import { fromDirectory, useDirectory } from '../people/directory'
import { plainWords } from '../../../server/query.ts'
import { matches, topLevel } from '../tasks/tasks'
import type { Correspondent } from '../../../server/api/people.js'
import type { Task, TaskList } from '../../../server/api/tasks.js'
import type { Occurrence } from '../../../server/api/calendar.js'

export function useFound({ searched, calendarOn, calendarVersion, tasksOn, tasks, lists, peopleOn, everyone, directories, delay = 0 }: { searched: string; calendarOn: boolean; calendarVersion: number; tasksOn: boolean; tasks: Task[] | undefined; lists: TaskList[] | undefined; peopleOn: boolean; everyone: Correspondent[] | null; directories: boolean; /** How long typing must pause before the servers are asked. */ delay?: number }): SearchFound {
  const [events, setEvents] = useState<Occurrence[]>([])
  const [directory, setDirectory] = useState<Correspondent[]>([])
  const words = plainWords(searched).trim()
  const asked = peopleOn && directories && words.length >= 2 ? words : null
  useEffect(() => {
    if (!searched || !calendarOn) setEvents([])
  }, [searched, calendarOn])
  useEffect(() => {
    if (!asked) setDirectory([])
  }, [asked])
  useCalled('GET /api/occurrences/search', searched && calendarOn ? [{ q: searched }] : null, [searched, calendarOn, calendarVersion], setEvents, { delay, failed: () => setEvents([]) })
  useDirectory(asked, (found) => setDirectory(found.map(fromDirectory)))
  return useMemo(() => {
    const doneRank = (t: Task) => (t.done ? 1 : 0)
    const known = new Set(everyone?.flatMap((c) => [c.address, ...(c.addresses ?? [])]))
    return {
      events,
      tasks: searched && tasksOn ? topLevel(tasks ?? []).filter((t) => matches(t, searched, lists ?? [])).sort((a, b) => doneRank(a) - doneRank(b)) : [],
      people: searched && peopleOn ? [...filterContacts(everyone ?? [], searched), ...directory.filter((c) => !known.has(c.address))] : [],
    }
  }, [events, searched, tasksOn, tasks, lists, peopleOn, everyone, directory])
}
