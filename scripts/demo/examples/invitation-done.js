async ({ sleep, until, $, say, click, row }) => {
  const seen = []
  const text = (selector) => $(selector)?.textContent.replace(/\s+/g, ' ').trim()
  await until('the invitation row', () => row(/AI-Workshop/)).catch(() => null)
  await say('Lena invited Mila to the AI-Workshop', 1800)
  await click(row(/AI-Workshop/))
  await until('the invitation card', () => $('.invite')).catch(() => null)
  await sleep(1200)
  seen.push(`card: ${text('.invite')}`)
  await say('Answering it is all this mail asks, so No marks it done too', 1600)
  await click([...document.querySelectorAll('.invite .segmented button')].find((b) => /^No$/.test(b.textContent.trim())))
  seen.push(`left the inbox: ${Boolean(await until('the row gone', () => !row(/AI-Workshop/)).catch(() => null))}`)
  await say('Lena has her answer, and the inbox moves on', 3600)
  seen.push(`still in the inbox: ${row(/Spring Cohort/) ? 'Spring Cohort applications' : 'nothing'}`)
  await say('')
  return seen
}
