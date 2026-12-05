import { expect, it } from 'vitest'
import { askable } from './invited.ts'

const invite = { method: 'REQUEST', organizer: { name: 'Anna', address: 'anna@example.com' }, cancelled: false }

it('asks only of an invitation whose organizer can be written to', () => {
  expect(askable(invite)).toBe(true)
  expect(askable({ ...invite, organizer: { name: 'Anna' } })).toBe(false)
  expect(askable({ ...invite, cancelled: true })).toBe(false)
  expect(askable({ ...invite, method: 'REPLY' })).toBe(false)
})
