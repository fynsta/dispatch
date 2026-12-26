async ({ sleep, until, $, say, press, keydown, click, typeIn, palette }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const keyIn = (el, k, modifiers) => keydown(el, k, modifiers)
  const events = () => [...document.querySelectorAll('.week .event')]
  const titleOf = (event) => event.querySelector('.event-title')?.textContent ?? ''
  const named = (re) => events().filter((e) => re.test(titleOf(e)))
  const read = () => $('.quick-event .quick-line-read')?.textContent
  const planGroup = () => [...document.querySelectorAll('.setting-group')].find((g) => g.querySelector('h3')?.textContent === 'Plan')
  const week = () => events().map((e) => `${titleOf(e)} (${e.title.split('\n')[1]})`).join(', ')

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
  await until('the week', () => $('.week'), 10000)
  await sleep(500)

  await say('What repeats without a time is a habit')
  const stretch = await line('Stretch every day')
  seen.push(`“Stretch every day” reads as: ${read()}`)
  await press('↵', () => keyIn(stretch, 'Enter'))
  await until('Stretch today', () => named(/^Stretch/).length > 0, 10000)
  const vitamin = await line('Vitamin D 2m every 3 days morning')
  seen.push(`“Vitamin D 2m every 3 days morning” reads as: ${read()}`)
  await press('↵', () => keyIn(vitamin, 'Enter'))
  await until('Vitamin D', () => named(/^Vitamin D/).length > 0, 10000)
  seen.push(`this week: ${week()}`)
  await press('→', () => key('ArrowRight'))
  await until('Stretch on every day of next week', () => named(/^Stretch/).length === 7, 10000)
  seen.push(`next week: ${week()}`)
  await say('It is in the calendar on every day ahead, like any daily event', 3000)
  await press('←', () => key('ArrowLeft'))
  await until('this week again', () => $('.week [role="checkbox"][aria-label="Done: Stretch"]'), 10000)

  await say('Each day is ticked on its own')
  await click($('.week [role="checkbox"][aria-label="Done: Stretch"]'))
  await until('one day done', () => $('.week [role="checkbox"][aria-label="Not done: Stretch"]'), 10000)
  seen.push(`ticked: ${named(/^Stretch/).filter((e) => e.classList.contains('done')).length} of ${named(/^Stretch/).length} days shown`)
  await say('A day not ticked stays as it is; nothing piles up', 2800)

  await say('Its card says how it repeats')
  await click(named(/^Stretch/)[0])
  const tag = await until('the card', () => $('.event-detail .event-detail-tag'), 10000)
  seen.push(`card: ${tag.textContent.trim()}`)
  await sleep(2200)
  await press('Esc', () => key('Escape'))

  await say('⌘T turns a to-do into an event, and back')
  const study = await line('Read paper tomorrow 10:00')
  seen.push(`before ⌘T: ${read()}`)
  await press('⌘T', () => keyIn(study, 't', { metaKey: true }))
  await sleep(1600)
  seen.push(`after ⌘T: ${read()}`)
  await press('Esc', () => keyIn(study, 'Escape'))
  await sleep(1200)
  return seen
}
