import { describe, expect, it } from 'vitest'
import { completions, wantsPeople } from './completions'

describe('completing a search', () => {
  it('completes the operator typed last', () => {
    expect(completions('lunch ha', null).map((c) => c.text)).toEqual(['lunch has:attachment ', 'lunch has:task '])
    expect(completions('lunch has:t', null).map((c) => c.text)).toEqual(['lunch has:task '])
    expect(completions('in:s', null).map((c) => c.label)).toEqual(['in:sent', 'in:snoozed', 'in:spam'])
    expect(completions('-fr', null)).toEqual([
      { text: '-from:', label: '-from:', hint: 'Mail from someone' },
      { text: '-from:vip ', label: '-from:vip', hint: 'Mail from your VIPs' },
    ])
    expect(completions('is:unread', null)).toEqual([])
    expect(completions('"the is', null)).toEqual([])
    expect(completions('subject:"re fr', null)).toEqual([])
    expect(completions('"the is" fr', null).map((c) => c.label)).toEqual(['from:', 'from:vip'])
    expect(completions('is:', null, 20).map((c) => c.label)).toEqual(['is:unread', 'is:read', 'is:starred', 'is:important', 'is:bulk', 'is:done', 'is:open'])
    expect(completions('tit', null).map((c) => c.label)).toEqual(['title:'])
    expect(completions('lunch ', null)).toEqual([])
  })

  it('completes a person only after an operator that takes one', () => {
    const people = [
      { name: 'Ben Okafor', address: 'ben@example.com', weight: 9, yours: [] },
      { name: 'Anna Schmidt', address: 'anna@example.com', weight: 5, yours: [] },
    ]
    expect(wantsPeople('x to:an')).toBe(true)
    expect(wantsPeople('x -to:an')).toBe(true)
    expect(wantsPeople('x subject:an')).toBe(false)
    expect(completions('to:an', null)).toEqual([])
    expect(completions('x TO:an', people)).toEqual([{ text: 'x to:anna@example.com ', label: 'to:anna@example.com', name: 'Anna Schmidt' }])
    expect(completions('from:', people).map((c) => c.label)).toEqual(['from:ben@example.com', 'from:anna@example.com'])
  })

  it('offers no person already typed in full', () => {
    expect(completions('with:anna@example.com', [{ name: 'Anna Schmidt', address: 'anna@example.com', weight: 5, yours: [] }])).toEqual([])
  })
})
