async ({ sleep, until, $, say, click, row }) => {
  const seen = []
  const text = (selector) => $(selector)?.textContent.replace(/\s+/g, ' ').trim()
  const answer = (re) => document.querySelectorAll('.invite .segmented button')[re.source === 'Yes' ? 0 : re.source === 'Maybe' ? 1 : 2]
  await until('the Team Weekly mail', () => row(/Team Weekly/)).catch(() => null)
  await click(row(/Team Weekly/))
  await until('the card', () => $('.invite')).catch(() => null)
  await sleep(800)
  seen.push(`card: ${text('.invite')}`)
  seen.push(`title: ${answer(/Yes/).title}`)
  await say('⌥-click Yes: answered, and Lena isn’t told', 1200)
  await click(answer(/Yes/), { altKey: true, label: '⌥' })
  await until('Yes pressed', () => answer(/Yes/).getAttribute('aria-pressed') === 'true').catch(() => null)
  await sleep(1600)
  seen.push(`quietly: ${text('.invite')}`)
  await say('No tells her, once; No again sends nothing', 1400)
  await click(answer(/No/))
  await until('No pressed', () => answer(/No/).getAttribute('aria-pressed') === 'true').catch(() => null)
  await click(answer(/No/))
  await sleep(2400)
  seen.push(`told: ${text('.invite')}`)
  await say('')
  return seen
}
