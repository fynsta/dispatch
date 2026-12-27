import { phrase } from '../../../server/text/i18n.ts'
import { eventEntry, personEntry, taskEntry, type Entry } from '../list/entries'
import type { Occurrence } from '../../../server/api/calendar.ts'
import type { Correspondent } from '../../../server/api/people.ts'
import type { SearchScope } from '../../../server/api/settings.ts'
import type { Task } from '../../../server/api/tasks.ts'

export type SearchFound = { events: Occurrence[]; tasks: Task[]; people: Correspondent[] }

export const foundEntries = ({ events, tasks, people }: SearchFound): Entry[] => [...events.map(eventEntry), ...tasks.map(taskEntry), ...people.map(personEntry)]

export const SCOPES: SearchScope[] = ['all', 'mail', 'calendar', 'tasks', 'people']
export const SCOPE_LABELS: Record<SearchScope, string> = { all: phrase('All'), mail: phrase('Mail'), calendar: phrase('Events'), tasks: phrase('Tasks'), people: phrase('People') }
export const SCOPE_PLACEHOLDERS: Record<SearchScope, string> = {
  all: phrase('Mail, events, tasks and people: from:, is:unread… or ? and words'),
  mail: phrase('Search mail, as in Gmail: from:, is:unread… or ? and words'),
  calendar: phrase('Search events: title:, in:, before:…'),
  tasks: phrase('Search tasks: is:open, in:, before:…'),
  people: phrase('Search people by name, address or organization'),
}

export const isQuestion = (text: string) => text.trimStart().startsWith('?')

export const questionIn = (text: string) => text.trim().match(/^\?\s*(.+)/)?.[1] ?? null

export const scopeAfter =(scope: SearchScope, delta: number) => SCOPES[(SCOPES.indexOf(scope) + delta + SCOPES.length) % SCOPES.length]

const KIND_SCOPES = { mail: 'mail', file: 'mail', event: 'calendar', task: 'tasks', person: 'people' } as const

export const inScope = (scope: SearchScope, kind: Entry['kind']) => scope === 'all' || scope === KIND_SCOPES[kind]
