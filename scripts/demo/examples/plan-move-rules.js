async ({ sleep, until, $, say, press, keydown, click, typeIn, setValue, palette, reveal, shot }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const events = () => [...document.querySelectorAll('.week .event')]
  const titleOf = (event) => event.querySelector('.event-title')?.textContent ?? ''
  const named = (name) => events().find((e) => titleOf(e) === name)
  const whenOf = (name) => named(name)?.title.split('\n')[1]
  const group = (title) => [...document.querySelectorAll('.setting-group')].find((g) => g.querySelector('h3')?.textContent === title)
  const moving = () => [...(group('Plan')?.querySelectorAll('label.switch') ?? [])].find((s) => s.textContent.includes('Move what is not done'))?.querySelector('input')
  const dayRow = (day) => [...(group('Hours for moving')?.querySelectorAll('.booking-day') ?? [])].find((row) => row.querySelector('label')?.textContent === day)
  const hoursOn = (day) => pairsIn(dayRow(day)) || dayRow(day).querySelector('.muted').textContent
  const pairsIn = (el) => [...el.querySelectorAll('.booking-range')].map((pair) => [...pair.querySelectorAll('.time-picker-value')].map((time) => time.value).join(' – ')).join(', ')
  const times = (el, label) => [...el.querySelectorAll(`[aria-label="${label}"]`)]

  async function pick(field, time) {
    field.focus()
    setValue(field, time)
    await sleep(500)
    await keydown(field, 'Enter')
    await sleep(500)
  }

  async function giveOwnHours(name, from, end) {
    await click(await until(`${name} in the week`, () => named(name), 10000))
    const card = await until('its card', () => [...document.querySelectorAll('.event-detail')].find((c) => c.querySelector('h2')?.textContent === name), 10000)
    await click(await until('the hours of its own', () => card.querySelector('.event-detail-hours input[type="checkbox"]'), 10000))
    await until('its pairs of hours', () => times(card, 'Until').length, 10000)
    seen.push(`${name} begins with the hours Settings gives its weekday: ${pairsIn(card)}`)
    await sleep(1200)
    await click(times(card, 'From')[0])
    await sleep(1500)
    await pick(times(card, 'From')[0], from)
    await pick(times(card, 'Until')[0], end)
    seen.push(`${name} moves only between: ${pairsIn(card)}`)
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
  await until('the hours it may move to', () => dayRow('Monday'), 10000)
  await press('Esc', () => key('Escape'))
  await until('the week', () => $('.week'), 10000)

  await say('A habit can have hours of its own')
  await press('C', () => key('c'))
  const line = await until('the new event line', () => $('input[aria-label="New event"]'), 10000)
  await typeIn(line, 'Stretch every day morning', 40)
  await sleep(1200)
  await press('↵', () => keydown(line, 'Enter'))
  await until('Stretch today', () => named('Stretch'), 10000)
  const planned = whenOf('Stretch')
  const ownStart = `${String(Math.min(new Date().getHours() + 2, 22)).padStart(2, '0')}:00`
  await giveOwnHours('Stretch', ownStart, '23:45')
  await sleep(1200)

  await say('So can a to-do that does not repeat')
  const inNextWeek = !named('Call the bank')
  if (inNextWeek) await press('→', () => key('ArrowRight'))
  await giveOwnHours('Call the bank', '09:00', '12:00')
  await say('Left undone, it moves only in the morning', 2600)
  if (inNextWeek) await press('←', () => key('ArrowLeft'))

  await palette('Manage calendars')
  await until('the hours for moving', () => dayRow('Monday'), 10000)
  seen.push(`Monday to begin with: ${hoursOn('Monday')}`)

  await reveal(dayRow('Sunday'))
  await say('Each weekday has its own hours to move things to')
  await click(dayRow('Monday').querySelector('[aria-label="Add hours on Monday"]'))
  await until('a second pair', () => times(dayRow('Monday'), 'From').length === 2, 10000)
  await pick(times(dayRow('Monday'), 'Until')[0], '12:00')
  await pick(times(dayRow('Monday'), 'From')[1], '18:00')
  await pick(times(dayRow('Monday'), 'Until')[1], '22:00')
  await pick(times(dayRow('Friday'), 'Until')[0], '16:00')
  await until('Stretch to move', () => ![undefined, planned].includes(whenOf('Stretch')), 20000)
  await say('With Saturday and Sunday off, nothing is moved on a weekend')
  for (const day of ['Saturday', 'Sunday']) {
    await click(dayRow(day).querySelector('input[type="checkbox"]'))
    await until(`${day} without hours`, () => !pairsIn(dayRow(day)), 10000)
  }
  for (const day of ['Monday', 'Tuesday', 'Friday', 'Saturday', 'Sunday']) seen.push(`${day}: ${hoursOn(day)}`)
  await shot('plan-hours')
  await sleep(2600)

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
  await sleep(600)
  seen.push(`Call the bank: ${was} → ${whenOf('Call the bank') ?? 'next week'}`)
  seen.push(`Stretch: ${planned} → ${whenOf('Stretch')}`)
  await click(named('Stretch'))
  await say('Stretch moved to the first free time within its own hours', 3200)
  return seen
}
