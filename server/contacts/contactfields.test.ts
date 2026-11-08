import { describe, expect, it } from 'vitest'
import { googleDetails, googleFields } from './contactfields.ts'
import { noDetails } from './details.ts'

describe('Google birthdays kept as text', () => {
  // Google keeps a birthday it can't read as a date, from an import or an old vCard, as { text } alone.
  const unreadable = { birthdays: [{ metadata: { primary: true }, text: '3 March' }] }

  it('are kept when a contact is changed without a birthday of its own', () => {
    expect(googleFields(unreadable, noDetails()).birthdays).toEqual([{ text: '3 March' }])
  })

  it('give way to a birthday set in Dispatch', () => {
    expect(googleFields(unreadable, { ...noDetails(), birthday: '--05-17' }).birthdays).toEqual([{ date: { month: 5, day: 17 } }])
  })

  it('show where they read as a day, and then go when the birthday is taken out', () => {
    const readable = { birthdays: [{ text: '1990-05-17' }] }
    expect(googleDetails(readable).birthday).toBe('1990-05-17')
    expect(googleFields(readable, noDetails()).birthdays).toEqual([])
  })
})
