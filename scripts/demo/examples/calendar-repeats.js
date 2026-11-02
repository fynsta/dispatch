// Repeating events and the month: ⌘4 shows the month, a line with "every" makes an event repeat, the editor sets how
// often and how many times, a change from one occurrence on (F) splits the series there, deleting from one on ends it,
// and dragging an event to another day of the month moves it.
async ({ sleep, $, say, press, keydown, click, typeIn, pointAt, act }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const keyIn = (el, k, modifiers) => keydown(el, k, modifiers)
  const texts = (selector, root = document) => [...root.querySelectorAll(selector)].map((n) => n.textContent.trim())
  const waitFor = async (test, timeout = 10000) => {
    for (const until = Date.now() + timeout; Date.now() < until; await sleep(100)) if (test()) return true
    return false
  }
  // The month's own days, and the events named on them, as "Nov 3: 7:00 AM Yoga".
  const days = () => [...document.querySelectorAll('.month-day:not(.other)')]
  const chips = (re) => days().flatMap((d) => [...d.querySelectorAll('.month-event')].filter((e) => re.test(e.textContent)).map((e) => ({ day: d.querySelector('.month-date').textContent, chip: e })))
  const said = (re) => chips(re).map(({ day, chip }) => `${day}: ${chip.textContent}`)
  const set = (el, value) => {
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
  // A step of the driver's own, filmed in full.
  const doing = (fn) => act(fn)()
  const answer = async (letter, label) => {
    await waitFor(() => $('[role="alertdialog"]'))
    seen.push(`asked: ${$('[role="alertdialog"] h2')?.textContent} – ${texts('[role="alertdialog"] .confirm-actions button').join(' | ')}`)
    await sleep(1600)
    await press(label, () => keyIn($('[role="alertdialog"]'), letter))
  }

  await say('Repeating events, and the month', 1600)
  await press('G C', () => (key('g'), key('c')))
  await waitFor(() => $('.week .event'))
  await press('⌘4', () => key('4', { metaKey: true }))
  await waitFor(() => $('.month .month-event'))
  seen.push(`month: ${$('.calendar-head h1')?.textContent}, ${document.querySelectorAll('.month-day').length} days, today ${$('.month-day.today .month-date')?.textContent}`)
  await say('⌘4 shows the month', 2400)

  await say('“every” in the line makes an event repeat')
  await press('B', () => key('b'))
  await waitFor(() => $('input[aria-label="New event"]'))
  const line = $('input[aria-label="New event"]')
  await typeIn(line, 'Yoga with Lena every tue 7am', 50)
  await sleep(500)
  seen.push(`read as: ${$('.quick-event .quick-line-read')?.textContent}`)
  await sleep(1800)
  await press('↵', () => keyIn(line, 'Enter'))
  await waitFor(() => chips(/Yoga/).length)
  await press('→', () => key('ArrowRight'))
  await waitFor(() => chips(/Yoga/).length >= 4)
  seen.push(`${$('.calendar-head h1')?.textContent}: ${said(/Yoga/).join('; ')}`)
  await say('…on every Tuesday from now on', 2600)

  await say('From one on: F changes this one and those after it')
  const third = chips(/Yoga/)[2]
  await click(third.chip)
  await waitFor(() => $('.event-detail-repeats'))
  seen.push(`opened: ${$('.event-detail h2')?.textContent}, ${$('.event-detail-repeats')?.textContent}`)
  await sleep(1200)
  await press('E', () => key('e'))
  await waitFor(() => $('form[aria-label="Edit event"]'))
  await sleep(600)
  await doing(async () => set($('.event-editor input[aria-label="Start time"]'), '08:00'))
  await sleep(1000)
  await click([...document.querySelectorAll('.event-editor button')].find((b) => /Save/.test(b.textContent)))
  await answer('f', 'F')
  await waitFor(() => chips(/8:00/).length >= 2)
  await sleep(800)
  seen.push(`after F: ${said(/Yoga/).join('; ')}`)
  await say('…the earlier ones stay at seven', 2800)

  await say('The editor sets how often, and how many times')
  await press('C', () => key('c'))
  await waitFor(() => $('input[aria-label="New event"]'))
  const second = $('input[aria-label="New event"]')
  await typeIn(second, 'Book club fri 7pm', 50)
  await sleep(400)
  await press('Tab', () => keyIn(second, 'Tab'))
  await waitFor(() => $('form[aria-label="New event"]'))
  await sleep(800)
  const repeat = $('.event-editor select[aria-label="Repeat"]')
  await pointAt(repeat)
  seen.push(`repeat choices: ${[...repeat.options].map((o) => o.textContent).join('; ')}`)
  await doing(async () => set(repeat, 'FREQ=WEEKLY;INTERVAL=2'))
  await sleep(900)
  await doing(async () => set($('.event-editor select[aria-label="Ends"]'), 'after'))
  await sleep(500)
  await doing(async () => set($('.event-editor input[aria-label="Times"]'), '3'))
  await sleep(1200)
  seen.push(`editor: ${$('.event-title-input')?.value}, ${repeat.selectedOptions[0]?.textContent}, ${$('.event-editor select[aria-label="Ends"]').selectedOptions[0]?.textContent} ${$('.event-editor input[aria-label="Times"]').value} times`)
  await pointAt(null)
  await click([...document.querySelectorAll('.event-editor button')].find((b) => /Make event/.test(b.textContent)))
  await waitFor(() => chips(/Book club/).length >= 2)
  await sleep(600)
  seen.push(`book club: ${texts('.month-day .month-event').filter((t) => /Book club/.test(t)).length} in view; ${said(/Book club/).join('; ')}`)
  await say('…every two weeks, three times', 2400)

  await say('# from one on ends it there')
  const last = chips(/Book club/).at(-1)
  await click(last.chip)
  await waitFor(() => /Book club/.test($('.event-detail h2')?.textContent ?? ''))
  await sleep(800)
  await press('#', () => key('#'))
  await answer('f', 'F')
  await waitFor(() => chips(/Book club/).length < 2)
  await sleep(600)
  seen.push(`after deleting from ${last.day} on: ${said(/Book club/).join('; ') || 'none this month'}`)
  await press('Esc', () => key('Escape'))
  await sleep(1400)

  await say('Dragging moves an event to another day')
  const haircut = chips(/Haircut/)[0]
  const from = haircut.chip.closest('.month-day')
  const to = days()[days().indexOf(from) + 2]
  await pointAt(haircut.chip)
  await doing(async () => {
    const transfer = new DataTransfer()
    haircut.chip.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: transfer }))
    for (const cell of [days()[days().indexOf(from) + 1], to]) {
      await sleep(350)
      cell.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer }))
    }
    await sleep(500)
    to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }))
    haircut.chip.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: transfer }))
  })
  await pointAt(null)
  await waitFor(() => chips(/Haircut/)[0]?.day === to.querySelector('.month-date').textContent)
  seen.push(`haircut moved from ${haircut.day} to ${chips(/Haircut/)[0]?.day}`)
  await sleep(1600)
  await say('')
  return seen
}
