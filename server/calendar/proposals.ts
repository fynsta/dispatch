import { answers, inviteKey } from './answers.ts'
import { msOf } from '../text/dates.ts'
import { inCalendar } from './calendars.ts'
import type { Invite } from '../api/calendar.js'
import { event } from './reading.ts'

export const keyOf = (accountId: string, proposal: Pick<Invite, 'uid' | 'start' | 'proposer'>) => `${inviteKey(accountId, proposal.uid)} ${proposal.proposer?.address} ${proposal.start}`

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
