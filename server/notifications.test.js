import { describe, expect, it } from 'vitest'
import { badgeOf, toNotify } from './notifications.js'

const account = { id: 'a1' }
const anna = { from: { address: 'Anna@example.com' } }
const shop = { from: { address: 'news@shop.example' } }
const writtenTo = () => new Set(['anna@example.com'])

describe('toNotify', () => {
  it('notifies of everything with a sound unless set otherwise', () => {
    expect(toNotify({}, account, [anna, shop], writtenTo)).toEqual({ messages: [anna, shop], sound: true })
  })

  it('notifies of nothing when off or the account is left out', () => {
    expect(toNotify({ notifications: { on: false } }, account, [anna], writtenTo).messages).toEqual([])
    expect(toNotify({ notifications: { left: ['a1'] } }, account, [anna], writtenTo).messages).toEqual([])
    expect(toNotify({ notifications: { left: ['a2'] } }, account, [anna], writtenTo).messages).toEqual([anna])
  })

  it('keeps to people written to, and goes quiet without the sound', () => {
    expect(toNotify({ notifications: { from: 'people', sound: false } }, account, [anna, shop], writtenTo)).toEqual({ messages: [anna], sound: false })
  })
})

describe('badgeOf', () => {
  it('shows the count, a dot or nothing', () => {
    expect(badgeOf({}, 7)).toBe('7')
    expect(badgeOf({ badge: 'dot' }, 7)).toBe('•')
    expect(badgeOf({ badge: 'none' }, 7)).toBe('')
    expect(badgeOf({}, 0)).toBe('')
    expect(badgeOf({ badge: 'dot' }, 0)).toBe('')
  })
})
