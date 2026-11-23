import { phrase } from '../../../server/text/i18n.ts'
import type { Rsvp } from '../../../server/api/calendar.js'

/** The answers to an invitation: on its buttons, in an event's menu, and the shortcut that gives each (its `-quietly` form tells no one). */
export const ANSWERS: { answer: Rsvp; label: string; going: string; key: string }[] = [
  { answer: 'accepted', label: phrase('Yes'), going: phrase('Going: Yes'), key: 'calendar-yes' },
  { answer: 'tentative', label: phrase('Maybe'), going: phrase('Going: Maybe'), key: 'calendar-maybe' },
  { answer: 'declined', label: phrase('No'), going: phrase('Going: No'), key: 'calendar-no' },
]

/** What a guest answered, as a reply's card and the guest list of an event say it. */
export const GUEST_ANSWERS: Record<string, string> = {
  accepted: phrase('Accepted'),
  tentative: phrase('Maybe'),
  declined: phrase('Declined'),
  'needs-action': phrase('Not answered yet'),
  delegated: phrase('Passed on'),
}
