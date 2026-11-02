import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { call, type Account, type Booking, type CalendarEvent,type CalendarInfo, type EventDraft, type Rsvp, type Which as Occurrences } from '../api'
import { dayKey, type Occurrence } from './calendar'
import { Confirm } from '../components/Confirm'
import { locale, phrase, t } from '../i18n'
import { shown } from '../keys'
import { EventEditor } from './EventEditor'
import { defaultCalendar, remember, writableOf, type Pending } from './eventDrafts'
import { QuickEvent } from './QuickEvent'
import { flightText } from '../mail/Flights'
import { stayText } from '../mail/Hotels'
import { appointmentText, tableText, ticketText, trainText } from '../mail/Bookings'

/*
 * Creating and changing events: quick entry from a typed line ("Lunch with Anna tomorrow 12:30 at Café Rosa"), the full
 * editor, and the confirmations before changing or deleting (for repeating events: this one, this and following, or all).
 * `useEventActions` holds the dialogs, shared by the calendar, the day panel beside the mail and the palette.
 */

/** Event notes for a booking, matching what "Add to calendar" on the booking card writes; '' for unknown kinds. */
export function bookingText(booking: Booking) {
  switch (booking.kind) {
    case 'flights':
      return flightText(booking.booked)
    case 'hotels':
      return stayText(booking.booked)
    case 'trains':
      return trainText(booking.booked)
    case 'restaurants':
      return tableText(booking.booked)
    case 'tickets':
      return ticketText(booking.booked)
    case 'appointments':
      return appointmentText(booking.booked)
    default:
      return ''
  }
}

/** An event opened for editing or copying, with its booking mail if any. */
type Opened = CalendarEvent & { booked?: Booking }

// Same name as the `Which` dialog component below.
export type Which = Occurrences

export type EventActions = {
  /** Creates an event from a typed line, or opens the editor prefilled from `draft`. */
  create: (draft?: Partial<EventDraft> & { calendar?: string }, editor?: boolean) => void
  edit: (id: string) => void
  /**
   * Deletes an event after confirming. `now` skips the confirmation (as Outlook removes a cancelled meeting) and, for a
   * repeating event, deletes only this occurrence; `then` runs afterwards. Without `then`, the mail that cancelled a
   * meeting is marked done with it.
   */
  remove: (o: Pick<Occurrence, 'id' | 'summary' | 'repeats'>, how?: { now?: boolean; then?: () => void }) => void
  /** Answers an invitation; `tell` false skips notifying the organizer. */
  answer: (o: Pick<Occurrence, 'id' | 'summary' | 'repeats'>, answer: Rsvp, tell?: boolean) => void
  /** Moves or resizes an occurrence by dragging; `allDay` moves an all-day event to other days. */
  move: (o: Occurrence, start: Date, end: Date, allDay?: boolean) => Promise<boolean>
  /** Copies an event to another time (⌥-drag) as a one-off, in its own calendar if writable. */
  copy: (o: Pick<Occurrence, 'id'>, start: Date, end: Date) => Promise<boolean>
  /** Opens the editor prefilled with a copy of the event. */
  duplicate: (id: string) => void
}

const SAID = { accepted: phrase('You said yes to {event}'), tentative: phrase('You said maybe to {event}'), declined: phrase('You said no to {event}') }
// Confirmation prompts for changing or answering repeating events, by action.
const ASKS = {
  delete: phrase('Delete {event}?'),
  move: phrase('Move {event}?'),
  change: phrase('Change {event}?'),
  repeat: phrase('Change how {event} repeats?'),
  accepted: phrase('Say yes to {event}?'),
  tentative: phrase('Say maybe to {event}?'),
  declined: phrase('Say no to {event}?'),
}
// How it repeats is never one occurrence's alone, and an answer is to one or all.
const OFFERED: Partial<Record<keyof typeof ASKS, Which[]>> = {
  repeat: ['following', 'all'],
  accepted: ['all', 'one'],
  tentative: ['all', 'one'],
  declined: ['all', 'one'],
}

/** Asks which occurrences of a repeating event to change or delete: T this one, F this and following, A all, Esc none. `offered` limits the choices (the rule itself can't change for one occurrence only). */
export function Which({
  title,
  question,
  offered = ['one', 'following', 'all'],
  onPick,
  onClose,
}: {
  title: string
  question: string
  offered?: Which[]
  onPick: (which: Which) => void
  onClose: () => void
}) {
  const first = useRef<HTMLButtonElement>(null)
  useEffect(() => first.current?.focus(), [])
  // Report the pick before closing, since closing alone would report no choice.
  const pick = (which: Which) => (onPick(which), onClose())
  const KEYS: Record<string, Which> = { t: 'one', f: 'following', a: 'all' }
  function onKeyDown(e: KeyboardEvent) {
    const which = KEYS[e.key.toLowerCase()]
    if (e.key === 'Escape') onClose()
    else if (which && offered.includes(which)) pick(which)
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  const button = (which: Which, label: string, key: string) =>
    offered.includes(which) && (
      <button ref={which === offered[0] ? first : undefined} className={which === offered[0] ? 'primary' : 'ghost'} onClick={() => pick(which)}>
        {label} <kbd>{key}</kbd>
      </button>
    )
  return (
    <div className="scrim high" onMouseDown={onClose}>
      <div className="sheet confirm which" role="alertdialog" aria-label={title} onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <h2>{title}</h2>
        {question && <p className="muted">{question}</p>}
        <div className="confirm-actions">
          <button className="ghost" onClick={onClose}>
            {t('Cancel')} <kbd>Esc</kbd>
          </button>
          {button('all', t('All events'), 'A')}
          {button('following', t('This and following'), 'F')}
          {button('one', t('This event'), 'T')}
        </div>
      </div>
    </div>
  )
}

type Dialog =
  | { name: 'quick' }
  | { name: 'editor'; event: CalendarEvent | null; draft: (Partial<EventDraft> & { calendar?: string }) | null; replaces?: CalendarEvent }
  | { name: 'which'; title: string; question: string; offered?: Which[]; onPick: (which: Which) => void; onCancel: () => void }
  | { name: 'confirm'; title: string; detail: string; confirm: string; onConfirm: () => void }

/** The calendar's event operations and their dialogs; `notify` reports results and errors. The calendar reloads on the server's change event. */
export function useEventActions({ calendars, accounts, notify }: { calendars: CalendarInfo[]; accounts: Account[]; notify: (text: string) => void }) {
  const [dialog, setDialog] = useState<Dialog | null>(null)
  // The time of a new event, drawn while the editor is open and, once `made`, until the calendar has loaded it (`settle`),
  // so the event doesn't vanish in between (e.g. after dragging over empty time).
  const [pending, setPending] = useState<Pending | null>(null)
  useEffect(() => {
    if (!pending?.made) return
    // Give up if the event never loads (e.g. its calendar is hidden).
    const timer = setTimeout(() => setPending(null), 8000)
    return () => clearTimeout(timer)
  }, [pending?.made])
  const settle = () => setPending((p) => (p?.made ? null : p))
  const close = () => {
    setDialog(null)
    setPending((p) => (p?.made ? p : null))
  }
  const named = (o: { summary: string }) => t('“{summary}”', { summary: o.summary || t('Untitled event') })
  const failed = (what: string) => (e: unknown) => notify(`${what}: ${(e as Error).message}`)

  /**
   * Runs `act` for the occurrences the user picks from those OFFERED (this, following, all), asking first for a
   * repeating event; returns its result, or false if cancelled.
   */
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

  const make = async (calendar: string, draft: Partial<EventDraft>) => {
    await call('POST /api/event', { calendar, ...draft })
    setPending((p) => p && { ...p, made: true })
    remember(calendar)
    const name = calendars.find((c) => c.id === calendar)?.name
    const event = named({ summary: draft.summary ?? '' })
    notify(name ? t('Made {event} in {calendar}', { event, calendar: name }) : t('Made {event}', { event }))
  }

  /** A new-event draft copied from an event: text, length and reminders; guests only for the user's own events (copying an invitation invites nobody). Goes in the event's calendar while writable, and links the booking mail. */
  const copyOf = (event: Opened): Partial<EventDraft> & { calendar?: string } => ({
    calendar: writableOf(calendars).some((c) => c.id === event.calendar) ? event.calendar : defaultCalendar(calendars)?.id,
    summary: event.summary,
    location: event.location,
    description: event.description,
    start: event.start,
    end: event.end ?? event.start,
    allDay: event.allDay,
    ...(event.timeZone && { timeZone: event.timeZone }),
    ...(event.endTimeZone && { endTimeZone: event.endTimeZone }),
    guests: event.mine ? event.attendees.filter((a) => a.address !== event.organizer?.address) : [],
    ...(event.reminders && { reminders: event.reminders }),
    ...(event.booked && { mail: { messageId: event.booked.mail.messageId, subject: event.booked.mail.subject } }),
  })
  const organizerOf = (event: CalendarEvent) => event.organizer?.name || event.organizer?.address || t('its organizer')
  // Loads an event with its booking mail; if the event has no description, the mail supplies it (Gmail's own events carry only a "hidden by Google" note).
  const opened = (id: string): Promise<Opened> =>
    call('GET /api/event', { id }).then((event) =>
      call('GET /api/event/booking', { id })
        .then((booked) => (booked ? { ...event, booked, description: event.description || bookingText(booked) } : event))
        .catch(() => event),
    )

  const actions: EventActions = {
    create: (draft, editor) => {
      if (!writableOf(calendars).length) return notify(shown(t('No calendar can have events yet: ⌘K → Manage calendars shows an account’s.')))
      setPending(draft?.start && draft.end && !draft.allDay ? { start: draft.start, end: draft.end, made: false } : null)
      setDialog(editor || draft ? { name: 'editor', event: null, draft: draft ?? null } : { name: 'quick' })
    },
    edit: (id) =>
      opened(id)
        .then((event) =>
          !event.writable
            ? notify(t('{event} is in a calendar Dispatch cannot change.', { event: named(event) }))
            : !event.mine
              ? notify(shown(t('Only {organizer} can change {event}. You can answer it, or ⌘D copies it into an event of your own.', { organizer: organizerOf(event), event: named(event) })))
              : // Google doesn't let other apps change Gmail-made events: edit a new event of the user's own in its place.
                event.fromGmail
                ? setDialog({ name: 'editor', event: null, draft: copyOf(event), replaces: event })
                : setDialog({ name: 'editor', event, draft: null }),
        )
        .catch(failed(t('The event could not be opened'))),
    remove: (o, how) =>
      call('GET /api/event', { id: o.id })
        .then((event) => {
          if (!event.writable) return notify(t('{event} is in a calendar Dispatch cannot change.', { event: named(event) }))
          // Deleting an invitation declines it instead, unless it was cancelled.
          if (!event.mine && !event.cancelled) {
            if (event.answer === 'declined') return notify(t('You already said no to {event}. Only {organizer} can delete it.', { event: named(event), organizer: organizerOf(event) }))
            return setDialog({
              name: 'confirm',
              title: t('Decline {event}?', { event: named(event) }),
              detail: t('Only {organizer} can delete it. Declining tells them; it stays struck through in your calendar.', { organizer: organizerOf(event) }),
              confirm: t('Decline'),
              onConfirm: () => actions.answer(event, 'declined'),
            })
          }
          const guests = event.mine && event.attendees.some((a) => a.address !== event.organizer?.address)
          const go = (w: Which) =>
            call('DELETE /api/event', { id: o.id, which: w, done: event.cancelled && !how?.then })
              .then(() => {
                notify(guests ? t('Deleted {event}, and told its guests', { event: named(event) }) : t('Deleted {event}', { event: named(event) }))
                how?.then?.()
              })
              .catch(failed(t('The event was not deleted')))
          if (how?.now) return void go(event.repeats ? 'one' : 'all')
          if (event.repeats) return void which(event, 'delete', go)
          setDialog({
            name: 'confirm',
            title: t('Delete {event}?', { event: named(event) }),
            detail: guests ? t('It goes from the calendar, and its guests hear that it is called off.') : t('It goes from the calendar.'),
            confirm: t('Delete'),
            onConfirm: () => go('all'),
          })
        })
        .catch(failed(t('The event could not be opened'))),
    answer: (o, answer, tell = true) =>
      which(o, answer, (w) =>
        call('POST /api/event/answer', { id: o.id, answer, tell, which: w === 'one' ? 'one' : 'all' })
          .then(() => notify(t(SAID[answer], { event: named(o) })))
          .catch(failed(t('The invitation was not answered'))),
      ),
    move: (o, start, end, allDay = false) =>
      which(o, 'move', (w) =>
        call('PATCH /api/event', { id: o.id, which: w, ...(allDay ? { start: dayKey(start), end: dayKey(end) } : { start: start.toISOString(), end: end.toISOString() }), allDay })
          .then(() => {
            const when = new Intl.DateTimeFormat(locale(), allDay ? { weekday: 'short', day: 'numeric', month: 'short' } : { weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(start)
            notify(t('Moved {event} to {when}', { event: named(o), when }))
            return true
          })
          .catch((e) => (failed(t('The event was not moved'))(e), false)),
      ).then(Boolean),
    copy: (o, start, end) =>
      opened(o.id)
        .then((event) => {
          const { calendar, ...draft } = copyOf(event)
          if (!calendar) return (notify(shown(t('No calendar can have events yet: ⌘K → Manage calendars shows an account’s.'))), false)
          return make(calendar, { ...draft, allDay: false, start: start.toISOString(), end: end.toISOString() }).then(() => true)
        })
        .catch((e) => (failed(t('The event was not copied'))(e), false)),
    duplicate: (id) =>
      opened(id)
        .then((event) =>
          writableOf(calendars).length
            ? setDialog({ name: 'editor', event: null, draft: { ...copyOf(event), ...(event.repeat && { repeat: event.repeat }) } })
            : notify(shown(t('No calendar can have events yet: ⌘K → Manage calendars shows an account’s.'))),
        )
        .catch(failed(t('The event could not be opened'))),
  }

  const element =
    dialog?.name === 'quick' ? (
      <QuickEvent calendars={calendars} accounts={accounts} onMake={make} onEditor={(draft) => setDialog({ name: 'editor', event: null, draft })} onClose={close} />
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
          // A copy keeps the link to its source mail, which the editor doesn't show.
          const made = { ...draft, ...(dialog.draft?.mail && { mail: dialog.draft.mail }) }
          if (replaced) {
            await make(calendar, made)
            return void call('DELETE /api/event', { id: replaced.id, which: 'all' }).catch(failed(t('The event Gmail made was not deleted')))
          }
          if (!event) return make(calendar, made)
          if (!Object.keys(patch).length) return
          const save = (w: Which) =>
            call('PATCH /api/event', { id: event.id, which: w, ...patch })
              .then(() => notify(t('Saved {event}', { event: named({ summary: draft.summary }) })))
              .catch(failed(t('The event was not saved')))
          // Ask after the editor closes (it closes on save).
          if (event.repeats) setTimeout(() => which(event, 'repeat' in patch ? 'repeat' : 'change', save))
          else await call('PATCH /api/event', { id: event.id, which: 'all', ...patch }).then(() => notify(t('Saved {event}', { event: named({ summary: draft.summary }) })))
        }}
      />
    ) : dialog?.name === 'which' ? (
      <Which title={dialog.title} question={dialog.question} offered={dialog.offered} onPick={dialog.onPick} onClose={() => (dialog.onCancel(), close())} />
    ) : dialog?.name === 'confirm' ? (
      <Confirm title={dialog.title} detail={dialog.detail} confirm={dialog.confirm} cancel={t('Cancel')} danger onConfirm={dialog.onConfirm} onClose={close} />
    ) : null

  return { actions, element, open: dialog !== null, pending, settle }
}
