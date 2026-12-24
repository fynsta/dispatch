import { describe, expect, it } from 'vitest'
import * as v from 'valibot'
import { badgeOf, snoozeUntil, toNotify } from './notifications.ts'
import { Settings } from '../api/settings.ts'

const account = { id: 'a1' }
const anna = { from: { address: 'Anna@example.com' } }
const shop = { from: { address: 'news@shop.example' } }
const writtenTo = () => new Map([['anna@example.com', 'Anna']])

describe('toNotify', () => {
  it('notifies of everything with a sound unless set otherwise', () => {
    expect(toNotify(v.parse(Settings, {}), account, [anna, shop], writtenTo)).toEqual({ messages: [anna, shop], sound: true })
  })

  it('notifies of nothing when off or the account is left out', () => {
    expect(toNotify(v.parse(Settings, { notifications: { on: false } }), account, [anna], writtenTo).messages).toEqual([])
    expect(toNotify(v.parse(Settings, { notifications: { left: ['a1'] } }), account, [anna], writtenTo).messages).toEqual([])
    expect(toNotify(v.parse(Settings, { notifications: { left: ['a2'] } }), account, [anna], writtenTo).messages).toEqual([anna])
  })

  it('keeps to people written to, and goes quiet without the sound', () => {
    expect(toNotify(v.parse(Settings, { notifications: { from: 'people', sound: false } }), account, [anna, shop], writtenTo)).toEqual({ messages: [anna], sound: false })
  })

  it('makes the sound picked for mail', () => {
    expect(toNotify(v.parse(Settings, { notifications: { tone: 'chime', reminderTone: 'rise' } }), account, [anna], writtenTo)).toMatchObject({ sound: true, tone: 'dispatch-chime.wav' })
    expect(toNotify(v.parse(Settings, { notifications: { tone: 'gone' } }), account, [anna], writtenTo)).not.toHaveProperty('tone')
    expect(toNotify(v.parse(Settings, { notifications: { tone: 'chime', sound: false } }), account, [anna], writtenTo)).toEqual({ messages: [anna], sound: false })
  })

  it('keeps quiet of mail a split of the inbox takes', () => {
    const shopping = { id: 's1', name: 'Shopping', query: 'from:shop.example', split: true }
    expect(toNotify(v.parse(Settings, { searches: [shopping] }), account, [anna, shop], writtenTo).messages).toEqual([anna])
    expect(toNotify(v.parse(Settings, { searches: [{ ...shopping, notify: true }] }), account, [anna, shop], writtenTo).messages).toEqual([anna, { ...shop, split: 's1' }])
    expect(toNotify(v.parse(Settings, { searches: [{ ...shopping, account: 'a2' }] }), account, [anna, shop], writtenTo).messages).toEqual([anna, shop])
    expect(toNotify(v.parse(Settings, { searches: [{ ...shopping, split: false }] }), account, [anna, shop], writtenTo).messages).toEqual([anna, shop])
  })

  it('keeps quiet of mail a split by a Gmail label takes', () => {
    const weekly = { from: { address: 'hi@weekly.example' }, labels: ['Newsletters'] }
    const news = { id: 'n', name: 'News', query: 'label:Newsletters', split: true }
    expect(toNotify(v.parse(Settings, { searches: [news] }), account, [anna, weekly], writtenTo).messages).toEqual([anna])
    expect(toNotify(v.parse(Settings, { searches: [{ ...news, notify: true }] }), account, [weekly], writtenTo).messages).toEqual([{ ...weekly, split: 'n' }])
  })

  it('reads me in a split as the account’s own addresses', () => {
    const mine = { id: 's1', name: 'Mine', query: 'from:me', split: true }
    const james = { from: { address: 'james@example.com' } }
    const fynn = { from: { address: 'fynn@example.com' } }
    expect(toNotify(v.parse(Settings, { searches: [mine] }), account, [james, fynn], writtenTo, ['fynn@example.com']).messages).toEqual([james])
  })
})

describe('VIPs', () => {
  const vips = (notifications) => ({ notifications: { vips: ['news@shop.example'], ...notifications } })

  it('tell of a VIP’s mail whatever else keeps quiet', () => {
    expect(toNotify(v.parse(Settings, vips({ from: 'people' })), account, [anna, shop], writtenTo).messages).toEqual([anna, shop])
    expect(toNotify(v.parse(Settings, vips({ left: ['a1'] })), account, [anna, shop], writtenTo).messages).toEqual([shop])
    const shopping = { id: 's1', name: 'Shopping', query: 'from:shop.example', split: true }
    expect(toNotify(v.parse(Settings, { ...vips(), searches: [shopping] }), account, [anna, shop], writtenTo).messages).toEqual([anna, { ...shop, split: 's1' }])
    expect(toNotify(v.parse(Settings, vips({ on: false })), account, [anna, shop], writtenTo).messages).toEqual([])
  })

  it('are all that notifies with Mail from VIPs', () => {
    expect(toNotify(v.parse(Settings, vips({ from: 'vips' })), account, [anna, shop], writtenTo).messages).toEqual([shop])
    expect(toNotify(v.parse(Settings, { notifications: { from: 'vips' } }), account, [anna, shop], writtenTo).messages).toEqual([])
  })
})

describe('snoozeUntil', () => {
  it('is three hours on, on the hour, while the day lasts', () => {
    expect(snoozeUntil(8, new Date(2026, 9, 24, 13, 20))).toEqual(new Date(2026, 9, 24, 16))
    expect(snoozeUntil(8, new Date(2026, 9, 24, 18, 59))).toEqual(new Date(2026, 9, 24, 21))
    expect(snoozeUntil(8, new Date(2026, 9, 24, 19, 5))).toEqual(new Date(2026, 9, 25, 8))
    expect(snoozeUntil(7, new Date(2026, 9, 31, 23, 30))).toEqual(new Date(2026, 10, 1, 7))
  })
})

describe('badgeOf', () => {
  it('shows the count, a dot or nothing', () => {
    expect(badgeOf('count', 7)).toBe('7')
    expect(badgeOf('dot', 7)).toBe('•')
    expect(badgeOf('none', 7)).toBe('')
    expect(badgeOf('count', 0)).toBe('')
    expect(badgeOf('dot', 0)).toBe('')
  })
})
