async ({ sleep, until, $, say, press, keydown, keyHere, typeIn, row, paletteItems }) => {
  const seen = []
  const input = () => $('.palette-input input')
  const toast = () => $('[role=status]')?.textContent?.trim() ?? ''
  const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent).join(', ')
  async function run(text) {
    await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
    await sleep(400)
    await typeIn(input(), text, 90)
    await sleep(900)
    seen.push(`"${text}": ${paletteItems().slice(0, 4).join(' | ')}`)
    await press('↵', () => keyHere('Enter'))
    await sleep(1200)
    seen.push(`then: ${toast()}; list: ${subjects()}`)
  }

  await until('Q3 numbers', () => row(/Q3 numbers/), 10000).catch(() => null)
  await say('Triage from ⌘K', 1600)
  await press('J', () => keydown(document.body, 'j'))
  await sleep(600)
  await say('“flag” finds Star, with its key')
  await run('flag')
  await say('“mark read” marks it read')
  await run('mark read')
  await say('“archive” finds Done')
  await run('archive')
  await say('“delete” deletes it')
  await run('delete')
  await sleep(800)
  await say('')
  return seen
}
