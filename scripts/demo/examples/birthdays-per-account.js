async ({ sleep, until, $, keydown, click, shot }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const texts = (selector) => [...document.querySelectorAll(selector)].map((n) => n.textContent.replace(/\s+/g, ' ').trim())
  const lena = () => [...document.querySelectorAll('.all-day-event, .event')].filter((e) => /Lena Vogel/.test(e.textContent))

  key('g')
  key('c')
  await until('Lena’s birthday', () => lena().length, 60000)
  await sleep(800)
  seen.push(`sidebar: ${texts('nav').join(' | ')}`)
  seen.push(`Lena shown ${lena().length} time(s); all-day: ${texts('.all-day-event').join(' | ')}`)
  await shot('birthdays-sidebar')

  await click(lena()[0])
  await until('the card', () => $('.event-detail h2'))
  await until('the age', () => /turns/.test($('.event-detail').textContent))
  await sleep(500)
  seen.push(`card: ${$('.event-detail').textContent.replace(/\s+/g, ' ').trim()}`)
  await shot('birthday-card')
  return seen
}
