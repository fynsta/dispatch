import { describe, expect, it } from 'vitest'
import { completions, recentOf, savedOf, savedShown, splitsIn, suggested, unreadIn, viewOf, wantsPeople, filterOf, withRecent } from './searches'
import type { SavedSearch } from '../../../server/api/settings.js'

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

  it('folds what is typed and what is saved alike: ß as ss, accents off', () => {
    const big: SavedSearch = { ...lunch, id: 's9', name: 'Größe Straße', query: 'from:jürgen' }
    expect(suggested([big, work], 'strasse')).toEqual([big])
    expect(suggested([big, work], 'JURGEN')).toEqual([big])
  })

  it('makes what a filter is for from a search, leaving out what no filter has', () => {
    expect(filterOf('from:anna subject:"Q3 report" has:attachment budget draft')).toEqual({
      when: { from: 'anna', subject: 'Q3 report', attachment: true, words: 'budget draft' },
      left: [],
    })
    expect(filterOf('is:unread -from:ben from:anna OR from:carl before:2026-01-01')).toEqual({
      when: { from: 'anna' },
      left: ['is:unread', '-from:ben', 'OR', 'from:carl', 'before:2026-01-01'],
    })
  })

  it('reads operators in any case, as search does, and has:attachments too', () => {
    expect(filterOf('FROM:anna Subject:Q3 HAS:Attachment')).toEqual({ when: { from: 'anna', subject: 'Q3', attachment: true }, left: [] })
    expect(filterOf('has:attachments')).toEqual({ when: { attachment: true }, left: [] })
    expect(filterOf('IS:unread')).toEqual({ when: {}, left: ['IS:unread'] })
  })

  it('completes the operator typed last, in place, keeping a - before it', () => {
    expect(completions('lunch ha', null).map((c) => c.text)).toEqual(['lunch has:attachment ', 'lunch has:task '])
    expect(completions('lunch has:t', null).map((c) => c.text)).toEqual(['lunch has:task '])
    expect(completions('in:s', null).map((c) => c.label)).toEqual(['in:sent', 'in:snoozed'])
    expect(completions('-fr', null)).toEqual([{ text: '-from:', label: '-from:', hint: 'Mail from someone' }])
    expect(completions('is:unread', null)).toEqual([])
    // Inside a "phrase" a word is no term: nothing completes it.
    expect(completions('"the is', null)).toEqual([])
    expect(completions('subject:"re fr', null)).toEqual([])
    expect(completions('"the is" fr', null).map((c) => c.label)).toEqual(['from:'])
    // Only what search reads: is:other went with the split into Important and Other; is:bulk finds that mail now.
    expect(completions('is:', null, 20).map((c) => c.label)).toEqual(['is:unread', 'is:read', 'is:starred', 'is:important', 'is:bulk'])
    expect(completions('lunch ', null)).toEqual([])
  })

  it('completes a person after from:, to:, cc: and with:, once the people are there', () => {
    const people = [
      { name: 'Ben Okafor', address: 'ben@example.com', weight: 9 },
      { name: 'Anna Schmidt', address: 'anna@example.com', weight: 5 },
    ]
    expect(wantsPeople('x to:an')).toBe(true)
    expect(wantsPeople('x subject:an')).toBe(false)
    expect(completions('to:an', null)).toEqual([])
    expect(completions('x TO:an', people)).toEqual([{ text: 'x to:anna@example.com ', label: 'to:anna@example.com', name: 'Anna Schmidt' }])
    expect(completions('from:', people).map((c) => c.label)).toEqual(['from:ben@example.com', 'from:anna@example.com'])
  })

  it('keeps recent searches newest first, once, and shows those that have what is typed but aren’t saved', () => {
    expect(withRecent(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c'])
    expect(withRecent(['1', '2', '3', '4', '5', '6', '7', '8'], 'new')).toHaveLength(8)
    expect(recentOf(['lunch', 'numbers', 'lunch menu'], '', [lunch])).toEqual(['numbers', 'lunch menu'])
    expect(recentOf(['lunch', 'numbers', 'lunch menu'], 'lun', [])).toEqual(['lunch', 'lunch menu'])
    expect(recentOf(['lunch'], 'lunch', [])).toEqual([])
  })
})

describe('splits of the inbox', () => {
  const team = { id: 's1', name: 'Team', query: 'from:team.example', split: true }
  const theirs = { id: 's2', name: 'Theirs', query: 'is:bulk', split: true, account: 'b' }
  const sent = { id: 's3', name: 'Sent', query: 'to:anna', split: true, account: 'a', folder: 'Sent' }
  const kept = { id: 's4', name: 'Kept', query: 'has:attachment' }
  const searches = [team, theirs, sent, kept]

  it('has the splits of an inbox, all accounts’ with every account’s', () => {
    expect(splitsIn(searches, {}).map((s) => s.id)).toEqual(['s1', 's2'])
    expect(splitsIn(searches, { account: 'a' }).map((s) => s.id)).toEqual(['s1'])
    expect(splitsIn(searches, { account: 'b' }).map((s) => s.id)).toEqual(['s1', 's2'])
    expect(splitsIn(searches, { account: 'a', folder: 'Sent' })).toEqual([])
    expect(splitsIn(searches, { role: 'sent' })).toEqual([])
    expect(splitsIn(searches, { account: 'feeds' })).toEqual([])
  })

  it('adds up what each account counts', () => {
    const counts = { a: { '': 2, s1: 3 }, b: { '': 1, s1: 0, s2: 4 } }
    expect(unreadIn(counts, {})).toBe(3)
    expect(unreadIn(counts, {}, 's2')).toBe(4)
    expect(unreadIn(counts, { account: 'a' }, 's1')).toBe(3)
    expect(unreadIn(counts, { account: 'a' }, 's2')).toBeUndefined()
    expect(unreadIn({}, {})).toBeUndefined()
  })

  it('counts an account no split touches by its whole inbox in All accounts', () => {
    // A split saved in account a's inbox only: b has none, so it counts no splits, and its mail is all in Inbox.
    const counts = { a: { '': 2, s1: 1 } }
    expect(unreadIn(counts, {}, '', { a: 3, b: 7 })).toBe(9)
    expect(unreadIn(counts, {}, 's1', { a: 3, b: 7 })).toBe(1)
    expect(unreadIn(counts, { account: 'a' }, '', { a: 3, b: 7 })).toBe(2)
  })
})
