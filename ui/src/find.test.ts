import { describe, expect, it } from 'vitest'
import { matchesIn, nearest, replaceOne } from './find'

const changed = (text: string, { from, to, insert }: { from: number; to: number; insert: string }) => text.slice(0, from) + insert + text.slice(to)

describe('matchesIn', () => {
  it('finds every place, ignoring case unless asked not to', () => {
    expect(matchesIn('Hi Anna, anna here', 'anna')).toEqual([
      [3, 7],
      [9, 13],
    ])
    expect(matchesIn('Hi Anna, anna here', 'anna', true)).toEqual([[9, 13]])
  })

  it('finds typographic quotes and dashes typed as the keyboard has them, and the other way round', () => {
    expect(matchesIn('we don’t know', "don't")).toEqual([[3, 8]])
    expect(matchesIn('say “hello”', '"hello"')).toEqual([[4, 11]])
    expect(matchesIn('pages 3–5', '3-5')).toEqual([[6, 9]])
    expect(matchesIn("it's", 'it’s', true)).toEqual([[0, 4]])
  })

  it('finds nothing for nothing, and doesn’t overlap', () => {
    expect(matchesIn('text', '')).toEqual([])
    expect(matchesIn('aaaa', 'aa')).toEqual([
      [0, 2],
      [2, 4],
    ])
  })

  it('finds ü, ö and ä typed as ue, oe and ae, as the mail search does', () => {
    expect(matchesIn('Hallo Müller', 'mueller')).toEqual([[6, 12]])
    expect(matchesIn('Die Größe', 'groesse')).toEqual([[4, 9]])
    expect(matchesIn('Müller and Mueller', 'mueller')).toEqual([
      [0, 6],
      [11, 18],
    ])
  })

  it('keeps places right where lowercasing would move them', () => {
    expect(matchesIn('İstanbul, Paris', 'Paris')).toEqual([[10, 15]])
  })

  it('ignores accents and what letters are written as, unless asked to match case, and places what it finds as written', () => {
    expect(matchesIn('Die Straße, die Strasse', 'strasse')).toEqual([
      [4, 10],
      [16, 23],
    ])
    expect(matchesIn('Café und Cafe\u0301', 'cafe')).toEqual([
      [0, 4],
      [9, 14],
    ])
    expect(matchesIn('Straße, Strasse', 'Strasse', true)).toEqual([[8, 15]])
    expect(matchesIn('Ærø Łódź', 'lodz')).toEqual([[4, 8]])
    expect(matchesIn('eﬃcient', 'ffi')).toEqual([[1, 2]])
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
})
