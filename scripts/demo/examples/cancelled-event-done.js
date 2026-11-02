// A meeting called off in Outlook, deleted in the calendar: the mail that called it off is marked done with it. Run with
// PROVIDERS=1, against the Microsoft stand-ins in scripts/demo/providers/; the seed is cancelled-meeting's.
async ({ sleep, $, say, press, keydown, click, pointAt, row }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const inSheet = (re) => [...document.querySelectorAll('.sheet button')].find((b) => re.test(b.textContent))
  const button = (re) => [...document.querySelectorAll('button')].find((b) => re.test(b.textContent.trim()))
  const tomas = () => [...document.querySelectorAll('.week .event')].find((e) => /Tomas/.test(e.textContent))
  const rows = () => [...document.querySelectorAll('.list .row, [role="row"]')].map((r) => r.textContent.replace(/\s+/g, ' ').trim().slice(0, 60))
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }

  await press('⌘K', () => key('k', { metaKey: true }))
  await until('the palette', () => $('.palette-input input'))
  const input = $('.palette-input input')
  input.focus()
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Manage calendars')
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await sleep(500)
  await press('↵', () => keydown(input, 'Enter'))
  await until('the calendars sheet', () => $('.sheet .calendar-row') || inSheet(/Access its calendars/))
  if (inSheet(/Access its calendars/)) await click(inSheet(/Access its calendars/))
  await until('the calendars', () => $('.sheet .calendar-row'))
  await sleep(600)
  await press('Esc', () => key('Escape'))
  await sleep(400)

  await until('the inbox', () => row(/Mila x Tomas/))
  seen.push(`inbox before: ${Boolean(row(/Mila x Tomas/))}`)
  await say('Tomas’s mail calling off the mentoring is in the inbox', 2600)

  await press('G C', () => (key('g'), key('c')))
  await until('the week', () => tomas())
  await sleep(600)
  await click(tomas())
  await until('the event', () => button(/Remove from calendar/))
  await sleep(500)
  await say('In the calendar, the meeting called off is removed', 2600)
  await click(button(/Remove from calendar/))
  await until('removed', () => !tomas(), 30000)
  await sleep(1500)
  seen.push(`notice: ${[...document.querySelectorAll('[role="status"], .toast, .notice')].map((n) => n.textContent.trim()).filter(Boolean).join(' | ')}`)
  await say('…and the mail that called it off is marked done with it', 3000)

  await press('G I', () => (key('g'), key('i')))
  await until('the inbox', () => row(/Pitch Night rehearsal/))
  await sleep(1500)
  seen.push(`inbox after: ${Boolean(row(/Mila x Tomas/))}`)
  await say('Gone from the inbox', 2200)

  await press('G E', () => (key('g'), key('e')))
  await until('Done', () => row(/Mila x Tomas/))
  await sleep(600)
  seen.push(`in done: ${Boolean(row(/Mila x Tomas/))}`)
  await say('It waits in Done', 2400)
  await say('')
  return seen
}
