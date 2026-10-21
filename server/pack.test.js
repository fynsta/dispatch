import { describe, expect, it } from 'vitest'
import { pack } from './mail.js'

describe('pack', () => {
  it('writes runs of UIDs as ranges, in order and once each', () => {
    expect(pack([7, 1, 2, 3, 3, 9, 10])).toBe('1:3,7,9:10')
    expect(pack([4])).toBe('4')
    expect(pack([])).toBe('')
  })
})
