// Tasks from a CalDAV list that repeat on some days, as Reminders and other apps make them: each page says its whole
// rule (the days, the last day of the month, the 1st Monday, its end), and the repeat picker offers it first, so ↵ keeps it.
async ({ sleep, $, say, press, keydown, click }) => {
  const seen = []
  const body = document.body
  const waitFor = async (test, timeout = 30000) => {
    for (const until = Date.now() + timeout; Date.now() < until; await sleep(100)) if (test()) return true
    return false
  }
  const task = (re) => [...document.querySelectorAll('.tasks-list .task')].find((t) => re.test(t.querySelector('.task-title')?.textContent ?? ''))
  const repeatField = () => [...document.querySelectorAll('.task-field')].find((b) => /^(Every|Doesn)/.test(b.textContent.trim()))

  await press('G K', () => (keydown(body, 'g'), keydown(body, 'k')))
  await waitFor(() => task(/Team breakfast/))
  await sleep(1000)
  await say('Tasks from a CalDAV list, each repeating its own way', 2000)
  for (const title of [/Gym/, /standup/, /invoices/, /Team breakfast/]) {
    await click(task(title))
    await waitFor(() => repeatField())
    await sleep(600)
    seen.push(`${task(title).querySelector('.task-title').textContent}: ${repeatField()?.textContent}`)
    await say(`Its page says: ${repeatField()?.textContent}`, 1800)
  }
  await say('The picker offers the rule first, so ↵ keeps it', 1200)
  await click(repeatField())
  await waitFor(() => $('.palette-item'))
  await sleep(1200)
  seen.push(`picker: ${[...document.querySelectorAll('.palette-item')].map((n) => n.textContent).join(' | ')}`)
  await press('↵', () => keydown($('input[aria-label="How it repeats"]'), 'Enter'))
  await sleep(1200)
  seen.push(`after ↵: picker ${$('.palette-item') ? 'open' : 'closed'}, ${repeatField()?.textContent}`)
  await say(`Still: ${repeatField()?.textContent}`, 2000)
  await say('')
  return seen
}
