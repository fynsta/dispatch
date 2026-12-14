import type { DependencyList } from 'react'
import { call } from '../api'
import { useAsked } from '../useCalled'
import type { CalendarEvent } from '../../../server/api/calendar.ts'

export const openEvent = (id: string) => call('GET /api/event', { id })

export const useEvent = (id: string | null, deps: DependencyList, then: (event: CalendarEvent) => void, failed?: (error: Error) => void) =>
  useAsked(id ? () => openEvent(id) : null, deps, then, { failed })
