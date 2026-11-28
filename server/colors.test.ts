import { describe, expect, it } from 'vitest'
import { COLORS, hexColor, accountHue, initialsOf, ownedColor } from './colors.ts'

const home = { id: 'a1' }

describe('colors', () => {
  it('colors an account with the hue picked for it', () => {
    expect(accountHue({ ...home, color: 7 })).toBe(7)
    expect(COLORS.map((c) => c.hue)).toContain(accountHue(home))
    expect(accountHue({ ...home, color: null })).toBe(accountHue(home))
    expect(new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id) => accountHue({ id }))).size).toBeGreaterThan(1)
  })

  it('colors a calendar or a list its own color, else its account’s', () => {
    expect(ownedColor({ color: '#123456', source: 'a1' }, [{ id: 'a1', color: 145 }])).toBe('#123456')
    expect(ownedColor({ color: null, source: 'a1' }, [{ id: 'a1', color: 145 }])).toBe('#3bce78')
    expect(ownedColor({ color: null, source: 'a1' }, [{ id: 'a1', color: 0 }])).toBe('#ce3b3b')
    expect(ownedColor({ color: null, source: 'a1' }, [home])).toMatch(/^#[0-9a-f]{6}$/)
    expect(ownedColor({ color: null, source: 'local' }, [home])).toBeNull()
  })

  it('reads a color as #rrggbb, without the alpha a server may add', () => {
    expect(hexColor('#1BADF8FF')).toBe('#1badf8')
    expect(hexColor('blue')).toBeNull()
    expect(hexColor(null)).toBeNull()
  })
})

describe('initials', () => {
  it('are a name’s first two words’ initials', () => {
    expect(initialsOf('Anna Schmidt')).toBe('AS')
    expect(initialsOf('J.R.R. Tolkien')).toBe('JT')
    expect(initialsOf('anna')).toBe('A')
    expect(initialsOf('jane.doe@example.com')).toBe('JD')
    expect(initialsOf('info@example.com')).toBe('I')
  })

  it('leave out an aside in brackets and the marks around a word', () => {
    expect(initialsOf('Wildfire (Google Docs)')).toBe('W')
    expect(initialsOf('Anna Schmidt [Work]')).toBe('AS')
    expect(initialsOf('"Jane" Doe')).toBe('JD')
    expect(initialsOf('(Team)')).toBe('T')
  })
})
