// Mail that books a hotel shows the stay in a card above it: from the text of a Booking.com confirmation, which carries no
// markup, and from the LodgingReservation a hotel's own mail carries, with Show in calendar for the stay Gmail put there.
async ({ sleep, $, say, press, keydown, click, row, deliver, pointAt, button, shot }) => {
  const seen = []
  const until = async (check, ms = 20000) => {
    for (let waited = 0; !check(); waited += 200) {
      if (waited > ms) throw new Error(`Waited in vain: ${check}`)
      await sleep(200)
    }
  }
  const card = () => $('.hotel-stays')
  const lines = () => [...document.querySelectorAll('.hotel-stay-head, .hotel-stay-days, .hotel-stay-foot')].map((l) => l.innerText.replace(/\s+/g, ' ').trim())
  const back = () => press('U', () => keydown(document.body, 'u'))
  const ahead = (days) => new Date(Date.now() + days * 86_400_000)
  const pad = (n) => String(n).padStart(2, '0')
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  const long = (d) => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const short = (d) => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
  const [arrive, leave] = [ahead(37), ahead(38)]
  const [zermatt, home] = [ahead(60), ahead(67)]
  const cells = (...rows) => `<table>${rows.map((r) => `<tr><td>${r}</td></tr>`).join('')}</table>`

  try {
    await deliver({
      to: 'mila@test.local',
      // Not "Booking.com", which from another domain is a brand claimed, and shows no card.
      from: 'Stays <noreply@stays.test>',
      subject: '🛄 Thanks! Your booking is confirmed at Maple Inn by Wyndham Los Angeles LAX Airport Stadium Area',
      html: cells(
        'Confirmation: 3846190527',
        'PIN: 4417 (Confidential)',
        'Thanks Mila! Your booking in Los Angeles is confirmed.',
        `Maple Inn by Wyndham Los Angeles LAX Airport Stadium Area is expecting you on ${short(arrive)}`,
        'Reservation details',
        'Check-in',
        `${long(arrive)} (16:00 - 00:00)`,
        'Check-out',
        `${long(leave)} (10:30 - 11:00)`,
        'Your reservation',
        '1 night, King Room - Non-Smoking',
        'Location',
        '480 North Alder Street Boulevard, Los Angeles, CA 90301, United States',
        'Phone',
        '+1 206-555-0173',
      ),
    })
    const lodging = {
      '@context': 'http://schema.org',
      '@type': 'LodgingReservation',
      reservationNumber: 'ALP-88120',
      reservationFor: { '@type': 'Hotel', name: 'Hotel Bergsicht', address: { '@type': 'PostalAddress', streetAddress: 'Bahnhofstrasse 4', postalCode: '3920', addressLocality: 'Zermatt', addressCountry: 'Switzerland' }, telephone: '+41 27 966 26 00' },
      checkinDate: `${iso(zermatt)}T15:00:00+01:00`,
      checkoutDate: `${iso(home)}T10:00:00+01:00`,
    }
    await deliver({
      to: 'mila@test.local',
      from: 'Hotel Bergsicht <stay@alpenblick.test>',
      subject: 'Your week in Zermatt',
      html: `<script type="application/ld+json">${JSON.stringify(lodging)}</script><p>Dear Mila,</p><p>we look forward to welcoming you to Zermatt.</p>`,
    })
    await until(() => row(/Maple Inn/) && row(/Zermatt/))
    await sleep(1500)

    await say('A hotel booking shows its stay above the message', 2400)
    await click(row(/Maple Inn/))
    await until(card)
    seen.push(`booking.com: ${lines().join(' | ')}`)
    await pointAt(card())
    await shot('hotel-booking')
    await say('Read from its text, as Booking.com sends no markup', 2800)
    await say('Check-in from when, check-out by when, by the hotel’s clock', 2800)
    await pointAt(button(/^Directions$/))
    await say('Directions opens Maps', 1800)
    seen.push(`directions: ${button(/^Directions$/)?.title}`)
    await pointAt(null)
    await back()
    await sleep(800)

    await say('A hotel’s own mail carries markup, which is read first', 2600)
    await click(row(/Zermatt/))
    await until(() => card() && /Bergsicht/.test(lines().join()))
    seen.push(`markup: ${lines().join(' | ')}`)
    await pointAt(card())
    await say('A week in Zermatt, which Gmail put in the calendar', 2600)
    await click(button(/Show in calendar/))
    await until(() => $('.calendar') && /Stay at Hotel Bergsicht/.test($('.calendar').innerText))
    seen.push(`calendar: open, with ${$('.calendar').innerText.match(/Stay at Hotel Bergsicht/)[0]}`)
    await sleep(3000)
  } catch (e) {
    seen.push(`failed: ${e.message}`, `rows: ${[...document.querySelectorAll('.list-row')].map((r) => r.innerText.replace(/\s+/g, ' ').slice(0, 60)).join(' / ')}`, `card: ${lines().join(' | ') || 'none'}`)
  }
  return seen
}
