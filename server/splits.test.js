import { describe, expect, it } from 'vitest'
import { inboxOf, noisyOf, splitOf, splitsOf } from './splits.js'

const team = { id: 's1', name: 'Team', query: 'from:team.example', split: true, notify: true }
const news = { id: 's2', name: 'Newsletters', query: 'is:bulk', split: true }
const files = { id: 's3', name: 'Files', query: 'has:attachment' }
const theirs = { id: 's4', name: 'Theirs', query: 'from:b.example', split: true, account: 'b' }
const sent = { id: 's5', name: 'Sent to Anna', query: 'to:anna', split: true, account: 'a', folder: 'Sent' }
const searches = [team, files, news, theirs, sent]

describe('splitsOf', () => {
  it('has the saved searches that split an account’s inbox, in their order', () => {
    expect(splitsOf(searches, 'a').map((s) => s.id)).toEqual(['s1', 's2'])
    expect(splitsOf(searches, 'b').map((s) => s.id)).toEqual(['s1', 's2', 's4'])
    expect(splitsOf(undefined, 'a')).toEqual([])
    expect(splitsOf([{ ...team, query: ' ' }], 'a')).toEqual([])
  })
})

describe('inboxOf', () => {
  it('names a split, or the inbox’s own list, by its place among the splits', () => {
    expect(inboxOf(searches, 'a')).toEqual({ queries: ['from:team.example', 'is:bulk'], homes: [-1] })
    expect(inboxOf(searches, 'a', 's2')).toEqual({ queries: ['from:team.example', 'is:bulk'], homes: [1] })
    // Another account's split has nothing of this one.
    expect(inboxOf(searches, 'a', 's4').homes).toEqual([])
    expect(inboxOf([files], 'a')).toBeNull()
    expect(inboxOf([files], 'a', 's4')).toEqual({ queries: [], homes: [] })
  })
})

describe('noisyOf', () => {
  it('leaves out the quiet splits', () => {
    expect(noisyOf(searches, 'a')).toEqual({ queries: ['from:team.example', 'is:bulk'], homes: [-1, 0] })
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
})
