// Stills of the calendar mid-drag: empty time being made an event, an event copied with ⌥, and the menu a right-click opens.
//
//   SHOTS=<folder> scripts/demo/run.sh scripts/demo/examples/calendar-dragging-stills.js
async ({ sleep, $, keydown, shot }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const waitFor = async (test, timeout = 10000) => {
    for (const until = Date.now() + timeout; Date.now() < until; await sleep(100)) if (test()) return true
    return false
  }
  const eventNamed = (re) => [...document.querySelectorAll('.week .event:not(.ghost)')].find((e) => re.test(e.querySelector('.event-title')?.textContent ?? ''))
  const columns = () => [...document.querySelectorAll('.week .day-column')]
  // Presses at a point of `el`, moves by (dx, dy) and holds there, without letting go.
  const hold = async (el, x, y, dx, dy, modifiers = {}) => {
    const fire = (type, at) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: at[0], clientY: at[1], ...modifiers }))
    fire('pointerdown', [x, y])
    for (let step = 1; step <= 10; step++) fire('pointermove', [x + (dx * step) / 10, y + (dy * step) / 10]), await sleep(20)
    return () => fire('pointerup', [x + dx, y + dy])
  }

  key('g'), key('c')
  await waitFor(() => eventNamed(/Design review/))
  $('.week-grid').scrollTop = 9 * 64
  await sleep(500)

  const wednesday = columns()[3].getBoundingClientRect()
  const letGo = await hold(columns()[3], wednesday.left + 40, wednesday.top + 12 * 64, 0, 96)
  await sleep(300)
  seen.push(`making: ${$('.making-event')?.textContent}`)
  await shot('drag-make')
  key('Escape')
  await sleep(300)
  seen.push(`after Esc: ${$('.making-event') ? 'still making' : 'called off'}`)
  letGo()
  await sleep(300)

  const review = eventNamed(/Design review/)
  const r = review.getBoundingClientRect()
  const friday = columns()[5].getBoundingClientRect()
  const copyGo = await hold(review, r.left + 20, r.top + 10, friday.left - r.left + 8, 64, { altKey: true })
  await sleep(300)
  seen.push(`copying: ${$('.event.ghost.copying')?.textContent}`)
  await shot('drag-copy')
  key('Escape')
  await sleep(300)
  copyGo()
  await sleep(300)

  const planning = eventNamed(/Q4 planning/)
  const p = planning.getBoundingClientRect()
  planning.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: p.left + 30, clientY: p.top + 20 }))
  await waitFor(() => $('.context-menu'))
  await sleep(300)
  seen.push(`menu: ${[...document.querySelectorAll('.context-menu button')].map((b) => b.textContent).join(', ')}`)
  await shot('event-menu')
  return seen
}
