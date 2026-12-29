import { describe, expect, it } from 'vitest'
import { badgeOf } from './badge.ts'

describe('badgeOf', () => {
  it('shows the count, a dot or nothing', () => {
    expect(badgeOf('count', 7)).toBe('7')
    expect(badgeOf('dot', 7)).toBe('•')
    expect(badgeOf('none', 7)).toBe('')
    expect(badgeOf('count', 0)).toBe('')
    expect(badgeOf('dot', 0)).toBe('')
  })
})
