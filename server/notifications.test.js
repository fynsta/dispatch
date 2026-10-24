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

  it('keeps quiet of mail a split of the inbox takes, unless the split notifies', () => {
    const shopping = { id: 's1', name: 'Shopping', query: 'from:shop.example', split: true }
    expect(toNotify({ searches: [shopping] }, account, [anna, shop], writtenTo).messages).toEqual([anna])
    // And says which split it went to, for clicking it to open it there.
    expect(toNotify({ searches: [{ ...shopping, notify: true }] }, account, [anna, shop], writtenTo).messages).toEqual([anna, { ...shop, split: 's1' }])
    // Another account's split, and a saved search that doesn't split, leave it alone.
    expect(toNotify({ searches: [{ ...shopping, account: 'a2' }] }, account, [anna, shop], writtenTo).messages).toEqual([anna, shop])
    expect(toNotify({ searches: [{ ...shopping, split: false }] }, account, [anna, shop], writtenTo).messages).toEqual([anna, shop])
  })

  it('reads me in a split as the account’s own addresses', () => {
    const mine = { id: 's1', name: 'Mine', query: 'from:me', split: true }
    const james = { from: { address: 'james@example.com' } }
    const fynn = { from: { address: 'fynn@example.com' } }
    expect(toNotify({ searches: [mine] }, account, [james, fynn], writtenTo, ['fynn@example.com']).messages).toEqual([james])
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
