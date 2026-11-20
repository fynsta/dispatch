// Repeating events and the month: M shows the month, a line with "every" makes an event repeat, the editor sets how
// often and how many times, a change from one occurrence on (F) splits the series there, deleting from one on ends it,
// and dragging an event to another day of the month moves it.
async ({ sleep, until, $, say, press, keydown, click, typeIn, pointAt, act }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const keyIn = (el, k, modifiers) => keydown(el, k, modifiers)
  const texts = (selector, root = document) => [...root.querySelectorAll(selector)].map((n) => n.textContent.trim())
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
    await until('the question', () => $('[role="alertdialog"]'), 10000).catch(() => null)
    seen.push(`asked: ${$('[role="alertdialog"] h2')?.textContent} – ${texts('[role="alertdialog"] .confirm-actions button').join(' | ')}`)
    await sleep(1600)
    await press(label, () => keyIn($('[role="alertdialog"]'), letter))
  }

  await say('Repeating events, and the month', 1600)
  await press('G C', () => (key('g'), key('c')))
  await until('the week', () => $('.week .event'), 10000).catch(() => null)
  await press('M', () => key('m'))
  await until('the month', () => $('.month .month-event'), 10000).catch(() => null)
  seen.push(`month: ${$('.calendar-head h1')?.textContent}, ${document.querySelectorAll('.month-day').length} days, today ${$('.month-day.today .month-date')?.textContent}`)
  await say('M shows the month', 2400)

  await say('“every” in the line makes an event repeat')
  await press('C', () => key('c'))
  await until('the new event line', () => $('input[aria-label="New event"]'), 10000).catch(() => null)
  const line = $('input[aria-label="New event"]')
  await typeIn(line, 'Yoga with Lena every tue 7am', 50)
  await sleep(500)
  seen.push(`read as: ${$('.quick-event .quick-line-read')?.textContent}`)
  await sleep(1800)
  await press('↵', () => keyIn(line, 'Enter'))
  await until('the yoga', () => chips(/Yoga/).length, 10000).catch(() => null)
  await press('→', () => key('ArrowRight'))
  await until('the yoga repeats', () => chips(/Yoga/).length >= 4, 10000).catch(() => null)
  seen.push(`${$('.calendar-head h1')?.textContent}: ${said(/Yoga/).join('; ')}`)
  await say('…on every Tuesday from now on', 2600)

  await say('From one on: F changes this one and those after it')
  const third = chips(/Yoga/)[2]
  await click(third.chip)
  await until('the repeats', () => $('.event-detail-repeats'), 10000).catch(() => null)
  seen.push(`opened: ${$('.event-detail h2')?.textContent}, ${$('.event-detail-repeats')?.textContent}`)
  await sleep(1200)
  await press('E', () => key('e'))
  await until('the editor', () => $('form[aria-label="Edit event"]'), 10000).catch(() => null)
  await sleep(600)
  await doing(async () => {
    const start = $('.event-editor input[aria-label="Start time"]')
    start.focus()
    set(start, '8:00 AM')
    keyIn(start, 'Enter')
  })
  await sleep(1000)
  await click([...document.querySelectorAll('.event-editor button')].find((b) => /Save/.test(b.textContent)))
  await answer('f', 'F')
  await until('the new time', () => chips(/8:00/).length >= 2, 10000).catch(() => null)
  await sleep(800)
  seen.push(`after F: ${said(/Yoga/).join('; ')}`)
  await say('…the earlier ones stay at seven', 2800)

  await say('The editor sets how often, and how many times')
  await press('C', () => key('c'))
  await until('the new event line', () => $('input[aria-label="New event"]'), 10000).catch(() => null)
  const second = $('input[aria-label="New event"]')
  await typeIn(second, 'Book club fri 7pm', 50)
  await sleep(400)
  await press('Tab', () => keyIn(second, 'Tab'))
  await until('the new event form', () => $('form[aria-label="New event"]'), 10000).catch(() => null)
  await sleep(800)
  const repeat = () => $('.event-repeat-line > button')
  await click(repeat())
  const picker = await until('the repeat picker', () => $('input[aria-label="How it repeats"]'), 10000)
  await sleep(800)
  seen.push(`repeat choices: ${texts('.palette .palette-list > *').join('; ')}`)
  await typeIn(picker, 'every 2 weeks', 60)
  await sleep(700)
  await press('↵', () => keyIn(picker, 'Enter'))
  await until('the repeat picked', () => !$('input[aria-label="How it repeats"]') && $('.event-editor select[aria-label="Ends"]'), 10000)
  await sleep(600)
  await doing(async () => set($('.event-editor select[aria-label="Ends"]'), 'after'))
  await sleep(500)
  await doing(async () => set($('.event-editor input[aria-label="Times"]'), '3'))
  await sleep(1200)
  seen.push(`editor: ${$('.event-title-input')?.value}, ${repeat().textContent}, ${$('.event-editor select[aria-label="Ends"]').selectedOptions[0]?.textContent} ${$('.event-editor input[aria-label="Times"]').value} times`)
  await pointAt(null)
  await click([...document.querySelectorAll('.event-editor button')].find((b) => /Make event/.test(b.textContent)))
  await until('the book club', () => chips(/Book club/).length >= 2, 10000).catch(() => null)
  await sleep(600)
  seen.push(`book club: ${texts('.month-day .month-event').filter((t) => /Book club/.test(t)).length} in view; ${said(/Book club/).join('; ')}`)
  await say('…every two weeks, three times', 2400)

  await say('# from one on ends it there')
  const last = chips(/Book club/).at(-1)
  await click(last.chip)
  await until('the book club’s details', () => /Book club/.test($('.event-detail h2')?.textContent ?? ''), 10000).catch(() => null)
  await sleep(800)
  await press('#', () => key('#'))
  await answer('f', 'F')
  await until('the book club ended', () => chips(/Book club/).length < 2, 10000).catch(() => null)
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
  await until('the haircut moved', () => chips(/Haircut/)[0]?.day === to.querySelector('.month-date').textContent, 10000).catch(() => null)
  seen.push(`haircut moved from ${haircut.day} to ${chips(/Haircut/)[0]?.day}`)
  await sleep(1600)
  await say('')
  return seen
}
