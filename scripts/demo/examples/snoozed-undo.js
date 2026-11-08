// Done in Snoozed and taken back with Z: the conversation is snoozed again and still comes back on time.
// Run with SPEED=1, as the backend wakes it in real time.
async ({ sleep, $, say, press, keydown, typeIn }) => {
  const seen = []
  const rows = () => [...document.querySelectorAll('.list-row')].map((r) => `${r.querySelector('.subject').textContent}${r.querySelector('.date.wakes') ? ` (${r.querySelector('.date').title})` : ''}`).join(' | ')
  const go = (key) => press(`G ${key.toUpperCase()}`, () => (keydown(document.body, 'g'), keydown(document.body, key)))
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}: ${rows()}`)
  }
  const picker = () => $('input[placeholder^="Snooze until"]')

  await until('the inbox', () => document.querySelectorAll('.list-row').length === 2)
  await sleep(800)
  await say('H snoozes Q3 numbers for a minute')
  await press('H', () => keydown(document.body, 'h'))
  await until('the picker', picker)
  await typeIn(picker(), 'in 1 minute')
  await press('↵', () => keydown(picker(), 'Enter'))
  await until('it gone', () => !/Q3 numbers/.test(rows()))
  await go('h')
  await until('Snoozed', () => /Q3 numbers/.test(rows()))
  await sleep(800)
  seen.push(`Snoozed: ${rows()}`)
  await say('In Snoozed, E marks it done…', 1200)
  await press('E', () => keydown(document.body, 'e'))
  await until('it done', () => !/Q3 numbers/.test(rows()))
  await say('…and Z takes that back', 600)
  await press('Z', () => keydown(document.body, 'z'))
  await until('it back in Snoozed', () => /Q3 numbers \(Comes back/.test(rows()))
  await sleep(800)
  seen.push(`after E and Z: ${rows()}`)
  await say('Snoozed again, with its time', 2200)
  await go('i')
  await say('A minute on, it comes back to the inbox')
  await until('it awake', () => /Q3 numbers/.test(rows()), 120000)
  await sleep(1500)
  seen.push(`Inbox: ${rows()}`)
  await say('', 1200)
  return seen
}
