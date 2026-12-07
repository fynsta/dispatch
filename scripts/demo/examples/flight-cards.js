async ({ sleep, until, $, say, press, keydown, click, row, deliver, pointAt, button, shot }) => {
  const seen = []
  const card = () => $('.flight-stubs')
  const lines = () => [...document.querySelectorAll('.flight-stubs .flight-stub, .flight-stubs .booked-change, .flight-stubs .booked-foot')].map((l) => l.innerText.replace(/\s+/g, ' ').trim())
  const back = () => press('U', () => keydown(document.body, 'u'))
  const ahead = (days) => {
    const d = new Date(Date.now() + days * 86_400_000)
    const pad = (n) => String(n).padStart(2, '0')
    const month = d.toLocaleString('en', { month: 'short' })
    return { iso: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, pass: `${pad(d.getDate())}${month.toUpperCase()}${String(d.getFullYear()).slice(2)}`, ticket: `${pad(d.getDate())}${month}${d.getFullYear()}` }
  }
  const doha = ahead(9)
  const hongKong = ahead(10)
  const rome = ahead(12)
  const lisbon = ahead(16)
  const reservation = ([number, from, fromName, departs, to, toName, arrives]) =>
    JSON.stringify({
      '@context': 'http://schema.org',
      '@type': 'FlightReservation',
      reservationNumber: 'HBRWDK',
      reservationFor: {
        '@type': 'Flight',
        flightNumber: number,
        airline: { '@type': 'Airline', name: 'Qatar Airways', iataCode: 'QR' },
        departureAirport: { '@type': 'Airport', name: fromName, iataCode: from },
        departureTime: departs,
        arrivalAirport: { '@type': 'Airport', name: toName, iataCode: to },
        arrivalTime: arrives,
      },
    })

  try {
    await deliver({
      to: 'mila@test.local',
      from: 'Travel Desk <noreply@trips.test>',
      subject: 'Your flight to Hong Kong is booked',
      html: `<script type="application/ld+json">[${[
        ['96', 'ZRH', 'Zurich Airport', `${doha.iso}T15:10:00`, 'DOH', 'Hamad International', `${doha.iso}T22:50:00`],
        ['306', 'DOH', 'Hamad International', `${hongKong.iso}T01:55:00`, 'HKG', 'Hong Kong International', `${hongKong.iso}T14:50:00`],
      ]
        .map(reservation)
        .join(',')}]</script><p>Hi Mila,</p><p>your flights from Hamburg to Singapore are booked. Have a good trip!</p>`,
    })
    await deliver({
      to: 'mila@test.local',
      from: 'Alpine Air <boardingpass@alpine-air.test>',
      subject: 'Boarding pass for your flight to Rome',
      html: `<p>Dear Mila Krause, we have issued the boarding pass for your upcoming flight.</p><table><tr><td>Seat</td><td>5C</td></tr><tr><td>${rome.pass}</td></tr><tr><td>LX 1902</td></tr><tr><td>ZRH</td><td>FCO</td></tr><tr><td>Zurich</td><td>Rome Fiumicino</td></tr><tr><td>12:45</td><td>14:20</td></tr><tr><td>Boarding</td><td>12:20</td></tr><tr><td>Gate closes</td><td>12:35</td></tr></table>`,
    })
    await deliver({
      to: 'mila@test.local',
      from: 'Atlantic Air <no-reply@atlantic-air.test>',
      subject: `KRAUSE / MILA ${lisbon.ticket.toUpperCase()} ZRH LIS`,
      html: `<p>ELECTRONIC TICKET RECEIPT</p><table><tr><td>ZURICH AIRPORT</td><td>LISBON AIRPORT</td></tr><tr><td>TP935</td></tr><tr><td>06:00</td></tr><tr><td>${lisbon.ticket}</td></tr><tr><td>08:45</td></tr><tr><td>${lisbon.ticket}</td></tr><tr><td>NVB (2): ${lisbon.ticket}</td><td>NVA (3): ${lisbon.ticket}</td></tr></table>`,
    })
    await until('the mail', () => row(/KRAUSE/) && row(/Boarding pass/) && row(/Hong Kong/))
    await sleep(1500)

    await say('A booking shows its flights above the message', 2200)
    await click(row(/Hong Kong is booked/))
    await until('the flight card', card)
    seen.push(`booking: ${lines().join(' | ')}`)
    await pointAt(card())
    await shot('flight-booking')
    await say('Read from the markup the booking carries', 2600)
    await say('The first is already in the calendar', 2400)
    await pointAt(await until('Show in calendar', () => button(/Show in calendar/)))
    seen.push(`in the calendar: ${button(/Show in calendar/).closest('.flight-stub').getAttribute('aria-label')}`)
    await sleep(1200)
    await pointAt(null)
    await back()
    await sleep(800)

    await say('A boarding pass without markup is read from its text', 2400)
    await click(row(/Boarding pass/))
    await until('the LX 1902 card', () => card() && /LX 1902/.test(lines().join()))
    seen.push(`boarding pass: ${lines().join(' | ')}`)
    await pointAt(card())
    await say('Its airports, times and how long it takes', 2400)
    await pointAt(null)
    await back()
    await sleep(800)

    await say('So is a ticket that writes its airports out', 2600)
    await click(row(/KRAUSE/))
    await until('the TP 935 card', () => card() && /TP 935/.test(lines().join()))
    seen.push(`ticket: ${lines().join(' | ')}`)
    await pointAt(card())
    await shot('flight-ticket')
    await say('Add to calendar makes its event', 1800)
    await click(button(/Add to calendar/))
    const show = await until('Show in calendar', () => button(/Show in calendar/))
    seen.push(`after adding: ${lines().join(' | ')}`)
    await say('Show in calendar opens it', 1800)
    await click(show)
    await until('the flight in the calendar', () => $('.calendar') && /Flight to Lisbon \(TP 935\)/.test($('.calendar').innerText))
    seen.push(`calendar: open, with ${$('.calendar').innerText.match(/Flight to Lisbon \(TP 935\)/)[0]}`)
    await sleep(4000)
  } catch (e) {
    seen.push(`failed: ${e.message}`, `rows: ${[...document.querySelectorAll('.list-row')].map((r) => r.innerText.replace(/\s+/g, ' ').slice(0, 60)).join(' / ')}`, `card: ${lines().join(' | ') || 'none'}`)
  }
  return seen
}
