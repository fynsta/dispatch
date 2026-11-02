// Stills of an invitation the calendar asks again, whose mail says the user accepted: the card and the event agree, and
// the user's own line among the guests says Me.
//
//   SHOTS=<folder> scripts/demo/run.sh scripts/demo/examples/own-answer.js
async ({ sleep, $, keydown, row, shot }) => {
  const seen = []
  const waitFor = async (test, timeout = 20000) => {
    for (const until = Date.now() + timeout; Date.now() < until; await sleep(100)) if (test()) return true
    return false
  }
  const text = (selector) => $(selector)?.textContent.replace(/\s+/g, ' ').trim()
  await waitFor(() => row(/Advisory Board/))
  row(/Advisory Board/).click()
  await waitFor(() => $('.invite'))
  await sleep(1500)
  seen.push(`card: ${text('.invite')}`)
  await shot('own-answer-mail')

  keydown(document.body, 'g'), keydown(document.body, 'c')
  const eventNamed = () => [...document.querySelectorAll('.week .event')].find((e) => /Advisory Board/.test(e.textContent))
  await waitFor(() => eventNamed())
  eventNamed().click()
  await waitFor(() => $('.event-detail .attendees'))
  await sleep(800)
  seen.push(`going: ${[...document.querySelectorAll('.event-detail [aria-pressed=true]')].map((b) => b.textContent).join(', ') || 'none'}`)
  seen.push(`guests: ${[...document.querySelectorAll('.event-detail .attendees li')].map((li) => li.textContent).join(' | ')}`)
  await shot('own-answer-event')
  return seen
}
