// Tasks done stay off their days in the calendar, a ticked one going at once, until Settings → Calendars shows them.
async ({ sleep, $, say, press, keydown, click }) => {
  const seen = []
  const body = document.body
  const titles = () => [...document.querySelectorAll('.week .day-task')].map((n) => (n.hasAttribute('data-done') ? '✓ ' : '') + n.querySelector('.day-task-title').textContent)
  const task = (re) => [...document.querySelectorAll('.week-day.today .day-task')].find((t) => re.test(t.textContent))
  const wait = async (what, check, timeout = 45000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(100)) if (check()) return
    throw new Error(`Waited in vain for ${what}`)
  }
  const button = (text, within = document) => [...within.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(text))

  await wait('the inbox', () => $('.list-row'))
  await press('G C', () => (keydown(body, 'g'), keydown(body, 'c')))
  await wait('the week’s tasks', () => titles().length >= 3)
  await sleep(1200)
  seen.push(`week: ${titles().join(' | ')}`)
  await say('The week shows only tasks still to do', 2400)

  await say('Ticked off, a task leaves its day')
  await click(task(/landlord/).querySelector('.tick'))
  await wait('the task gone', () => !task(/landlord/))
  await sleep(1400)
  seen.push(`after ticking: ${titles().join(' | ')}`)

  await say('Settings → Calendars shows them again')
  await press('⌘,', () => keydown(body, ',', { metaKey: true }))
  await wait('Settings', () => button('Calendars'))
  await click(button('Calendars'))
  await wait('the switch', () => $('[role=switch][aria-label="Hide done tasks"], [role=switch]'))
  const hide = [...document.querySelectorAll('[role=switch]')].find((s) => /Hide done tasks/.test(s.closest('label')?.textContent ?? s.getAttribute('aria-label') ?? ''))
  hide.scrollIntoView({ block: 'center' })
  await sleep(800)
  seen.push(`switch on: ${hide.getAttribute('aria-checked') ?? hide.checked}`)
  await click(hide)
  await sleep(1000)
  seen.push(`switch now: ${hide.getAttribute('aria-checked') ?? hide.checked}`)
  await press('Esc', () => keydown(body, 'Escape'))
  await wait('the done tasks', () => titles().some((t) => t.startsWith('✓')))
  await sleep(600)
  await say('Done ones show ticked on their day', 2400)
  seen.push(`week: ${titles().join(' | ')}`)
  await say('', 600)
  return seen
}
