// Tasks, phase 4: ⌘J suggests the tasks a conversation asks of you, ↵ making each, linked to it; and a task that
// repeats, read from the line ("every week"), whose next one is made as it is ticked off. The seed turns on AI, with a
// stand-in that answers as the seed says.
async ({ sleep, $, say, press, keydown, typeIn, click, row }) => {
  const seen = []
  const body = document.body
  const rows = () => [...document.querySelectorAll('.tasks-list .task .task-title')].map((n) => n.textContent)
  const groups = () => [...document.querySelectorAll('.task-group')].map((n) => n.textContent.replace(/\s+/g, ' ').trim())
  const button = (re) => [...document.querySelectorAll('button')].find((b) => re.test(b.textContent))
  const panel = () => $('.ai-tasks')
  const line = () => $('.quick-task input')
  // The page runs faster than the backend does: what waits for it waits long enough on its clock.
  const wait = async (check, timeout = 45000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(100)) if (check()) return true
    return false
  }

  await say('⌘J finds what a conversation asks of you', 1800)
  await wait(() => row(/Contract renewal/))
  await click(row(/Contract renewal/))
  await sleep(900)
  await press('⌘J', () => keydown(body, 'j', { metaKey: true }))
  await wait(() => button(/Suggest tasks/))
  await sleep(2400)
  await say('Suggest tasks lists them')
  await click(button(/Suggest tasks/))
  await wait(() => document.querySelectorAll('.suggested-task').length)
  await sleep(1200)
  seen.push(`suggested: ${[...document.querySelectorAll('.suggested-title')].map((n) => n.textContent).join(' | ')}`)
  await say('↵ makes the one picked, linked to the conversation')
  await press('↵', () => keydown(panel(), 'Enter'))
  await sleep(1400)
  await press('↵', () => keydown(panel(), 'Enter'))
  await sleep(1400)
  seen.push(`made: ${[...document.querySelectorAll('.suggested-task[data-made] .suggested-title')].map((n) => n.textContent).join(' | ')}`)
  await say('The third isn’t yours, so Esc leaves it', 1800)
  await press('Esc', () => keydown(panel(), 'Escape'))
  await sleep(800)
  seen.push(`strip: ${$('.task-strip')?.textContent}`)

  await say('A task that repeats: “every week”')
  await press('⇧T', () => keydown(body, 'T', { shiftKey: true }))
  await wait(line)
  await typeIn(line(), 'Water the plants every week')
  await sleep(900)
  seen.push(`it read: ${$('.quick-task .quick-line-read')?.textContent}`)
  await press('↵', () => keydown(line(), 'Enter'))
  await sleep(1400)
  await press('G K', () => (keydown(body, 'g'), keydown(body, 'k')))
  await wait(() => rows().some((r) => r.includes('plants')))
  await sleep(800)
  const plants = [...document.querySelectorAll('.tasks-list .task')].find((t) => t.textContent.includes('plants'))
  await click(plants)
  await sleep(1000)
  seen.push(`its page: ${[...document.querySelectorAll('.task-field')].map((b) => b.textContent).join(' | ')}`)
  await say('Ticked off, the next one is made, a week on')
  await press('E', () => keydown(body, 'e'))
  await sleep(1800)
  seen.push(`toast: ${$('[role=status]')?.textContent}`)
  await press('⌘2', () => keydown(body, '2', { metaKey: true }))
  await sleep(1800)
  seen.push(`Upcoming: ${groups().join(' / ')}: ${rows().join(' | ')}`)
  await say('', 600)
  return seen
}
