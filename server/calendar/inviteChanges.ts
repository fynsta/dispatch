import { invitesBesides, keepInvite } from '../mail/cacheBookings.ts'
import type { Besides } from '../mail/cacheBookings.ts'
import type { Invite } from '../api/calendar.js'

/**
 * The meeting an invitation (or its cancellation) sets: the meeting by UID and occurrence, the organizer's number for
 * this version (SEQUENCE), its time and place, and whether it is called off.
 */
export type SaidOfInvite = { meeting: string; sequence: number; start: string; end: string | null; location: string; cancelled: boolean }

/*
 * What became of the meeting an invitation sets, from the account's other mail about it: the update or cancellation
 * sent since (`change`), and the time and place an earlier mail set before this one moved it (`was`). The card still
 * shows what its own mail says, with the other version beside it and the mail that says so. Each mail's version is
 * stored in the mail cache (cacheBookings.ts) once it is read; versions follow the organizer's numbering (SEQUENCE),
 * and mail of the same number as it was sent.
 */

type Version = SaidOfInvite & { sent: string }
type Read = Pick<Invite, 'method' | 'uid' | 'occurrence' | 'start' | 'end' | 'location' | 'cancelled'> & { sequence: number }

/**
 * Stores what the invitation or cancellation `invite` in the mail `mail` ({ messageId, sent }) says of its meeting, and
 * returns `change` and `was` from the other mail about it.
 */
export function inviteChanges(accountId: string, mail: { messageId?: string | null; sent?: Date | null }, invite: Read): Pick<Invite, 'change' | 'was'> {
  if (!['REQUEST', 'CANCEL'].includes(invite.method) || !mail.messageId) return {}
  const said = saidOf(invite)
  keepInvite(accountId, mail.messageId, mail.sent, said)
  if (invite.cancelled) return {}
  return inviteChangesFor({ ...said, sent: new Date(mail.sent ?? Date.now()).toISOString() }, invitesBesides(accountId, mail.messageId, said.meeting))
}

/**
 * `change`: the latest of `others` after `mine`, where it moves the meeting or calls it off. `was`: the latest before
 * `mine` that set another time or place.
 */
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
