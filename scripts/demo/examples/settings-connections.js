// Settings → Calendars, Tasks and Address books, drawn alike: each account's above a card of its lines, a calendar's
// name to rename in place and a switch to show it; and Address books in Settings, from People's button. Run with
// PROVIDERS=1, against the stand-ins in scripts/demo/providers/.
async ({ sleep, $, say, press, keydown, click, pointAt, typeIn }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const texts = (selector) => [...document.querySelectorAll(selector)].map((n) => n.textContent.replace(/\s+/g, ' ').trim())
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }

  await press('⌘,', () => key(',', { metaKey: true }))
  await until('Settings', () => $('#settings-calendars'))
  await click($('#settings-calendars'))
  await until('the calendars', () => document.querySelectorAll('.calendars .source-row').length === 3)
  await say('Each account’s calendars on a card, as Accounts lists accounts', 2600)
  seen.push(`groups: ${texts('.calendar-group h3').join(' | ')}`)

  const work = () => [...document.querySelectorAll('.calendars .source-row')].find((r) => r.querySelector('input[aria-label^="Name of"]')?.value === 'Work' || r.querySelector('input[aria-label^="Name of"]')?.value === 'Work at Fieldwork')
  await pointAt(work().querySelector('input[aria-label^="Name of"]'), 800)
  await say('A name reads as a name; click it to rename', 2200)
  const name = work().querySelector('input[aria-label^="Name of"]')
  await click(name)
  name.select()
  await typeIn(name, 'Work at Fieldwork', 40)
  await press('↵', () => keydown(name, 'Enter'))
  await until('the new name', () => work()?.querySelector('input[aria-label^="Name of"]')?.value === 'Work at Fieldwork')
  seen.push(`renamed: ${work().querySelector('input[aria-label^="Name of"]').value}`)

  const toggle = work().querySelector('[role=switch]')
  await say('Its switch hides it from the calendar', 1800)
  await click(toggle)
  await until('hidden', () => work()?.querySelector('[role=switch]')?.checked === false)
  seen.push(`Work at Fieldwork shown: ${work().querySelector('[role=switch]').checked}`)
  await sleep(600)
  await click(work().querySelector('[role=switch]'))
  await until('shown again', () => work()?.querySelector('[role=switch]')?.checked === true)
  await pointAt(null)

  await click($('#settings-tasks'))
  await until('the task settings', () => /Apple’s Reminders/.test($('.settings-body')?.textContent ?? ''))
  await say('Tasks look the same', 1800)

  await click($('#settings-address-books'))
  await until('the address books', () => /Google contacts/.test($('.settings-body')?.textContent ?? ''))
  await say('Address books now live in Settings, beside Calendars and Tasks', 2800)
  seen.push(`address books: ${texts('.address-books .calendar-group h3').join(' | ')}`)
  await press('Esc', () => key('Escape'))
  await sleep(500)

  await press('G P', () => (key('g'), key('p')))
  await until('People', () => $('[aria-label="Manage address books"]'))
  await say('People’s button goes there too', 1800)
  await click($('[aria-label="Manage address books"]'))
  await until('Settings → Address books', () => $('[role=tab][aria-selected=true]')?.textContent.includes('Address books'))
  seen.push(`from People: ${$('[role=tab][aria-selected=true]').textContent.trim()}`)
  await sleep(1200)
  await say('')
  return seen
}
