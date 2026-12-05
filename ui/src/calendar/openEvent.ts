import type { DependencyList } from 'react'
import { call } from '../api'
import { useAsked } from '../useCalled'
import { CalendarEvent } from '../../../server/calendar/calendarEvent.ts'

export const openEvent = (id: string) => call('GET /api/event', { id }).then((data) => new CalendarEvent(data))

export const useEvent = (id: string | null, deps: DependencyList, then: (event: CalendarEvent) => void, failed?: (error: Error) => void) =>
  useAsked(id ? () => openEvent(id) : null, deps, then, { failed })
