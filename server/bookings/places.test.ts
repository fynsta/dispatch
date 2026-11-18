import { describe, expect, it } from 'vitest'
import { guessesOf, placesOf } from './places.ts'

const likeliest = (name: string) => {
  const [first] = guessesOf(name)
  return first && [first.city, first.country, first.timeZone]
}

describe('guessesOf', () => {
  it('finds the city a station is named after, however the operator writes it', () => {
    expect(likeliest('München Hbf')).toEqual(['Munich', 'DE', 'Europe/Berlin'])
    expect(likeliest('Frankfurt(Main)Hbf')).toEqual(['Frankfurt am Main', 'DE', 'Europe/Berlin'])
    expect(likeliest('Wien Hbf')).toEqual(['Vienna', 'AT', 'Europe/Vienna'])
    expect(likeliest('Milano Centrale')).toEqual(['Milan', 'IT', 'Europe/Rome'])
    expect(likeliest('Mainz Hbf')).toEqual(['Mainz', 'DE', 'Europe/Berlin'])
    expect(likeliest('Hong Kong West Kowloon')).toEqual(['Hong Kong', 'HK', 'Asia/Hong_Kong'])
    expect(likeliest('Washington Union Station')?.[2]).toBe('America/New_York')
  })

  it('reads a Chinese station by its city, in pinyin with the side it lies on, or in characters', () => {
    expect(likeliest('Hangzhoudong')).toEqual(['Hangzhou', 'CN', 'Asia/Shanghai'])
    expect(likeliest('Shenzhenbei(Shenzhen North)')).toEqual(['Shenzhen', 'CN', 'Asia/Shanghai'])
    expect(likeliest('桂林西')?.[2]).toBe('Asia/Shanghai')
  })

  it('finds a station named after the airport it serves rather than its city', () => {
    expect(likeliest('Schiphol Airport')).toEqual(['Amsterdam', 'NL', 'Europe/Amsterdam'])
    expect(likeliest('Heathrow Terminal 5')?.[2]).toBe('Europe/London')
  })

  it('weighs cities that share a name by their people, a name in another language counting less', () => {
    const perth = guessesOf('Perth')
    expect(perth.map((g) => g.timeZone)).toEqual(['Australia/Perth', 'Europe/London'])
    expect(perth[0].weight).toBeGreaterThan(0.9)
    expect(likeliest('Monaco Monte Carlo')?.[2]).toBe('Europe/Monaco')
  })

  it('guesses nothing for a name holding no city, though some small town is called what stations are', () => {
    expect(guessesOf('Hauptbahnhof')).toEqual([])
    expect(guessesOf('Central Station')).toEqual([])
    expect(likeliest('Paris Gare de Lyon')?.[0]).toBe('Paris')
  })
})

describe('placesOf', () => {
  it('puts both ends on one clock where one end is surer, as a train seldom crosses a time zone', () => {
    const [from, to] = placesOf('Perth', 'Edinburgh Waverley')
    expect([from.timeZone, from.country, to.timeZone]).toEqual(['Europe/London', 'GB', 'Europe/London'])
  })

  it('keeps each end’s own clock when both are sure, as a train crossing a border may change it', () => {
    const [from, to] = placesOf('London St Pancras International', 'Paris Gare du Nord')
    expect([from.timeZone, to.timeZone]).toEqual(['Europe/London', 'Europe/Paris'])
  })

  it('gives an end that names no city the other end’s clock alone', () => {
    expect(placesOf('Hauptbahnhof', 'Mainz Hbf')).toEqual([{ timeZone: 'Europe/Berlin' }, expect.objectContaining({ city: 'Mainz' })])
  })
})
