import { readData, writeData } from '../files.ts'

// How the user answered invitations in Dispatch: { [`${account id} ${event UID}`]: { answer, calendar } }, `answer`
// 'accepted', 'tentative' or 'declined', and `calendar` what the account's calendar said then; once that has changed,
// the answer was given again somewhere else. Older ones are only the answer.
/**
 * A proposal's (see proposals.js) is { moved } or 'kept'.
 */
export type Rsvp = import('../api/calendar.js').Rsvp

export type Answer = Rsvp | 'kept' | { answer?: Rsvp; calendar?: string | null; proposed?: { start: string; end: string }; moved?: { start: string; end: string | null } | null }

export const answers = (): Record<string, Answer> => readData('answers.json', {})
export const saveAnswer = (key: string, answer: Answer) => writeData('answers.json', { ...answers(), [key]: answer })
