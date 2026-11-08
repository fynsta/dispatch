// Esc ends a tour, once nothing else takes it: Esc first goes back from the conversation the tour had opened, then
// ends the tour.
async ({ sleep, $, say, press, keydown, typeIn, click, pointAt }) => {
  const seen = []
  const until = async (test, ms = 15000) => {
    for (const end = Date.now() + ms; !test() && Date.now() < end; ) await sleep(100)
    return test()
  }
  const card = () => ($('.tour-card') ? `${$('.tour-card .muted')?.textContent} ${$('.tour-card h3')?.textContent}` : 'no tour')

  await until(() => $('.list-row'))
  await say('⌘K → Tour: General', 1400)
  await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  await typeIn($('.palette-input input'), 'tour general', 70)
  await sleep(400)
  await click([...document.querySelectorAll('.palette-item')].find((i) => i.children[0]?.textContent === 'Tour: General'))
  await until(() => $('.tour-card'))
  seen.push(`tour: ${card()}`)
  await say('Skip tour says its key', 600)
  await pointAt([...document.querySelectorAll('.tour-card button')].find((b) => b.textContent === 'Skip tour'), 1600)
  seen.push(`tooltip: ${$('[role=tooltip]')?.textContent ?? 'none'}`)
  await pointAt(null)
  await press('O', () => keydown(document.body, 'o'))
  await until(() => $('.reader'))
  await sleep(800)
  await say('Esc goes back from the conversation first…')
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(1000)
  seen.push(`after the first Esc: reading ${Boolean($('.reader h1'))}, ${card()}`)
  await say('…and then ends the tour')
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(1200)
  seen.push(`after the second Esc: ${card()}`)
  await say('')
  return seen
}
