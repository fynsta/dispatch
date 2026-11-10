import { describe, expect, it, vi } from 'vitest'
import { hotelsIn, hotelsOf } from './hotels.ts'

const cells = (...rows) =>
  `<table>${rows
    .map(
      (row) =>
        `<tr>${[row]
          .flat()
          .map((cell) => `<td>${cell}</td>`)
          .join('')}</tr>`,
    )
    .join('')}</table>`
const sent = '2026-10-14T10:00:00Z'

// As Google's guide for hotels gives it: JSON-LD, the days as checkinDate and checkoutDate, an offset with each.
const json = `<script type="application/ld+json">{"@context":"http://schema.org","@type":"LodgingReservation","reservationNumber":"MV62914","reservationStatus":"http://schema.org/Confirmed","underName":{"@type":"Person","name":"Ada Lovelace"},"reservationFor":{"@type":"LodgingBusiness","name":"Hotel Linde","address":{"@type":"PostalAddress","streetAddress":"Seestrasse 88","addressLocality":"Zürich","postalCode":"8001","addressCountry":"CH"},"telephone":"+41 44 555 01 22"},"checkinDate":"2026-11-20T15:00:00+01:00","checkoutDate":"2026-11-22T11:00:00+01:00"}</script><p>See you soon.</p>`

// As microdata, with the days alone, which the text gives the times of.
const microdata = `<div itemscope itemtype="http://schema.org/LodgingReservation">
  <meta itemprop="reservationNumber" content="88120">
  <div itemprop="reservationFor" itemscope itemtype="http://schema.org/Hotel"><meta itemprop="name" content="Pension Bergsicht"><meta itemprop="address" content="Dorfstrasse 4, 3920 Zermatt"></div>
  <meta itemprop="checkinTime" content="2027-01-08">
  <meta itemprop="checkoutTime" content="2027-01-15">
</div>${cells(['Check-in', 'Fri 8 Jan 2027, from 14:00'], ['Check-out', 'Fri 15 Jan 2027, until 10:00'])}`

describe('hotelsOf, from markup', () => {
  it('reads a LodgingReservation in JSON-LD, its address in a line, and drops the offset of a time', () => {
    expect(hotelsOf({ html: json, date: sent })).toEqual([
      {
        name: 'Hotel Linde',
        checkIn: '2026-11-20T15:00',
        checkOut: '2026-11-22T11:00',
        address: 'Seestrasse 88, 8001 Zürich, CH',
        phone: '+41 44 555 01 22',
        reference: 'MV62914',
      },
    ])
  })

  it('reads one escaped as HTML, as Airbnb’s, and a midnight as the day alone, as Booking.com gives a day out', () => {
    const escaped = `<script type="application/ld+json">${json
      .match(/<script[^>]*>(.*)<\/script>/)[1]
      .replaceAll('"', '&quot;')
      .replace('2026-11-22T11:00:00+01:00', '2026-11-22T00:00:00')}</script>`
    expect(hotelsOf({ html: escaped, date: sent })[0]).toMatchObject({
      name: 'Hotel Linde',
      checkIn: '2026-11-20T15:00',
      checkOut: '2026-11-22',
    })
  })

  it('takes the text’s times over the markup’s on the same day, as Booking.com’s markup gives when check-out begins', () => {
    const html =
      json.replace('2026-11-22T11:00:00+01:00', '2026-11-22T06:30:00') +
      cells(['Check-in', 'Fri 20 Nov 2026 (15:00 - 22:00)'], ['Check-out', 'Sun 22 Nov 2026 (06:30 - 10:00)'])
    expect(hotelsOf({ html, date: sent })[0]).toMatchObject({
      checkIn: '2026-11-20T15:00',
      checkOut: '2026-11-22T10:00',
    })
  })

  it('reads no stay from a reservation called off', () => {
    expect(
      hotelsOf({
        html: json.replace('http://schema.org/Confirmed', 'http://schema.org/ReservationCancelled'),
        date: sent,
      }),
    ).toEqual([])
  })

  it('reads one in microdata, with the times its text gives', () => {
    expect(hotelsOf({ html: microdata, date: sent })).toEqual([
      {
        name: 'Pension Bergsicht',
        checkIn: '2027-01-08T14:00',
        checkOut: '2027-01-15T10:00',
        address: 'Dorfstrasse 4, 3920 Zermatt',
        reference: '88120',
      },
    ])
  })
})

describe('hotelsOf, from text', () => {
  it('reads the mail’s own languages, including mixed-language booking details', () => {
    expect(
      hotelsOf({
        subject: 'Votre réservation à Hotel Linde est confirmée',
        text: 'Arrivée: 20 novembre 2026\nDépart: 22 novembre 2026',
        date: sent,
      }),
    ).toMatchObject([{ name: 'Hotel Linde', checkIn: '2026-11-20', checkOut: '2026-11-22' }])
    expect(
      hotelsOf({
        subject: 'Sua reserva no Hotel Linde está confirmada',
        text: 'Entrada: 20 novembro 2026\nSaída: 22 novembro 2026',
        date: sent,
      }),
    ).toMatchObject([{ name: 'Hotel Linde', checkIn: '2026-11-20', checkOut: '2026-11-22' }])
    expect(
      hotelsOf({
        subject: 'Booking confirmed at Hotel Linde',
        html: `<div lang="ja">${cells('チェックイン', '2026年11月20日', 'チェックアウト', '2026年11月22日')}</div>`,
        date: sent,
      }),
    ).toMatchObject([{ name: 'Hotel Linde', checkIn: '2026-11-20', checkOut: '2026-11-22' }])
    expect(
      hotelsOf({
        subject: '[Booking confirmation] Your booking at Hotel Linde (Old Town) has been confirmed-NoReply',
        text: 'Check-in: 20 November 2026\nCheck-out: 22 November 2026',
        date: sent,
      }),
    ).toMatchObject([{ name: 'Hotel Linde (Old Town)' }])
  })

  it('reads the stay of Trip.com’s mail giving the hotel’s confirmation number, the hotel named in its subject, and both numbers', () => {
    expect(
      hotelsOf({
        subject: 'The confirmation number for your booking at Hotel Linde (Old Town) has been provided-NoReply',
        text: 'Updated hotel confirmation number: Y2BS0001\nBooking no.\n1688000000000702\nCheck-in: 20 November 2026\nCheck-out: 22 November 2026',
        date: sent,
      }),
    ).toEqual([{ name: 'Hotel Linde (Old Town)', checkIn: '2026-11-20', checkOut: '2026-11-22', reference: '1688000000000702', hotelReference: 'Y2BS0001' }])
    expect(
      hotelsOf({
        subject: 'Die Bestätigungsnummer für deine Buchung im Hotel Linde wurde bereitgestellt-NoReply',
        text: 'Bestätigungsnummer des Hotels: 0612000000000919C\nBuchungsnr. 0612000000000160\nCheck-in: 20. Nov. 2026\nCheck-out: 22. Nov. 2026',
        date: sent,
      }),
    ).toMatchObject([{ name: 'Hotel Linde', reference: '0612000000000160', hotelReference: '0612000000000919C' }])
  })

  it('reads a booking number after “Booking no.” on its line', () => {
    expect(
      hotelsOf({
        subject: 'Your booking at Hotel Linde has been confirmed',
        text: 'Hotel confirmation number: 1688000000001982\nBooking no. 1688000000000702\nCheck-in: 20 November 2026\nCheck-out: 22 November 2026',
        date: sent,
      }),
    ).toMatchObject([{ reference: '1688000000000702', hotelReference: '1688000000001982' }])
  })

  it('uses the hotel’s structured name and time attributes without a translated confirmation sentence', () => {
    const html = `<div itemscope itemtype="https://schema.org/Hotel"><meta itemprop="name" content="京都ホテル"></div>${cells('Check-in', '<time datetime="2026-11-20">到着日</time>', 'Check-out', '<time datetime="2026-11-22">出発日</time>')}`
    expect(hotelsOf({ html, date: sent })).toMatchObject([
      { name: '京都ホテル', checkIn: '2026-11-20', checkOut: '2026-11-22' },
    ])
  })

  it('reads translated time spans while leaving another labelled field alone', () => {
    const html = cells(
      'Hotel Linde vous attend',
      'Arrivée',
      '20 novembre 2026',
      'à partir de 15:00',
      'Départ',
      '22 novembre 2026',
      'jusqu’à 11:00',
    )
    expect(hotelsOf({ html, date: sent })).toMatchObject([
      { checkIn: '2026-11-20T15:00', checkOut: '2026-11-22T11:00' },
    ])
  })

  it('reads a stay laid out as Booking.com’s, each label and its value on a line, and no PIN for the booking’s number', () => {
    const html = cells(
      'Confirmation: 5521304',
      'PIN: 1234',
      'Hotel Linde is expecting you on Fri 20 Nov',
      'Check-in',
      'Friday, 20 November 2026 (15:00 - 22:00)',
      'Check-out',
      'Sunday, 22 November 2026 (07:00 - 11:00)',
      'Location',
      'Seestrasse 88, 8001 Zürich, Switzerland',
      'Phone',
      '+41 44 555 01 22',
    )
    expect(hotelsOf({ html, subject: 'Your booking is confirmed', date: sent })).toEqual([
      {
        name: 'Hotel Linde',
        checkIn: '2026-11-20T15:00',
        checkOut: '2026-11-22T11:00',
        address: 'Seestrasse 88, 8001 Zürich, Switzerland',
        phone: '+41 44 555 01 22',
        reference: '5521304',
      },
    ])
  })

  it('reads the hotel from the subject, and a label with its day on one line, as the text Booking.com sends beside its HTML', () => {
    const text = 'Check-in Friday, 20 November 2026\nCheck-out Sunday, 22 November 2026\n'
    expect(hotelsOf({ text, subject: '🛄 Thanks! Your booking is confirmed at Hotel Linde.', date: sent })).toEqual([
      { name: 'Hotel Linde', checkIn: '2026-11-20', checkOut: '2026-11-22' },
    ])
  })

  it('reads times on the line under each day, as Booking.com’s older mail and hotels’ own give them, but not another label’s', () => {
    const html = cells(
      'Hotel Linde is expecting you',
      'Check-in',
      'Friday 20 November 2026',
      '(15:00 - 22:00)',
      'Check-out',
      'Sunday 22 November 2026',
      '(until 11:00)',
    )
    expect(hotelsOf({ html, date: sent })).toEqual([
      { name: 'Hotel Linde', checkIn: '2026-11-20T15:00', checkOut: '2026-11-22T11:00' },
    ])
    const hostelworld = cells(
      'Reference Number: 428835-675710240',
      'Check In: Fri 20th Nov 2026',
      'Check Out: Sun 22nd Nov 2026',
      'Arrival Time: 00:00',
    )
    expect(
      hotelsOf({
        html: hostelworld,
        subject: 'Confirmed booking from hostelworld.com - Hotel Linde, Zürich',
        date: sent,
      }),
    ).toEqual([{ name: 'Hotel Linde', checkIn: '2026-11-20', checkOut: '2026-11-22', reference: '428835-675710240' }])
  })

  it('reads both labels one above the other with the days after them in order, as Booking.com laid them out until 2023', () => {
    const html = cells(
      'Hotel Linde is expecting you',
      'Check-in Date:',
      'Check-out Date:',
      'Fri 20 Nov 2026 -',
      'from 15:00 to 21:00',
      'Sun 22 Nov 2026 -',
      'from 06:30 to 10:00',
    )
    expect(hotelsOf({ html, date: sent })).toEqual([
      { name: 'Hotel Linde', checkIn: '2026-11-20T15:00', checkOut: '2026-11-22T10:00' },
    ])
  })

  it('reads the hotel from a German subject, its phone run together with its label, and the booking’s number of those that look like one', () => {
    const html = cells(
      'Buchungsnr. 2793016628841523',
      'Bestätigungsnummer des Hotels: 1688905517731840C',
      'Hotel Linde',
      'Anrufen+41-44-2514222',
      'Check-in',
      '20. Nov. 2026 Nach 15:00 Hotel-Ortszeit',
      'Check-out',
      '22. Nov. 2026 Vor 12:00 Hotel-Ortszeit',
      'Telefon',
      '+41 44 555 01 22',
    )
    const subject = '[Buchungsbestätigung] Deine Buchung im Hotel Linde wurde bestätigt-NoReply'
    expect(hotelsOf({ html, subject, date: sent })).toEqual([
      {
        name: 'Hotel Linde',
        checkIn: '2026-11-20T15:00',
        checkOut: '2026-11-22T12:00',
        phone: '+41-44-2514222',
        reference: '2793016628841523',
        hotelReference: '1688905517731840C',
      },
    ])
    expect(
      hotelsOf({
        html: cells(
          'Die Unterkunft Hotel Linde erwartet Sie am Fr., 20. Nov.',
          'Anreise',
          'Freitag, 20. November 2026',
          'Abreise',
          'Sonntag, 22. November 2026',
        ),
        date: sent,
      })[0].name,
    ).toBe('Hotel Linde')
  })

  it('reads nothing without a hotel’s name, a day in, or a day out after it', () => {
    const days = ['Check-in', 'Fri 20 Nov 2026', 'Check-out', 'Sun 22 Nov 2026']
    expect(hotelsOf({ html: cells(...days), subject: 'Your trip', date: sent })).toEqual([])
    expect(
      hotelsOf({ html: cells('Hotel Linde is expecting you', 'Check-out', 'Sun 22 Nov 2026'), date: sent }),
    ).toEqual([])
    expect(
      hotelsOf({
        html: cells('Hotel Linde is expecting you', 'Check-in', 'Sun 22 Nov 2026', 'Check-out', 'Sun 22 Nov 2026'),
        date: sent,
      }),
    ).toEqual([])
  })

  it('reads a flight’s check-in, which no hotel expects, as no stay', () => {
    const html = cells(
      'Online check-in is now open',
      'Check-in',
      'closes 45 minutes before departure',
      'LX 1902 ZRH FCO 03APR26',
    )
    expect(hotelsOf({ html, subject: 'Check in for your flight to Rome', date: sent })).toEqual([])
  })
})

describe('hotelsIn', () => {
  const html = cells(
    'Hotel Linde Zürich is expecting you',
    'Check-in',
    'Fri 20 Nov 2026',
    'Check-out',
    'Sun 22 Nov 2026',
  )
  // Gmail's events, as inCalendar.stayEvents gives them.
  const stay = (name, start, id = name) => ({
    name,
    event: { id, start, end: '2026-11-23', summary: `Stay at ${name}`, location: '' },
  })

  it('gives a stay its event, on its day in, at the hotel by its name more or less in full, and asks for the mail’s days only', () => {
    const asked = []
    const eventsFor = (from, to) => (
      asked.push([from, to]),
      [stay('Hotel Linde', '2026-11-19'), stay('Hotel Linde', '2026-11-20', 'krone'), stay('Hotel Adler', '2026-11-20')]
    )
    expect(hotelsIn({ html, date: sent }, eventsFor)[0].event).toEqual({
      id: 'krone',
      start: '2026-11-20',
      end: '2026-11-23',
      summary: 'Stay at Hotel Linde',
    })
    expect(asked).toEqual([[Date.parse(sent) - 3 * 86_400_000, Date.parse(sent) + 400 * 86_400_000]])
  })

  it('gives none of another hotel’s, and asks the calendars nothing for mail that books no stay', () => {
    expect(hotelsIn({ html, date: sent }, () => [stay('Hotel Adler', '2026-11-20')])[0].event).toBeUndefined()
    const eventsFor = vi.fn(() => [])
    expect(hotelsIn({ html: '<p>Hi</p>', date: sent }, eventsFor)).toEqual([])
    expect(eventsFor).not.toHaveBeenCalled()
  })

  it('links only one through the day out, as Gmail and Add to calendar make them, not one ending on it', () => {
    const nights = stay('Hotel Linde', '2026-11-20')
    nights.event.end = '2026-11-22'
    expect(hotelsIn({ html, date: sent }, () => [nights])[0].event).toBeUndefined()
  })

  it('does not link an event of a different length, or choose arbitrarily between matching events', () => {
    const wrong = stay('Hotel Linde', '2026-11-20')
    wrong.event.end = '2026-11-24'
    expect(hotelsIn({ html, date: sent }, () => [wrong])[0].event).toBeUndefined()
    wrong.event.end = '2026-11-21'
    expect(hotelsIn({ html, date: sent }, () => [wrong])[0].event).toBeUndefined()
    expect(
      hotelsIn({ html, date: sent }, () => [
        stay('Hotel Linde', '2026-11-20', 'a'),
        stay('Hotel Linde', '2026-11-20', 'b'),
      ])[0].event,
    ).toBeUndefined()
  })
})
