import { call } from '../api'
import { before, refuseUndo } from '../undoing'
import { defaultReminders } from '../../../server/calendar/reminders.ts'
import { answerOf } from './answers'
import type { Answering, CalendarEvent, EventDraft, GoneEvent, Occurrence } from '../../../server/api/calendar.ts'

export type EventChange = Partial<EventDraft> & { calendar?: string }

type Now = { id: string | null }

async function colorOf({ calendar, color }: CalendarEvent) {
  if (!color) return null
  const offered = await call('GET /api/calendars/:id/colors', { id: calendar })
  return offered.find((c) => c.color === color) ?? { id: color, color }
}

export async function eventBefore(event: CalendarEvent, change: EventChange): Promise<EventChange> {
  const { color, ...rest } = change
  const was: EventChange = { ...event.draft(), repeat: event.repeat, reminders: event.reminders ?? defaultReminders(event.allDay) }
  const back = before(was, rest.start ? { ...rest, timeZone: undefined, endTimeZone: undefined } : rest)
  return color === undefined ? back : { ...back, color: await colorOf(event) }
}

export const hasGuests = (draft: Partial<EventDraft>) => Boolean(draft.guests?.length)

export const canChangeBack = (event: CalendarEvent, change: EventChange) => !event.repeats && !event.guests().length && !hasGuests(change) && !change.meeting && !change.calendar

export const changeBack = ({ id }: Now, was: EventChange) => (id ? call('PATCH /api/event', { id, which: 'all', ...was }) : refuseUndo())

export const unmake = ({ id }: Now) => (id ? call('DELETE /api/event', { id, which: 'all' }) : refuseUndo())

export const restore = ({ gone }: { gone: GoneEvent | null }) => (gone ? call('POST /api/event/restore', gone) : refuseUndo())

export const canAnswerBack = (o: Pick<Occurrence, 'repeats' | 'answer'>) => !o.repeats && Boolean(answerOf(o.answer))

export const answerBack = ({ id, answer }: Pick<Occurrence, 'id' | 'answer'>, how: { tell: boolean; which: Answering }) =>
  call('POST /api/event/answer', { id, answer: answerOf(answer)!.answer, ...how })
