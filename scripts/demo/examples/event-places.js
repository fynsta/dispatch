// The editor's Where field suggesting places as one is typed (the seed's `places` stand in for Photon), taking one with ↵,
// and the event made with it.
async ({ sleep, until, $, say, press, keydown, click, typeIn }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const keyIn = (el, k, modifiers) => keydown(el, k, modifiers)
  const options = () => [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent)

  await say('Where suggests places as you type', 1600)
  await press('G C', () => (key('g'), key('c')))
  await until('the week', () => document.querySelector('.week .event'), 10000).catch(() => null)
  await press('C', () => key('c'))
  await until('the line', () => $('input[aria-label="New event"]'), 10000).catch(() => null)
  const line = $('input[aria-label="New event"]')
  await typeIn(line, 'Climbing fri 7pm for 2h', 45)
  await sleep(500)
  await press('Tab', () => keyIn(line, 'Tab'))
  await until('the editor', () => $('form[aria-label="New event"]'), 10000).catch(() => null)

  const where = $('.event-editor input[aria-label="Where"]')
  where.focus()
  await typeIn(where, 'boulder', 90)
  await until('the suggestions', () => options().length, 10000).catch(() => null)
  seen.push(`suggested: ${options().join(' | ')}`)
  await say('Places come up as the name is typed', 2400)
  await press('↓', () => keyIn(where, 'ArrowDown'))
  await sleep(900)
  await press('↵', () => keyIn(where, 'Enter'))
  await until('the suggestions to close', () => !options().length, 10000).catch(() => null)
  seen.push(`where: ${where.value}`)
  await say('↵ takes the one marked', 2200)

  await click([...document.querySelectorAll('.event-editor button')].find((b) => /Make event/.test(b.textContent)))
  await until('the event', () => [...document.querySelectorAll('.week .event')].find((e) => /Climbing/.test(e.textContent)), 10000).catch(() => null)
  seen.push(`made: ${[...document.querySelectorAll('.week .event')].find((e) => /Climbing/.test(e.textContent))?.title.replace(/\n/g, ' · ')}`)
  await say('')
  return seen
}
