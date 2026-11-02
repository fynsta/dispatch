import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { call, displayName, type Invite, type Span } from '../api'
import { DatePicker } from '../components/DatePicker'
import { TimePicker } from '../components/TimePicker'
import { t } from '../i18n'
import { describe } from '../times'
import { hereZone, instantIn, wallOf } from './calendar'
import { useGuestClocks } from './GuestClocks'

/**
 * Proposing another time for an invitation, on its card: the day and the times picked as the event editor picks them, at
 * the first free time to begin with, and the other free times to take; the organizer's time then, after it, where they are
 * in another zone; a note to the organizer; Cancel and Propose. ↵ in
 * the note proposes, Esc closes.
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

  useEffect(() => {
    let current = true
    call('GET /api/free-times', { start: invite.start, end: invite.end!, uid: invite.uid })
      .then((times) => {
        if (!current) return
        setFree(times)
        if (times[0]) setTime(times[0])
      })
      .catch(() => {})
    row.current?.querySelector<HTMLElement>('.date-picker-value')?.focus()
    return () => {
      current = false
    }
  }, [invite.uid, invite.start, invite.end])

  // Moving the start moves the end with it, as in the editor; the end is the same day's.
  function setStart(date: string, at: string) {
    const from = instantIn(date, at)
    setTime({ start: from.toISOString(), end: new Date(from.getTime() + Date.parse(time.end) - Date.parse(time.start)).toISOString() })
  }
  function setEnd(at: string) {
    const to = instantIn(start.date, at)
    if (to.getTime() > Date.parse(time.start)) setTime({ ...time, end: to.toISOString() })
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
        <TimePicker label={t('End time')} value={end.time} onChange={setEnd} />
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
