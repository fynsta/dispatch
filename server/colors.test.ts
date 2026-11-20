import { describe, expect, it } from 'vitest'
import { calendarColor, COLORS, hexColor, hueOf, initialsOf, listColor } from './colors.ts'

const home = { id: 'a1' }

describe('colors', () => {
  it('colors an account with the hue picked for it', () => {
    expect(hueOf({ ...home, color: 7 })).toBe(7)
    expect(COLORS.map((c) => c.hue)).toContain(hueOf(home))
    expect(hueOf({ ...home, color: null })).toBe(hueOf(home))
    expect(new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id) => hueOf({ id }))).size).toBeGreaterThan(1)
  })

  it('colors a calendar or a list its own color, else its account’s', () => {
    expect(calendarColor({ color: '#123456', source: 'a1' }, [{ id: 'a1', color: 145 }])).toBe('#123456')
    expect(calendarColor({ color: null, source: 'a1' }, [{ id: 'a1', color: 145 }])).toBe('hsl(145 65% 50%)')
    expect(calendarColor({ color: null, source: 'a1' }, [{ id: 'a1' }])).toBeNull()
    expect(listColor({ color: null, source: 'a1' }, [{ id: 'a1', color: 145 }])).toBe('hsl(145 55% 55%)')
    expect(listColor({ color: null, source: 'local' }, [{ id: 'a1' }])).toBeNull()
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
