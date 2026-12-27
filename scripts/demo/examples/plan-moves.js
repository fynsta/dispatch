async ({ sleep, until, $, say, press, keydown, click, palette, button }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const events = () => [...document.querySelectorAll('.week .event')]
  const titleOf = (event) => event.querySelector('.event-title')?.textContent ?? ''
  const named = (name) => events().find((e) => titleOf(e) === name)
  const week = () => events().map((e) => `${titleOf(e)} (${e.title.split('\n')[1]})`).join(', ')
  const whenOf = (name) => named(name)?.title.split('\n')[1]
  const planGroup = () => [...document.querySelectorAll('.setting-group')].find((g) => g.querySelector('h3')?.textContent === 'Plan')
  const moving = () => [...(planGroup()?.querySelectorAll('label.switch') ?? [])].find((s) => s.textContent.includes('Move what is not done'))?.querySelector('input')
  const toast = () => $('.toast')?.textContent.trim()

  await press('G C', () => (key('g'), key('c')))
  await until('the calendar', () => $('.calendar'), 10000)
  await until('the to-dos of this morning', () => named('Call the bank') && named('Read the paper'), 10000)
  const was = whenOf('Call the bank')
  seen.push(`before: ${week()}`)
  await say('Two to-dos of today were not done, and their time is over', 2600)

  await palette('Manage calendars')
  const plan = await until('the plan calendar’s choice', planGroup, 10000)
  plan.scrollIntoView({ block: 'center' })
  const option = [...plan.querySelectorAll('[role="radio"]')].find((r) => /Plan$/.test(r.textContent))
  const menu = plan.querySelector('select')
  if (option) await click(option)
  else {
    menu.value = String([...menu.options].findIndex((o) => /Plan$/.test(o.textContent)))
    menu.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const off = await until('the switch that moves', moving, 10000)
  seen.push(`moving is ${off.checked ? 'on' : 'off'} to begin with`)
  await say('In Settings, let Dispatch move what is not done')
  await click(off)
  await until('the hours it may move to', () => planGroup().querySelector('[aria-label="From"]'), 10000)
  seen.push(`settings: ${[...planGroup().querySelectorAll('.switch, .stacked')].map((row) => row.textContent.trim()).join(' | ')}`)
  await say('The hours say when it may move things to', 2600)
  await press('Esc', () => key('Escape'))

  await until('the to-do moved', () => whenOf('Call the bank') && whenOf('Call the bank') !== was && named('Call the bank'), 20000)
  seen.push(`told: ${toast()}`)
  seen.push(`after: ${week()}`)
  await say('Both went to free times of today, around the lecture; yesterday’s stays', 3400)

  await say('Its card says where it was, and puts it back')
  await click(named('Call the bank'))
  const moved = await until('where it was', () => $('.event-detail .event-detail-moved'), 10000)
  seen.push(`card: ${moved.textContent.trim()}`)
  await sleep(1800)
  await click(button(/^Put back$/))
  await until('the to-do back', () => whenOf('Call the bank') === was && named('Call the bank'), 20000)
  seen.push(`put back: ${week()}`)
  await say('Put back, it stays where it is', 2800)
  return seen
}
