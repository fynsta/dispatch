async ({ sleep, until, $, say, press, keydown, click, typeIn, setValue, palette, reveal }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const events = () => [...document.querySelectorAll('.week .event')]
  const titleOf = (event) => event.querySelector('.event-title')?.textContent ?? ''
  const named = (name) => events().find((e) => titleOf(e) === name)
  const whenOf = (name) => named(name)?.title.split('\n')[1]
  const group = (title) => [...document.querySelectorAll('.setting-group')].find((g) => g.querySelector('h3')?.textContent === title)
  const moving = () => [...(group('Plan')?.querySelectorAll('label.switch') ?? [])].find((s) => s.textContent.includes('Move what is not done'))?.querySelector('input')
  const pairsIn = (el) => [...el.querySelectorAll('.booking-range')].map((pair) => [...pair.querySelectorAll('.time-picker-value')].map((time) => time.value).join(' – ')).join(', ')
  const times = (el, label) => [...el.querySelectorAll(`[aria-label="${label}"]`)]

  async function pick(field, time) {
    field.focus()
    setValue(field, time)
    await sleep(500)
    await keydown(field, 'Enter')
    await sleep(500)
  }

  await press('G C', () => (key('g'), key('c')))
  await until('the calendar', () => $('.calendar'), 10000)
  await until('the to-do of this morning', () => named('Call the bank'), 10000)
  const was = whenOf('Call the bank')

  await palette('Manage calendars')
  const plan = await until('the plan calendar’s choice', () => group('Plan'), 10000)
  await reveal(plan)
  const option = [...plan.querySelectorAll('[role="radio"]')].find((r) => /Plan$/.test(r.textContent))
  const menu = plan.querySelector('select')
  if (option) await click(option)
  else {
    menu.value = String([...menu.options].findIndex((o) => /Plan$/.test(o.textContent)))
    menu.dispatchEvent(new Event('change', { bubbles: true }))
  }
  await click(await until('the switch that moves', moving, 10000))
  await until('the hours it may move to', () => times(group('Plan'), 'From')[0], 10000)
  seen.push(`hours to begin with: ${pairsIn(group('Plan'))}`)

  await say('Add hours gives another pair of hours to move things to')
  await click(group('Plan').querySelector('[aria-label="Add hours"]'))
  await until('a second pair', () => times(group('Plan'), 'From').length === 2, 10000)
  await pick(times(group('Plan'), 'Until')[0], '12:00')
  await pick(times(group('Plan'), 'From')[1], '18:00')
  await pick(times(group('Plan'), 'Until')[1], '22:00')
  seen.push(`hours now: ${pairsIn(group('Plan'))}`)
  await say('Mornings and evenings, with the afternoon left alone', 2600)

  const off = await until('the days without moving', () => group('Days without moving'), 10000)
  await reveal(off)
  await say('On a day off nothing is moved, and nothing moves onto it')
  await click([...off.querySelectorAll('button')].find((b) => /Add days off/.test(b.textContent)))
  await until('the day off', () => off.querySelector('.booking-day-off'), 10000)
  seen.push(`days off: ${[...off.querySelectorAll('.booking-day-off')].map((row) => row.textContent.trim()).join(', ')}`)
  await sleep(1800)
  await click(off.querySelector('.booking-day-off [aria-label^="Remove "]'))
  await until('no day off', () => !off.querySelector('.booking-day-off'), 10000)
  await press('Esc', () => key('Escape'))
  await until('the week', () => $('.week'), 10000)
  seen.push(`Call the bank: ${was} → ${whenOf('Call the bank')}`)

  await say('A habit can have hours of its own')
  await press('C', () => key('c'))
  const line = await until('the new event line', () => $('input[aria-label="New event"]'), 10000)
  await typeIn(line, 'Stretch every day morning', 40)
  await sleep(1200)
  await press('↵', () => keydown(line, 'Enter'))
  await click(await until('Stretch today', () => named('Stretch'), 10000))
  const card = await until('its card', () => $('.event-detail'), 10000)
  const own = await until('the hours of its own', () => card.querySelector('.event-detail-hours input[type="checkbox"]'), 10000)
  const planned = whenOf('Stretch')
  await click(own)
  await until('its pairs of hours', () => times(card, 'Until').length === 2, 10000)
  seen.push(`Stretch begins with the hours of Settings: ${pairsIn(card)}`)
  await sleep(1200)
  await click(card.querySelector('[aria-label^="Remove "][aria-label*="18:00"]'))
  await until('one pair of hours', () => times(card, 'Until').length === 1, 10000)
  await click(times(card, 'From')[0])
  await sleep(1500)
  await pick(times(card, 'From')[0], '06:00')
  await pick(times(card, 'Until')[0], '11:00')
  seen.push(`Stretch moves only between: ${pairsIn(card)}`)
  seen.push(`Stretch: ${planned} → ${whenOf('Stretch')}`)
  await say('This one moves only in the morning, never to the evening', 3200)
  return seen
}
