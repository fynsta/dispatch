import { describe, expect, it } from 'vitest'
import { corrected, MANY_RECIPIENTS, nudgeFor, oneEditApart, typoOf, without, type Answering } from './nudges'

const own = ['fynn@firma.de']
const none = new Set<string>()
const people = (names: string[]) => names.map((n) => `${n}@firma.de`)
const answering = (extra: Partial<Answering> = {}): Answering => ({ sender: 'Anna <anna@firma.de>', people: people(['anna', 'fynn']), ...extra })
const contacts = [
  { name: 'Lena', address: 'lena.vogel@firma.de', weight: 12 },
  { name: 'Rare', address: 'rarely@firma.de', weight: 1 },
]

describe('oneEditApart', () => {
  it('finds a letter inserted, left out, changed or swapped', () => {
    expect(oneEditApart('anna', 'ana')).toBe(true)
    expect(oneEditApart('anna', 'annna')).toBe(true)
    expect(oneEditApart('anna', 'anne')).toBe(true)
    expect(oneEditApart('anna', 'anan')).toBe(true)
  })
  it('does not find what is the same or further apart', () => {
    expect(oneEditApart('anna', 'anna')).toBe(false)
    expect(oneEditApart('anna', 'anja2')).toBe(false)
    expect(oneEditApart('anna', 'bob')).toBe(false)
  })
})

describe('typoOf', () => {
  it('corrects a common domain slip', () => {
    expect(typoOf('lena@gmial.com', [])).toBe('lena@gmail.com')
  })
  it('suggests an often written-to address one letter off, on the same domain', () => {
    expect(typoOf('lena.vogl@firma.de', contacts)).toBe('lena.vogel@firma.de')
  })
  it('leaves a known address, another domain, a rarely written-to contact and a short name alone', () => {
    expect(typoOf('lena.vogel@firma.de', contacts)).toBeUndefined()
    expect(typoOf('lena.vogl@other.de', contacts)).toBeUndefined()
    expect(typoOf('rarely@firma.de', contacts)).toBeUndefined()
    expect(typoOf('rarel@firma.de', contacts)).toBeUndefined()
    expect(typoOf('len@firma.de', [{ name: '', address: 'len2@firma.de', weight: 30 }])).toBeUndefined()
  })
})

describe('nudgeFor', () => {
  const reply = (to: string, cc: string, extra: Partial<Parameters<typeof nudgeFor>[0]> = {}) => ({ to, cc, bcc: '', inReplyTo: '<a@x>', answering: answering(), ...extra })
  const ask = (draft: Parameters<typeof nudgeFor>[0], waived = none) => nudgeFor(draft, { own, contacts, waived })
  const many = people(Array.from({ length: MANY_RECIPIENTS }, (_, i) => `p${i}`))

  it('asks before a reply to all reaches many', () => {
    expect(ask(reply(many[0], many.slice(1).join(', ')))).toEqual({ about: 'many', count: MANY_RECIPIENTS })
  })
  it('does not ask below the limit, without Cc, or for a message that answers nothing', () => {
    expect(ask(reply(many[0], many.slice(1, -1).join(', ')))).toBeUndefined()
    expect(ask(reply(many.join(', '), ''))).toBeUndefined()
    expect(ask(reply(many[0], many.slice(1).join(', '), { inReplyTo: undefined, answering: undefined }))).toBeUndefined()
  })
  it('asks before a reply reaches the list it came through', () => {
    const list = { name: 'Dev list', addresses: ['dev@lists.firma.de'] }
    expect(ask(reply('dev@lists.firma.de', '', { answering: answering({ list }) }))).toEqual({ about: 'list', name: 'Dev list' })
    expect(ask(reply('Anna <anna@firma.de>', '', { answering: answering({ list }) }))).toBeUndefined()
  })
  it('suggests the address meant for one that looks mistyped', () => {
    expect(ask({ to: 'lena.vogl@firma.de', cc: '', bcc: '' })).toEqual({ about: 'typo', typed: 'lena.vogl@firma.de', suggestion: 'lena.vogel@firma.de' })
  })
  it('does not call an address mistyped when its suggestion is in already, or it was in the message answered', () => {
    expect(ask({ to: 'lena.vogl@firma.de, lena.vogel@firma.de', cc: '', bcc: '' })).toBeUndefined()
    expect(ask(reply('lena.vogl@firma.de', '', { answering: answering({ people: ['lena.vogl@firma.de'] }) }))).toBeUndefined()
  })
  it('names an outsider added to a thread of the company’s own', () => {
    expect(ask(reply('anna@firma.de', 'Ben <ben@extern.com>'))).toEqual({ about: 'external', addresses: ['ben@extern.com'] })
  })
  it('lets outsiders who were in the thread, or a thread with outsiders, or a webmail address, be', () => {
    expect(ask(reply('anna@firma.de', 'ben@extern.com', { answering: answering({ people: [...people(['anna']), 'ben@extern.com'] }) }))).toBeUndefined()
    expect(nudgeFor(reply('ben@extern.com', 'carl@other.com', { answering: answering({ people: ['ben@extern.com', 'fynn@firma.de'] }) }), { own, contacts, waived: none })).toBeUndefined()
    expect(nudgeFor(reply('x@y.com', ''), { own: ['me@gmail.com'], contacts, waived: none })).toBeUndefined()
  })
  it('asks about each thing once', () => {
    const draft = reply('anna@firma.de', 'Ben <ben@extern.com>')
    expect(ask(draft, new Set(['external']))).toBeUndefined()
  })
})

describe('without and corrected', () => {
  it('take an address out, or change it, keeping names', () => {
    expect(without('Anna <anna@firma.de>, ben@x.com', ['ben@x.com'])).toBe('Anna <anna@firma.de>')
    expect(corrected('Lena <lena.vogl@firma.de>, ben@x.com', 'lena.vogl@firma.de', 'lena.vogel@firma.de')).toBe('Lena <lena.vogel@firma.de>, ben@x.com')
  })
})
