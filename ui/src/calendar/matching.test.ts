import { describe, expect, it } from 'vitest'
import { matchingTitles, patternOf } from './matching'

describe('a search term', () => {
  it('is a pattern for a title, whatever its case', () => {
    const pattern = patternOf('^gym|climb')!
    expect(pattern.test('Climbing with Tom')).toBe(true)
    expect(pattern.test('GYM')).toBe(true)
    expect(pattern.test('Buy a gym bag')).toBe(false)
  })

  it('reads an emoji as one character', () => {
    expect(patternOf('[🏋🏃]')!.test('🎉 Party')).toBe(false)
    expect(patternOf('^.Gym')!.test('🏋Gym')).toBe(true)
  })

  it('is none when it is no pattern', () => {
    expect(patternOf('gym(')).toBeNull()
    expect(patternOf('[a-')).toBeNull()
    expect(patternOf('\\AGym')).toBeNull()
  })

  it('matches titles by their place in the list', () => {
    expect(matchingTitles({ term: '^gym', titles: ['Gym', 'Lunch', 'GYM with Tom', 'Buy a gym bag'] })).toEqual([0, 2])
  })

  it('matches no title when it is no pattern', () => {
    expect(matchingTitles({ term: 'gym(', titles: ['gym(', 'Gym'] })).toEqual([])
  })

  it('reads no further into a title than its first 300 characters', () => {
    expect(matchingTitles({ term: 'gym', titles: [`${'x'.repeat(297)}gym`, `${'x'.repeat(298)}gym`] })).toEqual([0])
  })
})
