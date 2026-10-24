// A Microsoft account's repeating events have their titles: Graph sends their occurrences with no more than their times
// and their series, and Dispatch takes the title, place and the rest from the series. Run with PROVIDERS=1, against the
// Microsoft stand-ins in scripts/demo/providers/.
async ({ sleep, $, say, press, keydown, click }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const texts = (selector) => [...document.querySelectorAll(selector)].map((n) => n.textContent.trim())
  const inSheet = (re) => [...document.querySelectorAll('.sheet button')].find((b) => re.test(b.textContent))
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }

  await say('A Microsoft account at work, with weekly meetings in its calendar', 2400)
  await press('⌘K', () => key('k', { metaKey: true }))
  await until('the palette', () => $('.palette-input input'))
  const input = $('.palette-input input')
  input.focus()
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  set.call(input, 'Manage calendars')
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await sleep(500)
  await press('↵', () => keydown(input, 'Enter'))
  // They show by themselves where the account allows them.
  await until('the calendars sheet', () => $('.sheet .calendar-row') || inSheet(/Access its calendars/))
  if (inSheet(/Access its calendars/)) await click(inSheet(/Access its calendars/))
  await until('the calendars', () => $('.sheet .calendar-row'))
  await sleep(1200)
  seen.push(`sheet: ${$('.sheet')?.textContent.replace(/\s+/g, ' ').slice(0, 160)}`)
  await press('Esc', () => key('Escape'))
  await sleep(400)

  await press('G C', () => (key('g'), key('c')))
  await until('the week', () => document.querySelectorAll('.week .event-title').length >= 4)
  await sleep(800)
  seen.push(`week: ${texts('.week .event-title').join(', ')}`)
  await say('Microsoft sends each weekly meeting without its title; Dispatch takes it from the series', 3600)
  await press('⌘3', () => key('3', { metaKey: true }))
  await until('the agenda', () => document.querySelector('.agenda-row'))
  await sleep(800)
  seen.push(`agenda: ${texts('.agenda-row .agenda-what').join(', ')}`)
  const untitled = texts('.week .event-title, .agenda-row .agenda-what').filter((t) => /Untitled/.test(t)).length
  seen.push(`untitled: ${untitled}`)
  await say('Every occurrence has its name, place and time', 2800)
  await say('')
  return seen
}
