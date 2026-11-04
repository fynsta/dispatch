// Back from snoozing: the oldest message, snoozed for a minute, returns at the top of the inbox marked in amber.
// Run with SPEED=1, as the backend wakes it in real time.
async ({ sleep, $, say, press, keydown, typeIn, shot }) => {
  const seen = []
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent)
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  await until('the inbox', () => subjects().length === 3)
  await sleep(800)
  seen.push(`inbox: ${subjects().join(' | ')}`)

  await say('H snoozes the oldest for a minute', 1800)
  await press('J', () => keydown(document.body, 'j'))
  await press('J', () => keydown(document.body, 'j'))
  await press('J', () => keydown(document.body, 'j'))
  await sleep(300)
  await press('H', () => keydown(document.body, 'h'))
  await until('the picker', () => document.querySelector('input[placeholder^="Snooze until"]'))
  await typeIn(document.querySelector('input[placeholder^="Snooze until"]'), 'in 1 minute')
  await sleep(400)
  await press('↵', () => keydown(document.querySelector('input[placeholder^="Snooze until"]'), 'Enter'))
  await until('it gone', () => subjects().length === 2)
  seen.push(`left: ${subjects().join(' | ')}`)

  await say('A minute on, it comes back at the top', 1800)
  await until('it back', () => subjects().length === 3, 150000)
  await sleep(1500)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(500)
  const first = $('.list-row')
  seen.push(`back: ${subjects().join(' | ')} / first row date: ${first?.querySelector('.date')?.textContent.trim()} (${first?.querySelector('.date')?.className})`)
  await shot('snooze-back')
  return seen
}
