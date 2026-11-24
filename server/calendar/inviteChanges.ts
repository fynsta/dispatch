import { invitesBesides, keepInvite } from '../mail/cacheBookings.ts'
import type { Besides } from '../mail/cacheBookings.ts'
import type { Invite } from '../api/calendar.js'

export type SaidOfInvite = { meeting: string; sequence: number; start: string; end: string | null; location: string; cancelled: boolean }

type Version = SaidOfInvite & { sent: string }
type Read = Pick<Invite, 'method' | 'uid' | 'occurrence' | 'start' | 'end' | 'location' | 'cancelled'> & { sequence: number }

export function inviteChanges(accountId: string, mail: { messageId?: string | null; sent?: Date | null }, invite: Read): Pick<Invite, 'change' | 'was'> {
  if (!['REQUEST', 'CANCEL'].includes(invite.method) || !mail.messageId) return {}
  const said = saidOf(invite)
  keepInvite(accountId, mail.messageId, mail.sent, said)
  if (invite.cancelled) return {}
  return inviteChangesFor({ ...said, sent: new Date(mail.sent ?? Date.now()).toISOString() }, invitesBesides(accountId, mail.messageId, said.meeting))
}

export function inviteChangesFor(mine: Version, others: Besides<SaidOfInvite>[]): Pick<Invite, 'change' | 'was'> {
  const latest = others.filter((o) => later(o, mine)).sort(order).at(-1)
  const earlier = others.filter((o) => later(mine, o) && !o.cancelled && moved(o, mine)).sort(order).at(-1)
  return {
    ...(latest && (latest.cancelled || moved(latest, mine)) && { change: { ...timeAndPlace(latest), mail: latest.mail, ...(latest.cancelled && { cancelled: true as const }) } }),
    ...(earlier && { was: { ...timeAndPlace(earlier), mail: earlier.mail } }),
  }
}

const timeAndPlace = ({ start, end, location }: SaidOfInvite) => ({ start, end, location })

const saidOf = (invite: Read): SaidOfInvite => ({
  meeting: `${invite.uid} ${invite.occurrence ?? ''}`,
  sequence: invite.sequence,
  start: invite.start,
  end: invite.end,
  location: invite.location,
  cancelled: invite.cancelled,
})

const order = (a: Version, b: Version) => a.sequence - b.sequence || a.sent.localeCompare(b.sent)
const later = (a: Version, b: Version) => order(a, b) > 0
const moved = (a: SaidOfInvite, b: SaidOfInvite) => a.start !== b.start || a.end !== b.end || a.location !== b.location
