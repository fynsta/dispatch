// The list's rows, a message's date without this year, the person panel's ×, a task's × on its page, and the list on
// this Mac as one row in Tasks and Calendar.
async ({ sleep, $, say, press, keydown, click, pointAt, row }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)

  await say('Unread rows lead with the sender; read ones step back', 2600)
  seen.push(`unread rows: ${document.querySelectorAll('.list-row.unread').length} of ${document.querySelectorAll('.list-row').length}`)

  await click(row(/Team offsite/))
  await sleep(1200)
  seen.push(`date: ${[...document.querySelectorAll('.reader time')].map((t) => t.textContent).join(' | ')}`)
  await pointAt($('.reader time'))
  await say('This year’s mail shows its date without the year', 2200)
  await pointAt(null)

  seen.push(`person panel: ${$('aside.person') ? 'shown' : 'hidden'}`)
  await say('The person panel closes with its own ×')
  await click($('aside.person button[aria-label="Hide person"]'))
  await sleep(800)
  seen.push(`after ×: ${$('aside.person') ? 'shown' : 'hidden'}`)
  await say('I brings it back', 1400)
  await press('I', () => key('i'))
  await sleep(800)
  seen.push(`after I: ${$('aside.person') ? 'shown' : 'hidden'}`)
  await press('Esc', () => key('Escape'))
  await sleep(600)

  await say('In Tasks', 1000)
  await press('G K', () => (key('g'), key('k')))
  await sleep(1500)
  const lists = () => [...document.querySelectorAll('nav[aria-label=Tasks] .sidebar-account')].map((g) => `${g.querySelector('.account-head .name')?.textContent ?? '–'}: ${[...g.querySelectorAll('.item .name')].map((n) => n.textContent).join(', ')}`)
  seen.push(`tasks sidebar: ${lists().join(' / ')}`)
  await pointAt($('.sidebar-flat .item'))
  await say('The list on this Mac is one row, without a head of the same name', 2400)
  await pointAt(null)
  seen.push(`head tools: ${[...document.querySelectorAll('[role=toolbar][aria-label=Task] button')].map((b) => b.getAttribute('aria-label')).join(', ')}`)
  await say('The task closes with the × on its page')
  await click($('.task-page .task-close'))
  await sleep(800)
  seen.push(`task page: ${$('.task-page') ? 'open' : 'closed'}`)
  await sleep(600)

  await press('G C', () => (key('g'), key('c')))
  await sleep(1500)
  $('.week-grid').scrollTop = 8 * 48 - 12
  seen.push(`calendar sidebar flat rows: ${[...document.querySelectorAll('nav[aria-label=Calendar] .sidebar-flat .item .name')].map((n) => n.textContent).join(', ')}`)
  await pointAt($('nav[aria-label=Calendar] .sidebar-flat .item'))
  await say('The same in Calendar', 2000)
  await pointAt(null)
  await sleep(800)
  return seen
}
