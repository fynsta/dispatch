// Mail that books a train, a table, a ticket or an appointment shows it in a card above it, read from the markup it carries
// or from its text, with Show in calendar for the event Gmail made of it, else Add to calendar.
async ({ sleep, $, say, press, keydown, click, row, deliver, pointAt, button, shot }) => {
  const seen = []
  const until = async (check, ms = 20000) => {
    for (let waited = 0; !check(); waited += 200) {
      if (waited > ms) throw new Error(`Waited in vain: ${check}`)
      await sleep(200)
    }
  }
  const card = () => $('.booked-cards')
  const lines = () => [...document.querySelectorAll('.booked-cards .booked-head, .booked-cards .booked-row, .booked-cards .booked-foot, .booked-change')].map((l) => l.innerText.replace(/\s+/g, ' ').trim())
  const back = () => press('U', () => keydown(document.body, 'u'))
  const ahead = (days) => new Date(Date.now() + days * 86_400_000)
  const pad = (n) => String(n).padStart(2, '0')
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  // As Deutsche Bahn's tables give a day: "Fri, 20.11.26".
  const db = (d) => `${d.toLocaleDateString('en-GB', { weekday: 'short' })}, ${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${String(d.getFullYear()).slice(2)}`
  const long = (d) => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const [train, dinner, game, bike] = [ahead(9), ahead(12), ahead(14), ahead(5)]
  const cells = (...rows) => `<table>${rows.map((r) => `<tr>${[r].flat().map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`

  try {
    await deliver({
      to: 'mila@test.local',
      from: 'Rail Travel <tickets@rail.test>',
      subject: 'Your booking confirmation (Order 842163957201)',
      html: `<p>Dear Mila Krause,</p><p>thank you for your booking. Your ticket is attached.</p><p>Order number: 842163957201</p>${cells(
        ['Stop', 'Date', 'Time', 'Platform', 'Products', 'Reservation'],
        ['Frankfurt(Main)Hbf', db(train), 'dep 10:58', '9', 'ICE 571', 'Car 21, Seat 72, 1 window'],
        ['Mannheim Hbf', db(train), 'arr 11:36', '3', '', ''],
        ['Mannheim Hbf', db(train), 'dep 11:46', '4', 'IC 2013', 'Car 5, Seat 12, 1 aisle'],
        ['Stuttgart Hbf', db(train), 'arr 12:44', '9', '', ''],
      )}<p>Have a pleasant journey.</p>`,
    })
    await deliver({
      to: 'mila@test.local',
      from: 'Tables <noreply@tables.test>',
      subject: 'Your reservation at Bellavista is confirmed',
      html: `<p>Hi Mila, you're all set.</p>${cells('Bellavista', `${long(dinner)} at 7:30 PM`, 'Party of 4', 'Address: Lindenstraße 16, 60322 Frankfurt am Main', 'Phone: +49 69 5550142', 'Confirmation number: TF9953204')}`,
    })
    const reservation = {
      '@context': 'http://schema.org',
      '@type': 'EventReservation',
      reservationNumber: '41-59324/LB7',
      reservationFor: { '@type': 'SportsEvent', name: 'Seattle Hawks vs. Denver Peaks', startDate: `${iso(game)}T13:25:00-08:00`, location: { '@type': 'Place', name: 'Meridian Stadium', address: { '@type': 'PostalAddress', streetAddress: '1001 Stadium Dr', addressLocality: 'Inglewood', addressRegion: 'CA', postalCode: '90301' } } },
      reservedTicket: [5, 6].map((seat) => ({ '@type': 'Ticket', ticketedSeat: { '@type': 'Seat', seatSection: '112', seatRow: '10', seatNumber: String(seat) } })),
    }
    await deliver({
      to: 'mila@test.local',
      from: 'Tickets <orders@tickets.test>',
      subject: 'You got tickets to Seattle Hawks vs. Denver Peaks',
      html: `<script type="application/ld+json">${JSON.stringify(reservation)}</script><p>You got the tickets. See you at Meridian Stadium!</p>`,
    })
    await deliver({
      to: 'mila@test.local',
      from: 'Swapfiets <hello@swapfiets.test>',
      subject: 'Your appointment with Swapfiets',
      html: `<p>Hi Mila,</p><p>Your appointment with Swapfiets is confirmed. See you soon!</p>${cells(['When', `${long(bike)}, 17:30`], ['Where', 'Swapfiets Store Frankfurt'], ['Address:', 'Ahornstraße 98, 60316 Frankfurt am Main'])}`,
    })
    await until(() => row(/Order 842163957201/) && row(/Bellavista/) && row(/Rams/) && row(/Swapfiets/))
    await sleep(1500)

    await say('A train booking shows its journey above the message', 2400)
    await click(row(/Order 842163957201/))
    await until(card)
    seen.push(`train: ${lines().join(' | ')}`)
    await pointAt(card())
    await shot('train-booking')
    await say('Read from its text: stations, times, platforms and seats', 2800)
    await say('Where it changes, and how long one waits', 2400)
    await pointAt(button(/Show in calendar/))
    await say('The first leg is the event Gmail put in the calendar', 2600)
    await pointAt(null)
    await back()
    await sleep(800)

    await say('A table at a restaurant, and for how many', 2400)
    await click(row(/Bellavista/))
    await until(() => card() && /Bellavista/.test(lines().join()))
    seen.push(`table: ${lines().join(' | ')}`)
    await pointAt(card())
    await shot('table-booking')
    await sleep(2200)
    await pointAt(null)
    await back()
    await sleep(800)

    await say('Tickets, read from the markup they carry, with the seats', 2800)
    await click(row(/Hawks/))
    await until(() => card() && /Meridian/.test(lines().join()))
    seen.push(`ticket: ${lines().join(' | ')}`)
    await pointAt(card())
    await shot('ticket-booking')
    await sleep(2200)
    await pointAt(null)
    await back()
    await sleep(800)

    await say('An appointment Gmail hasn’t put in the calendar yet', 2600)
    await click(row(/Swapfiets/))
    await until(() => card() && /Swapfiets/.test(lines().join()))
    seen.push(`appointment: ${lines().join(' | ')}`)
    await pointAt(button(/Add to calendar/))
    await say('Add to calendar makes it, titled as Gmail would', 2600)
    await pointAt(null)
    await back()
    await sleep(800)

    await say('Show in calendar opens the game’s event', 2200)
    await click(row(/Hawks/))
    await until(() => card() && button(/Show in calendar/))
    await click(button(/Show in calendar/))
    await until(() => $('.calendar') && /Seattle Hawks vs\. Denver Peaks/.test($('.calendar').innerText))
    seen.push(`calendar: open, with ${$('.calendar').innerText.match(/Seattle Hawks vs\. Denver Peaks/)[0]}`)
    await sleep(3500)
  } catch (e) {
    seen.push(`failed: ${e.message}`, `rows: ${[...document.querySelectorAll('.list-row')].map((r) => r.innerText.replace(/\s+/g, ' ').slice(0, 60)).join(' / ')}`, `card: ${lines().join(' | ') || 'none'}`)
  }
  return seen
}
