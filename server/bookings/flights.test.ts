import { describe, expect, it } from 'vitest'
import { attachedFor, flightsIn, flightsOf, landedByEvent, spanned } from './flights.ts'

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

const bookingJson = `<script type="application/ld+json">[{"@context":"http://schema.org","@type":"FlightReservation","reservationNumber":"","underName":{"@type":"Person","name":"Ada
Lovelace"},"reservationFor":{"@type":"Flight","flightNumber":"124","airline":{"@type":"Airline","name":"Qatar Airways","iataCode":"QR"},"departureAirport":{"@type":"Airport","name":"Zurich Airport","iataCode":"ZRH"},"departureTime":"2026-11-11T15:10:00","arrivalAirport":{"@type":"Airport","name":"Hamad International Airport","iataCode":"DOH"},"arrivalTime":"2026-11-11T22:50:00"}}]</script><p>Your flight is booked.</p>`

const swissPass = `<div itemscope itemtype="http://schema.org/FlightReservation">
  <meta itemprop="reservationNumber" content="WBNMTD">
  <div itemprop="reservationFor" itemscope itemtype="http://schema.org/Flight">
    <meta itemprop="flightNumber" content="1902">
    <div itemprop="airline" itemscope itemtype="http://schema.org/Airline"><meta itemprop="name" content="SWISS"><meta itemprop="iataCode" content="LX"></div>
    <div itemprop="departureAirport" itemscope itemtype="http://schema.org/Airport"><meta itemprop="name" content="Zurich"><meta itemprop="iataCode" content="ZRH"></div>
    <meta itemprop="departureTime" content="">
    <div itemprop="arrivalAirport" itemscope itemtype="http://schema.org/Airport"><meta itemprop="name" content="Rome Fiumicino"><meta itemprop="iataCode" content="FCO"></div>
  </div>
  <meta itemprop="airplaneSeat" content="5C">
</div>${cells('Seat', '5C', '03APR26', 'LX 1902', 'ZRH', 'FCO', 'Zurich', 'Rome Fiumicino', '12:45', '14:20', 'Boarding', '12:20', 'Gate closes', '12:35')}`

describe('flightsOf, from markup', () => {
  it('reads a FlightReservation in JSON-LD', () => {
    expect(flightsOf({ html: bookingJson, from: 'noreply@booking.com', date: sent })).toEqual([
      {
        airline: 'QR',
        number: '124',
        name: 'Qatar Airways',
        from: { code: 'ZRH', name: 'Zurich Airport', city: 'Zurich' },
        to: { code: 'DOH', name: 'Hamad International Airport', city: 'Doha' },
        departs: '2026-11-11T15:10',
        arrives: '2026-11-11T22:50',
        minutes: 340,
      },
    ])
  })

  it('spells an airline written in capitals as its code’s name', () => {
    const [flight] = flightsOf({ html: bookingJson.replace('"Qatar Airways"', '"QATAR AIRWAYS"'), from: 'noreply@booking.com', date: sent })
    expect(flight.name).toBe('Qatar Airways')
  })

  it('reads one in microdata, with the times its text gives', () => {
    expect(
      flightsOf({ html: swissPass, from: 'service@boardingpass.swiss.com', date: '2026-04-02T11:00:00Z' }),
    ).toEqual([
      {
        airline: 'LX',
        number: '1902',
        name: 'SWISS',
        from: { code: 'ZRH', name: 'Zurich', city: 'Zurich' },
        to: { code: 'FCO', name: 'Rome Fiumicino', city: 'Rome' },
        departs: '2026-04-03T12:45',
        arrives: '2026-04-03T14:20',
        minutes: 95,
        reference: 'WBNMTD',
        seat: '5C',
      },
    ])
  })

  it('reads a number given with its airline’s code', () => {
    const html = `<script type="application/ld+json">{"@type":"FlightReservation","reservationId":"RKTVNX","reservationFor":{"@type":"Flight","flightNumber":"AS612","departureTime":"2026-12-04T19:33:00-08:00","departureAirport":{"@type":"Airport","iataCode":"LAX"},"arrivalAirport":{"@type":"Airport","iataCode":"SFO"}}}</script>`
    expect(flightsOf({ html, date: sent })).toEqual([
      {
        airline: 'AS',
        number: '612',
        name: 'Alaska Airlines',
        from: { code: 'LAX', city: 'Los Angeles' },
        to: { code: 'SFO', city: 'San Francisco' },
        departs: '2026-12-04T19:33',
        reference: 'RKTVNX',
      },
    ])
  })

  it('leaves out a reservation without a day', () => {
    const html = `<script type="application/ld+json">{"@type":"FlightReservation","reservationFor":{"@type":"Flight","flightNumber":"LX1902","departureTime":""}}</script>`
    expect(flightsOf({ html, date: sent })).toEqual([])
  })
})

describe('flightsOf, from text', () => {
  it('lands a flight marked +1 on the next day', () => {
    const html = cells('MEIER, ANNA MS', 'Seat', '22C', '10DEC26', 'AZ 641', 'SFO', 'FCO', 'San Francisco', 'Rome Fiumicino', '15:05', '12:15+1', 'Boarding', '14:05')
    expect(flightsOf({ html, date: '2026-12-10T00:09:00Z' })).toMatchObject([{ departs: '2026-12-10T15:05', arrives: '2026-12-11T12:15' }])
  })

  it('takes the new arrival of a delayed flight from its times table', () => {
    const html = cells(
      'New departure time 15:50 on 10 December 2026',
      'Please do not reply to this email.',
      'Booking code: K7QWRT',
      'Your flight is delayed',
      'Dear Ms. Meier,',
      'Your flight AZ641 from San Francisco to Rome will depart on 10 December 2026 at 15:50.',
      'The delay is due to the late arrival of your aircraft.',
      'Your flight',
      '10 December 2026',
      'Departure Date 10 December 2026',
      'AZ641 Flight number AZ641',
      'Operated by: ITA Airways',
      'Travel class',
      'SFO Departure IATA Code SFO',
      'FCO Arrival IATA Code FCO',
      'San Francisco',
      'Departure City San Francisco',
      'Rome',
      'Arrival City Rome',
      '12h 05m',
      'Old time',
      'Departure Time 15:05',
      'Arrival Time 12:15',
      'New time',
      '15:50',
      'Departure Time 15:50',
      '12:55',
      'Arrival Time 12:55',
    )
    expect(flightsOf({ html, date: '2026-12-10T12:00:00Z' })).toMatchObject([{ departs: '2026-12-10T15:50', arrives: '2026-12-11T12:55' }])
  })

  it('uses the departure date rather than a French ticket issue date', () => {
    const text = 'LX 1902\nZRH\nFCO\nDate d’émission: 2026-11-01\nDépart: 2026-11-20'
    expect(flightsOf({ text, date: sent })).toMatchObject([{ departs: '2026-11-20' }])
  })

  it('does not choose between conflicting labelled dates it cannot identify', () => {
    const text = 'LX 1902\nZRH\nFCO\nNgày xuất vé: 2026-11-01\nNgày khởi hành: 2026-11-20'
    expect(flightsOf({ text, date: sent })).toEqual([])
  })

  it('reads local and machine-readable dates before the translated text', () => {
    expect(flightsOf({ text: 'LX 1902\nZRH\nFCO\n2026年11月20日', date: sent })).toMatchObject([
      { departs: '2026-11-20' },
    ])
    const html = `<div lang="pl">${cells('LX 1902', 'ZRH', 'FCO', '20 listopada 2026')}</div>`
    expect(flightsOf({ html, date: sent })).toMatchObject([{ departs: '2026-11-20' }])
    expect(flightsOf({ text: 'LX 1902\nZRH\nFCO\n20 novembre 2026', date: sent })).toMatchObject([
      { departs: '2026-11-20' },
    ])
    expect(
      flightsOf({ html: cells('LX 1902', 'ZRH', 'FCO', '<time datetime="2026-11-20">旅の日</time>'), date: sent }),
    ).toMatchObject([{ departs: '2026-11-20' }])
  })

  it('reads details that follow each flight’s number', () => {
    const html = cells(
      'Wed, Oct 14, 2026',
      'Flight 1 of 2 UA415 Class: United Economy (K)',
      'Thu, Dec 03, 2026 Thu, Dec 03, 2026',
      ['11:10 AM', '06:45 AM'],
      ['Taipei (TPE)', 'San Francisco, CA, US (SFO)'],
      'Flight 2 of 2 UA1457 Class: United Economy (K)',
      'Thu, Dec 03, 2026 Thu, Dec 03, 2026',
      ['08:45 AM', '10:21 AM'],
      ['San Francisco, CA, US (SFO)', 'Los Angeles, CA, US (LAX)'],
      'eTicket number: 0162148618495 Seats: TPE-SFO -----',
    )
    expect(
      flightsOf({ html, date: sent }).map(({ airline, number, from, to, departs, arrives }) => [
        airline + number,
        from.code,
        to.code,
        departs,
        arrives,
      ]),
    ).toEqual([
      ['UA415', 'TPE', 'SFO', '2026-12-03T11:10', undefined],
      ['UA1457', 'SFO', 'LAX', '2026-12-03T08:45', '2026-12-03T10:21'],
    ])
  })

  it('reads details around each number', () => {
    const flight = (from, to, day, at, number, departs, arrives) => [
      `${from[0]} nach ${to[0]}`,
      `${day} at ${at}`,
      'Flugdetails',
      `Flugnummer: ${number}`,
      `Von: ${from[0]} (${from[1]})`,
      `Nach: ${to[0]} (${to[1]})`,
      'Abflug:',
      ...departs,
      'Ankunft:',
      ...arrives,
    ]
    const html = cells(
      ...flight(
        ['Rome', 'FCO-Leonardo Da Vinci'],
        ['Palermo', 'PMO-Punta Raisi'],
        'Freitag, 03 April, 2026',
        '18:40',
        'AZ1767',
        ['18:40'],
        ['19:45'],
      ),
      ...flight(
        ['Catania', 'CTA-Fontanarossa'],
        ['Rome', 'FCO-Leonardo Da Vinci'],
        'Sonntag, 12 April, 2026',
        '14:35',
        'AZ1730',
        ['14:10', '14:35', '(änderung)'],
        ['15:30', '15:55', '(änderung)'],
      ),
    )
    expect(
      flightsOf({ html, date: '2026-01-22T10:00:00Z' }).map(({ airline, number, from, to, departs }) => [
        airline + number,
        from.code,
        to.code,
        departs,
      ]),
    ).toEqual([
      ['AZ1767', 'FCO', 'PMO', '2026-04-03T18:40'],
      ['AZ1730', 'CTA', 'FCO', '2026-04-12T14:35'],
    ])
  })

  it('reads a boarding pass whose times stand with their days', () => {
    const html = cells(
      'Your flight',
      'FCO',
      'PMO',
      '18:40 - 03 Apr 2026',
      'AZ1767',
      '19:45 - 03 Apr 2026',
      'ROME',
      'PALERMO',
      'Boarding',
      '18:10',
    )
    expect(flightsOf({ html, date: '2026-04-02T10:00:00Z' })).toMatchObject([
      {
        airline: 'AZ',
        number: '1767',
        from: { code: 'FCO' },
        to: { code: 'PMO' },
        departs: '2026-04-03T18:40',
        arrives: '2026-04-03T19:45',
      },
    ])
  })

  it('gives a day without a year the one ahead of the mail', () => {
    const html = cells('Sun 23 November - 14:15', 'Frankfurt (FRA)', 'KL1820', 'Amsterdam (AMS)')
    expect(flightsOf({ html, date: '2025-11-22T08:00:00Z' })).toMatchObject([
      { airline: 'KL', number: '1820', from: { code: 'FRA' }, to: { code: 'AMS' }, departs: '2025-11-23T14:15' },
    ])
  })

  it('leaves out times where there are more than two', () => {
    const html = cells('MU 8633', '08 May 2025', 'PVG ·', '07:15', '11:40', 'HND ·', '15:50')
    expect(flightsOf({ html, date: '2025-03-19T08:00:00Z' })).toMatchObject([
      { airline: 'MU', number: '8633', departs: '2025-05-08' },
    ])
  })

  it('reads nothing without both airports and a day', () => {
    expect(
      flightsOf({
        html: cells('We would like to inform you that flight AZ1767 to Palermo PMO is nearly full.'),
        date: sent,
      }),
    ).toEqual([])
    expect(flightsOf({ html: cells('LX 1902', '03 Apr 2026', 'ZRH'), date: sent })).toEqual([])
  })

  it('takes no aircraft, year or prose for a flight', () => {
    const html = cells(
      'Transport: Airbus A380',
      '01 Apr 2022',
      'FRA',
      'JFK',
      'Founded EN 2021',
      '12 May 2026',
      'Travel on a Vaccinated Travel Lane (VTL) flight or to a VTL country from Singapore should adhere to the eligibility requirements set out here before you leave.',
    )
    expect(flightsOf({ html, date: sent })).toEqual([])
  })

  it('takes no fare’s terms for airports', () => {
    const html = cells('TP350', '16:35', '09Dec2026', 'NVB', 'NVA', '10Dec2026')
    expect(flightsOf({ html, date: sent })).toEqual([])
  })

  it('reads two flights on one line as neither', () => {
    const html = cells(
      'Von Zürich (ZRH) nach Hong Kong (HKG)',
      'Mi., 11. Nov. · 15:10 - Do., 12. Nov. · 14:50',
      'Qatar Airways · QR124, QR 306',
    )
    expect(flightsOf({ html, date: sent })).toEqual([])
  })

  it('keeps the markup’s flight over what the text seems to say', () => {
    const html =
      bookingJson + cells('Von Zürich (ZRH) nach Hong Kong (HKG)', 'Mi., 11. Nov. · 15:10', 'Qatar Airways · QR124')
    expect(flightsOf({ html, date: sent })).toMatchObject([{ airline: 'QR', number: '124', to: { code: 'DOH' } }])
  })

  it('reads airports written out with the day beside each time', () => {
    const leg = (from, to, number, departs, day, arrives, landing) => [
      `${from}`,
      'Terminal / Terminal: 1',
      `${to}`,
      'Terminal / Terminal: 1',
      number,
      departs,
      day,
      arrives,
      landing,
      '15:35',
      'NVA',
      'NVB (2): 09Dec2026',
      'NVA (3): 09Dec2026',
    ]
    const html = cells(
      ...leg('SAN FRANCISCO SAN FRANCISCO INTL', 'LISBON AIRPORT', 'TP350', '16:35', '09Dec2026', '11:30', '10Dec2026'),
      ...leg('LISBON AIRPORT', 'MILAN MALPENSA', 'TP826', '13:10', '10Dec2026', '16:55', '10Dec2026'),
    )
    expect(
      flightsOf({ html, date: '2026-10-26T21:00:00Z' }).map(({ airline, number, from, to, departs, arrives }) => [
        airline + number,
        from.code,
        to.code,
        departs,
        arrives,
      ]),
    ).toEqual([
      ['TP350', 'SFO', 'LIS', '2026-12-09T16:35', '2026-12-10T11:30'],
      ['TP826', 'LIS', 'MXP', '2026-12-10T13:10', '2026-12-10T16:55'],
    ])
  })

  it('takes a city for its airport only where airlines fly to it', () => {
    const html = (from, to) => cells('Flight', 'CX0288', from, to, '01May', '13:45')
    expect(
      flightsOf({ html: html('FRANKFURT FRANKFURT INTL', 'HONG KONG INTERNATIONAL'), date: '2025-03-18T08:00:00Z' }),
    ).toMatchObject([{ from: { code: 'FRA' }, to: { code: 'HKG' }, departs: '2025-05-01T13:45' }])
    expect(
      flightsOf({ html: html('TOKYO TOKYO INTL HANEDA', 'Seoul Incheon International'), date: '2025-03-18T08:00:00Z' }),
    ).toMatchObject([{ from: { code: 'HND' }, to: { code: 'ICN' } }])
    expect(flightsOf({ html: html('London', 'Paris'), date: '2025-03-18T08:00:00Z' })).toMatchObject([
      { from: { name: 'London' }, to: { name: 'Paris' }, departs: '2025-05-01T13:45' },
    ])
    expect(flightsOf({ html: html('London', 'Paris'), date: '2025-03-18T08:00:00Z' })[0].from.code).toBeUndefined()
    expect(flightsOf({ html: html('Shanghai', '(China)'), date: '2025-03-18T08:00:00Z' })).toEqual([])
  })

  const legs = (flights) =>
    flights.map(({ airline, number, from, to, departs, arrives }) => [airline + number, from.code ?? from.name, to.code ?? to.name, departs, arrives])

  it('reads an airport with its time and flight on one line', () => {
    const html = cells(
      'DEPARTURE',
      'BNA',
      '11:59 AM Fri, Feb 21 DL5849',
      'Boarding closes at 11:44 AM',
      'BOS 9:41 PM DL124',
      'Boarding closes at 9:26 PM',
      'DESTINATION',
      'LIS',
      '9:00 AM Sat, Feb 22',
    )
    expect(legs(flightsOf({ html, date: '2025-02-19T12:00:00Z' }))).toEqual([
      ['DL5849', 'BNA', 'BOS', '2025-02-21T11:59', undefined],
      ['DL124', 'BOS', 'LIS', '2025-02-21T21:41', '2025-02-22T09:00'],
    ])
  })

  it('reads a time under a line that gives another time', () => {
    const html = cells('Flight 1 of 2', 'AF1733', 'Boarding Closes 6:05 AM', '6:25 AM', '1h 40m', 'Sat, Jul 18', '8:05 AM', 'LIN', 'CDG', 'Milan', 'Paris')
    expect(legs(flightsOf({ html, sender: 'Delta Air Lines', date: '2026-07-10T12:00:00Z' }))).toEqual([
      ['AF1733', 'LIN', 'CDG', '2026-07-18T06:25', '2026-07-18T08:05'],
    ])
  })

  it('takes a city with several airports for a flight’s end', () => {
    const delta = cells('Saturday', 'July 18', 'DEPART', 'ARRIVE', 'AF 8330', 'Milan', '06:25 am', 'Paris', '08:05 am', 'DL 221', 'Paris', '11:00 am', 'Salt Lake City, Utah', '01:44 pm')
    expect(legs(flightsOf({ html: delta, sender: 'Delta Air Lines', date: '2026-07-17T08:00:00Z' }))).toEqual([
      ['AF8330', 'Milan', 'Paris', '2026-07-18T06:25', '2026-07-18T08:05'],
      ['DL221', 'Paris', 'SLC', '2026-07-18T11:00', '2026-07-18T13:44'],
    ])
    const american = cells('CHI to SFO', 'Thursday, March 16, 2017', '10:01 am', 'CHICAGO ILLINOIS', '12:31 pm', 'San Francisco, CA', 'AA 1234')
    expect(legs(flightsOf({ html: american, sender: 'American Airlines', date: '2017-03-15T12:00:00Z' }))).toEqual([
      ['AA1234', 'Chicago', 'SFO', '2017-03-16T10:01', '2017-03-16T12:31'],
    ])
  })

  it('takes "Flight 1234" for the airline’s number, not "Flight 1 of 2"', () => {
    const html = cells(
      'Departing Flight 1234',
      'Feb. 08, 2019',
      'BNA',
      '10:00 AM',
      'LAS',
      '12:20 PM',
      'Returning Flight 1235',
      'Feb. 11, 2019',
      'LAS',
      '1:10 PM',
      'BNA',
      '6:48 PM',
    )
    expect(legs(flightsOf({ html, sender: 'Frontier Airlines', date: '2019-02-06T12:00:00Z' }))).toEqual([
      ['F91234', 'BNA', 'LAS', '2019-02-08T10:00', '2019-02-08T12:20'],
      ['F91235', 'LAS', 'BNA', '2019-02-11T13:10', '2019-02-11T18:48'],
    ])
    expect(flightsOf({ html, date: '2019-02-06T12:00:00Z' })).toEqual([])
  })

  it('gives each flight under a day the day', () => {
    const leg = (from, to, departs, arrives, fromCity, toCity, number) => [from, to, departs, arrives, fromCity, toCity, `American Airlines ${number}`, 'Seats:', '--', 'Class:', 'Economy (V)', 'Meals:']
    const html = cells(
      'Thursday, April 5, 2018',
      ...leg('GSP', 'CLT', '6:00 AM', '6:59 AM', 'Greenville Spartanburg', 'Charlotte', '1234'),
      ...leg('CLT', 'BOS', '7:45 AM', '10:02 AM', 'Charlotte', 'Boston', '1250'),
      'Monday, April 9, 2018',
      ...leg('BOS', 'DCA', '12:00 N', '1:37 PM', 'Boston', 'Washington Reagan', '1260'),
      ...leg('DCA', 'GSP', '2:25 PM', '4:03 PM', 'Washington Reagan', 'Greenville Spartanburg', '1270'),
    )
    expect(legs(flightsOf({ html, sender: 'American Airlines', date: '2018-04-02T12:00:00Z' }))).toEqual([
      ['AA1234', 'GSP', 'CLT', '2018-04-05T06:00', '2018-04-05T06:59'],
      ['AA1250', 'CLT', 'BOS', '2018-04-05T07:45', '2018-04-05T10:02'],
      ['AA1260', 'BOS', 'DCA', '2018-04-09T12:00', '2018-04-09T13:37'],
      ['AA1270', 'DCA', 'GSP', '2018-04-09T14:25', '2018-04-09T16:03'],
    ])
  })

  it('reads a day with slashes only where it can be read one way', () => {
    const html = (day) =>
      cells(
        'Flight:',
        'OZ542 - ECONOMY',
        'From:',
        'FRANKFURT INTL',
        `${day} - 18:30`,
        'To:',
        'SEOUL INCHEON INTERNATIONAL',
      )
    expect(flightsOf({ html: html('19/06/2023'), date: '2023-06-17T08:00:00Z' })).toMatchObject([
      { airline: 'OZ', number: '542', from: { code: 'FRA' }, to: { code: 'ICN' }, departs: '2023-06-19T18:30' },
    ])
    expect(flightsOf({ html: html('06/07/2023'), date: '2023-06-17T08:00:00Z' })).toMatchObject([{ departs: '2023-07-06T18:30' }])
    expect(flightsOf({ html: html('07/08/2023'), date: '2023-06-17T08:00:00Z' })).toEqual([])
  })

  it('reads every flight from the same places beside its number', () => {
    const html = cells(
      '03 APR 2026',
      'Zurich (ZRH) Rome (FCO)',
      'AZ 7187',
      '03 APR 2026',
      'Rome (FCO) Palermo (PMO)',
      'AZ 1767',
      '12 APR 2026',
      'Catania (CTA) Rome (FCO)',
      'AZ 1730',
    )
    expect(
      flightsOf({ html, date: '2026-03-27T16:00:00Z' }).map((f) => [
        f.airline + f.number,
        f.from.code,
        f.to.code,
        f.departs,
      ]),
    ).toEqual([
      ['AZ7187', 'ZRH', 'FCO', '2026-04-03'],
      ['AZ1767', 'FCO', 'PMO', '2026-04-03'],
      ['AZ1730', 'CTA', 'FCO', '2026-04-12'],
    ])
    const ticket = cells(
      'Tons CO2',
      'Frankfurt T2',
      'Amsterdam',
      'KL 1820',
      'Su 23 Nov',
      '14:15',
      '15:30',
      'Economy',
      'Amsterdam',
      'Zurich',
      'KL 1927',
      'Mo 24 Nov',
      '21:00',
      '22:25',
    )
    expect(
      flightsOf({ html: ticket, date: '2025-11-19T13:00:00Z' }).map((f) => [
        f.airline + f.number,
        f.from.code,
        f.to.code,
        f.departs,
        f.arrives,
      ]),
    ).toEqual([
      ['KL1820', 'FRA', 'AMS', '2025-11-23T14:15', '2025-11-23T15:30'],
      ['KL1927', 'AMS', 'ZRH', '2025-11-24T21:00', '2025-11-24T22:25'],
    ])
  })

  it('reads none of a list of flights to choose from', () => {
    const option = (number, at) => ['Su 23 Nov', number, 'Frankfurt', 'Amsterdam', at]
    const html = cells(
      ...option('KL 1814', '07:10'),
      ...option('KL 1816', '09:30'),
      ...option('LH 992', '12:30'),
      'Mo 24 Nov',
      'LX 735',
      'Amsterdam',
      'Zurich',
      '20:00',
    )
    expect(flightsOf({ html, date: '2025-11-10T10:00:00Z' })).toEqual([])
  })

  const boardingPass = (...flights) =>
    cells('We have issued the boarding pass for your upcoming flight. Please check in early.', 'Group', '3', 'Seat', '41L', ...flights)

  it('reads the seat of a mail with one flight', () => {
    expect(flightsOf({ html: boardingPass('KL 606', 'SEA', 'AMS', '14.01.2027 13:20'), date: sent })).toMatchObject([{ number: '606', seat: '41L' }])
  })

  it('reads no seat from a sentence that names seats', () => {
    const html = cells('KL 606', 'SEA', 'AMS', '14.01.2027 13:20', 'Please check in early. Note that seats 26D and 26E have less legroom than other seats.')
    expect(flightsOf({ html, date: sent })).toMatchObject([{ number: '606' }])
    expect(flightsOf({ html, date: sent })[0].seat).toBeUndefined()
  })

  it('reads no seat for one of several flights', () => {
    const flights = flightsOf({ html: boardingPass('KL 606', 'SEA', 'AMS', '14.01.2027 13:20', 'KL 1143', 'AMS', 'OSL', '15.01.2027 13:00'), date: sent })
    expect(flights).toHaveLength(2)
    expect(flights.map((f) => f.seat)).toEqual([undefined, undefined])
  })
})

describe('flightsIn', () => {
  const event = (number, summary, start, end, location) => ({
    number,
    event: { id: `id-${number}`, start, end, summary, location, allDay: false },
  })
  const gmail = [
    event('QR124', 'Flight to Doha (QR 124)', '2026-11-11T14:10:00.000Z', '2026-11-11T19:50:00.000Z', 'Zürich ZRH'),
    event('TP350', 'Flight to Lisbon (TP 350)', '2026-12-10T00:35:00.000Z', '2026-12-10T11:40:00.000Z', 'San Francisco SFO'),
    event('LH431', 'Flight to Munich (LH 431)', '2027-03-04T22:40:00.000Z', '2027-03-05T07:10:00.000Z', 'Chicago ORD'),
  ]
  const booked = { K4WNP8: ['LH431'] }
  const asked = []
  const eventsFor = ({ numbers, reference }, from, to) => (
    asked.push([numbers, reference, new Date(from).toISOString(), new Date(to).toISOString()]),
    gmail.filter((e) => numbers.includes(e.number) || booked[reference]?.includes(e.number))
  )

  it('gives a flight read its event', () => {
    const [flight] = flightsIn({ html: bookingJson, date: sent }, eventsFor)
    expect(flight).toMatchObject({
      airline: 'QR',
      number: '124',
      departs: '2026-11-11T15:10',
      event: { id: 'id-QR124', start: '2026-11-11T14:10:00.000Z' },
    })
    expect(asked.at(-1)).toEqual([['QR124'], null, '2026-10-11T10:00:00.000Z', '2027-11-18T10:00:00.000Z'])
  })

  it('finds the flights of a mail naming no flight number by its booking code', () => {
    const html = cells(
      'Booking reference: K4WNP8',
      'Your trip to Munich is coming up soon. Please arrive at the airport early and have your passport ready at the gate.',
      '04.03.2027',
      'ORD MUC',
    )
    expect(flightsIn({ html, subject: 'Your trip is coming up', date: '2027-03-01T09:00:00Z' }, eventsFor)).toMatchObject([
      { airline: 'LH', number: '431', from: { code: 'ORD' }, departs: '2027-03-04T16:40', event: { id: 'id-LH431' } },
    ])
    expect(asked.at(-1).slice(0, 2)).toEqual([[], 'K4WNP8'])
  })

  it('links the event Gmail made for the flight', () => {
    const own = { ...gmail[0], event: { ...gmail[0].event, id: 'own' } }
    const made = { ...gmail[0], event: { ...gmail[0].event, fromGmail: true } }
    const [flight] = flightsIn({ html: bookingJson, date: sent }, () => [own, made])
    expect(flight.event.id).toBe('id-QR124')
  })

  it('links none of several events of the user’s own for one flight', () => {
    const own = (id) => ({ ...gmail[0], event: { ...gmail[0].event, id } })
    expect(flightsIn({ html: bookingJson, date: sent }, () => [own('one'), own('two')])[0].event).toBeUndefined()
  })

  it('takes a flight the mail names only by number from its event', () => {
    const html = cells(
      'ANNA / MEIER 14MAR2027 ZRH LHR',
      'SAN FRANCISCO INTL',
      'TP350',
      '16:35',
      '09Dec2026',
      'NVB',
      'NVA',
    )
    expect(flightsIn({ html, subject: 'Ticket receipt', date: '2026-10-26T21:00:00Z' }, eventsFor)).toEqual([
      {
        airline: 'TP',
        number: '350',
        name: 'TAP Air Portugal',
        from: { code: 'SFO', name: 'San Francisco', city: 'San Francisco' },
        to: { code: 'LIS', name: 'Lisbon', city: 'Lisbon' },
        departs: '2026-12-09T16:35',
        arrives: '2026-12-10T11:40',
        minutes: 665,
        event: {
          id: 'id-TP350',
          start: '2026-12-10T00:35:00.000Z',
          end: '2026-12-10T11:40:00.000Z',
          summary: 'Flight to Lisbon (TP 350)',
        },
      },
    ])
  })

  it('lands a flight taken from its event in a city of several airports', () => {
    const html = cells('Your flight QR124 is coming up. Please arrive at the airport early.')
    expect(flightsIn({ html, subject: 'Your trip', date: sent }, eventsFor)).toMatchObject([{ number: '124', to: { name: 'Doha' }, arrives: '2026-11-11T22:50', minutes: 340 }])
  })

  it('hands only the flights it takes from events to be filled in', () => {
    const html = cells('Ihr neuer Flug', 'Qatar Airways · QR124')
    const handed = []
    const inFull = (made) => (handed.push(...made), made.map((f) => ({ ...f, arrives: '2026-11-11T23:30' })))
    expect(flightsIn({ html, date: sent }, eventsFor, inFull)).toMatchObject([{ number: '124', arrives: '2026-11-11T23:30', event: { id: 'id-QR124' } }])
    expect(handed).toMatchObject([{ number: '124' }])
    flightsIn({ html: bookingJson, date: sent }, eventsFor, inFull)
    expect(handed).toHaveLength(1)
  })

  it('gives the flights a mail cancels, cancelled', () => {
    const html = cells('Tuesday, 8 December 2026', '00:35', 'SFO', '11:40', 'LIS', 'Flight Nr. 350', 'Flight Nr. 350 - SFO to LIS')
    const mail = { html, subject: 'Flight Cancel confirmation email', sender: 'TAP Air Portugal Flight Info', date: '2026-11-03T18:40:22Z' }
    expect(flightsIn(mail, eventsFor)).toMatchObject([{ airline: 'TP', number: '350', departs: '2026-12-08T00:35', cancelled: true }])
    expect(flightsIn({ ...mail, sender: 'Lena Marquardt' }, eventsFor)).toEqual([])
  })

  it('gives a flight taken from its event cancelled', () => {
    const html = cells('We are sorry to tell you that your flight TP350 from San Francisco to Lisbon has been cancelled, and that we will refund the ticket.')
    expect(flightsIn({ html, subject: 'Your flight has been cancelled', date: '2026-10-26T21:00:00Z' }, eventsFor)).toMatchObject([{ number: '350', cancelled: true, event: { id: 'id-TP350' } }])
  })

  it('takes no flight from an event on another day', () => {
    const html = bookingJson.replace('2026-11-11T15:10', '2026-11-13T15:10')
    expect(flightsIn({ html, date: sent }, eventsFor)).toMatchObject([{ number: '124', departs: '2026-11-13T15:10' }])
    expect(flightsIn({ html, date: sent }, eventsFor)[0].event).toBeUndefined()
    expect(flightsIn({ html: cells('Your trip to Lisbon'), date: sent }, eventsFor)).toEqual([])
  })

  it('takes no flight from an event that landed before the mail', () => {
    const html = cells('Thanks for flying with us on flight QR124 from Zürich to Doha. How was it?')
    expect(flightsIn({ html, subject: 'How was your flight?', date: '2026-11-12T08:00:00Z' }, eventsFor)).toEqual([])
    expect(flightsIn({ html, subject: 'Your flight is delayed', date: '2026-11-11T14:00:00Z' }, eventsFor)).toMatchObject([{ number: '124' }])
  })
})

describe('landedByEvent', () => {
  const event = { id: 'e1', start: '2026-11-11T14:10:00.000Z', end: '2026-11-11T19:50:00.000Z', summary: 'Flight to Doha (QR 124)' }
  const delayed = { airline: 'QR', number: '124', from: { code: 'ZRH' }, to: { code: 'DOH' }, departs: '2026-11-11T15:55', event }

  it('lands a flight no mail gives an arrival as long after it leaves as its event', () => {
    expect(landedByEvent(delayed)).toMatchObject({ arrives: '2026-11-11T23:35', minutes: 340 })
    expect(landedByEvent({ ...delayed, arrives: '2026-11-11T23:30' }).arrives).toBe('2026-11-11T23:30')
  })
})

describe('spanned', () => {
  it('gives a flight the instants it leaves and lands', () => {
    const zurich = { airline: 'QR', number: '124', from: { code: 'ZRH' }, to: { code: 'DOH' }, departs: '2026-11-11T15:10', arrives: '2026-11-11T22:50', minutes: 340 }
    expect(spanned(zurich).span).toEqual({ start: '2026-11-11T14:10:00.000Z', end: '2026-11-11T19:50:00.000Z', timeZone: 'Europe/Zurich', endTimeZone: 'Asia/Qatar' })
    const lisbon = { airline: 'TP', number: '350', from: { code: 'SFO' }, to: { name: 'Lisbon' }, departs: '2026-12-09T16:35', arrives: '2026-12-10T11:30' }
    expect(spanned(lisbon)).toBe(lisbon)
  })
})

const attached = (summary, start, end, method = 'PUBLISH') => ({ method, summary, description: 'Flight number: KL 606', start, end, allDay: false })
const seattle = attached('Your flight from SEA to AMS', '2027-01-14T21:20:00Z', '2027-01-15T09:40:00Z')

describe('flightsOf, with the events the mail carries', () => {
  it('takes a flight’s times from its own event', () => {
    const html = cells('KL 606', 'SEA', 'AMS', '14.01.2027')
    expect(flightsOf({ html, date: sent, events: [seattle] })).toMatchObject([{ number: '606', departs: '2027-01-14T13:20', arrives: '2027-01-15T10:40', minutes: 740 }])
  })

  it('keeps the times the text gives where no event is the flight’s', () => {
    const html = cells('KL 606', 'SEA', 'AMS', '14.01.2027 13:20')
    const elsewhere = attached('Your flight from AMS to OSL', '2027-01-15T12:00:00Z', '2027-01-15T13:45:00Z')
    expect(flightsOf({ html, date: sent, events: [elsewhere] })).toMatchObject([{ departs: '2027-01-14T13:20' }])
  })

  it('takes no times from an event a day off the flight’s', () => {
    const html = cells('KL 606', 'SEA', 'AMS', '15.01.2027 13:20')
    expect(flightsOf({ html, date: sent, events: [seattle] })).toMatchObject([{ departs: '2027-01-15T13:20' }])
  })
})

describe('attachedFor', () => {
  const flights = flightsOf({ html: cells('KL 606', 'SEA', 'AMS', '14.01.2027'), date: sent, events: [seattle] })

  it('takes a published event naming a flight’s airports as that flight', () => {
    expect(attachedFor(seattle, flights)).toBe(true)
  })

  it('leaves an invitation or another route as it is', () => {
    expect(attachedFor({ ...seattle, method: 'REQUEST' }, flights)).toBe(false)
    expect(attachedFor({ ...seattle, summary: 'Your flight from SEA to OSL', description: '' }, flights)).toBe(false)
  })
})
