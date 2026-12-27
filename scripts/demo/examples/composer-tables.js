async ({ sleep, $, say, press, keyHere, typeIn, click, field, top, body, paste, act, compose, menuItem, shot, sent, button }) => {
  const seen = []
  const EXCEL = `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><style><!--
.xl65 {font-weight:700;}
--></style></head><body><table border=0 cellpadding=0 cellspacing=0 style="border-collapse:collapse"><!--StartFragment-->
<tr height=21><td class=xl65>Item</td><td class=xl65>Pieces</td><td class=xl65>Price</td></tr>
<tr height=21><td>Chairs</td><td align=right>12</td><td align=right>540 CHF</td></tr>
<tr height=21><td>Tables</td><td align=right>3</td><td align=right>690 CHF</td></tr>
<!--EndFragment--></table></body></html>`
  const cells = () => [...body().querySelectorAll('table')].map((table) => [...table.querySelectorAll('tr')].map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent).join(' | ')))
  const markdown = () => body().value.split('\n\n-- \n')[0]
  const caretAfter = (words) => {
    const at = body().value.indexOf(words) + words.length
    body().setSelectionRange(at, at)
  }
  const note = (what) => seen.push(`${what}: ${JSON.stringify(cells())}`)

  await compose()
  await typeIn(field('To'), 'anna@northwind.test')
  keyHere('Enter')
  await typeIn(field('Subject'), 'Furniture for the new office')
  await typeIn(top(), 'Hi Anna,\n\nhere is what we need:\n', 45)

  await say('A table copied in Excel keeps its rows and columns')
  await press('⌘V', () => paste(body(), { 'text/html': EXCEL, 'text/plain': 'Item\tPieces\tPrice\nChairs\t12\t540 CHF\nTables\t3\t690 CHF\n' }))
  await sleep(1200)
  note('pasted')
  seen.push(`bold: ${[...body().querySelectorAll('td strong')].map((words) => words.textContent).join(', ')}`)

  await say('Tab goes to the next cell, and past the last one adds a row')
  await act(caretAfter)('690 CHF')
  await press('Tab', () => keyHere('Tab'))
  await typeIn(body(), 'Lamps', 45)
  await press('Tab', () => keyHere('Tab'))
  await typeIn(body(), '8', 45)
  await press('Tab', () => keyHere('Tab'))
  await typeIn(body(), '320 CHF', 45)
  await sleep(500)
  note('row added')

  await say('⌥⌘ and an arrow add a row or column on that side')
  await press('⌥⌘→', () => keyHere('ArrowRight', { metaKey: true, altKey: true }))
  await sleep(600)
  await press('Tab', () => keyHere('Tab'))
  await typeIn(body(), 'by May', 45)
  await sleep(500)
  note('column added')

  await say('⌥⌘⌫ removes the row')
  await act(caretAfter)('Tables')
  await press('⌥⌘⌫', () => keyHere('Backspace', { metaKey: true, altKey: true }))
  await sleep(900)
  note('row removed')
  await shot('table')

  await say('The button has the same')
  await click($('.rich-tools button[aria-label="Table"]'))
  await sleep(900)
  await click(menuItem('Add row below'))
  await press('↓', () => keyHere('ArrowDown'))
  await typeIn(body(), 'Shelves', 45)
  await sleep(500)
  note('from the menu')

  await say('| Room | Seats | and ↵ start a table of your own')
  await act(() => {
    const at = body().value.lastIndexOf('|') + 2
    body().setSelectionRange(at, at)
  })()
  await typeIn(body(), '| Room | Seats |', 45)
  await press('↵', () => keyHere('Enter'))
  await typeIn(body(), 'Kitchen', 45)
  await press('Tab', () => keyHere('Tab'))
  await typeIn(body(), '6', 45)
  await sleep(900)
  note('typed')
  seen.push(`as Markdown: ${JSON.stringify(markdown())}`)
  await shot('typed')

  await say('It goes out as a table, with a plain-text part')
  await click(button(/^Send/))
  await sent()
  return seen
}
