import { describe, expect, it } from 'vitest'
import { mail } from '../../../test/fake-backend'
import { answeredBy, asTree, branches, lanesOf, tipsOf } from './branches'

// Anna asks, Jonas answers, Anna answers him; I answer Anna's first message, from Sent; Jonas and Anna each answer on.
const plans = mail({ messageId: '<plans>', snippet: 'plans' })
const venue = mail({ messageId: '<venue>', parents: ['<plans>'], snippet: 'venue' })
const book = mail({ messageId: '<book>', parents: ['<plans>', '<venue>'], snippet: 'book' })
const friday = mail({ folder: 'Sent', messageId: '<friday>', parents: ['<plans>'], snippet: 'friday' })
const deposit = mail({ messageId: '<deposit>', parents: ['<plans>', '<venue>', '<book>'], snippet: 'deposit' })
const agreed = mail({ messageId: '<agreed>', parents: ['<plans>', '<friday>'], snippet: 'agreed' })
const all = [plans, venue, book, friday, deposit, agreed]
const snippets = (list: { snippet: string }[]) => list.map((m) => m.snippet)

describe('branches', () => {
  it('knows what each message answers', () => {
    const answers = answeredBy(all)
    expect(all.map((m) => answers.get(m.id)?.snippet)).toEqual([undefined, 'plans', 'venue', 'plans', 'book', 'friday'])
  })

  it('answers the nearest message there is, where the one answered is elsewhere', () => {
    const inbox = all.filter((m) => m !== friday)
    expect(answeredBy(inbox).get(agreed.id)?.snippet).toBe('plans')
  })

  it('tells a branching conversation from one in a line', () => {
    expect(branches(all)).toBe(true)
    expect(branches([plans, venue, book, deposit])).toBe(false)
  })

  it('lays them out as a tree, replies under what they answer', () => {
    expect(asTree(all).map(({ message, depth }) => `${'  '.repeat(depth)}${message.snippet}`)).toEqual(['plans', '  venue', '    book', '      deposit', '  friday', '    agreed'])
  })

  it('puts a branch in a lane of its own', () => {
    const lanes = lanesOf(all)
    expect(all.map((m) => lanes.get(m.id))).toEqual([0, 0, 0, 1, 0, 1])
  })

  it('finds the newest message of each branch, newest first', () => {
    expect(snippets(tipsOf(all))).toEqual(['agreed', 'deposit'])
    expect(snippets(tipsOf([plans, venue, book]))).toEqual(['book'])
  })

  // Notifications such as ImmoScout's share a subject, which is all that puts them in one conversation; none names another.
  it('finds no branches among messages that answer nothing', () => {
    const one = mail({ messageId: '<one>', snippet: 'one' })
    const two = mail({ messageId: '<two>', snippet: 'two' })
    expect(tipsOf([one, two])).toEqual([])
  })

  it('keeps the message a draft answers as the tip of its branch', () => {
    const draft = mail({ messageId: '<d>', parents: ['<plans>', '<venue>'], snippet: 'draft', draft: true })
    expect(snippets(tipsOf([plans, venue, draft]))).toEqual(['venue'])
  })

  // Mail that names a later message as its parent, or whose Message-ID another has, makes a loop of answers.
  it('keeps every message when answers loop', () => {
    const a = mail({ messageId: '<a>', parents: ['<b>'], snippet: 'a' })
    const b = mail({ messageId: '<b>', parents: ['<a>'], snippet: 'b' })
    const c = mail({ messageId: '<c>', parents: ['<b>'], snippet: 'c' })
    expect(snippets(asTree([a, b, c]).map((n) => n.message)).sort()).toEqual(['a', 'b', 'c'])
    expect(tipsOf([a, b, c]).length).toBeGreaterThan(0)
    const twin = mail({ messageId: '<plans>', parents: ['<plans>'], snippet: 'twin' })
    expect(asTree([plans, twin])).toHaveLength(2)
  })
})
