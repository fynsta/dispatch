// Quick entry looks ahead: a time already past today is tomorrow's, a date already past next year's, and "at 5" the
// afternoon's, in an event's line (B) and a task's (⇧T).
async ({ sleep, $, say, press, keydown, typeIn }) => {
  const seen = []
  const body = document.body
  const waitFor = async (test, timeout = 10000) => {
    for (const until = Date.now() + timeout; Date.now() < until; await sleep(100)) if (test()) return true
    return false
  }
  const show = async (input, read, text, caption) => {
    input.select()
    await typeIn(input, text, 40)
    await sleep(400)
    seen.push(`${text} → ${$(read)?.textContent}`)
    await say(caption, 2400)
  }

  await say('B makes an event from one line', 1600)
  await press('B', () => keydown(body, 'b'))
  await waitFor(() => $('input[aria-label="New event"]'))
  const event = $('input[aria-label="New event"]')
  await show(event, '.quick-event .quick-line-read', 'Call Ben at 9', 'Nine has passed today, so it is tomorrow at nine')
  await show(event, '.quick-event .quick-line-read', 'Call Ben tomorrow at 5', '“At 5” is five in the afternoon')
  await show(event, '.quick-event .quick-line-read', 'Dentist Jan 10', 'A date already past is next year’s')
  await show(event, '.quick-event .quick-line-read', 'Meeting May 5 at 10am', '…with or without a time')
  await press('Esc', () => keydown(event, 'Escape'))
  await sleep(600)

  await say('⇧T reads a task’s line the same way', 1600)
  await press('⇧T', () => keydown(body, 'T', { shiftKey: true }))
  await waitFor(() => $('input[aria-label="New task"]'))
  const task = $('input[aria-label="New task"]')
  await show(task, '.quick-task .quick-line-read', 'Taxes 31.3.', 'The end of March is next year’s')
  await show(task, '.quick-task .quick-line-read', 'Call the garage at 4', 'At four in the afternoon')
  await press('Esc', () => keydown(task, 'Escape'))
  await sleep(600)
  return seen
}
