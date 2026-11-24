// Back and forward through the places looked at: a folder, a conversation in it, another section, then ⌘[ back
// through them, ⌘] and the bar's arrow ahead again.
async ({ sleep, until, $, say, press, keydown, click, button, row }) => {
  const seen = []
  const where = () => {
    const heading = $('header.top h1')?.firstChild?.textContent?.trim() ?? $('.section-head-heading')?.textContent?.trim() ?? '?'
    return `${heading}${$('.reader') ? ', reading' : ''}`
  }
  const back = () => press('⌘[', () => keydown(document.body, '[', { metaKey: true }))
  const ahead = () => press('⌘]', () => keydown(document.body, ']', { metaKey: true }))

  await say('Back and forward, as in a browser', 1800)
  await click(await until('a conversation', () => row(/Q3 numbers/)))
  await sleep(1400)
  seen.push(`opened: ${where()}`)
  await click(await until('Sent in the sidebar', () => [...document.querySelectorAll('.sidebar button.item')].find((b) => /^\s*Sent/.test(b.textContent))))
  await sleep(1400)
  seen.push(`then: ${where()}`)
  await press('G C', () => (keydown(document.body, 'g'), keydown(document.body, 'c')))
  await sleep(1400)
  seen.push(`then: ${where()}`)

  await say('⌘[ goes back where you were')
  await back()
  await sleep(1400)
  seen.push(`back: ${where()}`)
  await back()
  await sleep(1200)
  seen.push(`back: ${where()}`)
  await back()
  await sleep(1400)
  seen.push(`back: ${where()}`)

  await say('⌘] and the arrow go forward again')
  await ahead()
  await sleep(1200)
  seen.push(`forward: ${where()}`)
  await click(button(/^Go forward/))
  await sleep(1400)
  seen.push(`forward: ${where()}`)
  await say('')
  return seen
}
