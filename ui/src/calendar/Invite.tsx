import { CalendarCheck2, CalendarClock, CalendarDays, CalendarX2, Check, Trash2, Video, X } from 'lucide-react'
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { Avatar } from '../components/Avatar'
import { dayOf } from '../../../server/text/dates.ts'
import { call, itemOf } from '../api'
import { displayName } from '../../../server/text/addresses.ts'
import { useCalled } from '../useCalled'
import { listed, locale, number, t, tn, tx } from '../i18n'
import { Note, type Tone } from '../components/Note'
import { clock, dayText, dayWithin, describe, spanText, spanWithinDay, startDate } from '../times'
import { NewTime } from './NewTime'
import { GoingButtons } from './GoingButtons'
import { JoinMeeting } from './JoinMeeting'
import { whenAndWhere } from './calendar'
import { repeatText } from './repeat'
import { ANSWER_TONES, answerOf, GUEST_ANSWERS } from './answers'
import { ToldBy } from '../components/ToldBy'
import { AddToCalendar } from './AddToCalendar'
import { placeOf } from '../../../server/calendar/meetings.ts'
import type { EventDraft, Invite, Occurrence, Rsvp, Span } from '../../../server/api/calendar.ts'
import type { Message, Summary } from '../../../server/api/mail.ts'
import type { Person } from '../../../server/api/person.ts'
import { phrase } from '../../../server/text/i18n.ts'
import { answerCounts, saidBy } from '../../../server/calendar/answerWords.ts'
import { askable } from '../../../server/calendar/invited.ts'

function useClashes(invite: Invite, over: boolean) {
  const [clashes, setClashes] = useState<Occurrence[]>([])
  const asks = !over && !invite.cancelled &&!invite.allDay && Boolean(invite.end) && !['REPLY', 'DECLINECOUNTER'].includes(invite.method) && !invite.outcome
  useCalled('GET /api/clashes', asks ? [{ start: invite.start, end: invite.end!, uid: invite.uid }] : null, [asks, invite.start, invite.end, invite.uid], setClashes)
  return asks ? clashes : []
}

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

const draftOf = ({ summary, location, description, start, end, allDay, repeat }: Invite): Partial<EventDraft> => ({ summary, location, description, start, allDay, repeat, ...(end && { end }) })

function useMeeting(message: Message, accountId: string, version: number) {
  const [found, setFound] = useState<Meeting>({ invite: null, calendars: false, removed: false })
  const ask = message.meeting
  const asked = JSON.stringify(ask ?? null)
  useCalled('GET /api/meeting', ask ? [{ account: accountId, ...ask }] : null, [asked, accountId, version], ({ invite, calendars }) =>
    setFound((was) => {
      const removed = was.removed || (Boolean(was.invite?.event) && !invite?.event)
      return { invite: invite ?? (was.invite?.cancelled ? was.invite : null), calendars, removed }
    }),
  )
  return found
}

export function MessageInvite({
  message,
  summary,
  isOwn,
  onShow,
  onFound,
  onRemove,
  onAnswered,
  onOpenMail,
  onAddEvents,
  onImportEvents,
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
  onAddEvents?: (drafts: Partial<EventDraft>[]) => void
  onImportEvents?: (files: string[]) => void
  version?: number
}) {
  const { invite: found, calendars, removed } = useMeeting(message, summary.accountId, version)
  const invite = message.invite ? { ...message.invite, ...(found?.event && { event: found.event }) } : found
  const heard = !message.invite && found && !found.cancelled ? `${found.uid} ${found.start}` : null
  useEffect(() => {
    if (heard && found) onFound?.(found)
  }, [heard])
  if (!invite) return null
  const gone = removed ? 'removed' : invite.cancelled && !invite.event && calendars && message.meeting ? 'absent' : undefined
  const { several } = invite
  const addOne = onAddEvents && invite.method === 'PUBLISH' && !invite.event ? () => onAddEvents([draftOf(invite)]) : undefined
  const add = several ? onImportEvents && (() => onImportEvents(several.files)) : addOne
  return <InviteCard invite={invite} summary={summary} isOwn={isOwn} onShow={onShow} onRemove={onRemove} onAnswered={onAnswered} onOpenMail={onOpenMail} onAdd={add} gmailAdds={message.gmailAdds} gone={gone} />
}

export function InviteCard({
  invite,
  summary,
  isOwn,
  onShow,
  onRemove,
  onAnswered,
  onOpenMail,
  onAdd,
  gmailAdds,
  gone,
}: {
  invite: Invite
  summary: Summary
  isOwn: (p: Person) => boolean
  onShow?: (invite: Invite) => void
  onRemove?: (invite: Invite) => void
  onAnswered?: () => void
  onOpenMail?: (messageId: string) => void
  onAdd?: () => void
  gmailAdds?: string
  gone?: 'removed' | 'absent'
}) {
  const [answer, setAnswer] = useFollowing(invite.answer)
  const [proposed, setProposed] = useFollowing(invite.proposed)
  const [proposing, setProposing] = useState(false)
  const [changing, setChanging] = useState(false)
  const [sending, setSending] = useState<string | null>(null)
  const [error, setError] = useState('')
  const versions = versionsOf(invite)
  const over = isOver(versions.after)
  const answerable = askable(invite) && !over && !invite.change?.cancelled && !isOwn(invite.organizer)
  const timed = !invite.allDay && Boolean(invite.end) && !invite.repeat
  const guests = invite.attendees.filter((a) => a.address !== invite.organizer?.address && !isOwn(a))
  const clashes = useClashes(invite, over)

  async function rsvp(to: Rsvp, tell: boolean) {
    const previous = answer
    setSending(to)
    setAnswer(to)
    setError('')
    try {
      await call('POST /api/rsvp', { ...itemOf(summary), answer: to, tell })
      setChanging(false)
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
      setChanging(false)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  if (invite.cancelled) return <CancelledCard invite={invite} onShow={onShow} onRemove={onRemove} gone={gone} />
  if (invite.method === 'COUNTER') return <ProposalCard invite={invite} summary={summary} clashes={clashes} onShow={onShow} />
  if (invite.method === 'DECLINECOUNTER')
    return (
      <Note className="invite" tone="muted" icon={<CalendarDays size={18} />} label={t('Time kept')} title={<Title invite={invite} onShow={onShow} />}>
        <span className="note-line">{whenAndWhere(invite)}</span>
      </Note>
    )
  const reply = invite.method === 'REPLY'
  const newTime = answerable && proposing && <NewTime invite={invite} onPropose={propose} onClose={() => setProposing(false)} />
  const answering = answerable && (!answer || changing || proposing)
  const status = invite.attendees[0]?.status
  const [label, tone]: [string, Tone] = reply
    ? [GUEST_ANSWERS[status] ?? phrase('Answer'), ANSWER_TONES[status] ?? 'muted']
    : [over && versions.after.repeat ? phrase('Series ended') : invite.method === 'PUBLISH' ? phrase('Event') : phrase('Invitation'), over ? 'muted' : 'accent']
  return (
    <Note
      className="invite"
      tone={tone}
      icon={<DayTile invite={invite} mark={reply ? invite.attendees[0]?.status : answer} />}
      label={t(label)}
      title={<Title invite={invite} onShow={onShow} />}
      actions={
        answering ? (
          <div className="invite-respond">
            <GoingButtons answer={answer} organizer={invite.organizer} disabled={sending !== null} onAnswer={rsvp} />
            {timed && (
              <button className="link" aria-expanded={proposing} onClick={() => setProposing(!proposing)}>
                {t('Propose a new time…')}
              </button>
            )}
          </div>
        ) : onAdd && !over ? (
          <AddToCalendar gmailAdds={gmailAdds} label={invite.several && t('Add {n} events to calendar…', { n: number(invite.several.events) })} onAdd={onAdd} />
        ) : (
          !reply && !over && <Answered invite={invite} answer={answerable ? answer : null} onChange={() => setChanging(true)} />
        )
      }
      below={newTime}
    >
      <TimeAndPlace invite={invite} versions={versions} />
      {onOpenMail && <WasLine invite={invite} versions={versions} onOpen={onOpenMail} />}
      <Clashes clashes={clashes} />
      {reply ? (
        <>
          {invite.attendees.map((a) => (
            <span key={a.address} className="note-line muted">
              {saidBy(a, { t })}
            </span>
          ))}
          {invite.guests && invite.guests.length > 1 && <Guests guests={invite.guests} answered={invite.attendees[0]?.address} />}
        </>
      ) : (
        <span className="note-line muted">
          {[
            invite.organizer && (isOwn(invite.organizer) ? t('From you') : t('From {name}', { name: displayName(invite.organizer) })),
            invite.several && tn(invite.several.events - 1, 'and {n} more event', 'and {n} more events'),
            guests.length > 0 && tn(guests.length, '{n} other guest', '{n} other guests'),
            proposed ? t('You proposed {time}', { time: spanText(proposed, { inSentence: true }) }) : !answerable && answerOf(answer) && t(answerOf(answer)!.said),
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      )}
      {error && <span className="note-line error">{error}</span>}
    </Note>
  )
}

function versionsOf(invite: Invite) {
  const later = invite.change && !invite.change.cancelled ? invite.change : null
  const [was, now] = later ? [invite, later] : invite.was?.mail ? [invite.was, invite] : [null, invite]
  const after = {
    ...now,
    repeat: now.repeat === undefined ? invite.repeat : now.repeat,
    lastEnds: now.lastEnds === undefined ? invite.lastEnds : now.lastEnds,
    allDay: invite.allDay,
  }
  const before = was && { ...was, allDay: invite.allDay }
  const day = dayWithin(after)
  const sameDay = Boolean(before && day && dayWithin(before)?.getTime() === day.getTime())
  const timeMoved = Boolean(before && spanText(before) !== spanText(after))
  const placeMoved = before?.location !== undefined && before.location !== after.location
  const repeatMoved = before?.repeat !== undefined && before.repeat !== after.repeat
  return { before, after, day: sameDay ? day : null, timeMoved, placeMoved, repeatMoved }
}

type Versions = ReturnType<typeof versionsOf>

function isOver({ lastEnds, allDay }: Versions['after']) {
  if (!lastEnds) return false
  return (allDay ? dayOf(lastEnds.slice(0, 10)).getTime() : Date.parse(lastEnds)) < Date.now()
}

const ruleText = ({ repeat, start }: { repeat?: string | null; start: string }) => (repeat ? repeatText(repeat, { start: new Date(start) }) : t('Doesn’t repeat'))

function TimeAndPlace({ invite, versions }: { invite: Invite; versions: Versions }) {
  const { after, day, timeMoved, placeMoved, repeatMoved } = versions
  const { place, online } = placeOf(after.location, invite.meeting)
  const marked = (text: string, moved: boolean) => (moved ? <span key="now" className="booked-now">{text}</span> : text)
  const time = (text: string) => (
    <span key="time" className="invite-time">
      {marked(text, timeMoved)}
    </span>
  )
  return (
    <span className="note-line invite-when">
      {day ? tx('{day}, {time}', { day: dayText(day), time: time(spanWithinDay(after)) }) : time(spanText(after))}
      {place && <> · {marked(place, placeMoved)}</>}
      {online && (
        <>
          {' · '}
          <Video size={13} className="invite-online" aria-hidden />
          {online}
        </>
      )}
      {(after.repeat || repeatMoved) && <span className="muted"> · {marked(ruleText(after), repeatMoved)}</span>}
    </span>
  )
}

function WasLine({ invite, versions, onOpen }: { invite: Invite; versions: Versions; onOpen: (messageId: string) => void }) {
  const { before, day, timeMoved, placeMoved, repeatMoved } = versions
  const was = [timeMoved && before && (day ? spanWithinDay(before) : spanText(before)), placeMoved && before?.location, repeatMoved && before && ruleText(before)]
    .filter(Boolean)
    .join(' · ')
  const lead = (fallback: string) => (was ? tx('Was {before}', { before: <s key="was" className="booked-was">{was}</s> }) : t(fallback))
  if (invite.change) return <ToldBy lead={invite.change.cancelled ? t('Canceled since') : lead('Changed since')} mail={invite.change.mail} onOpen={onOpen} />
  if (invite.was?.mail) return <ToldBy lead={lead('Changed from')} mail={invite.was.mail} earlier onOpen={onOpen} />
  return null
}

function Answered({ invite, answer, onChange }: { invite: Invite; answer: Rsvp | null; onChange: () => void }) {
  const join = invite.meeting && answer !== 'declined' && !invite.change?.cancelled
  const given = answerOf(answer)
  if (!join && !given) return null
  return (
    <div className="invite-respond">
      {join && <JoinMeeting url={invite.meeting!} />}
      {given && (
        <span className="invite-answered">
          {t(given.said)}
          {' · '}
          <button className="link" onClick={onChange}>
            {t('Change')}
          </button>
        </span>
      )}
    </div>
  )
}

const MARKS: Record<string, ReactNode> = { accepted: <Check size={10} strokeWidth={3.5} />, declined: <X size={10} strokeWidth={3.5} />, tentative: '?' }

const Mark = ({ status }: { status?: string | null }) => (status && MARKS[status] ? <span className={`invite-mark answer-${status}`}>{MARKS[status]}</span> : null)

function DayTile({ invite, mark }: { invite: Invite; mark?: string | null }) {
  const day = startDate(invite)
  return (
    <span className="invite-day" style={invite.color ? ({ '--calendar': invite.color } as CSSProperties) : undefined}>
      <span className="invite-day-month">{day.toLocaleDateString(locale(), { month: 'short' })}</span>
      <span className="invite-day-date">{day.getDate()}</span>
      <Mark status={mark} />
    </span>
  )
}

function Guests({ guests, answered }: { guests: NonNullable<Invite['guests']>; answered?: string | null }) {
  return (
    <span className="note-line invite-guests">
      <span className="invite-faces">
        {guests.map((g) => (
          <span
            key={g.address}
            className={`invite-face${g.address?.toLowerCase() === answered?.toLowerCase() ? ' answered' : ''}`}
            title={`${displayName(g)}: ${t(GUEST_ANSWERS[g.status] ?? g.status)}`}
          >
            <Avatar small person={{ name: g.name || undefined, address: g.address || undefined }} />
            <Mark status={g.status} />
          </span>
        ))}
      </span>
      <span className="muted">{answerCounts(guests, { t })}</span>
    </span>
  )
}

function Title({ invite, onShow }: { invite: Invite; onShow?: (invite: Invite) => void }) {
  const title = <strong>{invite.summary || t('Untitled event')}</strong>
  return onShow ? (
    <button className="invite-title" title={t('Show in calendar')} onClick={() => onShow(invite)}>
      {title}
    </button>
  ) : (
    title
  )
}

function Clashes({ clashes }: { clashes: Occurrence[] }) {
  if (!clashes.length) return null
  return (
    <span className="note-line invite-clash">
      {t('Clashes with {events}', {
        events: listed(clashes.map((c) => t('{summary} ({start} – {end})', { summary: c.summary || t('an event'), start: clock(new Date(c.start)), end: clock(new Date(c.end)) }))),
      })}
    </span>
  )
}

const OUTCOMES = { moved: phrase('Moved'), kept: phrase('Kept') }
const PROPOSED = phrase('New time proposed')

function ProposalCard({ invite, summary, clashes, onShow }: { invite: Invite; summary: Summary; clashes: Occurrence[]; onShow?: (invite: Invite) => void }) {
  const [outcome, setOutcome] = useFollowing(invite.outcome ?? null)
  const [error, setError] = useState('')
  const who = invite.proposer && displayName(invite.proposer)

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
                {t('Move to {time}', { time: describe(new Date(invite.start), new Date(), { inSentence: true }) })}
              </button>
            )}
            <button className="ghost" onClick={() => answer(false)}>
              {t('Keep')}
            </button>
          </>
        )
      }
    >
      {outcome === 'kept' ? invite.was && <span className="note-line">{spanText(invite.was)}</span> : <Moved from={invite.was} to={invite} />}
      {!outcome && <Clashes clashes={clashes} />}
      {who && <span className="note-line muted">{invite.comment ? t('{name}: “{comment}”', { name: who, comment: invite.comment }) : t('From {name}', { name: who })}</span>}
      {error && <span className="note-line error">{error}</span>}
    </Note>
  )
}

function Moved({ from, to }: { from?: Pick<Invite, 'start' | 'end'>; to: Invite }) {
  return (
    <span className="note-line invite-times">
      {from && <s>{spanText({ ...from, allDay: to.allDay })}</s>}{' '}
      <span className="invite-to">
        {from && <span aria-label={t('to')}>→ </span>}
        <strong>{spanText(to)}</strong>
      </span>
    </span>
  )
}

function CancelledCard({ invite, onShow, onRemove, gone }: { invite: Invite; onShow?: (invite: Invite) => void; onRemove?: (invite: Invite) => void; gone?: 'removed' | 'absent' }) {
  return (
    <Note
      className="invite cancelled"
      tone="danger"
      icon={<CalendarX2 size={18} />}
      label={t('Canceled')}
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
      <span className="note-line muted">{whenAndWhere(invite)}</span>
    </Note>
  )
}
