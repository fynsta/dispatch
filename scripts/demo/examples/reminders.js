async ({ sleep, until, $, say, press, keydown, click, row, reminders, button }) => {
  const seen = []
  const body = document.body
  const rows = () => [...document.querySelectorAll('.tasks-list .task .task-title')].map((n) => n.textContent)
  const groups = () => [...document.querySelectorAll('.task-group')].map((n) => n.textContent.replace(/\s+/g, ' ').trim())
  const taskRow = (title) => [...document.querySelectorAll('.tasks-list .task')].find((t) => t.querySelector('.task-title')?.textContent === title)
  const listed = (lists) => lists.map((l) => `${l.name}: ${l.reminders.map((r) => `${r.title}${r.done ? ' (done)' : ''}${r.due ? ` due ${r.due}` : ''}${r.repeat ? ` ${r.repeat}` : ''}`).join(', ')}`).join(' / ')

  await until('the Contract renewal mail', () => row(/Contract renewal/), 45000).catch(() => null)
  await say('Tasks, and your Reminders beside them', 1600)
  await press('G K', () => (keydown(body, 'g'), keydown(body, 'k')))
  await until('Manage task lists', () => rows().length && button(/Manage task lists/), 45000).catch(() => null)
  await sleep(1000)
  seen.push(`Today before: ${rows().join(' | ')}`)

  await say('Manage task lists → Show your Reminders')
  await click(button(/Manage task lists/))
  await until('Show your Reminders', () => button(/Show your Reminders/), 45000).catch(() => null)
  await sleep(1400)
  seen.push(`sheet says: ${[...document.querySelectorAll('.setting-group')].find((g) => /Reminders/.test(g.querySelector('h3')?.textContent))?.textContent}`)
  await say('Show your Reminders brings in their lists', 2200)
  await click(button(/Show your Reminders/))
  await until('Stop showing Reminders', () => button(/Stop showing Reminders/), 45000).catch(() => null)
  await sleep(1200)
  seen.push(`lists shown: ${[...document.querySelectorAll('.task-lists .source-about > span:first-child')].map((n) => n.textContent).join(' | ')}`)
  await say('Each of their lists shows, in its own color', 2000)
  await click($('.sheet .close'))
  await until('Water the plants', () => rows().includes('Water the plants'), 45000).catch(() => null)
  await sleep(1200)
  seen.push(`Today after: ${groups().join(' / ')}`)

  await say('A reminder opens as any task does')
  await click(taskRow('Water the plants'))
  await sleep(1400)
  seen.push(`its page: ${[...document.querySelectorAll('.task-field')].map((b) => b.textContent).join(' | ')} — steps: ${Boolean([...document.querySelectorAll('.task-section h3')].find((h) => h.textContent === 'Steps'))}`)
  await say('Kept in Reminders, so your iPhone has it too', 2000)

  await say('Ticked off, a repeating one comes back next week')
  await press('E', () => keydown(body, 'e'))
  seen.push(`toast: ${(await until('the toast', () => $('.toast'))).textContent}`)
  await sleep(2400)
  seen.push(`Reminders now: ${listed(await reminders())}`)

  await say('Added on the iPhone, it shows here at once')
  await press('⇧⌘6', () => keydown(body, '^', { code: 'Digit6', metaKey: true, shiftKey: true }))
  await sleep(1200)
  await reminders({ list: 'Groceries', title: 'Bread', day: 0 })
  await until('Bread', () => rows().includes('Bread'), 45000).catch(() => null)
  await sleep(1600)
  seen.push(`Lists: ${groups().join(' / ')}: ${rows().join(' | ')}`)
  await say('', 600)
  return seen
}
