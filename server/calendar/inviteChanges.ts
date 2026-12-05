import { invitesBesides, keepInvite, meetingKept } from '../mail/cacheBookings.ts'
import type { Besides } from '../mail/cacheBookings.ts'
import { plainRule } from './rrule.ts'
import type { Invite } from '../api/calendar.js'

export type SaidOfInvite = { meeting: string; sequence: number; start: string; end: string | null; location: string; cancelled: boolean; repeat?: string | null; lastEnds?: string | null }

type Version = SaidOfInvite & { sent: string }
export type Read = Pick<Invite, 'method' | 'uid' | 'occurrence' | 'start' | 'end' | 'location' | 'cancelled' | 'repeat' | 'lastEnds'> & { sequence: number }
type Mail = { messageId?: string | null; sent?: Date | string | null }

const changesMeeting = (invite: Pick<Read, 'method'>) => ['REQUEST', 'CANCEL'].includes(invite.method)

export function keepInviteOf(accountId: string, mail: Mail, invite: Read) {
  if (changesMeeting(invite) && mail.messageId) keepInvite(accountId, mail.messageId, mail.sent, saidOf(invite))
}

export function inviteChanges(accountId: string, mail: Mail, invite: Read): Pick<Invite, 'change' | 'was'> {
  if (!changesMeeting(invite) || !mail.messageId) return {}
  keepInviteOf(accountId, mail, invite)
  if (invite.cancelled) return {}
  const said = saidOf(invite)
  return inviteChangesFor({ ...said, sent: new Date(mail.sent ?? Date.now()).toISOString() }, invitesBesides(accountId, mail.messageId, said.meeting))
}

export function meetingOver(accountId: string, messageId: string, now = Date.now()) {
  const meeting = meetingKept(accountId, messageId)
  const latest = meeting && invitesBesides(accountId, null, meeting).sort(order).at(-1)
  return Boolean(latest && (latest.cancelled || (latest.lastEnds && Date.parse(latest.lastEnds) < now)))
}

export function inviteChangesFor(mine: Version, others: Besides<SaidOfInvite>[]): Pick<Invite, 'change' | 'was'> {
  const latest = others.filter((o) => later(o, mine)).sort(order).at(-1)
  const earlier = others.filter((o) => later(mine, o) && !o.cancelled && moved(o, mine)).sort(order).at(-1)
  return {
    ...(latest && (latest.cancelled || moved(latest, mine)) && { change: { ...timeAndPlace(latest), mail: latest.mail, ...(latest.cancelled && { cancelled: true as const }) } }),
    ...(earlier && { was: { ...timeAndPlace(earlier), mail: earlier.mail } }),
  }
}

const timeAndPlace = ({ start, end, location, repeat, lastEnds }: SaidOfInvite) => ({ start, end, location, ...(repeat !== undefined && { repeat }), ...(lastEnds !== undefined && { lastEnds }) })

const saidOf = (invite: Read): SaidOfInvite => ({
  meeting: `${invite.uid} ${invite.occurrence ?? ''}`,
  sequence: invite.sequence,
  start: invite.start,
  end: invite.end,
  location: invite.location,
  cancelled: invite.cancelled,
  repeat: invite.repeat,
  lastEnds: invite.lastEnds,
})

const order = (a: Version, b: Version) => a.sequence - b.sequence || a.sent.localeCompare(b.sent)
const later = (a: Version, b: Version) => order(a, b) > 0
const plainOf = ({ repeat, start }: SaidOfInvite) => repeat && plainRule(repeat, start.slice(0, 10))
const repeatChanged = (a: SaidOfInvite, b: SaidOfInvite) => a.repeat !== undefined && b.repeat !== undefined && plainOf(a) !== plainOf(b)
const moved = (a: SaidOfInvite, b: SaidOfInvite) => a.start !== b.start || a.end !== b.end || a.location !== b.location || repeatChanged(a, b)
