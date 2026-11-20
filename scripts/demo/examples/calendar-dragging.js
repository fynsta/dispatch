// Making events by dragging over empty time, the time showing as it goes; an event copied with ⌥ held; what a right-click
// on an event offers; and ⌘D, which duplicates one into the editor.
async ({ sleep, until, $, say, press, keydown, click, drag, typeIn }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const keyIn = (el, k, modifiers) => keydown(el, k, modifiers)
  const texts = (selector) => [...document.querySelectorAll(selector)].map((n) => n.textContent.trim())
  const eventNamed = (re) => [...document.querySelectorAll('.week .event:not(.ghost)')].find((e) => re.test(e.querySelector('.event-title')?.textContent ?? ''))
  const when = (re) => eventNamed(re)?.querySelector('.event-when')?.textContent
  const columns = () => [...document.querySelectorAll('.week .day-column')]

  await press('G C', () => (key('g'), key('c')))
  await until('the event', () => eventNamed(/Design review/), 10000).catch(() => null)
  // The grid scrolled so that noon, where the drags start, is in view.
  $('.week-grid').scrollTop = 9 * 64
  await sleep(400)

  await say('Drag over empty time to make an event then')
  // Wednesday's column, from noon an hour and a half down; its time shows as it goes.
  const wednesday = columns()[3]
  await drag(wednesday, 0, 96)
  await until('the new event form', () => $('form[aria-label="New event"]'), 10000).catch(() => null)
  seen.push(`editor from the drag: ${$('input[aria-label="Start time"]')?.value} – ${$('input[aria-label="End time"]')?.value}`)
  await typeIn($('.event-title-input'), 'Budget review', 50)
  await sleep(500)
  await say('…and the editor opens with that time', 1800)
  await click([...document.querySelectorAll('.event-editor button')].find((b) => /Make event/.test(b.textContent)))
  await until('the new event', () => eventNamed(/Budget review/), 10000).catch(() => null)
  seen.push(`made: Budget review, ${when(/Budget review/)}`)

  await say('Drag with ⌥ held to copy an event')
  await drag(eventNamed(/Design review/), columns()[5].getBoundingClientRect().left - eventNamed(/Design review/).getBoundingClientRect().left + 8, 64, { altKey: true, label: '⌥' })
  await until('the copy', () => [...document.querySelectorAll('.week .event:not(.ghost)')].filter((e) => /Design review/.test(e.textContent)).length === 2, 10000).catch(() => null)
  seen.push(`design reviews: ${[...document.querySelectorAll('.week .event:not(.ghost)')].filter((e) => /Design review/.test(e.textContent)).map((e) => e.querySelector('.event-when')?.textContent).join(', ')}`)
  await say('The copy is made; the event stays where it was', 2400)

  await say('A right-click on an event says what to do with it')
  const planning = eventNamed(/Q4 planning/)
  const r = planning.getBoundingClientRect()
  planning.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 30, clientY: r.top + 20 }))
  await until('the menu', () => $('.context-menu'), 10000).catch(() => null)
  seen.push(`menu: ${texts('.context-menu button').join(', ')}`)
  await sleep(2600)
  await press('Esc', () => keyIn($('.context-menu'), 'Escape'))
  await sleep(500)

  await say('⌘D duplicates an event into the editor')
  await click(eventNamed(/Dentist/))
  await sleep(400)
  await press('⌘D', () => key('d', { metaKey: true }))
  await until('the new event form', () => $('form[aria-label="New event"]'), 10000).catch(() => null)
  seen.push(`duplicate: ${$('.event-title-input')?.value}, ${$('input[aria-label="Start date"]')?.value} ${$('input[aria-label="Start time"]')?.value}`)
  await sleep(2200)
  await press('Esc', () => keyIn($('form[aria-label="New event"]'), 'Escape'))
  await say('')
  return seen
}
