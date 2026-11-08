import { describe, expect, it } from 'vitest'
import { inOrder, moved } from './order'

describe('inOrder', () => {
  it('puts what is in the order first, in it, and the rest after as it came', () => {
    expect(inOrder(['a', 'b', 'c', 'd'], (k) => k, ['c', 'a'])).toEqual(['c', 'a', 'b', 'd'])
    expect(inOrder(['a', 'b'], (k) => k)).toEqual(['a', 'b'])
  })
})

describe('moved', () => {
  it('moves a key to before or after another', () => {
    expect(moved(['a', 'b', 'c', 'd'], 'd', 'b', false)).toEqual(['a', 'd', 'b', 'c'])
    expect(moved(['a', 'b', 'c', 'd'], 'a', 'c', true)).toEqual(['b', 'c', 'a', 'd'])
    expect(moved(['a', 'b'], 'a', 'z', true)).toEqual(['a', 'b'])
  })
})
