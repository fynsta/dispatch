import { readData, writeData } from '../files.ts'
import { addressesOf } from '../mail/identities.ts'
import type { Rsvp } from '../api/calendar.js'

export type Answer = Rsvp | 'kept' | { answer?: Rsvp; calendar?: string | null; proposed?: { start: string; end: string }; moved?: { start: string; end: string | null } | null }

export const ownAddresses = (account: Parameters<typeof addressesOf>[0] | null | undefined) => new Set(account ? addressesOf(account) : [])

export const inviteKey = (accountId: string, uid: string) => `${accountId} ${uid}`

const RSVPS = ['accepted', 'tentative', 'declined']

export const isAnswer = (said: unknown): said is Rsvp => RSVPS.includes(said as string)

export const answers = (): Record<string, Answer> => readData('answers.json', {})
export const saveAnswer = (key: string, answer: Answer) => writeData('answers.json', { ...answers(), [key]: answer })
