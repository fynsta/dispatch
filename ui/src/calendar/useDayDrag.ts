import { useRef, useState, type DragEvent, type HTMLAttributes } from 'react'
import { daysBetween, shiftedBy } from '../../../server/text/dates.ts'
import { eventFileName } from '../../../server/text/filenames.ts'
import { eventFileUrl } from '../api'
import { downloadUrl } from '../components/FileCard'
import { t } from '../i18n'
import { takesTasks, type CalendarTasks } from '../tasks/DayTasks'
import type { EventActions } from './Events'
import type { Occurrence } from '../../../server/api/calendar.ts'

const DRAGGED = 'application/x-dispatch-event'

export const dragOutEvent = (e: DragEvent, { id, summary }: Pick<Occurrence, 'id' | 'summary'>) => e.dataTransfer.setData('DownloadURL', downloadUrl('text/calendar', eventFileName(summary, t), eventFileUrl(id)))

export function useDayDrag(occurrences: Occurrence[], movable: (o: Occurrence) => boolean, move: EventActions['move'], tasks?: CalendarTasks) {
  const [over, setOver] = useState<number | null>(null)
  const taken = useRef<{ id: string; day: Date } | null>(null)
  const done = () => ((taken.current = null), setOver(null))

  function drop(day: Date) {
    const was = taken.current
    done()
    const o = was && occurrences.find((x) => x.id === was.id)
    const by = o ? daysBetween(was.day, day) : 0
    if (!o || !by) return
    const shift = (ms: number) => shiftedBy(new Date(ms), by)
    void move(o, shift(o.startMs), shift(o.endMs), o.allDay)
  }

  return {
    over: (day: Date) => over === day.getTime(),
    from: (o: Occurrence, day: Date): HTMLAttributes<HTMLElement> => ({
      draggable: o.kind !== 'birthday',
      onDragStart: (e) => {
        if (movable(o)) taken.current = { id: o.id, day }
        e.dataTransfer.setData(DRAGGED, o.id)
        dragOutEvent(e, o)
        e.dataTransfer.effectAllowed = 'copyMove'
      },
      onDragEnd: done,
    }),
    onto: (day: Date): HTMLAttributes<HTMLElement> => {
      const forTasks = tasks && takesTasks(day, tasks)
      return {
        onDragOver: (e) => {
          forTasks?.onDragOver?.(e)
          if (!taken.current && !e.defaultPrevented) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          setOver(day.getTime())
        },
        onDragLeave: (e) => e.currentTarget === e.target && setOver((at) => (at === day.getTime() ? null : at)),
        onDrop: (e) => {
          forTasks?.onDrop?.(e)
          if (e.defaultPrevented) return setOver(null)
          e.preventDefault()
          drop(day)
        },
      }
    },
  }
}

export type DayDrag = ReturnType<typeof useDayDrag>
