import { describe, expect, it } from 'vitest'
import { describeFilter, filterOf } from './filterwords.ts'
import { either, t } from '../text/words.ts'

const words = { t, either }

describe('describeFilter', () => {
  it('says what a filter takes and does', () => {
    expect(describeFilter({ when: { to: 'team', attachment: true }, then: { archive: true, star: true } }, words)).toBe('Mail to team, with attachments → archive, star')
  })

  it('names the folder as it is told', () => {
    expect(describeFilter({ when: { from: 'news' }, then: { folder: 'INBOX/Later' } }, words, (path) => path.split('/').at(-1) as string)).toBe('Mail from news → move to Later')
  })

  it('says what mail must not have, the search it matches and the label it adds', () => {
    expect(describeFilter({ when: { search: 'from:anna OR from:carl', unless: 'draft' }, then: { label: 'Receipts' } }, words)).toBe('Mail matching “from:anna OR from:carl”, without “draft” → label Receipts')
  })

  it('says a block is for any of those addresses alone', () => {
    expect(describeFilter({ when: { senders: ['anne@company.com', 'ben@company.com'] }, then: { spam: true } }, words)).toBe('Mail from anne@company.com or ben@company.com only → mark as spam')
  })
})

describe('filterOf', () => {
  it('makes a filter’s fields from a search, leaving out what a filter can’t hold', () => {
    expect(filterOf('from:anna subject:"Q3 report" has:attachment budget "first draft"')).toEqual({
      when: { from: 'anna', subject: 'Q3 report', attachment: true, words: 'budget "first draft"' },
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

  it('takes words a search leaves out as what mail must not have', () => {
    expect(filterOf('budget -draft -"old copy" -from:ben')).toEqual({ when: { words: 'budget', unless: 'draft "old copy"' }, left: ['-from:ben'] })
  })

  it('takes a whole search where the host filters by one, but not where mail is or tasks', () => {
    expect(filterOf('from:anna OR from:carl -invoice is:unread in:inbox has:task', { whole: true })).toEqual({ when: { search: 'from:anna OR from:carl -invoice is:unread' }, left: ['in:inbox', 'has:task'] })
    expect(filterOf('in:sent OR budget is:done', { whole: true })).toEqual({ when: { search: 'budget' }, left: ['in:sent', 'is:done'] })
  })
})
