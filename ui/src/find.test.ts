import { describe, expect, it } from 'vitest'
import { matchesIn, nearest, replaceAll, replaceOne } from './find'

const changed = (text: string, { from, to, insert }: { from: number; to: number; insert: string }) => text.slice(0, from) + insert + text.slice(to)

describe('matchesIn', () => {
  it('finds every place, ignoring case unless asked not to', () => {
    expect(matchesIn('Hi Anna, anna here', 'anna')).toEqual([
      [3, 7],
      [9, 13],
    ])
    expect(matchesIn('Hi Anna, anna here', 'anna', true)).toEqual([[9, 13]])
  })

  it('finds nothing for nothing, and doesn’t overlap', () => {
    expect(matchesIn('text', '')).toEqual([])
    expect(matchesIn('aaaa', 'aa')).toEqual([
      [0, 2],
      [2, 4],
    ])
  })

  it('keeps places right where lowercasing would move them', () => {
    expect(matchesIn('İstanbul, Paris', 'Paris')).toEqual([[10, 15]])
  })
})

describe('nearest', () => {
  it('goes to the first match from where the caret was, round again after the last', () => {
    const matches = matchesIn('one two one two', 'two')
    expect(nearest(matches, 0)).toBe(0)
    expect(nearest(matches, 5)).toBe(1)
    expect(nearest(matches, 13)).toBe(0)
    expect(nearest([], 0)).toBe(-1)
  })
})

describe('replacing', () => {
  it('replaces one match, with the caret after it', () => {
    const text = 'Monday and Monday'
    const edit = replaceOne(matchesIn(text, 'monday'), 1, 'Tuesday')
    expect(changed(text, edit)).toBe('Monday and Tuesday')
    expect(edit.select).toEqual([18, 18])
  })

  it('replaces them all in one edit', () => {
    const text = 'Dear Bob, Bob said bob'
    const edit = replaceAll(text, matchesIn(text, 'bob', true), 'Rob')!
    expect(changed(text, edit)).toBe('Dear Bob, Bob said Rob')
    const all = replaceAll(text, matchesIn(text, 'bob'), 'Rob')!
    expect(changed(text, all)).toBe('Dear Rob, Rob said Rob')
    expect(replaceAll(text, [], 'Rob')).toBeUndefined()
  })
})
