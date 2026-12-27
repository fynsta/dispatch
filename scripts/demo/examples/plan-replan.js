async ({ until, $, say, press, keydown, click, palette, reveal }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const events = () => [...document.querySelectorAll('.week .event')]
  const titleOf = (event) => event.querySelector('.event-title')?.textContent ?? ''
  const named = (name) => events().find((e) => titleOf(e) === name)
  const whenOf = (name) => named(name)?.title.split('\n')[1]
  const week = () => events().map((e) => `${titleOf(e)} (${e.title.split('\n')[1]})`).join(', ')
  const planGroup = () => [...document.querySelectorAll('.setting-group')].find((g) => g.querySelector('h3')?.textContent === 'Plan')
  const planPicked = () => planGroup()?.textContent.includes('Kept free before and after')
  const toast = () => $('.toast')
  const todos = ['Call the bank', 'Read the paper', 'Essay']

  await press('G C', () => (key('g'), key('c')))
  await until('the calendar', () => $('.calendar'), 10000)
  await until('the to-dos of today', () => todos.every(named), 10000)

  await palette('Manage calendars')
  const plan = await until('the plan calendar’s choice', planGroup, 10000)
  plan.scrollIntoView({ block: 'center' })
  const option = [...plan.querySelectorAll('[role="radio"]')].find((r) => /Plan$/.test(r.textContent))
  if (option) await click(option)
  else {
    const menu = plan.querySelector('select')
    menu.value = String([...menu.options].findIndex((o) => /Plan$/.test(o.textContent)))
    menu.dispatchEvent(new Event('change', { bubbles: true }))
  }
  await until('the plan calendar picked', planPicked, 10000)
  await press('Esc', () => key('Escape'))

  const before = todos.map(whenOf)
  seen.push(`before: ${week()}`)
  await reveal(named('Call the bank'))
  await say('Two to-dos of today were not done', 2400)
  await reveal(named('Essay'))
  await say('One is still ahead, after dinner', 2400)
  await say('⌘K, Replan my day')
  await palette('Replan my day')
  await until('the to-dos replanned', () => /Replanned/.test(toast()?.textContent) && todos.every((name, i) => named(name) && whenOf(name) !== before[i]), 20000)
  seen.push(`told: ${toast().textContent.trim()}`)
  seen.push(`after: ${week()}`)
  await say('Everything open is laid out from now on, around dinner', 3400)

  await say('One Undo puts it all back')
  await press('⌘Z', () => key('z', { metaKey: true }))
  await until('the to-dos back', () => /Put/.test(toast()?.textContent) && todos.every((name, i) => whenOf(name) === before[i]), 20000)
  seen.push(`told: ${toast().textContent.trim()}`)
  seen.push(`undone: ${week()}`)
  await say('Each is where it was before', 2200)
  await reveal(named('Call the bank'))
  await say('Those of this morning, too', 2400)
  return seen
}
