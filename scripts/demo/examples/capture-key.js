async ({ sleep, until, $, say, press, keydown, keyHere, setValue, typeIn, click, button, row, shot }) => {
  const seen = []
  const onMac = /Mac/.test(navigator.platform)
  const NAME = 'New event, from any app'
  const held = { ctrlKey: true, altKey: true }
  const written = (letter) => (onMac ? `⌃⌥${letter}` : `Ctrl+Alt+${letter}`)
  const keys = () => [...document.querySelectorAll('.key-row')].find((r) => r.firstElementChild.textContent === NAME)?.querySelector('button.key')
  const line = () => $('input[aria-label="New event"]')

  await until('the mail', () => row(/Climbing on Friday/))
  await say('A key that opens the line for a new event from any app', 1800)
  await press('?', () => keydown(document.body, '?', { shiftKey: true }))
  await click(await until('Change shortcuts', () => button(/Change shortcuts/)))
  const find = await until('the search', () => $('.key-tools input'))
  find.focus()
  setValue(find, 'from any app')
  await until('the shortcut', keys)
  seen.push(`in Settings: ${keys().textContent}`)
  await say('It is in Settings → Shortcuts, like every other', 1800)
  await shot('capture-key-settings')

  await say('It needs a modifier, so a plain key is refused')
  await click(keys())
  await press('Y', () => keyHere('y', { code: 'KeyY' }))
  await until('the refusal', () => /to work from any app/.test($('.key-said').textContent))
  seen.push(`after Y: ${$('.key-said').textContent}; still ${keys().textContent}`)
  await sleep(2000)
  await shot('capture-key-refused')

  await say('Another key is recorded in its place')
  await click(keys())
  await press(written('N'), () => keyHere('n', { ...held, code: 'KeyN' }))
  await until('the new key', () => keys().textContent === written('N'))
  seen.push(`recorded: ${keys().textContent}`)
  await sleep(1600)
  await press('Esc', () => keydown(document.body, 'Escape'))

  await say('While a conversation is read…')
  await click(await until('the conversation', () => row(/Climbing on Friday/)))
  await until('the open conversation', () => $('.reader'))
  await sleep(1200)
  await say('…the key opens an empty line, ready to type')
  await press(written('N'), () => keydown(document.body, 'n', { ...held, code: 'KeyN' }))
  await until('the line', line)
  seen.push(`the line: ${JSON.stringify(line().value)}, ${document.activeElement === line() ? 'focused' : 'not focused'}, over ${$('.reader') ? 'the conversation' : 'no conversation'}`)
  await typeIn(line(), 'Climbing with Jonas friday 18:00 for 2h', 40)
  await sleep(1200)
  seen.push(`read as: ${$('.quick-event .quick-line-read')?.textContent}`)
  await shot('capture-key-line')
  await say('', 1200)
  return seen
}
