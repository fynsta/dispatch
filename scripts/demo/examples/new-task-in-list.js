// C in a list shown alone makes the task in that list, even while it is new and empty; a name another list has is refused.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, row }) => {
  const seen = []
  const body = document.body
  const rows = () => [...document.querySelectorAll('.tasks-list .task .task-title')].map((n) => n.textContent)
  const toast = () => $('[role=status]')?.textContent?.trim() ?? ''
  const navItem = (name) => [...document.querySelectorAll('nav[aria-label="Tasks"] .item')].find((b) => b.querySelector('.name')?.textContent === name)
  const wait = async (check, timeout = 20000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(100)) if (check()) return true
    return false
  }
  async function newList(name) {
    await click([...document.querySelectorAll('nav[aria-label="Tasks"] .item')].find((b) => b.textContent.trim() === 'New list'))
    await wait(() => $('.palette input'))
    await typeIn($('.palette input'), name, 60)
    await press('↵', () => keyHere('Enter'))
    await sleep(1500)
  }

  await wait(() => row(/Numbers/))
  await press('G K', () => (keydown(body, 'g'), keydown(body, 'k')))
  await wait(() => rows().length)
  await sleep(800)

  await say('A new list, empty for now')
  await newList('Garden')
  await click(navItem('Garden'))
  await sleep(1200)
  seen.push(`Garden alone: ${$('.section-head-heading')?.textContent}; tasks [${rows().join(' | ')}]`)

  await say('C makes the task in the list shown')
  await press('C', () => keydown(body, 'c'))
  await wait(() => $('.quick-task input'))
  await typeIn($('.quick-task input'), 'Plant the tulips', 60)
  await sleep(600)
  seen.push(`line: ${$('.quick-task')?.textContent}`)
  await press('↵', () => keydown($('.quick-task input'), 'Enter'))
  await wait(() => rows().includes('Plant the tulips'))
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
