import { phrase, type Vars } from '../text/i18n.ts'
import { displayName } from '../text/addresses.ts'
import type { Person } from '../api/mail.js'

type Say = { t: (text: string, vars?: Vars) => string }

/** What a guest's reply says they answered. */
const GUEST_SAID: Record<string, string> = {
  accepted: phrase('{name} said yes'),
  tentative: phrase('{name} said maybe'),
  declined: phrase('{name} said no'),
  'needs-action': phrase('{name} has not answered'),
  delegated: phrase('{name} passed it on'),
}

/** How many guests gave each answer, as an event's guest list counts them. */
export const COUNTED: Record<string, string> = {
  accepted: phrase('{n} going'),
  tentative: phrase('{n} maybe'),
  declined: phrase('{n} not going'),
  'needs-action': phrase('{n} not answered'),
}

export const answeredBy = (guests: { status?: string | null }[], status: string) => guests.filter((g) => g.status === status).length

/** What a guest answered, by name: "Anna said yes". */
export const saidBy = (guest: Person & { status: string }, { t }: Say) =>
  GUEST_SAID[guest.status] ? t(GUEST_SAID[guest.status], { name: displayName(guest) }) : `${displayName(guest)} ${guest.status}`

/** How many guests gave each answer: "3 going · 1 maybe". */
export const answerCounts = (guests: { status?: string | null }[], { t }: Say) =>
  Object.entries(COUNTED)
    .map(([status, words]) => [answeredBy(guests, status), words] as const)
    .filter(([n]) => n)
    .map(([n, words]) => t(words, { n }))
    .join(' · ')
