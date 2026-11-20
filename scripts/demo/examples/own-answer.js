// Stills of an invitation the calendar asks again, whose mail says the user accepted: the card and the event agree, and
// the user's own line among the guests says Me.
//
//   SHOTS=<folder> scripts/demo/run.sh scripts/demo/examples/own-answer.js
async ({ sleep, until, $, keydown, row, shot }) => {
  const seen = []
  const text = (selector) => $(selector)?.textContent.replace(/\s+/g, ' ').trim()
  await until('the Advisory Board mail', () => row(/Advisory Board/)).catch(() => null)
  row(/Advisory Board/).click()
  await until('the card', () => $('.invite')).catch(() => null)
  await sleep(1500)
  seen.push(`card: ${text('.invite')}`)
  await shot('own-answer-mail')

  keydown(document.body, 'g'), keydown(document.body, 'c')
  const eventNamed = () => [...document.querySelectorAll('.week .event')].find((e) => /Advisory Board/.test(e.textContent))
  await until('the event', () => eventNamed()).catch(() => null)
  eventNamed().click()
  await until('the attendees', () => $('.event-detail .attendees')).catch(() => null)
  await sleep(800)
  seen.push(`going: ${[...document.querySelectorAll('.event-detail [aria-pressed=true]')].map((b) => b.textContent).join(', ') || 'none'}`)
  seen.push(`guests: ${[...document.querySelectorAll('.event-detail .attendees li')].map((li) => li.textContent).join(' | ')}`)
  await shot('own-answer-event')
  return seen
}
