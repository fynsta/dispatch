import { answers } from './answers.ts'
import { settings } from '../settings.ts'
import { dayIn, freeTimes } from './availability.ts'
import { between, event, inCalendar } from './calendars.ts'
import { msOf } from './copy.ts'
import { DAY } from './ical.ts'

/*
 * Another time for a meeting. A guest proposing one for a meeting the user organizes (an iMIP COUNTER): who proposed it,
 * the meeting as the user's calendar has it, and whether it was moved there or kept where it was, as answers.json
 * remembers by `keyOf`. And the free times the user might propose in place of an invitation's.
 */

/**
 * Up to three free times for a meeting from `start` to `end` (ISO instants) in place of it, one a day in the next two weeks, in the
 * hours Settings → Booking gives each weekday (else weekdays 9 to 5): at its own time of day where that is free, else the
 * first time free. What the meeting itself (`uid`) and what was declined take up counts as free.
 */
export function timesFor({ start, end, uid }: { start: string; end: string; uid?: string }, now = Date.now()) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const given = { ...settings().booking?.settings, zone, notice: 0, ahead: 14, perDay: null, gap: 0 }
  const busy = between(now - DAY, now + 15 * DAY).filter((o) => o.busy && o.uid !== uid && o.answer !== 'declined')
  const length = Math.round((msOf(end) - msOf(start)) / 60_000)
  const clock = (at: string) => new Date(at).toLocaleTimeString('en-GB', { timeZone: zone })
  const days: Map<string, { start: string; end: string }> = new Map()
  for (const time of freeTimes(given, { busy, now, length, step: 30 })) {
    if (msOf(time.start) === msOf(start)) continue
    const day = dayIn(msOf(time.start), zone)
    const best = days.get(day)
    if (!best || (clock(time.start) === clock(start) && clock(best.start) !== clock(start))) days.set(day, time)
  }
  return [...days.values()].slice(0, 3)
}

/**
 * Where answers.json keeps what became of a proposal: { moved: the time it was } or 'kept'.
 */
export const keyOf = (accountId: string, proposal: Pick<Invite, 'uid' | 'start' | 'proposer'>) => `${accountId} ${proposal.uid} ${proposal.proposer?.address} ${proposal.start}`

export type Invite = import('../api/calendar.js').Invite

/**
 * What the reader shows of a proposal (`invite`, a COUNTER) mailed from `from`: its `proposer`, the meeting in the account's
 * calendars (`event`) and its time before (`was`), and `outcome`, 'moved' once it is at the time proposed, or 'kept'.
 */
export function proposalOf(accountId: string, invite: Invite, from?: string) {
  const guests = invite.attendees.filter((a) => a.address !== invite.organizer?.address)
  const proposer = guests.find((a) => a.address === from) ?? guests[0] ?? null
  const id = inCalendar(accountId, invite.uid, { own: true, at: invite.occurrence })
  const now = id && event(id)
  const saved = answers()[keyOf(accountId, { ...invite, proposer })]
  const moved = typeof saved === 'object' ? saved.moved : undefined
  const there = now && msOf(now.start) === msOf(invite.start)
  const was = moved ?? (now && !there ? { start: now.start, end: now.end } : null)
  const outcome: 'moved' | 'kept' | null = moved || there ? 'moved' : saved === 'kept' ? 'kept' : null
  return { proposer, ...(id && { event: id }), ...(was && { was }), outcome }
}
