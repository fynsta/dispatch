// Events and tasks pick how they repeat in one picker: the usual rules from the day it starts, or one typed such as
// "every 2 weeks". The event editor's repeat row opens it; R opens it for a task.
async ({ sleep, until, $, say, press, keydown, click, typeIn, pointAt }) => {
  const seen = []
  const body = document.body
  const key = (k, modifiers) => keydown(body, k, modifiers)
  const picker = () => $('input[aria-label="How it repeats"]')
  const choices = () => [...document.querySelectorAll('.palette .palette-list > *')].map((n) => n.textContent.trim())
  const pick = async (typed) => {
    if (!(await until('the picker', picker, 15000).catch(() => null))) {
      seen.push(`no picker; dialogs: ${[...document.querySelectorAll('[role=dialog]')].map((d) => d.getAttribute('aria-label')).join(', ')}; inputs: ${[...document.querySelectorAll('input')].map((i) => i.getAttribute('aria-label')).join(', ')}`)
      throw new Error(seen.join('\n'))
    }
    await sleep(900)
    seen.push(`choices: ${choices().join(' | ')}`)
    await say('The usual ways, worked out from the day it starts…', 2600)
    await typeIn(picker(), typed, 70)
    await sleep(900)
    seen.push(`typed "${typed}": ${choices()[0]}`)
    await say('…or type one', 1600)
    await press('↵', () => keydown(picker(), 'Enter'))
    await sleep(900)
  }

  const button = (re) => [...document.querySelectorAll('button')].find((b) => re.test(b.textContent) || re.test(b.getAttribute('aria-label') ?? ''))
  key('g'), key('k')
  await until('Manage task lists', () => button(/Manage task lists/), 15000).catch(() => null)
  const step = async (what, el) => {
    if (!el) throw new Error(`${what}: not found. Buttons: ${[...document.querySelectorAll('button')].map((b) => b.textContent.trim() || b.getAttribute('aria-label')).filter(Boolean).slice(0, 40).join(' | ')}`)
    await click(el)
  }
  await step('Manage task lists', button(/Manage task lists/))
  await until('Show your Reminders', () => button(/Show your Reminders/), 15000).catch(() => null)
  await step('Show your Reminders', button(/Show your Reminders/))
  await until('Stop showing Reminders', () => button(/Stop showing Reminders/), 45000).catch(() => null)
  await step('Close', $('.sheet .close'))
  await sleep(600)

  await press('G C', () => (key('g'), key('c')))
  await until('the calendar', () => $('.week, .month, .agenda'), 15000).catch(() => null)
  await sleep(1200)
  await say('A new event, from one line', 1400)
  await press('C', () => key('c'))
  await until('the new event line', () => $('input[aria-label="New event"]'), 15000).catch(() => null)
  const line = $('input[aria-label="New event"]')
  await typeIn(line, 'Book club fri 7pm', 50)
  await sleep(400)
  await press('Tab', () => keydown(line, 'Tab'))
  await until('the new event form', () => $('form[aria-label="New event"]'), 15000).catch(() => null)
  await sleep(900)
  const row = () => $('.event-repeat-line > button')
  seen.push(`repeat row: ${row()?.textContent}`)
  await pointAt(row())
  await say('How it repeats opens a picker', 1600)
  await step('repeat row', row())
  await pick('every 2 weeks')
  seen.push(`repeat row: ${row()?.textContent}`)
  await pointAt(row())
  await sleep(1600)
  await pointAt(null)
  await step('Make event', [...document.querySelectorAll('.event-editor button')].find((b) => /Make event/.test(b.textContent)))
  await sleep(1500)

  await say('Tasks pick from the same list', 1600)
  await press('G K', () => (key('g'), key('k')))
  const task = () => [...document.querySelectorAll('.tasks-list .task')].find((t) => /Water the plants/.test(t.textContent))
  await until('the task', task, 15000).catch(() => null)
  await sleep(900)
  await step(`task (rows: ${[...document.querySelectorAll('.tasks-list .task')].map((t) => t.textContent.trim()).join(' | ')})`, task())
  await sleep(900)
  const field = () => [...document.querySelectorAll('.task-field')].find((b) => /repeat|^Every/i.test(b.textContent))
  await until('the field', field, 15000).catch(() => null)
  seen.push(`task's repeat field: ${field()?.textContent}`)
  await pointAt(field())
  await sleep(600)
  await step('repeat field', field())
  await pick('weekday')
  await pointAt(null)
  await until('the weekday rule', () => /weekday/i.test(task()?.textContent ?? '') || /weekday/i.test($('.task-page')?.textContent ?? ''), 5000).catch(() => null)
  seen.push(`task: ${task()?.textContent.replace(/\s+/g, ' ').trim()}`)
  await say('Water the plants, every weekday', 2400)
  await say('')
  return seen
}
