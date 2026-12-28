async ({ sleep, until, $, say, press, keydown, setValue, click, typeIn, palette, button, madeEvents, eventChanged }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const planGroup = () => [...document.querySelectorAll('.setting-group')].find((g) => g.querySelector('h3')?.textContent === 'Plan')
  const batches = () => [...document.querySelectorAll('.plan-batches .time-picker-value')]
  const batchTimes = () => batches().map((t) => t.dataset.value).join(',')
  const picked = () => planGroup().querySelector('[aria-checked="true"]')?.textContent ?? planGroup().querySelector('select')?.selectedOptions[0].textContent

  async function pickPlan(name) {
    const group = await until('the plan calendar’s choice', planGroup, 10000)
    group.scrollIntoView({ block: 'center' })
    const option = [...group.querySelectorAll('[role="radio"]')].find((r) => r.textContent.endsWith(name))
    if (option) return click(option)
    const menu = group.querySelector('select')
    menu.value = [...menu.options].find((o) => o.textContent.endsWith(name)).value
    menu.dispatchEvent(new Event('change', { bubbles: true }))
  }

  async function settingsEvent(what, isIt) {
    const until = Date.now() + 60_000
    while (Date.now() < until) {
      const events = await madeEvents()
      const carrying = events.filter((e) => e.description?.startsWith('dispatch-plan-settings'))
      if (carrying.length === 1 && isIt(carrying[0])) {
        const [e] = carrying
        seen.push(`${what}: ${JSON.stringify({ calendar: e.calendar, summary: e.summary, start: e.start, transparency: e.transparency, description: e.description })}`)
        return e
      }
      await sleep(500)
    }
    throw new Error(`${what}: ${JSON.stringify(await madeEvents())}`)
  }

  async function occurrences(from, to) {
    const range = new URLSearchParams({ from: new Date(from).toISOString(), to: new Date(to).toISOString() })
    const answer = await fetch(`/api/occurrences?${range}`)
    return (await answer.json()).map((o) => o.summary)
  }

  await press('G C', () => (key('g'), key('c')))
  await until('the calendar', () => $('.calendar'), 10000)
  await say('Picking the plan calendar writes the plan’s settings into it, as an event')
  await palette('Manage calendars')
  await pickPlan(' Plan')
  await until('the batch times', () => batches().length, 10000)
  const first = await settingsEvent('picked', (e) => e.description.includes('batches=09:00,13:30'))
  await say(`In Google Calendar: ${first.summary}, all day on ${first.start.date}`, 2600)
  await say(first.description, 3600)

  await say('Changing when quick tasks start changes the event')
  await click(batches()[0])
  setValue(batches()[0], '8:15')
  keydown(batches()[0], 'Enter')
  const second = await settingsEvent('changed here', (e) => e.description.includes('batches=08:15,13:30'))
  seen.push(`the same event: ${second.id === first.id}`)
  await say(second.description, 3600)

  const day = Date.parse(second.start.date)
  seen.push(`shown around that day: ${JSON.stringify(await occurrences(day - 7 * 86400_000, day + 7 * 86400_000))}`)

  await say('Now the iPhone sets the start to 7:30, in the same event', 2600)
  const onPhone = second.description.replace('08:15', '07:30').replace(/changed=\S+/, `changed=${new Date(Date.parse(second.description.match(/changed=(\S+)/)[1]) + 1000).toISOString()}`)
  await eventChanged({ id: second.id, description: onPhone })
  await say('Once the calendar is fetched, the Mac has it too')
  await click(button(/Fetch all again/))
  await until('the time from the phone', () => batchTimes() === '07:30,13:30', 20000)
  planGroup().scrollIntoView({ block: 'center' })
  seen.push(`read back: ${batchTimes()}`)
  await sleep(2200)
  const [after] = (await madeEvents()).filter((e) => e.id === second.id)
  seen.push(`not written again: ${after.description === onPhone}`)
  await press('Esc', () => key('Escape'))

  await say('A quick task for tomorrow goes to 7:30')
  await press('D', () => key('d'))
  await press('→', () => key('ArrowRight'))
  await press('C', () => key('c'))
  const line = await until('the new event line', () => $('input[aria-label="New event"]'), 10000)
  await typeIn(line, 'Call grandma tomorrow', 40)
  await press('↵', () => keydown(line, 'Enter'))
  const batch = await until('the batch', () => [...document.querySelectorAll('.event')].find((e) => /Quick task/.test(e.textContent)), 10000)
  batch.scrollIntoView({ block: 'center' })
  seen.push(`quick task: ${batch.title.replaceAll('\n', ' · ')}`)
  seen.push(`tomorrow holds: ${[...document.querySelectorAll('.event .event-title')].map((t) => t.textContent).join(', ')}`)
  await sleep(2600)

  await say('Another plan calendar: the event goes along, and leaves the old one')
  await palette('Manage calendars')
  await pickPlan('Semester plan')
  const moved = await settingsEvent('moved', (e) => e.calendar !== second.calendar)
  seen.push(`picked: ${picked()}`)
  await say(moved.description, 3600)
  return seen
}
