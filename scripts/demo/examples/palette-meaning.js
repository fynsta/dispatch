// ⌘K finds a command by what it does, not only its name: "export" finds Save as .eml, "vacation" Auto-reply, a typo
// still finds Snooze, and what was run after typing something comes first the next time.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, row, setValue }) => {
  const seen = []
  const input = () => $('.palette-input input')
  const items = () => [...document.querySelectorAll('.palette-item')].map((i) => [...i.querySelectorAll('span')].map((s) => s.textContent).join(' — '))
  const selected = () => $('.palette-item[data-selected] span')?.textContent
  const open = () => press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
  const close = () => press('Esc', () => keyHere('Escape'))
  async function look(text, hold = 2200) {
    setValue(input(), '', 0)
    await typeIn(input(), text, 80)
    await sleep(300)
    seen.push(`${text}: ${items().join(' | ')}`)
    await sleep(hold)
  }

  await say('The palette finds commands by what they do', 1800)
  await click(row(/Q3 numbers/))
  await sleep(1000)
  await open()
  await say('“export” finds every way to save mail out')
  await look('export')
  await say('“vacation” finds Auto-reply')
  await look('vacation')
  await say('A letter off still finds it')
  await look('snoze')
  await say('German works too: “löschen” is delete')
  await look('löschen')

  await say('It learns: run Save as .eml after “export”…')
  await look('export', 600)
  while (selected() !== 'Save as .eml') await press('↓', () => keyHere('ArrowDown'))
  await press('↵', () => keyHere('Enter'))
  await sleep(1500)
  await say('…and next time “exp” puts it first')
  await open()
  await look('exp', 2400)
  seen.push(`selected after “exp”: ${selected()}`)
  await close()
  await say('')
  return seen
}
