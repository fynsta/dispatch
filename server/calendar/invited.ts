import type { Invite } from '../api/calendar.ts'
import type { Person } from '../api/person.ts'

export const askable = <I extends Pick<Invite, 'method' | 'organizer' | 'cancelled'>>(invite: I): invite is I & { organizer: Person & { address: string } } =>
  invite.method === 'REQUEST' && Boolean(invite.organizer?.address) && !invite.cancelled
