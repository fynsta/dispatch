import { describe, expect, it } from 'vitest'
import { matches } from './rules.ts'

const message = (uid, fields = {}) => ({ uid, messageId: `<m${uid}@x>`, from: { name: 'Anna', address: 'anna@shop.com' }, to: [{ address: 'me@example.com' }], cc: [], subject: 'Your order', snippet: 'Thanks for buying', ...fields })

describe('matches', () => {
  const m = message(1, { cc: [{ name: 'Team', address: 'team@example.com' }], attachment: true })
  it('matches every part a filter names, in any case', () => {
    expect(matches({ when: { from: 'SHOP.com', subject: 'order' } }, m)).toBe(true)
    expect(matches({ when: { from: 'anna', to: 'team' } }, m)).toBe(true)
    expect(matches({ when: { words: 'buying', attachment: true } }, m)).toBe(true)
    expect(matches({ when: { from: 'anna', subject: 'invoice' } }, m)).toBe(false)
    expect(matches({ when: { attachment: true } }, message(2))).toBe(false)
  })

  it('matches as search does', () => {
    const big = message(3, { from: { name: 'Jürgen Müller', address: 'jm@example.de' }, subject: 'Die Straße' })
    expect(matches({ when: { subject: 'strasse' } }, big)).toBe(true)
    expect(matches({ when: { from: 'MUELLER' } }, big)).toBe(true)
    expect(matches({ when: { from: 'jurgen' } }, big)).toBe(true)
    expect(matches({ when: { subject: 'strase' } }, big)).toBe(false)
    // Words each on their own, a "phrase" together, as search reads them.
    expect(matches({ when: { words: 'thanks order' } }, m)).toBe(true)
    expect(matches({ when: { words: '"buying thanks"' } }, m)).toBe(false)
  })

  it('matches a sender’s whole address only, in any case', () => {
    const from = (address) => message(2, { from: { name: 'Anne', address } })
    expect(matches({ when: { sender: 'anne@company.com' } }, from('Anne@Company.com'))).toBe(true)
    expect(matches({ when: { sender: 'anne@company.com' } }, from('marianne@company.com'))).toBe(false)
    expect(matches({ when: { sender: 'anne@company.com' } }, from('anne@company.com.au'))).toBe(false)
  })
})
