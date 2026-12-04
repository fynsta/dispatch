async ({ sleep, $, say, press, keydown, click, row }) => {
  const seen = []
  await click(row(/Minutes of the planning day/))
  await sleep(1500)
  const reader = () => $('.reader').parentElement
  const at = () => Math.round(reader().scrollTop)
  const key = async (label, name, modifiers) => {
    await press(label, () => keydown(document.body, name, modifiers))
    await sleep(1200)
    seen.push(`${label}: at ${at()}`)
  }
  seen.push(`opened: at ${at()}`)
  await say('⇧↓ and ⇧↑ scroll by a line')
  for (let i = 0; i < 4; i++) await key('⇧↓', 'ArrowDown', { shiftKey: true })
  await key('⇧↑', 'ArrowUp', { shiftKey: true })
  await say('Page Down and Space by a page')
  await key('Page Down', 'PageDown')
  await key('Space', ' ')
  await key('Page Up', 'PageUp')
  await say('⌘↓ and ⌘↑ go to the end and back to the top')
  await key('⌘↓', 'ArrowDown', { metaKey: true })
  await key('⌘↑', 'ArrowUp', { metaKey: true })
  await say('↓ still goes to the next conversation')
  await key('↓', 'ArrowDown')
  seen.push(`showing: ${$('.reader h1, .reader h2')?.textContent}`)
  await say('')
  return seen
}
