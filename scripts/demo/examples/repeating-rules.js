// Tasks from a CalDAV list that repeat on some days (Monday, Wednesday and Friday; every weekday), as Reminders and
// other apps make them: yesterday's ticked off, the next is due on the next day the rule picks, and keeps the rule.
async ({ sleep, $, say, press, keydown, click }) => {
  const seen = []
  const body = document.body
  const waitFor = async (test, timeout = 30000) => {
    for (const until = Date.now() + timeout; Date.now() < until; await sleep(100)) if (test()) return true
    return false
  }
  const task = (re) => [...document.querySelectorAll('.tasks-list .task')].find((t) => re.test(t.querySelector('.task-title')?.textContent ?? ''))
  const groups = () => [...document.querySelectorAll('.task-group')].map((n) => n.textContent.replace(/\s+/g, ' ').trim())
  const today = new Date().toLocaleDateString('en', { weekday: 'long' })

  await press('G K', () => (keydown(body, 'g'), keydown(body, 'k')))
  await waitFor(() => task(/Gym/))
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
  await waitFor(() => groups().length)
  await sleep(2000)
  seen.push(`Upcoming: ${groups().join(' / ')}`)
  await say('Both come back on the next weekday they repeat on', 2400)
  await say('')
  return seen
}
