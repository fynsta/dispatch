// Subscribing to a calendar, left with Esc, goes back to where it was asked for: the inbox from ⌘K, Settings →
// Calendars from there.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click }) => {
  const seen = []
  const until = async (test, ms = 15000) => {
    for (const end = Date.now() + ms; !test() && Date.now() < end; ) await sleep(100)
    return test()
  }
  const field = () => $('input[aria-label="Calendar address"]')
  const where = () => ($('.settings') ? `Settings → ${$('.settings-body h2')?.textContent}` : `${$('.section-head-heading')?.textContent ?? 'the window'}`)
  const run = async (name) => {
    await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
    await typeIn($('.palette-input input'), name.toLowerCase(), 60)
    await sleep(400)
    await click([...document.querySelectorAll('.palette-item')].find((i) => i.children[0]?.textContent === name))
  }

  await until(() => $('.list-row'))
  await say('⌘K → Subscribe to a calendar', 1200)
  await run('Subscribe to a calendar')
  await until(() => field())
  await sleep(900)
  await say('Esc goes back to the inbox')
  await press('Esc', () => keyHere('Escape'))
  await sleep(1000)
  seen.push(`from ⌘K, after Esc: subscribing ${Boolean(field())}, in ${where()}`)

  await say('From Settings → Calendars…')
  await run('Manage calendars')
  await until(() => $('.settings'))
  await sleep(800)
  await click([...document.querySelectorAll('.settings-body button')].find((b) => b.textContent.trim() === 'Subscribe to a calendar'))
  await until(() => field())
  await sleep(900)
  await say('…Esc goes back to Settings')
  await press('Esc', () => keyHere('Escape'))
  await sleep(1000)
  seen.push(`from Settings, after Esc: subscribing ${Boolean(field())}, in ${where()}`)
  await say('')
  return seen
}
