import { describe, expect, it } from 'vitest'
import { stepped } from './listKeys'

describe('↑ and ↓ through a list', () => {
  it('stop at a picker’s ends', () => {
    expect(stepped(2, 1, 3)).toBe(2)
    expect(stepped(0, -1, 3)).toBe(0)
    expect(stepped(1, 1, 3)).toBe(2)
  })

  it('go round suggestions', () => {
    expect(stepped(2, 1, 3, { wrap: true })).toBe(0)
    expect(stepped(0, -1, 3, { wrap: true })).toBe(2)
  })

  it('stop at the field above a list that starts with nothing picked', () => {
    expect(stepped(0, -1, 3, { field: true })).toBe(-1)
    expect(stepped(-1, -1, 3, { field: true })).toBe(-1)
    expect(stepped(2, 1, 3, { wrap: true, field: true })).toBe(-1)
    expect(stepped(-1, -1, 3, { wrap: true, field: true })).toBe(2)
  })
})
