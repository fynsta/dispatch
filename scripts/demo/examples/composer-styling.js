async ({ sleep, $, say, press, keyHere, typeIn, click, field, top, body, paste, act, compose, menuItem, shot, sent, button }) => {
  const seen = []
  const markdown = () => body().value.split('\n\n-- \n')[0]
  const note = (what) => seen.push(`${what}: ${JSON.stringify(markdown())}`)
  const tool = (label) => $(`.rich-tools button[aria-label="${label}"]`)
  const select = act((words) => {
    const at = body().value.indexOf(words)
    body().setSelectionRange(at, at + words.length)
  })
  const choose = async (label, item) => {
    await click(tool(label))
    await sleep(700)
    await click(menuItem(item))
    await sleep(500)
  }

  await compose()
  await typeIn(field('To'), 'anna@northwind.test')
  keyHere('Enter')
  await typeIn(field('Subject'), 'Summer party')
  await typeIn(top(), 'Summer party\n\nHi Anna,\n\nplease answer by Friday, and bring a cake.\n', 45)

  await say('⌘U underlines')
  await select('by Friday')
  await press('⌘U', () => keyHere('u', { metaKey: true }))
  await sleep(700)
  note('underlined')

  await say('Text color offers seven colors')
  await select('bring a cake')
  await choose('Text color', 'Red')
  note('colored')

  await say('Alignment sets the line')
  await select('Summer party')
  await choose('Alignment', 'Align center')
  note('centered')

  await say('With nothing selected, a color goes on for what you type next')
  await act(() => {
    const at = body().value.indexOf('.\n') + 1
    body().setSelectionRange(at, at)
  })()
  await choose('Text color', 'Blue')
  await typeIn(body(), ' Thank you!', 45)
  await sleep(500)
  note('typed in blue')

  await say('A column of numbers keeps its alignment when pasted')
  await act(() => {
    const at = markdown().length
    body().setSelectionRange(at, at)
  })()
  await press('⌘V', () => paste(body(), { 'text/html': '<table><tr><th>Item</th><th align="right">Price</th></tr><tr><td>Drinks</td><td align="right">120 CHF</td></tr><tr><td>Grill</td><td align="right">45 CHF</td></tr></table>', 'text/plain': 'Item\tPrice\nDrinks\t120 CHF\nGrill\t45 CHF' }))
  await sleep(1000)
  note('pasted')
  await shot('styling')

  await say('It goes out as it looks')
  await click(button(/^Send/))
  await sent()
  return seen
}
