import { readData, writeData } from '../files.ts'

// The user's answers to invitations, keyed `${account id} ${event UID}`. `answer` is the RSVP and `calendar` the account
// calendar's own status at that time; once that differs, the answer was given again elsewhere. A bare Rsvp is the old
// form. The answer to a proposal (see proposals.ts) is { moved } or 'kept'.
export type Rsvp = import('../api/calendar.js').Rsvp

export type Answer = Rsvp | 'kept' | { answer?: Rsvp; calendar?: string | null; proposed?: { start: string; end: string }; moved?: { start: string; end: string | null } | null }

export const answers = (): Record<string, Answer> => readData('answers.json', {})
export const saveAnswer = (key: string, answer: Answer) => writeData('answers.json', { ...answers(), [key]: answer })
