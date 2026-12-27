import { useEffect, useState } from 'react'
import { call } from '../api'
import { displayName } from '../../../server/text/addresses.ts'
import { Ask, Confirm, type Answer } from '../components/Confirm'
import type { Command } from '../components/Palette'
import { calendarName, shownSummary } from './calendar'
import { number, t, tn } from '../i18n'
import { shown } from '../keys'
import { dayText, describe } from '../times'
import { EventEditor } from './EventEditor'
import { calendarCommands, colorCommands, defaultCalendar, NO_CALENDAR, notesOf, remember, writableDefaultFirst, writableOf, type Pending } from './eventDrafts'
import { QuickEvent } from './QuickEvent'
import { answerOf } from './answers'
import type { Account } from '../../../server/api/accounts.ts'
import type { Booking, CalendarEvent, CalendarInfo, EventColor, EventDraft, Rsvp, Which, Occurrence } from '../../../server/api/calendar.ts'
import type { All } from '../../../server/api/routes.ts'
import type { Hours } from '../../../server/calendar/availability.ts'
import { dayKey, SECOND_MS } from '../../../server/text/dates.ts'
import { openEvent } from './openEvent'
import { phrase } from '../../../server/text/i18n.ts'

type Opened = { event: CalendarEvent; booked: Booking | null }

export type EventActions = {
  create: (draft?: Partial<EventDraft> & { calendar?: string }, editor?: boolean) => void
  edit: (id: string) => void
  remove: (o: Pick<Occurrence, 'id' | 'summary' | 'repeats'>, how?: { now?: boolean; then?: () => void }) => void
  answer: (o: Pick<Occurrence, 'id' | 'summary' | 'repeats'>, answer: Rsvp, tell?: boolean) => void
  move: (o: Occurrence, start: Date, end: Date, allDay?: boolean) => Promise<boolean>
  resize: (o: Occurrence, end: Date) => Promise<boolean>
  copy: (o: Pick<Occurrence, 'id'>, start: Date, end: Date) => Promise<boolean>
  duplicate: (id: string) => void
  moveTo: (id: string) => void
  colorTo: (id: string) => void
  makeAll: (drafts: Partial<EventDraft>[], account: string) => void
  importEvents: (files: string[]) => void
  tick: (o: Pick<Occurrence, 'id' | 'todo'>) => void
  tickLine: (id: string, line: number, done: boolean) => void
  putBack: (o: Pick<Occurrence, 'id' | 'summary' | 'todo'>) => void
  moveBetween: (id: string, hours: Hours[] | null) => Promise<boolean>
}

export type Todo = All['POST /api/plan']['body']

const ASKS = {
  delete: phrase('Delete {event}?'),
  move: phrase('Move {event}?'),
  change: phrase('Change {event}?'),
  repeat: phrase('Change how {event} repeats?'),
  accepted: phrase('Say yes to {event}?'),
  tentative: phrase('Say maybe to {event}?'),
  declined: phrase('Say no to {event}?'),
}
const OFFERED: Partial<Record<keyof typeof ASKS, Which[]>> = {
  repeat: ['following', 'all'],
  accepted: ['all', 'one'],
  tentative: ['all', 'one'],
  declined: ['all', 'one'],
}

function AskWhich({
  title,
  question,
  offered = ['one', 'following', 'all'],
  onPick,
  onCancel,
  onClose,
}: {
  title: string
  question: string
  offered?: Which[]
  onPick: (which: Which) => void
  onCancel: () => void
  onClose: () => void
}) {
  const choices: [Which, string, string][] = [
    ['all', t('All events'), 'A'],
    ['following', t('This and following'), 'F'],
    ['one', t('This event'), 'T'],
  ]
  const answers = choices.filter(([which]) => offered.includes(which)).map(([which, label, key]): Answer => ({ label, key, main: which === offered[0], run: () => onPick(which) }))
  return (
    <Ask
      className="confirm-which"
      title={title}
      detail={question}
      cancel={t('Cancel')}
      answers={answers}
      onCancel={onCancel}
      onClose={onClose}
    />
  )
}

type Dialog =
  | { name: 'quick' }
  | { name: 'editor'; event: CalendarEvent | null; draft: (Partial<EventDraft> & { calendar?: string }) | null; replaces?: CalendarEvent }
  | { name: 'which'; title: string; question: string; offered?: Which[]; onPick: (which: Which) => void; onCancel: () => void }
  | { name: 'confirm'; title: string; detail: string; confirm: string; onConfirm: () => void }

export function useEventActions({ calendars, accounts, plan, notify, choose }: { calendars: CalendarInfo[]; accounts: Account[]; plan?: string; notify: (text: string) => void; choose: (commands: Command[], placeholder: string) => void }) {
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  useEffect(() => {
    if (!pending?.made) return
    const timer = setTimeout(() => setPending(null), 8 * SECOND_MS)
    return () => clearTimeout(timer)
  }, [pending?.made])
  const settle = () => setPending((p) => (p?.made ? null : p))
  const close = () => {
    setDialog(null)
    setPending((p) => (p?.made ? p : null))
  }
  const named = (o: { summary: string }) => t('“{summary}”', { summary: o.summary || t('Untitled event') })
  const failed = (what: string) => (e: unknown) => notify(`${what}: ${(e as Error).message}`)

  const which = <T,>(o: { summary: string; repeats: boolean }, ask: keyof typeof ASKS, act: (which: Which) => T): Promise<T | false> =>
    o.repeats
      ? new Promise((resolve) =>
          setDialog({
            name: 'which',
            title: t(ASKS[ask], { event: named(o) }),
            question: ask === 'repeat' ? '' : t('It repeats.'),
            ...(OFFERED[ask] && { offered: OFFERED[ask] }),
            onPick: (w) => resolve(act(w)),
            onCancel: () => resolve(false),
          }),
        )
      : Promise.resolve(act('all'))

  const madeIn = (calendar: CalendarInfo, drafts: Partial<EventDraft>[]) => {
    const name = calendarName(calendar, accounts)
    return drafts.length === 1 ? t('Made {event} in {calendar}', { event: named({ summary: drafts[0].summary ?? '' }), calendar: name }) : t('Made {n} events in {calendar}', { n: drafts.length, calendar: name })
  }
  const make = async (calendar: string, draft: Partial<EventDraft>) => {
    await call('POST /api/event', { calendar, ...draft })
    setPending((p) => p && { ...p, made: true })
    if (calendar !== plan) remember(calendar)
    const made = calendars.find((c) => c.id === calendar)
    if (made) notify(madeIn(made, [draft]))
  }

  const planTodo = (todo: Todo) => call('POST /api/plan', todo).then(() => notify(t('Planned {event}', { event: named({ summary: todo.title }) })))

  const copyOf = ({ event, booked }: Opened): Partial<EventDraft> & { calendar?: string } => ({
    calendar: writableOf(calendars).some((c) => c.id === event.calendar) ? event.calendar : defaultCalendar(calendars)?.id,
    ...event.draft(booked),
  })
  const importInto = async (calendar: CalendarInfo, files: string[]) => {
    const { added, known, failed } = await call('POST /api/calendars/:id/import', { id: calendar.id }, { files })
    remember(calendar.id)
    const name = calendarName(calendar, accounts)
    const said = added || !known ? tn(added, 'Added {n} event to {calendar}', 'Added {n} events to {calendar}', { n: number(added), calendar: name }) : t('{calendar} already has these events', { calendar: name })
    notify(failed ? `${said} (${t('{n} couldn’t be read', { n: number(failed) })})` : said)
  }
  const cannotChange = (event: CalendarEvent) => event.inReadOnlyCalendar() && (notify(t('{event} is in a calendar Dispatch cannot change.', { event: named(event) })), true)
  const organizerOf = (event: CalendarEvent) => displayName(event.organizer ?? {}) || t('its organizer')
  const opened = (id: string): Promise<Opened> =>
    openEvent(id).then((event) =>
      call('GET /api/event/booking', { id })
        .then((booked) => ({ event: booked ? event.with({ description: notesOf(event, booked) }) : event, booked }))
        .catch(() => ({ event, booked: null })),
    )

  const retime = (o: Occurrence, ask: 'move' | 'change', time: { start: string; end: string; allDay: boolean }, done: string) =>
    which(o, ask, (w) =>
      call('PATCH /api/event', { id: o.id, which: w, ...time })
        .then(() => (notify(done), true))
        .catch((e) => (failed(t('The event was not moved'))(e), false)),
    ).then(Boolean)

  const noCalendar = () => notify(shown(t(NO_CALENDAR)))

  const actions: EventActions = {
    create: (draft, editor) => {
      if (!writableOf(calendars).length) return noCalendar()
      setPending(draft?.start && draft.end && !draft.allDay ? { start: draft.start, end: draft.end, made: false } : null)
      setDialog(editor || draft ? { name: 'editor', event: null, draft: draft ?? null } : { name: 'quick' })
    },
    edit: (id) =>
      opened(id)
        .then((open) => {
          const { event } = open
          if (cannotChange(event)) return
          setDialog(event.fromGmail ? { name: 'editor', event: null, draft: copyOf(open), replaces: event } : { name: 'editor', event, draft: null })
        })
        .catch(failed(t('The event could not be opened'))),
    remove: (o, how) =>
      openEvent(o.id)
        .then((event) => {
          if (cannotChange(event)) return
          if (!event.mayDelete()) {
            if (event.answer === 'declined') return notify(t('You already said no to {event}. Only {organizer} can delete it.', { event: named(event), organizer: organizerOf(event) }))
            return setDialog({
              name: 'confirm',
              title: t('Decline {event}?', { event: named(event) }),
              detail: t('Only {organizer} can delete it. Declining tells them; it stays struck through in your calendar.', { organizer: organizerOf(event) }),
              confirm: t('Decline'),
              onConfirm: () => actions.answer(event, 'declined'),
            })
          }
          const go = (w: Which) =>
            call('DELETE /api/event', { id: o.id, which: w, done: event.cancelled && !how?.then })
              .then(() => {
                notify(t('Deleted {event}', { event: named(event) }))
                how?.then?.()
              })
              .catch(failed(t('The event was not deleted')))
          if (how?.now) return void go(event.repeats ? 'one' : 'all')
          if (event.repeats) return void which(event, 'delete', go)
          setDialog({
            name: 'confirm',
            title: t('Delete {event}?', { event: named(event) }),
            detail: event.mine && event.guests().length ? t('It goes from the calendar, and its guests are told it is canceled.') : t('It goes from the calendar.'),
            confirm: t('Delete'),
            onConfirm: () => go('all'),
          })
        })
        .catch(failed(t('The event could not be opened'))),
    answer: (o, answer, tell = true) =>
      which(o, answer, (w) =>
        call('POST /api/event/answer', { id: o.id, answer, tell, which: w === 'one' ? 'one' : 'all' })
          .then(() => notify(t(answerOf(answer)!.saidTo, { event: named(o) })))
          .catch(failed(t('The invitation was not answered'))),
      ),
    move: (o, start, end, allDay = false) => {
      const time = allDay ? { start: dayKey(start), end: dayKey(end), allDay } : { start: start.toISOString(), end: end.toISOString(), allDay }
      const when = allDay ? dayText(start, new Date(), { inSentence: true }) : describe(start, new Date(), { inSentence: true })
      return retime(o, 'move', time, t('Moved {event} to {when}', { event: named(o), when }))
    },
    resize: (o, end) =>
      retime(o, 'change', { start: o.start, end: end.toISOString(), allDay: false }, t('Moved the end of {event} to {when}', { event: named(o), when: describe(end, new Date(), { inSentence: true }) })),
    copy: (o, start, end) =>
      opened(o.id)
        .then((open) => {
          const { calendar, ...draft } = copyOf(open)
          if (!calendar) return (noCalendar(), false)
          return make(calendar, { ...draft, allDay: false, start: start.toISOString(), end: end.toISOString() }).then(() => true)
        })
        .catch((e) => (failed(t('The event was not copied'))(e), false)),
    moveTo: (id) =>
      openEvent(id)
        .then((event) => {
          if (cannotChange(event)) return
          if (!event.movable())
            return notify(event.mine ? t('Gmail made {event}, so it can’t be moved.', { event: named(event) }) : t('Only {organizer} can move {event}.', { event: named(event), organizer: organizerOf(event) }))
          choose(
            calendarCommands(writableOf(calendars).filter((c) => c.id !== event.calendar), accounts, (c) =>
              call('PATCH /api/event', { id, which: 'all', calendar: c.id })
                .then(() => notify(t('Moved {event} to {calendar}', { event: named(event), calendar: calendarName(c, accounts) })))
                .catch(failed(t('The event was not moved'))),
            ),
            t('Move “{title}” to…', { title: event.summary || t('Untitled event') }),
          )
        })
        .catch(failed(t('The event could not be opened'))),
    colorTo: (id) =>
      openEvent(id)
        .then(async (event) => {
          if (cannotChange(event)) return
          const offered = await call('GET /api/calendars/:id/colors', { id: event.calendar })
          if (!offered.length) return notify(t('Events in {calendar} can’t have colors of their own.', { calendar: event.calendarName }))
          const recolor = (color: EventColor | null) =>
            call('PATCH /api/event', { id, which: 'all', color: color && { id: color.id, color: color.color } })
              .then(() => notify(color ? t('Colored {event} {color}', { event: named(event), color: color.name }) : t('Gave {event} its calendar’s color', { event: named(event) })))
              .catch(failed(t('The event was not colored')))
          choose(colorCommands(offered, event.calendarName, recolor), t('Color for {event}…', { event: named(event) }))
        })
        .catch(failed(t('The event could not be opened'))),
    duplicate: (id) =>
      opened(id)
        .then((open) =>
          writableOf(calendars).length
            ? setDialog({ name: 'editor', event: null, draft: { ...copyOf(open), ...(open.event.repeat && { repeat: open.event.repeat }) } })
            : noCalendar(),
        )
        .catch(failed(t('The event could not be opened'))),
    importEvents: (files) => {
      const among = writableDefaultFirst(calendars)
      if (!among.length) return noCalendar()
      choose(calendarCommands(among, accounts, (c) => void importInto(c, files).catch(failed(t('The events were not added')))), t('Add events to…'))
    },
    makeAll: (drafts, account) => {
      const calendar = defaultCalendar(calendars, account)
      if (!calendar) return noCalendar()
      Promise.all(drafts.map((draft) => call('POST /api/event', { calendar: calendar.id, ...draft })))
        .then(() => notify(madeIn(calendar, drafts)))
        .catch(failed(t('The events were not made')))
    },
    tick: (o) => void call('POST /api/plan/done', { id: o.id, done: o.todo !== 'done' }).catch(failed(t('It was not ticked'))),
    tickLine: (id, line, done) => void call('POST /api/plan/done', { id, line, done }).catch(failed(t('It was not ticked'))),
    putBack: (o) =>
      void call('POST /api/plan/back', { id: o.id })
        .then(() => notify(t('Put {event} back', { event: named({ summary: shownSummary(o) }) })))
        .catch(failed(t('It was not put back'))),
    moveBetween: (id, hours) =>
      call('PUT /api/plan/hours', { id, hours }).then(
        () => true,
        (e) => (failed(t('Its hours were not saved'))(e), false),
      ),
  }

  const element =
    dialog?.name === 'quick' ? (
      <QuickEvent calendars={calendars} accounts={accounts} plan={plan} onMake={make} onPlan={planTodo} onEditor={(draft) => setDialog({ name: 'editor', event: null, draft })} onClose={close} />
    ) : dialog?.name === 'editor' ? (
      <EventEditor
        event={dialog.event}
        draft={dialog.draft}
        calendars={calendars}
        accounts={accounts}
        onClose={close}
        replacing={Boolean(dialog.replaces)}
        onSave={async (calendar, draft, patch) => {
          const event = dialog.event
          const replaced = dialog.replaces
          const made = { ...draft, ...(dialog.draft?.mail && { mail: dialog.draft.mail }) }
          if (replaced) {
            await make(calendar, made)
            return void call('DELETE /api/event', { id: replaced.id, which: 'all' }).catch(failed(t('The event Gmail made was not deleted')))
          }
          if (!event) return make(calendar, made)
          const changed = { ...patch, ...(calendar !== event.calendar && { calendar }) }
          if (!Object.keys(changed).length) return
          const save = (w: Which) => call('PATCH /api/event', { id: event.id, which: w, ...changed }).then(() => notify(t('Saved {event}', { event: named({ summary: draft.summary }) })))
          if (event.repeats && Object.keys(patch).length && !changed.calendar) setTimeout(() => which(event, 'repeat' in patch ? 'repeat' : 'change', (w) => save(w).catch(failed(t('The event was not saved')))))
          else await save('all')
        }}
      />
    ) : dialog?.name === 'which' ? (
      <AskWhich title={dialog.title} question={dialog.question} offered={dialog.offered} onPick={dialog.onPick} onCancel={dialog.onCancel} onClose={close} />
    ) : dialog?.name === 'confirm' ? (
      <Confirm title={dialog.title} detail={dialog.detail} confirm={dialog.confirm} cancel={t('Cancel')} danger onConfirm={dialog.onConfirm} onClose={close} />
    ) : null

  return { actions, element, open: dialog !== null, pending, settle }
}
