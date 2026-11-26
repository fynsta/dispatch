import { describe, expect, it } from 'vitest'
import { defaultSendingAccountOf } from './sending.ts'

const added = [{ id: 'a' }, { id: 'b' }]

describe('defaultSendingAccountOf', () => {
  it('is the chosen account, else the first added', () => {
    expect(defaultSendingAccountOf(added, 'b')).toEqual({ id: 'b' })
    expect(defaultSendingAccountOf(added, undefined)).toEqual({ id: 'a' })
    expect(defaultSendingAccountOf(added, 'removed')).toEqual({ id: 'a' })
    expect(defaultSendingAccountOf([], 'b')).toBeUndefined()
  })
})
