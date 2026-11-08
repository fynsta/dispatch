// ⌘K in Tasks: Select all and Search act on the tasks, with Tasks' keys beside them; the mail behind isn't offered;
// and every view of Tasks is a command, Starred and Done too.
async ({ sleep, $, say, press, keydown, typeIn, click }) => {
  const seen = []
  const until = async (test, ms = 15000) => {
    for (const end = Date.now() + ms; !test() && Date.now() < end; ) await sleep(100)
    return test()
  }
  const options = () => [...document.querySelectorAll('.palette-item')]
  const option = (name) => options().find((o) => o.children[0]?.textContent === name)
  const keyOf = (name) => option(name)?.querySelector('kbd')?.textContent ?? 'no key'
  const palette = async (text) => {
    await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
    await until(() => $('.palette-input input'))
    if (text) await typeIn($('.palette-input input'), text, 70)
    await sleep(500)
  }
  const marked = () => document.querySelectorAll('.task[data-marked]').length

  await until(() => $('.list-row'))
  await press('G K', () => (keydown(document.body, 'g'), keydown(document.body, 'k')))
  await until(() => document.querySelectorAll('.task').length)
  await say('In Tasks, ⌘K’s commands act on the tasks', 1800)
  await palette()
  seen.push(`palette in Tasks: Compose ${keyOf('Compose')}, New contact ${keyOf('New contact')}, Select all ${keyOf('Select all')}, Search ${keyOf('Search')}, Reply ${option('Reply') ? 'listed' : 'not listed'}`)
  seen.push(`views: ${options().map((o) => o.children[0]?.textContent).filter((n) => n?.startsWith('Tasks: ')).join(', ')}`)
  keydown($('.palette-input input'), 'Escape')
  await sleep(400)

  await say('Select all picks every task')
  await palette('select all')
  await click(option('Select all'))
  await sleep(900)
  seen.push(`Select all: ${marked()} of ${document.querySelectorAll('.task').length} tasks picked`)
  await sleep(1200)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(500)

  await say('Search goes to the search of tasks')
  await palette('search')
  await click(option('Search'))
  await sleep(700)
  seen.push(`Search: focus in "${document.activeElement?.getAttribute('aria-label')}"`)
  await typeIn(document.activeElement, 'slides', 90)
  await sleep(1200)
  seen.push(`found: ${[...document.querySelectorAll('.task .task-title')].map((t) => t.textContent).join(', ')}`)
  await press('Esc', () => keydown(document.activeElement, 'Escape'))
  await sleep(600)

  await say('Every view of Tasks is a command, Starred and Done too')
  await palette('starred')
  await click(option('Tasks: Starred'))
  await sleep(1200)
  seen.push(`Tasks: Starred → ${$('.section-head-heading')?.textContent}`)
  await sleep(1200)
  await say('')
  return seen
}
