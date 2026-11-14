import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { startsAt } from './bookings.ts'
import { appointmentsIn, restaurantsIn, ticketsIn } from './reservations.ts'
import { trainsIn } from './trains.ts'

const mail = (path) => {
  const name = new URL(`../../test/${path}`, import.meta.url)
  const { subject, sent } = JSON.parse(readFileSync(new URL(`${name}.json`), 'utf8'))
  return { html: readFileSync(new URL(`${name}.html`), 'utf8'), subject, date: sent }
}
const event = (id, summary, start, allDay = false) => ({ id, summary, start, end: start, allDay, location: '' })

describe('startsAt', () => {
  it('takes an event to start when a booking does at the same minute within half a day, as its zone isn’t known', () => {
    expect(startsAt('2026-11-13T10:13', event('a', '', '2026-11-13T09:13:00.000Z'))).toBe(true)
    expect(startsAt('2026-11-13T10:13', event('a', '', '2026-11-13T09:15:00.000Z'))).toBe(false)
    expect(startsAt('2026-11-13T10:13', event('a', '', '2026-11-14T09:13:00.000Z'))).toBe(false)
    expect(startsAt('2026-11-13', event('a', '', '2026-11-13', true))).toBe(true)
  })
})

describe('mail that books nothing yet', () => {
  it('is a waitlist’s, as Trip.com’s for a train it is still trying to get tickets for', () => {
    const train = mail('trains/tripcom-cancelled')
    expect(trainsIn({ ...train, subject: 'Trip.com: Booking Confirmation: Nanjingnan(Nanjing South) → Hangzhoudong(Hangzhou East)' })).toMatchObject([{ line: 'G478' }])
    for (const subject of ['Your ticket has been added to the waitlist', 'Trip.com: On ticket waitlist', 'Du stehst auf der Warteliste']) expect(trainsIn({ ...train, subject })).toEqual([])
  })
})

describe('linking bookings to the events Gmail made of them', () => {
  it('links each train to the event titled for where it goes that leaves when it does, and asks for the mail’s year ahead', () => {
    const asked = []
    const events = (from, to) => (asked.push([from, to]), [
      { name: 'Köln Hbf', event: event('out', 'Train to Köln Hbf', '2027-03-19T09:13:00.000Z') },
      { name: 'Hamburg Hbf', event: event('back', 'Train to Hamburg Hbf', '2027-03-21T16:28:00.000Z') },
      // Another train to Munich, on another day.
      { name: 'Köln Hbf', event: event('other', 'Train to Köln Hbf', '2027-03-26T09:13:00.000Z') },
    ])
    const trains = trainsIn(mail('trains/db-booking-de'), events)
    expect(trains.map((t) => t.event?.id)).toEqual(['out', 'back'])
    expect(trains[0].event).toEqual({ id: 'out', start: '2027-03-19T09:13:00.000Z', end: '2027-03-19T09:13:00.000Z', summary: 'Train to Köln Hbf' })
    expect(asked[0][1] - asked[0][0]).toBe(403 * 86_400_000)
  })

  it('links a table, a ticket and an appointment by their names and times, and none where two events would do', () => {
    const at = (name, summary, start) => ({ name, event: event(summary, summary, start) })
    expect(restaurantsIn(mail('restaurants/thefork-de'), () => [at('Osteria Fiore', 'Reservation at Osteria Fiore', '2027-03-13T18:30:00.000Z')])[0].event.id).toBe('Reservation at Osteria Fiore')
    const game = 'Seattle Seahawks vs. Denver Broncos'
    expect(ticketsIn(mail('tickets/ticketmaster-markup'), () => [at(game, game, '2027-01-03T21:25:00.000Z')])[0].event.id).toBe(game)
    const bike = at('Swapfiets', 'Appointment with Swapfiets', '2027-03-04T16:30:00.000Z')
    expect(appointmentsIn(mail('appointments/swapfiets-en'), () => [bike])[0].event.id).toBe('Appointment with Swapfiets')
    expect(appointmentsIn(mail('appointments/swapfiets-en'), () => [bike, { ...bike, event: { ...bike.event, id: 'twice' } }])[0].event).toBeUndefined()
    // Another restaurant at the same time is no event of this one.
    expect(restaurantsIn(mail('restaurants/thefork-de'), () => [at('Saltmarsh', 'Reservation at Saltmarsh', '2027-03-13T18:30:00.000Z')])[0].event).toBeUndefined()
  })

  it('links the event Gmail made where the user added the booking as well', () => {
    const own = { name: 'Swapfiets', event: event('own', 'Appointment with Swapfiets', '2027-03-04T16:30:00.000Z') }
    const gmails = { name: 'Swapfiets', event: { ...event('gmail', 'Appointment with Swapfiets', '2027-03-04T16:30:00.000Z'), fromGmail: true } }
    expect(appointmentsIn(mail('appointments/swapfiets-en'), () => [own, gmails])[0].event.id).toBe('gmail')
    expect(appointmentsIn(mail('appointments/swapfiets-en'), () => [gmails, own])[0].event.id).toBe('gmail')
  })
})
