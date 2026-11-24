import { phrase } from '../../../server/text/i18n.ts'
import type { Rsvp } from '../../../server/api/calendar.js'
import type { Tone } from '../components/Note'

/**
 * The answers to an invitation: on its buttons, the shortcut that gives each, which names it in an event's menu (its
 * `-quietly` form tells no one), and what the invitation's card (`said`) and the toast after answering (`saidTo`) say.
 */
export const ANSWERS: { answer: Rsvp; label: string; key: string; said: string; saidTo: string }[] = [
  { answer: 'accepted', label: phrase('Yes'), key: 'calendar-yes', said: phrase('You said yes'), saidTo: phrase('You said yes to {event}') },
  { answer: 'tentative', label: phrase('Maybe'), key: 'calendar-maybe', said: phrase('You said maybe'), saidTo: phrase('You said maybe to {event}') },
  { answer: 'declined', label: phrase('No'), key: 'calendar-no', said: phrase('You said no'), saidTo: phrase('You said no to {event}') },
]

export const answerOf = (answer: string | null | undefined) => ANSWERS.find((a) => a.answer === answer)

/** What a guest answered, as a reply's card and the guest list of an event say it. */
export const GUEST_ANSWERS: Record<string, string> = {
  accepted: phrase('Accepted'),
  tentative: phrase('Maybe'),
  declined: phrase('Declined'),
  'needs-action': phrase('Not answered yet'),
  delegated: phrase('Passed on'),
}

/** What a guest's reply says they answered. */
export const GUEST_SAID: Record<string, string> = {
  accepted: phrase('{name} said yes'),
  tentative: phrase('{name} said maybe'),
  declined: phrase('{name} said no'),
  'needs-action': phrase('{name} has not answered'),
  delegated: phrase('{name} passed it on'),
}

/** The colour of a reply's card by its answer. */
export const ANSWER_TONES: Record<string, Tone> = { accepted: 'accent', declined: 'danger' }

/** How many guests gave each answer, as an event's guest list counts them. */
export const COUNTED: Record<string, string> = {
  accepted: phrase('{n} going'),
  tentative: phrase('{n} maybe'),
  declined: phrase('{n} not going'),
  'needs-action': phrase('{n} not answered'),
}

export const answeredBy = (guests: { status?: string | null }[], status: string) => guests.filter((g) => g.status === status).length
