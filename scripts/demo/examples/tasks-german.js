// Tasks in German: Settings → General → Deutsch, then a still of each of Tasks' screens, to check that the German fits.
// Run with SHOTS=<folder>.
async ({ sleep, $, say, press, keydown, click, row, typeIn, shot }) => {
  const seen = []
  const body = document.body
  const radio = (text) => [...document.querySelectorAll('[role=radio]')].find((r) => r.textContent === text)
  const wait = async (check, timeout = 45000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(100)) if (check()) return true
    return false
  }
  await wait(() => document.querySelector('.list-row'))
  await press('⌘,', () => keydown(body, ',', { metaKey: true }))
  await sleep(800)
  await click(radio('Deutsch'))
  await sleep(1000)
  await click([...document.querySelectorAll('[role=tab]')].find((t) => /Ansichten/.test(t.textContent)))
  await sleep(800)
  await shot('settings-views')
  await click([...document.querySelectorAll('[role=tab]')].find((t) => /Mitteilungen/.test(t.textContent)))
  await sleep(800)
  await shot('settings-notifications')
  await press('Esc', () => keydown(body, 'Escape'))
  await sleep(600)

  await click(row(/Contract renewal/))
  await sleep(900)
  await press('T', () => keydown(body, 't'))
  await wait(() => $('.quick-task input'))
  await sleep(600)
  await shot('task-line')
  await press('↵', () => keydown($('.quick-task input'), 'Enter'))
  await wait(() => $('.task-strip'))
  await sleep(800)
  await shot('task-strip')
  seen.push(`strip: ${$('.task-strip')?.textContent}`)

  await press('G K', () => (keydown(body, 'g'), keydown(body, 'k')))
  await wait(() => document.querySelectorAll('.tasks-list .task').length > 2)
  await sleep(1000)
  await shot('today')
  seen.push(`today: ${$('.tasks-head h1')?.textContent} / ${[...document.querySelectorAll('.task-group')].map((g) => g.textContent).join(' / ')}`)
  await press('⌘2', () => keydown(body, '2', { metaKey: true }))
  await sleep(900)
  await shot('upcoming')
  await press('⌘4', () => keydown(body, '4', { metaKey: true }))
  await sleep(900)
  await shot('lists')
  await press('H', () => keydown(body, 'h'))
  await sleep(700)
  await shot('due-picker')
  await press('Esc', () => keydown($('input[aria-label="Wann sie fällig ist"]'), 'Escape'))
  await sleep(500)
  await click([...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Aufgabenlisten verwalten'))
  await sleep(1200)
  await shot('task-lists')
  await click($('.calendars .close'))
  await sleep(500)
  await press('G C', () => (keydown(body, 'g'), keydown(body, 'c')))
  await wait(() => document.querySelectorAll('.day-task').length)
  await sleep(1000)
  await shot('calendar')
  await press('?', () => keydown(body, '?'))
  await sleep(900)
  await shot('shortcuts')
  return seen
}
