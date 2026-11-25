import { phrase } from '../../../server/text/i18n.ts'
import { eventEntry, personEntry, taskEntry, type Entry } from '../list/entries'
import type { Occurrence } from '../../../server/api/calendar.js'
import type { Correspondent } from '../../../server/api/people.js'
import type { SearchScope } from '../../../server/api/settings.js'
import type { Task } from '../../../server/api/tasks.js'

/** What a search finds in the calendar, Tasks and People; its mail is Mail's list. */
export type SearchFound = { events: Occurrence[]; tasks: Task[]; people: Correspondent[] }

export const foundEntries = ({ events, tasks, people }: SearchFound): Entry[] => [...events.map(eventEntry), ...tasks.map(taskEntry), ...people.map(personEntry)]

export const SCOPES: SearchScope[] = ['all', 'mail', 'calendar', 'tasks', 'people']
export const SCOPE_LABELS: Record<SearchScope, string> = { all: phrase('All'), mail: phrase('Mail'), calendar: phrase('Events'), tasks: phrase('Tasks'), people: phrase('People') }
/** What the search field says while empty, as it searches each. */
export const SCOPE_PLACEHOLDERS: Record<SearchScope, string> = {
  all: phrase('Mail, events, tasks and people: from:, is:unread… or ? and words'),
  mail: phrase('Search mail, as in Gmail: from:, is:unread… or ? and words'),
  calendar: phrase('Search events: title:, in:, before:…'),
  tasks: phrase('Search tasks: is:open, in:, before:…'),
  people: phrase('Search people by name, address or organisation'),
}

/** The scope `delta` places on from `scope`, round. */
export const scopeAfter = (scope: SearchScope, delta: number) => SCOPES[(SCOPES.indexOf(scope) + delta + SCOPES.length) % SCOPES.length]

const KIND_SCOPES = { mail: 'mail', event: 'calendar', task: 'tasks', person: 'people' } as const

/** Whether an entry of `kind` shows while searching `scope`. */
export const inScope = (scope: SearchScope, kind: Entry['kind']) => scope === 'all' || scope === KIND_SCOPES[kind]
