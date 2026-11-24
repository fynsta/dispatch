import { describe, expect, it } from 'vitest'
import { dispatchLink, queryOf } from './dispatchLinks.ts'

describe('queryOf', () => {
  it('builds a query without the parameters left out or empty', () => {
    expect(queryOf({ account: 'a', folder: undefined, label: '', uid: 7, q: 'a b&c' })).toBe('account=a&uid=7&q=a+b%26c')
    expect(queryOf({})).toBe('')
  })
})

describe('dispatchLink', () => {
  it('writes the params that are set', () => {
    expect(dispatchLink('message', { id: '<a@b>', account: undefined })).toBe('dispatch://message?id=%3Ca%40b%3E')
    expect(dispatchLink('people')).toBe('dispatch://people')
  })
})
