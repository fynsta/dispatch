async ({ sleep, until, $, say, press, keydown, click }) => {
  const seen = []
  const body = document.body
  const task = (re) => [...document.querySelectorAll('.tasks-list .task')].find((t) => re.test(t.querySelector('.task-title')?.textContent ?? ''))
  const repeatField = () => [...document.querySelectorAll('.task-field')].find((b) => /^(Every|Doesn)/.test(b.textContent.trim()))

  await press('G K', () => (keydown(body, 'g'), keydown(body, 'k')))
  await until('the Team breakfast task', () => task(/Team breakfast/), 30000).catch(() => null)
  await sleep(1000)
  await say('Tasks from a CalDAV list, each repeating its own way', 2000)
  for (const title of [/Gym/, /standup/, /invoices/, /Team breakfast/]) {
    await click(task(title))
    await until('the repeat field', () => repeatField(), 30000).catch(() => null)
    await sleep(600)
    seen.push(`${task(title).querySelector('.task-title').textContent}: ${repeatField()?.textContent}`)
    await say(`Its page says: ${repeatField()?.textContent}`, 1800)
  }
  await say('The picker offers the rule first, so ↵ keeps it', 1200)
  await click(repeatField())
  await until('the palette', () => $('.palette-item'), 30000).catch(() => null)
  await sleep(1200)
  seen.push(`picker: ${[...document.querySelectorAll('.palette-item')].map((n) => n.textContent).join(' | ')}`)
  await press('↵', () => keydown($('input[aria-label="How it repeats"]'), 'Enter'))
  await sleep(1200)
  seen.push(`after ↵: picker ${$('.palette-item') ? 'open' : 'closed'}, ${repeatField()?.textContent}`)
  await say(`Still: ${repeatField()?.textContent}`, 2000)
  await say('')
  return seen
}
