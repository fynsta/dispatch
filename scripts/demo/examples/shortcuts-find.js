// The shortcut sheet: ? opens it with the field to find one focused, each line starting with what it does, other keys
// as key caps and where it works in grey; typing words or a key narrows it, Esc clears and then closes.
async ({ sleep, $, say, press, keydown, typeIn, setValue }) => {
  const seen = []
  const field = () => $('.shortcuts .sheet-search input')
  const lines = () => [...document.querySelectorAll('.shortcuts-line')].map((l) => l.querySelector('.shortcuts-what').textContent.trim())

  await press('?', () => keydown(document.body, '?'))
  await sleep(1200)
  seen.push(`open: ${lines().length} lines, field focused ${document.activeElement === field()}`)
  await say('Each line says what it does; other keys show as caps, where it works in grey', 3200)

  await typeIn(field(), 'attach')
  await sleep(600)
  seen.push(`attach: ${lines().join(' | ')}`)
  await say('Typing narrows it to the lines that match', 2600)

  setValue(field(), '')
  await typeIn(field(), 'calendar new')
  await sleep(600)
  seen.push(`calendar new: ${lines().join(' | ')}`)
  await say('Words from the group count too', 2400)

  setValue(field(), '')
  await typeIn(field(), '⇧M')
  await sleep(600)
  seen.push(`⇧M: ${lines().join(' | ')}`)
  await say('So does a key, to see what it does', 2400)

  await press('Esc', () => keydown(field(), 'Escape'))
  await sleep(600)
  seen.push(`after Esc: field "${field()?.value}", ${lines().length} lines`)
  await say('Esc clears the field, and once more closes the sheet', 2400)
  await press('Esc', () => keydown(field(), 'Escape'))
  await sleep(800)
  seen.push(`after second Esc: sheet ${$('.shortcuts') ? 'open' : 'closed'}`)
  return seen
}
