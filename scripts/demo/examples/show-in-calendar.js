async ({ sleep, until, $, click, row, deliver, button, shot }) => {
  const seen = []
  const today = new Date()
  const wednesday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7) + 2)
  const on = (day) => new Date(wednesday.getFullYear(), wednesday.getMonth(), wednesday.getDate() + day)
  const pad = (n) => String(n).padStart(2, '0')
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

  const lodging = {
    '@context': 'http://schema.org',
    '@type': 'LodgingReservation',
    reservationNumber: 'ALP-88120',
    reservationFor: { '@type': 'Hotel', name: 'Hotel Bergsicht', address: { '@type': 'PostalAddress', streetAddress: 'Bahnhofstrasse 4', postalCode: '3920', addressLocality: 'Zermatt', addressCountry: 'Switzerland' } },
    checkinDate: `${iso(on(5))}T15:00:00`,
    checkoutDate: `${iso(on(7))}T10:00:00`,
  }
  await deliver({
    to: 'mila@test.local',
    from: 'Hotel Bergsicht <stay@alpenblick.test>',
    subject: 'Your stay in Zermatt',
    html: `<script type="application/ld+json">${JSON.stringify(lodging)}</script><p>Dear Mila,</p><p>we look forward to welcoming you to Zermatt.</p>`,
  })
  await until('the mail', () => row(/Zermatt/))
  await click(row(/Zermatt/))
  await click(await until('Add to calendar', () => button(/Add to calendar/)))
  await until('Show in calendar', () => button(/Show in calendar/), 30000)
  await sleep(15000)
  await click(button(/Show in calendar/))
  await sleep(3000)
  seen.push(`check-in ${iso(on(5))}, ${Intl.DateTimeFormat().resolvedOptions().timeZone}`)
  seen.push(`week ${document.body.innerText.match(/\w+ \d+ – [\w ]*\d+, \d{4}/)?.[0]}`)
  seen.push(`opened ${Boolean($('.calendar .event-detail'))}`)
  await shot('show-in-calendar')
  return seen
}
