// Tasks done stay off their days in the calendar, a ticked one going at once, until Settings → Calendars shows them.
async ({ sleep, until, $, say, press, keydown, click }) => {
  const seen = []
  const body = document.body
  const titles = () => [...document.querySelectorAll('.week .day-task')].map((n) => (n.hasAttribute('data-done') ? '✓ ' : '') + n.querySelector('.day-task-title').textContent)
  const task = (re) => [...document.querySelectorAll('.week-day.today .day-task')].find((t) => re.test(t.textContent))
  const button = (text, within = document) => [...within.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(text))

  await until('the inbox', () => $('.list-row'), 45000)
  await press('G C', () => (keydown(body, 'g'), keydown(body, 'c')))
  await until('the week’s tasks', () => titles().length >= 3, 45000)
  await sleep(1200)
  seen.push(`week: ${titles().join(' | ')}`)
  await say('The week shows only tasks still to do', 2400)

  await say('Ticked off, a task leaves its day')
  await click(task(/landlord/).querySelector('.tick'))
  await until('the task gone', () => !task(/landlord/), 45000)
  await sleep(1400)
  seen.push(`after ticking: ${titles().join(' | ')}`)

  await say('Settings → Calendars shows them again')
  await press('⌘,', () => keydown(body, ',', { metaKey: true }))
  await until('Settings', () => button('Calendars'), 45000)
  await click(button('Calendars'))
  await until('the switch', () => $('[role=switch][aria-label="Hide done tasks"], [role=switch]'), 45000)
  const hide = [...document.querySelectorAll('[role=switch]')].find((s) => /Hide done tasks/.test(s.closest('label')?.textContent ?? s.getAttribute('aria-label') ?? ''))
  hide.scrollIntoView({ block: 'center' })
  await sleep(800)
  seen.push(`switch on: ${hide.getAttribute('aria-checked') ?? hide.checked}`)
  await click(hide)
  await sleep(1000)
  seen.push(`switch now: ${hide.getAttribute('aria-checked') ?? hide.checked}`)
  await press('Esc', () => keydown(body, 'Escape'))
  await until('the done tasks', () => titles().some((t) => t.startsWith('✓')), 45000)
  await sleep(600)
  await say('Done ones show ticked on their day', 2400)
  seen.push(`week: ${titles().join(' | ')}`)
  await say('', 600)
  return seen
}
