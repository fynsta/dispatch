import { ChevronLeft, ChevronRight } from 'lucide-react'
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { useWeekStart } from '../weekStart'
import { daysOf, drawsHours, eventAfter, openingHour, spanOf, step, titleOf, type Mode } from './calendar'
import { SECOND_MS, startOfDay } from '../../../server/text/dates.ts'
import { useDayGrid, useFollow, useHourHeight, useScrolledTo } from './grid'
import { ANSWERS } from './answers'
import type { Pending } from './eventDrafts'
import type { EventActions } from './Events'
import { t } from '../i18n'
import { Action } from '../components/Action'
import { below } from '../components/ContextMenu'
import { Empty } from '../components/EmptyArt'
import { SectionHead } from '../components/SectionHead'
import { labelOf, titled, useKey } from '../keys'
import type { CalendarTasks } from '../tasks/DayTasks'
import { AgendaView } from './AgendaView'
import { MonthView } from './MonthView'
import { WeekView } from './WeekView'
import { EventDetail } from './EventDetail'
import { EventPopover } from './EventPopover'
import { useEventMenus } from './EventMenu'
import { useDayDrag } from './useDayDrag'
import type { Account } from '../../../server/api/accounts.ts'
import type { CalendarInfo, Occurrence } from '../../../server/api/calendar.ts'
import type { TaskMail } from '../../../server/api/tasks.ts'

const VIEWS: Mode[] = ['day', 'week', 'month', 'agenda']

const WANTED_FOR = 5 * SECOND_MS

const selectedShown = () => document.querySelector('.calendar .selected')

function useSelectedInView(selected: string | null, list: Occurrence[]) {
  const shownFor = useRef<string | null>(null)
  useEffect(() => {
    if (selected === shownFor.current) return
    const shown = selectedShown()
    if (shown || !selected) (shown?.scrollIntoView({ block: 'nearest' }), (shownFor.current = selected))
  }, [selected, list])
}

function useAnchor(mode: Mode) {
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()))
  const began = useRef(anchor.getDate())
  const showDay = (day: Date) => {
    began.current = day.getDate()
    setAnchor(startOfDay(day))
  }
  return {
    anchor,
    showDay,
    today: () => showDay(new Date()),
    stepBy: (by: number) => setAnchor((a) => step(mode, a, by, began.current)),
  }
}

function useOpenWhenFound(list: Occurrence[], loaded: boolean, open: (id: string) => void) {
  const [wanted, setWanted] = useState<{ uid: string; day: number } | null>(null)
  useEffect(() => {
    if (!wanted || !loaded) return
    const found = list.find((o) => o.uid === wanted.uid && o.onDay(new Date(wanted.day)))
    if (found) (open(found.id), setWanted(null))
  }, [list, wanted])
  useEffect(() => {
    if (!wanted) return
    const timer = setTimeout(() => setWanted(null), WANTED_FOR)
    return () => clearTimeout(timer)
  }, [wanted])
  return (uid: string, day: Date) => setWanted({ uid, day: startOfDay(day).getTime() })
}

function CalendarHead({ title, mode, onMode, onStep, onToday }: { title: string; mode: Mode; onMode: (mode: Mode) => void; onStep: (by: number) => void; onToday: () => void }) {
  const key = useKey()
  return (
    <SectionHead title={title}>
      <div className="calendar-nav">
        <Action icon={<ChevronLeft size={16} />} label={t('Back')} keys={key('calendar-back')} onClick={() => onStep(-1)} />
        <button className="ghost" title={titled(t('Today'), key('calendar-today'))} onClick={onToday}>
          {t('Today')}
        </button>
        <Action icon={<ChevronRight size={16} />} label={t('Ahead')} keys={key('calendar-ahead')} onClick={() => onStep(1)} />
      </div>
      <div className="segmented occasional" role="group" aria-label={t('View')}>
        {VIEWS.map((m) => (
          <button key={m} aria-pressed={mode === m} title={titled(labelOf(`calendar-${m}`), key(`calendar-${m}`))} onClick={() => onMode(m)}>
            {labelOf(`calendar-${m}`)}
          </button>
        ))}
      </div>
      <select className="calendar-mode-menu" aria-label={t('View')} value={mode} onChange={(e) => onMode(e.target.value as Mode)}>
        {VIEWS.map((m) => (
          <option key={m} value={m}>
            {labelOf(`calendar-${m}`)}
          </option>
        ))}
      </select>
    </SectionHead>
  )
}

function NoCalendars({ onManage }: { onManage: () => void }) {
  return (
    <Empty
      kind="calendar"
      detail={t('Show an IMAP account’s calendars, or subscribe to one by its address.')}
      action={
        <button className="ghost" onClick={onManage}>
          {t('Set up calendars')}
        </button>
      }
    >
      {t('No calendars yet.')}
    </Empty>
  )
}

export type CalendarShown = { day: Date; marked: Date[] }

export type CalendarHandle = {
  act: (id: string) => boolean
  today: () => void
  show: (day: Date, id?: string, uid?: string) => void
}

export const CalendarView = forwardRef<
  CalendarHandle,
  {
    calendars: CalendarInfo[]
    accounts: Account[]
    version: number
    renamed?: Record<string, string>
    declinedHidden?: boolean
    actions: EventActions
    pending?: Pending | null
    mode: Mode
    onMode: (mode: Mode) => void
    onSettled?: () => void
    onManage: () => void
    tasks?: CalendarTasks
    onPerson?: (address: string) => void
    onOpenMail?: (mail: TaskMail) => void
    onView?: (view: CalendarShown) => void
  }
>(function CalendarView({ calendars, accounts, version, renamed, declinedHidden, actions, pending, mode, onMode: setMode, onSettled, onManage, tasks, onPerson, onOpenMail, onView }, ref) {
  const { anchor, showDay, today, stepBy } = useAnchor(mode)
  const [selected, setSelected] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const openId = (id: string) => (setSelected(id), setOpen(id))
  useFollow(renamed, (to) => {
    setOpen((id) => (id && to[id]) ?? id)
    setSelected((id) => (id && to[id]) ?? id)
  })
  const weekStart = useWeekStart()
  const days = useMemo(() => daysOf(mode, anchor, weekStart), [mode, anchor.getTime(), weekStart])
  useEffect(() => void onView?.({ day: anchor, marked: mode === 'month' ? [] : days }), [days])
  const { from, to } = spanOf(days)
  const { list, loaded, error, styleOf, cardOf, writable, movable, onNew, onSlot, onRange } = useDayGrid({ from, to, calendars, accounts, version, renamed, declinedHidden, actions, pending, onSettled })
  const openWhenFound = useOpenWhenFound(list, loaded, openId)
  const grid = useRef<HTMLDivElement>(null)
  const hours = useHourHeight(grid)
  const opensAt = openingHour(days)
  useScrolledTo(grid, opensAt, [mode, opensAt], hours.height)
  useSelectedInView(selected, list)

  const drag = useDayDrag(list, movable, actions.move, tasks)
  const chosen = list.find((o) => o.id === (open ?? selected))
  const opened = open ? list.find((o) => o.id === open) : null
  const openEvent = (o: Occurrence) => openId(o.id)
  const { onMenu, onEmptyMenu, menus } = useEventMenus({ writable, keyed: true, actions, onOpen: openEvent, onPick: (o) => setSelected(o.id) })

  function move(by: number) {
    const next = eventAfter(list, selected, by)
    if (!next) return
    setSelected(next)
    if (open) setOpen(next)
  }

  const done = (run: () => void) => (run(), true)
  const withChosen = (run: (o: Occurrence) => void) => {
    if (chosen) run(chosen)
    return Boolean(chosen)
  }

  useImperativeHandle(ref, () => ({
    act(id) {
      switch (id) {
        case 'calendar-back':
          return done(() => stepBy(-1))
        case 'calendar-ahead':
          return done(() => stepBy(1))
        case 'calendar-today':
          return done(today)
        case 'calendar-next':
          return done(() => move(1))
        case 'calendar-previous':
          return done(() => move(-1))
        case 'calendar-open':
          if (selected) setOpen(selected)
          return Boolean(selected)
        case 'calendar-close':
          return Boolean(open) && done(() => setOpen(null))
        case 'calendar-day':
        case 'calendar-week':
        case 'calendar-month':
        case 'calendar-agenda':
          return done(() => setMode(id.slice('calendar-'.length) as Mode))
        case 'calendar-taller':
        case 'calendar-shorter':
          return drawsHours(mode) && done(() => hours.zoom(id === 'calendar-taller' ? 1 : -1))
        case 'calendar-new':
          return done(() => actions.create())
        case 'calendar-edit':
          return withChosen((o) => actions.edit(o.id))
        case 'calendar-delete':
          return withChosen((o) => actions.remove(o))
        case 'calendar-duplicate':
          return withChosen((o) => actions.duplicate(o.id))
        case 'calendar-move':
          return withChosen((o) => actions.moveTo(o.id))
        case 'calendar-color':
          return withChosen((o) => actions.colorTo(o.id))
        case 'calendar-menu':
          return withChosen((o) => {
            const shown = selectedShown()
            const { x, y } = shown ? below(shown) : { x: 0, y: 0 }
            onMenu(o, x, y)
          })
        default: {
          const said = ANSWERS.find(({ key }) => id === key || id === `${key}-quietly`)
          if (!said || !chosen?.answer) return false
          return done(() => actions.answer(chosen, said.answer, !id.endsWith('-quietly')))
        }
      }
    },
    today,
    show: (day, id, uid) => {
      showDay(day)
      if (id) openId(id)
      else if (uid) openWhenFound(uid, day)
    },
  }))

  const shownEvents = { occurrences: list, styleOf, selected, onOpen: openEvent, onMenu }
  const allHidden = calendars.length > 0 && calendars.every((c) => c.hidden)

  return (
    <div className="calendar">
      <CalendarHead title={titleOf(mode, days)} mode={mode} onMode={setMode} onStep={stepBy} onToday={today} />
      {error && <p className="error">{error}</p>}
      {!calendars.length ? (
        <NoCalendars onManage={onManage} />
      ) : (
        <div className="calendar-body">
          {mode === 'month' ? (
            <MonthView
              {...shownEvents}
              days={days}
              month={anchor.getMonth()}
              onShowDay={(day) => (showDay(day), setMode('day'))}
              onNew={onNew}
              drag={drag}
              onEmptyMenu={onEmptyMenu}
              tasks={tasks}
              accounts={accounts}
            />
          ) : mode === 'agenda' ? (
            <AgendaView {...shownEvents} days={days} tasks={tasks} accounts={accounts} />
          ) : (
            <WeekView
              {...shownEvents}
              days={days}
              hours={grid}
              hourHeight={hours.height}
              drag={drag}
              onNew={onNew}
              onEmptyMenu={onEmptyMenu}
              tasks={tasks}
              accounts={accounts}
              actions={actions}
              movable={movable}
              onSlot={onSlot}
              onRange={onRange}
              pending={pending}
            />
          )}
          {menus}
          {opened && (
            <EventPopover onClose={() => setOpen(null)}>
              <EventDetail id={opened.id} occurrence={opened} renamed={renamed} {...cardOf(opened)} version={version} actions={actions} keyed onClose={() => setOpen(null)} onPerson={onPerson} onOpenMail={onOpenMail} />
            </EventPopover>
          )}
        </div>
      )}
      {allHidden && <p className="muted small calendar-note">{t('Every calendar is hidden. Show them in Manage calendars.')}</p>}
    </div>
  )
})
