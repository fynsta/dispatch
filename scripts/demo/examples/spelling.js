// Settings → Writing turns the composer's spelling off and on. The underlines and macOS's suggestions on a right-click
// can't be filmed: in a window that never shows, macOS's spellchecker doesn't run. What the driver returns says
// whether the subject and the body are checked each time.
async ({ sleep, $, say, press, keydown, keyHere, typeIn, click, field, top }) => {
  const seen = []
  const checking = () => `subject ${field('Subject').spellcheck}, body ${top().spellcheck}`
  const spellingSwitch = () => [...document.querySelectorAll('.switch')].find((s) => /spelling/i.test(s.textContent))?.querySelector('input')

  /** Settings → Writing, its spelling switch clicked, and Settings closed. */
  async function turnSpelling(caption) {
    await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
    await sleep(700)
    await click($('#settings-writing'))
    await sleep(900)
    await say(caption)
    await click(spellingSwitch())
    await sleep(1400)
    seen.push(`switch now ${spellingSwitch().checked ? 'on' : 'off'}`)
    await press('Esc', () => keydown(document.body, 'Escape'))
    await sleep(600)
  }

  /** A new message, its checking noted, then closed. */
  async function write(text) {
    await press('C', () => keydown(document.body, 'c'))
    await sleep(500)
    await typeIn(field('Subject'), text)
    seen.push(`composer: ${checking()}`)
    await sleep(1600)
    await press('Esc', () => keyHere('Escape'))
    await sleep(1000)
  }

  await say('Spelling is a setting, in Settings → Writing', 2200)
  await press('⌘,', () => keydown(document.body, ',', { metaKey: true }))
  await sleep(700)
  await click($('#settings-writing'))
  seen.push(`at first: ${spellingSwitch().checked ? 'on' : 'off'}`)
  await say('On at first: the composer checks the subject and the message', 2800)
  await press('Esc', () => keydown(document.body, 'Escape'))
  await sleep(600)

  await turnSpelling('Turned off…')
  await say('…the composer no longer checks spelling')
  await write('Plans for teh weekend')
  await turnSpelling('And back on')
  await write('Plans for the weekend')
  await say('')
  return seen
}
