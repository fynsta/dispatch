// Dragging a repeating event in the month asks which occurrences it moves: T this one, F this one and those after it, A
// all of them, the choices one under another inside the dialog. This one alone moves.
async ({ sleep, until, $, say, press, keydown, pointAt, act, shot }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const days = () => [...document.querySelectorAll('.month-day:not(.other)')]
  const standupsOn = (cell) => [...cell.querySelectorAll('.month-event')].filter((e) => /Standup/.test(e.textContent)).length

  await press('G C', () => (key('g'), key('c')))
  await until('the week', () => $('.week .event'), 10000).catch(() => null)
  await press('⌘4', () => key('4', { metaKey: true }))
  await until('the month', () => $('.month .month-event'), 10000).catch(() => null)
  // Today's standup, dragged to the weekend after it, which has none.
  const today = $('.month-day.today')
  const from = days().find((d) => d === today && standupsOn(d)) ?? days().find((d) => standupsOn(d))
  const to = days().slice(days().indexOf(from)).find((d) => !standupsOn(d))
  const chip = [...from.querySelectorAll('.month-event')].find((e) => /Standup/.test(e.textContent))
  seen.push(`dragging the standup of the ${from.querySelector('.month-date').textContent} to the ${to.querySelector('.month-date').textContent}`)
  await say('Dragging a repeating event to another day')
  await pointAt(chip)
  await act(async () => {
    const transfer = new DataTransfer()
    chip.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: transfer }))
    await sleep(400)
    to.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer }))
    await sleep(500)
    to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }))
    chip.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: transfer }))
  })()
  await pointAt(null)
  await until('the question', () => $('[role="alertdialog"]'), 10000).catch(() => null)
  const sheet = $('[role="alertdialog"]').getBoundingClientRect()
  const buttons = [...document.querySelectorAll('[role="alertdialog"] .confirm-actions button')]
  seen.push(`asked: ${$('[role="alertdialog"] h2').textContent}`)
  seen.push(`buttons: ${buttons.map((b) => b.textContent).join(' | ')}; all inside the sheet: ${buttons.every((b) => { const r = b.getBoundingClientRect(); return r.left >= sheet.left && r.right <= sheet.right })}; rows: ${new Set(buttons.map((b) => Math.round(b.getBoundingClientRect().top))).size}`)
  await shot('which')
  await say('…asks which: this one, this and following, or all', 3200)
  await press('T', () => keydown($('[role="alertdialog"]'), 't'))
  await until('the standup moved', () => standupsOn(to), 10000).catch(() => null)
  seen.push(`standups now on the ${to.querySelector('.month-date').textContent}: ${standupsOn(to)}, on the ${from.querySelector('.month-date').textContent}: ${standupsOn(from)}`)
  await say('T moves this one alone', 2400)
  await say('')
  return seen
}
