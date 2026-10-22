// Stills of the event view and the event editor, to see how they look:
//
//   SHOTS=<folder> scripts/demo/run.sh scripts/demo/examples/event-screens.js   (with calendar-writing.seed.json's mail)
async ({ sleep, $, keydown, shot }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const waitFor = async (test, timeout = 10000) => {
    for (const until = Date.now() + timeout; Date.now() < until; await sleep(100)) if (test()) return true
    return false
  }
  const eventNamed = (re) => [...document.querySelectorAll('.week .event')].find((e) => re.test(e.querySelector('.event-title')?.textContent ?? ''))

  key('g'), key('c')
  await waitFor(() => eventNamed(/Q4 planning/))
  // An invitation, with guests, a place, a link to join and notes.
  eventNamed(/Q4 planning/).click()
  await waitFor(() => $('.event-detail .invite-answers'))
  await sleep(600)
  await shot('event-invitation')
  seen.push(`invitation: ${$('.event-detail')?.textContent.slice(0, 120)}`)
  // An event of one's own.
  eventNamed(/Design review/).click()
  await waitFor(() => /Design review/.test($('.event-detail h2')?.textContent ?? '') && $('.event-detail .event-actions'))
  await sleep(600)
  await shot('event-own')
  key('Escape')
  await sleep(400)

  // The editor, from a line.
  key('c')
  await waitFor(() => $('input[aria-label="New event"]'))
  const line = $('input[aria-label="New event"]')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(line, 'Climbing fri 7pm for 2h at Boulderhalle')
  line.dispatchEvent(new Event('input', { bubbles: true }))
  await sleep(500)
  await shot('event-line')
  keydown(line, 'Tab')
  await waitFor(() => $('form[aria-label="New event"]'))
  const link = $('input[aria-label="Meeting link"]')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(link, 'https://zoom.us/j/98123456')
  link.dispatchEvent(new Event('input', { bubbles: true }))
  await sleep(600)
  await shot('event-editor')
  seen.push(`editor fields: ${[...document.querySelectorAll('.event-editor [aria-label]')].map((s) => s.getAttribute('aria-label')).join(', ')}`)
  // Made, it has Join for the link given.
  ;[...document.querySelectorAll('.event-editor button')].find((b) => /Make event/.test(b.textContent)).click()
  await waitFor(() => eventNamed(/Climbing/))
  eventNamed(/Climbing/).click()
  await waitFor(() => $('.event-detail .join'))
  await sleep(600)
  seen.push(`join: ${$('.event-detail .join')?.textContent} → ${$('.event-detail .join')?.getAttribute('href')}`)
  await shot('event-link')
  return seen
}
