import { answers } from './answers.ts'
import { settings } from '../settings.ts'
import { hereZone } from '../text/dates.ts'
import { dayIn, freeTimes } from './availability.ts'
import { between, inCalendar } from './calendars.ts'
import { msOf } from './copy.ts'
import { DAY } from './ical.ts'
import type { Invite } from '../api/calendar.js'
import { event } from './reading.ts'

/*
 * Counter-proposals. For a guest's proposed time for a meeting the user organizes (an iMIP COUNTER): who proposed it,
 * the meeting in the user's calendar, and whether it was moved or kept (stored in answers.json under `keyOf`).
 * Also suggests free times the user can propose instead of an invitation's.
 */

/**
 * Suggests up to three alternative times for a meeting (`start` to `end`, ISO instants), one per day over the next two
 * weeks, within the weekday hours of Settings → Booking (default weekdays 9 to 5). A day gets the meeting's own time of
 * day when free, else its first free slot. The meeting itself (`uid`) and declined events don't count as busy.
 */
export function timesFor({ start, end, uid }: { start: string; end: string; uid?: string }, now = Date.now()) {
  const zone = hereZone()
  const slotSettings = { ...settings().booking?.settings, zone, notice: 0, ahead: 14, perDay: null, gap: 0 }
  const busy = between(now - DAY, now + 15 * DAY).filter((o) => o.busy && o.uid !== uid && o.answer !== 'declined')
  const length = Math.round((msOf(end) - msOf(start)) / 60_000)
  const clock = (at: string) => new Date(at).toLocaleTimeString('en-GB', { timeZone: zone })
  const days: Map<string, { start: string; end: string }> = new Map()
  for (const time of freeTimes(slotSettings,{ busy, now, length, step: 30 })) {
    if (msOf(time.start) === msOf(start)) continue
    const day = dayIn(msOf(time.start), zone)
    const best = days.get(day)
    if (!best || (clock(time.start) === clock(start) && clock(best.start) !== clock(start))) days.set(day, time)
  }
  return [...days.values()].slice(0, 3)
}

/** The answers.json key for a proposal. Its value is { moved: the previous time } or 'kept'. */
export const keyOf = (accountId: string, proposal: Pick<Invite, 'uid' | 'start' | 'proposer'>) => `${accountId} ${proposal.uid} ${proposal.proposer?.address} ${proposal.start}`

/**
 * What the reader shows for a COUNTER `invite` mailed from `from`: the `proposer`, the meeting in the account's calendars
 * (`event`), its previous time (`was`), and `outcome` ('moved' once the meeting is at the proposed time, 'kept', or null).
 */
export function proposalOf(accountId: string, invite: Invite, from?: string) {
  const guests = invite.attendees.filter((a) => a.address !== invite.organizer?.address)
  const proposer = guests.find((a) => a.address === from) ?? guests[0] ?? null
  const id = inCalendar(accountId, invite.uid, { own: true, at: invite.occurrence })
  const current = id && event(id)
  const saved = answers()[keyOf(accountId, { ...invite, proposer })]
  const moved = typeof saved === 'object' ? saved.moved : undefined
  const atProposedTime = current && msOf(current.start) === msOf(invite.start)
  const was = moved ?? (current && !atProposedTime ? { start: current.start, end: current.end } : null)
  const outcome: 'moved' | 'kept' | null = moved || atProposedTime ? 'moved' : saved === 'kept' ? 'kept' : null
  return { proposer, ...(id && { event: id }), ...(was && { was }), outcome }
}
