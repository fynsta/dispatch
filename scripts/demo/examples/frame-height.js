async ({ sleep, $, say, click, row, wheel }) => {
  const seen = []
  await click(row(/12 new flats/))
  await sleep(1500)
  const frame = $('iframe.mail')
  const body = frame.contentDocument.body
  let reader = frame.parentElement
  while (!/auto|scroll/.test(getComputedStyle(reader).overflowY)) reader = reader.parentElement
  const where = () => `frame ${frame.offsetHeight}px for ${body.scrollHeight}px of mail, mail scrolled ${body.scrollTop}, reader at ${Math.round(reader.scrollTop)}`
  seen.push(`opened: ${where()}`)

  await say('A flat alert sized to its frame opens as tall as it is')
  for (const dy of [400, 400, 400]) {
    await wheel(frame, dy)
    seen.push(`wheel ${dy} down: ${where()}`)
  }
  await sleep(1000)
  await say('')
  return seen
}
