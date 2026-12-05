import type { Invite } from '../api/calendar.js'
import type { Person } from '../api/mail.js'

export const askable = <I extends Pick<Invite, 'method' | 'organizer' | 'cancelled'>>(invite: I): invite is I & { organizer: Person & { address: string } } =>
  invite.method === 'REQUEST' && Boolean(invite.organizer?.address) && !invite.cancelled
