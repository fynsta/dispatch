import { Copy, Download, FolderInput, Palette, Pencil, Trash2 } from 'lucide-react'
import { useState, type DragEvent, type ReactElement } from 'react'
import { browse } from '../browser'
import { eventFileUrl } from '../api'
import { download } from '../files'
import { dragOutEvent } from './useDayDrag'
import { useEvent } from './openEvent'
import { meetingName } from './calendar'
import { ANSWERS } from './answers'
import { dayDraft, slotDraft } from './eventDrafts'
import { clock } from '../times'
import { type EventActions } from './Events'
import { t } from '../i18n'
import { ContextMenu } from '../components/ContextMenu'
import { named, type Command } from '../components/Palette'
import { labelOf, useKey } from '../keys'
import type { CalendarEvent, Occurrence } from '../../../server/api/calendar.ts'
import { phrase } from '../../../server/text/i18n.ts'

export type EventActionId = 'calendar-edit' | 'calendar-move' | 'calendar-color' | 'calendar-duplicate' | 'calendar-save' | 'calendar-delete'

export const EVENT_ICONS: Record<EventActionId, ReactElement> = {
  'calendar-edit': <Pencil size={16} />,
  'calendar-move': <FolderInput size={16} />,
  'calendar-color': <Palette size={16} />,
  'calendar-duplicate': <Copy size={16} />,
  'calendar-save': <Download size={16} />,
  'calendar-delete': <Trash2 size={16} />,
}

export const TICK = { open: phrase('Mark done'), done: phrase('Mark not done') }

export function actionsOn(event: CalendarEvent, actions: EventActions): Record<EventActionId, { label: string; available: boolean; run: () => void; onDragStart?: (e: DragEvent) => void }> {
  return {
    'calendar-edit': { label: t('Edit…'), available: !event.inReadOnlyCalendar(), run: () => actions.edit(event.id) },
    'calendar-move': { label: t('Move to calendar…'), available: !event.inReadOnlyCalendar() && event.movable(), run: () => actions.moveTo(event.id) },
    'calendar-color': { label: t('Color…'), available: !event.inReadOnlyCalendar(), run: () => actions.colorTo(event.id) },
    'calendar-duplicate': { label: t('Duplicate…'), available: !event.birthday, run: () => actions.duplicate(event.id) },
    'calendar-save': { label: t('Save as .ics…'), available: !event.birthday, run: () => download(eventFileUrl(event.id)), onDragStart: (e) => dragOutEvent(e, event) },
    'calendar-delete': { label: t('Delete'), available: !event.inReadOnlyCalendar() && event.mayDelete(), run: () => actions.remove(event) },
  }
}

function EventMenu({
  occurrence,
  x,
  y,
  keyed,
  actions,
  onOpen,
  onClose,
}: {
  occurrence: Occurrence
  x: number
  y: number
  keyed?: boolean
  actions: EventActions
  onOpen: (o: Occurrence) => void
  onClose: () => void
}) {
  const key = useKey()
  const [event, setEvent] = useState<CalendarEvent | null>(null)
  useEvent(occurrence.id, [occurrence.id], setEvent, onClose)
  if (!event) return null
  const keys = (id: string) => (keyed ? key(id) : undefined)
  const on = actionsOn(event, actions)
  const item = (id: EventActionId, more?: Partial<Command>): Command[] => (on[id].available ? [{ id, label: on[id].label, group: 'Event', keys: keys(id), run: on[id].run, ...more }] : [])
  const items: Command[] = [
    { id: 'event-open', label: t('Open'), group: 'Event', keys: keys('calendar-open'), run: () => onOpen(occurrence) },
    ...(occurrence.todo ? [{ id: 'event-tick', label: t(TICK[occurrence.todo]), group: 'Event', run: () => actions.tick(occurrence) }] : []),
    ...(event.meeting ? [{ id: 'event-join', ...named('Join {meeting}', { meeting: meetingName(event.meeting) }), group: 'Event', run: () => browse(event.meeting!) }] : []),
    ...item('calendar-edit'),
    ...item('calendar-move'),
    ...item('calendar-color'),
    ...item('calendar-duplicate'),
    ...item('calendar-save'),
    ...(event.answerable()
      ? ANSWERS.filter(({ answer }) => answer !== event.answer).map(({ answer: value, key: answerKey }) => ({
          id: `event-${value}`,
          label: labelOf(answerKey),
          group: 'Event',
          keys: keys(answerKey),
          run: () => actions.answer(event, value),
        }))
      : []),
    ...item('calendar-delete', { danger: true }),
  ]
  return <ContextMenu x={x} y={y} items={items} withKeys={keyed} onClose={onClose} />
}

export type EmptyMenu = (day: Date, at: Date | null, x: number, y: number) => void

export function useEventMenus({ writable, keyed, actions, onOpen, onPick }: { writable: Set<string>; keyed?: boolean; actions: EventActions; onOpen: (o: Occurrence) => void; onPick?: (o: Occurrence) => void }) {
  const [event, setEvent] = useState<{ occurrence: Occurrence; x: number; y: number } | null>(null)
  const [empty, setEmpty] = useState<{ items: Command[]; x: number; y: number } | null>(null)
  const onMenu = (occurrence: Occurrence, x: number, y: number) => (onPick?.(occurrence), setEvent({ occurrence, x, y }))
  const onEmptyMenu: EmptyMenu | undefined = writable.size
    ? (day, at, x, y) =>
        setEmpty({
          x,
          y,
          items: [
            ...(at ? [{ id: 'empty-event', label: t('New event at {time}…', { time: clock(at) }), group: '', run: () => actions.create(slotDraft(at), true) }] : []),
            { id: 'empty-all-day', label: t('New all-day event…'), group: '', run: () => actions.create(dayDraft(day), true) },
          ],
        })
    : undefined
  const menus = (
    <>
      {event && <EventMenu {...event} keyed={keyed} actions={actions} onOpen={onOpen} onClose={() => setEvent(null)} />}
      {empty && <ContextMenu {...empty} onClose={() => setEmpty(null)} />}
    </>
  )
  return { onMenu, onEmptyMenu, menus }
}
