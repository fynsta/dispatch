import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { appointmentsOf, restaurantsOf, ticketsOf } from './reservations.ts'

/*
 * Mail that books a table (test/restaurants/), a ticket (test/tickets/) or an appointment (test/appointments/), as
 * OpenTable, Resy, TheFork, Ticketmaster, Eventim, DICE, Doctolib and a shop send it, with what each reader finds in it
 * (<name>.json): their layouts, labels and markup as they send them, with made-up people, places and numbers. A
 * cancellation, a presale's advert and a reminder to book book none; nor does the other kinds' mail, or any flight's,
 * stay's or train's.
 */

const read = (folder) => {
  const dir = new URL(`../../test/${folder}/`, import.meta.url)
  return readdirSync(dir)
    .filter((file) => file.endsWith('.json'))
    .map((file) => {
      const name = file.slice(0, -'.json'.length)
      return { name: `${folder}/${name}`, html: readFileSync(new URL(`${name}.html`, dir), 'utf8'), ...JSON.parse(readFileSync(new URL(file, dir), 'utf8')) }
    })
}
const kinds = { restaurants: restaurantsOf, tickets: ticketsOf, appointments: appointmentsOf }

describe('a ticket’s name', () => {
  it('is not who the ticket is shown to, as a rail ticket’s mail says to show it to the inspector', () => {
    const text = [
      'Thank you for your purchase. Your ticket(s) is/are shown below:',
      'Ticket 1',
      'Lovelace Ada',
      '10.12.1990',
      'Zone Extension Ticket',
      'Valid:',
      '04.10.2026 13:30 -',
      '04.10.2026 15:30',
      'Reference no.:',
      '730118204455',
      'Order no.:',
      '412006637190',
      'You can show your ticket to the inspector on your mobile device or print it out and bring it with you.',
    ].join('\n')
    expect(ticketsOf({ text, subject: 'Your online purchase', date: '2026-10-04T11:21:39Z' })).toEqual([])
  })
})

describe.each(Object.entries(kinds))('%s, on real-world mail', (kind, readOf) => {
  it.each(read(kind).map((m) => [m.name, m]))('%s', (_, { html, subject, sent, ...expected }) => {
    expect(readOf({ html, subject, date: sent })).toEqual(expected[kind])
  })

  const others = [...Object.keys(kinds).filter((k) => k !== kind), 'flights', 'hotels', 'trains'].flatMap(read)
  it.each(others.map((m) => [m.name, m]))(`%s books no ${kind}`, (_, { html, subject, sent }) => {
    expect(readOf({ html, subject, date: sent })).toEqual([])
  })
})
