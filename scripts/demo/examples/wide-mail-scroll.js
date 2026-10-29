// Mail never scrolls up and down in its own frame: each gesture begun on it scrolls the reader, also over a newsletter
// wider than the reader, whose sideways scrollbar once left the frame a few pixels to scroll itself.
async ({ sleep, $, say, click, row, wheel }) => {
  const seen = []
  await click(row(/This week in figures/))
  await sleep(1500)
  const frame = $('iframe.mail')
  const mail = frame.contentDocument.documentElement
  let reader = frame.parentElement
  while (!/auto|scroll/.test(getComputedStyle(reader).overflowY)) reader = reader.parentElement
  const where = () => `reader at ${Math.round(reader.scrollTop)}, mail at ${mail.scrollTop} down`
  seen.push(`opened: ${where()}`)

  await say('Scrolling over a newsletter wider than the reader')
  for (const dy of [300, 300, 300, -250, 300]) {
    await wheel(frame, dy)
    seen.push(`wheel ${dy} down: ${where()}`)
  }
  await say('')
  return seen
}
