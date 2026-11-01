import { describe, expect, it } from 'vitest'
import { badgeOf, previewOf, snoozeUntil, toNotify } from './notifications.ts'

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

  it('makes the sound picked for mail, the system’s for none or one no longer made', () => {
    expect(toNotify({ notifications: { tone: 'chime', reminderTone: 'rise' } }, account, [anna], writtenTo)).toMatchObject({ sound: true, tone: 'dispatch-chime.wav' })
    expect(toNotify({ notifications: { tone: 'gone' } }, account, [anna], writtenTo)).not.toHaveProperty('tone')
    expect(toNotify({ notifications: { tone: 'chime', sound: false } }, account, [anna], writtenTo)).toEqual({ messages: [anna], sound: false })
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

  it('keeps quiet of mail a split by a Gmail label takes, and says which', () => {
    const weekly = { from: { address: 'hi@weekly.example' }, labels: ['Newsletters'] }
    const news = { id: 'n', name: 'News', query: 'label:Newsletters', split: true }
    expect(toNotify({ searches: [news] }, account, [anna, weekly], writtenTo).messages).toEqual([anna])
    expect(toNotify({ searches: [{ ...news, notify: true }] }, account, [weekly], writtenTo).messages).toEqual([{ ...weekly, split: 'n' }])
  })

  it('reads me in a split as the account’s own addresses', () => {
    const mine = { id: 's1', name: 'Mine', query: 'from:me', split: true }
    const james = { from: { address: 'james@example.com' } }
    const fynn = { from: { address: 'fynn@example.com' } }
    expect(toNotify({ searches: [mine] }, account, [james, fynn], writtenTo, ['fynn@example.com']).messages).toEqual([james])
  })
})

describe('VIPs', () => {
  const vips = (notifications) => ({ notifications: { vips: ['news@shop.example'], ...notifications } })

  it('tell of a VIP’s mail whatever else keeps quiet, but not with notifications off', () => {
    expect(toNotify(vips({ from: 'people' }), account, [anna, shop], writtenTo).messages).toEqual([anna, shop])
    expect(toNotify(vips({ left: ['a1'] }), account, [anna, shop], writtenTo).messages).toEqual([shop])
    const shopping = { id: 's1', name: 'Shopping', query: 'from:shop.example', split: true }
    expect(toNotify({ ...vips(), searches: [shopping] }, account, [anna, shop], writtenTo).messages).toEqual([anna, { ...shop, split: 's1' }])
    expect(toNotify(vips({ on: false }), account, [anna, shop], writtenTo).messages).toEqual([])
  })

  it('are all that notifies with Mail from VIPs', () => {
    expect(toNotify(vips({ from: 'vips' }), account, [anna, shop], writtenTo).messages).toEqual([shop])
    expect(toNotify({ notifications: { from: 'vips' } }, account, [anna, shop], writtenTo).messages).toEqual([])
  })
})

describe('previewOf', () => {
  it('shows the start of the text on one line, unless hidden', () => {
    expect(previewOf({}, { snippet: '  Shall we\n\ntry   it? ' })).toBe('Shall we try it?')
    expect(previewOf({}, { snippet: 'word '.repeat(60) })).toMatch(/^(word ){27}word…$/)
    expect(previewOf({}, {})).toBe('')
    expect(previewOf({ notifications: { preview: false } }, { snippet: 'Secret' })).toBe('')
  })
})

describe('snoozeUntil', () => {
  it('is three hours on, on the hour, while the day lasts, else tomorrow at eight', () => {
    expect(snoozeUntil(new Date(2026, 9, 24, 13, 20))).toEqual(new Date(2026, 9, 24, 16))
    expect(snoozeUntil(new Date(2026, 9, 24, 18, 59))).toEqual(new Date(2026, 9, 24, 21))
    expect(snoozeUntil(new Date(2026, 9, 24, 19, 5))).toEqual(new Date(2026, 9, 25, 8))
    expect(snoozeUntil(new Date(2026, 9, 31, 23, 30))).toEqual(new Date(2026, 10, 1, 8))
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
