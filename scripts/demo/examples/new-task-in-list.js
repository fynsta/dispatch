// C in a list shown alone makes the task in that list, even while it is new and empty; a name another list has is refused.
async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, click, row }) => {
  const seen = []
  const body = document.body
  const rows = () => [...document.querySelectorAll('.tasks-list .task .task-title')].map((n) => n.textContent)
  const toast = () => $('[role=status]')?.textContent?.trim() ?? ''
  const navItem = (name) => [...document.querySelectorAll('nav[aria-label="Tasks"] .item')].find((b) => b.querySelector('.name')?.textContent === name)
  async function newList(name) {
    await click([...document.querySelectorAll('nav[aria-label="Tasks"] .item')].find((b) => b.textContent.trim() === 'New list'))
    await until('the palette', () => $('.palette input')).catch(() => null)
    await typeIn($('.palette input'), name, 60)
    await press('↵', () => keyHere('Enter'))
    await sleep(1500)
  }

  await until('the inbox', () => row(/Numbers/)).catch(() => null)
  await press('G K', () => (keydown(body, 'g'), keydown(body, 'k')))
  await until('the tasks', () => rows().length).catch(() => null)
  await sleep(800)

  await say('A new list, empty for now')
  await newList('Garden')
  await click(navItem('Garden'))
  await sleep(1200)
  seen.push(`Garden alone: ${$('.section-head-heading')?.textContent}; tasks [${rows().join(' | ')}]`)

  await say('C makes the task in the list shown')
  await press('C', () => keydown(body, 'c'))
  await until('the task line', () => $('.quick-task input')).catch(() => null)
  await typeIn($('.quick-task input'), 'Plant the tulips', 60)
  await sleep(600)
  seen.push(`line: ${$('.quick-task')?.textContent}`)
  await press('↵', () => keydown($('.quick-task input'), 'Enter'))
  await until('the new task', () => rows().includes('Plant the tulips')).catch(() => null)
  await sleep(1500)
  seen.push(`Garden after C: [${rows().join(' | ')}]; ${toast()}`)

  await say('A name another list has is refused')
  await newList('garden')
  await sleep(600)
  seen.push(`second Garden: ${toast()}; lists ${[...document.querySelectorAll('nav[aria-label="Tasks"] .item .name')].map((n) => n.textContent).join(' | ')}`)
  await sleep(1500)
  await say('')
  return seen
}
