import { describe, expect, it } from 'vitest'
import { inboxOf, noisyOf, showsArrival, splitOf, splitsOf } from './splits.ts'

const team = { id: 's1', name: 'Team', query: 'from:team.example', split: true, notify: true }
const news = { id: 's2', name: 'Newsletters', query: 'is:bulk', split: true }
const files = { id: 's3', name: 'Files', query: 'has:attachment' }
const theirs = { id: 's4', name: 'Theirs', query: 'from:b.example', split: true, account: 'b' }
const sent = { id: 's5', name: 'Sent to Anna', query: 'to:anna', split: true, account: 'a', folder: 'Sent' }
const searches = [team, files, news, theirs, sent]

describe('splitsOf', () => {
  it('has the saved searches that split an account’s inbox in order', () => {
    expect(splitsOf(searches, 'a').map((s) => s.id)).toEqual(['s1', 's2'])
    expect(splitsOf(searches, 'b').map((s) => s.id)).toEqual(['s1', 's2', 's4'])
    expect(splitsOf(undefined, 'a')).toEqual([])
    expect(splitsOf([{ ...team, query: ' ' }], 'a')).toEqual([])
  })
})

describe('inboxOf', () => {
  it('names a split by its place among the splits', () => {
    expect(inboxOf(searches, 'a')).toEqual({ queries: ['from:team.example', 'is:bulk'], homes: [-1], own: [] })
    expect(inboxOf(searches, 'a', 's2')).toEqual({ queries: ['from:team.example', 'is:bulk'], homes: [1], own: [] })
    expect(inboxOf(searches, 'a', 's4').homes).toEqual([])
    expect(inboxOf([files], 'a')).toBeNull()
    expect(inboxOf([files], 'a', 's4')).toEqual({ queries: [], homes: [], own: [] })
  })
})

describe('noisyOf', () => {
  it('leaves out the quiet splits', () => {
    expect(noisyOf(searches, 'a')).toEqual({ queries: ['from:team.example', 'is:bulk'], homes: [-1, 0], own: [] })
    expect(noisyOf([team], 'a')).toBeNull()
  })
})

describe('splitOf', () => {
  it('finds the first split that has a message', () => {
    const message = { from: { name: 'Team bot', address: 'bot@team.example' }, subject: 'Digest', bulk: true, date: '2026-10-10T09:00:00.000Z' }
    expect(splitOf(searches, 'a', message)?.id).toBe('s1')
    expect(splitOf(searches, 'a', { ...message, from: { address: 'hi@weekly.example' } })?.id).toBe('s2')
    expect(splitOf(searches, 'a', { ...message, from: { address: 'carla@example.com' }, bulk: false })).toBeUndefined()
  })

  it('reads me as the account’s own addresses', () => {
    const mine = { id: 's6', name: 'Mine', query: 'from:me', split: true }
    const message = { from: { name: 'Jamie', address: 'jamie@example.com' }, subject: 'Hi', date: '2026-10-10T09:00:00.000Z' }
    expect(splitOf([mine], 'a', message, undefined, ['fynn@example.com'])).toBeUndefined()
    expect(splitOf([mine], 'a', { ...message, from: { address: 'fynn@example.com' } }, undefined, ['fynn@example.com'])?.id).toBe('s6')
  })

  it('hands the account’s own addresses to what lists a split', () => {
    expect(inboxOf(searches, 'a', 's2', ['fynn@example.com']).own).toEqual(['fynn@example.com'])
    expect(noisyOf(searches, 'a', ['fynn@example.com']).own).toEqual(['fynn@example.com'])
  })
})

describe('showsArrival', () => {
  it('shows mail only in the inbox list its split puts it in', () => {
    expect(showsArrival({ account: 'a' }, 'a')).toBe(true)
    expect(showsArrival({ account: 'a', split: 's1' }, 'a', 's1')).toBe(true)
    expect(showsArrival({ account: 'a' }, 'a', 's1')).toBe(false)
    expect(showsArrival({ account: 'a', split: 's1' }, 'a')).toBe(false)
    expect(showsArrival({ account: 'b' }, 'a')).toBe(false)
  })
})
