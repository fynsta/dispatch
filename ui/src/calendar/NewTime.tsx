import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { displayName } from '../api'
import { useCalled } from '../useCalled'
import { DatePicker } from '../components/DatePicker'
import { TimePicker } from '../components/TimePicker'
import { t } from '../i18n'
import { describe } from '../times'
import { addDays, instantIn, wallOf } from './calendar'
import { useGuestClocks } from './GuestClocks'
import { dayKey, hereZone } from '../../../server/text/dates.ts'
import type { Invite, Span } from '../../../server/api/calendar.js'

/**
 * Form on an invitation card to propose another time: day and time pickers like the editor's, starting at the first free
 * time with the other free times offered; the organizer's local time when they are in another zone; a note to the
 * organizer; Cancel and Propose. ↵ in the note proposes, Esc closes.
 */
export function NewTime({ invite, onPropose, onClose }: { invite: Invite; onPropose: (time: Span, comment: string) => Promise<unknown>; onClose: () => void }) {
  const [time, setTime] = useState<Span>({ start: invite.start, end: invite.end! })
  const [free, setFree] = useState<Span[]>([])
  const [comment, setComment] = useState('')
  const [sending, setSending] = useState(false)
  const row = useRef<HTMLDivElement>(null)
  const start = wallOf(new Date(time.start))
  const end = wallOf(new Date(time.end))
  const organizer = invite.organizer?.address ? { ...invite.organizer, address: invite.organizer.address } : null
  const { clock, away } = useGuestClocks(organizer ? [organizer] : [], new Date(time.start), hereZone())

  useCalled('GET /api/free-times', [{ start: invite.start, end: invite.end!, uid: invite.uid }], [invite.uid, invite.start, invite.end], (times) => {
    setFree(times)
    if (times[0]) setTime(times[0])
  })
  useEffect(() => row.current?.querySelector<HTMLElement>('.date-picker-value')?.focus(), [invite.uid])

  // Moving the start keeps the length, as in the editor.
  function setStart(date: string, at: string) {
    const from = instantIn(date, at)
    setTime({ start: from.toISOString(), end: new Date(from.getTime() + Date.parse(time.end) - Date.parse(time.start)).toISOString() })
  }
  // An end at or before the start is the next day's, as a meeting from 22:00 to 1:00 ends.
  function setEnd(at: string, date = start.date) {
    const to = instantIn(date, at)
    setTime({ ...time, end: (to.getTime() > Date.parse(time.start) ? to : instantIn(dayKey(addDays(to, 1)), at)).toISOString() })
  }

  async function propose() {
    if (sending) return
    setSending(true)
    try {
      await onPropose(time, comment)
    } finally {
      setSending(false)
    }
  }

  function key(e: KeyboardEvent) {
    if (e.key === 'Escape') onClose()
    else if (e.key === 'Enter' && (e.target as HTMLElement).classList.contains('new-time-note')) propose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div className="new-time" ref={row} onKeyDown={key}>
      <div className="event-when-line">
        <DatePicker label={t('Start date')} value={start.date} onChange={(day) => setStart(day, start.time)} />
        <TimePicker label={t('Start time')} value={start.time} onChange={(at) => setStart(start.date, at)} />
        <span className="event-when-to">–</span>
        {end.date !== start.date && <DatePicker label={t('End date')} value={end.date} min={start.date} onChange={(day) => setEnd(end.time, day)} />}
        <TimePicker label={t('End time')} value={end.time} onChange={(at) => setEnd(at)} />
        {organizer && away(organizer.address) && (
          <span className="new-time-theirs">
            {displayName(organizer)} {clock(organizer.address)}
          </span>
        )}
      </div>
      {free.length > 0 && (
        <div className="new-time-free" role="group" aria-label={t('Suggestions')}>
          <span>{t('Suggestions')}</span>
          {free.map((f) => (
            <button key={f.start} type="button" className="ghost small" aria-pressed={f.start === time.start && f.end === time.end} onClick={() => setTime(f)}>
              {describe(new Date(f.start))}
            </button>
          ))}
        </div>
      )}
      <input
        className="new-time-note"
        aria-label={t('Note')}
        placeholder={invite.organizer ? t('A note for {name}', { name: displayName(invite.organizer) }) : t('A note')}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
      />
      <div className="new-time-foot">
        <button type="button" className="ghost" onClick={onClose}>
          {t('Cancel')}
        </button>
        <button type="button" className="primary" disabled={sending} onClick={propose}>
          {sending ? <span className="spinner" /> : t('Propose')}
        </button>
      </div>
    </div>
  )
}
