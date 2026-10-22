import { CalendarDays } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, displayName, itemOf, query, type Invite, type Occurrence, type Person, type Summary } from './api'
import { locale, phrase, t, tn } from './i18n'
import { clock } from './times'

const ANSWERS = [
  ['accepted', phrase('Yes')],
  ['tentative', phrase('Maybe')],
  ['declined', phrase('No')],
] as const
// A guest's answer, by its status, and the user's own.
const SAID: Record<string, string> = {
  accepted: phrase('{name} said yes'),
  tentative: phrase('{name} said maybe'),
  declined: phrase('{name} said no'),
  'needs-action': phrase('{name} has not answered'),
  delegated: phrase('{name} passed it on'),
}
const YOU_SAID: Record<string, string> = { accepted: phrase('You said yes'), tentative: phrase('You said maybe'), declined: phrase('You said no') }

/** What else is in the calendars at an invitation's time, but the event itself, once it is there too. */
function useClashes(invite: Invite) {
  const [clashes, setClashes] = useState<Occurrence[]>([])
  const asks = !invite.cancelled && !invite.allDay && Boolean(invite.end) && invite.method !== 'REPLY'
  useEffect(() => {
    if (!asks) return
    let current = true
    api<Occurrence[]>(`clashes?${query({ start: invite.start, end: invite.end!, uid: invite.uid })}`)
      .then((list) => current && setClashes(list))
      .catch(() => {})
    return () => {
      current = false
    }
  }, [asks, invite.start, invite.end, invite.uid])
  return asks ? clashes : []
}

/**
 * An invitation in a message: what, when and where, what it clashes with in the calendars, and Yes, Maybe and No, which
 * answer the organizer. With `onShow`, its title shows its day in the calendar.
 */
export function InviteCard({ invite, summary, isOwn, onShow }: { invite: Invite; summary: Summary; isOwn: (p: Person) => boolean; onShow?: (invite: Invite) => void }) {
  const [answer, setAnswer] = useState(invite.answer)
  const [sending, setSending] = useState<string | null>(null)
  const [error, setError] = useState('')
  const askable = invite.method === 'REQUEST' && !invite.cancelled && invite.organizer && !isOwn(invite.organizer)
  const guests = invite.attendees.filter((a) => a.address !== invite.organizer?.address)
  const clashes = useClashes(invite)

  async function rsvp(to: string) {
    setSending(to)
    setError('')
    try {
      await api('rsvp', { ...itemOf(summary), answer: to })
      setAnswer(to as Invite['answer'])
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSending(null)
    }
  }

  return (
    <div className={invite.cancelled ? 'invite cancelled' : 'invite'}>
      <CalendarDays size={18} className="invite-icon" />
      <div className="invite-what">
        <div>
          {onShow ? (
            <button className="invite-title" title={t('Show in the calendar')} onClick={() => onShow(invite)}>
              <strong>{invite.summary || t('Untitled event')}</strong>
            </button>
          ) : (
            <strong>{invite.summary || t('Untitled event')}</strong>
          )}
          {invite.cancelled && <span className="tag">{t('Cancelled')}</span>}
        </div>
        <div>
          {when(invite)}
          {invite.repeats && <span className="muted"> · {t('repeats')}</span>}
        </div>
        {invite.location && <div className="muted">{invite.location}</div>}
        {clashes.length > 0 && (
          <div className="invite-clash small">
            {t('Clashes with {events}', {
              events: clashes.map((c) => t('{summary} ({start} – {end})', { summary: c.summary || t('an event'), start: clock(new Date(c.start)), end: clock(new Date(c.end)) })).join(', '),
            })}
          </div>
        )}
        {invite.method === 'REPLY' ? (
          invite.attendees.map((a) => (
            <div key={a.address} className="muted small">
              {SAID[a.status] ? t(SAID[a.status], { name: displayName(a) }) : `${displayName(a)} ${a.status}`}
            </div>
          ))
        ) : (
          <div className="muted small">
            {[
              invite.organizer && (isOwn(invite.organizer) ? t('From you') : t('From {name}', { name: displayName(invite.organizer) })),
              guests.length > 0 && tn(guests.length, '{n} guest', '{n} guests'),
              answer && YOU_SAID[answer] && t(YOU_SAID[answer]),
            ]
              .filter(Boolean)
              .join(' · ')}
          </div>
        )}
        {error && <div className="error">{error}</div>}
      </div>
      {askable && (
        <div className="invite-answers" role="group" aria-label={t('Going?')}>
          {ANSWERS.map(([value, label]) => (
            <button key={value} className="ghost" aria-pressed={answer === value} disabled={sending !== null} onClick={() => rsvp(value)}>
              {sending === value ? <span className="spinner" /> : t(label)}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

const day = (date: Date) => date.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
/** A YYYY-MM-DD as that day here. */
const local = (iso: string) => new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)))

/** When an event is: "Thu, 22 Oct 2026 · 10:00 – 11:00", or a day or days, all day. */
export function when({ start, end, allDay }: Pick<Invite, 'start' | 'end' | 'allDay'>) {
  if (allDay) {
    const first = local(start)
    // An all-day event ends at the start of the day after its last.
    const last = end ? local(end) : first
    if (end) last.setDate(last.getDate() - 1)
    return last > first ? t('{first} – {last}, all day', { first: day(first), last: day(last) }) : t('{day}, all day', { day: day(first) })
  }
  const from = new Date(start)
  if (!end) return `${day(from)} · ${clock(from)}`
  const to = new Date(end)
  return from.toDateString() === to.toDateString() ? `${day(from)} · ${clock(from)} – ${clock(to)}` : `${day(from)}, ${clock(from)} – ${day(to)}, ${clock(to)}`
}
