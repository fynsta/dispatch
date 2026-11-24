import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { staysIn } from './hotels.ts'

const dir = new URL('../../test/hotels/', import.meta.url)
const mails = readdirSync(dir)
  .filter((file) => file.endsWith('.json'))
  .map((file) => file.slice(0, -'.json'.length))

describe('staysIn, on real mail', () => {
  it.each(mails)('%s', (name) => {
    const { subject, sent, hotels, cancelled = [] } = JSON.parse(readFileSync(new URL(`${name}.json`, dir), 'utf8'))
    const html = readFileSync(new URL(`${name}.html`, dir), 'utf8')
    const stays = staysIn({ html, subject, date: sent })
    expect([stays.booked, stays.cancelled]).toEqual([hotels, cancelled])
  })

  const flights = new URL('../../test/flights/', import.meta.url)
  it.each(readdirSync(flights).filter((file) => file.endsWith('.html')))('%s books no stay', (file) => {
    const { subject, sent } = JSON.parse(readFileSync(new URL(file.replace(/\.html$/, '.json'), flights), 'utf8'))
    expect(staysIn({ html: readFileSync(new URL(file, flights), 'utf8'), subject, date: sent }).booked).toEqual([])
  })
})
