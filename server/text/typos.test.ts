import { describe, expect, it } from 'vitest'
import { oneEditApart } from './typos.ts'

describe('oneEditApart', () => {
  it('finds a letter inserted, left out, changed or swapped', () => {
    expect(oneEditApart('anna', 'ana')).toBe(true)
    expect(oneEditApart('anna', 'annna')).toBe(true)
    expect(oneEditApart('anna', 'anne')).toBe(true)
    expect(oneEditApart('anna', 'anan')).toBe(true)
  })
  it('does not find what is the same or further apart', () => {
    expect(oneEditApart('anna', 'anna')).toBe(false)
    expect(oneEditApart('anna', 'anja2')).toBe(false)
    expect(oneEditApart('anna', 'bob')).toBe(false)
  })
})
