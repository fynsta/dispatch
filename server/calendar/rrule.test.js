import { describe, expect, it } from 'vitest'
import { ruleOfParts, ruleParts } from './rrule.js'

describe('a rule', () => {
  it('is read into its parts in capitals, in its order, whatever case, spaces or empty parts it came with', () => {
    expect(ruleParts('RRULE:freq=weekly; byday=mo,we ;;Interval=2;')).toEqual({ FREQ: 'WEEKLY', BYDAY: 'MO,WE', INTERVAL: '2' })
    expect(Object.keys(ruleParts('UNTIL=20261231T235959Z;FREQ=DAILY'))).toEqual(['UNTIL', 'FREQ'])
  })

  it('keeps a part with no value, or one with more than one =, for a check to refuse', () => {
    expect(ruleParts('FREQ=DAILY;GARBAGE;COUNT=1=2')).toEqual({ FREQ: 'DAILY', GARBAGE: '', COUNT: '1=2' })
  })

  it('reads nothing as no parts', () => {
    expect(ruleParts('')).toEqual({})
    expect(ruleParts(null)).toEqual({})
  })

  it('is written back from its parts as it was read', () => {
    const rule = 'FREQ=MONTHLY;BYDAY=-1FR;UNTIL=20270101'
    expect(ruleOfParts(ruleParts(rule))).toBe(rule)
  })
})
