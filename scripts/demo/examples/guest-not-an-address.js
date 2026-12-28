async ({ sleep, until, $, say, press, keydown, click, typeIn }) => {
  const seen = []
  const key = (k, modifiers) => keydown(document.body, k, modifiers)
  const coffee = () => [...document.querySelectorAll('.week .event')].find((e) => /Coffee with Lena/.test(e.textContent))
  const guests = () => $('.event-editor .address input')

  await press('G C', () => (key('g'), key('c')))
  await click(await until('the coffee', coffee))
  await press('E', () => key('e'))
  await typeIn(await until('the guests', guests), 'lena@fieldwork.test, jonas at fieldwork', 40)
  await say('A guest who isn’t an address', 1800)
  await press('⌘↵', () => keydown($('.event-editor'), 'Enter', { metaKey: true }))
  const refused = await until('the reason', () => $('.event-editor [role=alert]'))
  seen.push(`saving says: ${refused.textContent.trim()}`)
  await say('The event isn’t saved without them', 2600)
  seen.push(`editor still open: ${Boolean($('.event-editor'))}`)
  await sleep(600)
  return seen
}
