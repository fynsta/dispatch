import { CalendarCheck2, CalendarClock, CalendarDays, CalendarX2, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { call, displayName, itemOf, type Invite, type Message, type Occurrence, type Person, type Rsvp, type Span, type Summary } from '../api'
import { phrase, t, tn } from '../i18n'
import { Note, type Tone } from '../components/Note'
import { shown } from '../keys'
import { clock, describe } from '../times'
import { NewTime } from './NewTime'
import { when } from './meetingTimes'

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
// A guest's answer as the card's label says it, in its colour.
const ANSWERED: Record<string, [string, Tone]> = {
  accepted: [phrase('Accepted'), 'accent'],
  tentative: [phrase('Maybe'), 'muted'],
  declined: [phrase('Declined'), 'danger'],
  'needs-action': [phrase('Not answered'), 'muted'],
  delegated: [phrase('Passed on'), 'muted'],
}

/** What else is in the calendars at an invitation's time, but the event itself, once it is there too. */
function useClashes(invite: Invite) {
  const [clashes, setClashes] = useState<Occurrence[]>([])
  const asks = !invite.cancelled && !invite.allDay && Boolean(invite.end) && !['REPLY', 'DECLINECOUNTER'].includes(invite.method) && !invite.outcome
  useEffect(() => {
    if (!asks) return
    let current = true
    call('GET /api/clashes', { start: invite.start, end: invite.end!, uid: invite.uid })
      .then((list) => current && setClashes(list))
      .catch(() => {})
    return () => {
      current = false
    }
  }, [asks, invite.start, invite.end, invite.uid])
  return asks ? clashes : []
}

type Meeting = { invite: Invite | null; calendars: boolean; removed: boolean }

/**
 * The meeting a message invites to or says was called off, from Exchange or the account's calendar, asked again as the
 * calendars change (`version`): `calendars`, whether the account's are shown, and `removed` once its event was there and
 * no longer is; the meeting stays as it was last found.
 */
function useMeeting(message: Message, accountId: string, version: number) {
  const [found, setFound] = useState<Meeting>({ invite: null, calendars: false, removed: false })
  const ask = message.meeting
  const asked = JSON.stringify(ask ?? null)
  useEffect(() => {
    if (!ask) return
    let current = true
    call('GET /api/meeting', { account: accountId, ...ask })
      .then(({ invite, calendars }) => {
        if (!current) return
        setFound((was) => {
          const removed = was.removed || (Boolean(was.invite?.event) && !invite?.event)
          return { invite: invite ?? (was.invite?.cancelled ? was.invite : null), calendars, removed }
        })
      })
      .catch(() => {})
    return () => {
      current = false
    }
    // `asked` stands for `ask`, which is a new object each time the message is.
  }, [asked, accountId, version])
  return found
}

/**
 * A message's invitation, or the meeting it invites to or says was called off, which Outlook mails its own accounts
 * without an invitation and Exchange tells of; called off and still in the calendar, `onRemove` removes it from there.
 * `onFound` hears of an invitation so found, which the message doesn't carry; `onAnswered`, of its answer given.
 */
export function MessageInvite({
  message,
  summary,
  isOwn,
  onShow,
  onFound,
  onRemove,
  onAnswered,
  version = 0,
}: {
  message: Message
  summary: Summary
  isOwn: (p: Person) => boolean
  onShow?: (invite: Invite) => void
  onFound?: (invite: Invite) => void
  onRemove?: (invite: Invite) => void
  onAnswered?: () => void
  version?: number
}) {
  const { invite: found, calendars, removed } = useMeeting(message, summary.accountId, version)
  const invite = message.invite ? { ...message.invite, ...(found?.event && { event: found.event }) } : found
  const heard = !message.invite && found && !found.cancelled ? `${found.uid} ${found.start}` : null
  useEffect(() => {
    if (heard && found) onFound?.(found)
    // `heard` stands for the meeting found, which is a new object each time it is asked again.
  }, [heard])
  if (!invite) return null
  const gone = removed ? 'removed' : invite.cancelled && !invite.event && calendars && message.meeting ? 'absent' : undefined
  return <InviteCard invite={invite} summary={summary} isOwn={isOwn} onShow={onShow} onRemove={onRemove} onAnswered={onAnswered} gone={gone} />
}

/**
 * An invitation in a message: what, when and where, what it clashes with in the calendars, and Yes, Maybe and No, which
 * answer the organizer. With `onShow`, its title shows its day in the calendar; called off and still in the calendar
 * (`event`), `onRemove` removes it from there; `gone` says it was `removed` from there, or is `absent`, not there.
 * `onAnswered` hears of Yes, Maybe or No given.
 */
export function InviteCard({
  invite,
  summary,
  isOwn,
  onShow,
  onRemove,
  onAnswered,
  gone,
}: {
  invite: Invite
  summary: Summary
  isOwn: (p: Person) => boolean
  onShow?: (invite: Invite) => void
  onRemove?: (invite: Invite) => void
  onAnswered?: () => void
  gone?: 'removed' | 'absent'
}) {
  const [answer, setAnswer] = useState(invite.answer)
  const [proposed, setProposed] = useState(invite.proposed)
  const [proposing, setProposing] = useState(false)
  const [sending, setSending] = useState<string | null>(null)
  const [error, setError] = useState('')
  const askable = invite.method === 'REQUEST' && !invite.cancelled && invite.organizer && !isOwn(invite.organizer)
  // Another time is proposed for a meeting once, not for a repeating one's series nor a day.
  const timed = !invite.allDay && Boolean(invite.end) && !invite.repeats
  // Those invited besides its organizer and the user.
  const guests = invite.attendees.filter((a) => a.address !== invite.organizer?.address && !isOwn(a))
  const clashes = useClashes(invite)

  // The answer shows at once, as one change to the card, and the one before comes back if it couldn't be given.
  async function rsvp(to: Rsvp, tell: boolean) {
    const was = answer
    setSending(to)
    setAnswer(to)
    setError('')
    try {
      await call('POST /api/rsvp', { ...itemOf(summary), answer: to, tell })
      onAnswered?.()
    } catch (e) {
      setAnswer(was)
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
  const [label, tone] = reply ? (ANSWERED[invite.attendees[0]?.status] ?? [phrase('Answer'), 'muted']) : [phrase('Invitation'), 'accent' as Tone]
  return (
    <Note
      className="invite"
      tone={tone}
      icon={reply ? <CalendarCheck2 size={18} /> : <CalendarDays size={18} />}
      label={t(label)}
      title={<Title invite={invite} onShow={onShow} />}
      actions={
        askable && (
          <div className="invite-answers" role="group" aria-label={t('Going?')}>
            {ANSWERS.map(([value, label]) => (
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
      below={askable && proposing && <NewTime invite={invite} onPropose={propose} onClose={() => setProposing(false)} />}
    >
      <span className="note-line">
        {[when(invite), invite.location].filter(Boolean).join(' · ')}
        {invite.repeats && <span className="muted"> · {t('repeats')}</span>}
      </span>
      <Clashes clashes={clashes} />
      {reply ? (
        invite.attendees.map((a) => (
          <span key={a.address} className="note-line muted">
            {SAID[a.status] ? t(SAID[a.status], { name: displayName(a) }) : `${displayName(a)} ${a.status}`}
          </span>
        ))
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

/** An invitation's title, which with `onShow` shows its day in the calendar. */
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

/** What else is in the calendars at an invitation's time, when anything is. */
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
 * A guest's proposal of another time for a meeting of the user's: the time it is at struck through and the time proposed,
 * what that clashes with, and who proposed it with what they said; Move to it, while the meeting is in the calendar, or
 * Keep it where it is. Once answered, here or in the calendar, it says which.
 */
function ProposalCard({ invite, summary, clashes, onShow }: { invite: Invite; summary: Summary; clashes: Occurrence[]; onShow?: (invite: Invite) => void }) {
  const [outcome, setOutcome] = useState(invite.outcome ?? null)
  const [error, setError] = useState('')
  const who = invite.proposer && displayName(invite.proposer)

  // What was done shows at once, as one change to the card, and is taken back if it couldn't be done.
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

/** A meeting's time struck through, then the one it moves to, which stays with its arrow. */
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

/**
 * A meeting called off: what it was and when, struck through, and at the right what can still be done, Remove from
 * calendar while it is there, or that it is not there or was removed.
 */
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
