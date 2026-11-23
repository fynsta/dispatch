import { describe, expect, it } from 'vitest'
import { describeFilter } from './filterwords.ts'
import { t } from '../text/words.ts'

describe('describeFilter', () => {
  it('says what a filter takes and does', () => {
    expect(describeFilter({ when: { to: 'team', attachment: true }, then: { archive: true, star: true } }, t)).toBe('Mail to team, with attachments → archive, star')
  })

  it('names the folder as it is told', () => {
    expect(describeFilter({ when: { from: 'news' }, then: { folder: 'INBOX/Later' } }, t, (path) => path.split('/').at(-1) as string)).toBe('Mail from news → move to Later')
  })

  it('says a block is for those addresses alone', () => {
    expect(describeFilter({ when: { senders: ['anne@company.com', 'ben@company.com'] }, then: { spam: true } }, t)).toBe('Mail from anne@company.com, ben@company.com only → mark as spam')
  })
})
