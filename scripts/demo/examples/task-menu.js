// A task's menu: a right-click on a task, in Tasks or in the calendar, lists what can be done with it, each with its key;
// `.` opens it for the task picked, and the buttons over a task have Delete too.
async ({ sleep, until, $, say, press, keydown, click, row, pointAt }) => {
  const seen = []
  const body = document.body
  const rows = () => [...document.querySelectorAll('.tasks-list .task .task-title')].map((n) => n.textContent)
  const taskRow = (re) => [...document.querySelectorAll('.tasks-list .task')].find((t) => re.test(t.querySelector('.task-title')?.textContent))
  const menu = () => [...document.querySelectorAll('.context-menu button')].map((b) => b.textContent)
  const item = (re) => [...document.querySelectorAll('.context-menu button')].find((b) => re.test(b.textContent))
  async function rightClick(el) {
    await pointAt(el)
    const r = el.getBoundingClientRect()
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 60, clientY: r.top + r.height / 2 }))
    await sleep(1000)
  }

  await until('the Contract renewal row', () => row(/Contract renewal/), 45000).catch(() => null)
  await press('G K', () => (keydown(body, 'g'), keydown(body, 'k')))
  await until('the tasks', () => rows().length >= 3, 45000).catch(() => null)
  await sleep(1000)
  await say('Right-click a task for what you can do with it')
  await rightClick(taskRow(/landlord/))
  seen.push(`menu: ${menu().join(' | ')}`)
  await say('Each with its key, to learn as you go', 2000)
  await click(item(/Another day/))
  await until('the palette', () => $('.palette'), 45000).catch(() => null)
  await sleep(1200)
  seen.push(`picker open: ${Boolean($('.palette'))}`)
  await press('Esc', () => keydown($('.palette input') ?? body, 'Escape'))
  await sleep(800)

  await say('. opens it from the keyboard')
  await press('.', () => keydown(body, '.'))
  await sleep(1200)
  seen.push(`. opened it for: ${$('.tasks-list .task[data-selected] .task-title')?.textContent}`)
  await click(item(/^Delete/))
  await until('the landlord task gone', () => !rows().some((r) => /landlord/.test(r)), 45000).catch(() => null)
  await sleep(1400)
  seen.push(`after Delete: ${rows().join(' | ')}; toast: ${$('[role=status]')?.textContent}`)
  await say('Z takes it back')
  await press('Z', () => keydown(body, 'z'))
  await until('the landlord task', () => rows().some((r) => /landlord/.test(r)), 45000).catch(() => null)
  await sleep(1200)

  await say('And the buttons over a task have Delete too')
  await click(taskRow(/receipts/))
  await sleep(1000)
  seen.push(`toolbar: ${[...document.querySelectorAll('.task-tools button')].map((b) => b.getAttribute('aria-label')).join(' | ')}`)
  await pointAt($('.task-tools button[aria-label="Delete"]'))
  await sleep(1400)

  await say('In the calendar, a right-click on a task works the same')
  await press('G C', () => (keydown(body, 'g'), keydown(body, 'c')))
  await until('the task today', () => $('.week-day.today .day-task'), 45000).catch(() => null)
  await sleep(1200)
  await rightClick($('.week-day.today .day-task'))
  seen.push(`calendar menu: ${menu().join(' | ')}`)
  await sleep(1400)
  await click(item(/Open in Tasks/))
  await sleep(1500)
  seen.push(`opened in Tasks: ${$('.tasks-list .task[data-selected] .task-title')?.textContent}`)
  await say('', 600)
  return seen
}
