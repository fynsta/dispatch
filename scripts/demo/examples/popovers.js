async ({ sleep, until, act, $, say, press, keydown, keyHere, typeIn, click, rightClick, compose, field }) => {
  const seen = []
  const opened = (what, el) => el && seen.push(`${what} opens: ${getComputedStyle(el).animationName} from ${getComputedStyle(el).transformOrigin}`)
  const fades = (what) => {
    const watch = new MutationObserver((changes) => {
      const ghost = changes.flatMap((c) => [...c.addedNodes]).find((n) => n.classList?.contains('fading-out'))
      if (!ghost) return
      watch.disconnect()
      seen.push(`${what} closes: ${getComputedStyle(ghost).animationName}, beside ${ghost.parentElement.className || ghost.parentElement.tagName}`)
    })
    watch.observe(document.body, { childList: true, subtree: true })
  }
  const key = (k, mods) => keydown(document.body, k, mods)

  await until('the list', () => $('.list-row'), 10000)
  await sleep(800)
  await say('Menus grow from where they were opened')
  await rightClick($('.list-row'))
  opened('menu', $('.context-menu'))
  await sleep(700)
  fades('menu')
  await press('Esc', () => keyHere('Escape'))
  await sleep(900)

  await say('Address suggestions grow from their field')
  await compose()
  await typeIn(field('To'), 'an', 120)
  opened('suggestions', await until('suggestions', () => $('.suggestions')))
  await sleep(700)
  fades('suggestions')
  await press('↵', () => keyHere('Enter'))
  await sleep(900)
  await act(async () => (keyHere('Escape'), await sleep(600)))()

  await say('So do the date and time pickers')
  await press('G C', () => (key('g'), key('c')))
  await sleep(900)
  await press('C', () => key('c'))
  const line = await until('the new event line', () => $('input[aria-label="New event"]'))
  await typeIn(line, 'Design review tomorrow 10:00', 45)
  await press('Tab', () => keydown(line, 'Tab'))
  const date = await until('the date field', () => $('.event-editor .date-picker-value'))
  await click(date)
  opened('date picker', await until('the month', () => $('.date-picker-month')))
  await sleep(900)
  fades('date picker')
  await press('Esc', () => keyHere('Escape'))
  await sleep(700)
  await click($('.event-editor .time-picker-value'))
  opened('time picker', await until('the times', () => $('.time-picker-list')))
  await sleep(900)
  fades('time picker')
  await press('Esc', () => keyHere('Escape'))
  await sleep(1000)
  seen.push(`left behind: ${document.querySelectorAll('.fading-out').length}`)
  return seen
}
