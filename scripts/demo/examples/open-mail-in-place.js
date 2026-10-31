// A task's mail opens in the folder it is in, as the list there shows it, rather than as a search: one marked Done in
// Done, one still in the inbox in the inbox.
async ({ sleep, $, say, press, keydown, typeIn, setValue, click, row }) => {
  const seen = []
  const body = document.body
  const line = () => $('.quick-task input')
  const where = () => `${$('header h1')?.firstChild?.textContent} · search “${$('.search-field input')?.value ?? ''}” · reading “${$('.reader h1')?.textContent ?? ''}”`
  const wait = async (check, timeout = 45000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(100)) if (check()) return true
    return false
  }
  const task = (title) => [...document.querySelectorAll('.tasks-list .task')].find((t) => t.querySelector('.task-title')?.textContent.includes(title))
  const makeTask = async (subject, title, key) => {
    await wait(() => row(subject))
    await click(row(subject))
    await sleep(800)
    await press('T', () => keydown(body, 't'))
    await wait(line)
    setValue(line(), '')
    await typeIn(line(), `${title} today`)
    await press(key === 'done' ? '⌘↵' : '↵', () => keydown(line(), 'Enter', { metaKey: key === 'done' }))
    await wait(() => !line())
    await sleep(900)
  }
  const openFromTasks = async (title, subject) => {
    await press('G K', () => (keydown(body, 'g'), keydown(body, 'k')))
    await wait(() => task(title))
    await click(task(title))
    await sleep(700)
    await press('⇧O', () => keydown(body, 'O', { shiftKey: true }))
    await wait(() => $('.reader h1')?.textContent.includes(subject))
    await sleep(1400)
    seen.push(`${title}: ${where()}`)
  }

  await say('A task made from mail, the mail marked Done', 2000)
  await makeTask(/Q4 roadmap review/, 'Check the cost estimate', 'done')
  seen.push(`after ⌘↵: ${where()}`)
  await say('And one whose mail stays in the inbox', 1600)
  await press('U', () => keydown(body, 'u'))
  await makeTask(/Contract renewal/, 'Send Anna both signed copies', 'keep')

  await say('⇧O opens a task’s mail where it is now: in Done', 2200)
  await openFromTasks('Check the cost estimate', 'Q4')
  await say('…in the list there, not as a search', 2200)
  await press('U', () => keydown(body, 'u'))
  await sleep(1200)
  seen.push(`after U: ${where()}`)

  await say('One still in the inbox opens in the inbox', 2200)
  await openFromTasks('Send Anna both signed copies', 'Contract')
  await say('', 600)
  return seen
}
