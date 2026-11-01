// A stay whose mail says when to check in and out shows those times in the calendar: a check-in and a check-out at their
// hours, besides its nights all day, each opening the stay.
async ({ sleep, $, say, click, row, deliver, pointAt, button }) => {
  const seen = []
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
  const events = () => [...document.querySelectorAll('.calendar .event')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()).filter((t) => /Bergsicht/.test(t))
  const part = (name) => [...document.querySelectorAll('.calendar .event')].find((e) => e.innerText.includes(name))

  try {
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
    await sleep(1200)

    await say('A hotel’s mail says when to check in and out', 2400)
    await click(row(/Zermatt/))
    await until(() => button(/Show in calendar/))
    await pointAt($('.booked-cards'))
    await sleep(1800)
    await say('Its stay in the calendar is all day, as Gmail made it', 2400)
    await click(button(/Show in calendar/))
    await until(() => part('Check-in · Hotel Bergsicht') && part('Check-out · Hotel Bergsicht'))
    seen.push(`calendar: ${events().join(' | ')}`)
    await pointAt(part('Check-in'))
    await say('Dispatch shows check-in at 15:00 on the first day…', 2600)
    await pointAt(part('Check-out'))
    await say('…and check-out by 10:00 on the last, the nights all day between', 2800)
    await click(part('Check-out'))
    await until(() => $('.event-detail') && /Stay at Hotel Bergsicht/.test($('.event-detail').innerText))
    seen.push(`opened: ${$('.event-detail').innerText.split('\n')[0]}`)
    await say('Each opens the stay', 2400)
    await pointAt(null)
    await sleep(1200)
  } catch (e) {
    seen.push(`failed: ${e.message}`, `calendar: ${events().join(' | ') || 'none'}`)
  }
  return seen
}
