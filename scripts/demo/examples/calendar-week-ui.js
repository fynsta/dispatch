async ({ sleep, until, $, say, press, keydown, click, shot }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const event = (name) => [...document.querySelectorAll('.week .event:not(.ghost)')].find((e) => e.textContent.includes(name))
  const grid = () => $('.week-grid')
  const hourHeight = () => $('.day-column').offsetHeight / 24
  const marked = () => [...document.querySelectorAll('.sidebar-month .date-picker-marked')].map((d) => d.textContent).join(' ')
  const popover = () => $('.event-popover')
  const sideOf = (name) => {
    const card = popover().getBoundingClientRect()
    const anchor = event(name).getBoundingClientRect()
    return `${popover().dataset.side}, covers it: ${card.left < anchor.right && card.right > anchor.left}`
  }
  const sidebarRows = () => [...document.querySelectorAll('nav[aria-label="Calendar"] :is(.nav-group-head .name, button.item .name)')].map((n) => n.textContent.trim())

  await press('G C', () => (key('g'), key('c')))
  await until('the week', () => event('Q4 planning'), 15000)
  await sleep(600)
  seen.push(`opened at ${(grid().scrollTop / hourHeight()).toFixed(1)}h, now ${new Date().getHours()}h`)
  seen.push(`small month marks: ${marked()}`)
  seen.push(`sidebar: ${sidebarRows().join(' | ')}`)
  seen.push(`Q4 planning reads: ${event('Q4 planning').querySelector('.event-when').textContent}`)
  seen.push(`1:1 reads: ${event('1:1').textContent}`)
  await say('The week opens at the hour before now', 1500)
  await shot('week')

  await say('The small month marks the week shown')
  await press('→', () => key('ArrowRight'))
  seen.push(`next week marks: ${marked()}`)
  await sleep(800)
  await press('T', () => key('t'))
  await until('this week again', () => event('Q4 planning'))
  await sleep(600)

  await say('Shorter hours show more of the day')
  await press('-', () => key('-'))
  await press('-', () => key('-'))
  seen.push(`hour after - -: ${hourHeight()}px`)
  await sleep(800)
  await shot('shorter')
  await press('+', () => key('+'))
  await press('+', () => key('+'))
  seen.push(`hour after + +: ${hourHeight()}px`)
  await sleep(600)

  await say('An event opens beside itself')
  event('Q4 planning').scrollIntoView({ block: 'center' })
  await sleep(300)
  await click(event('Q4 planning'))
  await until('the popover', () => popover()?.querySelector('h2'))
  await sleep(1000)
  seen.push(`Q4 planning popover: ${sideOf('Q4 planning')}`)
  await shot('popover-right')

  event('Climbing').scrollIntoView({ block: 'center' })
  await sleep(300)
  await click(event('Climbing'))
  await until('Climbing in the popover', () => popover()?.querySelector('h2')?.textContent.includes('Climbing'))
  await sleep(1000)
  seen.push(`Climbing popover: ${sideOf('Climbing')}`)
  await shot('popover-left')

  await say('A click beside it closes it')
  const column = document.querySelectorAll('.day-column')[1]
  await click(column)
  await sleep(800)
  seen.push(`popover after clicking the grid: ${popover() ? 'open' : 'closed'}`)
  await say('')
  return seen
}
