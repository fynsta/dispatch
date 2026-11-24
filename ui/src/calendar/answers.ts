import { phrase } from '../../../server/text/i18n.ts'
import type { Rsvp } from '../../../server/api/calendar.js'
import type { Tone } from '../components/Note'

export const ANSWERS: { answer: Rsvp; label: string; key: string; said: string; saidTo: string }[] = [
  { answer: 'accepted', label: phrase('Yes'), key: 'calendar-yes', said: phrase('You said yes'), saidTo: phrase('You said yes to {event}') },
  { answer: 'tentative', label: phrase('Maybe'), key: 'calendar-maybe', said: phrase('You said maybe'), saidTo: phrase('You said maybe to {event}') },
  { answer: 'declined', label: phrase('No'), key: 'calendar-no', said: phrase('You said no'), saidTo: phrase('You said no to {event}') },
]

export const answerOf = (answer: string | null | undefined) => ANSWERS.find((a) => a.answer === answer)

export const GUEST_ANSWERS: Record<string, string> = {
  accepted: phrase('Accepted'),
  tentative: phrase('Maybe'),
  declined: phrase('Declined'),
  'needs-action': phrase('Not answered yet'),
  delegated: phrase('Passed on'),
}

export const ANSWER_TONES: Record<string, Tone> = { accepted: 'accent', declined: 'danger' }
