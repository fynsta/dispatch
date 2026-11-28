import { describe, expect, it } from 'vitest'
import { accountPictogram } from './pictograms.ts'

describe('accountPictogram', () => {
  it('guesses from the address until one is picked', () => {
    expect(accountPictogram({ email: 'anna@gmail.com' })).toBe('home')
    expect(accountPictogram({ email: 'anna@gmx.de' })).toBe('home')
    expect(accountPictogram({ email: 'anna@example-startup.de' })).toBe('work')
    expect(accountPictogram({ email: 'anna@uni-example.de' })).toBe('work')
    expect(accountPictogram({ email: 'anna@example.edu' })).toBe('study')
    expect(accountPictogram({ email: 'anna@cs.example.ac.uk' })).toBe('study')
    expect(accountPictogram({ email: 'anna@example.edu.au' })).toBe('study')
    expect(accountPictogram({ email: 'anna@example.education' })).toBe('work')
    expect(accountPictogram({ email: 'anna@gmail.com', pictogram: 'rocket' })).toBe('rocket')
  })
})
