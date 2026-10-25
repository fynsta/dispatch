import { describe, expect, it } from 'vitest'
import { writing } from './write.js'

const me = { name: 'Me', email: 'me@example.com' }

describe('write with AI', () => {
  it('shows a reply the plain-text mail it answers, without the > before each line', () => {
    const { prompt } = writing({ replying: true, original: 'On Mon, Anna wrote:\n> Can we meet on Thursday?\n>\n> Anna', subject: 'Re: Lunch' }, me)
    expect(prompt).toContain('<mail>\nOn Mon, Anna wrote:\nCan we meet on Thursday?\n\nAnna\n</mail>')
    expect(prompt).toContain('Write a reply to the last message in <mail>.')
  })

  it('prefers the HTML a reply quotes to the text', () => {
    const { prompt } = writing({ replying: true, quote: '<p>From the HTML</p>', original: 'From the text' }, me)
    expect(prompt).toContain('From the HTML')
    expect(prompt).not.toContain('From the text')
  })
})
