import { expect, it } from 'vitest'
import { matchesIn } from '../find'
import { replaceOne } from './useFind'

it('replaces one match, with the caret after it', () => {
  const text = 'Monday and Monday'
  const { from, to, insert, select } = replaceOne(matchesIn(text, 'monday'), 1, 'Tuesday')
  expect(text.slice(0, from) + insert + text.slice(to)).toBe('Monday and Tuesday')
  expect(select).toEqual([18, 18])
})
