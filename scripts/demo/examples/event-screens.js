// Stills of the event view and the event editor, to see how they look:
//
//   SHOTS=<folder> scripts/demo/run.sh scripts/demo/examples/event-screens.js   (with calendar-writing.seed.json's mail)
async ({ sleep, until, $, keydown, setValue, shot }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const eventNamed = (re) => [...document.querySelectorAll('.week .event')].find((e) => re.test(e.querySelector('.event-title')?.textContent ?? ''))

  key('g'), key('c')
  await until('the week', () => eventNamed(/Q4 planning/), 10000).catch(() => null)
  // An invitation, with guests, a place, a link to join and notes.
  eventNamed(/Q4 planning/).click()
  await until('the invitation', () => $('.event-detail .invite-answers'), 10000).catch(() => null)
  await sleep(600)
  await shot('event-invitation')
  seen.push(`invitation: ${$('.event-detail')?.textContent.slice(0, 120)}`)
  // An event of one's own.
  eventNamed(/Design review/).click()
  await until('the event', () => /Design review/.test($('.event-detail h2')?.textContent ?? '') && $('.event-detail .event-actions'), 10000).catch(() => null)
  await sleep(600)
  await shot('event-own')
  key('Escape')
  await sleep(400)

  // The editor, from a line.
  key('c')
  await until('the line', () => $('input[aria-label="New event"]'), 10000).catch(() => null)
  const line = $('input[aria-label="New event"]')
  setValue(line, 'Climbing fri 7pm for 2h at Boulderhalle')
  await sleep(500)
  await shot('event-line')
  keydown(line, 'Tab')
  await until('the editor', () => $('form[aria-label="New event"]'), 10000).catch(() => null)
  const link = $('input[aria-label="Meeting link"]')
  setValue(link, 'https://zoom.us/j/98123456')
  await sleep(600)
  await shot('event-editor')
  seen.push(`editor fields: ${[...document.querySelectorAll('.event-editor [aria-label]')].map((s) => s.getAttribute('aria-label')).join(', ')}`)
  // Made, it has Join for the link given.
  ;[...document.querySelectorAll('.event-editor button')].find((b) => /Make event/.test(b.textContent)).click()
  await until('the event', () => eventNamed(/Climbing/), 10000).catch(() => null)
  eventNamed(/Climbing/).click()
  await until('the join link', () => $('.event-detail .join'), 10000).catch(() => null)
  await sleep(600)
  seen.push(`join: ${$('.event-detail .join')?.textContent} → ${$('.event-detail .join')?.getAttribute('href')}`)
  await shot('event-link')
  return seen
}
