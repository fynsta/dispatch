// J and K go through the week's events past a stay whose check-in and check-out show at their times: those are the
// stay, selected with it, and J goes on to the next event.
async ({ sleep, $, say, press, keydown, click, row, deliver, button }) => {
  const seen = []
  const key = (k) => keydown(document.body, k)
  const until = async (check, ms = 20000) => {
    for (let waited = 0; !check(); waited += 200) {
      if (waited > ms) throw new Error(`Waited in vain: ${check}`)
      await sleep(200)
    }
  }
  // This week's Wednesday, from which the seed counts its days, as the calendar's weeks begin on Sunday.
  const today = new Date()
  const on = (day) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - today.getDay() + 3 + day)
  const pad = (n) => String(n).padStart(2, '0')
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  const part = (name) => [...document.querySelectorAll('.calendar .event')].find((e) => e.innerText.includes(name))
  const selected = () => [...new Set([...document.querySelectorAll('.calendar .selected')].map((e) => (e.querySelector('.event-title') ?? e).textContent.trim()))].join(' + ') || '(none)'

  const lodging = {
    '@context': 'http://schema.org',
    '@type': 'LodgingReservation',
    reservationNumber: 'ALP-88120',
    reservationFor: { '@type': 'Hotel', name: 'Hotel Bergsicht', address: { '@type': 'PostalAddress', streetAddress: 'Bahnhofstrasse 4', postalCode: '3920', addressLocality: 'Zermatt', addressCountry: 'Switzerland' } },
    checkinDate: `${iso(on(0))}T15:00:00`,
    checkoutDate: `${iso(on(2))}T10:00:00`,
  }
  await deliver({
    to: 'mila@test.local',
    from: 'Hotel Bergsicht <stay@alpenblick.test>',
    subject: 'Your stay in Zermatt',
    html: `<script type="application/ld+json">${JSON.stringify(lodging)}</script><p>Dear Mila,</p><p>we look forward to welcoming you to Zermatt.</p>`,
  })
  await until(() => row(/Zermatt/))
  await click(row(/Zermatt/))
  await until(() => button(/Show in calendar/))
  await click(button(/Show in calendar/))
  await until(() => part('Check-in · Hotel Bergsicht') && part('Check-out · Hotel Bergsicht'))
  await press('U', () => key('u'))
  $('.week-grid').scrollTop = 8 * 64
  await sleep(600)

  seen.push(`shown: ${selected()}`)
  await say('A stay’s check-in and check-out are the stay, and J goes on past them', 2400)
  for (let i = 0; i < 3; i++) {
    await press('J', () => key('j'))
    await sleep(900)
    seen.push(`J: ${selected()}`)
  }
  await say('K comes back to the stay')
  for (let i = 0; i < 3; i++) {
    await press('K', () => key('k'))
    await sleep(900)
    seen.push(`K: ${selected()}`)
  }
  await say('')
  return seen
}
