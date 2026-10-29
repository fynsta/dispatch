// The copy first, the server behind (docs/COPY-FIRST.md), for tasks: a list on the account's CalDAV server, its tasks
// ticked off and made at once, online; then with the server away, which Tasks says, and done once it is back.
async ({ sleep, $, say, press, keydown, typeIn, click, network }) => {
  const seen = []
  const body = document.body
  const rows = () => [...document.querySelectorAll('.tasks-list .task .task-title')].map((n) => n.textContent)
  const groups = () => [...document.querySelectorAll('.task-group')].map((n) => n.textContent.replace(/\s+/g, ' ').trim())
  const taskRow = (title) => [...document.querySelectorAll('.tasks-list .task')].find((n) => n.querySelector('.task-title')?.textContent === title)
  const line = () => $('.quick-task input')
  const palette = () => $('.palette input')
  const toast = () => $('.toast')?.textContent ?? ''
  // The page runs faster than the servers do: what waits for them waits long enough on its clock.
  const wait = async (what, check, timeout = 45000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(100)) if (check()) return
    throw new Error(`Waited in vain for ${what}`)
  }
  // Every toast that shows, as one may replace another before it is read.
  const toasts = new Set()
  new MutationObserver(() => toast() && toasts.add(toast())).observe(document.body, { subtree: true, childList: true, characterData: true })
  const make = async (title) => {
    await press('C', () => keydown(body, 'c'))
    await wait('the line', line)
    await typeIn(line(), title)
    await press('↵', () => keydown(line(), 'Enter'))
    await wait(title, () => rows().includes(title))
  }

  await wait('the inbox', () => $('.list-row'))
  await press('G K', () => (keydown(body, 'g'), keydown(body, 'k')))
  await sleep(600)
  await press('⌘4', () => keydown(body, '4', { metaKey: true }))
  await wait('the lists', () => taskRow('Slides for the offsite'))
  await sleep(800)
  seen.push(`lists: ${groups().join(' / ')}`)

  await say('A list on the account’s server: E ticks a task off at once')
  await click(taskRow('Slides for the offsite'))
  await sleep(400)
  await press('E', () => keydown(body, 'e'))
  await wait('the tick', () => !rows().includes('Slides for the offsite'))
  seen.push(`ticked online: ${rows().join(' | ')}`)
  await say('…and C makes one there, at once', 1200)
  await click(taskRow('Ask Jonas about the export'))
  await make('Order the new badges')
  seen.push(`made online: ${groups().join(' / ')}`)
  await sleep(1200)

  await say('The server goes away', 1600)
  await network(false)
  await click(taskRow('Ask Jonas about the export'))
  await press('E', () => keydown(body, 'e'))
  await wait('the tick', () => !rows().includes('Ask Jonas about the export'))
  await make('Book the room for the offsite')
  await wait('the list to say so', () => groups().some((g) => g.includes('waiting')), 20000)
  seen.push(`offline: ${groups().join(' / ')}; ${rows().join(' | ')}`)
  await say('Still at once; the list says its changes wait', 2600)

  await say('Back, they go in the order you made them')
  await network(true)
  await press('⌘K', () => keydown(body, 'k', { metaKey: true }))
  await wait('the palette', palette)
  await typeIn(palette(), 'Fetch tasks again', 40)
  await sleep(300)
  await press('↵', () => keydown(palette(), 'Enter'))
  await wait('the changes done', () => !groups().some((g) => g.includes('waiting')), 30000)
  await sleep(1400)
  seen.push(`back: ${groups().join(' / ')}; ${rows().join(' | ')}`)
  await say('', 600)
  seen.push(`toasts: ${[...toasts].join(' | ')}`)
  return seen
}
