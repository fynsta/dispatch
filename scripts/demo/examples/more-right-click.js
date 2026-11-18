// Right-click menus where there were none: empty time in the calendar, events in the day beside the mail, and around
// the lists in the Tasks and People sidebars. Run with PROVIDERS=1.
async ({ sleep, $, say, press, keydown, click, rightClick }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  async function until(what, ready, ms = 15000) {
    for (const end = Date.now() + ms; !ready(); await sleep(100)) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
  }
  const menu = () => [...document.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent.trim()).join(', ')
  const item = (re) => [...document.querySelectorAll('[role="menuitem"]')].find((b) => re.test(b.textContent))
  const closeMenu = async () => (keydown(document.activeElement, 'Escape'), await sleep(600))
  const nav = (name) => $(`nav[aria-label="${name}"]`)

  await press('D', () => key('d'))
  await until('the day panel', () => $('.day-panel'))
  await until('its event', () => $('.day-panel .event'))
  await sleep(800)
  await say('The day beside the mail has the calendar’s event menu')
  await rightClick($('.day-panel .event'))
  await until('the event menu', () => item(/^Open$/))
  seen.push(`day panel event: ${menu()}`)
  await sleep(1600)
  await closeMenu()
  await press('D', () => key('d'))
  await until('the day panel closed', () => !$('.day-panel'))

  await press('G C', () => (key('g'), key('c')))
  await until('the week', () => $('.week .event'))
  await sleep(800)
  await say('Right-click empty time in the calendar')
  const today = $('.week-day.today') ? [...document.querySelectorAll('.week .day-column')][[...document.querySelectorAll('.week-day')].findIndex((d) => d.classList.contains('today'))] : $('.week .day-column')
  await rightClick(today)
  await until('the menu', () => item(/New event at/))
  seen.push(`empty time: ${menu()}`)
  await sleep(1400)
  await click(item(/New event at/))
  await until('the editor', () => $('[role="dialog"]'))
  seen.push(`editor: ${$('[role="dialog"]').getAttribute('aria-label')}`)
  await sleep(1400)
  await press('Esc', () => keydown(document.activeElement, 'Escape'))
  await until('the editor closed', () => !$('[role="dialog"]'))
  await sleep(600)

  await press('G K', () => (key('g'), key('k')))
  await until('Tasks', () => nav('Tasks'))
  await sleep(700)
  await say('Around the lists in Tasks and People: a new list or group')
  await rightClick(nav('Tasks').querySelector('.sidebar-foot') ?? nav('Tasks'))
  await sleep(300)
  if (!item(/New list/)) {
    nav('Tasks').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 600 }))
    await sleep(300)
  }
  await until('the Tasks menu', () => item(/New list/))
  seen.push(`Tasks sidebar: ${menu()}`)
  await sleep(1400)
  await closeMenu()

  await press('G P', () => (key('g'), key('p')))
  await until('People', () => nav('People'))
  await sleep(700)
  await rightClick([...nav('People').querySelectorAll('button')].find((b) => /Everyone/.test(b.textContent)))
  await until('the People menu', () => item(/New group/))
  seen.push(`People sidebar: ${menu()}`)
  await sleep(1400)
  await closeMenu()
  await say('')
  return seen
}
