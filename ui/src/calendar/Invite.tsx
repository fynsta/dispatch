import { CalendarCheck2, CalendarClock, CalendarDays, CalendarX2, Check, Trash2, X } from 'lucide-react'
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { Avatar } from '../components/Avatar'
import { dayOf } from '../../../server/text/dates.ts'
import { call, itemOf } from '../api'
import { displayName } from '../../../server/text/addresses.ts'
import { useCalled } from '../useCalled'
import { locale, t, tn } from '../i18n'
import { Note, type Tone } from '../components/Note'
import { shown } from '../keys'
import { clock, describe } from '../times'
import { NewTime } from './NewTime'
import { ANSWERS } from './answers'
import { dayAndHours, when } from './meetingTimes'
import { Changed, ChangedMail } from '../mail/Booked'
import type { Invite, Occurrence, Rsvp, Span } from '../../../server/api/calendar.js'
import type { Message, Person, Summary } from '../../../server/api/mail.js'
import { phrase } from '../../../server/text/i18n.ts'

// Notice text per answer status.
const SAID: Record<string, string> = {
  accepted: phrase('{name} said yes'),
  tentative: phrase('{name} said maybe'),
  declined: phrase('{name} said no'),
  'needs-action': phrase('{name} has not answered'),
  delegated: phrase('{name} passed it on'),
}
const YOU_SAID: Record<string, string> = { accepted: phrase('You said yes'), tentative: phrase('You said maybe'), declined: phrase('You said no') }
// Card label and tone per guest answer.
const ANSWERED: Record<string, [string, Tone]> = {
  accepted: [phrase('Accepted'), 'accent'],
  tentative: [phrase('Maybe'), 'muted'],
  declined: [phrase('Declined'), 'danger'],
  'needs-action': [phrase('Not answered'), 'muted'],
  delegated: [phrase('Passed on'), 'muted'],
}

/** Other calendar occurrences at an invitation's time, excluding the invited event itself once it is in the calendar. */
function useClashes(invite: Invite) {
  const [clashes, setClashes] = useState<Occurrence[]>([])
  const asks = !invite.cancelled && !invite.allDay && Boolean(invite.end) && !['REPLY', 'DECLINECOUNTER'].includes(invite.method) && !invite.outcome
  useCalled('GET /api/clashes', asks ? [{ start: invite.start, end: invite.end!, uid: invite.uid }] : null, [asks, invite.start, invite.end, invite.uid], setClashes)
  return asks ? clashes : []
}

/** State that starts as `value`, is set optimistically, and is replaced again whenever `value` changes (the server's word). */
function useFollowing<T>(value: T) {
  const [state, setState] = useState(value)
  const [followed, setFollowed] = useState(value)
  if (JSON.stringify(followed) !== JSON.stringify(value)) {
    setFollowed(value)
    setState(value)
  }
  return [state, setState] as const
}

type Meeting = { invite: Invite | null; calendars: boolean; removed: boolean }

/**
 * Looks up the meeting a message invites to or announces as cancelled, via Exchange or the account's calendar, again
 * whenever calendars change (`version`). Returns `calendars` (whether the account's calendars are shown) and `removed`
 * (the event was in the calendar and no longer is); the meeting keeps its last found value.
 */
function useMeeting(message: Message, accountId: string, version: number) {
  const [found, setFound] = useState<Meeting>({ invite: null, calendars: false, removed: false })
  const ask = message.meeting
  const asked = JSON.stringify(ask ?? null)
  // `asked` is a stable key for `ask`, which is a new object on every message render.
  useCalled('GET /api/meeting', ask ? [{ account: accountId, ...ask }] : null, [asked, accountId, version], ({ invite, calendars }) =>
    setFound((was) => {
      const removed = was.removed || (Boolean(was.invite?.event) && !invite?.event)
      return { invite: invite ?? (was.invite?.cancelled ? was.invite : null), calendars, removed }
    }),
  )
  return found
}

/**
 * Shows a message's invitation, or the meeting it invites to or announces as cancelled (Outlook sends these to its own
 * accounts without an invitation attachment; Exchange reports them). `onRemove` removes a cancelled meeting still in the
 * calendar. `onFound` reports an invitation found this way (the message doesn't carry it); `onAnswered` and `onOpenMail`
 * are InviteCard's.
 */
export function MessageInvite({
  message,
  summary,
  isOwn,
  onShow,
  onFound,
  onRemove,
  onAnswered,
  onOpenMail,
  version = 0,
}: {
  message: Message
  summary: Summary
  isOwn: (p: Person) => boolean
  onShow?: (invite: Invite) => void
  onFound?: (invite: Invite) => void
  onRemove?: (invite: Invite) => void
  onAnswered?: () => void
  onOpenMail?: (messageId: string) => void
  version?: number
}) {
  const { invite: found, calendars, removed } = useMeeting(message, summary.accountId, version)
  const invite = message.invite ? { ...message.invite, ...(found?.event && { event: found.event }) } : found
  const heard = !message.invite && found && !found.cancelled ? `${found.uid} ${found.start}` : null
  useEffect(() => {
    if (heard && found) onFound?.(found)
    // `heard` is a stable key for the found meeting, which is a new object on every lookup.
  }, [heard])
  if (!invite) return null
  const gone = removed ? 'removed' : invite.cancelled && !invite.event && calendars && message.meeting ? 'absent' : undefined
  return <InviteCard invite={invite} summary={summary} isOwn={isOwn} onShow={onShow} onRemove={onRemove} onAnswered={onAnswered} onOpenMail={onOpenMail} gone={gone} />
}

/**
 * An invitation card: title, time and place, clashes with the calendars, and Yes/Maybe/No buttons that answer the
 * organizer. With `onShow`, the title shows the day in the calendar. If cancelled and still in the calendar (`event`),
 * `onRemove` removes it; `gone` says it was `removed` or is `absent`. `onAnswered` reports an answer given;
 * `onOpenMail` opens the other mail that moved the meeting.
 */
export function InviteCard({
  invite,
  summary,
  isOwn,
  onShow,
  onRemove,
  onAnswered,
  onOpenMail,
  gone,
}: {
  invite: Invite
  summary: Summary
  isOwn: (p: Person) => boolean
  onShow?: (invite: Invite) => void
  onRemove?: (invite: Invite) => void
  onAnswered?: () => void
  onOpenMail?: (messageId: string) => void
  gone?: 'removed' | 'absent'
}) {
  const [answer, setAnswer] = useFollowing(invite.answer)
  const [proposed, setProposed] = useFollowing(invite.proposed)
  const [proposing, setProposing] = useState(false)
  const [sending, setSending] = useState<string | null>(null)
  const [error, setError] = useState('')
  const askable = invite.method === 'REQUEST' && !invite.cancelled && !invite.change?.cancelled && invite.organizer && !isOwn(invite.organizer)
  // Proposing a new time is only offered for a single timed meeting, not a repeating series or all-day event.
  const timed = !invite.allDay && Boolean(invite.end) && !invite.repeats
  // Attendees other than the organizer and the user.
  const guests = invite.attendees.filter((a) => a.address !== invite.organizer?.address && !isOwn(a))
  const clashes = useClashes(invite)

  // Optimistic: show the answer immediately and restore the previous one if sending fails.
  async function rsvp(to: Rsvp, tell: boolean) {
    const previous = answer
    setSending(to)
    setAnswer(to)
    setError('')
    try {
      await call('POST /api/rsvp', { ...itemOf(summary), answer: to, tell })
      onAnswered?.()
    } catch (e) {
      setAnswer(previous)
      setError((e as Error).message)
    } finally {
      setSending(null)
    }
  }

  async function propose(time: Span, comment: string) {
    setError('')
    try {
      const done = await call('POST /api/rsvp/propose', { ...itemOf(summary), ...time, comment })
      setAnswer(done.answer)
      setProposed(time)
      setProposing(false)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  if (invite.cancelled) return <CancelledCard invite={invite} onShow={onShow} onRemove={onRemove} gone={gone} />
  if (invite.method === 'COUNTER') return <ProposalCard invite={invite} summary={summary} clashes={clashes} onShow={onShow} />
  if (invite.method === 'DECLINECOUNTER')
    return (
      <Note className="invite" tone="muted" icon={<CalendarDays size={18} />} label={t('Time kept')} title={<Title invite={invite} onShow={onShow} />}>
        <span className="note-line">{[when(invite), invite.location].filter(Boolean).join(' · ')}</span>
      </Note>
    )
  const reply = invite.method === 'REPLY'
  const newTime = askable && proposing && <NewTime invite={invite} onPropose={propose} onClose={() => setProposing(false)} />
  const before = invite.was?.mail
  const otherMail = onOpenMail && (before || invite.change) && <ChangedMail before={before && [before]} since={invite.change && [invite.change]} onOpen={onOpenMail} />
  const [label, tone] = reply ? (ANSWERED[invite.attendees[0]?.status] ?? [phrase('Answer'), 'muted']) : [phrase('Invitation'), 'accent' as Tone]
  return (
    <Note
      className="invite"
      tone={tone}
      icon={<DayTile invite={invite} mark={reply ? invite.attendees[0]?.status : answer} />}
      label={t(label)}
      title={<Title invite={invite} onShow={onShow} />}
      actions={
        askable && (
          <div className="invite-answers" role="group" aria-label={t('Going?')}>
            {ANSWERS.map(({ answer: value, label }) => (
              <button
                key={value}
                className="ghost"
                aria-pressed={answer === value}
                disabled={sending !== null}
                title={shown(t('⌥-click to answer without telling {name}', { name: displayName(invite.organizer!) }))}
                onClick={(e) => rsvp(value, !e.altKey)}
              >
                {t(label)}
              </button>
            ))}
            {timed && (
              <button className="ghost" aria-expanded={proposing} onClick={() => setProposing(!proposing)}>
                {t('New time…')}
              </button>
            )}
          </div>
        )
      }
      below={
        (newTime || otherMail) && (
          <>
            {newTime}
            {otherMail}
          </>
        )
      }
    >
      <TimeAndPlace invite={invite} />
      <Clashes clashes={clashes} />
      {reply ? (
        <>
          {invite.attendees.map((a) => (
            <span key={a.address} className="note-line muted">
              {SAID[a.status] ? t(SAID[a.status], { name: displayName(a) }) : `${displayName(a)} ${a.status}`}
            </span>
          ))}
          {invite.guests && invite.guests.length > 1 && <Guests guests={invite.guests} answered={invite.attendees[0]?.address} />}
        </>
      ) : (
        <span className="note-line muted">
          {[
            invite.organizer && (isOwn(invite.organizer) ? t('From you') : t('From {name}', { name: displayName(invite.organizer) })),
            guests.length > 0 && tn(guests.length, '{n} other guest', '{n} other guests'),
            proposed ? t('You proposed {time}', { time: when(proposed) }) : answer && YOU_SAID[answer] && t(YOU_SAID[answer]),
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      )}
      {error && <span className="note-line error">{error}</span>}
    </Note>
  )
}

/**
 * An invitation's time and place. Where other mail moved the meeting, the earlier ones are struck through before the
 * later: those this mail set before the mail since (`change`), or those of the mail before (`was`) before this mail's.
 */
function TimeAndPlace({ invite }: { invite: Invite }) {
  const later = invite.change && !invite.change.cancelled ? invite.change : null
  const [before, after] = later ? [invite, later] : invite.was?.mail ? [invite.was, invite] : [null, invite]
  const time = (span: Pick<Invite, 'start' | 'end'>) => when({ ...span, allDay: invite.allDay })
  // Moved within its day, the day is said once.
  const [wasOn, nowOn] = [before && dayAndHours({ ...before, allDay: invite.allDay }), dayAndHours({ ...after, allDay: invite.allDay })]
  return (
    <span className="note-line">
      {wasOn && nowOn && wasOn.day === nowOn.day ? (
        <>
          {nowOn.day} · <Changed was={wasOn.hours} now={nowOn.hours} />
        </>
      ) : (
        <Changed was={before ? time(before) : undefined} now={time(after)} />
      )}
      {after.location && (
        <>
          {' · '}
          <Changed was={before?.location} now={after.location} />
        </>
      )}
      {invite.repeats && <span className="muted"> · {t('repeats')}</span>}
    </span>
  )
}

const MARKS: Record<string, ReactNode> = { accepted: <Check size={10} strokeWidth={3.5} />, declined: <X size={10} strokeWidth={3.5} />, tentative: '?' }

/** An answer as a small mark in its colour, on a tile's or a picture's corner. */
const Mark = ({ status }: { status?: string | null }) => (status && MARKS[status] ? <span className={`invite-mark answer-${status}`}>{MARKS[status]}</span> : null)

/** The event's day as a calendar page, in its calendar's colour where it is in one, with the answer's mark. */
function DayTile({ invite, mark }: { invite: Invite; mark?: string | null }) {
  const day = invite.allDay ? dayOf(invite.start.slice(0, 10)) : new Date(invite.start)
  return (
    <span className="invite-day" style={invite.color ? ({ '--calendar': invite.color } as CSSProperties) : undefined}>
      <span className="invite-day-month">{day.toLocaleDateString(locale(), { month: 'short' })}</span>
      <span className="invite-day-date">{day.getDate()}</span>
      <Mark status={mark} />
    </span>
  )
}

const COUNTS: [string, string][] = [
  ['accepted', phrase('{n} going')],
  ['tentative', phrase('{n} maybe')],
  ['declined', phrase('{n} not going')],
  ['needs-action', phrase('{n} not answered')],
]

/** The event's guests, each with their answer, the one who `answered` ringed, and how many gave each answer. */
function Guests({ guests, answered }: { guests: NonNullable<Invite['guests']>; answered?: string | null }) {
  const counts = COUNTS.map(([status, words]) => [guests.filter((g) => g.status === status).length, words] as const).filter(([n]) => n)
  return (
    <span className="note-line invite-guests">
      <span className="invite-faces">
        {guests.map((g) => (
          <span
            key={g.address}
            className={`invite-face${g.address?.toLowerCase() === answered?.toLowerCase() ? ' answered' : ''}`}
            title={`${displayName(g)}: ${t(ANSWERED[g.status]?.[0] ?? g.status)}`}
          >
            <Avatar small person={{ name: g.name || undefined, address: g.address || undefined }} />
            <Mark status={g.status} />
          </span>
        ))}
      </span>
      <span className="muted">{counts.map(([n, words]) => t(words, { n })).join(' · ')}</span>
    </span>
  )
}

/** An invitation's title; with `onShow` it is a link to the day in the calendar. */
function Title({ invite, onShow }: { invite: Invite; onShow?: (invite: Invite) => void }) {
  const title = <strong>{invite.summary || t('Untitled event')}</strong>
  return onShow ? (
    <button className="invite-title" title={t('Show in the calendar')} onClick={() => onShow(invite)}>
      {title}
    </button>
  ) : (
    title
  )
}

/** Lists calendar occurrences that clash with an invitation. */
function Clashes({ clashes }: { clashes: Occurrence[] }) {
  if (!clashes.length) return null
  return (
    <span className="note-line invite-clash">
      {t('Clashes with {events}', {
        events: clashes.map((c) => t('{summary} ({start} – {end})', { summary: c.summary || t('an event'), start: clock(new Date(c.start)), end: clock(new Date(c.end)) })).join(', '),
      })}
    </span>
  )
}

const OUTCOMES = { moved: phrase('Moved'), kept: phrase('Kept') }
const PROPOSED = phrase('New time proposed')

/**
 * A guest's counter-proposal for the user's meeting: the current time struck through, the proposed time, its clashes, and
 * who proposed it with their note. Offers Move to it (while the meeting is in the calendar) or Keep it where it is; once
 * answered, here or in the calendar, shows which.
 */
function ProposalCard({ invite, summary, clashes, onShow }: { invite: Invite; summary: Summary; clashes: Occurrence[]; onShow?: (invite: Invite) => void }) {
  const [outcome, setOutcome] = useFollowing(invite.outcome ?? null)
  const [error, setError] = useState('')
  const who = invite.proposer && displayName(invite.proposer)

  // Optimistic: show the outcome immediately and revert if it fails.
  async function answer(move: boolean) {
    setOutcome(move ? 'moved' : 'kept')
    setError('')
    try {
      await call('POST /api/proposal', { ...itemOf(summary), move })
    } catch (e) {
      setOutcome(null)
      setError((e as Error).message)
    }
  }

  return (
    <Note
      className="invite proposal"
      tone={outcome === 'kept' ? 'muted' : 'accent'}
      icon={outcome === 'moved' ? <CalendarCheck2 size={18} /> : outcome === 'kept' ? <CalendarDays size={18} /> : <CalendarClock size={18} />}
      label={t(outcome ? OUTCOMES[outcome] : PROPOSED)}
      title={<Title invite={invite} onShow={onShow} />}
      actions={
        !outcome && (
          <>
            {invite.event && (
              <button className="primary" onClick={() => answer(true)}>
                {t('Move to {time}', { time: describe(new Date(invite.start)) })}
              </button>
            )}
            <button className="ghost" onClick={() => answer(false)}>
              {t('Keep')}
            </button>
          </>
        )
      }
    >
      {outcome === 'kept' ? invite.was && <span className="note-line">{when(invite.was)}</span> : <Moved from={invite.was} to={invite} />}
      {!outcome && <Clashes clashes={clashes} />}
      {who && <span className="note-line muted">{invite.comment ? t('{name}: “{comment}”', { name: who, comment: invite.comment }) : t('From {name}', { name: who })}</span>}
      {error && <span className="note-line error">{error}</span>}
    </Note>
  )
}

/** A meeting's old time struck through, then an arrow and the new time. */
function Moved({ from, to }: { from?: Pick<Invite, 'start' | 'end'>; to: Invite }) {
  return (
    <span className="note-line invite-times">
      {from && <s>{when({ ...from, allDay: to.allDay })}</s>}{' '}
      <span className="invite-to">
        {from && <span aria-label={t('to')}>→ </span>}
        <strong>{when(to)}</strong>
      </span>
    </span>
  )
}

/** A cancelled meeting: title and time struck through, with Remove from calendar while it is there, or a note that it is absent or was removed. */
function CancelledCard({ invite, onShow, onRemove, gone }: { invite: Invite; onShow?: (invite: Invite) => void; onRemove?: (invite: Invite) => void; gone?: 'removed' | 'absent' }) {
  return (
    <Note
      className="invite cancelled"
      tone="danger"
      icon={<CalendarX2 size={18} />}
      label={t('Cancelled')}
      title={<Title invite={invite} onShow={onShow} />}
      actions={
        gone ? (
          <span className="note-gone">{gone === 'removed' ? t('Removed from your calendar') : t('Not in your calendar')}</span>
        ) : (
          invite.event &&
          onRemove && (
            <button className="ghost invite-remove" onClick={() => onRemove(invite)}>
              <Trash2 size={14} /> {t('Remove from calendar')}
            </button>
          )
        )
      }
    >
      <span className="note-line muted">{[when(invite), invite.location].filter(Boolean).join(' · ')}</span>
    </Note>
  )
}
