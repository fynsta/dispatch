async ({ sleep, until, $, say, press, keyHere, typeIn, field, top, body, act, compose, menu, pickFiles }) => {
  const seen = []
  const markdown = () => body().value.split('\n\n-- \n')[0]
  const note = (what) => seen.push(`${what}: ${JSON.stringify(markdown())}, focus in the text: ${document.activeElement === body()}`)
  const select = act((words) => {
    const at = body().value.indexOf(words)
    body().setSelectionRange(at, at + words.length)
  })
  const color = () => keyHere('ç', { code: 'KeyC', keyCode: 67, metaKey: true, altKey: true })
  const align = () => keyHere('å', { code: 'KeyA', keyCode: 65, metaKey: true, altKey: true })
  const heading = () => keyHere('¡', { code: 'Digit1', keyCode: 49, metaKey: true, altKey: true })
  const table = () => keyHere('t', { code: 'KeyT', keyCode: 84, metaKey: true, shiftKey: true })
  const attach = () => keyHere('a', { code: 'KeyA', keyCode: 65, metaKey: true, shiftKey: true })
  const opened = async (what) => {
    await until('the menu', () => $('.context-menu'))
    const { left, top, bottom } = $('.context-menu').getBoundingClientRect()
    seen.push(`${what} menu: ${menu().join(', ')}; at ${Math.round(left)},${Math.round(top)}–${Math.round(bottom)} of ${innerHeight}`)
    await sleep(900)
  }
  const down = async (times) => {
    for (let i = 0; i < times; i++) {
      await press('↓', () => keyHere('ArrowDown'))
      await sleep(150)
    }
  }
  const choose = async () => {
    await press('↵', () => document.activeElement.click())
    await sleep(700)
  }

  await compose()
  await typeIn(field('To'), 'anna@northwind.test')
  keyHere('Enter')
  await typeIn(field('Subject'), 'Summer party')
  await typeIn(top(), 'Summer party\n\nHi Anna,\n\nplease answer by Friday.\n', 30)

  await say('⌥⌘1 makes a heading')
  await select('Summer party')
  await press('⌥⌘1', heading)
  await sleep(700)
  note('heading')

  await say('⌥⌘A opens the alignments')
  await press('⌥⌘A', align)
  await opened('alignment')
  await down(1)
  await choose()
  note('centered')

  await say('⌥⌘C opens the colors')
  await select('by Friday')
  await press('⌥⌘C', color)
  await opened('color')
  await choose()
  note('colored')

  await say('Esc goes back to the text')
  await press('⌥⌘C', color)
  await opened('color')
  await press('Esc', () => keyHere('Escape'))
  await sleep(600)
  note('after Esc')

  await say('⇧⌘T adds a table')
  await act(() => {
    const at = markdown().length
    body().setSelectionRange(at, at)
  })()
  await press('⇧⌘T', table)
  await sleep(900)
  note('table')

  await say('In a table, it opens the table’s menu')
  await press('⇧⌘T', table)
  await opened('table')
  await down(1)
  await choose()
  note('row added')

  await say('⇧⌘A attaches files')
  pickFiles('invitation.pdf')
  await press('⇧⌘A', attach)
  await until('the file', () => $('.composer .file-card-name'))
  seen.push(`attached: ${[...document.querySelectorAll('.composer .file-card-name')].map((f) => f.textContent.trim())}`)
  await sleep(1500)
  await say('')
  return seen
}
