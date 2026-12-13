async ({ sleep, until, $, say, press, keydown, click, typeIn, palette }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const keyIn = (el, k, modifiers) => keydown(el, k, modifiers)
  const events = () => [...document.querySelectorAll('.week .event')]
  const titleOf = (event) => event.querySelector('.event-title')?.textContent ?? ''
  const eventNamed = (re) => events().find((e) => re.test(titleOf(e)))
  const shown = () => events().map((e) => `${titleOf(e)} (${e.title.split('\n')[1]})`).join(', ')
  const tick = (name) => $(`.week [role="checkbox"][aria-label="${name}"]`)

  async function typed(text, caption, made) {
    await say(caption)
    await press('C', () => key('c'))
    const line = await until('the new event line', () => $('input[aria-label="New event"]'), 10000)
    await typeIn(line, text, 40)
    seen.push(`“${text}” reads as: ${$('.quick-event .quick-line-read')?.textContent}`)
    await sleep(1800)
    await press('↵', () => keyIn(line, 'Enter'))
    await until(`what “${text}” makes`, () => eventNamed(made), 10000).catch(() => null)
    await sleep(700)
  }

  await say('Planning the day in the calendar', 1600)
  await press('G C', () => (key('g'), key('c')))
  await until('the calendar', () => $('.calendar'), 10000)

  await say('Settings → Calendar picks the calendar that holds the plan')
  await palette('Manage calendars')
  const plan = await until('the plan calendar’s choice', () => [...document.querySelectorAll('.setting-group')].find((g) => g.querySelector('h3')?.textContent === 'Plan'), 10000)
  const option = [...plan.querySelectorAll('[role="radio"]')].find((r) => /Plan$/.test(r.textContent))
  const menu = plan.querySelector('select')
  if (option) await click(option)
  else {
    menu.value = String([...menu.options].findIndex((o) => /Plan$/.test(o.textContent)))
    menu.dispatchEvent(new Event('change', { bubbles: true }))
  }
  await until('the batch times', () => $('.plan-batches .time-picker-value'), 10000).catch(() => null)
  seen.push(`batch times: ${[...document.querySelectorAll('.plan-batches .time-picker-value')].map((t) => t.dataset.value).join(', ')}`)
  await sleep(1600)
  await press('Esc', () => key('Escape'))
  await sleep(500)

  await say('Tomorrow has a lecture and a lunch')
  await press('D', () => key('d'))
  await press('→', () => key('ArrowRight'))
  await until('tomorrow', () => eventNamed(/Signals lecture/), 10000).catch(() => null)
  seen.push(`tomorrow before: ${shown()}`)

  await typed('Call grandma tomorrow', 'A line without a time joins the day’s quick tasks', /Quick tasks · 1/)
  await typed('Pay rent tomorrow', '…and the next one makes the same block longer', /Quick tasks · 2/)
  await typed('Study signals 2h tomorrow', 'With a length, it takes the day’s first free time', /Study signals/)
  await typed('Essay tomorrow 16:00','With a time, it is a block of its own in the plan calendar', /Essay/)
  seen.push(`tomorrow planned: ${shown()}`)

  await say('The ring ticks a block off')
  seen.push(`rings: ${[...document.querySelectorAll('[role="checkbox"]')].map((r) => r.getAttribute('aria-label')).join(', ')}`)
  await click(await until('the ring on Essay', () => tick('Done: Essay'), 10000))
  await until('Essay done', () => tick('Not done: Essay'), 10000).catch(() => null)
  seen.push(`Essay: ${eventNamed(/Essay/)?.classList.contains('done') ? 'done' : 'open'}`)
  await say('Done is a ✓ at the start of its title, so a phone’s calendar shows it too', 3000)

  await say('The quick tasks open as a list to tick')
  await click(eventNamed(/Quick tasks/))
  const first = await until('the list', () => $('.event-detail .event-lines input'), 10000)
  seen.push(`lines: ${[...document.querySelectorAll('.event-detail .event-lines li')].map((l) => l.textContent).join(', ')}`)
  await sleep(900)
  await click(first)
  await until('one line left', () => eventNamed(/Quick tasks · 1/), 10000).catch(() => null)
  seen.push(`after ticking a line: ${shown()}`)
  await say('Each tick makes the block shorter', 2600)
  return seen
}
