// Stills the moment drags are let go, to see that nothing goes missing in between: empty time made an event, as the editor
// opens and as it closes, and an event moved, before the calendar has loaded it there.
//
//   SHOTS=<folder> scripts/demo/run.sh scripts/demo/examples/calendar-release-stills.js
async ({ sleep, $, keydown, shot }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const waitFor = async (test, timeout = 10000) => {
    for (const until = Date.now() + timeout; Date.now() < until; await sleep(20)) if (test()) return true
    return false
  }
  const eventNamed = (re) => [...document.querySelectorAll('.week .event:not(.ghost):not(.making-event)')].find((e) => re.test(e.querySelector('.event-title')?.textContent ?? ''))
  const columns = () => [...document.querySelectorAll('.week .day-column')]
  const dragOn = async (el, x, y, dx, dy) => {
    const fire = (type, at) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: at[0], clientY: at[1] }))
    fire('pointerdown', [x, y])
    for (let step = 1; step <= 10; step++) fire('pointermove', [x + (dx * step) / 10, y + (dy * step) / 10]), await sleep(20)
    fire('pointerup', [x + dx, y + dy])
  }

  key('g'), key('c')
  await waitFor(() => eventNamed(/Design review/))
  $('.week-grid').scrollTop = 9 * 48
  await sleep(500)

  const wednesday = columns()[3].getBoundingClientRect()
  await dragOn(columns()[3], wednesday.left + 40, wednesday.top + 12 * 48, 0, 72)
  await sleep(30)
  seen.push(`let go: outline ${$('.making-event') ? 'drawn' : 'gone'}, editor ${$('form[aria-label="New event"]') ? 'open' : 'not yet'}`)
  await shot('release-make')
  await waitFor(() => $('.event-title-input'))
  seen.push(`editor open, outline ${$('.making-event') ? 'drawn' : 'gone'}`)
  const title = $('.event-title-input')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(title, 'Budget review')
  title.dispatchEvent(new Event('input', { bubbles: true }))
  await sleep(200)
  ;[...document.querySelectorAll('.event-editor button')].find((b) => /Make event/.test(b.textContent)).click()
  // Every frame until the event shows: the outline, or the event, never neither.
  let gaps = 0
  for (const until = Date.now() + 4000; Date.now() < until && !eventNamed(/Budget review/); await sleep(5)) if (!$('.making-event') && !$('form[aria-label="New event"]')) gaps++
  await sleep(30)
  seen.push(`made: ${eventNamed(/Budget review/) ? 'shown' : 'missing'}, frames with neither: ${gaps}, outline left: ${$('.making-event') ? 'yes' : 'no'}`)
  await shot('after-make')

  const review = eventNamed(/Design review/)
  const r = review.getBoundingClientRect()
  const before = review.querySelector('.event-when').textContent
  await dragOn(review, r.left + 20, r.top + 10, 0, 48)
  let back = 0
  for (const until = Date.now() + 4000; Date.now() < until && eventNamed(/Design review/)?.querySelector('.event-when').textContent === before; await sleep(5)) {
    if (!$('.event.ghost') && eventNamed(/Design review/)?.querySelector('.event-when').textContent === before) back++
  }
  seen.push(`moved: ${before} → ${eventNamed(/Design review/)?.querySelector('.event-when').textContent}, frames back at the old time: ${back}`)
  await shot('after-move')
  return seen
}
