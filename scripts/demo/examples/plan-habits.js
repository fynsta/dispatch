async ({ sleep, until, $, say, press, keydown, click, typeIn, palette }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const keyIn = (el, k, modifiers) => keydown(el, k, modifiers)
  const events = () => [...document.querySelectorAll('.week .event')]
  const titleOf = (event) => event.querySelector('.event-title')?.textContent ?? ''
  const eventNamed = (re) => events().find((e) => re.test(titleOf(e)))
  const read = () => $('.quick-event .quick-line-read')?.textContent
  const planGroup = () => [...document.querySelectorAll('.setting-group')].find((g) => g.querySelector('h3')?.textContent === 'Plan')

  async function line(text) {
    await press('C', () => key('c'))
    const field = await until('the new event line', () => $('input[aria-label="New event"]'), 10000)
    await typeIn(field, text, 40)
    await sleep(1600)
    return field
  }

  await press('G C', () => (key('g'), key('c')))
  await until('the calendar', () => $('.calendar'), 10000)
  await palette('Manage calendars')
  const plan = await until('the plan calendar’s choice', planGroup, 10000)
  const option = [...plan.querySelectorAll('[role="radio"]')].find((r) => /Plan$/.test(r.textContent))
  const menu = plan.querySelector('select')
  if (option) await click(option)
  else {
    menu.value = String([...menu.options].findIndex((o) => /Plan$/.test(o.textContent)))
    menu.dispatchEvent(new Event('change', { bubbles: true }))
  }
  await until('the batch times', () => $('.plan-batches .time-picker-value'), 10000)
  await press('Esc', () => key('Escape'))
  await press('D', () => key('d'))
  await sleep(500)

  await say('A quick task that repeats is a habit')
  const vitamin = await line('Vitamin D 2m every 3 days morning')
  seen.push(`“Vitamin D 2m every 3 days morning” reads as: ${read()}`)
  await press('↵', () => keyIn(vitamin, 'Enter'))
  await until('today’s quick tasks', () => eventNamed(/Quick tasks · 1/), 10000)
  const stretch = await line('Stretch every day')
  seen.push(`“Stretch every day” reads as: ${read()}`)
  await press('↵', () => keyIn(stretch, 'Enter'))
  await until('both habits', () => eventNamed(/Quick tasks · 2/), 10000)
  seen.push(`today: ${events().map((e) => `${titleOf(e)} (${e.title.split('\n')[1]})`).join(', ')}`)

  await say('It joins the quick tasks of each day it is due, marked ↻')
  await click(eventNamed(/Quick tasks/))
  const first = await until('the list', () => $('.event-detail .event-lines input'), 10000)
  seen.push(`lines: ${[...document.querySelectorAll('.event-detail .event-lines li')].map((l) => l.textContent.trim()).join(', ')}`)
  await sleep(1400)
  await click(first)
  await until('one line left', () => eventNamed(/Quick tasks · 1/), 10000)
  await say('A habit not ticked stays in its day; nothing piles up', 2800)
  await press('Esc', () => key('Escape'))

  await say('⌘T turns a to-do into an event, and back')
  const study = await line('Read paper tomorrow 10:00')
  seen.push(`before ⌘T: ${read()}`)
  await press('⌘T', () => keyIn(study, 't', { metaKey: true }))
  await sleep(1600)
  seen.push(`after ⌘T: ${read()}`)
  await press('Esc', () => keyIn(study, 'Escape'))
  await sleep(400)

  await say('Settings → Calendar lists the habits, each to remove')
  await palette('Manage calendars')
  const listed = await until('the habits listed', () => (planGroup()?.textContent.includes('Vitamin D') ? planGroup() : null), 10000)
  listed.scrollIntoView({ block: 'center' })
  seen.push(`settings: ${listed.querySelector('.settings-card').textContent}`)
  await sleep(2600)
  return seen
}
