async ({ until, $, press, keydown, click, pointAt, sleep, shot }) => {
  const seen = []
  const key = (k) => keydown(document.body, k)
  const tip = () => $('.tooltip')?.textContent

  await pointAt(await until('the preview', () => $('.list-row .snippet')))
  await sleep(600)
  seen.push(`preview: ${tip() ?? 'no tip'}`)
  await pointAt(null)
  await sleep(500)
  await pointAt(await until('the answered mark', () => $('.list-row .answered')))
  await until('the answered tip', () => tip())
  seen.push(`answered: ${tip()}`)
  await sleep(300)
  await shot('answered')
  await pointAt(null)

  await press('G C', () => (key('g'), key('c')))
  const planning = await until('the planning', () => [...document.querySelectorAll('.week .event, .day .event')].find((e) => /Quarterly planning/.test(e.textContent)))
  await click(planning)
  await until('the guests', () => $('.event-detail .attendees'))

  const lena = [...document.querySelectorAll('.event-detail .attendee-name button')].find((b) => /Lena/.test(b.textContent))
  await pointAt(lena)
  await until('the name tip', () => tip())
  seen.push(`guest: ${tip()}`)
  await sleep(300)
  await shot('guest')

  await pointAt(null)
  await sleep(500)
  const teams = [...document.querySelectorAll('.event-detail a')].find((a) => /Teams/.test(a.textContent))
  await pointAt(teams)
  await until('the link tip', () => tip())
  seen.push(`link: ${tip()}`)
  await sleep(300)
  await shot('link')
  return seen
}
