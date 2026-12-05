async ({ sleep, until, $, click, row, press, keydown, shot }) => {
  const seen = []
  const text = (selector) => $(selector)?.textContent.replace(/\s+/g, ' ').trim()
  const show = async (subject, name, { told = true } = {}) => {
    await click(await until(`the row ${subject}`, () => row(subject)))
    await until('the card', () => $('.invite'))
    if (told) await until('the other mail', () => $('.invite .told-by'), 30_000).catch(() => null)
    await sleep(800)
    seen.push(`${name}: ${text('.invite')}`)
    await shot(name)
    await press('Esc', () => keydown(document.body, 'Escape'))
  }

  await show(/Updated invitation: Townhall/, 'series-ended')
  await show(/Invitation: Townhall/, 'series-ended-later')
  await show(/Updated invitation: Design sync/, 'rule-changed')
  await show(/Budget review/, 'past-meeting', { told: false })
  return seen
}
