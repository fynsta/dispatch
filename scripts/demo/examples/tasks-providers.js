// Tasks from Google Tasks and Microsoft To Do: Manage task lists shows a Gmail account's tasks once Google allows them
// (a consent screen), and a Microsoft account's, which allowed them before; their lists in Tasks, steps from To Do's
// checklists, a task Gmail made opening its mail with ⇧O, and a task made with T going to the account's own list.
// Run with PROVIDERS=1.
async ({ sleep, $, say, press, keydown, click, consent }) => {
  const seen = []
  const body = document.body
  const rows = () => [...document.querySelectorAll('.tasks-list .task .task-title')].map((n) => n.textContent)
  const groups = () => [...document.querySelectorAll('.task-group')].map((n) => n.textContent.replace(/\s+/g, ' ').trim())
  const button = (re) => [...document.querySelectorAll('button')].find((b) => re.test(b.textContent) || re.test(b.getAttribute('aria-label') ?? ''))
  const task = (re) => [...document.querySelectorAll('.tasks-list .task')].find((t) => re.test(t.textContent))
  const line = () => $('.quick-task input')
  // The page runs faster than the backend does: what waits for it waits long enough on its clock.
  const wait = async (check, timeout = 45000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(100)) if (check()) return true
    return false
  }

  await say('Tasks from Google and Microsoft', 1800)
  await wait(() => document.querySelector('.row'))
  await press('G K', () => (keydown(body, 'g'), keydown(body, 'k')))
  await wait(() => $('.tasks-view'))
  await sleep(800)
  await say('Manage task lists shows an account’s tasks')
  await click(button(/^Manage task lists$/))
  await wait(() => button(/Show its tasks from Google Tasks/))
  await sleep(600)
  await click(button(/Show its tasks from Google Tasks/))
  await wait(() => button(/Sign in to Google again/))
  seen.push(`Google asked first: ${Boolean(button(/Sign in to Google again/))}`)
  await say('Google asks first, once', 1600)
  await click(button(/Sign in to Google again/))
  const asked = await consent()
  seen.push(`consent: ${asked.provider} ${asked.email} asked for ${asked.scopes.join(', ')}`)
  await wait(() => $('input[aria-label="Show My Tasks"]'))
  await sleep(800)
  await say('Microsoft To Do’s, which this account allowed before')
  await click(button(/Show its tasks from Microsoft To Do/))
  await wait(() => $('input[aria-label="Show Tasks"]'))
  await sleep(1200)
  seen.push(`lists in the sheet: ${[...document.querySelectorAll('.calendars input[type=checkbox]')].map((c) => c.getAttribute('aria-label').replace('Show ', '')).join(', ')}`)
  await click($('.calendars .close'))
  await sleep(800)

  await say('Today: what’s due, from every list')
  await wait(() => rows().length >= 2)
  await sleep(1000)
  seen.push(`Today: ${groups().join(' / ')}: ${rows().join(' | ')}`)
  await say('⌘4 shows each list: Gmail’s, To Do’s and this Mac’s', 400)
  await press('⌘4', () => keydown(body, '4', { metaKey: true }))
  await sleep(2400)
  seen.push(`Lists: ${groups().join(' / ')}`)

  await say('To Do’s checklists are steps, to tick off here')
  await click(task(/Book the team dinner/))
  await wait(() => $('.task-page .step .tick'))
  await sleep(800)
  await click($('.task-page .step .tick'))
  await sleep(1600)
  seen.push(`steps of the dinner: ${[...document.querySelectorAll('.task-page .step[data-done] span:not(.tick)')].map((s) => s.textContent).join(', ')} done`)

  await say('A task Gmail made opens its mail with ⇧O')
  await press('⌘1', () => keydown(body, '1', { metaKey: true }))
  await sleep(900)
  await click(task(/Check the cost estimate/))
  await sleep(1000)
  seen.push(`its mail: ${$('.task-mail strong')?.textContent}`)
  await press('⇧O', () => keydown(body, 'O', { shiftKey: true }))
  await wait(() => $('.reader h1')?.textContent.includes('Q4'))
  await sleep(1400)
  seen.push(`opened: ${$('.reader h1')?.textContent}`)

  await say('T makes a task from mail, in the account’s own list')
  await press('T', () => keydown(body, 't'))
  await wait(line)
  await sleep(600)
  seen.push(`it goes to: ${$('.quick-task .palette-item.muted')?.textContent}`)
  await press('↵', () => keydown(line(), 'Enter'))
  await sleep(1600)
  await press('G K', () => (keydown(body, 'g'), keydown(body, 'k')))
  await wait(() => $('.tasks-view'))
  await press('⌘4', () => keydown(body, '4', { metaKey: true }))
  await sleep(2000)
  seen.push(`Lists after T: ${groups().join(' / ')}`)
  await say('', 600)
  return seen
}
