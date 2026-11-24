import { describe, expect, it } from 'vitest'
import { bareSubject, replySubject } from './subjects.ts'

describe('subject prefixes', () => {
  it('takes off every reply and forward prefix, in any language', () => {
    expect(bareSubject('Re: AW: Fwd: WG:  Dinner on Friday ')).toBe('Dinner on Friday')
    expect(bareSubject('SV: Re[2]: Offer')).toBe('Offer')
    expect(bareSubject('Report: March')).toBe('Report: March')
  })

  it('tells a reply from a subject that only starts with the letters', () => {
    expect(replySubject('Antwort: Termin')).toBe(true)
    expect(replySubject('Reply guy')).toBe(false)
  })
})
