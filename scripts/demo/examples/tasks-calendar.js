// Tasks on their days (TASKS.md, phase 3): in the calendar's week, above the hours, overdue ones on today, to tick off
// there or open in Tasks; a reminder set from a task's page; and the day beside the mail with its tasks. The seed has a
// list of tasks on Radicale beside the account's calendar, and tasks on this Mac.
async ({ sleep, until, $, say, press, keydown, typeIn, click }) => {
  const seen = []
  const body = document.body
  const strip = (sel) => [...document.querySelectorAll(`${sel} .day-task-title`)].map((n) => n.textContent)
  const task = (re) => [...document.querySelectorAll('.week-day.today .day-task')].find((t) => re.test(t.textContent))

  await say('Tasks on their days, in the calendar', 1800)
  await until('the inbox', () => document.querySelector('.list-row'), 45000).catch(() => null)
  await press('G C', () => (keydown(body, 'g'), keydown(body, 'c')))
  await until('the tasks today', () => strip('.week-day.today').length >= 3, 45000).catch(() => null)
  await sleep(1200)
  seen.push(`today: ${strip('.week-day.today').join(' | ')}`)
  seen.push(`tomorrow: ${strip('.week-day.today + .week-day').join(' | ')}`)
  await say('Today has what’s due, and what’s overdue in red', 2600)
  await say('Tick one off right there')
  await click(task(/landlord/).querySelector('.tick'))
  await sleep(1600)
  seen.push(`after ticking: ${strip('.week-day.today').join(' | ')}`)
  await say('Click one to open it in Tasks')
  await click(task(/passport/).querySelector('.day-task-title'))
  await until('the task page', () => $('.task-page'), 45000).catch(() => null)
  await sleep(1000)
  seen.push(`opened: ${$('.task-title-input')?.value}`)
  await say('Remind me of it, at a time')
  await click([...document.querySelectorAll('.task-field')].find((b) => /reminder/i.test(b.textContent)))
  await until('the reminder field', () => $('input[aria-label="When to remind"]'), 45000).catch(() => null)
  await typeIn($('input[aria-label="When to remind"]'), 'today 17:30')
  await sleep(600)
  await press('↵', () => keydown($('input[aria-label="When to remind"]'), 'Enter'))
  await sleep(1600)
  seen.push(`reminder: ${[...document.querySelectorAll('.task-field')].find((b) => b.querySelector('svg.lucide-bell'))?.textContent}`)
  await say('It reminds then, with Done and Tomorrow on the notification', 2600)

  await say('D shows the day beside the mail, its tasks too')
  await press('G I', () => (keydown(body, 'g'), keydown(body, 'i')))
  await until('the inbox', () => document.querySelector('.list-row'), 45000).catch(() => null)
  await sleep(600)
  await press('D', () => keydown(body, 'd'))
  await until('the day’s tasks', () => strip('.day-panel').length, 45000).catch(() => null)
  await sleep(2000)
  seen.push(`day panel: ${strip('.day-panel').join(' | ')}`)
  await say('', 600)
  return seen
}
