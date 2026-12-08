import { describe, expect, it } from 'vitest'
import { fold, foldedWords, foldMap, has, hasWords, inNameOrder, variants } from './fold.ts'

describe('fold', () => {
  it('takes off case and accents, in any form of Unicode', () => {
    expect(fold('Ärger ÉCOLE')).toBe('arger ecole')
    expect(fold('Café')).toBe('cafe')
  })

  it('writes ß as ss, as the capital too', () => {
    expect(fold('Größe')).toBe('grosse')
    expect(fold('STRAẞE')).toBe('strasse')
  })

  it('writes letters without an accent as the ones they stand for', () => {
    expect(fold('Ærø Œuvre Łódź Đorđe Þór İstanbul ılık')).toBe('aero oeuvre lodz dorde thor istanbul ilik')
  })

  it('spells ligatures out', () => {
    expect(fold('ﬁnancial ﬂow ĳs')).toBe('financial flow ijs')
  })

  it('leaves nothing for nothing', () => {
    expect(fold(null)).toBe('')
    expect(fold(undefined)).toBe('')
  })
})

describe('foldMap', () => {
  it('gives where what a folded text holds was written', () => {
    const { text, from } = foldMap('Die Größe ist ﬁne')
    const at = text.indexOf('grosse')
    expect(from(at, at + 6)).toEqual([4, 9])
    const fine = text.indexOf('fine')
    expect(from(fine, fine + 4)).toEqual([14, 17])
  })

  it('takes an accent of its own along with its letter', () => {
    const { text, from } = foldMap('Café au lait')
    expect(text).toBe('cafe au lait')
    expect(from(0, 4)).toEqual([0, 5])
  })
})

describe('variants', () => {
  it('reads ae, oe and ue as ä, ö and ü', () => {
    expect(variants('Mueller')).toEqual(['mueller', 'muller'])
    expect(variants('Schönberg')).toEqual(['schonberg'])
  })

  it('does not take a short word for it', () => {
    expect(variants('Rue')).toEqual(['rue'])
  })
})

describe('has', () => {
  it('finds ß by ss and the other way about', () => {
    expect(has('Straße 4', 'strasse')).toBe(true)
    expect(has('Strasse 4', 'STRAßE')).toBe(true)
  })

  it('finds ü where ue was written, and ue where ü was', () => {
    expect(has('Herr Müller', 'mueller')).toBe(true)
    expect(has('Herr Mueller', 'müller')).toBe(true)
    expect(has('Herr Miller', 'mueller')).toBe(false)
  })
})

describe('hasWords', () => {
  it('finds every word, in any order', () => {
    expect(hasWords('Café Müller, Zürich', 'zurich cafe')).toBe(true)
    expect(hasWords('Café Müller', 'cafe bern')).toBe(false)
    expect(hasWords('Café Müller', '  ')).toBe(true)
  })
})

describe('foldedWords', () => {
  it('splits at anything but letters and digits', () => {
    expect(foldedWords('Frankfurt(Main)Hbf – Gleis 7')).toEqual(['frankfurt', 'main', 'hbf', 'gleis', '7'])
  })
})

describe('inNameOrder', () => {
  it('counts numbers by value and ignores case', () => {
    expect(['Project 10', 'project 2', 'Ärzte', 'Project 1'].sort(inNameOrder)).toEqual(['Ärzte', 'Project 1', 'project 2', 'Project 10'])
  })
})
