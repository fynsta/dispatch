import { describe, expect, it } from 'vitest'
import { fixed, MANY_RECIPIENTS, nudgesFor, typoOf, type Answering } from './nudges'
import { ownBy } from '../../../server/text/addresses.ts'

const me = 'mila@firma.de'
const own = { from: me, isOwn: ownBy([me]) }
const people = (names: string[]) => names.map((n) => `${n}@firma.de`)
const answering = (extra: Partial<Answering> = {}): Answering => ({ sender: 'Anna <anna@firma.de>', people: people(['anna', 'mila']), ...extra })
const contacts = [
  { name: 'Lena', address: 'lena.vogel@firma.de', weight: 12, yours: [me] },
  { name: 'Rare', address: 'rarely@firma.de', weight: 1, yours: [me] },
  { name: 'Ole', address: 'ole@web.de', weight: 6, yours: ['mila@privat.de'] },
  { name: 'Ida', address: 'ida@web.de', weight: 9, yours: ['mila@privat.de', me] },
  { name: 'Saved', address: 'saved@web.de', weight: 0, yours: [] },
]

describe('typoOf', () => {
  it('corrects a common domain slip', () => {
    expect(typoOf('lena@gmial.com', [])).toBe('lena@gmail.com')
  })
  it('suggests an often written-to address one letter off', () => {
    expect(typoOf('lena.vogl@firma.de', contacts)).toBe('lena.vogel@firma.de')
  })
  it('leaves known and unlikely addresses alone', () => {
    expect(typoOf('lena.vogel@firma.de', contacts)).toBeUndefined()
    expect(typoOf('lena.vogl@other.de', contacts)).toBeUndefined()
    expect(typoOf('rarely@firma.de', contacts)).toBeUndefined()
    expect(typoOf('rarel@firma.de', contacts)).toBeUndefined()
    expect(typoOf('len@firma.de', [{ name: '', address: 'len2@firma.de', weight: 30, yours: [] }])).toBeUndefined()
  })
})

describe('nudgesFor', () => {
  const reply = (to: string, cc: string, extra: Partial<Parameters<typeof nudgesFor>[0]> = {}) => ({ to, cc, bcc: '', inReplyTo: '<a@x>', answering: answering(), ...extra })
  const ask = (draft: Parameters<typeof nudgesFor>[0]) => nudgesFor(draft, { ...own, contacts })
  const many = people(Array.from({ length: MANY_RECIPIENTS }, (_, i) => `p${i}`))

  it('asks before a reply to all reaches many', () => {
    expect(ask(reply(many[0], many.slice(1).join(', ')))).toEqual([{ about: 'many', count: MANY_RECIPIENTS }])
  })
  it('does not ask below the limit', () => {
    expect(ask(reply(many[0], many.slice(1, -1).join(', ')))).toEqual([])
    expect(ask(reply(many.join(', '), ''))).toEqual([])
    expect(ask(reply(many[0], many.slice(1).join(', '), { inReplyTo: undefined, answering: undefined }))).toEqual([])
  })
  it('asks before a reply reaches the list it came through', () => {
    const list = { name: 'Dev list', addresses: ['dev@lists.firma.de'] }
    expect(ask(reply('dev@lists.firma.de', '', { answering: answering({ list }) }))).toEqual([{ about: 'list', name: 'Dev list' }])
    expect(ask(reply('Anna <anna@firma.de>', '', { answering: answering({ list }) }))).toEqual([])
  })
  it('suggests the address meant for one that looks mistyped', () => {
    expect(ask({ to: 'lena.vogl@firma.de', cc: '', bcc: '' })).toEqual([{ about: 'typo', typed: 'lena.vogl@firma.de', suggestion: 'lena.vogel@firma.de' }])
  })
  it('does not call an address mistyped once its suggestion is in', () => {
    expect(ask({ to: 'lena.vogl@firma.de, lena.vogel@firma.de', cc: '', bcc: '' })).toEqual([])
    expect(ask(reply('lena.vogl@firma.de', '', { answering: answering({ people: ['lena.vogl@firma.de'] }) }))).toEqual([])
  })
  it('names whom you have only written to from another address of yours', () => {
    expect(ask({ to: 'Ole <ole@web.de>, lena.vogel@firma.de', cc: '', bcc: '' })).toEqual([{ about: 'from', sending: me, people: ['ole@web.de'], usual: 'mila@privat.de' }])
  })
  it('lets be whom you have written to from this address, or not at all', () => {
    expect(ask({ to: 'ida@web.de, saved@web.de, new@web.de', cc: '', bcc: '' })).toEqual([])
    expect(nudgesFor({ to: 'ole@web.de', cc: '', bcc: '' }, { from: 'Mila@Privat.de', isOwn: ownBy([me, 'mila@privat.de']), contacts })).toEqual([])
  })
  it('names an outsider added to a thread of the company’s own', () => {
    expect(ask(reply('anna@firma.de', 'Ben <ben@extern.com>'))).toEqual([{ about: 'external', addresses: ['ben@extern.com'] }])
  })
  it('lets outsiders already in the thread be', () => {
    expect(ask(reply('anna@firma.de', 'ben@extern.com', { answering: answering({ people: [...people(['anna']), 'ben@extern.com'] }) }))).toEqual([])
    expect(ask(reply('ben@extern.com', 'carl@other.com', { answering: answering({ people: ['ben@extern.com', me] }) }))).toEqual([])
    expect(nudgesFor(reply('x@y.com', ''), { from: 'me@gmail.com', isOwn: ownBy(['me@gmail.com']), contacts })).toEqual([])
  })
  it('names everything that applies', () => {
    const draft = reply(many[0], [...many.slice(1), 'Ben <ben@extern.com>'].join(', '))
    expect(ask(draft).map((nudge) => nudge.about)).toEqual(['many', 'external'])
  })
})

describe('a mistyped address put right', () => {
  const corrected = (to: string) => fixed({ to, cc: '', bcc: '' }, { about: 'typo', typed: 'lena.vogl@firma.de', suggestion: 'lena.vogel@firma.de' })?.to
  it('keeps names', () => {
    expect(corrected('Lena <lena.vogl@firma.de>, ben@x.com')).toBe('Lena <lena.vogel@firma.de>, ben@x.com')
    expect(corrected('lena.vogl@firma.de')).toBe('lena.vogel@firma.de')
  })
  it('drops a name that was only the wrong address', () => {
    expect(corrected('lena.vogl@firma.de <lena.vogl@firma.de>')).toBe('lena.vogel@firma.de')
  })
})

describe('the organisation', () => {
  it('counts a colleague at a subdomain as inside', () => {
    const draft = { to: 'anna@firma.de', cc: 'bo@eu.firma.de', bcc: '', inReplyTo: '<a@x>', answering: answering() }
    expect(nudgesFor(draft, { ...own, contacts })).toEqual([])
  })
})

describe('fixed', () => {
  const list = { name: 'Dev', addresses: ['dev@lists.firma.de'] }

  it('replies to the sender alone, keeping Bcc', () => {
    expect(fixed({ to: 'anna@firma.de', cc: 'a@firma.de, b@firma.de', bcc: 'me@firma.de', answering: answering() }, { about: 'many', count: 9 })).toEqual({ to: 'Anna <anna@firma.de>', cc: '', bcc: 'me@firma.de' })
  })
  it('offers nothing for many with no sender to reply to', () => {
    expect(fixed({ to: 'a@firma.de', cc: 'b@firma.de', bcc: '', answering: answering({ sender: '' }) }, { about: 'many', count: 9 })).toBeUndefined()
  })
  it('takes the list out, keeping whoever else was added', () => {
    expect(fixed({ to: 'dev@lists.firma.de', cc: 'Ben <ben@firma.de>', bcc: '', answering: answering({ list }) }, { about: 'list', name: 'Dev' })).toEqual({ to: '', cc: 'Ben <ben@firma.de>', bcc: '' })
  })
  it('puts the sender in where the list was all it went to', () => {
    expect(fixed({ to: 'Dev <dev@lists.firma.de>', cc: '', bcc: '', answering: answering({ list }) }, { about: 'list', name: 'Dev' })).toEqual({ to: 'Anna <anna@firma.de>', cc: '', bcc: '' })
  })
  it('offers nothing for a list that sends as itself', () => {
    expect(fixed({ to: 'dev@lists.firma.de', cc: '', bcc: '', answering: answering({ list, sender: '' }) }, { about: 'list', name: 'Dev' })).toBeUndefined()
  })
  it('puts the address meant in and takes outsiders out', () => {
    expect(fixed({ to: 'lena.vogl@firma.de', cc: '', bcc: 'x <lena.vogl@firma.de>' }, { about: 'typo', typed: 'lena.vogl@firma.de', suggestion: 'lena.vogel@firma.de' })).toEqual({ to: 'lena.vogel@firma.de', cc: '', bcc: 'x <lena.vogel@firma.de>' })
    expect(fixed({ to: 'anna@firma.de', cc: 'ben@extern.com', bcc: 'carl@extern.com' }, { about: 'external', addresses: ['ben@extern.com', 'carl@extern.com'] })).toEqual({ to: 'anna@firma.de', cc: '', bcc: '' })
  })
})
