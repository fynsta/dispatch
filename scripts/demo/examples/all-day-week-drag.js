// An all-day event in the week's all-day row, dragged from Wednesday to Friday, as in the month.
async ({ sleep, $, say, press, keydown, pointAt, act }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const waitFor = async (test, timeout = 10000) => {
    for (const until = Date.now() + timeout; Date.now() < until; await sleep(100)) if (test()) return true
    return false
  }
  const days = () => [...document.querySelectorAll('.week-head .week-day')]
  const offsiteOn = () => days().findIndex((d) => /Offsite/.test(d.querySelector('.all-day')?.textContent ?? ''))

  await press('G C', () => (key('g'), key('c')))
  await waitFor(() => offsiteOn() >= 0)
  const from = days()[offsiteOn()]
  const to = days()[offsiteOn() + 2]
  const chip = [...from.querySelectorAll('.all-day-event')].find((e) => /Offsite/.test(e.textContent))
  seen.push(`offsite on ${from.querySelector('.weekday').textContent}, draggable: ${chip.draggable}`)
  await say('Drag an all-day event to another day of the week')
  await pointAt(chip)
  await act(async () => {
    const transfer = new DataTransfer()
    chip.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: transfer }))
    await sleep(300)
    for (const day of [days()[offsiteOn() + 1], to]) {
      day.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer }))
      await pointAt(day.querySelector('.all-day'))
      await sleep(500)
    }
    seen.push(`highlighted: ${days().filter((d) => d.classList.contains('over')).map((d) => d.querySelector('.weekday').textContent).join(', ')}`)
    to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }))
    chip.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: transfer }))
  })()
  await pointAt(null)
  await waitFor(() => days()[offsiteOn()] === to)
  seen.push(`offsite now on ${days()[offsiteOn()]?.querySelector('.weekday').textContent}`)
  await say('It moves there, all day still', 2400)
  await say('')
  return seen
}
