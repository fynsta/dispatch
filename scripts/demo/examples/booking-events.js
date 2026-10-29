// A flight or a hotel stay that Gmail put in no calendar offers Add to calendar on its card: the new event's editor opens
// filled in, named as Gmail names them, and once made the card shows it with Show in calendar.
async ({ sleep, $, say, press, keydown, click, row, deliver, pointAt, button, shot }) => {
  const seen = []
  const until = async (check, ms = 20000) => {
    for (let waited = 0; !check(); waited += 200) {
      if (waited > ms) throw new Error(`Waited in vain: ${check}`)
      await sleep(200)
    }
  }
  const foot = (selector) => $(selector)?.innerText.replace(/\s+/g, ' ').trim() ?? 'none'
  const editor = () => $('.event-editor')
  const filled = () => [...editor().querySelectorAll('input, textarea, select')].map((f) => f.value).filter(Boolean).join(' | ')
  const back = () => press('U', () => keydown(document.body, 'u'))
  const ahead = (days) => new Date(Date.now() + days * 86_400_000)
  const long = (d) => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const short = (d) => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
  const pass = (d) => `${String(d.getDate()).padStart(2, '0')}${d.toLocaleString('en', { month: 'short' }).toUpperCase()}${String(d.getFullYear()).slice(2)}`
  const [arrive, leave, lisbon] = [ahead(37), ahead(38), ahead(12)]
  const cells = (...rows) => `<table>${rows.map((r) => `<tr><td>${r}</td></tr>`).join('')}</table>`

  try {
    await deliver({
      to: 'mila@test.local',
      from: 'Alpine Air <boardingpass@alpine-air.test>',
      subject: 'Boarding pass for your flight to Lisbon',
      html: `<p>Dear Mila Krause, we have issued the boarding pass for your upcoming flight.</p><table><tr><td>Seat</td><td>5C</td></tr><tr><td>${pass(lisbon)}</td></tr><tr><td>LX 2150</td></tr><tr><td>ZRH</td><td>LIS</td></tr><tr><td>Zurich</td><td>Lisbon</td></tr><tr><td>12:45</td><td>14:20</td></tr><tr><td>Boarding</td><td>12:20</td></tr><tr><td>Gate closes</td><td>12:35</td></tr></table>`,
    })
    await deliver({
      to: 'mila@test.local',
      // Not "Booking.com", which from another domain is a brand claimed, and shows no card.
      from: 'Stays <noreply@stays.test>',
      subject: '🛄 Thanks! Your booking is confirmed at Maple Inn by Wyndham Los Angeles LAX Airport Stadium Area',
      html: cells(
        'Confirmation: 3846190527',
        'Thanks Mila! Your booking in Los Angeles is confirmed.',
        `Maple Inn by Wyndham Los Angeles LAX Airport Stadium Area is expecting you on ${short(arrive)}`,
        'Check-in',
        `${long(arrive)} (16:00 - 00:00)`,
        'Check-out',
        `${long(leave)} (10:30 - 11:00)`,
        'Location',
        '480 North Alder Street Boulevard, Los Angeles, CA 90301, United States',
        'Phone',
        '+1 206-555-0173',
      ),
    })
    await until(() => row(/Maple Inn/) && row(/Boarding pass/))
    await sleep(1500)

    await say('Gmail put neither of these in the calendar', 2400)
    await click(row(/Boarding pass/))
    await until(() => button(/^Add to calendar$/))
    seen.push(`flight: ${foot('.flight-stubs-foot')}`)
    await pointAt(button(/^Add to calendar$/))
    await say('Add to calendar makes its event', 2000)
    await click(button(/^Add to calendar$/))
    await until(editor)
    seen.push(`flight editor: ${filled()}`)
    await sleep(600)
    await shot('flight-editor')
    await click($('[aria-label="Start date"]'))
    await sleep(400)
    await shot('date-picker')
    await click($('[aria-label="Start date"]'))
    await click($('[aria-label="Start time"]'))
    await sleep(400)
    await shot('time-picker')
    keydown($('[aria-label="Start time"]'), 'Escape')
    await say('It leaves on Zurich’s clock and lands on Lisbon’s', 3000)
    await click(button(/Make event/))
    await until(() => !editor() && button(/Show in calendar/))
    seen.push(`flight after: ${foot('.flight-stubs-foot')}`)
    await pointAt(button(/Show in calendar/))
    await say('Now the card shows it', 1800)
    await pointAt(null)
    await back()
    await sleep(800)

    await click(row(/Maple Inn/))
    await until(() => button(/^Add to calendar$/))
    seen.push(`stay: ${foot('.hotel-stay-foot')}`)
    await pointAt(button(/^Add to calendar$/))
    await say('A hotel stay, all day from check-in to check-out', 2400)
    await click(button(/^Add to calendar$/))
    await until(editor)
    seen.push(`stay editor: ${filled()}`)
    await sleep(600)
    await shot('stay-editor')
    await say('A stay runs from check-in through check-out', 2600)
    await click(button(/Make event/))
    await until(() => !editor() && button(/Show in calendar/))
    seen.push(`stay after: ${foot('.hotel-stay-foot')}`)
    await click(button(/Show in calendar/))
    await until(() => $('.calendar') && /Stay at Maple Inn/.test($('.calendar').innerText))
    seen.push(`calendar: open, with ${$('.calendar').innerText.match(/Stay at Maple Inn[^\n]*/)[0]}`)
    await sleep(3000)
  } catch (e) {
    seen.push(`failed: ${e.message}`, `rows: ${[...document.querySelectorAll('.list-row')].map((r) => r.innerText.replace(/\s+/g, ' ').slice(0, 60)).join(' / ')}`)
  }
  return seen
}
