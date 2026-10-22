import { describe, expect, it } from 'vitest'
import { savedOf, savedShown, suggested, viewOf, whenOf } from './searches'

const lunch = { id: 's1', name: 'Lunch', query: 'lunch' }
const work = { id: 's2', name: 'From Ben at work', query: 'from:ben', account: 'a2', folder: 'Archive' }

describe('saved searches', () => {
  it('finds the one shown by what is searched for, and where', () => {
    expect(savedShown([lunch, work], {}, 'lunch')).toBe(lunch)
    expect(savedShown([lunch, work], { account: 'a1' }, 'lunch')).toBeUndefined()
    expect(savedShown([lunch, work], { account: 'a2', folder: 'Archive' }, 'from:ben')).toBe(work)
    expect(savedShown([lunch, work], {}, '')).toBeUndefined()
  })

  it('keeps the parts of the view a search was saved in, with an ID none has', () => {
    expect(savedOf([lunch, work], 'Big', 'larger:5M', { role: 'sent' })).toEqual({ id: 's3', name: 'Big', query: 'larger:5M', role: 'sent' })
    expect(savedOf([{ ...lunch, id: 's2' }], 'Again', 'x', {}).id).toBe('s3')
    expect(viewOf(work)).toEqual({ account: 'a2', folder: 'Archive', role: undefined })
  })

  it('suggests those whose name or words have what is typed, but the one shown', () => {
    expect(suggested([lunch, work], '')).toEqual([lunch, work])
    expect(suggested([lunch, work], 'BEN')).toEqual([work])
    expect(suggested([lunch, work], 'lun', 's1')).toEqual([])
  })

  it('makes what a filter is for from a search, leaving out what no filter has', () => {
    expect(whenOf('from:anna subject:"Q3 report" has:attachment budget draft')).toEqual({
      when: { from: 'anna', subject: 'Q3 report', attachment: true, words: 'budget draft' },
      left: [],
    })
    expect(whenOf('is:unread -from:ben from:anna OR from:carl before:2026-01-01')).toEqual({
      when: { from: 'anna' },
      left: ['is:unread', '-from:ben', 'OR', 'from:carl', 'before:2026-01-01'],
    })
  })
})
