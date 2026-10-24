// An account's calendars show by themselves where it allows them; one that doesn't yet offers Access its calendars,
// which signs in again for them. Run with PROVIDERS=1, against the Microsoft stand-ins in scripts/demo/providers/.
async ({ sleep, $, say, press, keydown, click, pointAt }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const texts = (selector) => [...document.querySelectorAll(selector)].map((n) => n.textContent.trim())
  const inSheet = (re) => [...document.querySelectorAll('.sheet button')].find((b) => re.test(b.textContent))
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }

  await say('Two Microsoft accounts: work allowed Dispatch its calendars, the university one hasn’t yet', 3000)
  await press('G C', () => (key('g'), key('c')))
  await until('the week', () => texts('.week .event').some((t) => /Team standup/.test(t)))
  await sleep(600)
  seen.push(`week, nothing clicked: ${texts('.week .event').join(' | ')}`)
  await say('Work’s calendar shows by itself, nothing clicked', 2600)

  await press('⌘K', () => key('k', { metaKey: true }))
  await until('the palette', () => $('.palette-input input'))
  const input = $('.palette-input input')
  input.focus()
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Manage calendars')
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await sleep(500)
  await press('↵', () => keydown(input, 'Enter'))
  await until('the calendars sheet', () => $('.sheet .calendar-row') && inSheet(/Access its calendars/))
  await sleep(600)
  const groups = [...document.querySelectorAll('.sheet .calendar-group')].map((g) => g.textContent.replace(/\s+/g, ' ').trim().slice(0, 90))
  seen.push(...groups.map((g) => `group: ${g}`))
  await pointAt(inSheet(/Access its calendars/), 600)
  await say('The university account asks for access', 2400)
  await click(inSheet(/Access its calendars/))
  await until('the offer to sign in again', () => inSheet(/Sign in to Microsoft again/))
  await sleep(500)
  seen.push(`then: ${$('.sheet .allow-access')?.textContent.replace(/\s+/g, ' ').trim()}`)
  await say('Signing in again allows them; an admin may need to approve it', 2800)
  await pointAt(null)
  await say('')
  return seen
}
