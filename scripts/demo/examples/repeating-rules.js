// Tasks from a CalDAV list that repeat on some days (Monday, Wednesday and Friday; every weekday), as Reminders and
// other apps make them: yesterday's ticked off, the next is due on the next day the rule picks, and keeps the rule.
async ({ sleep, until, $, say, press, keydown, click }) => {
  const seen = []
  const body = document.body
  const task = (re) => [...document.querySelectorAll('.tasks-list .task')].find((t) => re.test(t.querySelector('.task-title')?.textContent ?? ''))
  const groups = () => [...document.querySelectorAll('.task-group')].map((n) => n.textContent.replace(/\s+/g, ' ').trim())
  const today = new Date().toLocaleDateString('en', { weekday: 'long' })

  await press('G K', () => (keydown(body, 'g'), keydown(body, 'k')))
  await until('the Gym task', () => task(/Gym/), 30000).catch(() => null)
  await sleep(1000)
  await say(`Gym repeats on Monday, Wednesday and Friday; today is ${today}`, 2400)
  await click(task(/Gym/))
  await sleep(1200)
  seen.push(`Gym's page: ${[...document.querySelectorAll('.task-field')].map((b) => b.textContent).join(' | ')}`)
  await say('Ticked off, the next is due on the next day it picks', 1400)
  await press('E', () => keydown(body, 'e'))
  await sleep(1800)
  seen.push(`toast: ${$('[role=status]')?.textContent}`)
  await click(task(/Write the standup notes/))
  await sleep(800)
  await say('The standup notes repeat every weekday', 1400)
  await press('E', () => keydown(body, 'e'))
  await sleep(1800)
  await press('⌘2', () => keydown(body, '2', { metaKey: true }))
  await until('the groups', () => groups().length, 30000).catch(() => null)
  await sleep(2000)
  seen.push(`Upcoming: ${groups().join(' / ')}`)
  await say('Both come back on the next weekday they repeat on', 2400)
  await say('')
  return seen
}
