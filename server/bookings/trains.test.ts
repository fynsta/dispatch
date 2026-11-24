import { describe, expect, it } from 'vitest'
import { journeysIn } from './trains.ts'

const ticket = (day: string) => ({
  text: ['Your train ticket', `Date: ${day}`, 'Train number: ES 9014', 'Departs 08:12 London St Pancras', 'Arrives 11:47 Paris Gare du Nord'].join('\n'),
  subject: 'Your ticket',
  date: new Date('2026-05-20T10:00:00Z'),
})
const trainsOf = (mail) => journeysIn(mail).booked

describe('journeysIn, on a mail’s text', () => {
  it('reads a day written day first, with a two-digit year', () => {
    expect(trainsOf(ticket('17.06.26'))).toMatchObject([{ departs: '2026-06-17T08:12' }])
  })

  it('leaves out a slashed day an English mail could mean either way', () => {
    expect(trainsOf(ticket('06/07/2026'))).toEqual([])
  })

  it('reads a slashed day the way that falls after the mail was sent', () => {
    expect(trainsOf(ticket('02/06/2026'))).toMatchObject([{ departs: '2026-06-02T08:12' }])
  })
})
