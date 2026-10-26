// An invitation Outlook forwards to its own accounts as a link, without the invitation: Exchange says which meeting it
// is, and the card shows it from the calendar Exchange put it in, with Yes, Maybe and No, answered there. Run with
// PROVIDERS=1, against the Microsoft stand-ins in scripts/demo/providers/.
async ({ sleep, $, say, press, keydown, click, row }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const inSheet = (re) => [...document.querySelectorAll('.sheet button')].find((b) => re.test(b.textContent))
  const answerButton = (re) => [...document.querySelectorAll('.invite-answers button')].find((b) => re.test(b.textContent.trim()))
  const card = () => $('.invite')?.textContent.replace(/\s+/g, ' ').trim() ?? 'none'
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }

  // The calendars shown, as they are where the account allows them.
  await press('⌘K', () => key('k', { metaKey: true }))
  await until('the palette', () => $('.palette-input input'))
  const input = $('.palette-input input')
  input.focus()
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Manage calendars')
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await sleep(400)
  keydown(input, 'Enter')
  await until('the calendars sheet', () => $('.sheet .calendar-row') || inSheet(/Access its calendars/))
  if (inSheet(/Access its calendars/)) await click(inSheet(/Access its calendars/))
  await until('the calendars', () => $('.sheet .calendar-row'))
  key('Escape')
  await sleep(400)

  await until('the inbox', () => row(/Team Weekly/))
  await say('Outlook forwards an invitation to its own accounts as a link, without the invitation itself', 3200)
  await click(row(/Team Weekly/))
  await until('the card', () => $('.invite'))
  await sleep(600)
  seen.push(`card: ${card()}`)
  await say('Exchange says which meeting it is, and the card shows it from the calendar', 3400)

  await click(answerButton(/^Yes$/))
  await until('the answer', () => /You said yes/.test(card()), 30000)
  await sleep(600)
  seen.push(`answered: ${card()}`)
  seen.push(`pressed: ${[...document.querySelectorAll('.invite-answers button[aria-pressed="true"]')].map((b) => b.textContent.trim())}`)
  await say('Yes answers it in the calendar, which tells Darian', 3000)

  await press('D', () => key('d'))
  await until('the day', () => [...document.querySelectorAll('.day-panel .event, aside .event')].some((e) => /Team Weekly/.test(e.textContent))).catch((e) =>
    seen.push(`${e.message}: ${[...document.querySelectorAll('aside, .day-panel')].map((n) => `${n.className}: ${n.textContent.slice(0, 200)}`)}`),
  )
  await sleep(800)
  const event = [...document.querySelectorAll('.day-panel .event, aside .event')].find((e) => /Team Weekly/.test(e.textContent))
  seen.push(`day: ${[...document.querySelectorAll('.day-panel .event, aside .event')].map((e) => e.textContent.replace(/\s+/g, ' ').trim())}`)
  seen.push(`event classes: ${event?.className}`)
  await say('Its day, beside the mail', 2400)
  await say('')
  return seen
}
