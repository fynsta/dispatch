import { expect, it } from 'vitest'
import { matchesIn } from '../find'
import { replaceOne } from './useFind'

it('replaces one match', () => {
  const text = 'Monday and Monday'
  const { from, to, insert } = replaceOne(matchesIn(text, 'monday'), 1, 'Tuesday')
  expect(text.slice(0, from) + insert + text.slice(to)).toBe('Monday and Tuesday')
})
