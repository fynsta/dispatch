import { useRef, useState, type HTMLAttributes } from 'react'
import { daysBetween, msOf, shiftedBy } from '../../../server/text/dates.ts'
import { takesTasks, type CalendarTasks } from '../tasks/DayTasks'
import type { EventActions } from './Events'
import type { Occurrence } from '../../../server/api/calendar.js'

const DRAGGED = 'application/x-dispatch-event'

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
    const shift = (at: string) => shiftedBy(new Date(msOf(at)), by)
    void move(o, shift(o.start), shift(o.end), o.allDay)
  }

  return {
    over: (day: Date) => over === day.getTime(),
    from: (o: Occurrence, day: Date): HTMLAttributes<HTMLElement> => ({
      draggable: movable(o),
      onDragStart: (e) => {
        taken.current = { id: o.id, day }
        e.dataTransfer.setData(DRAGGED, o.id)
        e.dataTransfer.effectAllowed = 'move'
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
