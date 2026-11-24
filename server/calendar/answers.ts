import { readData, writeData } from '../files.ts'
import { addressesOf } from '../mail/identities.ts'
import type { Rsvp } from '../api/calendar.js'

// The user's answers to invitations, keyed by `inviteKey`. `answer` is the RSVP and `calendar` the account
// calendar's own status at that time; once that differs, the answer was given again elsewhere. A bare Rsvp is the old
// form. The answer to a proposal (see proposals.ts) is { moved } or 'kept'.
export type Answer = Rsvp | 'kept' | { answer?: Rsvp; calendar?: string | null; proposed?: { start: string; end: string }; moved?: { start: string; end: string | null } | null }

/** The addresses whose RSVPs count in an account's calendars: its own and its send-as addresses. */
export const ownAddresses = (account: Parameters<typeof addressesOf>[0] | null | undefined) => new Set(account ? addressesOf(account) : [])

export const inviteKey = (accountId: string, uid: string) => `${accountId} ${uid}`

const RSVPS = ['accepted', 'tentative', 'declined']

/** Whether `said` is an answer to an invitation, rather than a calendar's other statuses (needs-action, none). */
export const isAnswer = (said: unknown): said is Rsvp => RSVPS.includes(said as string)

export const answers = (): Record<string, Answer> => readData('answers.json', {})
export const saveAnswer = (key: string, answer: Answer) => writeData('answers.json', { ...answers(), [key]: answer })
